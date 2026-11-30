import type {
  BodyEdge,
  BooleanAllParams,
  BooleanParams,
  BoxParams,
  EdgeTreatmentParams,
  EdgeTreatmentResult,
  ExportStepParams,
  ExportStepResult,
  FaceCentreParams,
  FaceCentreResult,
  FaceCylinder,
  FacePlane,
  HealthResult,
  ImportStepParams,
  ImportStepResult,
  InspectStepParams,
  InspectStepResult,
  KernelErrorCode,
  KernelStatusEvent,
  MakeBoxResult,
  MakeFacePrismParams,
  MakeFaceRevolveParams,
  MakePrimitiveParams,
  MakePrismParams,
  MakeRevolveParams,
  MakeThreadParams,
  MakeThreadResult,
  ThreadFaceInput,
  OffsetShapeParams,
  ProfileCurve,
  ProfileEllipse,
  ProfileLoop,
  RevolveAxisLine,
  ShapeStats,
  ShellParams,
  ShellResult,
  SplitSolid,
  TransformShapeParams,
  SplitSolidsParams,
  SplitSolidsResult,
  TessellationQuality,
  TessellationResult,
} from './protocol';
import { DEFAULT_TESSELLATION_QUALITY } from './protocol';
import {
  createShapeNames,
  edgeAliasPaths,
  edgePath,
  prefixShapeNames,
  propagateNames,
  stableFacePath,
  stableNameHash,
  type NameContribution,
  type ShapeNames,
} from './naming';
import type {
  OcctArray,
  OcctBindings,
  OcctBooleanMaker,
  OcctColorTool,
  OcctDocument,
  OcctEdgeMaker,
  OcctFaceMapper,
  OcctThickSolidMaker,
  OcctHistory,
  OcctLabel,
  OcctPoint,
  OcctPoint3,
  OcctPolygonOnTriangulation,
  OcctShape,
  OcctShapeList,
  OcctShapeTool,
  OcctTransformation,
} from './occt-types';
import { threadSleeveTolerance, threadSurfaceRadius } from '@icancad/model';
import type { Vec3 } from '@icancad/model';

export const OCCT_VERSION = '7.4.0p1';

export type LoadProgress = (loadedBytes: number, totalBytes: number) => void;
export type OcctLoader = (onProgress: LoadProgress) => Promise<OcctBindings>;

export class KernelOpError extends Error {
  readonly code: KernelErrorCode;

  constructor(code: KernelErrorCode, message: string) {
    super(message);
    this.name = 'KernelOpError';
    this.code = code;
  }
}

/** Coarse spatial bucket for matching the same topological edge seen from two faces. */
const EDGE_BUCKET_SCALE = 100;

/** How thin a face has to be at its own normal to count as flat, in mm. */
const FACE_FLAT_TOLERANCE = 1e-3;

/**
 * A unit vector lying in the plane with the given normal, taken from the world
 * axes so that the same face is always measured along the same two directions.
 */
function perpendicularTo(normal: readonly [number, number, number]): [number, number, number] {
  const axes: Array<[number, number, number]> = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const aligned = (axis: [number, number, number]) =>
    Math.abs(axis[0] * normal[0] + axis[1] * normal[1] + axis[2] * normal[2]);
  let base = axes[0]!;
  for (const axis of axes) if (aligned(axis) < aligned(base)) base = axis;
  const cross: [number, number, number] = [
    base[1] * normal[2] - base[2] * normal[1],
    base[2] * normal[0] - base[0] * normal[2],
    base[0] * normal[1] - base[1] * normal[0],
  ];
  const length = Math.hypot(...cross);
  return [cross[0] / length, cross[1] / length, cross[2] / length];
}

function edgeBucketKey(points: readonly number[]): string {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let index = 0; index < points.length; index += 3) {
    const x = points[index]!;
    const y = points[index + 1]!;
    const z = points[index + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const center = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  return center.map((value) => Math.round(value * EDGE_BUCKET_SCALE)).join(',');
}

/**
 * Points of one edge's polyline, read from the face's own node array.
 *
 * The nodes are passed in because asking the triangulation for them copies the
 * whole array: doing that per point was both a copy per node and a wasm
 * allocation per node that nobody freed.
 */
function polygonPoints(
  polygon: OcctPolygonOnTriangulation,
  nodes: OcctArray<OcctPoint>,
  transformation: OcctTransformation,
): number[] {
  const count = polygon.NbNodes();
  const indices = polygon.Nodes();
  const points: number[] = [];
  for (let index = 1; index <= count; index += 1) {
    const source = nodes.Value(indices.Value(index));
    const point = source.Transformed(transformation);
    points.push(point.X(), point.Y(), point.Z());
    point.delete?.();
    source.delete?.();
  }
  indices.delete?.();
  return points;
}

/** Longest scope both names share, up to the last separator. */
function commonScopePrefix(first: string, second: string): string {
  let index = 0;
  while (index < first.length && index < second.length && first[index] === second[index]) {
    index += 1;
  }
  const shared = first.slice(0, index);
  const cut = shared.lastIndexOf('/');
  return cut >= 0 ? shared.slice(0, cut + 1) : '';
}

function polylineLength(points: readonly number[]): number {
  let length = 0;
  for (let index = 0; index + 5 < points.length; index += 3) {
    length += Math.hypot(
      points[index + 3]! - points[index]!,
      points[index + 4]! - points[index + 1]!,
      points[index + 5]! - points[index + 2]!,
    );
  }
  return length;
}

function polygonClosed(points: readonly number[]): boolean {
  if (points.length < 6) return false;
  const last = points.length - 3;
  return (
    Math.abs(points[0]! - points[last]!) < 1e-6 &&
    Math.abs(points[1]! - points[last + 1]!) < 1e-6 &&
    Math.abs(points[2]! - points[last + 2]!) < 1e-6
  );
}

/**
 * How far a surface may stand from its own triangles and still be the plane they
 * lie in. A flat face is tessellated exactly, so the gap is the float32 error of
 * the vertices — fractions of a micron. A surface reported in another placement
 * is off by millimetres and is refused.
 */
const EXACT_PLANE_TOLERANCE = 1e-3;

/**
 * The plane of a flat face, read from the surface rather than from its triangles.
 *
 * A sketch on a face is placed on this plane, and the operation it starts there
 * begins on it. The tessellation is float32, so a plane fitted to the vertices
 * sits a fraction of a micron inside the solid — enough for a cut that starts on
 * the face to leave an unbroken skin over itself.
 */
function exactFacePlane(
  oc: OcctBindings,
  face: OcctShape,
  reversed: boolean,
  sample: readonly [number, number, number],
): FacePlane | null {
  try {
    const surface = new oc.BRepAdaptor_Surface_2(face, true);
    try {
      if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane) return null;
      const plane = surface.Plane();
      const position = plane.Position();
      const point = position.Location();
      const direction = position.Direction();
      // The face's own orientation says which side the material is on, so the
      // normal agrees with the triangles the viewport draws. A zero stays a zero:
      // `-0` is a different number to every comparison and to JSON, and a face
      // square to an axis would hand one out.
      const sign = reversed ? -1 : 1;
      const axis = (value: number) => (value === 0 ? 0 : value * sign);
      const origin: Vec3 = [point.X(), point.Y(), point.Z()];
      const normal: Vec3 = [axis(direction.X()), axis(direction.Y()), axis(direction.Z())];
      point.delete?.();
      position.delete?.();
      const distance =
        normal[0] * (sample[0] - origin[0]) +
        normal[1] * (sample[1] - origin[1]) +
        normal[2] * (sample[2] - origin[2]);
      if (!Number.isFinite(distance) || Math.abs(distance) > EXACT_PLANE_TOLERANCE) return null;
      return { origin, normal };
    } finally {
      surface.delete?.();
    }
  } catch {
    return null;
  }
}

/**
 * The cylinder a face lies on, read from the surface. A thread can only run on
 * a full cylindrical face, so the picking code and the rebuild both need the
 * axis, radius and axial extent without re-querying the kernel.
 */
function exactFaceCylinder(
  oc: OcctBindings,
  face: OcctShape,
  samplePoint: readonly [number, number, number],
  sampleNormal: readonly [number, number, number],
): FaceCylinder | null {
  try {
    const surface = new oc.BRepAdaptor_Surface_2(face, true);
    try {
      if (surface.GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Cylinder) return null;
      const cylinder = surface.Cylinder();
      const axis = cylinder.Axis();
      const location = cylinder.Location();
      const direction = axis.Direction();
      const origin: Vec3 = [location.X(), location.Y(), location.Z()];
      const axisVector: Vec3 = [direction.X(), direction.Y(), direction.Z()];
      const uStart = surface.FirstUParameter();
      const uEnd = surface.LastUParameter();
      const start = surface.FirstVParameter();
      const end = surface.LastVParameter();
      // The radial part of the sample point decides which side the material is
      // on: an outward normal is a boss, an inward one is a hole.
      const toSample: Vec3 = [
        samplePoint[0] - origin[0],
        samplePoint[1] - origin[1],
        samplePoint[2] - origin[2],
      ];
      const along = toSample[0] * axisVector[0] + toSample[1] * axisVector[1] + toSample[2] * axisVector[2];
      const radial: Vec3 = [
        toSample[0] - axisVector[0] * along,
        toSample[1] - axisVector[1] * along,
        toSample[2] - axisVector[2] * along,
      ];
      const radialLength = Math.hypot(radial[0], radial[1], radial[2]) || 1;
      const outward =
        (radial[0] * sampleNormal[0] + radial[1] * sampleNormal[1] + radial[2] * sampleNormal[2]) /
        radialLength;
      const radius = cylinder.Radius();
      location.delete?.();
      axis.delete?.();
      cylinder.delete?.();
      return {
        origin,
        axis: axisVector,
        radius,
        start: Math.min(start, end),
        end: Math.max(start, end),
        uStart,
        uEnd,
        full: Math.abs(uEnd - uStart) >= Math.PI * 2 - 1e-3,
        external: outward >= 0,
      };
    } finally {
      surface.delete?.();
    }
  } catch {
    return null;
  }
}

/** Everything the boolean-free build of a threaded cylinder needs. */
interface ThreadScrewSpec {
  axisOrigin: Vec3;
  axis: Vec3;
  e1: Vec3;
  e2: Vec3;
  radius: number;
  zStart: number;
  zEnd: number;
  pitch: number;
  height: number;
  crestFlat: number;
  rootFlat: number;
  /** Radial sense of the thread form: -1 cuts in, +1 grows out. */
  direction: number;
  angularSign: number;
  axialSign: number;
  /** How far the strips run past the end planes before they are trimmed. */
  overhang: number;
  samplesPerTurn: number;
}

/** A unit vector along `axis`, plus two perpendicular unit vectors. */
function axisFrame(axis: Vec3): [Vec3, Vec3] {
  const e1 = perpendicularTo(axis);
  const e2 = normalize3(cross3(axis, e1));
  return [e1, e2];
}

function normalize3(value: Vec3): Vec3 {
  const length = Math.hypot(value[0], value[1], value[2]) || 1;
  return [value[0] / length, value[1] / length, value[2] / length];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * One closed cross-section of a thread, in (axial, radial) coordinates, with
 * radial counted into the material.
 *
 * No vertex of the tool may rest exactly on the surface it works on. A profile
 * corner that sits on the cylinder is a tangential contact: OCCT's boolean
 * cannot classify it and comes back saying nothing was cut (or with a body full
 * of holes). The flanks are therefore run on past the surface by a clearance of
 * a thousandth of the pitch, which keeps the thread angle exact because the
 * flanks themselves are extended, not the profile widened.
 */
function threadProfilePoints(
  rib: boolean,
  pitch: number,
  crestFlat: number,
  rootFlat: number,
  height: number,
  overlap: number,
  flankSlope: number,
): Array<[number, number]> {
  const top = Math.max(1e-4, pitch - crestFlat);
  const bottom = Math.max(1e-4, rootFlat);
  if (rib) {
    const base = Math.max(1e-4, pitch - rootFlat);
    const tip = Math.max(1e-4, crestFlat);
    // A rib has to sink into the body, but its foot stays well inside one
    // pitch so that neighbouring turns never reach into each other.
    const sink = Math.min(overlap, pitch * 0.02);
    const grow = 2 * sink * flankSlope;
    return [
      [-(base + grow) / 2, -sink],
      [(base + grow) / 2, -sink],
      [tip / 2, height],
      [-tip / 2, height],
    ];
  }
  const clearance = Math.max(1e-4, pitch * 1e-3);
  const grow = 2 * clearance * flankSlope;
  // Wound round the section: a crossed outline makes a self-intersecting sweep,
  // and the boolean then has no inside to remove.
  return [
    [(top + grow) / 2, -clearance],
    [bottom / 2, height],
    [-bottom / 2, height],
    [-(top + grow) / 2, -clearance],
  ];
}

/** Distance from a point to a polyline stored as a flat xyz array. */
function pointToPolyline(points: readonly number[], x: number, y: number, z: number): number {
  let best = Infinity;
  for (let index = 0; index + 5 < points.length; index += 3) {
    const ax = points[index]!;
    const ay = points[index + 1]!;
    const az = points[index + 2]!;
    const dx = points[index + 3]! - ax;
    const dy = points[index + 4]! - ay;
    const dz = points[index + 5]! - az;
    const lengthSquared = dx * dx + dy * dy + dz * dz;
    const t =
      lengthSquared < 1e-12
        ? 0
        : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / lengthSquared));
    const distance = Math.hypot(x - (ax + dx * t), y - (ay + dy * t), z - (az + dz * t));
    if (distance < best) best = distance;
  }
  return best;
}

/** How far one polyline lies from another, in the worst place. */
function polylineDistance(from: readonly number[], to: readonly number[]): number {
  let worst = 0;
  const step = Math.max(1, Math.ceil(from.length / 3 / 48)) * 3;
  for (let index = 0; index + 2 < from.length; index += step) {
    const distance = pointToPolyline(to, from[index]!, from[index + 1]!, from[index + 2]!);
    if (distance > worst) worst = distance;
  }
  return worst;
}

/**
 * Two tessellations of the same curve stay within their chord deflection of
 * each other, so a rebuilt edge is still recognisable past this margin.
 */
const TREATMENT_EDGE_TOLERANCE = DEFAULT_TESSELLATION_QUALITY.linearDeflection * 2.5;

/**
 * A thread is a fine form on a big cylinder: the default deflection leaves one
 * quad across the crest land and fifteen degrees per step, so the turns read as
 * separate rings. Thread bodies are meshed finer than the rest of the model.
 */
const THREAD_TESSELLATION_QUALITY: TessellationQuality = {
  linearDeflection: 0.01,
  angularDeflection: 0.05,
};

/**
 * The corner an edge sits in, read from the triangles of the two faces next to
 * it. Free space between two faces meets at a convex edge; the material fills
 * the corner when each face leaves the edge on the far side of the other's
 * plane.
 */
function edgeCorner(
  edge: BodyEdge,
  triangleRanges: ReadonlyArray<[number, number] | undefined>,
  buffers: TessellationBuffers,
): { wedge: number; convex: boolean } | null {
  const middle = Math.floor(edge.points.length / 6) * 3;
  const at = [edge.points[middle]!, edge.points[middle + 1]!, edge.points[middle + 2]!];
  const nearest = (faceId: number | undefined) => {
    if (faceId === undefined) return null;
    const range = triangleRanges[faceId];
    if (!range) return null;
    let best: { centroid: number[]; normal: number[]; distance: number } | null = null;
    for (let triangle = range[0]; triangle < range[0] + range[1]; triangle += 1) {
      const centroid = [0, 0, 0];
      const normal = [0, 0, 0];
      for (let corner = 0; corner < 3; corner += 1) {
        const vertex = buffers.indices[triangle * 3 + corner]!;
        for (let axis = 0; axis < 3; axis += 1) {
          centroid[axis]! += buffers.positions[vertex * 3 + axis]! / 3;
          normal[axis]! += buffers.normals[vertex * 3 + axis]! / 3;
        }
      }
      const distance = Math.hypot(
        centroid[0]! - at[0]!,
        centroid[1]! - at[1]!,
        centroid[2]! - at[2]!,
      );
      if (best && distance >= best.distance) continue;
      best = { centroid, normal, distance };
    }
    return best;
  };
  const first = nearest(edge.faceIds[0]);
  const second = nearest(edge.faceIds[1]);
  if (!first || !second) return null;
  const cosine = Math.max(
    -1,
    Math.min(
      1,
      first.normal[0]! * second.normal[0]! +
        first.normal[1]! * second.normal[1]! +
        first.normal[2]! * second.normal[2]!,
    ),
  );
  const convex =
    (second.centroid[0]! - at[0]!) * first.normal[0]! +
      (second.centroid[1]! - at[1]!) * first.normal[1]! +
      (second.centroid[2]! - at[2]!) * first.normal[2]! +
      (first.centroid[0]! - at[0]!) * second.normal[0]! +
      (first.centroid[1]! - at[1]!) * second.normal[1]! +
      (first.centroid[2]! - at[2]!) * second.normal[2]! <
    0;
  return { wedge: Math.PI - Math.acos(cosine), convex };
}

interface TessellationBuffers {
  positions: number[];
  normals: number[];
  indices: number[];
  faceIds: number[];
}

/** A shape with the persistent names of its topology, when it has any yet. */
interface NamedShape {
  shape: OcctShape;
  names?: ShapeNames;
}

/** B-rep edges of a shape, kept so an edge treatment can address them again. */
interface ShapeEdges {
  edges: BodyEdge[];
  shapes: Map<string, OcctShape>;
}

/** How far a face prism reaches behind its face, to overlap the body it joins. */
const FACE_PRISM_EMBED = 0.01;

/** Below this a treatment is not worth building. */
const MIN_TREATMENT_SIZE = 0.01;

/** Bisection steps used to find the largest size that still builds. */
const TREATMENT_SEARCH_STEPS = 6;

/** Below this a shell wall is not worth building. */
const MIN_SHELL_THICKNESS = 0.01;

/** Bisection steps used to find the largest thickness that still builds. */
const SHELL_SEARCH_STEPS = 6;

/** Tolerance handed to the offset maker. */
const SHELL_TOLERANCE = 1e-3;

export class KernelEngine {
  private oc: OcctBindings | null = null;
  private loading: Promise<OcctBindings> | null = null;
  private loadMs = 0;
  private readonly shapes = new Map<string, OcctShape>();
  /** Shapes whose own faces need a finer mesh than the model default. */
  private readonly fineShapes = new Set<string>();
  /** Persistent names of each shape's topology (ADR 0042). */
  private readonly shapeNames = new Map<string, ShapeNames>();
  /**
   * Edges each tessellated shape reported, with their B-rep counterparts. A
   * treatment reuses them instead of walking the shape again.
   */
  private readonly shapeEdges = new Map<string, ShapeEdges>();
  /** Counter for the throwaway ids used while a treatment is built in passes. */
  private treatmentPass = 0;
  /** Counter for the unique file names STEP exports use in the wasm filesystem. */
  private exportPass = 0;
  /** Counter for the unique file names STEP imports use in the wasm filesystem. */
  private importPass = 0;
  /**
   * Edge selections that only build in passes: the largest size they took and
   * the smallest size they rejected.
   */
  private readonly treatmentSplits = new Map<
    string,
    { good: number; bad: number; index: number }
  >();
  /**
   * Shell selections that only build up to a certain thickness: the largest
   * thickness that worked and the smallest one that was rejected.
   */
  private readonly shellSplits = new Map<string, { good: number; bad: number }>();

  constructor(
    private readonly loader: OcctLoader,
    private readonly onStatus?: (event: KernelStatusEvent) => void,
  ) {}

  async init(): Promise<HealthResult> {
    if (this.oc) {
      return { occtVersion: OCCT_VERSION, loadMs: this.loadMs };
    }
    if (!this.loading) {
      const started = performance.now();
      this.onStatus?.({ type: 'status', phase: 'loading-occt' });
      this.loading = this.loader((loaded, total) => {
        this.onStatus?.({
          type: 'status',
          phase: 'loading-occt',
          ratio: total > 0 ? Math.min(1, loaded / total) : undefined,
        });
      })
        .then((oc) => {
          this.oc = oc;
          this.loadMs = performance.now() - started;
          this.onStatus?.({
            type: 'status',
            phase: 'ready',
            occtVersion: OCCT_VERSION,
            loadMs: this.loadMs,
          });
          return oc;
        })
        .catch((error: unknown) => {
          this.loading = null;
          this.onStatus?.({
            type: 'status',
            phase: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
          throw error;
        });
    }
    await this.loading;
    return { occtVersion: OCCT_VERSION, loadMs: this.loadMs };
  }

  get shapeCount(): number {
    return this.shapes.size;
  }

  /**
   * Stores a shape together with the names of its topology.
   *
   * An id is a slot, not a new object: a rebuild evaluates the same operation
   * under the same id, so whatever was there is replaced. The old shape is freed
   * here — an OCCT shape holds wasm memory until someone deletes it, and a drag
   * preview replaces a body's shape a hundred times in a few seconds.
   */
  private storeShape(shapeId: string, shape: OcctShape, names?: ShapeNames): void {
    this.fineShapes.delete(shapeId);
    const previous = this.shapes.get(shapeId);
    this.shapes.set(shapeId, shape);
    if (previous && previous !== shape) {
      this.releaseEdges(shapeId);
      this.releaseShape(previous);
    }
    if (names) this.shapeNames.set(shapeId, names);
    else this.shapeNames.delete(shapeId);
  }

  /**
   * Frees a shape unless another id still names it: a treatment pass aliases the
   * shape it runs on, and the alias outlives the temporary id.
   */
  private releaseShape(shape: OcctShape): void {
    for (const other of this.shapes.values()) if (other === shape) return;
    try {
      shape.delete?.();
    } catch {
      // Already freed through another handle; nothing left to do.
    }
  }

  /**
   * Forgets the edge polylines measured on one shape. Their OCCT handles are
   * small and a caller may still hold one across a treatment pass, so they go
   * with the garbage collector rather than with the shape.
   */
  private releaseEdges(shapeId: string): void {
    this.shapeEdges.delete(shapeId);
  }

  private namesOf(shapeId: string): ShapeNames | undefined {
    return this.shapeNames.get(shapeId);
  }

  /** Faces of a shape in traversal order, the order every face id refers to. */
  private faceShapes(shape: OcctShape): OcctShape[] {
    const oc = this.requireOc();
    const faces: OcctShape[] = [];
    const explorer = new oc.TopExp_Explorer_2(
      shape,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (explorer.More()) {
      faces.push(explorer.Current());
      explorer.Next();
    }
    return faces;
  }

  /** Area and centre of a face, the deterministic key used to order siblings. */
  private faceMeasure(face: OcctShape): { area: number; centre: [number, number, number] } {
    const oc = this.requireOc();
    try {
      const props = new oc.GProp_GProps_1();
      oc.BRepGProp.SurfaceProperties_1(face, props, false, false);
      const centre = props.CentreOfMass();
      return {
        area: props.Mass(),
        centre: [centre.X(), centre.Y(), centre.Z()],
      };
    } catch {
      return { area: 0, centre: [0, 0, 0] };
    }
  }

  /** One key per face that depends only on the face, not on its traversal index. */
  private faceKeys(faces: readonly OcctShape[]): string[] {
    return faces.map((face) => {
      const { area, centre } = this.faceMeasure(face);
      const round = (value: number) => Math.round(value * 1e4) / 1e4;
      return `${round(area)}|${round(centre[0])},${round(centre[1])},${round(centre[2])}`;
    });
  }

  /** Drains a `TopTools_ListOfShape` into an array; the list is a copy. */
  private drainShapes(list: {
    Size(): number;
    First_1(): OcctShape;
    RemoveFirst(): void;
  }): OcctShape[] {
    const shapes: OcctShape[] = [];
    let size: number;
    try {
      size = list.Size();
    } catch {
      return shapes;
    }
    for (let index = 0; index < size; index += 1) {
      try {
        shapes.push(list.First_1());
        list.RemoveFirst();
      } catch {
        break;
      }
    }
    return shapes;
  }

  private indexOfFace(faces: readonly OcctShape[], face: OcctShape): number {
    for (let index = 0; index < faces.length; index += 1) {
      if (faces[index]!.IsSame(face)) return index;
    }
    return -1;
  }

  private contribution(names: ShapeNames, index: number, prefix?: string): NameContribution {
    const name = names.faces[index] ?? `face/${index}`;
    const aliases = names.aliases[index] ?? [name];
    const owner = names.owners[index] ?? '';
    if (!prefix) return { name, aliases, owner };
    return {
      name: `${prefix}/${name}`,
      aliases: aliases.map((alias) => `${prefix}/${alias}`),
      owner,
    };
  }

  /**
   * What every result face inherited from one input. A face that a boolean only
   * trimmed is reported by `Modified`; an untouched face is still the same
   * B-rep face in the result.
   */
  private inheritedFrom(
    mapper: OcctFaceMapper,
    resultFaces: readonly OcctShape[],
    source: { shape: OcctShape; names: ShapeNames; prefix?: string },
    inherited: Map<number, NameContribution[]>,
  ): void {
    const sourceFaces = this.faceShapes(source.shape);
    sourceFaces.forEach((face, sourceIndex) => {
      let faces: OcctShape[];
      try {
        faces = this.drainShapes(mapper.Modified(face));
      } catch {
        faces = [];
      }
      if (faces.length === 0) {
        const same = this.indexOfFace(resultFaces, face);
        if (same >= 0) faces = [face];
      }
      const contribution = this.contribution(source.names, sourceIndex, source.prefix);
      for (const resultFace of faces) {
        const index = this.indexOfFace(resultFaces, resultFace);
        if (index < 0) continue;
        const list = inherited.get(index) ?? [];
        list.push(contribution);
        inherited.set(index, list);
      }
    });
  }

  /** Source faces a result face was generated from, used to name new surfaces. */
  private generatedFrom(
    mapper: OcctFaceMapper,
    resultFaces: readonly OcctShape[],
    source: { shape: OcctShape; names: ShapeNames; prefix?: string },
    generated: Map<number, string[]>,
  ): void {
    const sourceFaces = this.faceShapes(source.shape);
    if (!mapper.Generated) return;
    sourceFaces.forEach((face, sourceIndex) => {
      let faces: OcctShape[];
      try {
        faces = this.drainShapes(mapper.Generated!(face));
      } catch {
        faces = [];
      }
      if (faces.length === 0) return;
      const name = this.contribution(source.names, sourceIndex, source.prefix).name;
      for (const resultFace of faces) {
        const index = this.indexOfFace(resultFaces, resultFace);
        if (index < 0) continue;
        const list = generated.get(index) ?? [];
        list.push(name);
        generated.set(index, list);
      }
    });
  }

  /**
   * Names the faces of a result from the history of the maker that built it.
   * New faces get a name from the source faces that generated them; when the
   * maker reports no origin, their deterministic face key still keeps a replay
   * stable.
   */
  private nameFromHistory(options: {
    result: OcctShape;
    mapper: OcctFaceMapper;
    sources: Array<{ shape: OcctShape; names: ShapeNames; prefix?: string }>;
    scope: string;
    owner: string;
    reown?: boolean;
    createdPrefix?: string;
  }): ShapeNames {
    const resultFaces = this.faceShapes(options.result);
    const inherited = new Map<number, NameContribution[]>();
    const generated = new Map<number, string[]>();
    for (const source of options.sources) {
      this.inheritedFrom(options.mapper, resultFaces, source, inherited);
      this.generatedFrom(options.mapper, resultFaces, source, generated);
    }
    const created = new Map<number, string>();
    for (const [index, names] of generated) {
      if (inherited.has(index)) continue;
      const sorted = [...new Set(names)].sort();
      created.set(index, `${options.createdPrefix ?? 'new'}/${stableNameHash(...sorted)}`);
    }
    return propagateNames({
      faceCount: resultFaces.length,
      inherited,
      faceKeys: this.faceKeys(resultFaces),
      created,
      scope: options.scope,
      owner: options.owner,
      reown: options.reown,
    });
  }

  /** Semantic face paths of a primitive: `+z`, `cap-top`, `side/2`, `surface`. */
  private primitiveFacePaths(
    kind: MakePrimitiveParams['kind'],
    shape: OcctShape,
    at: readonly number[],
    height = 0,
  ): string[] {
    const oc = this.requireOc();
    const faces = this.faceShapes(shape);
    const measures = faces.map((face) => this.faceMeasure(face));
    const planeNormal = (face: OcctShape): [number, number, number] => {
      try {
        const direction = new oc.BRepAdaptor_Surface_2(oc.TopoDS.Face_1(face), true)
          .Plane()
          .Position()
          .Direction();
        const sign = face.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED ? -1 : 1;
        return [direction.X() * sign, direction.Y() * sign, direction.Z() * sign];
      } catch {
        return [0, 0, 1];
      }
    };

    if (kind === 'box') {
      return faces.map((face, index) => {
        let normal: [number, number, number];
        try {
          normal = planeNormal(face);
        } catch {
          return `face/${index}`;
        }
        const [x, y, z] = normal;
        if (Math.abs(z) >= Math.abs(x) && Math.abs(z) >= Math.abs(y)) {
          return z >= 0 ? '+z' : '-z';
        }
        if (Math.abs(y) >= Math.abs(x)) return y >= 0 ? '+y' : '-y';
        return x >= 0 ? '+x' : '-x';
      });
    }

    if (kind === 'sphere' || kind === 'torus') return faces.map(() => 'surface');

    if (kind === 'pyramid') {
      const sides: number[] = [];
      const paths = faces.map((face, index) => {
        const centre = measures[index]!.centre;
        const nearBase = Math.abs(centre[2] - at[2]!) < 1e-6;
        if (nearBase) return 'base';
        sides.push(index);
        return `side-pending/${index}`;
      });
      const angle = (index: number) => {
        const centre = measures[index]!.centre;
        return Math.atan2(centre[1] - at[1]!, centre[0] - at[0]!);
      };
      sides.sort((left, right) => angle(left) - angle(right) || left - right);
      sides.forEach((index, rank) => {
        paths[index] = `side/${rank}`;
      });
      return paths;
    }

    if (kind === 'cylinder' || kind === 'cone' || kind === 'capsule') {
      const bottom = at[2]!;
      const top = at[2]! + height;
      const size = Math.max(1e-6, Math.abs(top - bottom));
      return faces.map((face, index) => {
        const centre = measures[index]!.centre;
        if (kind === 'capsule') {
          if (Math.abs(centre[2] - bottom) <= size * 0.25) return 'cap-bottom';
          if (Math.abs(centre[2] - top) <= size * 0.25) return 'cap-top';
          return 'side';
        }
        if (Math.abs(centre[2] - bottom) <= size * 1e-3) return 'cap-bottom';
        if (Math.abs(centre[2] - top) <= size * 1e-3) return 'cap-top';
        return 'side';
      });
    }

    return faces.map((face, index) => `face/${index}`);
  }

  makeBox(params: BoxParams): MakeBoxResult {
    const oc = this.requireOc();
    const { shapeId, dx, dy, dz } = params;
    if (!shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    for (const [name, value] of Object.entries({ dx, dy, dz })) {
      if (!Number.isFinite(value) || value <= 1e-6) {
        throw new KernelOpError('INVALID_PARAMS', `Box ${name} must be a positive number`);
      }
    }
    const at = params.at;
    const shape = at
      ? new oc.BRepPrimAPI_MakeBox_2(new oc.gp_Pnt_3(at[0], at[1], at[2]), dx, dy, dz).Shape()
      : new oc.BRepPrimAPI_MakeBox_1(dx, dy, dz).Shape();
    const anchor = at ?? [0, 0, 0];
    this.storeShape(
      shapeId,
      shape,
      createShapeNames(
        this.primitiveFacePaths('box', shape, anchor),
        params.name ?? 'primitive',
        params.name ?? 'primitive',
      ),
    );
    return { shapeId, stats: this.countTopology(shape) };
  }

  /** Builds any of the primitive operations; a box keeps its corner anchor. */
  makePrimitive(params: MakePrimitiveParams): MakeBoxResult {
    const oc = this.requireOc();
    const { shapeId } = params;
    if (!shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    const at = params.at ?? [0, 0, 0];
    const axis = new oc.gp_Ax2_2(
      new oc.gp_Pnt_3(at[0], at[1], at[2]),
      new oc.gp_Dir_4(0, 0, 1),
      new oc.gp_Dir_4(1, 0, 0),
    );

    let shape: OcctShape;
    switch (params.kind) {
      case 'box':
        return this.makeBox({
          shapeId,
          dx: params.dx,
          dy: params.dy,
          dz: params.dz,
          at,
          name: params.name,
        });
      case 'sphere':
        this.primitiveLength('radius', params.radius);
        shape = new oc.BRepPrimAPI_MakeSphere_5(
          new oc.gp_Pnt_3(at[0], at[1], at[2]),
          params.radius,
        ).Shape();
        break;
      case 'cylinder':
        this.primitiveLength('radius', params.radius);
        this.primitiveLength('height', params.height);
        shape = new oc.BRepPrimAPI_MakeCylinder_3(axis, params.radius, params.height).Shape();
        break;
      case 'cone': {
        this.primitiveLength('bottomRadius', params.bottomRadius);
        this.primitiveLength('topRadius', params.topRadius, true);
        this.primitiveLength('height', params.height);
        if (params.bottomRadius <= 1e-6 && params.topRadius <= 1e-6) {
          throw new KernelOpError('INVALID_PARAMS', 'A cone needs a non-zero radius');
        }
        shape = new oc.BRepPrimAPI_MakeCone_3(
          axis,
          params.bottomRadius,
          params.topRadius,
          params.height,
        ).Shape();
        break;
      }
      case 'torus':
        this.primitiveLength('majorRadius', params.majorRadius);
        this.primitiveLength('tubeRadius', params.tubeRadius);
        if (params.tubeRadius >= params.majorRadius) {
          throw new KernelOpError(
            'INVALID_PARAMS',
            'The tube radius must be smaller than the major radius',
          );
        }
        shape = new oc.BRepPrimAPI_MakeTorus_5(axis, params.majorRadius, params.tubeRadius).Shape();
        break;
      case 'pyramid': {
        this.primitiveLength('radius', params.radius);
        this.primitiveLength('height', params.height);
        if (!Number.isInteger(params.sides) || params.sides < 3 || params.sides > 120) {
          throw new KernelOpError('INVALID_PARAMS', 'A pyramid needs 3 to 120 sides');
        }
        const polygon = new oc.BRepBuilderAPI_MakePolygon_1();
        // The first vertex sits half a step from +X, so the +X axis points at
        // the centre of an edge; the next vertex is the one nearest that axis.
        for (let side = 0; side < params.sides; side += 1) {
          const angle = Math.PI / params.sides + (Math.PI * 2 * side) / params.sides;
          polygon.Add_1(
            new oc.gp_Pnt_3(
              at[0] + params.radius * Math.cos(angle),
              at[1] + params.radius * Math.sin(angle),
              at[2],
            ),
          );
        }
        polygon.Close();
        const apex = new oc.BRepBuilderAPI_MakeVertex(
          new oc.gp_Pnt_3(at[0], at[1], at[2] + params.height),
        ).Vertex();
        const loft = new oc.BRepOffsetAPI_ThruSections(true, true, 1e-6);
        loft.AddWire(polygon.Wire());
        loft.AddVertex(apex);
        loft.Build();
        if (!loft.IsDone()) {
          throw new KernelOpError('OP_FAILED', 'Pyramid loft failed');
        }
        shape = this.positiveVolume(loft.Shape()) ?? loft.Shape();
        break;
      }
      case 'capsule': {
        this.primitiveLength('radius', params.radius);
        this.primitiveLength('height', params.height);
        const bottom = new oc.BRepPrimAPI_MakeSphere_5(
          new oc.gp_Pnt_3(at[0], at[1], at[2]),
          params.radius,
        ).Shape();
        const top = new oc.BRepPrimAPI_MakeSphere_5(
          new oc.gp_Pnt_3(at[0], at[1], at[2] + params.height),
          params.radius,
        ).Shape();
        const cylinder = new oc.BRepPrimAPI_MakeCylinder_3(
          axis,
          params.radius,
          params.height,
        ).Shape();
        shape = this.boolean(this.boolean(cylinder, bottom, 'fuse'), top, 'fuse');
        shape = this.unify(shape);
        break;
      }
    }

    const height = 'height' in params && typeof params.height === 'number' ? params.height : 0;
    this.storeShape(
      shapeId,
      shape,
      createShapeNames(
        this.primitiveFacePaths(params.kind, shape, at, height),
        params.name ?? 'primitive',
        params.name ?? 'primitive',
      ),
    );
    return { shapeId, stats: this.countTopology(shape) };
  }

  private primitiveLength(label: string, value: number, allowZero = false): void {
    if (!Number.isFinite(value) || (allowZero ? value < 0 : value <= 1e-6)) {
      throw new KernelOpError(
        'INVALID_PARAMS',
        `Primitive ${label} must be ${allowZero ? 'non-negative' : 'positive'}`,
      );
    }
  }

  makePrism(params: MakePrismParams): MakeBoxResult {
    this.requireOc();
    const { shapeId, regions } = params;
    if (!shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    if (regions.length === 0) {
      throw new KernelOpError('INVALID_PARAMS', 'A prism needs at least one region');
    }
    if (
      params.distances.length === 0 ||
      params.distances.some((value) => !Number.isFinite(value) || Math.abs(value) <= 1e-6)
    ) {
      throw new KernelOpError('INVALID_PARAMS', 'Extrude distance must be a positive number');
    }

    const scope = params.name ?? 'extrude';
    let solid: NamedShape | null = null;
    for (const [regionIndex, region] of regions.entries()) {
      const regionScope = `${scope}/r-${region.key ?? regionIndex}`;
      // Holes are removed with booleans: wire orientation inside a face is easy to
      // get wrong, while cutting the hole prisms is exact and orientation-free.
      let regionSolid = this.extrudeLoop(region.outer, params, regionScope);
      for (const [holeIndex, hole] of region.holes.entries()) {
        const holeSolid = this.extrudeLoop(hole, params, `${regionScope}/h-${holeIndex}`);
        regionSolid = this.booleanNamed(
          regionSolid,
          holeSolid,
          'cut',
          `${regionScope}/hole-${holeIndex}`,
          scope,
          false,
          'hole',
        );
      }
      solid = solid
        ? this.booleanNamed(solid, regionSolid, 'fuse', `${scope}/regions`, scope)
        : regionSolid;
    }
    if (!solid) throw new KernelOpError('OP_FAILED', 'Extrude produced no geometry');

    // Regions that touch are fused into one solid, but OCCT keeps their shared
    // boundaries as extra coplanar faces. Merge them so the top of a union is
    // one face, as a user expects when picking it again.
    const unified = this.unifyNamed(solid.shape, solid.names, scope, scope);
    this.storeShape(shapeId, unified.shape, unified.names);
    return { shapeId, stats: this.countTopology(unified.shape) };
  }

  // Extrudes one face of an existing solid. This is what the Objects panel
  // uses for a face picked on a body: the face itself is swept along its normal,
  // so arcs and holes keep their exact geometry.
  makeFacePrism(params: MakeFacePrismParams): MakeBoxResult {
    const oc = this.requireOc();
    const { shapeId, sourceShapeId, faceId, normal, distances, embed } = params;
    if (!shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    if (!Number.isInteger(faceId) || faceId < 0) {
      throw new KernelOpError('INVALID_PARAMS', 'Face id must be a non-negative integer');
    }
    const normalLength = Math.hypot(normal[0], normal[1], normal[2]);
    if (!Number.isFinite(normalLength) || normalLength <= 1e-9) {
      throw new KernelOpError('INVALID_PARAMS', 'Face normal must be a unit vector');
    }
    if (
      distances.length === 0 ||
      distances.some((value) => !Number.isFinite(value) || Math.abs(value) <= 1e-6)
    ) {
      throw new KernelOpError('INVALID_PARAMS', 'Extrude distance must be a positive number');
    }

    const face = this.findFace(this.getShape(sourceShapeId), faceId);
    if (!face) {
      throw new KernelOpError('INVALID_PARAMS', `Face ${faceId} does not exist on the body`);
    }
    // Only a flat face can be swept into a closed prism; a cylindrical or
    // spherical side would sweep into a self-intersecting shell.
    if (
      new oc.BRepAdaptor_Surface_2(face, true).GetType() !== oc.GeomAbs_SurfaceType.GeomAbs_Plane
    ) {
      throw new KernelOpError('FACE_NOT_PLANAR', `Face ${faceId} is not planar`);
    }
    const [nx, ny, nz] = normal.map((value) => value / normalLength) as [number, number, number];

    // A tool that only stands on the face it was made from touches the body it
    // joins without intersecting it, and the union leaves slivers behind. A
    // sliver of overlap behind the face turns the contact into a real one, so
    // the tool reaches back into material that is already there. A body of its
    // own must not grow, so only a tool does this.
    //
    // The overlap is a part of the first prism, never a second prism stacked on
    // it: on a slanted face two stacked prisms have faces in the very planes of
    // the body, and merging them leaves a seam that stops the later union from
    // joining the tool to the body.
    const first = distances[0]!;
    const embedded = embed && first > 0;
    const scope = params.name ?? 'face-prism';
    const sourceEdges = this.edgeSources(sourceShapeId, faceId);
    let solid: NamedShape | null = null;
    for (const [index, distance] of distances.entries()) {
      // The overlap is part of the first prism, not a second prism stacked on
      // it: on a slanted face two stacked prisms have faces in the very planes
      // of the body, and merging them leaves a seam that stops the later union
      // from joining the tool to the body.
      const overlap = index === 0 && embedded ? FACE_PRISM_EMBED : 0;
      const length = distance + overlap;
      const vector = new oc.gp_Vec_4(nx * length, ny * length, nz * length);
      const prism = new oc.BRepPrimAPI_MakePrism_1(face, vector, false, true);
      if (!prism.IsDone()) {
        throw new KernelOpError('OP_FAILED', 'Extrude failed for a body face');
      }
      let part = prism.Shape();
      const partNames = this.prismFaceNames(
        part,
        prism,
        sourceEdges,
        scope,
        index,
        distances.length,
      );
      if (overlap > 0) {
        // The part grew along the normal, so it moves back into the material
        // by the overlap it was given. The copy keeps the topology, so its
        // names travel with it.
        const back = new oc.gp_Trsf_1();
        back.SetTranslation_1(new oc.gp_Vec_4(-nx * overlap, -ny * overlap, -nz * overlap));
        part = new oc.BRepBuilderAPI_Transform_2(part, back, true).Shape();
      }
      const partShape: NamedShape = { shape: part, names: partNames };
      solid = solid
        ? this.booleanNamed(solid, partShape, 'fuse', `${scope}/sweep-${index}`, scope)
        : partShape;
    }
    if (!solid) throw new KernelOpError('OP_FAILED', 'Extrude produced no geometry');
    const unified = this.unifyNamed(solid.shape, solid.names, scope, scope);
    this.storeShape(shapeId, unified.shape, unified.names);
    return { shapeId, stats: this.countTopology(unified.shape) };
  }

  /**
   * Boundary edges of one face, with the names they already carry. The
   * tessellation is what records both, so a source that was never meshed is
   * meshed on demand.
   */
  private edgeSources(shapeId: string, faceId: number): Array<{ shape: OcctShape; key: string }> {
    if (!this.shapeEdges.has(shapeId)) this.tessellate(shapeId);
    const cache = this.shapeEdges.get(shapeId);
    if (!cache) return [];
    const sources: Array<{ shape: OcctShape; key: string }> = [];
    for (const edge of cache.edges) {
      if (!edge.faceIds.includes(faceId)) continue;
      const shape = cache.shapes.get(edge.id);
      if (shape) sources.push({ shape, key: edge.name ?? `edge-${edge.id}` });
    }
    return sources;
  }

  /**
   * Turns sketch regions around an axis. The profile face is placed at the
   * start angle and then swept to the end angle, so the angles the user sets
   * are exactly the angles the solid occupies.
   */
  makeRevolve(params: MakeRevolveParams): MakeBoxResult {
    this.requireOc();
    const { shapeId, regions } = params;
    if (!shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    if (regions.length === 0) {
      throw new KernelOpError('INVALID_PARAMS', 'A revolve needs at least one region');
    }
    const sweep = revolveSweep(params.startAngle, params.endAngle);
    const scope = params.name ?? 'revolve';
    let solid: NamedShape | null = null;
    for (const [regionIndex, region] of regions.entries()) {
      const regionScope = `${scope}/r-${region.key ?? regionIndex}`;
      // Holes go the same way as a prism: cut the hole solid out of the outer
      // one, which needs no orientation of the contour.
      let regionSolid = this.revolveLoop(region.outer, params, sweep, regionScope);
      for (const [holeIndex, hole] of region.holes.entries()) {
        regionSolid = this.booleanNamed(
          regionSolid,
          this.revolveLoop(hole, params, sweep, `${regionScope}/h-${holeIndex}`),
          'cut',
          `${regionScope}/hole-${holeIndex}`,
          scope,
          false,
          'hole',
        );
      }
      solid = solid
        ? this.booleanNamed(solid, regionSolid, 'fuse', `${scope}/regions`, scope)
        : regionSolid;
    }
    if (!solid) throw new KernelOpError('OP_FAILED', 'Revolve produced no geometry');

    const unified = this.unifyNamed(solid.shape, solid.names, scope, scope);
    this.storeShape(shapeId, unified.shape, unified.names);
    return { shapeId, stats: this.countTopology(unified.shape) };
  }

  /** Turns one face of an existing solid around an axis. */
  makeFaceRevolve(params: MakeFaceRevolveParams): MakeBoxResult {
    const { shapeId, sourceShapeId, faceId, axis } = params;
    if (!shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    if (!Number.isInteger(faceId) || faceId < 0) {
      throw new KernelOpError('INVALID_PARAMS', 'Face id must be a non-negative integer');
    }
    const face = this.findFace(this.getShape(sourceShapeId), faceId);
    if (!face) {
      throw new KernelOpError('INVALID_PARAMS', `Face ${faceId} does not exist on the body`);
    }
    const sweep = revolveSweep(params.startAngle, params.endAngle);
    const scope = params.name ?? 'face-revolve';
    const boundary = this.edgeSources(sourceShapeId, faceId);
    const built = this.revolveFace(face, axis, sweep, scope, boundary);
    const unified = this.unifyNamed(built.shape, built.names, scope, scope);
    this.storeShape(shapeId, unified.shape, unified.names);
    return { shapeId, stats: this.countTopology(unified.shape) };
  }

  /**
   * Threads one or more cylindrical faces of a body (memo, ADR 0060).
   *
   * One lofted tool per face carries the whole thread, so the boolean sees a
   * handful of faces instead of one tool per turn. Longer threads are still the
   * slow case for OCCT's boolean, so a preview uses fewer sections per turn and
   * the exact rebuild runs when the gesture ends.
   */
  makeThread(params: MakeThreadParams): MakeThreadResult {
    const oc = this.requireOc();
    const { shapeId, sourceShapeId } = params;
    if (!shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    const base = this.getShape(sourceShapeId);
    if (params.faces.length === 0) {
      throw new KernelOpError('THREAD_NOT_CYLINDRICAL', 'A thread needs a cylindrical face');
    }
    if (!Number.isFinite(params.pitch) || params.pitch <= 1e-4) {
      throw new KernelOpError('THREAD_PROFILE_INVALID', 'Thread pitch must be positive');
    }
    if (!Number.isFinite(params.height) || params.height <= 1e-4) {
      throw new KernelOpError('THREAD_PROFILE_INVALID', 'Thread height must be positive');
    }
    const angle = Math.min(75, Math.max(20, Number.isFinite(params.angle) ? params.angle : 60));
    const crestFlat = Math.min(
      params.pitch * 0.85,
      Math.max(1e-4, Number.isFinite(params.crestFlat) ? params.crestFlat : params.pitch / 8),
    );
    const rootFlat = Math.max(
      1e-4,
      params.pitch - crestFlat - 2 * params.height * Math.tan((angle * Math.PI) / 360),
    );
    const allowance = Math.max(0, Number.isFinite(params.allowance) ? params.allowance : 0);
    const height = Math.max(params.pitch * 0.15, params.height - allowance);
    // The swept profile leans by the helix angle, so the foot of the tool has to
    // reach well into the material or a rib would only graze the surface and
    // come back as a solid of its own.
    const overlap = Math.max(
      1e-3,
      height * 0.35,
      Number.isFinite(params.overlap) ? params.overlap : 0.05,
    );
    const overrun = Math.max(0, Number.isFinite(params.overrun) ? params.overrun : 0);
    const second = Math.max(0, Number.isFinite(params.second) ? (params.second as number) : 0);
    const axialSign = params.inverted ? -1 : 1;
    const angularSign = (params.hand === 'left' ? -1 : 1) * axialSign;

    const nominal = Number.isFinite(params.diameter) && (params.diameter ?? 0) > 0
      ? (params.diameter as number)
      : null;

    // A single full-length thread on the outside of a plain cylinder is built
    // from its own surface: no helical face is intersected with the cylinder,
    // which is what made the boolean cost about a second per turn.
    const surgeryFace =
      params.faces.length === 1 &&
      params.faces[0]!.external &&
      params.through &&
      Math.abs(params.offset) < 1e-9 &&
      (nominal === null || Math.abs(params.faces[0]!.radius - nominal / 2) < 1e-9) &&
      this.isPlainCylinder(base, params.faces[0]!)
        ? params.faces[0]!
        : null;

    /**
     * The tools of one pair of lengths: the groove, and the rings a size needs.
     */
    const buildTools = (runOff: number, lead: number) => {
      const tools: OcctShape[] = [];
      const sleeves: OcctShape[] = [];
      let applied = 0;
      let spun = 0;

    for (const face of params.faces) {
      if (!Number.isFinite(face.radius) || face.radius <= 1e-4) continue;
      const faceLength = Math.abs(face.end - face.start);
      if (faceLength <= 1e-4) continue;
      let start = params.inverted ? face.end - params.offset : face.start + params.offset;
      // An added rib cannot start outside the body: the offset is a cut tool's
      // way to open the groove before a chamfer, not a way to float material.
      if (params.mode === 'add') start = Math.min(face.end, Math.max(face.start, start));
      const available = params.through
        ? params.inverted
          ? start - face.start
          : face.end - start
        : Math.min(
            params.length,
            params.inverted ? start - face.start : face.end - start,
          );
      if (!Number.isFinite(available) || available <= 1e-4) continue;

      // A chosen standard size decides the surface the thread runs on, not the
      // face it was picked from: M8 on a Ø10 shaft is a Ø8 thread, so the shaft
      // is turned down to the crest first. The tool only runs past an end of the
      // face when the thread reaches it, so what the preview draws is what the
      // cut leaves.
      const surfaceRadius = threadSurfaceRadius({
        faceRadius: face.radius,
        external: face.external,
        mode: params.mode,
        height,
        nominalDiameter: nominal,
      });
      if (!(surfaceRadius > 1e-4)) continue;
      const faceLow = Math.min(face.start, face.end);
      const faceHigh = Math.max(face.start, face.end);
      const threadFrom = start;
      const threadTo = start + available * axialSign;
      const low = Math.min(threadFrom, threadTo);
      const high = Math.max(threadFrom, threadTo);
      // The thread starts exactly at its offset; `second` is the direction that
      // keeps going the other way, so a groove can be walked down a chamfer, and
      // it is the user's handle rather than a fixed run-off. The far end still
      // gets a run-off when it reaches the end of the face, so a through thread
      // opens out of the part instead of stopping on a skin.
      const cutOverrun = params.mode === 'cut' ? runOff : 0;
      // A thread that starts on a face end runs off it, or the groove stops on
      // a skin; everywhere else the first section sits exactly at the offset,
      // and the second direction is what walks it further out.
      const autoLead =
        cutOverrun > 0 && (axialSign > 0 ? low <= faceLow + 1e-9 : high >= faceHigh - 1e-9)
          ? cutOverrun
          : 0;
      const leadLength = params.mode === 'cut' ? Math.max(lead, autoLead) : 0;
      const tail =
        cutOverrun > 0 && (axialSign > 0 ? high >= faceHigh - 1e-9 : low <= faceLow + 1e-9)
          ? cutOverrun
          : 0;
      const spanLow = low - leadLength;
      const spanHigh = high + tail;

      // Turning down to the nominal (or building up to it) is a plain cylinder
      // cut, and it goes in the same boolean as the groove: one result, one
      // history, so the faces that do not belong to the thread keep their names.
      // Only the direction the operation can move the surface counts: a cut
      // takes material off, an add puts it on.
      const adjust =
        params.mode === 'cut'
          ? face.radius > surfaceRadius + threadSleeveTolerance(height)
          : face.radius < surfaceRadius - threadSleeveTolerance(height);
      // A cut with no ring to turn first starts at the surface the material is
      // actually at: a groove placed a hundredth outside the bore is a tool that
      // floats in the hole, and the intersector cuts nothing with it.
      const toolRadius =
        params.mode === 'cut' && !adjust ? face.radius : surfaceRadius;
      if (adjust) {
        // The section reaches about half a pitch past each end of the span, and
        // a turned band that stopped at the span would leave the first and last
        // threads on the old diameter.
        const pad = params.pitch;
        const adjustment = this.threadSleeve(
          face,
          surfaceRadius,
          Math.min(spanLow, spanHigh) - pad,
          Math.max(spanLow, spanHigh) + pad,
        );
        if (adjustment) sleeves.push(adjustment);
      }
      if (surgeryFace && !params.ghost) {
        applied += available;
        spun += available / params.pitch;
        continue;
      }

      const tool = this.threadSweepTool({
        axisOrigin: face.axisOrigin,
        axis: face.axis,
        radius: toolRadius,
        z0: start - axialSign * leadLength,
        length: available + leadLength + tail,
        pitch: params.pitch,
        angle,
        height,
        crestFlat,
        rootFlat,
        overlap,
        rib: params.mode === 'add',
        external: face.external,
        axialSign,
        angularSign,
        sectionsPerTurn: Math.max(8, params.sectionsPerTurn ?? 24),
      });
      if (tool) {
        // A tool that reaches past the end of the face hands the boolean a volume
        // it cannot classify: with a negative offset the thread starts outside
        // the body and the whole cut silently does nothing. Trimmed to the face
        // ends, the tool meets the body on its own planes, which it handles.
        // The overrun past a face end is what opens the groove through a chamfer
        // or a cut-off face, so it has to survive; only material the thread
        // drags outside the face for another reason (a negative offset) is cut
        // away, or the boolean has a volume it cannot classify.
        // The material of a face lives between its two ends, plus the run-off
        // that reaches a chamfer. A second direction that walks further takes
        // nothing away, and the volume it hands the boolean outside the body is
        // one the intersector refuses outright: it is cut back to the face.
        const trimLow = faceLow - runOff;
        const trimHigh = faceHigh + runOff;
        const outside =
          params.mode === 'cut' &&
          (Math.min(spanLow, spanHigh) < trimLow - 1e-9 ||
            Math.max(spanLow, spanHigh) > trimHigh + 1e-9);
        const trimmed = outside
          ? this.trimToPlanes(tool, face.axisOrigin, face.axis, trimLow, trimHigh)
          : null;
        tools.push(trimmed ?? tool);
      }
      applied += available;
      spun += available / params.pitch;
    }
      return { tools, sleeves, applied, spun };
    };

    // A thread that reaches no face end has one tool whatever the run-off is,
    // so the first build is also the last one; the others are tried only when a
    // face end makes the run-off matter.
    // A helical cut either classifies or it does not, and which run-off it
    // accepts is a lottery: on one M10 nut 0, 1.5, 3 and 4.5 mm cut cleanly
    // while 0.1, 0.75, 1.62 and 2.25 cut nothing. So a few lengths are tried,
    // each on a fresh copy of the body.
    const candidates: Array<{ runOff: number; second: number }> = [];
    for (const runOff of [overrun, params.pitch, 0]) {
      for (const secondTry of [second, Math.max(second, runOff)]) {
        if (!Number.isFinite(runOff) || runOff < 0) continue;
        if (!Number.isFinite(secondTry) || secondTry < 0) continue;
        if (
          candidates.some(
            (value) =>
              Math.abs(value.runOff - runOff) < 1e-9 && Math.abs(value.second - secondTry) < 1e-9,
          )
        ) {
          continue;
        }
        candidates.push({ runOff, second: secondTry });
      }
    }
    const first = buildTools(candidates[0]!.runOff, candidates[0]!.second);
    if (!surgeryFace && first.tools.length === 0 && first.sleeves.length === 0) {
      throw new KernelOpError('THREAD_TOO_SHORT', 'The thread would be empty');
    }
    const appliedLength = first.applied;
    const turns = first.spun;

    const surgery = surgeryFace
      ? this.threadScrewSolid({
          axisOrigin: surgeryFace.axisOrigin,
          axis: surgeryFace.axis,
          ...(() => {
            const [e1, e2] = axisFrame(normalize3(surgeryFace.axis));
            return { e1, e2 };
          })(),
          radius: surgeryFace.radius,
          zStart: Math.min(surgeryFace.start, surgeryFace.end),
          zEnd: Math.max(surgeryFace.start, surgeryFace.end),
          pitch: params.pitch,
          height,
          crestFlat,
          rootFlat,
          direction:
            params.mode === 'cut'
              ? surgeryFace.external
                ? -1
                : 1
              : surgeryFace.external
                ? 1
                : -1,
          angularSign,
          axialSign,
          overhang: Math.max(params.pitch, 1e-3),
          samplesPerTurn: Math.max(12, params.sectionsPerTurn ?? 24),
        })
      : null;

    let toolShapeId: string | undefined;
    if (params.ghost && first.tools.length > 0) {
      toolShapeId = `${shapeId}:tool`;
      this.storeShape(toolShapeId, this.compound(first.tools));
    }

    // One attempt: bring the body to the size, then cut the groove with the
    // given tools. A helical cut that the intersector cannot classify comes back
    // as the body it started from, sometimes with holes in it, and it never
    // reports a failure - so the result is checked, and the whole attempt is
    // tried again with another run-off.
    const attempt = (tools: OcctShape[], sleeves: OcctShape[]) => {
      // A boolean splits its argument in place, so every attempt works on its
      // own copy: without that a refused attempt leaves the next one a body that
      // is already cut into pieces.
      let current = this.copyShape(base) ?? base;
      let mapped: number[] | null = null;

      if (sleeves.length > 0) {
        const args = new oc.TopTools_ListOfShape_1();
        args.Append_1(current);
        const sleevesList = new oc.TopTools_ListOfShape_1();
        for (const sleeve of sleeves) sleevesList.Append_1(sleeve);
        const maker =
          params.mode === 'cut' ? new oc.BRepAlgoAPI_Cut_1() : new oc.BRepAlgoAPI_Fuse_1();
        maker.SetArguments(args);
        maker.SetTools(sleevesList);
        maker.Build();
        const shaped = maker.IsDone() ? maker.Shape() : null;
        for (const sleeve of sleeves) sleeve.delete?.();
        if (!shaped || shaped.IsNull() || this.countTopology(shaped).faces === 0) {
          throw new KernelOpError('THREAD_FAILED', 'The body could not be brought to the size');
        }
        mapped = this.facesFromBase(shaped, current);
        current = shaped;
      }

      const argumentsList = new oc.TopTools_ListOfShape_1();
      argumentsList.Append_1(current);
      // The turns are separate solids with coincident caps; cutting with them as
      // a compound leaves a wall where each pair meets, so they are joined first
      // and the groove is cut with one tool.
      const joined = tools.length === 1 ? tools[0]! : this.fuseTools(tools);
      const toolsList = new oc.TopTools_ListOfShape_1();
      toolsList.Append_1(joined);
      const maker =
        params.mode === 'cut' ? new oc.BRepAlgoAPI_Cut_1() : new oc.BRepAlgoAPI_Fuse_1();
      maker.SetArguments(argumentsList);
      maker.SetTools(toolsList);
      maker.Build();
      if (!maker.IsDone()) {
        for (const tool of tools) tool.delete?.();
        throw new KernelOpError('THREAD_FAILED', 'The thread boolean did not finish');
      }
      const shaped = maker.Shape();
      if (shaped.IsNull() || this.countTopology(shaped).faces === 0) {
        throw new KernelOpError('THREAD_FAILED', 'The thread boolean produced an empty shape');
      }
      // A helical cut that the intersector could not classify comes back as the
      // body it started from, sometimes with holes, and never reports a failure.
      // Two checks catch that: the shell has to close, and the body has to have
      // exchanged the volume of the tool it was cut with.
      const closed = (() => {
        try {
          return new oc.BRepCheck_Analyzer(shaped, false).IsValid_2();
        } catch {
          return false;
        }
      })();
      const toolVolume = Math.abs(this.shapeVolume(joined));
      const exchanged = Math.abs(this.shapeVolume(shaped) - this.shapeVolume(current));
      if (!closed || !(exchanged > toolVolume * 0.3 && exchanged < toolVolume * 1.1)) {
        throw new KernelOpError(
          'THREAD_FAILED',
          'The thread boolean left the body it started from',
        );
      }
      const hop = this.facesFromBase(shaped, current);
      mapped = mapped ? hop.map((index) => (index >= 0 ? (mapped![index] ?? -1) : -1)) : hop;
      for (const tool of tools) tool.delete?.();
      return { result: shaped, faces: mapped ?? [] };
    };

    let result: OcctShape | null = null;
    let facesFromBase: number[] = [];
    let failure: unknown = null;
    if (surgery) {
      result = surgery;
      for (const tool of first.tools) tool.delete?.();
    } else {
      for (let index = 0; index < candidates.length; index += 1) {
        const built =
          index === 0
            ? first
            : buildTools(candidates[index]!.runOff, candidates[index]!.second);
        if (built.tools.length === 0 && built.sleeves.length === 0) continue;
        try {
          const outcome = attempt(built.tools, built.sleeves);
          result = outcome.result;
          facesFromBase = outcome.faces;
          break;
        } catch (error) {
          failure = error;
        }
      }
      if (!result) {
        throw failure instanceof KernelOpError
          ? failure
          : new KernelOpError('THREAD_FAILED', 'The thread boolean could not build the groove');
      }
    }
    const stats = this.countTopology(result);
    const scope = params.name ?? 'thread';
    const baseNames = this.namesOf(sourceShapeId);
    // Faces the thread did not touch keep their names, so a later fillet or
    // sketch still finds the rim it knows. Only the new thread faces are named
    // by this operation.
    const names: ShapeNames | undefined = baseNames
      ? (() => {
          const faces: string[] = [];
          const aliases: string[][] = [];
          const owners: string[] = [];
          for (let index = 0; index < stats.faces; index += 1) {
            const from = facesFromBase[index] ?? -1;
            const inherited = from >= 0 ? baseNames.faces[from] : undefined;
            if (inherited) {
              faces.push(inherited);
              aliases.push(baseNames.aliases[from] ?? [inherited]);
              owners.push(baseNames.owners[from] ?? scope);
            } else {
              const created = `${scope}/thread/${index}`;
              faces.push(created);
              aliases.push([created]);
              owners.push(scope);
            }
          }
          return { faces, aliases, owners };
        })()
      : createShapeNames(
          Array.from({ length: stats.faces }, (_, index) => `thread/${index}`),
          scope,
          scope,
        );
    this.storeShape(shapeId, result, names);
    this.fineShapes.add(shapeId);
    return {
      shapeId,
      stats,
      appliedLength,
      turns,
      ...(toolShapeId ? { toolShapeId } : {}),
      facesFromBase,
    };
  }

  /**
   * The thread tool of one face: the profile swept along the helix, one turn at
   * a time. A loft between rotated sections does not make a helix - its straight
   * chords dive inside the cylinder, so the tool only grazes the surface and the
   * boolean leaves a row of windows. Every turn is therefore swept on its own
   * helix and the turns are gathered into one compound; the section each turn
   * ends on is the section the next one starts from.
   */
  private threadSweepTool(spec: {
    axisOrigin: Vec3;
    axis: Vec3;
    radius: number;
    z0: number;
    length: number;
    pitch: number;
    angle: number;
    height: number;
    crestFlat: number;
    rootFlat: number;
    overlap: number;
    rib: boolean;
    external: boolean;
    axialSign: number;
    angularSign: number;
    sectionsPerTurn: number;
  }): OcctShape | null {
    if (spec.length <= 1e-5) return null;
    if (spec.height >= spec.radius * 0.9) return null;
    const axis = normalize3(spec.axis);
    const [e1, e2] = axisFrame(axis);
    const direction = spec.rib
      ? spec.external
        ? 1
        : -1
      : spec.external
        ? -1
        : 1;
    const profile = threadProfilePoints(
      spec.rib,
      spec.pitch,
      spec.crestFlat,
      spec.rootFlat,
      spec.height,
      spec.overlap,
      Math.tan((spec.angle * Math.PI) / 360),
    );
    const turns = spec.length / spec.pitch;
    const wholeTurns = Math.floor(turns + 1e-9);
    const rest = spec.length - wholeTurns * spec.pitch;
    const samplesPerTurn = Math.max(8, spec.sectionsPerTurn);
    const radii = profile.map(([, radial]) => radial);
    const spineRadius =
      spec.radius + (direction * (Math.max(...radii) + Math.min(...radii))) / 2;
    // One arc per turn: the whole spine is fitted arc by arc and swept in a
    // single pipe, so the tool has a cap only at each end of the thread and no
    // cap inside the groove it cuts.
    const arc = (from: number, to: number) => ({
      zFrom: spec.z0 + spec.axialSign * from,
      zTo: spec.z0 + spec.axialSign * to,
      thetaFrom: spec.angularSign * 2 * Math.PI * (from / spec.pitch),
      thetaTo: spec.angularSign * 2 * Math.PI * (to / spec.pitch),
      samples: Math.max(4, Math.round((samplesPerTurn * (to - from)) / spec.pitch)),
    });
    const segments = [];
    for (let turn = 0; turn < wholeTurns; turn += 1) {
      segments.push(arc(turn * spec.pitch, (turn + 1) * spec.pitch));
    }
    if (rest > 1e-6) segments.push(arc(wholeTurns * spec.pitch, spec.length));

    const sweep = (parts: Array<ReturnType<typeof arc>>): OcctShape | null =>
      this.sweepThreadTurn({
        origin: spec.axisOrigin,
        axis,
        e1,
        e2,
        spineRadius,
        radius: spec.radius,
        direction,
        profile,
        segments: parts,
      });

    // One fit over the whole helix is the best tool - a single sweep has no cap
    // inside the material - but a long helix is poorly conditioned for a single
    // spline, so the arcs of the turns are tried next and single turns last.
    const oneArc = sweep([arc(0, spec.length)]);
    if (oneArc) return oneArc;
    if (segments.length > 1) {
      const whole = sweep(segments);
      if (whole) return whole;
    }

    // A pipe over the whole thread is the tool; when the sweep refuses the
    // shape, the turns are swept one by one and cut as a compound.
    const tools: OcctShape[] = [];
    for (const segment of segments) {
      const tool = sweep([segment]);
      if (!tool) return null;
      tools.push(tool);
    }
    if (tools.length === 0) return null;
    return tools.length === 1 ? tools[0]! : this.compound(tools);
  }

  /** A point of the screw surface: sweep `s`, profile offset `a`, depth `d`. */
  private screwPoint(spec: ThreadScrewSpec, s: number, a: number, d: number): Vec3 {
    const theta = spec.angularSign * s;
    const axial = spec.zStart + spec.axialSign * ((spec.pitch * s) / (Math.PI * 2)) + a;
    const radius = spec.radius + spec.direction * d;
    const cos = Math.cos(theta) * radius;
    const sin = Math.sin(theta) * radius;
    const [e1x, e1y, e1z] = spec.e1;
    const [e2x, e2y, e2z] = spec.e2;
    return [
      spec.axisOrigin[0] + spec.axis[0] * axial + cos * e1x + sin * e2x,
      spec.axisOrigin[1] + spec.axis[1] * axial + cos * e1y + sin * e2y,
      spec.axisOrigin[2] + spec.axis[2] * axial + cos * e1z + sin * e2z,
    ];
  }

  /**
   * The threaded cylinder built directly from its surface instead of cutting it
   * out of a plain one. The lateral surface is the four strips the thread form
   * is made of - two flanks, the root, the crest land - as ruled surfaces
   * between helices; each helix is one fit, shared by every strip that touches
   * it. The strips run past both ends and are trimmed by the end planes, and
   * the openings left by the trim are closed with faces of their own wires, so
   * no helical face is ever intersected with the cylinder.
   */
  private threadScrewSolid(spec: ThreadScrewSpec): OcctShape | null {
    const oc = this.requireOc();
    if (spec.height >= spec.radius * 0.9) return null;
    const top = spec.pitch - spec.crestFlat;
    const loop: Array<[number, number]> = [
      [-top / 2, 0],
      [-spec.rootFlat / 2, spec.height],
      [spec.rootFlat / 2, spec.height],
      [top / 2, 0],
      [spec.pitch - top / 2, 0],
    ];
    // One helix per radius: every profile point at the same depth travels the
    // same curve, only shifted along the axis by its own offset.
    const helices = new Map<number, OcctShape>();
    const helixFor = (index: number, turn: number): OcctShape | null => {
      const [a, d] = loop[index] ?? [0, 0];
      const first = loop.find(([, depth]) => Math.abs(depth - d) < 1e-9)?.[0] ?? a;
      const key = Math.round(d * 1e6);
      let base = helices.get(key);
      if (!base) {
        const samples = Math.max(8, Math.ceil(spec.samplesPerTurn) + 1);
        const poles = new oc.TColgp_Array1OfPnt_2(1, samples);
        for (let step = 0; step < samples; step += 1) {
          const s = (Math.PI * 2 * step) / (samples - 1);
          const [x, y, z] = this.screwPoint(spec, s, first, d);
          poles.SetValue(step + 1, new oc.gp_Pnt_3(x, y, z));
        }
        const fit = new oc.GeomAPI_PointsToBSpline_2(
          poles,
          3,
          8,
          oc.GeomAbs_Shape.GeomAbs_C2,
          1e-7,
        );
        if (!fit.IsDone()) return null;
        const edge = new oc.BRepBuilderAPI_MakeEdge_24(
          new oc.Handle_Geom_Curve_2(fit.Curve().get()),
        );
        if (!edge.IsDone()) return null;
        const wire = new oc.BRepBuilderAPI_MakeWire_2(edge.Edge());
        if (!wire.IsDone()) return null;
        base = wire.Wire();
        helices.set(key, base);
      }
      const shift = spec.axialSign * spec.pitch * turn + (a - first) * spec.axialSign;
      const move = new oc.gp_Trsf_1();
      move.SetTranslation_1(
        new oc.gp_Vec_4(spec.axis[0] * shift, spec.axis[1] * shift, spec.axis[2] * shift),
      );
      const copy = new oc.BRepBuilderAPI_Transform_2(base, move, true);
      const shape = copy.Shape();
      return shape.IsNull() ? null : shape;
    };

    const turns = Math.ceil((spec.zEnd - spec.zStart) / spec.pitch) + 2;
    const pieces: OcctShape[] = [];
    for (let turn = -1; turn < turns; turn += 1) {
      const loft = new oc.BRepOffsetAPI_ThruSections(false, true, 1e-6);
      loft.CheckCompatibility(false);
      for (let index = 0; index < loop.length; index += 1) {
        const wire = helixFor(index, turn);
        if (!wire) return null;
        loft.AddWire(oc.TopoDS.Wire_1(wire));
      }
      loft.Build();
      if (!loft.IsDone()) return null;
      const piece = loft.Shape();
      if (piece.IsNull()) return null;
      pieces.push(piece);
    }
    const lateral = this.compound(pieces);

    const trimmed = this.trimToPlanes(lateral, spec.axisOrigin, spec.axis, spec.zStart, spec.zEnd);
    if (!trimmed) return null;

    const bounds = new oc.ShapeAnalysis_FreeBounds_2(trimmed, 1e-4, false, true);
    const openings = bounds.GetClosedWires();
    const caps: OcctShape[] = [];
    const explorer = new oc.TopExp_Explorer_2(
      openings,
      oc.TopAbs_ShapeEnum.TopAbs_WIRE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (explorer.More()) {
      const face = new oc.BRepBuilderAPI_MakeFace_15(oc.TopoDS.Wire_1(explorer.Current()), true);
      if (face.IsDone()) caps.push(face.Face());
      explorer.Next();
    }
    if (caps.length !== 2) return null;

    const sewing = new oc.BRepBuilderAPI_Sewing(1e-5, true, true, true, true);
    sewing.Add(trimmed);
    for (const cap of caps) sewing.Add(cap);
    sewing.Perform(new oc.Handle_Message_ProgressIndicator_1());
    const sewed = sewing.SewedShape();
    if (sewed.IsNull()) return null;
    const shells = this.subShapesOf(sewed, oc.TopAbs_ShapeEnum.TopAbs_SHELL);
    if (shells.length !== 1) return null;
    const maker = new oc.BRepBuilderAPI_MakeSolid_3(oc.TopoDS.Shell_1(shells[0]!));
    if (!maker.IsDone()) return null;
    const solid = maker.Solid();
    if (solid.IsNull()) return null;
    const volume = this.shapeVolume(solid);
    if (!Number.isFinite(volume) || volume <= 0) return null;
    try {
      if (!new oc.BRepCheck_Analyzer(solid, true).IsValid_2()) return null;
    } catch {
      return null;
    }
    return solid;
  }

  /**
   * True when the body is exactly the cylinder the thread sits on, which is the
   * case the surface build can replace outright.
   */
  private isPlainCylinder(shape: OcctShape, face: ThreadFaceInput): boolean {
    const length = Math.abs(face.end - face.start);
    if (length <= 1e-4) return false;
    const expected = Math.PI * face.radius * face.radius * length;
    const actual = this.shapeVolume(shape);
    return Number.isFinite(actual) && Math.abs(actual - expected) <= Math.max(1e-6, expected * 1e-6);
  }

  /** Joins the per-turn tools into the one solid the groove is cut with. */
  private fuseTools(tools: readonly OcctShape[]): OcctShape {
    const oc = this.requireOc();
    const argumentsList = new oc.TopTools_ListOfShape_1();
    argumentsList.Append_1(tools[0]!);
    const toolsList = new oc.TopTools_ListOfShape_1();
    for (const tool of tools.slice(1)) toolsList.Append_1(tool);
    const maker = new oc.BRepAlgoAPI_Fuse_1();
    maker.SetArguments(argumentsList);
    maker.SetTools(toolsList);
    maker.Build();
    if (!maker.IsDone()) return this.compound([...tools]);
    // The caps of neighbouring turns sit on the same surface, so the joined
    // solid keeps them as internal walls unless the same-domain faces are
    // unified away.
    maker.SimplifyResult?.(true, true, 1e-6);
    return maker.Shape();
  }

  /**
   * The plain cylinder a nominal size needs under the thread: a cut turns the
   * body down to it, an add builds it up. It is a cylinder, not a helical face,
   * so it costs the boolean almost nothing.
   */
  private threadSleeve(
    face: ThreadFaceInput,
    radius: number,
    zLow: number,
    zHigh: number,
  ): OcctShape | null {
    const oc = this.requireOc();
    const span = zHigh - zLow;
    if (!(span > 1e-6)) return null;
    const axis = normalize3(face.axis);
    const base: Vec3 = [
      face.axisOrigin[0] + axis[0] * zLow,
      face.axisOrigin[1] + axis[1] * zLow,
      face.axisOrigin[2] + axis[2] * zLow,
    ];
    const cylinder = (cylinderRadius: number): OcctShape =>
      new oc.BRepPrimAPI_MakeCylinder_3(
        new oc.gp_Ax2_3(
          new oc.gp_Pnt_3(base[0], base[1], base[2]),
          new oc.gp_Dir_4(axis[0], axis[1], axis[2]),
        ),
        cylinderRadius,
        span,
      ).Shape();
    try {
      // A ring between the face and the target, cut or added: a solid cylinder
      // would bore a shaft out or fill a hole in, and the thread would end up on
      // the wrong side of the wall.
      const outer = cylinder(Math.max(face.radius, radius) + Math.max(span * 0.5, 1e-3));
      const inner = cylinder(Math.min(face.radius, radius));
      const argumentsList = new oc.TopTools_ListOfShape_1();
      argumentsList.Append_1(outer);
      const toolsList = new oc.TopTools_ListOfShape_1();
      toolsList.Append_1(inner);
      const maker = new oc.BRepAlgoAPI_Cut_1();
      maker.SetArguments(argumentsList);
      maker.SetTools(toolsList);
      maker.Build();
      if (!maker.IsDone()) return null;
      const ring = maker.Shape();
      return ring.IsNull() ? null : ring;
    } catch {
      return null;
    }
  }

  /** An independent copy of a shape, for an attempt that may fail half way. */
  private copyShape(shape: OcctShape): OcctShape | null {
    const oc = this.requireOc();
    try {
      const copy = new oc.BRepBuilderAPI_Copy_2(shape, true, true);
      const copied = copy.Shape();
      return copied.IsNull() ? null : copied;
    } catch {
      return null;
    }
  }

  /** Cuts everything outside the two end planes off a shape. */
  private trimToPlanes(
    shape: OcctShape,
    origin: Vec3,
    axis: Vec3,
    zStart: number,
    zEnd: number,
  ): OcctShape | null {
    const oc = this.requireOc();
    const reach = Math.max(zEnd - zStart, 1) * 4;
    const [e1, e2] = axisFrame(normalize3(axis));
    const boxAt = (from: number): OcctShape => {
      // The cutting box lives in the axis frame, so the planes are square to the
      // thread however the face is oriented.
      const corner: Vec3 = [0, 1, 2].map(
        (index) =>
          origin[index]! +
          axis[index]! * from -
          (e1[index]! + e2[index]!) * reach,
      ) as Vec3;
      return new oc.BRepPrimAPI_MakeBox_4(
        new oc.gp_Ax2_2(
          new oc.gp_Pnt_3(corner[0], corner[1], corner[2]),
          new oc.gp_Dir_4(axis[0], axis[1], axis[2]),
          new oc.gp_Dir_4(e1[0], e1[1], e1[2]),
        ),
        reach * 2,
        reach * 2,
        reach,
      ).Shape();
    };
    const argumentsList = new oc.TopTools_ListOfShape_1();
    argumentsList.Append_1(shape);
    const toolsList = new oc.TopTools_ListOfShape_1();
    toolsList.Append_1(boxAt(zStart - reach));
    toolsList.Append_1(boxAt(zEnd));
    const maker = new oc.BRepAlgoAPI_Cut_1();
    maker.SetArguments(argumentsList);
    maker.SetTools(toolsList);
    maker.Build();
    if (!maker.IsDone()) return null;
    const trimmed = maker.Shape();
    return trimmed.IsNull() ? null : trimmed;
  }

  /** One turn of a thread tool: a closed profile carried along its helix. */
  private sweepThreadTurn(spec: {
    origin: Vec3;
    axis: Vec3;
    e1: Vec3;
    e2: Vec3;
    spineRadius: number;
    radius: number;
    direction: number;
    profile: ReadonlyArray<[number, number]>;
    /** Consecutive arcs of one helix, swept as a single pipe. */
    segments: ReadonlyArray<{
      zFrom: number;
      zTo: number;
      thetaFrom: number;
      thetaTo: number;
      samples: number;
    }>;
  }): OcctShape | null {
    const oc = this.requireOc();
    const point = (axial: number, radius: number, theta: number): Vec3 => {
      const [e1x, e1y, e1z] = spec.e1;
      const [e2x, e2y, e2z] = spec.e2;
      const cos = Math.cos(theta) * radius;
      const sin = Math.sin(theta) * radius;
      return [
        spec.origin[0] + spec.axis[0] * axial + cos * e1x + sin * e2x,
        spec.origin[1] + spec.axis[1] * axial + cos * e1y + sin * e2y,
        spec.origin[2] + spec.axis[2] * axial + cos * e1z + sin * e2z,
      ];
    };
    const at = (axial: number, radius: number, theta: number): OcctPoint3 => {
      const [x, y, z] = point(axial, radius, theta);
      return new oc.gp_Pnt_3(x, y, z);
    };
    // Each arc of the helix is fitted on its own and the arcs are joined into
    // one wire: a single fit over a thread of many turns drifts, and a wire of
    // short fits still sweeps as one pipe, so the tool has no cap inside the
    // material.
    const arcEdge = (segment: (typeof spec.segments)[number]) => {
      const steps = Math.max(2, segment.samples);
      const poles = new oc.TColgp_Array1OfPnt_2(1, steps + 1);
      for (let index = 0; index <= steps; index += 1) {
        const t = index / steps;
        poles.SetValue(
          index + 1,
          at(
            segment.zFrom + (segment.zTo - segment.zFrom) * t,
            spec.spineRadius,
            segment.thetaFrom + (segment.thetaTo - segment.thetaFrom) * t,
          ),
        );
      }
      const fit = new oc.GeomAPI_PointsToBSpline_2(
        poles,
        3,
        8,
        oc.GeomAbs_Shape.GeomAbs_C2,
        1e-7,
      );
      if (!fit.IsDone()) return null;
      const edge = new oc.BRepBuilderAPI_MakeEdge_24(
        new oc.Handle_Geom_Curve_2(fit.Curve().get()),
      );
      return edge.IsDone() ? edge.Edge() : null;
    };
    const first = spec.segments[0];
    if (!first) return null;
    const firstEdge = arcEdge(first);
    if (!firstEdge) return null;
    const spine = new oc.BRepBuilderAPI_MakeWire_2(firstEdge);
    for (const segment of spec.segments.slice(1)) {
      const edge = arcEdge(segment);
      if (!edge) return null;
      spine.Add_1(edge);
    }
    if (!spine.IsDone()) return null;
    const outline = new oc.BRepBuilderAPI_MakePolygon_1();
    for (const [along, radial] of spec.profile) {
      outline.Add_1(
        at(first.zFrom + along, spec.radius + radial * spec.direction, first.thetaFrom),
      );
    }
    outline.Close();
    const pipe = new oc.BRepOffsetAPI_MakePipeShell(spine.Wire());
    // Frenet keeps the profile square to the path, so the thread form stays
    // square to the thread rather than twisting with it.
    pipe.SetMode_1(true);
    pipe.Add_1(outline.Wire(), false, false);
    pipe.Build();
    if (!pipe.IsDone()) return null;
    pipe.MakeSolid();
    let tool = pipe.Shape();
    if (tool.IsNull()) return null;
    let volume = this.shapeVolume(tool);
    if (!Number.isFinite(volume) || Math.abs(volume) < 1e-6) return null;
    if (volume < 0) tool = tool.Reversed();
    if (this.countTopology(tool).solids === 0) {
      const solid = this.ensureSolid(tool);
      if (!solid) return null;
      tool = solid;
      volume = this.shapeVolume(tool);
      if (!Number.isFinite(volume) || volume <= 0) return null;
    }
    // A swept helical face usually trips BRepCheck on parameter agreement while
    // still cutting correctly, so the tool is not judged on its own: the body it
    // leaves behind is what has to be valid, and `makeThread` checks that.
    return tool;
  }

  booleanShape(params: BooleanParams): MakeBoxResult {
    const { shapeId, baseShapeId, toolShapeId, op } = params;
    if (!shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    const base = this.getShape(baseShapeId);
    const tool = this.getShape(toolShapeId);
    const maker = this.booleanMaker(base, tool, op, true);
    const fused = maker.Shape();
    const scope = params.name ?? 'boolean';
    let history: OcctHistory | null;
    try {
      history = maker.History().get();
    } catch {
      history = null;
    }
    const baseNames = this.namesOf(baseShapeId);
    const toolNames = this.namesOf(toolShapeId);
    const sources = [
      ...(baseNames ? [{ shape: base, names: baseNames }] : []),
      ...(toolNames ? [{ shape: tool, names: toolNames, prefix: 'tool' }] : []),
    ];
    let shape = fused;
    let names =
      history && sources.length > 0
        ? this.nameFromHistory({
            result: shape,
            mapper: history,
            sources,
            scope,
            owner: scope,
            reown: params.reown,
          })
        : undefined;
    if (op === 'fuse') {
      const unified = this.unifyNamed(shape, names, scope, scope);
      shape = unified.shape;
      names = unified.names;
    }
    this.storeShape(shapeId, shape, names);
    const result: MakeBoxResult = { shapeId, stats: this.countTopology(shape) };
    // A cut trims the faces around the tool and `IsSame` loses them, so the
    // boolean itself is asked where each face came from.
    if (params.trackFaces) result.facesFromBase = this.mappedFaces(maker, shape, base);
    return result;
  }

  /**
   * One request for many placements of the same tool. Copies that keep apart
   * are gathered into one compound, which OCCT intersects with the base in a
   * single pass: an array of twenty bosses costs one boolean instead of twenty.
   *
   * Copies that overlap are another matter. A boolean reads each of its two
   * arguments as a set of shapes that do not overlap one another, and a copy
   * hidden inside another is simply not applied — a row of cubes spaced closer
   * than their own size would lose every second cube. So overlapping copies are
   * applied in turn, which is what the caller would do anyway; only the round
   * trips are saved.
   */
  booleanAll(params: BooleanAllParams): MakeBoxResult {
    const { shapeId, op } = params;
    if (!shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    if (params.tools.length === 0) {
      throw new KernelOpError('INVALID_PARAMS', 'A boolean needs at least one tool');
    }
    const base = this.getShape(params.baseShapeId);
    const placed = params.tools.map((tool) => this.copyAt(tool.sourceShapeId, tool.matrix));
    const scope = params.name ?? 'boolean';
    const baseSource = this.namesOf(params.baseShapeId)
      ? { shape: base, names: this.namesOf(params.baseShapeId)! }
      : undefined;
    const placedSources = params.tools.map((tool, index) => {
      const names = this.namesOf(tool.sourceShapeId);
      if (!names) return undefined;
      const key = tool.key ?? (params.tools.length > 1 ? `tool-${index}` : undefined);
      return { shape: placed[index]!, names: key ? prefixShapeNames(names, key) : names };
    });

    let shape: OcctShape;
    let names: ShapeNames | undefined;
    let owners: number[] | undefined;
    if (this.apartFromEachOther(placed)) {
      const tool = placed.length === 1 ? placed[0]! : this.compound(placed);
      const maker = this.booleanMaker(base, tool, op, true);
      const fused = maker.Shape();
      let history: OcctHistory | null;
      try {
        history = maker.History().get();
      } catch {
        history = null;
      }
      const sources = [
        ...(baseSource ? [baseSource] : []),
        ...placedSources.filter((source): source is { shape: OcctShape; names: ShapeNames } =>
          Boolean(source),
        ),
      ];
      names =
        history && sources.length > 0
          ? this.nameFromHistory({
              result: fused,
              mapper: history,
              sources,
              scope,
              owner: scope,
              reown: params.reown,
            })
          : undefined;
      shape = fused;
      if (params.trackFaces) owners = this.mappedFaces(maker, shape, base);
    } else {
      let current: NamedShape = { shape: base, names: baseSource?.names };
      for (const [index, tool] of placed.entries()) {
        const step = this.booleanNamed(
          current,
          placedSources[index] ?? { shape: tool },
          op,
          `${scope}/step-${index}`,
          scope,
          params.reown,
        );
        if (params.trackFaces) {
          // Each step maps its own result onto what it was given, so the run is
          // walked back to the faces of the base the caller knows.
          const stepMap = this.mappedFaces(step.maker, step.shape, current.shape);
          owners = stepMap.map((from) => (from >= 0 ? (owners ? (owners[from] ?? -1) : from) : -1));
        }
        current = step;
      }
      shape = current.shape;
      names = current.names;
    }
    if (op === 'fuse') {
      const faces = owners?.length;
      const unified = this.unifyNamed(shape, names, scope, scope);
      shape = unified.shape;
      names = unified.names;
      // A merge reorders faces; a mapping that no longer lines up would name
      // the wrong operation for a face, so it is left out instead.
      if (faces !== undefined && this.countTopology(shape).faces !== faces) owners = undefined;
    }

    this.storeShape(shapeId, shape, names);
    const result: MakeBoxResult = { shapeId, stats: this.countTopology(shape) };
    if (owners) result.facesFromBase = owners;
    return result;
  }

  /** Whether the boxes of the shapes keep clear of one another. */
  private apartFromEachOther(shapes: readonly OcctShape[]): boolean {
    const oc = this.requireOc();
    // The plain box, not the optimal one: it is a hundred times cheaper on a
    // curved surface and it only ever comes out larger, which sends a doubtful
    // run down the careful path instead of the wrong way.
    const boxes = shapes.map((shape) => {
      const box = new oc.Bnd_Box_1();
      oc.BRepBndLib.Add(shape, box, false);
      return {
        min: [box.GetXmin(), box.GetYmin(), box.GetZmin()],
        max: [box.GetXmax(), box.GetYmax(), box.GetZmax()],
      };
    });
    // Boxes that touch are not clear of each other: their faces still interfere.
    const slack = 1e-6;
    for (let first = 0; first < boxes.length; first += 1) {
      for (let second = first + 1; second < boxes.length; second += 1) {
        const a = boxes[first]!;
        const b = boxes[second]!;
        const clear = [0, 1, 2].some(
          (axis) => a.max[axis]! + slack < b.min[axis]! || b.max[axis]! + slack < a.min[axis]!,
        );
        if (!clear) return false;
      }
    }
    return true;
  }

  /**
   * Extracts the solids of a shape as independent shapes. A cut that separates
   * a body leaves one compound behind; taking the solids apart is what lets the
   * document keep each part as its own body.
   */
  splitSolids(params: SplitSolidsParams): SplitSolidsResult {
    const oc = this.requireOc();
    if (!params.shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    if (!params.prefix) throw new KernelOpError('INVALID_PARAMS', 'prefix is required');
    const source = this.getShape(params.shapeId);

    const sourceFaces: OcctShape[] = [];
    const faceExplorer = new oc.TopExp_Explorer_2(
      source,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (faceExplorer.More()) {
      sourceFaces.push(faceExplorer.Current());
      faceExplorer.Next();
    }

    const solids: SplitSolid[] = [];
    const explorer = new oc.TopExp_Explorer_2(
      source,
      oc.TopAbs_ShapeEnum.TopAbs_SOLID,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    let index = 0;
    while (explorer.More()) {
      const solid = oc.TopoDS.Solid_1(explorer.Current());
      const shapeId = `${params.prefix}:solid-${index}`;
      const sourceNames = this.namesOf(params.shapeId);
      let solidNames: ShapeNames | undefined;
      if (sourceNames) {
        const solidFaces = this.faceShapes(solid);
        const inherited = new Map<number, NameContribution[]>();
        solidFaces.forEach((face, faceIndex) => {
          const from = this.indexOfFace(sourceFaces, face);
          if (from >= 0) inherited.set(faceIndex, [this.contribution(sourceNames, from)]);
        });
        solidNames = propagateNames({
          faceCount: solidFaces.length,
          inherited,
          faceKeys: this.faceKeys(solidFaces),
          scope: `${params.prefix}/split-${index}`,
          owner: sourceNames.owners[0] ?? params.prefix,
        });
      }
      this.storeShape(shapeId, solid, solidNames);

      const facesFromShape: number[] = [];
      const solidFaces = new oc.TopExp_Explorer_2(
        solid,
        oc.TopAbs_ShapeEnum.TopAbs_FACE,
        oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
      );
      while (solidFaces.More()) {
        const face = solidFaces.Current();
        let match = -1;
        for (let candidate = 0; candidate < sourceFaces.length; candidate += 1) {
          if (sourceFaces[candidate]!.IsSame(face)) {
            match = candidate;
            break;
          }
        }
        facesFromShape.push(match);
        solidFaces.Next();
      }

      let volume = 0;
      let center: [number, number, number] = [0, 0, 0];
      try {
        const props = new oc.GProp_GProps_1();
        oc.BRepGProp.VolumeProperties_1(solid, props, false, false, false);
        volume = props.Mass();
        if (volume > 0) {
          const massCenter = props.CentreOfMass();
          center = [massCenter.X(), massCenter.Y(), massCenter.Z()];
        }
      } catch {
        // An open shell has no volume; it still splits, it just sorts last.
      }

      solids.push({
        shapeId,
        facesFromShape,
        stats: this.countTopology(solid),
        volume,
        center,
      });
      index += 1;
      explorer.Next();
    }
    return { solids };
  }

  tessellate(
    shapeId: string,
    requested: TessellationQuality = DEFAULT_TESSELLATION_QUALITY,
  ): TessellationResult {
    const oc = this.requireOc();
    const shape = this.getShape(shapeId);
    const quality = this.fineShapes.has(shapeId) ? THREAD_TESSELLATION_QUALITY : requested;

    const mesher = new oc.BRepMesh_IncrementalMesh_2(
      shape,
      quality.linearDeflection,
      false,
      quality.angularDeflection,
      false,
    );

    const buffers: TessellationBuffers = { positions: [], normals: [], indices: [], faceIds: [] };
    const facePlanes: (FacePlane | null)[] = [];
    const faceCylinders: (FaceCylinder | null)[] = [];
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    let triangleCount = 0;
    let faceIndex = 0;
    // A B-rep edge is seen from both faces that share it. The first face that
    // reports it builds the polyline; the second only adds its face index.
    const edgeBuckets = new Map<string, Array<{ shape: OcctShape; edge: BodyEdge }>>();
    const allEdges: BodyEdge[] = [];
    const edgeShapes = new Map<string, OcctShape>();
    // Where each face put its vertices, so an edge can ask its faces for the
    // normals next to it once the whole shape is meshed.
    const faceRanges: Array<[number, number]> = [];
    // Where each face put its triangles, so an edge can look at the triangles
    // next to it instead of at its own end vertices.
    const triangleRanges: Array<[number, number]> = [];
    let edgeCount = 0;

    const explorer = new oc.TopExp_Explorer_2(
      shape,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (explorer.More()) {
      // `Current()` hands back a reference to a shape the explorer owns, so the
      // copy `Face_1` makes is the only thing here that may be freed.
      const face = oc.TopoDS.Face_1(explorer.Current());
      const reversed = face.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED;
      const location = new oc.TopLoc_Location_1();
      // The handle may hold nothing: meshing leaves a face it could not mesh
      // — a sliver left by a boolean, say — without a triangulation, and the
      // shape is still worth drawing with the faces that did come out.
      const triangulationHandle = oc.BRep_Tool.Triangulation(face, location);
      const triangulation = triangulationHandle ? triangulationHandle.get() : null;
      // A flat face hands over the surface it lies in, not the float32 copy of it
      // its triangles carry: see `exactFacePlane`.
      let plane: FacePlane | null = null;
      let cylinder: FaceCylinder | null = null;

      if (triangulationHandle && triangulation) {
        const nbNodes = triangulation.NbNodes();
        const nbTriangles = triangulation.NbTriangles();
        const nodes = triangulation.Nodes();
        const triangles = triangulation.Triangles();
        const transformation = location.Transformation();
        const base = buffers.positions.length / 3;
        faceRanges[faceIndex] = [base, nbNodes];
        triangleRanges[faceIndex] = [triangleCount, nbTriangles];

        for (let i = 1; i <= nbNodes; i += 1) {
          // `Value()` hands back a point of its own that nothing else holds;
          // the transformation makes another, so both are freed here.
          const source = nodes.Value(i);
          const point = source.Transformed(transformation);
          const x = point.X();
          const y = point.Y();
          const z = point.Z();
          point.delete?.();
          source.delete?.();
          buffers.positions.push(x, y, z);
          updateBounds(min, max, x, y, z);
        }

        const faceNormals = new Float64Array(nbNodes * 3);
        for (let i = 1; i <= nbTriangles; i += 1) {
          const triangle = triangles.Value(i);
          const i1 = triangle.Value(1) - 1;
          const i2 = triangle.Value(2) - 1;
          const i3 = triangle.Value(3) - 1;
          const a = base + i1;
          const b = base + i2;
          const c = base + i3;

          const ax = buffers.positions[a * 3]!;
          const ay = buffers.positions[a * 3 + 1]!;
          const az = buffers.positions[a * 3 + 2]!;
          const bx = buffers.positions[b * 3]!;
          const by = buffers.positions[b * 3 + 1]!;
          const bz = buffers.positions[b * 3 + 2]!;
          const cx = buffers.positions[c * 3]!;
          const cy = buffers.positions[c * 3 + 1]!;
          const cz = buffers.positions[c * 3 + 2]!;

          const ux = bx - ax;
          const uy = by - ay;
          const uz = bz - az;
          const vx = cx - ax;
          const vy = cy - ay;
          const vz = cz - az;
          const flip = reversed ? -1 : 1;
          const nx = (uy * vz - uz * vy) * flip;
          const ny = (uz * vx - ux * vz) * flip;
          const nz = (ux * vy - uy * vx) * flip;

          for (const local of [i1, i2, i3]) {
            const offset = local * 3;
            faceNormals[offset] = (faceNormals[offset] ?? 0) + nx;
            faceNormals[offset + 1] = (faceNormals[offset + 1] ?? 0) + ny;
            faceNormals[offset + 2] = (faceNormals[offset + 2] ?? 0) + nz;
          }

          if (reversed) buffers.indices.push(a, c, b);
          else buffers.indices.push(a, b, c);
          buffers.faceIds.push(faceIndex);
          triangleCount += 1;
        }

        for (let i = 0; i < nbNodes; i += 1) {
          const offset = i * 3;
          const nx = faceNormals[offset] ?? 0;
          const ny = faceNormals[offset + 1] ?? 0;
          const nz = faceNormals[offset + 2] ?? 0;
          const length = Math.hypot(nx, ny, nz) || 1;
          buffers.normals.push(nx / length, ny / length, nz / length);
        }

        plane = exactFacePlane(oc, face, reversed, [
          buffers.positions[base * 3]!,
          buffers.positions[base * 3 + 1]!,
          buffers.positions[base * 3 + 2]!,
        ]);
        cylinder = exactFaceCylinder(
          oc,
          face,
          [
            buffers.positions[base * 3]!,
            buffers.positions[base * 3 + 1]!,
            buffers.positions[base * 3 + 2]!,
          ],
          [
            buffers.normals[base * 3] ?? 0,
            buffers.normals[base * 3 + 1] ?? 0,
            buffers.normals[base * 3 + 2] ?? 0,
          ],
        );

        const edgeExplorer = new oc.TopExp_Explorer_2(
          face,
          oc.TopAbs_ShapeEnum.TopAbs_EDGE,
          oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
        );
        while (edgeExplorer.More()) {
          const edgeShape = oc.TopoDS.Edge_1(edgeExplorer.Current());
          edgeExplorer.Next();
          const raw = oc.BRep_Tool.PolygonOnTriangulation_1(
            edgeShape,
            triangulationHandle,
            location,
          ) as unknown;
          const polygon =
            raw && typeof (raw as { get?: unknown }).get === 'function'
              ? (raw as { get(): OcctPolygonOnTriangulation }).get()
              : (raw as OcctPolygonOnTriangulation | null);
          if (!polygon) continue;
          const points = polygonPoints(polygon, nodes, transformation);
          // The polygon itself belongs to the triangulation; the handle the
          // tool returned is the only thing here that is ours.
          if (raw !== (polygon as unknown)) (raw as { delete?: () => void } | null)?.delete?.();
          if (points.length < 6) continue;
          const bucketKey = edgeBucketKey(points);
          const bucket = edgeBuckets.get(bucketKey) ?? [];
          let record = bucket.find((candidate) => candidate.shape.IsSame(edgeShape));
          if (!record) {
            record = {
              shape: edgeShape,
              edge: {
                id: String(edgeCount),
                faceIds: [],
                points,
                closed: polygonClosed(points),
              },
            };
            edgeCount += 1;
            bucket.push(record);
            edgeBuckets.set(bucketKey, bucket);
            allEdges.push(record.edge);
            edgeShapes.set(record.edge.id, edgeShape);
          }
          if (!record.edge.faceIds.includes(faceIndex)) record.edge.faceIds.push(faceIndex);
        }
        edgeExplorer.delete?.();
        nodes.delete?.();
        triangles.delete?.();
      }

      facePlanes.push(plane);
      faceCylinders.push(cylinder);
      faceIndex += 1;
      triangulationHandle?.delete?.();
      location.delete?.();
      face.delete?.();
      explorer.Next();
    }
    explorer.delete?.();
    mesher.delete?.();

    // Edges are the only handle a treatment has on the shape, so they outlive
    // the tessellation for as long as the shape does.
    const keptEdges = allEdges.filter((edge) => edge.faceIds.length === 2);
    for (const edge of keptEdges) {
      const corner = edgeCorner(edge, triangleRanges, buffers);
      if (corner) {
        edge.wedge = corner.wedge;
        edge.convex = corner.convex;
      }
    }
    const names = this.assignEdgeNames(shapeId, keptEdges);
    this.shapeEdges.set(shapeId, {
      edges: keptEdges,
      shapes: new Map(keptEdges.map((edge) => [edge.id, edgeShapes.get(edge.id)!] as const)),
    });

    return {
      positions: new Float32Array(buffers.positions),
      normals: new Float32Array(buffers.normals),
      indices: new Uint32Array(buffers.indices),
      faceIds: new Uint32Array(buffers.faceIds),
      triangleCount,
      vertexCount: buffers.positions.length / 3,
      bbox: {
        min: Number.isFinite(min[0]) ? min : [0, 0, 0],
        max: Number.isFinite(max[0]) ? max : [0, 0, 0],
      },
      // A seam inside one face has only one adjacent face and is not an edge
      // the user can pick or fillet.
      edges: keptEdges,
      facePlanes,
      faceCylinders,
      ...(names
        ? {
            faceNames: names.faces,
            faceAliases: names.aliases,
            faceOwners: names.owners,
          }
        : {}),
    };
  }

  /**
   * Names the tessellated edges from the faces on both sides. An edge is
   * identified by the pair of faces that meet along it; two edges between the
   * same pair get a rank that depends only on their own geometry.
   */
  private assignEdgeNames(shapeId: string, edges: readonly BodyEdge[]): ShapeNames | undefined {
    const names = this.namesOf(shapeId);
    if (!names) return undefined;
    const stableFace = (faceId: number): string =>
      stableFacePath(names.faces[faceId] ?? `face/${faceId}`, names.aliases[faceId] ?? []);
    const groups = new Map<string, BodyEdge[]>();
    for (const edge of edges) {
      const pair = edge.faceIds.map(stableFace).sort();
      const key = pair.join('\u0001');
      const group = groups.get(key);
      if (group) group.push(edge);
      else groups.set(key, [edge]);
    }
    const edgeNames: Record<string, string> = {};
    const edgeAliases: Record<string, string[]> = {};
    for (const group of groups.values()) {
      const ordered = [...group].sort((left, right) => {
        const leftLength = polylineLength(left.points);
        const rightLength = polylineLength(right.points);
        if (Math.abs(leftLength - rightLength) > 1e-9) return leftLength - rightLength;
        return left.id.localeCompare(right.id);
      });
      ordered.forEach((edge, rank) => {
        const qualifier = ordered.length > 1 ? `r${rank}` : undefined;
        const [firstFace, secondFace] = edge.faceIds;
        const first = stableFace(firstFace!);
        const second = stableFace(secondFace!);
        // Faces of one instance share a scope prefix. The edge name keeps that
        // prefix and hashes only the relative paths, so prefixing a body for an
        // array copy yields exactly the prefix of its edge name too.
        const scope = commonScopePrefix(first, second);
        const relative = (name: string) =>
          scope && name.startsWith(scope) ? name.slice(scope.length) : name;
        const path = `${scope}${edgePath(relative(first), relative(second), qualifier)}`;
        const firstAliases = names.aliases[firstFace!] ?? [first];
        const secondAliases = names.aliases[secondFace!] ?? [second];
        edge.name = path;
        edge.aliases = edgeAliasPaths(
          firstAliases.map(relative),
          secondAliases.map(relative),
          qualifier,
        ).map((alias) => `${scope}${alias}`);
        edgeNames[edge.id] = path;
        edgeAliases[edge.id] = edge.aliases;
      });
    }
    const updated: ShapeNames = { ...names, edges: edgeNames, edgeAliases };
    this.shapeNames.set(shapeId, updated);
    return updated;
  }

  shapeStats(shapeId: string): ShapeStats {
    return this.countTopology(this.getShape(shapeId));
  }

  /**
   * Chamfers or rounds the given edges of a body. A size that does not fit the
   * geometry is reduced instead of failing: the built body is returned together
   * with the size it was actually made with, so the operation never becomes an
   * error just because the user pulled too far.
   */
  treatEdges(params: EdgeTreatmentParams): EdgeTreatmentResult {
    if (!params.shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    if (!Number.isFinite(params.size) || params.size <= 0) {
      throw new KernelOpError('INVALID_PARAMS', 'size must be positive');
    }
    const source = this.getShape(params.sourceShapeId);
    const { edges, chosen } = this.treatmentEdges(params);
    if (edges.length === 0) throw new KernelOpError('NO_EDGES', 'No edges to treat');
    // A set that both fills a corner and breaks one is the one the kernel's
    // corner blending gets wrong: it accepts the build and returns a body with
    // a chamfer folded across it. Those sets are built in passes instead, and
    // the concave edges go first — they are the ones a later pass would have to
    // cut into, and starting with them keeps the size the user asked for.
    const mixed =
      chosen.length > 1 &&
      chosen.some((edge) => edge.convex === false) &&
      chosen.some((edge) => edge.convex === true);
    if (mixed) {
      const order = chosen
        .map((edge, index) => ({ edge, shape: edges[index]! }))
        .sort((a, b) => Number(a.edge.convex ?? true) - Number(b.edge.convex ?? true));
      for (const [index, item] of order.entries()) {
        chosen[index] = item.edge;
        edges[index] = item.shape;
      }
    }

    // A selection the kernel refuses as a set is refused at every size, so
    // bisecting it again on every preview rebuild only repeats a known answer.
    // Such a selection is remembered, and it skips the bisection next time.
    const splitKey = `${params.sourceShapeId}|${params.kind}|${chosen
      .map((edge) => edge.id)
      .sort()
      .join(',')}`;
    const knownSplit = this.treatmentSplits.has(splitKey);

    let shape: OcctShape | null = null;
    let maker: OcctEdgeMaker | null = null;
    let splitFirst: { shape: OcctShape; maker: OcctEdgeMaker } | null = null;
    let applied = params.size;

    const direct = mixed ? null : this.buildTreatment(params.kind, source, edges, params.size);
    if (direct) {
      shape = direct.shape;
      maker = direct.maker;
    } else if (!knownSplit && !mixed) {
      // Bisect between nothing and the rejected size. Six steps are enough to
      // land within a couple of percent of the limit.
      let low = 0;
      let high = params.size;
      for (let step = 0; step < TREATMENT_SEARCH_STEPS; step += 1) {
        const mid = (low + high) / 2;
        if (mid < MIN_TREATMENT_SIZE) break;
        const attempt = this.buildTreatment(params.kind, source, edges, mid);
        if (attempt) {
          low = mid;
          applied = mid;
          shape = attempt.shape;
          maker = attempt.maker;
        } else {
          high = mid;
        }
      }
    }

    if (!shape) {
      const split = this.buildTreatmentInPasses(
        params.kind,
        source,
        edges,
        chosen,
        params.size,
        splitKey,
      );
      if (split) {
        if (this.treatmentSplits.size > 64) this.treatmentSplits.clear();
        this.treatmentSplits.set(splitKey, {
          good: split.applied,
          bad: Math.max(split.failedAt, split.applied),
          index: split.index,
        });
        shape = split.shape;
        maker = split.maker;
        splitFirst = split.first;
        applied = split.applied;
      }
    }

    if (!shape) {
      throw new KernelOpError(
        'EDGE_TREATMENT_FAILED',
        `These edges cannot be ${params.kind === 'fillet' ? 'rounded' : 'chamfered'}`,
      );
    }

    // A body built in passes went through two shapes, so where each face came
    // from is read through both maps: the second names a face of the shape the
    // first pass left behind, and the first names the face it came from.
    const facesFromBase = (() => {
      if (!maker) return this.facesFromBase(shape, source);
      if (!splitFirst) return this.mappedFaces(maker, shape, source);
      const passed = this.mappedFaces(splitFirst.maker, splitFirst.shape, source);
      return this.mappedFaces(maker, shape, splitFirst.shape).map((from) =>
        from >= 0 ? (passed[from] ?? -1) : -1,
      );
    })();
    const sourceNames = this.namesOf(params.sourceShapeId);
    if (sourceNames) {
      const resultFaces = this.faceShapes(shape);
      const inherited = new Map<number, NameContribution[]>();
      facesFromBase.forEach((from, index) => {
        if (from < 0) return;
        inherited.set(index, [this.contribution(sourceNames, from)]);
      });
      const created = new Map<number, string>();
      const edgeNames = [...new Set(chosen.map((edge) => edge.name ?? edge.id))].sort();
      for (let index = 0; index < resultFaces.length; index += 1) {
        if (!inherited.has(index)) {
          created.set(index, `treat/${stableNameHash(...edgeNames)}`);
        }
      }
      const scope = params.name ?? 'treatment';
      this.storeShape(
        params.shapeId,
        shape,
        propagateNames({
          faceCount: resultFaces.length,
          inherited,
          faceKeys: this.faceKeys(resultFaces),
          created,
          scope,
          owner: scope,
        }),
      );
    } else {
      this.storeShape(params.shapeId, shape);
    }
    return {
      shapeId: params.shapeId,
      stats: this.countTopology(shape),
      applied,
      limit: applied,
      facesFromBase,
      edgeCount: edges.length,
    };
  }

  /**
   * Hollows a body in place (`inward`, a cavity) or grows a new body around it
   * (`outward`, with an optional gap). A thickness the geometry cannot take is
   * reduced instead of failing, and the size actually built is reported.
   */
  shell(params: ShellParams): ShellResult {
    if (!params.shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    if (!Number.isFinite(params.thickness) || params.thickness <= 0) {
      throw new KernelOpError('INVALID_PARAMS', 'thickness must be positive');
    }
    if (!Number.isFinite(params.offset) || params.offset < 0) {
      throw new KernelOpError('INVALID_PARAMS', 'offset must be a non-negative number');
    }
    const source = this.getShape(params.sourceShapeId);
    const closing = params.removeFaceIds.map((faceId) => {
      if (!Number.isInteger(faceId) || faceId < 0) {
        throw new KernelOpError('INVALID_PARAMS', 'Face ids must be non-negative integers');
      }
      const face = this.findFace(source, faceId);
      if (!face) {
        throw new KernelOpError('INVALID_PARAMS', `Face ${faceId} does not exist on the body`);
      }
      return face;
    });
    const offset = params.direction === 'outward' ? params.offset : 0;
    const requested = Math.max(MIN_SHELL_THICKNESS, params.thickness);
    const sourceNames = this.namesOf(params.sourceShapeId);
    const scope = params.name ?? 'shell';
    const key = `${params.sourceShapeId}|${params.direction}|${offset}|${[...params.removeFaceIds]
      .sort((a, b) => a - b)
      .join(',')}`;
    const built = this.findShellBuild(
      source,
      closing,
      params.direction,
      offset,
      requested,
      key,
      sourceNames,
      scope,
    );
    if (!built) {
      throw new KernelOpError(
        'SHELL_FAILED',
        params.direction === 'inward'
          ? 'This body cannot be hollowed with these settings'
          : 'This body cannot be wrapped with these settings',
      );
    }
    const facesFromBase = this.facesFromBase(built.shape, source);
    if (built.names) {
      const names = params.reown
        ? { ...built.names, owners: built.names.faces.map(() => scope) }
        : built.names;
      this.storeShape(params.shapeId, built.shape, names);
    } else {
      this.storeShape(params.shapeId, built.shape);
    }
    return {
      shapeId: params.shapeId,
      stats: this.countTopology(built.shape),
      applied: built.applied,
      // An inward shell keeps the outside faces of the body in place; a face it
      // only moved stays owned by the operation that made it.
      facesFromBase,
    };
  }

  /**
   * The surface of a body moved along its own normals. A positive distance
   * grows the body — a gap measured to it is the same everywhere, whatever the
   * curvature — and a negative one shrinks it.
   *
   * This is the only operation that offsets a surface rather than moving the
   * body: a translation gives a clearance that disappears where the surface runs
   * along the translation, an offset gives the same distance in every direction.
   */
  offsetShape(params: OffsetShapeParams): MakeBoxResult {
    if (!params.shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    if (!params.sourceShapeId) {
      throw new KernelOpError('INVALID_PARAMS', 'sourceShapeId is required');
    }
    if (!Number.isFinite(params.distance) || params.distance === 0) {
      throw new KernelOpError('INVALID_PARAMS', 'distance must be a non-zero number');
    }
    const oc = this.requireOc();
    const source = this.getShape(params.sourceShapeId);
    const distance = params.distance;
    for (const join of [
      oc.GeomAbs_JoinType.GeomAbs_Intersection,
      oc.GeomAbs_JoinType.GeomAbs_Arc,
    ]) {
      const offset = this.thickSolid(source, [], distance, join);
      const solid = offset ? this.ensureSolid(this.positiveVolume(offset.shape)) : null;
      if (!solid) continue;
      const sourceVolume = this.shapeVolume(source);
      const volume = this.shapeVolume(solid);
      if (!Number.isFinite(volume)) continue;
      // An offset that leaves the body as it was, or swallows it whole, is not
      // the surface the operation asked to end on.
      if (distance > 0 ? !(volume > sourceVolume) : !(volume > 0 && volume < sourceVolume)) {
        continue;
      }
      try {
        if (!new oc.BRepCheck_Analyzer(solid, true).IsValid_2()) continue;
      } catch {
        continue;
      }
      const sourceNames = this.namesOf(params.sourceShapeId);
      const scope = params.name ?? 'offset';
      if (sourceNames) {
        const resultFaces = this.faceShapes(solid);
        const mapping = this.facesFromBase(solid, source);
        const inherited = new Map<number, NameContribution[]>();
        mapping.forEach((from, index) => {
          if (from >= 0) inherited.set(index, [this.contribution(sourceNames, from)]);
        });
        this.storeShape(
          params.shapeId,
          solid,
          propagateNames({
            faceCount: resultFaces.length,
            inherited,
            faceKeys: this.faceKeys(resultFaces),
            scope,
            owner: scope,
          }),
        );
      } else {
        this.storeShape(params.shapeId, solid);
      }
      return { shapeId: params.shapeId, stats: this.countTopology(solid) };
    }
    throw new KernelOpError('OFFSET_FAILED', 'This body cannot be offset by that distance');
  }

  /**
   * Copies a shape at an affine placement. A copy keeps the source untouched,
   * so an array can repeat one body without rebuilding it from its history.
   */
  transformShape(params: TransformShapeParams): MakeBoxResult {
    if (!params.shapeId) throw new KernelOpError('INVALID_PARAMS', 'shapeId is required');
    const shape = this.copyAt(params.sourceShapeId, params.matrix);
    const sourceNames = this.namesOf(params.sourceShapeId);
    let names = sourceNames;
    if (sourceNames && params.nameScope) {
      names = prefixShapeNames(sourceNames, params.nameScope, params.owner);
    } else if (sourceNames && params.owner) {
      names = { ...sourceNames, owners: sourceNames.owners.map(() => params.owner!) };
    }
    this.storeShape(params.shapeId, shape, names);
    return { shapeId: params.shapeId, stats: this.countTopology(shape) };
  }

  /**
   * Middle of one face, measured in the plane of that face.
   *
   * The middle of a face is the middle of what the face covers, not the middle
   * of its material: a plate with a notch has half of its area on one side of
   * the notch, and a centre of mass there would turn a pattern around nothing
   * in particular.
   *
   * The measurement asks the kernel instead of the tessellation the viewport
   * holds, because a tessellated arc falls short of its own extreme by the
   * sagitta of its chords, and 0.05 mm is far too coarse for a centre. The box
   * is taken over the boundary curves, which stay lines and circles even when
   * the surface they were cut from has been re-stored as a B-spline by an
   * offset: the extent of a closed region is the extent of its boundary.
   */
  faceCentre(params: FaceCentreParams): FaceCentreResult {
    const oc = this.requireOc();
    if (!Number.isInteger(params.faceId) || params.faceId < 0) {
      throw new KernelOpError('INVALID_PARAMS', 'Face id must be a non-negative integer');
    }
    const normalLength = Math.hypot(...params.normal);
    if (!Number.isFinite(normalLength) || normalLength <= 1e-9) {
      throw new KernelOpError('INVALID_PARAMS', 'Face normal must be a unit vector');
    }
    const normal = params.normal.map((value) => value / normalLength) as [number, number, number];
    const face = this.findFace(this.getShape(params.shapeId), params.faceId);
    if (!face) {
      throw new KernelOpError('INVALID_PARAMS', `Face ${params.faceId} does not exist on the body`);
    }

    // A point in the plane: the area centre of a flat face lies in it, however
    // the surface is stored. Where it sits along the plane does not matter, and
    // the answer is measured from the boundary anyway.
    const props = new oc.GProp_GProps_1();
    oc.BRepGProp.SurfaceProperties_1(face, props, false, false);
    const centre = props.CentreOfMass();

    // Two axes in the plane, taken from the world so that one face is measured
    // the same way as the next: the frame of a stored plane is not stable.
    const axis = perpendicularTo(normal);
    const yAxis: [number, number, number] = [
      normal[1] * axis[2] - normal[2] * axis[1],
      normal[2] * axis[0] - normal[0] * axis[2],
      normal[0] * axis[1] - normal[1] * axis[0],
    ];
    const frame = new oc.gp_Ax3_3(
      new oc.gp_Pnt_3(centre.X(), centre.Y(), centre.Z()),
      new oc.gp_Dir_4(normal[0], normal[1], normal[2]),
      new oc.gp_Dir_4(axis[0], axis[1], axis[2]),
    );
    const trsf = new oc.gp_Trsf_1();
    // The change of coordinate system reads the shape in the frame, so the
    // arguments are the other way round from what a movement would take.
    trsf.SetTransformation_1(new oc.gp_Ax3_1(), frame);

    const box = new oc.Bnd_Box_1();
    let measured = 0;
    const edges = new oc.TopExp_Explorer_2(
      face,
      oc.TopAbs_ShapeEnum.TopAbs_EDGE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (edges.More()) {
      const flat = new oc.BRepBuilderAPI_Transform_2(oc.TopoDS.Edge_1(edges.Current()), trsf, true);
      if (flat.IsDone()) {
        oc.BRepBndLib.AddOptimal(flat.Shape(), box, false, false);
        measured += 1;
      }
      edges.Next();
    }
    if (measured === 0 || box.IsVoid()) {
      throw new KernelOpError('OP_FAILED', `Face ${params.faceId} has no boundary to measure`);
    }
    // A face is flat when its own box is thinner than a micron. Asking the
    // surface for its type would refuse the flat faces of an offset body, which
    // carry B-spline surfaces that lie exactly in a plane.
    if (box.GetZmax() - box.GetZmin() > FACE_FLAT_TOLERANCE) {
      throw new KernelOpError('FACE_NOT_PLANAR', `Face ${params.faceId} is not flat`);
    }

    const u = (box.GetXmin() + box.GetXmax()) / 2;
    const v = (box.GetYmin() + box.GetYmax()) / 2;
    return {
      origin: [
        centre.X() + u * axis[0] + v * yAxis[0],
        centre.Y() + u * axis[1] + v * yAxis[1],
        centre.Z() + u * axis[2] + v * yAxis[2],
      ],
    };
  }

  /** A copy of a shape at a row-major 3x4 affine. */
  private copyAt(sourceShapeId: string, matrix: readonly number[]): OcctShape {
    const oc = this.requireOc();
    if (matrix.length !== 12 || matrix.some((value) => !Number.isFinite(value))) {
      throw new KernelOpError('INVALID_PARAMS', 'A transform needs 12 finite matrix values');
    }
    const source = this.getShape(sourceShapeId);
    const [a11, a12, a13, a14, a21, a22, a23, a24, a31, a32, a33, a34] = matrix as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const trsf = new oc.gp_Trsf_1();
    trsf.SetValues(a11, a12, a13, a14, a21, a22, a23, a24, a31, a32, a33, a34);
    const maker = new oc.BRepBuilderAPI_Transform_2(source, trsf, true);
    if (!maker.IsDone()) {
      throw new KernelOpError('OP_FAILED', 'The shape could not be transformed');
    }
    return maker.Shape();
  }

  /** The given shapes as one compound, which a boolean takes as its tool. */
  private compound(shapes: readonly OcctShape[]): OcctShape {
    const oc = this.requireOc();
    const builder = new oc.BRep_Builder();
    const result = new oc.TopoDS_Compound();
    builder.MakeCompound(result);
    for (const shape of shapes) builder.Add(result, shape);
    return result;
  }

  /** Requested thickness first, then the largest one the geometry still takes. */
  private findShellBuild(
    source: OcctShape,
    closing: OcctShape[],
    direction: ShellParams['direction'],
    offset: number,
    requested: number,
    key: string,
    names: ShapeNames | undefined,
    scope: string,
  ): (NamedShape & { applied: number }) | null {
    const direct = this.attemptShell(source, closing, direction, offset, requested, names, scope);
    if (direct) return { ...direct, applied: requested };

    // A selection that failed at a known size does not have to be searched
    // again while the user drags the thickness up and down.
    const known = this.shellSplits.get(key);
    if (known && known.good < requested) {
      const cached = this.attemptShell(
        source,
        closing,
        direction,
        offset,
        known.good,
        names,
        scope,
      );
      if (cached) return { ...cached, applied: known.good };
      this.shellSplits.delete(key);
    }

    let low = 0;
    let high = requested;
    let shape: NamedShape | null = null;
    let applied = 0;
    for (let step = 0; step < SHELL_SEARCH_STEPS; step += 1) {
      const mid = (low + high) / 2;
      if (mid < MIN_SHELL_THICKNESS) break;
      const attempt = this.attemptShell(source, closing, direction, offset, mid, names, scope);
      if (attempt) {
        low = mid;
        applied = mid;
        shape = attempt;
      } else {
        high = mid;
      }
    }
    if (!shape) return null;
    if (this.shellSplits.size > 64) this.shellSplits.clear();
    this.shellSplits.set(key, { good: applied, bad: Math.max(high, applied) });
    return { ...shape, applied };
  }

  private attemptShell(
    source: OcctShape,
    closing: OcctShape[],
    direction: ShellParams['direction'],
    offset: number,
    thickness: number,
    sourceNames: ShapeNames | undefined,
    scope: string,
  ): NamedShape | null {
    const oc = this.requireOc();
    const distance = direction === 'inward' ? -thickness : offset + thickness;
    let built: { shape: OcctShape; maker: OcctThickSolidMaker } | null = null;
    for (const join of [
      oc.GeomAbs_JoinType.GeomAbs_Intersection,
      oc.GeomAbs_JoinType.GeomAbs_Arc,
    ]) {
      built = this.thickSolid(source, closing, distance, join);
      if (built) break;
    }
    const offsetShape = built ? this.ensureSolid(this.positiveVolume(built.shape)) : null;
    if (!built || !offsetShape) return null;
    const offsetNames =
      sourceNames !== undefined
        ? this.nameFromHistory({
            result: offsetShape,
            mapper: built.maker,
            sources: [{ shape: source, names: sourceNames }],
            scope: `${scope}/offset`,
            owner: scope,
          })
        : undefined;
    const wall: NamedShape = { shape: offsetShape, names: offsetNames };
    const original: NamedShape = { shape: source, names: sourceNames };

    let result: NamedShape;
    try {
      if (direction === 'inward') {
        result =
          closing.length > 0
            ? wall
            : this.booleanNamed(original, wall, 'cut', `${scope}/wall`, scope);
      } else if (offset > 0) {
        const inner = this.shellInnerSolid(source, offset);
        if (!inner) return null;
        result = this.booleanNamed(wall, { shape: inner }, 'cut', `${scope}/wall`, scope);
      } else {
        result =
          closing.length > 0
            ? wall
            : this.booleanNamed(wall, original, 'cut', `${scope}/wall`, scope);
      }
    } catch {
      return null;
    }

    const sourceVolume = this.shapeVolume(source);
    const volume = this.shapeVolume(result.shape);
    if (!Number.isFinite(volume)) return null;
    // An oversized offset can silently leave the body untouched; a wall has to
    // change what is there, and an outward wall has to be material of its own.
    const epsilon = Math.max(1e-9, Math.abs(sourceVolume) * 1e-9);
    if (direction === 'inward' ? !(volume < sourceVolume - epsilon) : !(volume > epsilon)) {
      return null;
    }
    try {
      if (!new oc.BRepCheck_Analyzer(result.shape, true).IsValid_2()) return null;
    } catch {
      return null;
    }
    return result;
  }

  /** Offset solid used as the inner surface of an outward shell with a gap. */
  private shellInnerSolid(source: OcctShape, offset: number): OcctShape | null {
    const oc = this.requireOc();
    for (const join of [
      oc.GeomAbs_JoinType.GeomAbs_Intersection,
      oc.GeomAbs_JoinType.GeomAbs_Arc,
    ]) {
      const shape = this.thickSolid(source, [], offset, join);
      const solid = shape ? this.ensureSolid(this.positiveVolume(shape.shape)) : null;
      if (solid) return solid;
    }
    return null;
  }

  private thickSolid(
    source: OcctShape,
    closing: OcctShape[],
    distance: number,
    join: unknown,
  ): { shape: OcctShape; maker: OcctThickSolidMaker } | null {
    const oc = this.requireOc();
    try {
      const maker = new oc.BRepOffsetAPI_MakeThickSolid_1();
      const faces = new oc.TopTools_ListOfShape_1();
      for (const face of closing) faces.Append_1(face);
      maker.MakeThickSolidByJoin(
        source,
        faces,
        distance,
        SHELL_TOLERANCE,
        oc.BRepOffset_Mode.BRepOffset_Skin,
        false,
        false,
        join,
        false,
      );
      maker.Build();
      if (!maker.IsDone()) return null;
      const shape = maker.Shape();
      return shape.IsNull() ? null : { shape, maker };
    } catch {
      // A rejected offset throws through the binding; the next size is tried.
      return null;
    }
  }

  /** Flips a backwards offset solid so its material has a positive volume. */
  private positiveVolume(shape: OcctShape): OcctShape | null {
    if (shape.IsNull() || this.countTopology(shape).faces === 0) return null;
    const volume = this.shapeVolume(shape);
    if (!Number.isFinite(volume)) return null;
    return volume < 0 ? shape.Reversed() : shape;
  }

  /** A shell the offset maker leaves as a lone closed shell becomes a solid. */
  private ensureSolid(shape: OcctShape | null): OcctShape | null {
    if (!shape) return null;
    const oc = this.requireOc();
    const stats = this.countTopology(shape);
    if (stats.solids > 0) return shape;
    if (stats.faces === 0) return null;
    const shells = this.subShapesOf(shape, oc.TopAbs_ShapeEnum.TopAbs_SHELL);
    if (shells.length !== 1) return null;
    try {
      const maker = new oc.BRepBuilderAPI_MakeSolid_3(oc.TopoDS.Shell_1(shells[0]!));
      return maker.IsDone() ? maker.Solid() : null;
    } catch {
      return null;
    }
  }

  private subShapesOf(shape: OcctShape, kind: number): OcctShape[] {
    const oc = this.requireOc();
    const found: OcctShape[] = [];
    const explorer = new oc.TopExp_Explorer_2(shape, kind, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    while (explorer.More()) {
      found.push(explorer.Current());
      explorer.Next();
    }
    return found;
  }

  private shapeVolume(shape: OcctShape): number {
    const oc = this.requireOc();
    try {
      const props = new oc.GProp_GProps_1();
      oc.BRepGProp.VolumeProperties_1(shape, props, false, false, false);
      return props.Mass();
    } catch {
      return NaN;
    }
  }

  /**
   * Where every result face came from. A face the treatment only trimmed keeps
   * the operation that made it; only the surfaces the treatment creates are new.
   */
  private mappedFaces(maker: OcctFaceMapper, shape: OcctShape, source: OcctShape): number[] {
    const oc = this.requireOc();
    const resultFaces: OcctShape[] = [];
    const resultExplorer = new oc.TopExp_Explorer_2(
      shape,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (resultExplorer.More()) {
      resultFaces.push(resultExplorer.Current());
      resultExplorer.Next();
    }
    const indexOf = (face: OcctShape) =>
      resultFaces.findIndex((candidate) => candidate.IsSame(face));

    const mapping = resultFaces.map(() => -1);
    const sourceExplorer = new oc.TopExp_Explorer_2(
      source,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    let sourceIndex = 0;
    while (sourceExplorer.More()) {
      const face = sourceExplorer.Current();
      sourceExplorer.Next();
      let mapped = false;
      try {
        const modified = maker.Modified(face);
        let size = modified.Size();
        if (size > 0) {
          // Two fillets can trim one face from both sides, which leaves more
          // pieces than the ends of the list show. The binding has no iterator,
          // so the list is drained: it is a copy, and the maker is done with it.
          while (size > 0) {
            const index = indexOf(modified.First_1());
            modified.RemoveFirst();
            if (index >= 0) mapping[index] = sourceIndex;
            size -= 1;
          }
          mapped = true;
        }
      } catch {
        // A maker that cannot report the mapping falls back to identity below.
      }
      if (!mapped) {
        const index = indexOf(face);
        if (index >= 0) mapping[index] = sourceIndex;
      }
      sourceIndex += 1;
    }
    return mapping;
  }

  /** Explicit edges plus the boundary edges of the given faces. */
  private treatmentEdges(params: EdgeTreatmentParams): {
    edges: OcctShape[];
    chosen: BodyEdge[];
  } {
    const cache = this.shapeEdges.get(params.sourceShapeId);
    if (!cache) throw new KernelOpError('SHAPE_NOT_FOUND', 'Tessellate the body first');
    const picked = new Set(params.edgeIds);
    const faces = new Set(params.faceIds);
    const chosen = new Set<string>();
    for (const edge of cache.edges) {
      if (picked.has(edge.id)) chosen.add(edge.id);
    }
    if (faces.size > 0) {
      for (const edge of cache.edges) {
        const inside = edge.faceIds.filter((face) => faces.has(face)).length;
        // An edge between two selected faces is inside the selection, not on
        // its boundary, so picking a face treats the rim it shares with others.
        if (inside > 0 && inside < edge.faceIds.length) chosen.add(edge.id);
      }
    }
    const shapes: OcctShape[] = [];
    const records: BodyEdge[] = [];
    for (const edge of cache.edges) {
      if (!chosen.has(edge.id)) continue;
      const shape = cache.shapes.get(edge.id);
      if (!shape) continue;
      shapes.push(shape);
      records.push(edge);
    }
    return { edges: shapes, chosen: records };
  }

  /**
   * A set of edges can be rejected as a whole even though its parts build on
   * their own — a convex round and a concave round that meet at a vertex are
   * the usual case. Build one edge first, then the rest where they ended up
   * after that pass, and keep the largest size both passes accept.
   */
  private buildTreatmentInPasses(
    kind: EdgeTreatmentParams['kind'],
    source: OcctShape,
    edges: readonly OcctShape[],
    chosen: readonly BodyEdge[],
    size: number,
    splitKey: string,
  ): {
    shape: OcctShape;
    maker: OcctEdgeMaker;
    applied: number;
    failedAt: number;
    index: number;
    first: { shape: OcctShape; maker: OcctEdgeMaker } | null;
  } | null {
    if (chosen.length < 2 || edges.length !== chosen.length) return null;
    const attempt = (index: number, at: number) => {
      const built = this.buildTreatment(kind, source, [edges[index]!], at);
      if (!built) return null;
      const pending = chosen.filter((_, other) => other !== index);
      const rest = this.edgesNear(built.shape, pending);
      // An edge that cannot be found again was trimmed away by the first pass,
      // and skipping it would treat less than the operation says it does.
      if (rest.length < pending.length) return null;
      const second = this.buildTreatment(kind, built.shape, rest, at);
      return second ? { ...second, first: built } : null;
    };
    // The edge that leads the first pass decides whether the split works at
    // all, so start from the one that worked last time.
    const order = chosen.map((_, index) => index);
    const previous = this.treatmentSplits.get(splitKey)?.index ?? -1;
    if (previous >= 0 && previous < order.length) {
      order.splice(order.indexOf(previous), 1);
      order.unshift(previous);
    }
    const attemptAny = (at: number) => {
      for (const index of order) {
        const built = attempt(index, at);
        if (built) return { ...built, index };
      }
      return null;
    };

    // A drag past the limit asks for the same impossible size over and over,
    // so a selection already known to be too large is rebuilt at its limit.
    const known = this.treatmentSplits.get(splitKey);
    if (known && size >= known.bad) {
      const full = attemptAny(known.good);
      if (full) return { ...full, applied: known.good, failedAt: known.bad, first: full.first };
    }

    const direct = attemptAny(size);
    if (direct) {
      return { ...direct, applied: size, failedAt: known?.bad ?? Infinity, first: direct.first };
    }

    let best: {
      shape: OcctShape;
      maker: OcctEdgeMaker;
      applied: number;
      failedAt: number;
      index: number;
      first: { shape: OcctShape; maker: OcctEdgeMaker } | null;
    } | null = null;
    let low = known?.good ?? 0;
    let high = Math.min(size, known?.bad ?? size);
    for (let step = 0; step < TREATMENT_SEARCH_STEPS; step += 1) {
      const mid = (low + high) / 2;
      if (mid < MIN_TREATMENT_SIZE) break;
      const built = attemptAny(mid);
      if (built) {
        low = mid;
        best = { ...built, applied: mid, failedAt: high };
      } else {
        high = mid;
      }
    }
    return best;
  }

  /** The edges of a rebuilt shape that still follow the given polyline. */
  private edgesNear(shape: OcctShape, spans: readonly BodyEdge[]): OcctShape[] {
    const temporaryId = `__treatment-pass-${(this.treatmentPass += 1)}`;
    this.shapes.set(temporaryId, shape);
    try {
      this.tessellate(temporaryId);
      const cache = this.shapeEdges.get(temporaryId);
      if (!cache) return [];
      const found: OcctShape[] = [];
      for (const span of spans) {
        let best: { id: string; distance: number } | null = null;
        for (const edge of cache.edges) {
          const distance = polylineDistance(edge.points, span.points);
          if (distance > TREATMENT_EDGE_TOLERANCE) continue;
          if (!best || distance < best.distance) best = { id: edge.id, distance };
        }
        const match = best ? cache.shapes.get(best.id) : undefined;
        if (match) found.push(match);
      }
      return found;
    } finally {
      // The shape itself belongs to the id that made it; only the edges measured
      // through this temporary name are ours to free.
      this.releaseEdges(temporaryId);
      this.shapes.delete(temporaryId);
    }
  }

  private buildTreatment(
    kind: EdgeTreatmentParams['kind'],
    source: OcctShape,
    edges: readonly OcctShape[],
    size: number,
  ): { shape: OcctShape; maker: OcctEdgeMaker } | null {
    const oc = this.requireOc();
    try {
      const maker =
        kind === 'fillet'
          ? new oc.BRepFilletAPI_MakeFillet(source, oc.ChFi3d_FilletShape.ChFi3d_Rational)
          : new oc.BRepFilletAPI_MakeChamfer(source);
      for (const edge of edges) maker.Add_2(size, edge);
      maker.Build();
      if (!maker.IsDone()) return null;
      const shape = maker.Shape();
      if (!shape || shape.IsNull()) return null;
      // A build can report success and still leave a self-intersecting body, so
      // the result decides whether the size was usable.
      const analyzer = new oc.BRepCheck_Analyzer(shape, true);
      if (!analyzer.IsValid_2()) return null;
      return { shape, maker };
    } catch {
      // The published OCCT build throws C++ failures as broken JS objects. A
      // rejected size is a normal outcome here, not an exception.
      return null;
    }
  }

  /**
   * Writes body shapes to one AP214 STEP file. Each body becomes a top-level
   * shape of an XCAF document with its name and colour, which is what makes
   * the file useful in another CAD system instead of a pile of anonymous
   * solids.
   */
  exportStep(params: ExportStepParams): ExportStepResult {
    if (params.bodies.length === 0) {
      throw new KernelOpError('INVALID_PARAMS', 'No bodies to export');
    }
    const oc = this.requireOc();
    const document = new oc.TDocStd_Document(
      new oc.TCollection_ExtendedString_2('MDTV-XCAF', true),
    );
    const shapeTool = oc.XCAFDoc_DocumentTool.ShapeTool(document.Main()).get();
    const colorTool = oc.XCAFDoc_DocumentTool.ColorTool(document.Main()).get();
    for (const body of params.bodies) {
      const label = shapeTool.AddShape(this.getShape(body.shapeId), false, true);
      // Names keep their UTF-8 bytes with the multibyte flag off; that is what
      // the STEP writer encodes, so a Cyrillic name survives the round trip.
      oc.TDataStd_Name.Set_1(label, new oc.TCollection_ExtendedString_2(body.name, false));
      const [red, green, blue] = stepColor(body.color);
      colorTool.SetColor_2(
        label,
        new oc.Quantity_Color_3(red, green, blue, 1),
        oc.XCAFDoc_ColorType.XCAFDoc_ColorGen,
      );
    }

    // The writer goes through the Emscripten filesystem: a unique name per call
    // keeps exports from meeting each other, and the file is removed once its
    // bytes are in JavaScript. Names stay short because the STEP reader in this
    // OCCT build cannot open paths longer than ten characters.
    const fileName = `w${(this.exportPass += 1) % 1000}.stp`;
    const writer = new oc.STEPCAFControl_Writer_1();
    writer.SetColorMode(true);
    writer.SetNameMode(true);
    try {
      const written = writer.Perform_1(
        new oc.Handle_TDocStd_Document_2(document),
        new oc.TCollection_AsciiString_2(fileName),
      );
      if (!written) {
        throw new KernelOpError('OP_FAILED', 'STEP writer failed');
      }
      return { data: oc.FS.readFile(fileName).slice() };
    } finally {
      try {
        oc.FS.unlink(fileName);
      } catch {
        // The writer may have failed before it opened the file.
      }
    }
  }

  /** Bodies a STEP file carries, without building them: names and colours. */
  inspectStep(params: InspectStepParams): InspectStepResult {
    const { oc, colorTool, labels, names } = this.readStepDocument(params.data);
    if (labels.length === 0) {
      throw new KernelOpError('INVALID_PARAMS', 'The STEP file has no solid bodies');
    }
    return {
      bodies: labels.map((label, index) => ({
        name: names[index] ?? `Part ${index + 1}`,
        color: stepBodyColor(oc, colorTool, label),
      })),
    };
  }

  /** Builds the bodies of a STEP file into kernel shapes. */
  importStep(params: ImportStepParams): ImportStepResult {
    const { oc, labels } = this.readStepDocument(params.data);
    if (labels.length === 0) {
      throw new KernelOpError('INVALID_PARAMS', 'The STEP file has no solid bodies');
    }
    const bodies: ImportStepResult['bodies'] = [];
    labels.forEach((label, index) => {
      const shape = new oc.TopoDS_Shape();
      if (!oc.XCAFDoc_ShapeTool.GetShape_1(label, shape) || shape.IsNull()) {
        throw new KernelOpError('OP_FAILED', `STEP body ${index + 1} has no shape`);
      }
      const shapeId = `${params.prefix}:step-${index}`;
      const faces = this.faceShapes(shape).length;
      const scope = params.name ?? params.prefix;
      this.storeShape(
        shapeId,
        shape,
        createShapeNames(
          Array.from({ length: faces }, (_, faceIndex) => `import/face/${faceIndex}`),
          scope,
          scope,
        ),
      );
      bodies.push({ shapeId, stats: this.shapeStats(shapeId) });
    });
    return { bodies };
  }

  /**
   * Reads a STEP file into an XCAF document and returns its simple shapes. The
   * file is written to the wasm filesystem for the reader and removed again; the
   * document keeps the shapes it produced.
   */
  private readStepDocument(data: Uint8Array): {
    oc: OcctBindings;
    document: OcctDocument;
    shapeTool: OcctShapeTool;
    colorTool: OcctColorTool;
    labels: OcctLabel[];
    names: string[];
  } {
    const oc = this.requireOc();
    // The reader in this OCCT build refuses paths longer than ten characters,
    // so the temporary file gets a short rotating name.
    const fileName = `r${(this.importPass += 1) % 1000}.stp`;
    oc.FS.writeFile(fileName, data);
    try {
      const reader = new oc.STEPCAFControl_Reader_1();
      reader.SetNameMode(true);
      reader.SetColorMode(true);
      const status = reader.ReadFile(fileName);
      if (!status || status.value !== 1) {
        throw new KernelOpError('OP_FAILED', 'STEP file could not be read');
      }
      const document = new oc.TDocStd_Document(
        new oc.TCollection_ExtendedString_2('MDTV-XCAF', true),
      );
      if (!reader.Transfer_1(new oc.Handle_TDocStd_Document_2(document))) {
        throw new KernelOpError('OP_FAILED', 'STEP file could not be transferred');
      }
      const shapeTool = oc.XCAFDoc_DocumentTool.ShapeTool(document.Main()).get();
      const colorTool = oc.XCAFDoc_DocumentTool.ColorTool(document.Main()).get();
      const labels: OcctLabel[] = [];
      const iterator = new oc.TDF_ChildIterator_2(document.Main(), true);
      while (iterator.More()) {
        const label = iterator.Value();
        if (oc.XCAFDoc_ShapeTool.IsSimpleShape(label)) labels.push(label);
        iterator.Next();
      }
      return { oc, document, shapeTool, colorTool, labels, names: stepProductNames(data) };
    } finally {
      try {
        oc.FS.unlink(fileName);
      } catch {
        // The reader may have failed before it opened the file.
      }
    }
  }

  dispose(shapeId: string): boolean {
    this.releaseEdges(shapeId);
    this.shapeNames.delete(shapeId);
    const shape = this.shapes.get(shapeId);
    const removed = this.shapes.delete(shapeId);
    if (shape) this.releaseShape(shape);
    return removed;
  }

  clear(): void {
    for (const shapeId of [...this.shapeEdges.keys()]) this.releaseEdges(shapeId);
    // The same shape can be named twice (a treatment pass aliases its input), so
    // every object is freed once.
    const shapes = [...new Set(this.shapes.values())];
    this.shapes.clear();
    this.shapeEdges.clear();
    this.shapeNames.clear();
    for (const shape of shapes) {
      try {
        shape.delete?.();
      } catch {
        // Already freed through another handle.
      }
    }
  }

  private extrudeLoop(loop: ProfileLoop, params: MakePrismParams, scope: string): NamedShape {
    const oc = this.requireOc();
    const plane = profilePlane(params);
    const [nx, ny, nz] = plane.normal;
    const { wire, edges } = this.buildWireWithKeys(loop, plane);
    const maker = new oc.BRepBuilderAPI_MakeFace_15(wire, false);
    if (!maker.IsDone()) {
      throw new KernelOpError('INVALID_PARAMS', 'Sketch region contour is not closed');
    }
    const face = maker.Face();
    let solid: NamedShape | null = null;
    for (const [index, distance] of params.distances.entries()) {
      // A union reaches a hair behind its plane so it shares material with the
      // body it joins: a tool that only touches a face stays a solid of its
      // own, and the boolean silently adds nothing. The overlap belongs to the
      // same sweep — two prisms stacked on one plane leave a seam that stops
      // the union from joining anything.
      const overlap = index === 0 && distance > 0 ? Math.max(0, params.embed ?? 0) : 0;
      const length = distance + overlap;
      const vector = new oc.gp_Vec_4(nx * length, ny * length, nz * length);
      const prism = new oc.BRepPrimAPI_MakePrism_1(face, vector, false, true);
      if (!prism.IsDone()) {
        throw new KernelOpError('OP_FAILED', 'Extrude failed for a sketch region');
      }
      let part = prism.Shape();
      const partNames = this.prismFaceNames(
        part,
        prism,
        edges,
        scope,
        index,
        params.distances.length,
      );
      if (overlap > 0) {
        // The sweep grew along the normal, so it moves back into the material
        // by the overlap it was given. A transform keeps the topology, so the
        // names travel with it unchanged.
        const back = new oc.gp_Trsf_1();
        back.SetTranslation_1(new oc.gp_Vec_4(-nx * overlap, -ny * overlap, -nz * overlap));
        part = new oc.BRepBuilderAPI_Transform_2(part, back, true).Shape();
      }
      const partShape: NamedShape = { shape: part, names: partNames };
      solid = solid
        ? this.booleanNamed(solid, partShape, 'fuse', `${scope}/sweep-${index}`, scope)
        : partShape;
    }
    if (!solid) throw new KernelOpError('OP_FAILED', 'Extrude produced no geometry');
    return solid;
  }

  /**
   * Names of one prism: the two caps come from the faces the sweep starts and
   * ends on, every side face from the profile edge that generated it.
   */
  private prismFaceNames(
    part: OcctShape,
    prism: {
      FirstShape(): OcctShape;
      LastShape(): OcctShape;
      Generated(shape: OcctShape): OcctShapeList;
    },
    edges: ReadonlyArray<{ shape: OcctShape; key: string }>,
    scope: string,
    distanceIndex: number,
    distanceCount: number,
  ): ShapeNames {
    const faces = this.faceShapes(part);
    const created = new Map<number, string>();
    const assign = (face: OcctShape, path: string) => {
      const index = this.indexOfFace(faces, face);
      if (index >= 0 && !created.has(index)) created.set(index, path);
    };
    const startPath = distanceCount > 1 ? `cap/start-${distanceIndex}` : 'cap/start';
    const endPath = distanceCount > 1 ? `cap/end-${distanceIndex}` : 'cap/end';
    try {
      for (const face of this.faceShapes(prism.FirstShape())) assign(face, startPath);
      for (const face of this.faceShapes(prism.LastShape())) assign(face, endPath);
    } catch {
      // A one-sided sweep still has a start; a maker that cannot say so leaves
      // the cap to the fallback key below.
    }
    for (const edge of edges) {
      let generated: OcctShape[] = [];
      try {
        generated = this.drainShapes(prism.Generated(edge.shape));
      } catch {
        generated = [];
      }
      const ranks = generated
        .map((face) => ({ face, key: this.faceMeasure(face) }))
        .sort((left, right) => left.key.area - right.key.area);
      ranks.forEach(({ face }, rank) => {
        assign(face, generated.length === 1 ? `side/${edge.key}` : `side/${edge.key}/${rank}`);
      });
    }
    return propagateNames({
      faceCount: faces.length,
      inherited: new Map(),
      faceKeys: this.faceKeys(faces),
      created,
      scope,
      // The scope may name a region or a hole; the owner is the operation.
      owner: scope.split('/')[0] ?? scope,
    });
  }

  private revolveLoop(
    loop: ProfileLoop,
    params: MakeRevolveParams,
    sweep: RevolveSweep,
    scope: string,
  ): NamedShape {
    const oc = this.requireOc();
    const plane = profilePlane(params);
    const { wire, edges } = this.buildWireWithKeys(loop, plane);
    const maker = new oc.BRepBuilderAPI_MakeFace_15(wire, false);
    if (!maker.IsDone()) {
      throw new KernelOpError('INVALID_PARAMS', 'Sketch region contour is not closed');
    }
    return this.revolveFace(maker.Face(), params.axis, sweep, scope, edges);
  }

  /** Places the face at the start of the sweep, then turns it to the end. */
  private revolveFace(
    face: OcctShape,
    axis: RevolveAxisLine,
    sweep: RevolveSweep,
    scope: string,
    edges: ReadonlyArray<{ shape: OcctShape; key: string }>,
  ): NamedShape {
    const oc = this.requireOc();
    const ax1 = revolveAxisLine(oc, axis);
    let placed = face;
    if (Math.abs(sweep.start) > 1e-12) {
      const rotation = new oc.gp_Trsf_1();
      rotation.SetRotation_1(ax1, sweep.start);
      const transform = new oc.BRepBuilderAPI_Transform_2(face, rotation, true);
      if (!transform.IsDone()) {
        throw new KernelOpError('OP_FAILED', 'Revolve could not place the profile');
      }
      placed = transform.Shape();
    }
    const maker = new oc.BRepPrimAPI_MakeRevol_1(placed, ax1, sweep.angle, true);
    if (!maker.IsDone()) {
      throw new KernelOpError('OP_FAILED', 'Revolve failed for the profile');
    }
    const shape = maker.Shape();
    return { shape, names: this.revolveFaceNames(shape, maker, edges, scope) };
  }

  /**
   * Names of a revolve: caps start and end where the sweep opens the profile,
   * every other face comes from the profile edge that generated it.
   */
  private revolveFaceNames(
    shape: OcctShape,
    maker: {
      FirstShape(): OcctShape;
      LastShape(): OcctShape;
      Generated(shape: OcctShape): OcctShapeList;
    },
    edges: ReadonlyArray<{ shape: OcctShape; key: string }>,
    scope: string,
  ): ShapeNames {
    const faces = this.faceShapes(shape);
    const created = new Map<number, string>();
    const assign = (face: OcctShape, path: string) => {
      const index = this.indexOfFace(faces, face);
      if (index >= 0 && !created.has(index)) created.set(index, path);
    };
    try {
      for (const face of this.faceShapes(maker.FirstShape())) assign(face, 'cap/start');
      for (const face of this.faceShapes(maker.LastShape())) assign(face, 'cap/end');
    } catch {
      // A full turn has no visible start or end cap.
    }
    for (const edge of edges) {
      let generated: OcctShape[] = [];
      try {
        generated = this.drainShapes(maker.Generated(edge.shape));
      } catch {
        generated = [];
      }
      generated.forEach((face, rank) => {
        assign(face, generated.length === 1 ? `side/${edge.key}` : `side/${edge.key}/${rank}`);
      });
    }
    return propagateNames({
      faceCount: faces.length,
      inherited: new Map(),
      faceKeys: this.faceKeys(faces),
      created,
      scope,
      // The scope may name a region or a hole; the owner is the operation.
      owner: scope.split('/')[0] ?? scope,
    });
  }

  private buildWire(loop: ProfileLoop, plane: ProfilePlane): OcctShape {
    return this.buildWireWithKeys(loop, plane).wire;
  }

  /** The wire of a contour, with the stable key of every edge it was built from. */
  private buildWireWithKeys(
    loop: ProfileLoop,
    plane: ProfilePlane,
  ): { wire: OcctShape; edges: Array<{ shape: OcctShape; key: string }> } {
    const oc = this.requireOc();
    if (loop.curves.length === 0) {
      throw new KernelOpError('INVALID_PARAMS', 'Sketch region contour is empty');
    }
    this.assertClosedLoop(loop);
    const edges = loop.curves.map((curve, index) => ({
      shape: this.buildEdge(curve, plane),
      key: loop.keys?.[index] ?? `curve-${index}`,
    }));
    const maker = new oc.BRepBuilderAPI_MakeWire_2(edges[0]!.shape);
    for (const edge of edges.slice(1)) {
      maker.Add_1(edge.shape);
    }
    if (!maker.IsDone()) {
      throw new KernelOpError('INVALID_PARAMS', 'Sketch region contour has open ends');
    }
    const wire = maker.Wire();
    // The wire builder copies the edges it is given, so the copies are what a
    // prism can report `Generated` faces for. The explorer walks them in the
    // order the contour was built, which is what pairs each face with its key.
    const explorer = new oc.BRepTools_WireExplorer_2(wire);
    const ordered: Array<{ shape: OcctShape; key: string }> = [];
    let index = 0;
    while (explorer.More()) {
      ordered.push({
        shape: explorer.Current(),
        key: edges[index]?.key ?? `curve-${index}`,
      });
      explorer.Next();
      index += 1;
    }
    return { wire, edges: ordered.length === edges.length ? ordered : edges };
  }

  private assertClosedLoop(loop: ProfileLoop): void {
    const first = loop.curves[0]!;
    if (loop.curves.length === 1 && first.type === 'circle') return;
    if (loop.curves.some((curve) => curve.type === 'circle')) {
      throw new KernelOpError('INVALID_PARAMS', 'A full circle must be the whole contour');
    }
    const tolerance = 1e-6;
    let previousEnd = curveEnd(first);
    for (const curve of loop.curves.slice(1)) {
      const start = curveStart(curve);
      if (Math.hypot(start[0] - previousEnd[0], start[1] - previousEnd[1]) > tolerance) {
        throw new KernelOpError('INVALID_PARAMS', 'Sketch region contour has open ends');
      }
      previousEnd = curveEnd(curve);
    }
    const firstStart = curveStart(first);
    if (Math.hypot(firstStart[0] - previousEnd[0], firstStart[1] - previousEnd[1]) > tolerance) {
      throw new KernelOpError('INVALID_PARAMS', 'Sketch region contour is not closed');
    }
  }

  private buildEdge(curve: ProfileCurve, plane: ProfilePlane): OcctShape {
    const oc = this.requireOc();
    if (curve.type === 'line') {
      const from = planePoint(oc, plane, curve.x1, curve.y1);
      const to = planePoint(oc, plane, curve.x2, curve.y2);
      return new oc.BRepBuilderAPI_MakeEdge_3(from, to).Edge();
    }
    if (curve.type === 'bspline') {
      // The poles are the curve, so they are lifted onto the plane and the
      // spline is built from them: an exact edge, and one smooth face when the
      // profile is swept.
      const poles = new oc.TColgp_Array1OfPnt_2(1, curve.poles.length);
      curve.poles.forEach((point, index) => {
        poles.SetValue(index + 1, planePoint(oc, plane, point[0], point[1]));
      });
      const knots = new oc.TColStd_Array1OfReal_2(1, curve.knots.length);
      curve.knots.forEach((knot, index) => knots.SetValue(index + 1, knot));
      const multiplicities = new oc.TColStd_Array1OfInteger_2(1, curve.multiplicities.length);
      curve.multiplicities.forEach((multiplicity, index) =>
        multiplicities.SetValue(index + 1, multiplicity),
      );
      let spline: unknown;
      if (curve.weights) {
        const weights = new oc.TColStd_Array1OfReal_2(1, curve.weights.length);
        curve.weights.forEach((weight, index) => weights.SetValue(index + 1, weight));
        spline = new oc.Geom_BSplineCurve_2(
          poles,
          weights,
          knots,
          multiplicities,
          curve.degree,
          false,
        );
      } else {
        spline = new oc.Geom_BSplineCurve_1(poles, knots, multiplicities, curve.degree, false);
      }
      const maker = new oc.BRepBuilderAPI_MakeEdge_24(new oc.Handle_Geom_Curve_2(spline));
      if (!maker.IsDone()) {
        throw new KernelOpError('INVALID_PARAMS', 'Sketch curve cannot be built');
      }
      const edge = maker.Edge();
      return curve.reversed ? oc.TopoDS.Edge_1(edge.Reversed()) : edge;
    }
    // Orienting the curve with the plane axes keeps sketch angles unchanged.
    const centre = planePoint(oc, plane, curve.cx, curve.cy);
    const direction = (angle: number) =>
      new oc.gp_Dir_4(
        plane.xAxis[0] * Math.cos(angle) + plane.yAxis[0] * Math.sin(angle),
        plane.xAxis[1] * Math.cos(angle) + plane.yAxis[1] * Math.sin(angle),
        plane.xAxis[2] * Math.cos(angle) + plane.yAxis[2] * Math.sin(angle),
      );
    const axis = new oc.gp_Ax2_2(
      centre,
      new oc.gp_Dir_4(plane.normal[0], plane.normal[1], plane.normal[2]),
      direction(curve.type === 'ellipse' ? curve.rotation : 0),
    );
    let edge: OcctShape;
    if (curve.type === 'ellipse') {
      // OCCT measures the ellipse from its longer axis, while a sketch may have
      // drawn the shorter one first; the Y axis then becomes the reference and
      // every angle a quarter turn back.
      const swap = curve.ry > curve.rx;
      const axis2 = swap
        ? new oc.gp_Ax2_2(
            centre,
            new oc.gp_Dir_4(plane.normal[0], plane.normal[1], plane.normal[2]),
            direction(curve.rotation + Math.PI / 2),
          )
        : axis;
      const shape = new oc.gp_Elips_2(
        axis2,
        Math.max(curve.rx, curve.ry),
        Math.min(curve.rx, curve.ry),
      );
      const shift = swap ? -Math.PI / 2 : 0;
      edge =
        curve.startAngle === undefined || curve.endAngle === undefined
          ? new oc.BRepBuilderAPI_MakeEdge_12(shape).Edge()
          : new oc.BRepBuilderAPI_MakeEdge_13(
              shape,
              curve.startAngle + shift,
              curve.endAngle + shift,
            ).Edge();
    } else {
      const circle = new oc.gp_Circ_2(axis, curve.r);
      edge =
        curve.type === 'circle'
          ? new oc.BRepBuilderAPI_MakeEdge_8(circle).Edge()
          : new oc.BRepBuilderAPI_MakeEdge_9(circle, curve.startAngle, curve.endAngle).Edge();
    }
    if (!curve.reversed) return edge;
    // Reversed() returns a generic shape, but the wire builder needs an edge.
    return oc.TopoDS.Edge_1(edge.Reversed());
  }

  // Coplanar faces produced by a fuse are one geometric face to the user, so
  // they must be one topological face for picking and for downstream features.
  private unify(shape: OcctShape): OcctShape {
    return this.unifyNamed(shape, undefined, '', '').shape;
  }

  /**
   * The same merge as `unify`, carrying names through the faces it joins.
   * `UnifySameDomain` reports its history, so a merged face keeps every name it
   * covers as an alias.
   */
  private unifyNamed(
    shape: OcctShape,
    names: ShapeNames | undefined,
    scope: string,
    owner: string,
  ): { shape: OcctShape; names?: ShapeNames } {
    const oc = this.requireOc();
    // A shape with a face that only grazes another can make the merge give up,
    // and an unmerged body is still the right body — just with an extra seam.
    const modes: Array<[boolean, boolean, boolean]> = [
      [true, true, false],
      [true, true, true],
      [true, false, false],
      [false, true, false],
    ];
    for (const [unifyEdges, unifyFaces, concat] of modes) {
      try {
        const unify = new oc.ShapeUpgrade_UnifySameDomain_2(shape, unifyEdges, unifyFaces, concat);
        unify.Build();
        const result = unify.Shape();
        if (result.IsNull()) continue;
        if (unifyFaces && !this.mergedFacesValid(shape, result)) continue;
        if (!names) return { shape: result };
        let history: OcctHistory | null;
        try {
          history = unify.History_1().get();
        } catch {
          history = null;
        }
        if (!history) return { shape: result, names };
        return {
          shape: result,
          names: this.nameFromHistory({
            result,
            mapper: history,
            sources: [{ shape, names }],
            scope,
            owner,
            createdPrefix: 'merge',
          }),
        };
      } catch {
        // Try the next mode, then keep the shape as it is.
      }
    }
    return { shape, names };
  }

  /**
   * Whether every face the merge created is a valid face.
   *
   * Merging faces that lie on one surface is not always sound. Two regions of
   * the same torus that meet only along the cut of a boolean — the inner and the
   * outer side of the tube — become one face that no longer closes the solid,
   * and the body then has holes in it. The merge is a cosmetic step, so a merge
   * that produces a face the checker refuses is thrown away and the next, more
   * careful mode is tried.
   */
  private mergedFacesValid(before: OcctShape, after: OcctShape): boolean {
    const oc = this.requireOc();
    const kept: OcctShape[] = [];
    const beforeExplorer = new oc.TopExp_Explorer_2(
      before,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (beforeExplorer.More()) {
      kept.push(beforeExplorer.Current());
      beforeExplorer.Next();
    }
    const afterExplorer = new oc.TopExp_Explorer_2(
      after,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (afterExplorer.More()) {
      const face = afterExplorer.Current();
      afterExplorer.Next();
      // A face the merge did not touch is the very same face it was before.
      if (kept.some((candidate) => candidate.IsSame(face))) continue;
      if (!new oc.BRepCheck_Analyzer(face, true).IsValid_2()) return false;
    }
    return true;
  }

  private boolean(base: OcctShape, tool: OcctShape, op: BooleanParams['op']): OcctShape {
    return this.booleanMaker(base, tool, op).Shape();
  }

  private booleanMaker(
    base: OcctShape,
    tool: OcctShape,
    op: BooleanParams['op'],
    fillHistory = false,
  ): OcctBooleanMaker {
    const oc = this.requireOc();
    const maker =
      op === 'fuse'
        ? new oc.BRepAlgoAPI_Fuse_3(base, tool)
        : op === 'cut'
          ? new oc.BRepAlgoAPI_Cut_3(base, tool)
          : new oc.BRepAlgoAPI_Common_3(base, tool);
    if (fillHistory) maker.SetToFillHistory(true);
    maker.Build();
    if (maker.Shape().IsNull()) {
      throw new KernelOpError('OP_FAILED', `Boolean ${op} produced an empty shape`);
    }
    return maker;
  }

  /** A boolean that carries the names of the shapes it was made from. */
  private booleanNamed(
    base: { shape: OcctShape; names?: ShapeNames; prefix?: string },
    tool: { shape: OcctShape; names?: ShapeNames; prefix?: string },
    op: BooleanParams['op'],
    scope: string,
    owner: string,
    reown = false,
    createdPrefix = 'new',
  ): { shape: OcctShape; names?: ShapeNames; maker: OcctBooleanMaker } {
    const maker = this.booleanMaker(base.shape, tool.shape, op, true);
    const shape = maker.Shape();
    const sources = [base, tool]
      .filter((source): source is { shape: OcctShape; names: ShapeNames; prefix?: string } =>
        Boolean(source.names),
      )
      .map((source) => ({
        shape: source.shape,
        names: source.names!,
        ...(source.prefix ? { prefix: source.prefix } : {}),
      }));
    if (sources.length === 0) return { shape, maker };
    let history: OcctHistory | null;
    try {
      history = maker.History().get();
    } catch {
      history = null;
    }
    if (!history) return { shape, maker };
    return {
      shape,
      maker,
      names: this.nameFromHistory({
        result: shape,
        mapper: history,
        sources,
        scope,
        owner,
        reown,
        createdPrefix,
      }),
    };
  }

  /**
   * For every face of `result`, in shape order, the index of the face of `base`
   * it is: a boolean keeps the faces it does not touch, so identity survives.
   * Modified and new faces report -1.
   */
  private facesFromBase(result: OcctShape, base: OcctShape): number[] {
    const oc = this.requireOc();
    const baseFaces: OcctShape[] = [];
    const baseExplorer = new oc.TopExp_Explorer_2(
      base,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (baseExplorer.More()) {
      baseFaces.push(baseExplorer.Current());
      baseExplorer.Next();
    }

    const map: number[] = [];
    const explorer = new oc.TopExp_Explorer_2(
      result,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    while (explorer.More()) {
      const face = explorer.Current();
      let index = -1;
      for (let candidate = 0; candidate < baseFaces.length; candidate += 1) {
        if (baseFaces[candidate]!.IsSame(face)) {
          index = candidate;
          break;
        }
      }
      map.push(index);
      explorer.Next();
    }
    return map;
  }

  private countTopology(shape: OcctShape): ShapeStats {
    const oc = this.requireOc();
    return {
      faces: this.countSubShapes(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE),
      edges: this.countSubShapes(shape, oc.TopAbs_ShapeEnum.TopAbs_EDGE),
      solids: this.countSubShapes(shape, oc.TopAbs_ShapeEnum.TopAbs_SOLID),
    };
  }

  private countSubShapes(shape: OcctShape, kind: number): number {
    const oc = this.requireOc();
    const explorer = new oc.TopExp_Explorer_2(shape, kind, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
    const unique: OcctShape[] = [];
    while (explorer.More()) {
      const current = explorer.Current();
      if (!unique.some((candidate) => candidate.IsSame(current))) {
        unique.push(current);
      }
      explorer.Next();
    }
    return unique.length;
  }

  // Tessellation numbers faces in explorer order, so the same walk finds the
  // face the viewport reported in `TessellationResult.faceIds`.
  private findFace(shape: OcctShape, faceId: number): OcctShape | null {
    const oc = this.requireOc();
    const explorer = new oc.TopExp_Explorer_2(
      shape,
      oc.TopAbs_ShapeEnum.TopAbs_FACE,
      oc.TopAbs_ShapeEnum.TopAbs_SHAPE,
    );
    let index = 0;
    while (explorer.More()) {
      if (index === faceId) return oc.TopoDS.Face_1(explorer.Current());
      index += 1;
      explorer.Next();
    }
    return null;
  }

  private getShape(shapeId: string): OcctShape {
    const shape = this.shapes.get(shapeId);
    if (!shape) {
      throw new KernelOpError('SHAPE_NOT_FOUND', `Unknown shape: ${shapeId}`);
    }
    return shape;
  }

  private requireOc(): OcctBindings {
    if (!this.oc) {
      throw new KernelOpError('OP_FAILED', 'OCCT kernel is not initialized');
    }
    return this.oc;
  }
}

function updateBounds(
  min: [number, number, number],
  max: [number, number, number],
  x: number,
  y: number,
  z: number,
): void {
  if (x < min[0]) min[0] = x;
  if (y < min[1]) min[1] = y;
  if (z < min[2]) min[2] = z;
  if (x > max[0]) max[0] = x;
  if (y > max[1]) max[1] = y;
  if (z > max[2]) max[2] = z;
}

/** `#rrggbb` from the model as the 0..1 channels a `Quantity_Color` takes. */
function stepColor(value: string): [number, number, number] {
  const hex = value.trim().replace(/^#/, '');
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((digit) => digit + digit)
          .join('')
      : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return [0.7, 0.7, 0.7];
  const number = Number.parseInt(full, 16);
  return [((number >> 16) & 0xff) / 255, ((number >> 8) & 0xff) / 255, (number & 0xff) / 255];
}

/** Colour of one STEP body, or null when the file carries none. */
function stepBodyColor(
  oc: OcctBindings,
  colorTool: OcctColorTool,
  label: OcctLabel,
): string | null {
  const color = new oc.Quantity_Color_3(0, 0, 0, 1);
  const read = (type: unknown) => {
    try {
      return colorTool.GetColor_4(label, type, color);
    } catch {
      return false;
    }
  };
  let found =
    read(oc.XCAFDoc_ColorType.XCAFDoc_ColorSurf) || read(oc.XCAFDoc_ColorType.XCAFDoc_ColorCurv);
  if (!found) {
    try {
      found = colorTool.GetColor_1(label, color);
    } catch {
      found = false;
    }
  }
  if (!found) return null;
  const channel = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value)) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(color.Red())}${channel(color.Green())}${channel(color.Blue())}`;
}

/** `PRODUCT` names of a STEP file, in document order. */
function stepProductNames(data: Uint8Array): string[] {
  const text = new TextDecoder().decode(data);
  const names: string[] = [];
  for (const match of text.matchAll(/PRODUCT\s*\(\s*'((?:[^']|'')*)'/g)) {
    const name = decodeStepString(match[1] ?? '').trim();
    if (name) names.push(name);
  }
  return names;
}

/** Part 21 escapes a name keeps: doubled quotes and the two hex forms. */
function decodeStepString(value: string): string {
  return value
    .replace(/''/g, "'")
    .replace(/\\X2\\([0-9A-Fa-f]+)\\X0\\/g, (_, hex: string) => {
      let text = '';
      for (let index = 0; index + 3 < hex.length; index += 4) {
        text += String.fromCharCode(Number.parseInt(hex.slice(index, index + 4), 16));
      }
      return text;
    })
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
}

interface ProfilePlane {
  origin: [number, number, number];
  xAxis: [number, number, number];
  yAxis: [number, number, number];
  normal: [number, number, number];
}

function unitVector(vector: readonly number[]): [number, number, number] {
  const length = Math.hypot(vector[0] ?? 0, vector[1] ?? 0, vector[2] ?? 0) || 1;
  return [(vector[0] ?? 0) / length, (vector[1] ?? 0) / length, (vector[2] ?? 0) / length];
}

// The sketch plane as an orthonormal frame; profile curves live in its 2D space.
function profilePlane(params: {
  origin: readonly number[];
  xAxis: readonly number[];
  yAxis: readonly number[];
}): ProfilePlane {
  const xAxis = unitVector(params.xAxis);
  const yAxis = unitVector(params.yAxis);
  const normal = unitVector([
    xAxis[1] * yAxis[2] - xAxis[2] * yAxis[1],
    xAxis[2] * yAxis[0] - xAxis[0] * yAxis[2],
    xAxis[0] * yAxis[1] - xAxis[1] * yAxis[0],
  ]);
  return { origin: [...params.origin] as [number, number, number], xAxis, yAxis, normal };
}

interface RevolveSweep {
  /** Where the profile starts, in radians around the axis. */
  start: number;
  /** Positive angle the profile turns through, at most a full turn. */
  angle: number;
}

const FULL_TURN = Math.PI * 2;

function revolveAxisLine(oc: OcctBindings, axis: RevolveAxisLine): unknown {
  const direction = unitVector(axis.direction);
  if (Math.hypot(axis.direction[0]!, axis.direction[1]!, axis.direction[2]!) < 1e-9) {
    throw new KernelOpError('INVALID_PARAMS', 'Revolve axis needs a direction');
  }
  return new oc.gp_Ax1_2(
    new oc.gp_Pnt_3(axis.origin[0], axis.origin[1], axis.origin[2]),
    new oc.gp_Dir_4(direction[0], direction[1], direction[2]),
  );
}

/**
 * Angles may come in either order and may pass a full turn; the sweep always
 * runs the short way from the lower angle, so no negative angle reaches OCCT.
 */
function revolveSweep(startAngle: number, endAngle: number): RevolveSweep {
  if (!Number.isFinite(startAngle) || !Number.isFinite(endAngle)) {
    throw new KernelOpError('INVALID_PARAMS', 'Revolve angles must be numbers');
  }
  const start = Math.min(startAngle, endAngle);
  const angle = Math.min(Math.abs(endAngle - startAngle), FULL_TURN);
  if (angle <= 1e-9) {
    throw new KernelOpError('INVALID_PARAMS', 'Revolve needs a non-zero angle');
  }
  return { start, angle };
}

function planePoint(oc: OcctBindings, plane: ProfilePlane, x: number, y: number) {
  const [ox, oy, oz] = plane.origin;
  const [xx, xy, xz] = plane.xAxis;
  const [yx, yy, yz] = plane.yAxis;
  return new oc.gp_Pnt_3(ox + xx * x + yx * y, oy + xy * x + yy * y, oz + xz * x + yz * y);
}

function ellipsePoint(curve: ProfileEllipse, angle: number): [number, number] {
  const cos = Math.cos(curve.rotation);
  const sin = Math.sin(curve.rotation);
  const x = Math.cos(angle) * curve.rx;
  const y = Math.sin(angle) * curve.ry;
  return [curve.cx + x * cos - y * sin, curve.cy + x * sin + y * cos];
}

function curveStart(curve: ProfileCurve): [number, number] {
  if (curve.type === 'line') return [curve.x1, curve.y1];
  if (curve.type === 'bspline') {
    const pole = curve.reversed ? curve.poles[curve.poles.length - 1] : curve.poles[0];
    return pole ?? [0, 0];
  }
  if (curve.type === 'circle') return [curve.cx + curve.r, curve.cy];
  if (curve.type === 'ellipse') {
    return ellipsePoint(curve, (curve.reversed ? curve.endAngle : curve.startAngle) ?? 0);
  }
  const angle = curve.reversed ? curve.endAngle : curve.startAngle;
  return [curve.cx + Math.cos(angle) * curve.r, curve.cy + Math.sin(angle) * curve.r];
}

function curveEnd(curve: ProfileCurve): [number, number] {
  if (curve.type === 'line') return [curve.x2, curve.y2];
  if (curve.type === 'bspline') {
    const pole = curve.reversed ? curve.poles[0] : curve.poles[curve.poles.length - 1];
    return pole ?? [0, 0];
  }
  if (curve.type === 'circle') return [curve.cx + curve.r, curve.cy];
  if (curve.type === 'ellipse') {
    return ellipsePoint(curve, (curve.reversed ? curve.startAngle : curve.endAngle) ?? 0);
  }
  const angle = curve.reversed ? curve.startAngle : curve.endAngle;
  return [curve.cx + Math.cos(angle) * curve.r, curve.cy + Math.sin(angle) * curve.r];
}

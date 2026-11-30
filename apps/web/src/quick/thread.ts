import type { FaceCylinder, TessellationResult } from '@icancad/kernel';
import { threadSleeveTolerance, threadSurfaceRadius } from '@icancad/model';
import type { BodyFaceRef, Model, Vec3 } from '@icancad/model';
import type { SelectionItem } from '../stores/documentStore';
import { selectedBodyFaces } from '../stores/selection';
import { faceIdByName } from '../kernel/topologyLookup';

/** The faces and mode a thread operation starts from. */
export interface ThreadTarget {
  faceRefs: BodyFaceRef[];
  mode: 'cut' | 'add';
  /** The first picked face is a boss (material inside), not a hole. */
  external: boolean;
}

/** A picked cylindrical face with the exact cylinder it lies on. */
export interface ThreadFaceGeometry {
  bodyId: string;
  name: string;
  faceId: number;
  cylinder: FaceCylinder;
}

function normalize3(value: Vec3): Vec3 {
  const length = Math.hypot(value[0], value[1], value[2]) || 1;
  return [value[0] / length, value[1] / length, value[2] / length];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function perpendicularTo(normal: Vec3): Vec3 {
  const axes: Vec3[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const aligned = (axis: Vec3) =>
    Math.abs(axis[0] * normal[0] + axis[1] * normal[1] + axis[2] * normal[2]);
  let base = axes[0]!;
  for (const axis of axes) if (aligned(axis) < aligned(base)) base = axis;
  return normalize3(cross3(base, normal));
}

/** A stable point and normal on a cylinder, used as the reference pose. */
function facePose(cylinder: FaceCylinder): { origin: Vec3; normal: Vec3 } {
  const axis = normalize3(cylinder.axis);
  const radial = perpendicularTo(axis);
  const middle = (cylinder.start + cylinder.end) / 2;
  const sign = cylinder.external ? 1 : -1;
  return {
    origin: [
      cylinder.origin[0] + axis[0] * middle + radial[0] * cylinder.radius,
      cylinder.origin[1] + axis[1] * middle + radial[1] * cylinder.radius,
      cylinder.origin[2] + axis[2] * middle + radial[2] * cylinder.radius,
    ],
    normal: [radial[0] * sign, radial[1] * sign, radial[2] * sign],
  };
}

/** Every picked face that is a full cylinder, with its exact surface. */
export function threadFaces(
  project: Model,
  selection: readonly SelectionItem[],
  meshes: Record<string, TessellationResult>,
): ThreadFaceGeometry[] {
  const faces: ThreadFaceGeometry[] = [];
  for (const picked of selectedBodyFaces(selection)) {
    const body = project.bodies.find((candidate) => candidate.id === picked.bodyId);
    if (!body || body.kind === 'mesh') continue;
    const mesh = meshes[picked.bodyId];
    const faceId = Number(picked.faceId);
    if (!mesh || !Number.isInteger(faceId)) continue;
    const cylinder = mesh.faceCylinders?.[faceId];
    const name = mesh.faceNames?.[faceId];
    if (!cylinder?.full || !name) continue;
    faces.push({ bodyId: picked.bodyId, name, faceId, cylinder });
  }
  return faces;
}

/**
 * The thread a selection offers. It always cuts: that is the operation people
 * mean by a thread, and growing a rib is a switch they turn on themselves.
 */
export function threadInputFromSelection(
  project: Model,
  selection: readonly SelectionItem[],
  meshes: Record<string, TessellationResult>,
): ThreadTarget | null {
  const faces = threadFaces(project, selection, meshes);
  if (faces.length === 0) return null;
  const faceRefs = faces.map((face) => {
    const pose = facePose(face.cylinder);
    return {
      bodyId: face.bodyId,
      name: face.name,
      normal: pose.normal,
      origin: pose.origin,
    } satisfies BodyFaceRef;
  });
  return {
    faceRefs,
    mode: 'cut',
    external: faces[0]!.cylinder.external,
  };
}

/** A picked face as a thread reference, with the side it is on. */
export function threadFaceRefFromPick(
  mesh: TessellationResult | undefined,
  bodyId: string,
  faceId: number,
): { ref: BodyFaceRef; external: boolean } | null {
  const cylinder = mesh?.faceCylinders?.[faceId];
  const name = mesh?.faceNames?.[faceId];
  if (!cylinder?.full || !name) return null;
  const pose = facePose(cylinder);
  return {
    ref: { bodyId, name, normal: pose.normal, origin: pose.origin },
    external: cylinder.external,
  };
}

/** The cylinder a stored face ref still names, or null once it is gone. */
export function threadFaceGeometry(
  mesh: TessellationResult | undefined,
  ref: BodyFaceRef,
): (FaceCylinder & { faceId: number; name: string }) | null {
  const faceId = faceIdByName(mesh, ref.name);
  if (faceId === null || !mesh) return null;
  const cylinder = mesh.faceCylinders?.[faceId];
  if (!cylinder?.full) return null;
  return { ...cylinder, faceId, name: ref.name };
}

/** Where a thread runs and what surface it runs on, before the kernel sees it. */
export interface ThreadSpanPlan {
  /** Radius the thread works on; a nominal size pulls it off the picked face. */
  surfaceRadius: number;
  /** Where the sweep starts, and where the helix phase is zero. */
  zFrom: number;
  /** Length of the sweep along the axis, in the thread's own direction. */
  sweepLength: number;
  /** How far the sweep runs before `zFrom`: the second direction and run-off. */
  lead: number;
  /**
   * The span the user asked for, without the run-off the kernel adds by itself.
   * A preview shows the ghost anywhere inside it, even outside the body: a
   * thread put past the end of the part is a mistake to see, not to hide.
   */
  requested: { low: number; high: number };
  /** Plain cylinder a nominal size needs under the thread, or null. */
  sleeve: { radius: number; zLow: number; zHigh: number } | null;
}

/**
 * The span and the surface of one threaded face. The kernel derives the same
 * numbers from the same inputs, so the preview draws the volume the committed
 * operation will actually take away: the first section sits exactly at the
 * offset, the second direction walks the other way from there, and the tool only
 * runs past the far end when the thread reaches it.
 */
export function planThreadSpan(params: {
  face: { radius: number; start: number; end: number; external: boolean };
  mode: 'cut' | 'add';
  height: number;
  offset: number;
  length: number;
  second: number;
  through: boolean;
  inverted: boolean;
  overrun: number;
  pitch: number;
  nominalDiameter: number | null;
}): ThreadSpanPlan | null {
  const { face, mode, inverted } = params;
  const axialSign = inverted ? -1 : 1;
  const faceLow = Math.min(face.start, face.end);
  const faceHigh = Math.max(face.start, face.end);
  let start = inverted ? face.end - params.offset : face.start + params.offset;
  if (mode === 'add') start = Math.min(face.end, Math.max(face.start, start));
  const available = params.through
    ? inverted
      ? start - face.start
      : face.end - start
    : Math.min(params.length, inverted ? start - face.start : face.end - start);
  if (!Number.isFinite(available) || available <= 1e-4) return null;

  const surfaceRadius = threadSurfaceRadius({
    faceRadius: face.radius,
    external: face.external,
    mode,
    height: params.height,
    nominalDiameter: params.nominalDiameter,
  });
  if (!(surfaceRadius > 1e-4)) return null;

  const low = Math.min(start, start + available * axialSign);
  const high = Math.max(start, start + available * axialSign);
  const overrun = mode === 'cut' ? Math.max(0, params.overrun) : 0;
  // The kernel runs off an end of the face the thread touches, and that extra
  // lead also shifts the phase of the helix. The preview has to start the sweep
  // at the same place, or its turns land a fraction of a turn away from the
  // groove the boolean cuts.
  const autoLead =
    overrun > 0 && (axialSign > 0 ? low <= faceLow + 1e-9 : high >= faceHigh - 1e-9)
      ? overrun
      : 0;
  const lead = mode === 'cut' ? Math.max(0, params.second, autoLead) : 0;
  const tail =
    overrun > 0 && (axialSign > 0 ? high >= faceHigh - 1e-9 : low <= faceLow + 1e-9)
      ? overrun
      : 0;

  const tolerance = threadSleeveTolerance(params.height);
  const needsSleeve =
    mode === 'cut'
      ? face.radius > surfaceRadius + tolerance
      : face.radius < surfaceRadius - tolerance;
  const pad = params.pitch;
  // A cut with no ring to turn first starts at the surface the material is
  // actually at, which is what the kernel does with the tool.
  const toolRadius = mode === 'cut' && !needsSleeve ? face.radius : surfaceRadius;

  const requestedLead = mode === 'cut' ? Math.max(0, params.second) : 0;
  const requestedFrom = start - requestedLead * axialSign;
  const requestedTo = start + available * axialSign;
  return {
    surfaceRadius: toolRadius,
    zFrom: start,
    sweepLength: available + lead + tail,
    lead,
    requested: {
      low: Math.min(requestedFrom, requestedTo),
      high: Math.max(requestedFrom, requestedTo),
    },
    sleeve: needsSleeve
      ? {
          radius: surfaceRadius,
          zLow: low - lead - pad,
          zHigh: high + tail + pad,
        }
      : null,
  };
}

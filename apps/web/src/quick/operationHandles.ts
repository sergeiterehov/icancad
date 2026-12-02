import type { TessellationResult } from '@icancad/kernel';
import {
  defaultRevolve,
  type EdgeTreatmentFeature,
  type EdgeTreatmentKind,
  type ExtrudeFeature,
  isDriven,
  type Feature,
  type Model,
  type Resolved,
  type ResolvedModel,
  type RevolveSpec,
  type SketchFeature,
  type SketchFrame,
  type ThreadFeature,
  type Vec3,
} from '@icancad/model';
import type { SelectionItem } from '../stores/documentStore';
import { resolvedFeatureFor } from '../stores/formulaStore';
import type { SceneArcHandle } from '../viewport/handle';
import { resolveRevolveAxis, revolveAngles } from '../sketch/revolveAxis';
import {
  QuickEdgeTreatmentDrag,
  QuickThreadDrag,
  QuickExtrudeDrag,
  RevolveAngleDrag,
  type ExtrudeHandleAxis,
  type QuickBodySource,
} from './controller';
import {
  edgeTreatmentGeometry,
  edgeTreatmentLimit,
  edgeTreatmentTargetFromSelection,
  treatmentFaceOffset,
  type EdgeTreatmentGeometry,
} from './edgeTreatment';
import {
  boundBodyFaceGeometry,
  findBoundExtrude,
  quickTargetFromSelection,
  resolveQuickTarget,
} from './target';
import { primitiveHandles } from './primitiveHandles';
import { arrayHandles } from './arrayHandles';
import { sketchRotationHandles } from './sketchRotationHandles';
import { instanceHandles } from './instanceHandles';
import { transformHandles } from './transformHandles';
import { quickTargetKey, type QuickTargetGeometry } from './types';
import { threadFaceGeometry } from './thread';

/** A drag started by an operation handle. */
export interface OperationHandleDrag {
  /** Extrude method while the gesture runs; the chip names it. */
  readonly op: ExtrudeFeature['op'] | null;
  /** Edge treatment kind while the gesture runs; the chip names it. */
  readonly kind: EdgeTreatmentKind | null;
  /** Value the operation currently has: the distance or the treatment size. */
  readonly value: number;
  /** Angle handles report degrees, a scale grip a percentage, the rest millimetres. */
  readonly unit?: 'length' | 'angle' | 'count' | 'number' | 'percent';
  /** What the drag chip calls this gesture, e.g. a primitive size or an axis. */
  readonly label?: string;
  /** `shift` asks an edge treatment for the other kind while the grab lasts. */
  update(value: number, shift?: boolean, move?: Vec3): void;
  end(): void;
  cancel(): void;
}

/**
 * The extrude arrow is the bigger one: extrusion is the operation the viewport
 * offers most often, and the two arrows hang off the same faces.
 */
const EXTRUDE_ARROW_THICKNESS = 2;

/**
 * A 3D affordance offered by an operation. The viewport only draws, hovers and
 * hit-tests it; creating or editing the operation is the operation's business.
 */
export interface OperationHandle {
  id: string;
  origin: Vec3;
  direction: Vec3;
  /** Length along `direction`; zero shows the idle affordance. */
  value: number;
  enabled: boolean;
  /** How heavy the arrow is drawn, relative to the thinnest one. */
  thickness?: number;
  tooltip: string;
  /** Present on an angle handle: the grip turns around an axis. */
  arc?: SceneArcHandle;
  /** Present on a radial orbit handle: the grip slides along a circle. */
  orbit?: SceneArcHandle;
  /** A trajectory the grip slides along: the pointer is read along it. */
  trail?: Vec3[];
  /**
   * A move grip is a circle, a scale grip a yellow square, a stepped grip a
   * ball, a section's resting place a framed dot; every other handle is an arrow.
   */
  kind?: 'arrow' | 'move' | 'ball' | 'square' | 'ring' | 'hub';
  /** Present on a ring: the circle it traces on the surface of a cylinder. */
  ring?: { center: Vec3; axis: Vec3; radius: number };
  /** Translation arrows and rotation rings take the colour of their world axis. */
  axis?: 'x' | 'y' | 'z';
  /** A short translation arrow keeps its screen length instead of a model size. */
  fixedLengthPx?: number;
  /** Size handles draw a dashed shaft; move arrows keep it solid. */
  shaft?: 'solid' | 'dashed';
  /** Only the arrowhead is grabbable; the shaft is just a dimension line. */
  tipOnly?: boolean;
  /** A ball rides a dashed guide to its value; false leaves it bare. */
  guide?: boolean;
  /** Screen distance the arrow stops short of its value, for a grip beside it. */
  endGapPx?: number;
  /** A secondary handle is grey; the default is the accent blue. */
  tone?: 'accent' | 'muted';
  /**
   * Draws the arrow on the side its axis points to even at a negative value, so
   * the section's arrow keeps showing the way the cut runs.
   */
  keepDirection?: boolean;
  /** A hub takes the pointer within this many pixels of its dot. */
  hitPx?: number;
  /** A hub keeps its grips alive within this radius, measured in screen pixels. */
  keepOpenPx?: number;
  beginDrag(): OperationHandleDrag;
}

export interface OperationHandleContext {
  project: Model;
  /** The same model with formulas resolved; read geometry and values here. */
  resolvedProject?: ResolvedModel | null;
  selection: readonly SelectionItem[];
  meshes: Record<string, TessellationResult>;
  /**
   * Shape of each body before the edited operation, keyed by body id. The mesh
   * of a finished operation no longer holds the edge it treated, so its refs
   * are read here.
   */
  baseMeshes: Record<string, TessellationResult>;
  sketchFrames: Record<string, SketchFrame>;
  bodies: readonly QuickBodySource[];
  labels: {
    extrude: string;
    /** Prospective handle: what a drag will create. */
    create: string;
    /** Handle of an existing operation: what a drag changes. */
    distance: string;
    /** Handle of the second, opposite direction. */
    secondDistance: string;
    /** Name of the edge treatment operation. */
    edgeTreatment: string;
    /** What a fresh grab will create, and the modifier that switches it. */
    edgeTreatmentTooltip: string;
    /** What the handle of an existing operation changes. */
    edgeTreatmentRadiusTooltip: string;
    edgeTreatmentDistanceTooltip: string;
    /** Thread length and start offset grips. */
    threadLength: string;
    threadSecond: string;
    threadOffset: string;
    /** The two ends of a revolve sweep. */
    revolveStart: string;
    revolveEnd: string;
    /** Translation gizmo of a primitive. */
    move: string;
    moveLabel: string;
    moveX: string;
    moveY: string;
    moveZ: string;
    /** Primitive size handles. */
    width: string;
    height: string;
    depth: string;
    radius: string;
    diameter: string;
    bottomRadius: string;
    topRadius: string;
    baseRadius: string;
    ringDiameter: string;
    tubeDiameter: string;
    ringRadius: string;
    tubeRadius: string;
    sides: string;
    sidesTooltip: string;
    /** Array step arrow, angle arc and count grip. */
    arraySpacing: string;
    arrayCount: string;
    arrayAngle: string;
    /** The three rings that turn a sketch plane. */
    sketchRotateX: string;
    sketchRotateY: string;
    sketchRotateZ: string;
    /** The three rings of a transform and its uniform scale grip. */
    transformRotateX: string;
    transformRotateY: string;
    transformRotateZ: string;
    transformScale: string;
  };
  /**
   * Centre of the volume the edited array repeats, named after the array it
   * belongs to. The array handles start there.
   */
  arraySeed?: { featureId: string; origin: Vec3 };
  /**
   * Where the edited transform turns and scales, and how much room its scale
   * grip measures. The rebuild measures it on the state before the operation.
   */
  transformPivot?: { featureId: string; origin: Vec3; radius: number };
}

/**
 * Handles the current document and selection offer. Each operation type adds
 * its own provider here; the viewport never builds a handle itself.
 */
export function resolvedFeature<T extends Feature>(feature: T): Resolved<T> | undefined {
  return resolvedFeatureFor(feature);
}

export function operationHandles(context: OperationHandleContext): OperationHandle[] {
  // A parameter that is a formula has no handle: dragging would have to replace
  // the expression with a number, which is not what the user is editing.
  return [
    ...extrudeHandles(context),
    ...edgeTreatmentHandles(context),
    ...threadHandles(context),
    ...primitiveHandles(context),
    ...arrayHandles(context),
    ...sketchRotationHandles(context),
    ...transformHandles(context),
    ...instanceHandles(context),
    // A disabled grip is one a formula drives, and it has nothing to drag; a
    // tick is drawn but never grabbed, so it is the one disabled handle that
    // still belongs on screen.
  ].filter((handle) => handle.enabled || handle.kind === 'ring');
}

function selectedExtrude(context: OperationHandleContext): ExtrudeFeature | undefined {
  if (context.selection.length !== 1 || context.selection[0]?.kind !== 'feature') return undefined;
  const feature = context.project.features.find(
    (candidate) => candidate.id === context.selection[0]?.id,
  );
  return feature?.type === 'extrude' && !feature.suppressed ? feature : undefined;
}

/** Geometry of the operation's own inputs, independent of face renumbering. */
function featureGeometry(
  feature: Resolved<ExtrudeFeature>,
  context: OperationHandleContext,
): QuickTargetGeometry | null {
  if (feature.faceRefs.length > 0) {
    const target = {
      kind: 'body-face' as const,
      bodyId: feature.faceRefs[0]!.bodyId,
      faceIds: [],
      names: feature.faceRefs.map((ref) => ref.name),
    };
    return boundBodyFaceGeometry(feature, target);
  }
  if (feature.sketchId) {
    const selection: SelectionItem[] =
      feature.scope === 'selected'
        ? feature.regions.map((region) => ({
            kind: 'face' as const,
            id: `${feature.sketchId}#${region}`,
          }))
        : [{ kind: 'sketch', id: feature.sketchId }];
    return resolveQuickTarget({
      project: context.project,
      selection,
      meshes: context.meshes,
      sketchFrames: context.sketchFrames,
    });
  }
  return null;
}

function extrudeHandle(
  geometry: QuickTargetGeometry,
  context: OperationHandleContext,
  feature: Resolved<ExtrudeFeature> | undefined,
  tooltip: string,
  axis: ExtrudeHandleAxis = 'primary',
): OperationHandle {
  const [x, y, z] = geometry.direction;
  return {
    id: feature
      ? axis === 'second'
        ? `extrude:${feature.id}:second`
        : `extrude:${feature.id}`
      : `extrude:new:${quickTargetKey(geometry.target)}`,
    origin: geometry.origin,
    direction: axis === 'second' ? [0 - x, 0 - y, 0 - z] : geometry.direction,
    thickness: EXTRUDE_ARROW_THICKNESS,
    value: feature
      ? axis === 'second'
        ? (feature.secondDirection?.distance ?? 0)
        : feature.reversed
          ? -feature.distance
          : feature.distance
      : 0,
    enabled: feature
      ? !isDriven(feature, axis === 'second' ? 'secondDirection.distance' : 'distance')
      : true,
    tooltip,
    beginDrag: () => {
      const drag = new QuickExtrudeDrag(
        geometry,
        context.bodies,
        context.labels.extrude,
        feature?.id,
        axis,
      );
      drag.start();
      return drag;
    },
  };
}

/**
 * A through-all extrusion has no free distance, so it offers no distance
 * handle; the operation is still edited in the inspector. A "to body" extent
 * takes its length from where the sweep meets the body, so it has none either.
 */
function extrudeHandlesFor(
  geometry: QuickTargetGeometry,
  context: OperationHandleContext,
  feature: Resolved<ExtrudeFeature> | undefined,
  tooltip: string,
): OperationHandle[] {
  if (!feature) return [extrudeHandle(geometry, context, undefined, tooltip)];
  const handles: OperationHandle[] = [];
  if (feature.end !== 'through-all' && feature.end !== 'to-body') {
    handles.push(extrudeHandle(geometry, context, feature, tooltip));
  }
  if (feature.secondDirection && feature.secondDirection.end !== 'through-all') {
    handles.push(
      extrudeHandle(geometry, context, feature, context.labels.secondDistance, 'second'),
    );
  }
  return handles;
}

/**
 * Where the angle handles of a revolve sit: on the circle the profile's
 * farthest point traces around the axis, so the handle starts at the profile
 * itself and turns with the sweep.
 */
interface RevolveArcFrame {
  center: Vec3;
  reference: Vec3;
  radius: number;
  axis: Vec3;
}

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalized(vector: Vec3): Vec3 | null {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  if (!Number.isFinite(length) || length < 1e-9) return null;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function perpendicularTo(normal: Vec3): Vec3 {
  const axes: Vec3[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const aligned = (axis: Vec3) => Math.abs(dot(axis, normal));
  let base = axes[0]!;
  for (const axis of axes) if (aligned(axis) < aligned(base)) base = axis;
  return normalized(cross(base, normal)) ?? [0, 1, 0];
}

/** Length and start-offset grips of a selected thread. */
function threadHandles(context: OperationHandleContext): OperationHandle[] {
  if (context.selection.length !== 1 || context.selection[0]?.kind !== 'feature') return [];
  const feature = context.project.features.find(
    (candidate): candidate is ThreadFeature =>
      candidate.id === context.selection[0]?.id &&
      candidate.type === 'thread' &&
      !candidate.suppressed,
  );
  if (!feature) return [];
  const resolved = resolvedFeature(feature);
  if (!resolved || feature.faceRefs.length === 0) return [];
  const ref = feature.faceRefs[0]!;
  const mesh = { ...context.meshes, ...context.baseMeshes }[ref.bodyId];
  const frame = threadFaceGeometry(mesh, ref);
  if (!frame) return [];
  const axis = normalized(frame.axis);
  if (!axis) return [];
  const sign = feature.inverted ? -1 : 1;
  const direction: Vec3 = [axis[0] * sign, axis[1] * sign, axis[2] * sign];
  const radial = perpendicularTo(axis);
  const at = (coordinate: number): Vec3 => [
    frame.origin[0] + axis[0] * coordinate + radial[0] * frame.radius,
    frame.origin[1] + axis[1] * coordinate + radial[1] * frame.radius,
    frame.origin[2] + axis[2] * coordinate + radial[2] * frame.radius,
  ];
  const start = feature.inverted
    ? frame.end - resolved.offset
    : frame.start + resolved.offset;
  const faceLength = Math.abs(frame.end - frame.start);
  const length = feature.through ? Math.max(0.1, faceLength - resolved.offset) : resolved.length;
  // Half the width of the material the tool takes: the groove mouth of a cut,
  // the crest land of a rib. The rings sit on those planes.
  const pitch = Number(resolved.profile.pitch) || 1;
  const crestFlat = Math.max(0, Number(resolved.profile.crestFlat) || 0);
  const mouth =
    feature.mode === 'cut'
      ? Math.max(0.01, pitch - crestFlat)
      : Math.max(0.01, crestFlat);
  const half = mouth / 2;
  return [
    {
      id: `thread:${feature.id}:length`,
      origin: at(start),
      direction,
      value: length,
      enabled: !isDriven(feature, 'length'),
      tooltip: context.labels.threadLength,
      beginDrag: () => {
        const drag = new QuickThreadDrag(feature.id, 'length');
        drag.start();
        return drag;
      },
    },
    {
      // The second direction is an arrow like the first one, only pointing the
      // other way: a groove dragged down a chamfer.
      id: `thread:${feature.id}:second`,
      origin: at(start),
      direction: [-direction[0], -direction[1], -direction[2]],
      value: resolved.secondLength,
      enabled: !isDriven(feature, 'secondLength'),
      tooltip: context.labels.threadSecond,
      beginDrag: () => {
        const drag = new QuickThreadDrag(feature.id, 'second');
        drag.start();
        return drag;
      },
    },
    {
      // The start itself is the grip: the ball sits where the thread really
      // begins and moving it is the offset. At zero it rests on the tick.
      id: `thread:${feature.id}:start`,
      kind: 'ball',
      thickness: 1,
      guide: false,
      // A place marker, not a distance: the ball sits on the point itself.
      fixedLengthPx: 0,
      origin: at(start),
      direction,
      value: 0,
      enabled: !isDriven(feature, 'offset'),
      tooltip: context.labels.threadOffset,
      beginDrag: () => {
        const drag = new QuickThreadDrag(feature.id, 'offset');
        drag.start();
        return drag;
      },
    },
    // The ring: a dashed circle on the surface at an axial position, so the
    // start and the end read on the part itself instead of across the viewport.
    ...(
      [
        {
          key: 'face',
          coordinate: feature.inverted ? frame.end : frame.start,
          tooltip: context.labels.threadOffset,
        },
        // The tool starts half a groove mouth before its first section and ends
        // half a mouth after its last one, so the rings mark where the material
        // is really touched rather than the nominal ends of the sweep.
        {
          key: 'start',
          coordinate: start - sign * (resolved.secondLength + half),
          tooltip: context.labels.threadLength,
        },
        {
          key: 'end',
          coordinate: start + sign * (length + half),
          tooltip: context.labels.threadLength,
        },
      ] as const
    ).map((ring) => ({
      id: `thread:${feature.id}:ring:${ring.key}`,
      kind: 'ring' as const,
      origin: at(ring.coordinate),
      direction,
      value: 0,
      ring: {
        center: [
          frame.origin[0] + axis[0] * ring.coordinate,
          frame.origin[1] + axis[1] * ring.coordinate,
          frame.origin[2] + axis[2] * ring.coordinate,
        ] as Vec3,
        axis,
        radius: frame.radius,
      },
      enabled: false,
      tooltip: ring.tooltip,
      beginDrag: () => new QuickThreadDrag(feature.id, 'offset'),
    })),
  ];
}

function revolveArcFrame(
  axis: { origin: Vec3; direction: Vec3 },
  geometry: QuickTargetGeometry | null,
): RevolveArcFrame | null {
  const points = [
    ...(geometry?.samples ?? []),
    ...(geometry?.faces.map((face) => face.centroid) ?? []),
  ];
  let center = axis.origin;
  if (points.length > 0) {
    const average: Vec3 = [0, 0, 0];
    for (const point of points) {
      average[0] += point[0] / points.length;
      average[1] += point[1] / points.length;
      average[2] += point[2] / points.length;
    }
    const along = dot(subtract(average, axis.origin), axis.direction);
    center = [
      axis.origin[0] + axis.direction[0] * along,
      axis.origin[1] + axis.direction[1] * along,
      axis.origin[2] + axis.direction[2] * along,
    ];
  }
  let reference: Vec3 | null = null;
  let radius = 0;
  for (const point of points) {
    const offset = subtract(point, center);
    const radial = subtract(
      offset,
      axis.direction.map((value) => value * dot(offset, axis.direction)) as Vec3,
    );
    const length = Math.hypot(radial[0], radial[1], radial[2]);
    if (length <= radius) continue;
    const direction = normalized(radial);
    if (!direction) continue;
    radius = length;
    reference = direction;
  }
  if (!reference || radius < 1e-3) {
    // Without a profile to measure, any perpendicular direction will do.
    const helper: Vec3 = Math.abs(axis.direction[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    reference = normalized(cross(axis.direction, helper));
    radius = 10;
  }
  if (!reference) return null;
  return { center, reference, radius: radius * 1.05, axis: axis.direction };
}

function gripAt(frame: RevolveArcFrame, degrees: number): Vec3 {
  const angle = (degrees * Math.PI) / 180;
  const tangent = cross(frame.axis, frame.reference);
  return [
    frame.center[0] +
      (frame.reference[0] * Math.cos(angle) + tangent[0] * Math.sin(angle)) * frame.radius,
    frame.center[1] +
      (frame.reference[1] * Math.cos(angle) + tangent[1] * Math.sin(angle)) * frame.radius,
    frame.center[2] +
      (frame.reference[2] * Math.cos(angle) + tangent[2] * Math.sin(angle)) * frame.radius,
  ];
}

/** The two angle handles of a revolve, or none before its axis is picked. */
function revolveHandles(
  feature: Resolved<ExtrudeFeature>,
  context: OperationHandleContext,
): OperationHandle[] {
  const revolve: Resolved<RevolveSpec> = feature.revolve ?? defaultRevolve();
  const axis = resolveRevolveAxis(revolve.axis, {
    meshes: context.meshes,
    sketches: context.project.features
      .filter((candidate): candidate is SketchFeature => candidate.type === 'sketch')
      .map((candidate) => resolvedFeatureFor(candidate))
      .filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate)),
    frames: context.sketchFrames,
  });
  if (!axis) return [];
  const frame = revolveArcFrame(axis, featureGeometry(feature, context));
  if (!frame) return [];
  const angles = revolveAngles(revolve);
  const handles: OperationHandle[] = [];
  for (const which of ['start', 'end'] as const) {
    const degrees = angles[which];
    const grip = gripAt(frame, degrees);
    const tangent = normalized(cross(frame.axis, subtract(grip, frame.center)));
    handles.push({
      id: `revolve:${feature.id}:${which}`,
      origin: grip,
      direction: tangent ?? frame.axis,
      value: degrees,
      enabled: !isDriven(feature, `revolve.${which}`),
      tooltip: which === 'start' ? context.labels.revolveStart : context.labels.revolveEnd,
      arc: {
        axis: frame.axis,
        center: frame.center,
        reference: frame.reference,
        angle: (degrees * Math.PI) / 180,
        radius: frame.radius,
      },
      beginDrag: () => {
        const drag = new RevolveAngleDrag(feature.id, which, revolve.inverted, degrees);
        drag.start();
        return drag;
      },
    });
  }
  return handles;
}

function extrudeHandles(context: OperationHandleContext): OperationHandle[] {
  // A focused operation owns its handle: dragging it changes that operation.
  const focused = selectedExtrude(context);
  const focusedResolved = focused ? resolvedFeature(focused) : undefined;
  if (focused && focusedResolved) {
    if (focusedResolved.method === 'revolve') return revolveHandles(focusedResolved, context);
    const geometry = featureGeometry(focusedResolved, context);
    return geometry
      ? extrudeHandlesFor(geometry, context, focusedResolved, context.labels.distance)
      : [];
  }
  if (focused) return [];

  // A selected face or sketch offers the operation that could be created from
  // it. If that input already belongs to an operation, its handle is offered
  // instead, so the method cannot be changed by dragging.
  const target = quickTargetFromSelection(context.project, context.selection, context.meshes);
  if (!target) return [];
  const bound = findBoundExtrude(context.project, target);
  const boundResolved = bound ? resolvedFeature(bound) : undefined;
  if (boundResolved?.method === 'revolve') return revolveHandles(boundResolved, context);
  const geometry =
    (bound && target.kind === 'body-face' ? boundBodyFaceGeometry(bound, target) : null) ??
    resolveQuickTarget({
      project: context.project,
      selection: context.selection,
      meshes: context.meshes,
      sketchFrames: context.sketchFrames,
    });
  if (!geometry) return [];
  return extrudeHandlesFor(
    geometry,
    context,
    boundResolved,
    bound ? context.labels.distance : context.labels.create,
  );
}

function selectedEdgeTreatment(context: OperationHandleContext): EdgeTreatmentFeature | undefined {
  if (context.selection.length !== 1 || context.selection[0]?.kind !== 'feature') return undefined;
  const feature = context.project.features.find(
    (candidate) => candidate.id === context.selection[0]?.id,
  );
  return feature?.type === 'edge-treatment' && !feature.suppressed ? feature : undefined;
}

/** Geometry of an operation from its own stored refs, independent of renaming. */
function featureTreatmentGeometry(
  feature: Resolved<EdgeTreatmentFeature>,
  context: OperationHandleContext,
): EdgeTreatmentGeometry | null {
  return edgeTreatmentGeometry(
    { faceRefs: feature.faceRefs, edgeRefs: feature.edgeRefs },
    { ...context.meshes, ...context.baseMeshes },
  );
}

/**
 * The arrow of an edge treatment. Its length is the distance from the edge to
 * the face the operation creates, so the tip sits on that face and follows the
 * pointer; the size the operation stores is the radius or the leg distance.
 */
function treatmentHandle(
  geometry: EdgeTreatmentGeometry,
  context: OperationHandleContext,
  feature: Resolved<EdgeTreatmentFeature> | undefined,
): OperationHandle {
  const tooltip = !feature
    ? context.labels.edgeTreatmentTooltip
    : feature.kind === 'fillet'
      ? context.labels.edgeTreatmentRadiusTooltip
      : context.labels.edgeTreatmentDistanceTooltip;
  return {
    id: feature ? `edge-treatment:${feature.id}` : `edge-treatment:new:${treatmentKey(geometry)}`,
    origin: geometry.origin,
    direction: geometry.direction,
    value: feature ? treatmentFaceOffset(feature.kind, feature.size, geometry.wedge) : 0,
    enabled: feature ? !isDriven(feature, 'size') : true,
    tooltip,
    beginDrag: () => {
      const drag = new QuickEdgeTreatmentDrag(geometry, context.labels.edgeTreatment, feature?.id);
      drag.start();
      return drag;
    },
  };
}

function treatmentKey(geometry: EdgeTreatmentGeometry): string {
  const { target } = geometry;
  return [
    ...target.faceRefs.map((ref) => `${ref.bodyId}#${ref.name}`),
    ...target.edgeRefs.map((ref) => `${ref.bodyId}#${ref.name}`),
  ].join(',');
}

/**
 * The edge treatment offered by the selection. Dragging the arrow cuts a
 * chamfer; holding shift rounds the corner instead, and the kind is fixed once
 * the grab ends.
 */
function edgeTreatmentHandles(context: OperationHandleContext): OperationHandle[] {
  // A focused operation owns its arrow: dragging it changes that operation.
  const focused = selectedEdgeTreatment(context);
  const focusedResolved = focused ? resolvedFeature(focused) : undefined;
  if (focused && focusedResolved) {
    const geometry = featureTreatmentGeometry(focusedResolved, context);
    if (!geometry) return [];
    return [treatmentHandle(geometry, context, focusedResolved)];
  }
  if (focused) return [];

  // A selection always offers a new operation. An existing one is opened by
  // double-clicking a face it created, which hands the operation its own arrow.
  // The selection was picked on the input of the edited operation, so its
  // edges are read there and not on the renumbered result.
  const target = edgeTreatmentTargetFromSelection(context.project, context.selection, {
    ...context.meshes,
    ...context.baseMeshes,
  });
  if (!target) return [];
  const geometry = edgeTreatmentGeometry(target, context.meshes);
  if (!geometry) return [];
  // No arrow where no treatment fits: the operation would be invisible.
  if (edgeTreatmentLimit(target, context.meshes) === null) return [];
  return [treatmentHandle(geometry, context, undefined)];
}

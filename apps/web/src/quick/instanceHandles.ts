import {
  activeModel,
  isDriven,
  type ComponentInstanceFeature,
  type ParamVec3,
  type Project,
  type Resolved,
  type Transform,
  type Vec3,
} from '@icancad/model';
import type { TessellationResult } from '@icancad/kernel';
import {
  axisRotation,
  multiplyRotation,
  rotatePoint,
  rotationAngles,
  transformMatrix,
  transformRotation,
  unrotatePoint,
} from '../kernel/transformPlacement';
import type { Matrix3x4 } from '../kernel/array';
import { placementDelta, transformMesh } from '../kernel/transformPreview';
import { useDocumentStore } from '../stores/documentStore';
import { liveProject, useLiveEditStore } from '../stores/liveEditStore';
import { resolvedFeatureFor } from '../stores/formulaStore';
import { useKernelStore } from '../stores/kernelStore';
import { snapAngle, snapLength } from './handleDrag';
import { resolvedFeature, type OperationHandle, type OperationHandleContext } from './operationHandles';

const AXES: Record<'x' | 'y' | 'z', Vec3> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};

/** How long the translation arrows are, in screen pixels. */
const MOVE_ARROW_PX = 96;
/** The rings ride further out, so a ring is never in the way of an arrow. */
const RING_RADIUS_PX = MOVE_ARROW_PX * 1.5;

type InstanceDragTarget =
  | { kind: 'position-axis'; axis: 0 | 1 | 2; label: string }
  | { kind: 'position-plane'; label: string }
  | { kind: 'rotation'; label: string; direction: Vec3 };

function selectedInstance(context: OperationHandleContext): ComponentInstanceFeature | undefined {
  if (context.selection.length !== 1 || context.selection[0]?.kind !== 'feature') return undefined;
  const feature = context.project.features.find(
    (candidate) => candidate.id === context.selection[0]?.id,
  );
  return feature?.type === 'component' && !feature.suppressed ? feature : undefined;
}

function instanceOf(project: Project, featureId: string): ComponentInstanceFeature | undefined {
  const feature = activeModel(project).features.find(
    (candidate): candidate is ComponentInstanceFeature =>
      candidate.id === featureId && candidate.type === 'component',
  );
  return feature;
}

/**
 * The grips of a component instance: the move gizmo and the rotation rings of a
 * transform operation, without the scale. An instance is placed, not resized —
 * its size follows the component — so the handles only say where it stands and
 * which way it faces. They sit on the instance's own origin, the point its
 * position fields measure, and they turn with it the way the operation's do.
 */
export function instanceHandles(context: OperationHandleContext): OperationHandle[] {
  const feature = selectedInstance(context);
  const resolved = feature ? resolvedFeature(feature) : undefined;
  if (!feature || !resolved) return [];
  const origin = resolved.transform.translation;
  const rotation = transformRotation(resolved.transform.rotation);
  const turned = (axis: Vec3) => rotatePoint(rotation, axis);
  const handles: OperationHandle[] = [];

  const axisLabels = [context.labels.moveX, context.labels.moveY, context.labels.moveZ] as const;
  (['x', 'y', 'z'] as const).forEach((axis, index) => {
    handles.push({
      id: `instance:${feature.id}:move:${axis}`,
      origin,
      direction: turned(AXES[axis]),
      value: 0,
      enabled: !isDriven(feature, `transform.translation.${index}`),
      thickness: 1,
      axis,
      fixedLengthPx: MOVE_ARROW_PX,
      tooltip: axisLabels[index]!,
      beginDrag: () =>
        new InstanceDrag(feature.id, {
          kind: 'position-axis',
          axis: index as 0 | 1 | 2,
          label: `${context.labels.moveLabel} ${axis.toUpperCase()}`,
        }).start(),
    });
  });

  handles.push({
    id: `instance:${feature.id}:move:plane`,
    origin,
    direction: turned(AXES.z),
    value: 0,
    kind: 'move',
    tooltip: context.labels.move,
    enabled: !(
      isDriven(feature, 'transform.translation.0') ||
      isDriven(feature, 'transform.translation.1') ||
      isDriven(feature, 'transform.translation.2')
    ),
    beginDrag: () =>
      new InstanceDrag(feature.id, {
        kind: 'position-plane',
        label: context.labels.moveLabel,
      }).start(),
  });

  const rotateLabels = [
    context.labels.transformRotateX,
    context.labels.transformRotateY,
    context.labels.transformRotateZ,
  ];
  (['x', 'y', 'z'] as const).forEach((axis, index) => {
    const direction = turned(AXES[axis]);
    const reference = turned(AXES[['y', 'z', 'x'][index] as 'x' | 'y' | 'z']);
    const label = rotateLabels[index]!;
    handles.push({
      id: `instance:${feature.id}:rotate:${index}`,
      origin,
      direction,
      value: 0,
      enabled: !isDriven(feature, `transform.rotation.${index}`),
      thickness: 1.2,
      axis,
      tooltip: label,
      // The stored turn is Euler, so the grip has no absolute angle to show and
      // the whole circle is grabbable.
      arc: {
        axis: direction,
        center: origin,
        reference,
        angle: 0,
        radius: 0,
        radiusPx: RING_RADIUS_PX,
        fullCircle: true,
      },
      beginDrag: () =>
        new InstanceDrag(feature.id, { kind: 'rotation', direction, label }).start(),
    });
  });

  return handles.filter((handle) => handle.enabled);
}

/**
 * One gesture over the placement of an instance. Every value is applied to the
 * placement the grab found, so a drag never accumulates rounding, and the meshes
 * the instance inserted follow the pointer without waiting for the rebuild.
 */
class InstanceDrag {
  private before: Project | null = null;
  private original: ComponentInstanceFeature | null = null;
  private resolved: Resolved<Transform> | null = null;
  private changed = false;
  private currentValue = 0;
  private startMeshes: Record<string, TessellationResult> = {};
  private startMatrix: Matrix3x4 | null = null;

  constructor(
    private readonly featureId: string,
    private readonly target: InstanceDragTarget,
  ) {}

  get op(): null {
    return null;
  }

  get kind(): null {
    return null;
  }

  get value(): number {
    return this.currentValue;
  }

  get label(): string {
    return this.target.label;
  }

  get unit(): 'length' | 'angle' {
    return this.target.kind === 'rotation' ? 'angle' : 'length';
  }

  start(): this {
    const state = useDocumentStore.getState();
    this.before = state.project;
    const feature = instanceOf(state.project, this.featureId);
    this.original = feature ?? null;
    this.resolved = feature ? (resolvedFeatureFor(feature)?.transform ?? null) : null;
    this.changed = false;
    this.currentValue = 0;
    this.capturePlacement(feature);
    useLiveEditStore.getState().begin('feature', this.featureId);
    return this;
  }

  /** The meshes the instance published, as the scene already draws them. */
  private capturePlacement(feature: ComponentInstanceFeature | undefined): void {
    this.startMeshes = {};
    this.startMatrix = null;
    if (!feature || !this.resolved) return;
    const kernel = useKernelStore.getState();
    for (const body of activeModel(useDocumentStore.getState().project).bodies) {
      if (!body.id.startsWith(`${feature.id}:part-`)) continue;
      const mesh = kernel.meshes[body.id];
      if (mesh) this.startMeshes[body.id] = mesh;
    }
    this.startMatrix = transformMatrix(this.resolved, [0, 0, 0]);
  }

  update(value: number, _shift?: boolean, move?: Vec3): void {
    if (!this.before || !this.original || !this.resolved) return;
    const feature = instanceOf(liveProject(), this.featureId);
    if (!feature) return;

    if (this.target.kind === 'position-axis') {
      const axis = this.target.axis;
      const translation: ParamVec3 = [0, 1, 2].map((index) =>
        index === axis
          ? snapLength(this.resolved!.translation[axis] + value)
          : feature.transform.translation[index]!,
      ) as ParamVec3;
      this.preview(feature, { ...feature.transform, translation });
      this.currentValue = snapLength(Math.abs(value));
      return;
    }
    if (this.target.kind === 'position-plane') {
      if (!move) return;
      // The pointer moves in the view; the position is measured in the frame the
      // instance is turned by, so the drag is read back through that turn.
      const local = unrotatePoint(transformRotation(this.resolved.rotation), move);
      const base = this.resolved.translation;
      const translation: ParamVec3 = [0, 1, 2].map((axis) =>
        snapLength(base[axis]! + local[axis]!),
      ) as ParamVec3;
      this.preview(feature, { ...feature.transform, translation });
      this.currentValue = snapLength(Math.hypot(move[0], move[1], move[2]));
      return;
    }
    // A ring reports the turn from the grab: the instance turns around the axis
    // the ring shows, on top of what it already was, and the result is written
    // back as the Euler angles the fields hold.
    const degrees = snapAngle(value);
    const turned =
      degrees === 0
        ? transformRotation(this.resolved.rotation)
        : multiplyRotation(
            axisRotation(this.target.direction, degrees),
            transformRotation(this.resolved.rotation),
          );
    const rotation = rotationAngles(turned);
    this.preview(feature, { ...feature.transform, rotation });
    this.currentValue = degrees;
  }

  end(): void {
    if (this.changed && this.before) useLiveEditStore.getState().finish(true);
    this.reset();
  }

  cancel(): void {
    useLiveEditStore.getState().finish(false);
    useKernelStore.getState().setPreviewPlacement(this.startMeshes, {});
    this.reset();
  }

  private preview(feature: ComponentInstanceFeature, authored: Transform): void {
    useLiveEditStore.getState().preview({
      type: 'feature/replace',
      feature: { ...feature, transform: authored },
    });
    this.placeFast();
    this.changed = true;
  }

  private placeFast(): void {
    if (!this.startMatrix) return;
    const project = liveProject();
    const feature = instanceOf(project, this.featureId);
    const resolved = feature ? resolvedFeatureFor(feature)?.transform : undefined;
    if (!resolved) return;
    const delta = placementDelta(transformMatrix(resolved, [0, 0, 0]), this.startMatrix);
    if (!delta) return;
    const meshes: Record<string, TessellationResult> = {};
    for (const [bodyId, mesh] of Object.entries(this.startMeshes)) {
      meshes[bodyId] = transformMesh(mesh, delta);
    }
    useKernelStore.getState().setPreviewPlacement(meshes, {});
  }

  private reset(): void {
    this.before = null;
    this.original = null;
    this.resolved = null;
    this.changed = false;
    this.currentValue = 0;
    this.startMeshes = {};
    this.startMatrix = null;
  }
}

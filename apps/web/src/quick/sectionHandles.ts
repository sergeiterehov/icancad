import { activeModel, type SectionPlane, type Vec3 } from '@icancad/model';
import type { TessellationResult } from '@icancad/kernel';
import {
  axisRotation,
  multiplyRotation,
  rotationAngles,
  transformRotation,
} from '../kernel/transformPlacement';
import { resolveSectionPlane } from '../sketch/sectionPlane';
import { useDocumentStore } from '../stores/documentStore';
import { snapAngle, snapLength } from './handleDrag';
import type { OperationHandle, OperationHandleDrag } from './operationHandles';

/**
 * The rings ride outside the offset arrow, so the two never fight for the
 * pointer; the square of the resting grip frames them both.
 */
const RING_RADIUS_PX = 76;
const OFFSET_ARROW_PX = 36;
/** Reach of the dot in the middle of the square that frames a section's grips. */
const HUB_HIT_PX = 10;

type SectionDragTarget = { kind: 'offset'; inverted: boolean } | { kind: 'rotation'; axis: Vec3 };

function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * The two in-plane directions a section is turned around. The plane is infinite,
 * so turning it about its own normal changes nothing visible: the rings tilt it.
 */
function planeTangents(normal: Vec3): [Vec3, Vec3] {
  // A helper as far from the normal as possible keeps both tangents well defined.
  const helper: Vec3 = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const first = normalize(cross(normal, helper));
  return [first, normalize(cross(normal, first))];
}

function planesNow(): SectionPlane[] {
  return activeModel(useDocumentStore.getState().project).view.sectionPlanes;
}

/**
 * A drag of one section plane. The planes are view state, not operations, so a
 * drag writes them directly: the section is redrawn from the clip planes without
 * asking the kernel for a rebuild. Escape puts back the planes the grab found.
 */
function beginSectionDrag(
  planeId: string,
  target: SectionDragTarget,
  label: string,
): OperationHandleDrag {
  const before = planesNow();
  const plane = before.find((candidate) => candidate.id === planeId);
  const start = transformRotation(plane?.rotation ?? [0, 0, 0]);
  let current = 0;

  const write = (patch: Partial<SectionPlane>) => {
    useDocumentStore.getState().setSectionPlanes(
      planesNow().map((candidate) => {
        if (candidate.id !== planeId) return candidate;
        const next = { ...candidate, ...patch };
        if (!next.rotation?.some((angle) => angle !== 0)) delete next.rotation;
        return next;
      }),
    );
  };

  return {
    op: null,
    kind: null,
    get value(): number {
      return current;
    },
    unit: target.kind === 'rotation' ? 'angle' : 'length',
    label,
    update(value: number): void {
      if (target.kind === 'offset') {
        const distance = snapLength(value);
        current = distance;
        // The handle points the way the cut runs, so an inverted plane stores
        // the distance with the other sign and keeps its place.
        write({ offset: target.inverted ? -distance : distance });
        return;
      }
      const degrees = snapAngle(value);
      current = degrees;
      const turned =
        degrees === 0 ? start : multiplyRotation(axisRotation(target.axis, degrees), start);
      write({ rotation: rotationAngles(turned) });
    },
    end(): void {},
    cancel(): void {
      useDocumentStore.getState().setSectionPlanes(before);
    },
  };
}

/**
 * Handles of the section planes. Each plane keeps a resting grip — a dashed
 * square with a dot in the middle — and the grips themselves, one arrow along
 * the normal that slides the cut and two rings that tilt the plane, appear only
 * while the pointer is at that plane. A hidden plane cuts nothing and carries
 * nothing.
 */
export function sectionHandles(input: {
  planes: readonly SectionPlane[];
  meshes: Record<string, TessellationResult>;
  offsetLabel: string;
  rotateLabel: string;
  /** The plane whose grips are out, if any. */
  expanded: string | null;
}): OperationHandle[] {
  const handles: OperationHandle[] = [];
  for (const plane of input.planes) {
    // A plane still waiting for its face has no pose of its own to grip.
    if (!plane.visible || plane.face === null) continue;
    const resolved = resolveSectionPlane(plane, input.meshes);
    const origin: Vec3 = [
      resolved.origin[0] + resolved.normal[0] * resolved.offset,
      resolved.origin[1] + resolved.normal[1] * resolved.offset,
      resolved.origin[2] + resolved.normal[2] * resolved.offset,
    ];
    handles.push({
      id: `section:${plane.id}:hub`,
      origin,
      direction: resolved.normal,
      value: 0,
      enabled: true,
      kind: 'hub',
      tone: 'muted',
      tooltip: '',
      hitPx: HUB_HIT_PX,
      keepOpenPx: RING_RADIUS_PX,
      // The dot itself opens the grips; dragging them is the arrow's business.
      beginDrag: () => ({ op: null, kind: null, value: 0, update() {}, end() {}, cancel() {} }),
    });
    if (input.expanded !== plane.id) continue;
    handles.push({
      id: `section:${plane.id}:offset`,
      origin,
      direction: resolved.normal,
      value: resolved.offset,
      enabled: true,
      thickness: 1,
      tone: 'muted',
      fixedLengthPx: OFFSET_ARROW_PX,
      // The cut runs along the normal either way, so the arrow does not turn
      // around when the offset goes negative.
      keepDirection: true,
      tooltip: input.offsetLabel,
      beginDrag: () =>
        beginSectionDrag(
          plane.id,
          { kind: 'offset', inverted: Boolean(plane.inverted) },
          input.offsetLabel,
        ),
    });
    const [first, second] = planeTangents(resolved.normal);
    const rings: Array<{ axis: Vec3; reference: Vec3 }> = [
      { axis: first, reference: second },
      { axis: second, reference: first },
    ];
    rings.forEach((ring, index) => {
      handles.push({
        id: `section:${plane.id}:rotate:${index}`,
        origin,
        direction: ring.axis,
        value: 0,
        enabled: true,
        thickness: 1.2,
        tone: 'muted',
        tooltip: input.rotateLabel,
        arc: {
          axis: ring.axis,
          center: origin,
          reference: ring.reference,
          angle: 0,
          radius: 0,
          radiusPx: RING_RADIUS_PX,
          fullCircle: true,
        },
        beginDrag: () =>
          beginSectionDrag(plane.id, { kind: 'rotation', axis: ring.axis }, input.rotateLabel),
      });
    });
  }
  return handles;
}

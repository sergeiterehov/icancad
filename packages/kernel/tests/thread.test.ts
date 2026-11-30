import { beforeAll, describe, expect, it } from 'vitest';
import { KernelEngine } from '../src/engine';
import { loadOcctNode } from '../src/occt-node';
import type { FaceCylinder, MakeThreadParams, TessellationResult } from '../src/protocol';

function cylinderFace(mesh: TessellationResult): { faceId: number; cylinder: FaceCylinder } {
  for (let faceId = 0; faceId < (mesh.faceCylinders?.length ?? 0); faceId += 1) {
    const cylinder = mesh.faceCylinders?.[faceId];
    if (cylinder?.full && cylinder.external) return { faceId, cylinder };
  }
  throw new Error('no external cylindrical face');
}

function radialRange(mesh: TessellationResult): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let index = 0; index < mesh.positions.length; index += 3) {
    const radius = Math.hypot(mesh.positions[index]!, mesh.positions[index + 1]!);
    if (radius < min) min = radius;
    if (radius > max) max = radius;
  }
  return { min, max };
}


/** Radial span of the mesh vertices inside one axial band. */
function bandRadii(
  mesh: TessellationResult,
  zLow: number,
  zHigh: number,
): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let index = 0; index < mesh.positions.length; index += 3) {
    const z = mesh.positions[index + 2]!;
    if (z < zLow || z > zHigh) continue;
    const radius = Math.hypot(mesh.positions[index]!, mesh.positions[index + 1]!);
    if (radius < min) min = radius;
    if (radius > max) max = radius;
  }
  return { min, max };
}

describe('thread operation', () => {
  const engine = new KernelEngine(() => loadOcctNode());

  beforeAll(async () => {
    await engine.init();
  });

  it('reports the exact cylinder of a cylindrical face', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'thread-cyl-info', radius: 5, height: 20 });
    const mesh = engine.tessellate('thread-cyl-info');
    const { cylinder } = cylinderFace(mesh);
    expect(cylinder.radius).toBeCloseTo(5, 6);
    expect(cylinder.full).toBe(true);
    expect(cylinder.external).toBe(true);
    expect(Math.abs(cylinder.end - cylinder.start)).toBeCloseTo(20, 5);
  });

  it('keeps a boolean hole cylindrical', () => {
    engine.makeBox({ shapeId: 'debug-box', dx: 20, dy: 20, dz: 10, at: [-10, -10, 0] });
    engine.makePrimitive({
      kind: 'cylinder',
      shapeId: 'debug-hole',
      radius: 4.25,
      height: 10,
      at: [0, 0, 0],
      name: 'feat_nut_hole',
    });
    engine.booleanAll({
      shapeId: 'debug-nut',
      name: 'feat_nut_bool',
      baseShapeId: 'debug-box',
      tools: [{ sourceShapeId: 'debug-hole', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] }],
      op: 'cut',
      reown: true,
    });
    const mesh = engine.tessellate('debug-nut');
    expect(mesh.faceCylinders?.some((cylinder) => cylinder?.full)).toBe(true);
  });

  it('cuts a helical groove into a plain cylinder', () => {
    const started = performance.now();
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'thread-cyl', radius: 5, height: 20 });
    const before = engine.tessellate('thread-cyl');
    const { faceId, cylinder } = cylinderFace(before);
    const params: MakeThreadParams = {
      shapeId: 'thread-cut',
      sourceShapeId: 'thread-cyl',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 7.5,
      offset: 0,
      inverted: false,
      through: false,
      overrun: 0.75,
      overlap: 0.1,
      ghost: false,
    };
    const result = engine.makeThread(params);
    expect(result.stats.solids).toBe(1);
    expect(result.appliedLength).toBeCloseTo(7.5, 5);
    expect(result.turns).toBeCloseTo(5, 5);
    const mesh = engine.tessellate('thread-cut');
    const { min, max } = radialRange(mesh);
    expect(max).toBeCloseTo(5, 1);
    expect(min).toBeLessThan(4.3);
    // A generous ceiling: the exact OCCT boolean is the slow part and the
    // measured five-turn cut is around four seconds on this machine.
    expect(performance.now() - started).toBeLessThan(20_000);
  }, 120_000);

  it('builds a full-length thread from its own surface', () => {
    const started = performance.now();
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'surgery-base', radius: 5, height: 20 });
    const before = engine.tessellate('surgery-base');
    const { faceId, cylinder } = cylinderFace(before);
    const result = engine.makeThread({
      shapeId: 'surgery',
      sourceShapeId: 'surgery-base',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 0,
      offset: 0,
      inverted: false,
      through: true,
      overrun: 0.75,
      overlap: 0.3,
      ghost: false,
    });
    // Four strips per turn plus the two trimmed caps: built, not cut, so the
    // body costs a fraction of the boolean and meshes in a fraction of it too.
    expect(result.stats.faces).toBeGreaterThan(6);
    expect(result.stats.faces).toBeLessThan(200);
    expect(result.stats.solids).toBe(1);
    expect(result.turns).toBeCloseTo(20 / 1.5, 4);
    const mesh = engine.tessellate('surgery');
    const { min, max } = radialRange(mesh);
    expect(max).toBeCloseTo(5, 2);
    expect(min).toBeLessThan(4.2);
    // The whole point of the surface build: a full-length thread in about a
    // second, where the boolean needs several.
    expect(performance.now() - started).toBeLessThan(6_000);
    const meshed = performance.now();
    engine.tessellate('surgery');
    // A turn-sized face keeps the mesh cheap; one 24-turn face used to take
    // three times as long for the same density.
    expect(performance.now() - meshed).toBeLessThan(3_000);
  }, 120_000);

  it('returns the tool next to the body for the delta preview', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'thread-ghost', radius: 5, height: 20 });
    const before = engine.tessellate('thread-ghost');
    const { faceId, cylinder } = cylinderFace(before);
    const started = performance.now();
    const result = engine.makeThread({
      shapeId: 'thread-ghost-preview',
      sourceShapeId: 'thread-ghost',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 7.5,
      offset: 0,
      inverted: false,
      through: false,
      overrun: 0.75,
      overlap: 0.1,
      ghost: true,
    });
    expect(result.toolShapeId).toBeTruthy();
    const body = engine.tessellate('thread-ghost-preview');
    expect(radialRange(body).min).toBeLessThan(4.3);
    // The tool is the volume the cut takes away, so it reaches the same root.
    const tool = engine.tessellate(result.toolShapeId!);
    expect(radialRange(tool).min).toBeLessThan(4.3);
    expect(radialRange(tool).max).toBeGreaterThan(5);
    expect(performance.now() - started).toBeLessThan(20_000);
  }, 120_000);

  it('adds a thread to a root-diameter cylinder', () => {
    engine.makePrimitive({
      kind: 'cylinder',
      shapeId: 'thread-add-base',
      radius: 4.08,
      height: 20,
    });
    const before = engine.tessellate('thread-add-base');
    const { faceId, cylinder } = cylinderFace(before);
    const result = engine.makeThread({
      shapeId: 'thread-add',
      sourceShapeId: 'thread-add-base',
      name: 'thread',
      mode: 'add',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 7.5,
      offset: 0,
      inverted: false,
      through: false,
      overrun: 0,
      overlap: 0.1,
      ghost: false,
    });
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('thread-add');
    const { max } = radialRange(mesh);
    expect(max).toBeGreaterThan(4.9);
    expect(max).toBeLessThan(5.1);
  }, 120_000);

  it('cuts an internal thread into a hole', () => {
    engine.makeBox({ shapeId: 'nut-base', dx: 20, dy: 20, dz: 10, at: [-10, -10, 0] });
    engine.makePrimitive({
      kind: 'cylinder',
      shapeId: 'nut-hole',
      radius: 4.25,
      height: 10,
      at: [0, 0, 0],
    });
    engine.booleanShape({
      shapeId: 'nut',
      baseShapeId: 'nut-base',
      toolShapeId: 'nut-hole',
      op: 'cut',
    });
    const before = engine.tessellate('nut');
    const faceId = before.faceCylinders?.findIndex(
      (cylinder) => cylinder?.full && !cylinder.external,
    );
    expect(faceId).toBeGreaterThanOrEqual(0);
    const cylinder = before.faceCylinders![faceId!]!;
    const result = engine.makeThread({
      shapeId: 'nut-thread',
      sourceShapeId: 'nut',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId: faceId!,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 7.5,
      offset: 0,
      inverted: false,
      through: false,
      overrun: 0.75,
      overlap: 0.1,
      ghost: false,
    });
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('nut-thread');
    let maxInside = 0;
    for (let index = 0; index < mesh.positions.length; index += 3) {
      const x = mesh.positions[index]!;
      const y = mesh.positions[index + 1]!;
      if (Math.hypot(x, y) < 6) maxInside = Math.max(maxInside, Math.hypot(x, y));
    }
    expect(maxInside).toBeGreaterThan(5.0);
    expect(maxInside).toBeLessThan(5.2);
  }, 120_000);
  it('adds an internal thread to a major-diameter hole', () => {
    engine.makeBox({ shapeId: 'nut-add-base', dx: 20, dy: 20, dz: 10, at: [-10, -10, 0] });
    engine.makePrimitive({
      kind: 'cylinder',
      shapeId: 'nut-add-hole',
      radius: 5,
      height: 10,
      at: [0, 0, 0],
    });
    engine.booleanShape({
      shapeId: 'nut-add',
      baseShapeId: 'nut-add-base',
      toolShapeId: 'nut-add-hole',
      op: 'cut',
    });
    const before = engine.tessellate('nut-add');
    const faceId = before.faceCylinders?.findIndex(
      (cylinder) => cylinder?.full && !cylinder.external,
    );
    expect(faceId).toBeGreaterThanOrEqual(0);
    const cylinder = before.faceCylinders![faceId!]!;
    const result = engine.makeThread({
      shapeId: 'nut-add-thread',
      sourceShapeId: 'nut-add',
      name: 'thread',
      mode: 'add',
      faces: [
        {
          faceId: faceId!,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 7.5,
      offset: 0,
      inverted: false,
      through: false,
      overrun: 0,
      overlap: 0.1,
      ghost: false,
    });
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('nut-add-thread');
    let minInside = Infinity;
    for (let index = 0; index < mesh.positions.length; index += 3) {
      const x = mesh.positions[index]!;
      const y = mesh.positions[index + 1]!;
      const radius = Math.hypot(x, y);
      if (radius < 6) minInside = Math.min(minInside, radius);
    }
    expect(minInside).toBeLessThan(4.3);
    expect(minInside).toBeGreaterThan(3.9);
  }, 120_000);

  it('starts a thread before the face with a negative offset', () => {
    engine.makePrimitive({
      kind: 'cylinder',
      shapeId: 'thread-offset-base',
      radius: 5,
      height: 20,
    });
    const before = engine.tessellate('thread-offset-base');
    const { faceId, cylinder } = cylinderFace(before);
    const result = engine.makeThread({
      shapeId: 'thread-offset',
      sourceShapeId: 'thread-offset-base',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 4.5,
      offset: -1.5,
      inverted: false,
      through: false,
      overrun: 0.75,
      overlap: 0.1,
      ghost: false,
    });
    expect(result.appliedLength).toBeCloseTo(4.5, 5);
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('thread-offset');
    expect(radialRange(mesh).min).toBeLessThan(4.3);
  }, 120_000);

  it('inverts the thread to the other end and keeps the hand', () => {
    engine.makePrimitive({
      kind: 'cylinder',
      shapeId: 'thread-invert-base',
      radius: 5,
      height: 20,
    });
    const before = engine.tessellate('thread-invert-base');
    const { faceId, cylinder } = cylinderFace(before);
    const result = engine.makeThread({
      shapeId: 'thread-invert',
      sourceShapeId: 'thread-invert-base',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 4.5,
      offset: 0,
      inverted: true,
      through: false,
      overrun: 0.75,
      overlap: 0.1,
      ghost: false,
    });
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('thread-invert');
    expect(radialRange(mesh).min).toBeLessThan(4.3);
  }, 120_000);

  it('threads two cylindrical faces of one body', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'step-lower', radius: 5, height: 10 });
    engine.makePrimitive({
      kind: 'cylinder',
      shapeId: 'step-upper',
      radius: 4,
      height: 10,
      at: [0, 0, 10],
    });
    engine.booleanShape({
      shapeId: 'step',
      baseShapeId: 'step-lower',
      toolShapeId: 'step-upper',
      op: 'fuse',
    });
    const mesh = engine.tessellate('step');
    const faces = (mesh.faceCylinders ?? [])
      .map((cylinder, faceId) => ({ cylinder, faceId }))
      .filter((entry): entry is { cylinder: NonNullable<typeof entry.cylinder>; faceId: number } =>
        Boolean(entry.cylinder?.full && entry.cylinder.external),
      );
    expect(faces.length).toBeGreaterThanOrEqual(2);
    const result = engine.makeThread({
      shapeId: 'step-thread',
      sourceShapeId: 'step',
      name: 'thread',
      mode: 'cut',
      faces: faces.slice(0, 2).map(({ cylinder, faceId }) => ({
        faceId,
        radius: cylinder.radius,
        axisOrigin: cylinder.origin,
        axis: cylinder.axis,
        start: cylinder.start,
        end: cylinder.end,
        external: cylinder.external,
      })),
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 6,
      offset: 0,
      inverted: false,
      through: false,
      overrun: 0.75,
      overlap: 0.1,
      ghost: false,
    });
    expect(result.stats.solids).toBe(1);
    expect(engine.tessellate('step-thread').positions.length).toBeGreaterThan(0);
  }, 180_000);

  it('cuts the groove through a chamfer the face starts on', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'root-chamfer', radius: 4, height: 20 });
    const before = engine.tessellate('root-chamfer');
    const rim = before.edges?.find((edge) => {
      let min = Infinity;
      let max = -Infinity;
      for (let index = 2; index < edge.points.length; index += 3) {
        const z = edge.points[index]!;
        if (z < min) min = z;
        if (z > max) max = z;
      }
      return Math.abs(min) < 1e-3 && Math.abs(max) < 1e-3;
    });
    expect(rim).toBeTruthy();
    engine.treatEdges({
      shapeId: 'root-chamfered',
      sourceShapeId: 'root-chamfer',
      kind: 'chamfer',
      faceIds: rim!.faceIds,
      edgeIds: [rim!.id],
      size: 1,
    });
    // The chamfer takes the bottom millimetre, so the cylinder face starts at
    // z=1 and the run-off past it is the only thing that reaches the cone.
    const { faceId, cylinder } = cylinderFace(engine.tessellate('root-chamfered'));
    expect(cylinder.start).toBeCloseTo(1, 3);
    const result = engine.makeThread({
      shapeId: 'root-chamfer-thread',
      sourceShapeId: 'root-chamfered',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.920145,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 5.1,
      offset: 0,
      inverted: false,
      through: false,
      overrun: 1.84,
      overlap: 0.138,
      ghost: false,
    });
    expect(result.stats.solids).toBe(1);
    // The cone sits at r = 3 + z there, so a floor at 3.08 can only be a groove
    // cut into it: the chamfer is threaded, not skimmed.
    expect(bandRadii(engine.tessellate('root-chamfer-thread'), 0.5, 1).min).toBeLessThan(3.2);
  }, 180_000);

  it('threads a chamfered rim without a skin at the edge', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'chamfer-base', radius: 5, height: 20 });
    const mesh = engine.tessellate('chamfer-base');
    const rim = mesh.edges?.find((edge) => {
      let min = Infinity;
      let max = -Infinity;
      for (let index = 2; index < edge.points.length; index += 3) {
        const z = edge.points[index]!;
        if (z < min) min = z;
        if (z > max) max = z;
      }
      return Math.abs(min - 20) < 1e-3 && Math.abs(max - 20) < 1e-3;
    });
    expect(rim).toBeTruthy();
    const bevel = engine.treatEdges({
      shapeId: 'chamfered',
      sourceShapeId: 'chamfer-base',
      kind: 'chamfer',
      faceIds: rim!.faceIds,
      edgeIds: [rim!.id],
      size: 1,
    });
    expect(bevel.stats.solids).toBe(1);
    const after = engine.tessellate('chamfered');
    const { faceId, cylinder } = cylinderFace(after);
    const result = engine.makeThread({
      shapeId: 'chamfer-thread',
      sourceShapeId: 'chamfered',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 12,
      offset: -1.5,
      inverted: false,
      through: false,
      overrun: 0.75,
      overlap: 0.1,
      ghost: false,
    });
    expect(result.stats.solids).toBe(1);
    expect(radialRange(engine.tessellate('chamfer-thread')).min).toBeLessThan(4.3);
  }, 180_000);

  it('keeps a second direction that runs past the end of the body', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'overrun-base', radius: 5, height: 20 });
    const { faceId, cylinder } = cylinderFace(engine.tessellate('overrun-base'));
    // The groove starts at the bottom face and the second direction walks eight
    // millimetres below it, where there is no material at all: the tool is cut
    // back to the part instead of handing the boolean a volume it refuses.
    const result = engine.makeThread({
      shapeId: 'overrun-thread',
      sourceShapeId: 'overrun-base',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.920145,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 8,
      second: 8,
      offset: 0,
      inverted: false,
      through: false,
      overrun: 1.84,
      overlap: 0.138,
      ghost: false,
    });
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('overrun-thread');
    // The groove is there, a thread height deep, and the body is still the part
    // it was: nothing grows below the bottom face and nothing past the radius.
    expect(bandRadii(mesh, 1, 7).min).toBeLessThan(4.2);
    expect(radialRange(mesh).max).toBeLessThan(5.01);
    let low = Infinity;
    let high = -Infinity;
    for (let index = 2; index < mesh.positions.length; index += 3) {
      const z = mesh.positions[index]!;
      if (z < low) low = z;
      if (z > high) high = z;
    }
    expect(low).toBeGreaterThan(-1e-6);
    expect(high).toBeCloseTo(20, 3);
  }, 180_000);

  it('cuts a standard size down to its own diameter before threading', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'nominal-base', radius: 6, height: 20 });
    const before = engine.tessellate('nominal-base');
    const { faceId, cylinder } = cylinderFace(before);
    const started = performance.now();
    const result = engine.makeThread({
      shapeId: 'nominal-thread',
      sourceShapeId: 'nominal-base',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.25,
      angle: 60,
      height: 0.61343 * 1.25,
      crestFlat: 1.25 / 8,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 8,
      offset: 2,
      inverted: false,
      through: false,
      overrun: 0.625,
      overlap: 0.1,
      ghost: false,
      diameter: 8,
    });
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('nominal-thread');
    // Above the thread the shaft is still Ø12; over the thread it is turned
    // down to the M8 crest and grooved to its root.
    expect(radialRange(mesh).max).toBeCloseTo(6, 1);
    const threaded = bandRadii(mesh, 3, 9);
    expect(threaded.max).toBeCloseTo(4, 1);
    expect(threaded.min).toBeLessThan(3.4);
    expect(threaded.min).toBeGreaterThan(3.1);
    // A turned shoulder cannot cost the boolean much: it is a plain cylinder.
    expect(performance.now() - started).toBeLessThan(20_000);
  }, 180_000);

  it('builds a standard size up before threading it', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'raise-base', radius: 3.4, height: 20 });
    const before = engine.tessellate('raise-base');
    const { faceId, cylinder } = cylinderFace(before);
    const result = engine.makeThread({
      shapeId: 'raise-thread',
      sourceShapeId: 'raise-base',
      name: 'thread',
      mode: 'add',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.25,
      angle: 60,
      height: 0.61343 * 1.25,
      crestFlat: 1.25 / 8,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 8,
      offset: 2,
      inverted: false,
      through: false,
      overrun: 0,
      overlap: 0.1,
      ghost: false,
      diameter: 8,
    });
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('raise-thread');
    // The rib reaches the M8 crest, and the body underneath it was built up to
    // the M8 root instead of leaving a floating thread.
    const threaded = bandRadii(mesh, 4, 9);
    expect(threaded.max).toBeCloseTo(4, 1);
    expect(threaded.min).toBeGreaterThan(3.1);
  }, 180_000);

  it('walks the second direction past the start', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'walk-base', radius: 4, height: 20 });
    const before = engine.tessellate('walk-base');
    const { faceId, cylinder } = cylinderFace(before);
    const result = engine.makeThread({
      shapeId: 'walk-thread',
      sourceShapeId: 'walk-base',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.5,
      angle: 60,
      height: 0.92,
      crestFlat: 0.1875,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 6,
      offset: 8,
      // The first section sits at z=8; the second direction carries the groove
      // two millimetres the other way, so it runs from z=6.
      second: 2,
      inverted: false,
      through: false,
      overrun: 0.75,
      overlap: 0.1,
      ghost: false,
    });
    expect(result.stats.solids).toBe(1);
    expect(result.appliedLength).toBeCloseTo(6, 5);
    const mesh = engine.tessellate('walk-thread');
    // A groove vertex exists in front of the start and the plain shaft is left
    // alone behind the second direction.
    expect(bandRadii(mesh, 6.2, 7.4).min).toBeLessThan(3.4);
    expect(bandRadii(mesh, 2, 5.4).min).toBeCloseTo(4, 1);
  }, 180_000);

  it('cuts a standard size down to its own diameter before threading', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'nominal-base', radius: 6, height: 20 });
    const before = engine.tessellate('nominal-base');
    const { faceId, cylinder } = cylinderFace(before);
    const started = performance.now();
    const result = engine.makeThread({
      shapeId: 'nominal-thread',
      sourceShapeId: 'nominal-base',
      name: 'thread',
      mode: 'cut',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.25,
      angle: 60,
      height: 0.61343 * 1.25,
      crestFlat: 1.25 / 8,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 8,
      offset: 2,
      inverted: false,
      through: false,
      overrun: 0.625,
      overlap: 0.1,
      ghost: false,
      diameter: 8,
    });
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('nominal-thread');
    // Above the thread the shaft is still Ø12; over the thread it is turned
    // down to the M8 crest and grooved to its root.
    expect(radialRange(mesh).max).toBeCloseTo(6, 1);
    const threaded = bandRadii(mesh, 3, 9);
    expect(threaded.max).toBeCloseTo(4, 1);
    expect(threaded.min).toBeLessThan(3.4);
    expect(threaded.min).toBeGreaterThan(3.1);
    // A turned shoulder cannot cost the boolean much: it is a plain cylinder.
    expect(performance.now() - started).toBeLessThan(20_000);
  }, 180_000);

  it('builds a standard size up before threading it', () => {
    engine.makePrimitive({ kind: 'cylinder', shapeId: 'raise-base', radius: 3.4, height: 20 });
    const before = engine.tessellate('raise-base');
    const { faceId, cylinder } = cylinderFace(before);
    const result = engine.makeThread({
      shapeId: 'raise-thread',
      sourceShapeId: 'raise-base',
      name: 'thread',
      mode: 'add',
      faces: [
        {
          faceId,
          radius: cylinder.radius,
          axisOrigin: cylinder.origin,
          axis: cylinder.axis,
          start: cylinder.start,
          end: cylinder.end,
          external: cylinder.external,
        },
      ],
      pitch: 1.25,
      angle: 60,
      height: 0.61343 * 1.25,
      crestFlat: 1.25 / 8,
      rootRadius: 0,
      allowance: 0,
      hand: 'right',
      length: 8,
      offset: 2,
      inverted: false,
      through: false,
      overrun: 0,
      overlap: 0.1,
      ghost: false,
      diameter: 8,
    });
    expect(result.stats.solids).toBe(1);
    const mesh = engine.tessellate('raise-thread');
    // The rib reaches the M8 crest, and the body underneath it was built up to
    // the M8 root instead of leaving a floating thread.
    const threaded = bandRadii(mesh, 4, 9);
    expect(threaded.max).toBeCloseTo(4, 1);
    expect(threaded.min).toBeGreaterThan(3.1);
  }, 180_000);

});

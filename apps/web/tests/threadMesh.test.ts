import { describe, expect, it } from 'vitest';
import {
  axialExtent,
  axisFrame,
  clipMeshToSlab,
  mergeThreadMeshes,
  threadToolMesh,
} from '../src/kernel/threadMesh';

const base = {
  axisOrigin: [0, 0, 0] as [number, number, number],
  axis: [0, 0, 1] as [number, number, number],
  radius: 5,
  zFrom: 0,
  length: 6,
  overhang: 0,
  pitch: 1.5,
  height: 0.92,
  crestFlat: 0.1875,
  rootFlat: 0.25,
  angularSign: 1,
  axialSign: 1,
  overlap: 0.1,
};

function radii(mesh: NonNullable<ReturnType<typeof threadToolMesh>>): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let index = 0; index < mesh.positions.length; index += 3) {
    const radius = Math.hypot(mesh.positions[index]!, mesh.positions[index + 1]!);
    if (radius < min) min = radius;
    if (radius > max) max = radius;
  }
  return { min, max };
}

describe('thread preview mesh', () => {
  it('sweeps the groove of an external cut', () => {
    const mesh = threadToolMesh({ ...base, direction: -1 });
    expect(mesh).not.toBeNull();
    const { min, max } = radii(mesh!);
    // The preview is the threaded surface: the crest stays on the cylinder and
    // the groove reaches one height into it.
    expect(max).toBeCloseTo(5, 2);
    expect(min).toBeCloseTo(4.08, 2);
    expect(mesh!.bbox.max[2]).toBeGreaterThan(5.9);
    expect(mesh!.bbox.min[2]).toBeLessThan(0.1);
    expect(mesh!.triangleCount).toBeGreaterThan(100);
  });

  it('grows the rib of an add outward', () => {
    const mesh = threadToolMesh({ ...base, direction: 1 });
    const { min, max } = radii(mesh!);
    expect(max).toBeCloseTo(5.92, 2);
    expect(min).toBeCloseTo(5, 2);
  });

  it('builds nothing for a thread with no length', () => {
    expect(threadToolMesh({ ...base, length: 0, direction: -1 })).toBeNull();
  });

  it('starts the sweep where the kernel starts the helix', () => {
    // The kernel takes its reference from the least-aligned world axis, so a Z
    // axis starts at -Y; a fixed reference here drew the preview a quarter turn
    // off the groove it was previewing.
    const [e1, e2] = axisFrame([0, 0, 1]);
    expect(e1[0]).toBeCloseTo(0, 9);
    expect(e1[1]).toBeCloseTo(-1, 9);
    expect(e1[2]).toBeCloseTo(0, 9);
    expect(e2[0]).toBeCloseTo(1, 9);
    expect(e2[1]).toBeCloseTo(0, 9);
    expect(e2[2]).toBeCloseTo(0, 9);
  });

  it('samples the second direction, so a long lead stays a coil', () => {
    const ring = 5;
    const plain = threadToolMesh({ ...base, direction: -1 })!;
    const lead = threadToolMesh({ ...base, direction: -1, length: 1.5, overhang: 4.5 })!;
    const stations = (mesh: { vertexCount: number }) => Math.round(mesh.vertexCount / ring);
    // 1.5 mm of thread and 4.5 mm of lead each side is a 10.5 mm sweep, and it
    // has to be sampled as one: counted on the bare length the 7 turns came out
    // of 25 stations and the coil fell apart into chords.
    expect(stations(plain)).toBe(97);
    expect(stations(lead)).toBeCloseTo(Math.ceil((10.5 / base.pitch) * 24) + 1, -1);
    expect(lead.bbox.min[2]).toBeLessThan(base.zFrom - 4);
  });

  it('stops the ghost where the material stops', () => {
    // The tool runs past the ends of the face so the boolean opens the groove
    // out of the part; nothing is removed there, so the ghost must not hang in
    // the air past the end of the body.
    const mesh = threadToolMesh({ ...base, direction: -1, overhang: 1.5 })!;
    expect(mesh.bbox.min[2]).toBeLessThan(0);
    expect(mesh.bbox.max[2]).toBeGreaterThan(6);
    const clipped = clipMeshToSlab(mesh, [0, 0, 0], [0, 0, 1], 0, 6);
    expect(clipped.bbox.min[2]).toBeCloseTo(0, 6);
    expect(clipped.bbox.max[2]).toBeCloseTo(6, 6);
    expect(clipped.triangleCount).toBeLessThan(mesh.triangleCount);
    expect(clipped.triangleCount).toBeGreaterThan(mesh.triangleCount / 2);
  });

  it('reads the extent of a body along the axis', () => {
    const mesh = threadToolMesh({ ...base, direction: -1 })!;
    const extent = axialExtent(mesh, [0, 0, 0], [0, 0, 1]);
    expect(extent.low).toBeCloseTo(mesh.bbox.min[2], 6);
    expect(extent.high).toBeCloseTo(mesh.bbox.max[2], 6);
    // The same mesh measured along its own axis, from a point on it.
    const shifted = axialExtent(mesh, [0, 0, 2], [0, 0, -1]);
    expect(shifted.low).toBeCloseTo(-mesh.bbox.max[2] + 2, 6);
    expect(shifted.high).toBeCloseTo(-mesh.bbox.min[2] + 2, 6);
  });

  it('merges several faces into one preview buffer', () => {
    const first = threadToolMesh({ ...base, direction: -1 })!;
    const second = threadToolMesh({ ...base, zFrom: 10, direction: -1 })!;
    const merged = mergeThreadMeshes([first, second])!;
    expect(merged.vertexCount).toBe(first.vertexCount + second.vertexCount);
    expect(merged.triangleCount).toBe(first.triangleCount + second.triangleCount);
    expect(merged.indices[merged.indices.length - 1]).toBeLessThan(merged.vertexCount);
  });
});

import type { Vec3 } from '@icancad/model';
import type { TessellationResult } from '@icancad/kernel';

/**
 * The volume a thread removes (a cut) or adds (a rib), as a plain mesh.
 *
 * The preview must not wait for the kernel: while a thread is being edited the
 * body stays as it is and this swept ribbon is drawn over it as the delta. The
 * exact body is built only when the operation is committed, so a drag costs a
 * few thousand triangles instead of a boolean.
 */
export interface ThreadToolMeshParams {
  axisOrigin: Vec3;
  axis: Vec3;
  radius: number;
  /** Thread start and end along the axis, measured from `axisOrigin`. */
  zFrom: number;
  length: number;
  overhang: number;
  pitch: number;
  height: number;
  crestFlat: number;
  rootFlat: number;
  /** Radial sense: -1 cuts into the cylinder, +1 grows out of it. */
  direction: number;
  angularSign: number;
  axialSign: number;
  /** How far the tool reaches into the material to avoid coincident faces. */
  overlap: number;
  stationsPerTurn?: number;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(value: Vec3): Vec3 {
  const length = Math.hypot(value[0], value[1], value[2]) || 1;
  return [value[0] / length, value[1] / length, value[2] / length];
}

/**
 * A unit vector along `axis` plus two perpendicular ones. The basis has to be
 * the one the kernel builds, or the preview draws the helix a quarter turn away
 * from the groove the boolean cuts: it takes the world axis the direction is
 * least aligned with and crosses it.
 */
export function axisFrame(axis: Vec3): [Vec3, Vec3] {
  const normalized = normalize(axis);
  const axes: Vec3[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const aligned = (candidate: Vec3) =>
    Math.abs(candidate[0] * normalized[0] + candidate[1] * normalized[1] + candidate[2] * normalized[2]);
  let base = axes[0]!;
  for (const candidate of axes) if (aligned(candidate) < aligned(base)) base = candidate;
  const e1 = normalize(cross(base, normalized));
  return [e1, normalize(cross(normalized, e1))];
}

/**
 * The section of the threaded surface itself: the crest land, the two flanks and
 * the root. The preview draws this surface, so what the eye sees is the thread
 * the operation will leave behind, not the envelope of the tool that makes it.
 */
function threadSection(pitch: number, height: number, crestFlat: number, rootFlat: number): Array<[number, number]> {
  const top = Math.max(1e-4, pitch - crestFlat);
  const bottom = Math.max(1e-4, rootFlat);
  return [
    [-top / 2, 0],
    [-bottom / 2, height],
    [bottom / 2, height],
    [top / 2, 0],
    [pitch - top / 2, 0],
  ];
}

export function threadToolMesh(params: ThreadToolMeshParams): TessellationResult | null {
  const length = params.length > 0 ? params.length : 0;
  if (length <= 1e-4 || params.height <= 1e-4) return null;
  const axis = normalize(params.axis);
  const [e1, e2] = axisFrame(axis);
  const section = threadSection(
    params.pitch,
    params.height,
    params.crestFlat,
    params.rootFlat,
  );

  const stationsPerTurn = Math.max(6, params.stationsPerTurn ?? 24);
  // The sweep covers the overhang on both sides, so the stations are counted on
  // the swept length: counted on the bare length a long second direction would
  // spin the whole helix out of a handful of stations and the coil would fall
  // apart into chords.
  const swept = length + params.overhang * 2;
  const stations = Math.max(2, Math.ceil((swept / params.pitch) * stationsPerTurn) + 1);
  const sweep = (swept * Math.PI * 2) / params.pitch;
  const ring = section.length;

  const positions: number[] = [];
  const indices: number[] = [];
  // The lateral ribbon: one ring of section points per station. The angle
  // belongs to the station, so its cosine and sine are worked out once and
  // scaled by each point's radius instead of once per point.
  const origin = params.axisOrigin;
  const lead = params.zFrom - params.axialSign * params.overhang;
  const rise = (params.axialSign * params.pitch) / (Math.PI * 2);
  for (let station = 0; station < stations; station += 1) {
    const s = (sweep * station) / (stations - 1);
    const angle = params.angularSign * s;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const axialBase = lead + rise * s;
    for (const [a, d] of section) {
      const radius = params.radius + params.direction * d;
      const x = cos * radius;
      const y = sin * radius;
      const axial = axialBase + a;
      positions.push(
        origin[0] + axis[0] * axial + x * e1[0] + y * e2[0],
        origin[1] + axis[1] * axial + x * e1[1] + y * e2[1],
        origin[2] + axis[2] * axial + x * e1[2] + y * e2[2],
      );
    }
  }
  for (let station = 0; station < stations - 1; station += 1) {
    for (let index = 0; index < ring - 1; index += 1) {
      const next = index + 1;
      const a = station * ring + index;
      const b = station * ring + next;
      const c = (station + 1) * ring + index;
      const d = (station + 1) * ring + next;
      indices.push(a, c, b, b, c, d);
    }
  }

  return buildMesh(positions, indices);
}

/** Area-weighted vertex normals, so a swept ribbon shades as one surface. */
function computeNormals(positions: readonly number[], indices: readonly number[]): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let index = 0; index < indices.length; index += 3) {
    const ia = indices[index]! * 3;
    const ib = indices[index + 1]! * 3;
    const ic = indices[index + 2]! * 3;
    const ux = positions[ib]! - positions[ia]!;
    const uy = positions[ib + 1]! - positions[ia + 1]!;
    const uz = positions[ib + 2]! - positions[ia + 2]!;
    const vx = positions[ic]! - positions[ia]!;
    const vy = positions[ic + 1]! - positions[ia + 1]!;
    const vz = positions[ic + 2]! - positions[ia + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const offset of [ia, ib, ic]) {
      normals[offset] = (normals[offset] ?? 0) + nx;
      normals[offset + 1] = (normals[offset + 1] ?? 0) + ny;
      normals[offset + 2] = (normals[offset + 2] ?? 0) + nz;
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const size = Math.hypot(normals[index]!, normals[index + 1]!, normals[index + 2]!) || 1;
    normals[index] = normals[index]! / size;
    normals[index + 1] = normals[index + 1]! / size;
    normals[index + 2] = normals[index + 2]! / size;
  }
  return normals;
}

function buildMesh(positions: number[], indices: number[]): TessellationResult {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 3) {
    const x = positions[index]!;
    const y = positions[index + 1]!;
    const z = positions[index + 2]!;
    if (x < min[0]!) min[0] = x;
    if (y < min[1]!) min[1] = y;
    if (z < min[2]!) min[2] = z;
    if (x > max[0]!) max[0] = x;
    if (y > max[1]!) max[1] = y;
    if (z > max[2]!) max[2] = z;
  }
  return {
    positions: Float32Array.from(positions),
    normals: computeNormals(positions, indices),
    indices: Uint32Array.from(indices),
    faceIds: new Uint32Array(positions.length / 3),
    triangleCount: indices.length / 3,
    vertexCount: positions.length / 3,
    bbox: { min, max },
  };
}


export interface ThreadSleeveMeshParams {
  axisOrigin: Vec3;
  axis: Vec3;
  /** The two radii the sleeve spans; the order does not matter. */
  radiusFrom: number;
  radiusTo: number;
  /** Ends of the sleeve along the axis, in either order. */
  zFrom: number;
  zTo: number;
  stations?: number;
}

/**
 * The plain turned-down (or built-up) band a nominal thread size needs, as a
 * closed tube. It is what separates a thread that follows its face from one
 * that is a standard size: without it the preview would show a groove floating
 * above a shaft that is still too thick.
 */
export function threadSleeveMesh(params: ThreadSleeveMeshParams): TessellationResult | null {
  const inner = Math.min(params.radiusFrom, params.radiusTo);
  const outer = Math.max(params.radiusFrom, params.radiusTo);
  if (!(outer - inner > 1e-6)) return null;
  if (!(Math.abs(params.zTo - params.zFrom) > 1e-6)) return null;
  const axis = normalize(params.axis);
  const [e1, e2] = axisFrame(axis);
  const stations = Math.max(12, params.stations ?? 48);
  const low = Math.min(params.zFrom, params.zTo);
  const high = Math.max(params.zFrom, params.zTo);

  const at = (axial: number, radius: number, angle: number): Vec3 => {
    const cos = Math.cos(angle) * radius;
    const sin = Math.sin(angle) * radius;
    return [
      params.axisOrigin[0] + axis[0] * axial + cos * e1[0] + sin * e2[0],
      params.axisOrigin[1] + axis[1] * axial + cos * e1[1] + sin * e2[1],
      params.axisOrigin[2] + axis[2] * axial + cos * e1[2] + sin * e2[2],
    ];
  };

  const positions: number[] = [];
  const indices: number[] = [];
  // Ring order: low inner, low outer, high inner, high outer.
  const rings: Vec3[][] = [];
  for (const axial of [low, high]) {
    const ring: Vec3[] = [];
    for (const radius of [inner, outer]) {
      for (let step = 0; step < stations; step += 1) {
        ring.push(at(axial, radius, (Math.PI * 2 * step) / stations));
      }
    }
    rings.push(ring);
  }
  const push = (point: Vec3) => {
    positions.push(point[0], point[1], point[2]);
  };
  for (const ring of rings) for (const point of ring) push(point);
  const base = {
    lowInner: 0,
    lowOuter: stations,
    highInner: stations * 2,
    highOuter: stations * 3,
  };
  const quad = (a: number, b: number, c: number, d: number) => {
    indices.push(a, b, c, a, c, d);
  };
  for (let step = 0; step < stations; step += 1) {
    const next = (step + 1) % stations;
    const li = base.lowInner + step;
    const lo = base.lowOuter + step;
    const hi = base.highInner + step;
    const ho = base.highOuter + step;
    const lin = base.lowInner + next;
    const lon = base.lowOuter + next;
    const hin = base.highInner + next;
    const hon = base.highOuter + next;
    quad(lo, lon, hon, ho); // outer wall
    quad(li, hi, hin, lin); // inner wall
    quad(li, lin, lon, lo); // low cap
    quad(hi, ho, hon, hin); // high cap
  }

  const normals = new Float32Array(positions.length);
  for (let index = 0; index < indices.length; index += 3) {
    const ia = indices[index]! * 3;
    const ib = indices[index + 1]! * 3;
    const ic = indices[index + 2]! * 3;
    const ux = positions[ib]! - positions[ia]!;
    const uy = positions[ib + 1]! - positions[ia + 1]!;
    const uz = positions[ib + 2]! - positions[ia + 2]!;
    const vx = positions[ic]! - positions[ia]!;
    const vy = positions[ic + 1]! - positions[ia + 1]!;
    const vz = positions[ic + 2]! - positions[ia + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const offset of [ia, ib, ic]) {
      normals[offset] = (normals[offset] ?? 0) + nx;
      normals[offset + 1] = (normals[offset + 1] ?? 0) + ny;
      normals[offset + 2] = (normals[offset + 2] ?? 0) + nz;
    }
  }
  for (let index = 0; index < normals.length; index += 3) {
    const size = Math.hypot(normals[index]!, normals[index + 1]!, normals[index + 2]!) || 1;
    normals[index] = normals[index]! / size;
    normals[index + 1] = normals[index + 1]! / size;
    normals[index + 2] = normals[index + 2]! / size;
  }

  return {
    positions: Float32Array.from(positions),
    normals,
    indices: Uint32Array.from(indices),
    faceIds: new Uint32Array(positions.length / 3),
    triangleCount: indices.length / 3,
    vertexCount: positions.length / 3,
    bbox: {
      min: [
        Math.min(...rings.flat().map((point) => point[0])),
        Math.min(...rings.flat().map((point) => point[1])),
        Math.min(...rings.flat().map((point) => point[2])),
      ],
      max: [
        Math.max(...rings.flat().map((point) => point[0])),
        Math.max(...rings.flat().map((point) => point[1])),
        Math.max(...rings.flat().map((point) => point[2])),
      ],
    },
  };
}

/** Joins several preview meshes into the one the ghost draws. */
export function mergeThreadMeshes(meshes: ReadonlyArray<TessellationResult>): TessellationResult | null {
  if (meshes.length === 0) return null;
  if (meshes.length === 1) return meshes[0]!;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const mesh of meshes) {
    const offset = positions.length / 3;
    positions.push(...mesh.positions);
    normals.push(...mesh.normals);
    for (const index of mesh.indices) indices.push(index + offset);
  }
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 3) {
    const x = positions[index]!;
    const y = positions[index + 1]!;
    const z = positions[index + 2]!;
    if (x < min[0]!) min[0] = x;
    if (y < min[1]!) min[1] = y;
    if (z < min[2]!) min[2] = z;
    if (x > max[0]!) max[0] = x;
    if (y > max[1]!) max[1] = y;
    if (z > max[2]!) max[2] = z;
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint32Array.from(indices),
    faceIds: new Uint32Array(positions.length / 3),
    triangleCount: indices.length / 3,
    vertexCount: positions.length / 3,
    bbox: { min, max },
  };
}

/** How far a body reaches along an axis, so a ghost can stop at its material. */
export function axialExtent(
  mesh: TessellationResult,
  axisOrigin: Vec3,
  axis: Vec3,
): { low: number; high: number } {
  const [ax, ay, az] = normalize(axis);
  let low = Infinity;
  let high = -Infinity;
  for (let index = 0; index < mesh.positions.length; index += 3) {
    const along =
      (mesh.positions[index]! - axisOrigin[0]) * ax +
      (mesh.positions[index + 1]! - axisOrigin[1]) * ay +
      (mesh.positions[index + 2]! - axisOrigin[2]) * az;
    if (along < low) low = along;
    if (along > high) high = along;
  }
  return { low: Number.isFinite(low) ? low : 0, high: Number.isFinite(high) ? high : 0 };
}

/**
 * The part of a mesh between two planes that cut the axis at `low` and `high`.
 *
 * A thread tool runs past the ends of its face so the boolean opens the groove
 * out of the material instead of stopping on a skin, but nothing is removed
 * where there is no material: drawn whole, that run-off is a ghost hanging in
 * the air past the end of the part, and the preview stops matching the cut. The
 * body's own extent along the axis is the plane the cut really ends on.
 */
export function clipMeshToSlab(
  mesh: TessellationResult,
  axisOrigin: Vec3,
  axis: Vec3,
  low: number,
  high: number,
): TessellationResult {
  const [ax, ay, az] = normalize(axis);
  const along = (p: readonly number[]): number =>
    (p[0]! - axisOrigin[0]) * ax + (p[1]! - axisOrigin[1]) * ay + (p[2]! - axisOrigin[2]) * az;
  // Keep the side each plane wants, as a signed distance that is positive when
  // the vertex survives.
  const keep: Array<(coordinate: number) => number> = [
    (coordinate) => coordinate - low,
    (coordinate) => high - coordinate,
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  const source = mesh.positions;
  for (let triangle = 0; triangle < mesh.indices.length; triangle += 3) {
    let polygon: Array<[number, number, number]> = [0, 1, 2].map((corner) => {
      const at = mesh.indices[triangle + corner]! * 3;
      return [source[at]!, source[at + 1]!, source[at + 2]!];
    });
    for (const plane of keep) {
      if (polygon.length === 0) break;
      const next: Array<[number, number, number]> = [];
      for (let index = 0; index < polygon.length; index += 1) {
        const current = polygon[index]!;
        const following = polygon[(index + 1) % polygon.length]!;
        const here = plane(along(current));
        const there = plane(along(following));
        if (here >= 0) next.push(current);
        if (here >= 0 !== there >= 0) {
          const t = here / (here - there);
          next.push([
            current[0] + (following[0] - current[0]) * t,
            current[1] + (following[1] - current[1]) * t,
            current[2] + (following[2] - current[2]) * t,
          ]);
        }
      }
      polygon = next;
    }
    if (polygon.length < 3) continue;
    const first = positions.length / 3;
    for (const point of polygon) positions.push(point[0], point[1], point[2]);
    for (let corner = 1; corner + 1 < polygon.length; corner += 1) {
      indices.push(first, first + corner, first + corner + 1);
    }
  }
  return buildMesh(positions, indices);
}

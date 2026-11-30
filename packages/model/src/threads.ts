import type { ThreadProfile } from './types';

/** A standard thread size the inspector offers. */
export interface ThreadSizePreset {
  /** Stable id written into the project, such as `M10x1.5`. */
  id: string;
  /** How the size reads: `M10×1.5`. */
  label: string;
  /** Nominal major diameter, in millimetres. */
  nominalDiameter: number;
  /** Pitch, in millimetres. */
  pitch: number;
  /** Coarse sizes come first; fine sizes are the optional second row. */
  kind: 'coarse' | 'fine';
}

/**
 * ISO metric sizes, coarse series first. The list is deliberately short: it
 * covers practical fasteners, and any other pitch can be typed in the custom
 * fields.
 */
export const ISO_METRIC_SIZES: readonly ThreadSizePreset[] = [
  { id: 'M3x0.5', label: 'M3×0.5', nominalDiameter: 3, pitch: 0.5, kind: 'coarse' },
  { id: 'M3.5x0.6', label: 'M3.5×0.6', nominalDiameter: 3.5, pitch: 0.6, kind: 'coarse' },
  { id: 'M4x0.7', label: 'M4×0.7', nominalDiameter: 4, pitch: 0.7, kind: 'coarse' },
  { id: 'M5x0.8', label: 'M5×0.8', nominalDiameter: 5, pitch: 0.8, kind: 'coarse' },
  { id: 'M6x1', label: 'M6×1', nominalDiameter: 6, pitch: 1, kind: 'coarse' },
  { id: 'M8x1.25', label: 'M8×1.25', nominalDiameter: 8, pitch: 1.25, kind: 'coarse' },
  { id: 'M10x1.5', label: 'M10×1.5', nominalDiameter: 10, pitch: 1.5, kind: 'coarse' },
  { id: 'M12x1.75', label: 'M12×1.75', nominalDiameter: 12, pitch: 1.75, kind: 'coarse' },
  { id: 'M14x2', label: 'M14×2', nominalDiameter: 14, pitch: 2, kind: 'coarse' },
  { id: 'M16x2', label: 'M16×2', nominalDiameter: 16, pitch: 2, kind: 'coarse' },
  { id: 'M18x2.5', label: 'M18×2.5', nominalDiameter: 18, pitch: 2.5, kind: 'coarse' },
  { id: 'M20x2.5', label: 'M20×2.5', nominalDiameter: 20, pitch: 2.5, kind: 'coarse' },
  { id: 'M22x2.5', label: 'M22×2.5', nominalDiameter: 22, pitch: 2.5, kind: 'coarse' },
  { id: 'M24x3', label: 'M24×3', nominalDiameter: 24, pitch: 3, kind: 'coarse' },
  { id: 'M27x3', label: 'M27×3', nominalDiameter: 27, pitch: 3, kind: 'coarse' },
  { id: 'M30x3.5', label: 'M30×3.5', nominalDiameter: 30, pitch: 3.5, kind: 'coarse' },
  { id: 'M36x4', label: 'M36×4', nominalDiameter: 36, pitch: 4, kind: 'coarse' },
  { id: 'M8x1', label: 'M8×1', nominalDiameter: 8, pitch: 1, kind: 'fine' },
  { id: 'M10x1.25', label: 'M10×1.25', nominalDiameter: 10, pitch: 1.25, kind: 'fine' },
  { id: 'M12x1.25', label: 'M12×1.25', nominalDiameter: 12, pitch: 1.25, kind: 'fine' },
  { id: 'M12x1.5', label: 'M12×1.5', nominalDiameter: 12, pitch: 1.5, kind: 'fine' },
  { id: 'M16x1.5', label: 'M16×1.5', nominalDiameter: 16, pitch: 1.5, kind: 'fine' },
  { id: 'M20x1.5', label: 'M20×1.5', nominalDiameter: 20, pitch: 1.5, kind: 'fine' },
  { id: 'M20x2', label: 'M20×2', nominalDiameter: 20, pitch: 2, kind: 'fine' },
];

/** Height of the ISO basic profile, as a fraction of the pitch. */
export const ISO_INTERNAL_HEIGHT = 0.5412659;
/** Height of an external thread, including its rounded root. */
export const ISO_EXTERNAL_HEIGHT = 0.61343;

export function isoMetricSize(id: string | undefined): ThreadSizePreset | undefined {
  return ISO_METRIC_SIZES.find((size) => size.id === id);
}

/**
 * The ISO profile of a size. A bolt is cut from its crest and a nut from its
 * root, so the two have slightly different heights even at the same pitch.
 */
export function isoMetricProfile(id: string | undefined, external: boolean): ThreadProfile {
  const size = isoMetricSize(id) ?? isoMetricSize('M10x1.5')!;
  const pitch = size.pitch;
  return {
    standard: 'iso-metric',
    size: size.id,
    pitch,
    angle: 60,
    height: pitch * (external ? ISO_EXTERNAL_HEIGHT : ISO_INTERNAL_HEIGHT),
    crestFlat: pitch / 8,
    rootRadius: 0,
    allowance: 0,
  };
}

/** The profile a fresh thread starts from: M10×1.5, or its root-side twin. */
export function defaultThreadProfile(external: boolean): ThreadProfile {
  return isoMetricProfile('M10x1.5', external);
}

/**
 * Width of the groove bottom, derived from the other four numbers. A positive
 * value is required for a closed trapezoid; the inspector shows it read-only.
 */
export function threadRootFlat(profile: {
  pitch: number;
  angle: number;
  height: number;
  crestFlat: number;
}): number {
  const halfRadians = (profile.angle * Math.PI) / 360;
  return profile.pitch - profile.crestFlat - 2 * profile.height * Math.tan(halfRadians);
}

/**
 * The nominal major diameter a profile stands for, or null for a custom one.
 * A preset size is not a suggestion: the thread is that size whatever body it
 * lands on, so the surface has to be brought to it first.
 */
export function threadNominalDiameter(profile: Pick<ThreadProfile, 'standard' | 'size'>): number | null {
  if (profile.standard !== 'iso-metric' || !profile.size) return null;
  return isoMetricSize(profile.size)?.nominalDiameter ?? null;
}

/**
 * The radius the thread works on: the picked face, unless a standard size pulls
 * it to the size. A cut on a boss starts from the crest and a cut in a hole
 * from the bore; an added rib starts a height below the crest on a boss and at
 * the crest in a hole.
 *
 * A cut can only take material away, so it turns a shaft down to the crest or
 * bores a hole out to the root; when the stock is already smaller than that the
 * thread follows the face and cuts the deepest groove the stock allows. An add
 * does not have that limit: the rib it grows starts at the nominal root even
 * when the body is already fatter, and only the missing sleeve has to be filled
 * in around it.
 */
export function threadSurfaceRadius(params: {
  faceRadius: number;
  external: boolean;
  mode: 'cut' | 'add';
  height: number;
  nominalDiameter?: number | null;
}): number {
  const { faceRadius, external, mode, height } = params;
  const nominal = params.nominalDiameter ?? null;
  if (nominal === null || nominal <= 0) return faceRadius;
  const crest = nominal / 2;
  const root = crest - height;
  if (mode === 'cut') return Math.min(faceRadius, external ? crest : root);
  return external ? root : crest;
}

/**
 * How far a surface may sit from the radius a size asks for before it is worth
 * a ring of its own. A bore half a tenth off the nominal root is not a turning
 * job: threading it as it stands is both cheaper and closer to how the part is
 * really made.
 */
export function threadSleeveTolerance(height: number): number {
  return Math.max(2e-3, height * 0.1);
}

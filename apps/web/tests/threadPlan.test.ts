import { describe, expect, it } from 'vitest';
import { planThreadSpan } from '../src/quick/thread';

const face = { radius: 4, start: 0, end: 20, external: true };
const base = {
  face,
  mode: 'cut' as const,
  height: 0.92,
  offset: 4,
  length: 8,
  second: 0,
  pitch: 1.5,
  through: false,
  inverted: false,
  overrun: 1.5,
  nominalDiameter: null,
};

describe('thread span', () => {
  it('starts the sweep exactly at the offset, with no overrun in the middle', () => {
    const plan = planThreadSpan(base)!;
    expect(plan.zFrom).toBeCloseTo(4, 9);
    expect(plan.lead).toBeCloseTo(0, 9);
    expect(plan.sweepLength).toBeCloseTo(8, 9);
    expect(plan.surfaceRadius).toBeCloseTo(4, 9);
    expect(plan.sleeve).toBeNull();
  });

  it('runs past the far face end the thread reaches, and only there', () => {
    const atEnd = planThreadSpan({ ...base, offset: 12 })!;
    expect(atEnd.lead).toBeCloseTo(0, 9);
    expect(atEnd.sweepLength).toBeCloseTo(9.5, 9);
  });

  it('runs off a face end the thread starts on, as the kernel does', () => {
    // The kernel leads the sweep by its run-off wherever the first section sits
    // on a face end, and that lead also sets the phase of the helix: a preview
    // that started at the offset would draw its turns a fraction of a turn away
    // from the groove the boolean cuts.
    const atStart = planThreadSpan({ ...base, offset: 0 })!;
    expect(atStart.zFrom).toBeCloseTo(0, 9);
    expect(atStart.lead).toBeCloseTo(base.overrun, 9);
    // The lead is spent before the start; the far end is in the middle of
    // the face, so nothing is added there.
    expect(atStart.sweepLength).toBeCloseTo(8 + base.overrun, 9);
    // Away from an end the first section sits exactly at the offset.
    expect(planThreadSpan(base)!.lead).toBeCloseTo(0, 9);
  });

  it('separates the span that was asked for from the run-off it adds', () => {
    // The preview keeps a requested span on screen even outside the body — a
    // thread put past the end of the part is worth seeing — while the run-off
    // the tool takes by itself is not part of it.
    const atStart = planThreadSpan({ ...base, offset: 0 })!;
    expect(atStart.requested.low).toBeCloseTo(0, 9);
    expect(atStart.requested.high).toBeCloseTo(8, 9);
    const walked = planThreadSpan({ ...base, second: 3 })!;
    expect(walked.requested.low).toBeCloseTo(1, 9);
    expect(walked.requested.high).toBeCloseTo(12, 9);
    // Inverted, the thread runs down from z=16, so the lead reaches up past it.
    const inverted = planThreadSpan({ ...base, second: 3, inverted: true })!;
    expect(inverted.requested.low).toBeCloseTo(8, 9);
    expect(inverted.requested.high).toBeCloseTo(19, 9);
  });

  it('walks the second direction the other way from the start', () => {
    const plan = planThreadSpan({ ...base, second: 2 })!;
    expect(plan.zFrom).toBeCloseTo(4, 9);
    expect(plan.lead).toBeCloseTo(2, 9);
    expect(plan.sweepLength).toBeCloseTo(10, 9);
    // Down the shaft, past the start, and no further: the groove ends there.
    const inverted = planThreadSpan({ ...base, second: 2, inverted: true })!;
    expect(inverted.zFrom).toBeCloseTo(16, 9);
    expect(inverted.lead).toBeCloseTo(2, 9);
  });

  it('follows the face when the stock cannot carry the nominal size', () => {
    const plan = planThreadSpan({ ...base, nominalDiameter: 10 })!;
    expect(plan.surfaceRadius).toBeCloseTo(4, 9);
    expect(plan.sleeve).toBeNull();
  });

  it('turns a fat shaft down to the nominal crest first', () => {
    const plan = planThreadSpan({
      ...base,
      face: { ...face, radius: 6 },
      nominalDiameter: 8,
    })!;
    expect(plan.surfaceRadius).toBeCloseTo(4, 9);
    // The turned band reaches a pitch past each end, so the first and the last
    // thread land on the new diameter as well.
    expect(plan.sleeve).toEqual({ radius: 4, zLow: 2.5, zHigh: 13.5 });
  });

  it('builds a thin shaft up to the nominal root first', () => {
    const plan = planThreadSpan({
      ...base,
      mode: 'add',
      face: { ...face, radius: 2.5 },
      nominalDiameter: 8,
    })!;
    expect(plan.surfaceRadius).toBeCloseTo(4 - 0.92, 9);
    expect(plan.sleeve?.radius).toBeCloseTo(3.08, 9);
  });

  it('leaves a surface that is already near the nominal alone', () => {
    const plan = planThreadSpan({
      ...base,
      mode: 'add',
      face: { ...face, radius: 3.05 },
      nominalDiameter: 8,
    })!;
    expect(plan.surfaceRadius).toBeCloseTo(3.08, 9);
    expect(plan.sleeve).toBeNull();
  });

  it('mirrors the span when the thread is inverted', () => {
    const plan = planThreadSpan({ ...base, inverted: true, offset: 4 })!;
    expect(plan.zFrom).toBeCloseTo(16, 9);
    expect(plan.sweepLength).toBeCloseTo(8, 9);
  });

  it('has nothing to draw when the thread would be empty', () => {
    expect(planThreadSpan({ ...base, offset: 30 })).toBeNull();
  });
});

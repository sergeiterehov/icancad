import type { SketchEntity, SketchFeature } from '@icancad/model';
import { describe, expect, it } from 'vitest';
import { quickConstraintAction } from '../src/sketch/constraintModel';

const line: SketchEntity = {
  id: 'l1',
  type: 'line',
  construction: false,
  x1: 0,
  y1: 0,
  x2: 10,
  y2: 0,
};
const circle: SketchEntity = { id: 'c1', type: 'circle', construction: false, cx: 0, cy: 0, r: 5 };
const arc: SketchEntity = {
  id: 'a1',
  type: 'arc',
  construction: false,
  cx: 0,
  cy: 0,
  r: 5,
  startAngle: 0,
  endAngle: Math.PI / 2,
};
const point: SketchEntity = { id: 'p1', type: 'point', construction: false, x: 3, y: 4 };
const ellipse: SketchEntity = {
  id: 'e1',
  type: 'ellipse',
  construction: false,
  cx: 0,
  cy: 0,
  rx: 8,
  ry: 4,
  rotation: 0,
};

function sketch(entities: SketchEntity[]): SketchFeature {
  return {
    id: 'sketch',
    name: 'Sketch',
    suppressed: false,
    type: 'sketch',
    plane: { type: 'datum', plane: 'XY', offset: 0 },
    entities,
    constraints: [],
    references: [],
    projections: [],
  };
}

describe('the constraint a double click adds', () => {
  it('asks a line for its length and a round shape for its radius', () => {
    expect(quickConstraintAction(sketch([line]), 'l1')?.type).toBe('distance');
    expect(quickConstraintAction(sketch([circle]), 'c1')?.type).toBe('radius');
    expect(quickConstraintAction(sketch([arc]), 'a1')?.type).toBe('radius');
  });

  it('fixes a point in place', () => {
    expect(quickConstraintAction(sketch([point]), 'p1')?.type).toBe('fix');
  });

  it('prefills the dimension from the geometry', () => {
    const action = quickConstraintAction(sketch([line]), 'l1');
    expect(action?.value).toBe(10);
    expect(quickConstraintAction(sketch([circle]), 'c1')?.value).toBe(5);
  });

  it('adds nothing once the dimension is there', () => {
    const dimension = sketch([line]);
    dimension.constraints = [
      {
        id: 'con1',
        type: 'distance',
        refs: [{ entityId: 'l1' }],
        value: 10,
      },
    ];
    expect(quickConstraintAction(dimension, 'l1')).toBeNull();
  });

  it('has nothing to add to a shape without a dimension or to the origin', () => {
    expect(quickConstraintAction(sketch([ellipse]), 'e1')).toBeNull();
    expect(quickConstraintAction(sketch([ellipse]), 'sketch:origin')).toBeNull();
    expect(quickConstraintAction(sketch([]), 'missing')).toBeNull();
  });

  it('leaves projected geometry alone', () => {
    const projected = sketch([line]);
    projected.projections = [
      { id: 'proj1', entityId: 'l1', source: { kind: 'edge', bodyId: 'b', name: 'e' } },
    ];
    expect(quickConstraintAction(projected, 'l1')).toBeNull();
  });
});

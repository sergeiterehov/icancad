import { describe, expect, it } from 'vitest';
import {
  createComponent,
  createModel,
  duplicateSuperObject,
  type ArrayFeature,
  type BodyRef,
  type ComponentInstanceFeature,
  type ExtrudeFeature,
  type Model,
  type SketchFeature,
} from '../src/index';

const transform = {
  translation: [0, 0, 0] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
  scale: 1,
};

function featureIds(model: Model): string[] {
  return model.features.map((feature) => feature.id);
}

function idByName(model: Model, name: string): string {
  const feature = model.features.find((candidate) => candidate.name === name);
  if (!feature) throw new Error(`No feature named ${name}`);
  return feature.id;
}

function richModel(): Model {
  const sketch: SketchFeature = {
    id: 'feat_sketch',
    name: 'Sketch',
    suppressed: false,
    type: 'sketch',
    plane: { type: 'face', bodyId: 'feat_box:solid-0', name: 'face#1' },
    entities: [
      { id: 'ent_line', type: 'line', construction: false, x1: 0, y1: 0, x2: 10, y2: 0 },
      { id: 'ent_circle', type: 'circle', construction: false, cx: 5, cy: 0, r: 2 },
    ],
    constraints: [
      {
        id: 'con_distance',
        type: 'distance',
        refs: [{ entityId: 'ent_line', pointIndex: 0 }, { entityId: 'ent_circle' }],
        value: 5,
      },
    ],
    references: [{ id: 'ref_one', entityId: 'ent_circle', measure: 'radius' }],
    projections: [
      {
        id: 'proj_one',
        entityId: 'ent_line',
        source: { kind: 'sketch', sketchId: 'feat_sketch', name: 'ent_circle' },
      },
    ],
  };
  const extrude: ExtrudeFeature = {
    id: 'feat_extrude',
    name: 'Extrude',
    suppressed: false,
    type: 'extrude',
    method: 'extrude',
    sketchId: 'feat_sketch',
    regions: ['face_0'],
    faceRefs: [{ bodyId: 'feat_box:solid-0', name: 'face#2', normal: [0, 0, 1], origin: [0, 0, 0] }],
    objectOrder: ['s:feat_sketch#face_0', 'b:face#2'],
    end: 'blind',
    distance: 10,
    reversed: false,
    op: 'new',
    scope: 'all',
    bodyIds: ['feat_box:solid-0'],
    joinRegions: false,
  };
  const array: ArrayFeature = {
    id: 'feat_array',
    name: 'Array',
    suppressed: false,
    type: 'array',
    target: 'bodies',
    bodyIds: ['feat_extrude:solid-0'],
    featureIds: ['feat_extrude'],
    directions: [
      { kind: 'linear', direction: [1, 0, 0], spacing: 10, count: 2 },
      {
        kind: 'path',
        paths: [{ kind: 'sketch-edge', sketchId: 'feat_sketch', entityId: 'ent_line' }],
        count: 2,
      },
    ],
  };
  const instance: ComponentInstanceFeature = {
    id: 'feat_inst',
    name: 'Instance',
    suppressed: false,
    type: 'component',
    componentId: 'comp_external',
    parameters: { param_external: 3 },
    transform,
  };
  const bodies: BodyRef[] = [
    { id: 'feat_box:solid-0', createdBy: 'feat_box' },
    { id: 'feat_extrude:solid-0', createdBy: 'feat_extrude' },
    { id: 'feat_inst:part-inner', createdBy: 'feat_inst' },
  ];
  return {
    ...createModel('Part'),
    id: 'model_source',
    features: [
      {
        id: 'feat_box',
        name: 'Box',
        suppressed: false,
        type: 'primitive',
        kind: 'box',
        params: { dx: 20, dy: 10, dz: 5 },
        transform,
      },
      sketch,
      extrude,
      array,
      instance,
    ],
    bodies,
    metadata: {
      'feat_box:solid-0': { name: 'Box', color: '#fff' },
      'sketch:feat_sketch': { color: '#6ea8fe' },
      'feat_inst:part-inner': { name: 'Inner' },
    },
    variables: [{ id: 'var_a', name: 'a', type: 'number', source: '1' }],
    groups: [{ id: 'grp_1', name: 'Group', parentId: null }],
    historyEnd: 'feat_extrude',
    view: {
      sectionPlanes: [
        {
          id: 'sec_1',
          name: 'Section',
          origin: [0, 0, 0],
          normal: [1, 0, 0],
          offset: 0,
          visible: true,
          face: { bodyId: 'feat_box:solid-0', name: 'face#1' },
        },
      ],
    },
  };
}

describe('duplicateSuperObject', () => {
  it('gives the copy a fresh identity and fresh feature ids', () => {
    const source = richModel();
    const copy = duplicateSuperObject(source);
    expect(copy.id).not.toBe(source.id);
    expect(copy.name).toBe(source.name);
    const original = new Set(featureIds(source));
    for (const id of featureIds(copy)) expect(original.has(id)).toBe(false);
    expect(new Set(featureIds(copy)).size).toBe(copy.features.length);
  });

  it('follows internal references to the new ids', () => {
    const source = richModel();
    const copy = duplicateSuperObject(source);
    const sketchId = idByName(copy, 'Sketch');
    const extrudeId = idByName(copy, 'Extrude');
    const extrude = copy.features.find((feature) => feature.id === extrudeId) as ExtrudeFeature;
    expect(extrude.sketchId).toBe(sketchId);
    expect(extrude.objectOrder).toEqual([`s:${sketchId}#face_0`, 'b:face#2']);
    expect(extrude.faceRefs[0]?.bodyId).toBe(`${idByName(copy, 'Box')}:solid-0`);

    const array = copy.features.find((feature) => feature.name === 'Array') as ArrayFeature;
    expect(array.featureIds).toEqual([extrudeId]);
    expect(array.bodyIds[0]).toBe(`${extrudeId}:solid-0`);
    const sketch = copy.features.find(
      (feature) => feature.type === 'sketch',
    ) as SketchFeature;
    const path = array.directions[1];
    expect(path?.kind === 'path' ? path.paths[0] : null).toEqual({
      kind: 'sketch-edge',
      sketchId,
      entityId: sketch.entities[0]?.id,
    });
  });

  it('renames bodies and metadata with the operations that own them', () => {
    const source = richModel();
    const copy = duplicateSuperObject(source);
    const boxFeature = idByName(copy, 'Box');
    const sketchFeature = idByName(copy, 'Sketch');
    const instFeature = idByName(copy, 'Instance');
    expect(copy.bodies.map((body) => body.id)).toEqual([
      `${boxFeature}:solid-0`,
      `${idByName(copy, 'Extrude')}:solid-0`,
      `${instFeature}:part-inner`,
    ]);
    expect(copy.bodies.map((body) => body.createdBy)).toEqual([
      boxFeature,
      idByName(copy, 'Extrude'),
      instFeature,
    ]);
    expect(Object.keys(copy.metadata).sort()).toEqual(
      [`${boxFeature}:solid-0`, `sketch:${sketchFeature}`, `${instFeature}:part-inner`].sort(),
    );
    expect(copy.metadata[`sketch:${sketchFeature}`]).toEqual({ color: '#6ea8fe' });
  });

  it('re-identifies sketch geometry, constraints and projections', () => {
    const source = richModel();
    const copy = duplicateSuperObject(source);
    const sketch = copy.features.find((feature) => feature.name === 'Sketch') as SketchFeature;
    const sourceSketch = source.features.find(
      (feature) => feature.name === 'Sketch',
    ) as SketchFeature;
    const sourceEntityIds = new Set(sourceSketch.entities.map((entity) => entity.id));
    for (const entity of sketch.entities) expect(sourceEntityIds.has(entity.id)).toBe(false);
    expect(sketch.constraints[0]?.id).not.toBe('con_distance');
    expect(sketch.references[0]?.id).not.toBe('ref_one');
    expect(sketch.projections?.[0]?.id).not.toBe('proj_one');
    // A projection keeps pointing at the sketch it was taken from.
    const projection = sketch.projections?.[0];
    expect(projection?.source.kind === 'sketch' ? projection.source.sketchId : null).toBe(
      sketch.id,
    );
    expect(sketch.constraints[0]?.refs.map((ref) => ref.entityId)).toEqual(
      sketch.entities.map((entity) => entity.id),
    );
  });

  it('keeps references out of the copy untouched', () => {
    const source = richModel();
    const copy = duplicateSuperObject(source);
    const instance = copy.features.find(
      (feature) => feature.type === 'component',
    ) as ComponentInstanceFeature;
    expect(instance.componentId).toBe('comp_external');
    expect(instance.parameters).toEqual({ param_external: 3 });
  });

  it('re-identifies variables, groups and the history caret', () => {
    const source = richModel();
    const copy = duplicateSuperObject(source);
    expect(copy.variables[0]?.id).not.toBe('var_a');
    expect(copy.groups[0]?.id).not.toBe('grp_1');
    expect(copy.historyEnd).toBe(idByName(copy, 'Extrude'));
    expect(copy.view.sectionPlanes[0]?.id).not.toBe('sec_1');
    expect(copy.view.sectionPlanes[0]?.face?.bodyId).toBe(`${idByName(copy, 'Box')}:solid-0`);
  });

  it('gives a component its own form ids', () => {
    const component = {
      ...createComponent('Component'),
      id: 'comp_source',
      parameters: [
        { id: 'param_a', name: 'a', title: 'A', type: 'number' as const, default: '1' },
      ],
      presets: [{ id: 'preset_a', name: 'Default', values: { param_a: '2' } }],
    };
    const copy = duplicateSuperObject(component);
    expect(copy.type).toBe('component');
    expect(copy.parameters?.[0]?.id).not.toBe('param_a');
    expect(copy.presets?.[0]?.id).not.toBe('preset_a');
    expect(Object.keys(copy.presets?.[0]?.values ?? {})).toEqual([copy.parameters?.[0]?.id]);
  });

  it('does not share objects with the source', () => {
    const source = richModel();
    const copy = duplicateSuperObject(source);
    const sketch = copy.features.find(
      (feature) => feature.type === 'sketch',
    ) as SketchFeature;
    sketch.entities.push({ id: 'ent_new', type: 'point', construction: false, x: 0, y: 0 });
    const sourceSketch = source.features.find(
      (feature) => feature.type === 'sketch',
    ) as SketchFeature;
    expect(sourceSketch.entities).toHaveLength(2);
  });
});

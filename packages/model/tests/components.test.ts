import { describe, expect, it } from 'vitest';
import {
  activeModel,
  applyCommand,
  applyCommands,
  CommandError,
  componentById,
  componentBodyId,
  componentIssues,
  componentSketchObjectId,
  componentWouldCycle,
  createComponent,
  createComponentParameter,
  createProject,
  featureBodyId,
  featureParameterSpecs,
  innerComponentObjectId,
  parameterSources,
  parseProject,
  publishedObjects,
  sketchObjectId,
  type BodyRef,
  type ComponentInstanceFeature,
  type Feature,
  type Model,
  type PrimitiveFeature,
  type Project,
  type SketchFeature,
  type Transform,
} from '../src/index';

const transform: Transform = {
  translation: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: 1,
};

function box(id: string): PrimitiveFeature {
  return {
    id,
    name: id,
    suppressed: false,
    type: 'primitive',
    kind: 'box',
    params: { dx: 20, dy: 10, dz: 5 },
    transform,
  };
}

function bodyFor(featureId: string, kind?: 'mesh'): BodyRef {
  return { id: featureBodyId(featureId), createdBy: featureId, ...(kind ? { kind } : {}) };
}

function sketch(id: string): SketchFeature {
  return {
    id,
    name: id,
    suppressed: false,
    type: 'sketch',
    plane: { type: 'datum', plane: 'XY', offset: 0 },
    entities: [
      { id: `${id}_line`, type: 'line', construction: false, x1: 0, y1: 0, x2: 10, y2: 0 },
    ],
    constraints: [],
    references: [],
  };
}

function instance(componentId: string, id = 'feat_instance'): ComponentInstanceFeature {
  return {
    id,
    name: 'Part',
    suppressed: false,
    type: 'component',
    componentId,
    parameters: {},
    transform,
  };
}

/** A project with one component (a box and a sketch) and one model. */
function projectWithComponent(): { project: Project; componentId: string; modelId: string } {
  const base = createProject('Components', 'Model');
  const component = createComponent('Bracket');
  let project = applyCommand(base, { type: 'model/add', model: component });
  project = applyCommands(project, [
    { type: 'model/activate', modelId: component.id },
    { type: 'feature/add', feature: box('feat_box') },
    { type: 'body/add', body: { id: featureBodyId('feat_box'), createdBy: 'feat_box' } },
    {
      type: 'metadata/patch',
      objectId: featureBodyId('feat_box'),
      patch: { name: 'Body 1', color: '#7a8fae', visible: true },
    },
    { type: 'feature/add', feature: sketch('feat_sketch') },
  ]);
  const modelId = project.superObjects.find((candidate) => candidate.id !== component.id)!.id;
  project = applyCommands(project, [
    { type: 'model/activate', modelId },
    { type: 'feature/add', feature: instance(component.id) },
  ]);
  return { project, componentId: component.id, modelId };
}

describe('components', () => {
  it('creates an empty component as a super-object', () => {
    const component = createComponent('Bracket');
    expect(component.type).toBe('component');
    expect(component.parameters).toEqual([]);
    expect(component.presets).toEqual([]);
    expect(component.features).toEqual([]);
  });

  it('converts a model into a component and leaves an instance in a new model', () => {
    const base = applyCommands(createProject('Part'), [
      { type: 'feature/add', feature: box('feat_box') },
      { type: 'body/add', body: bodyFor('feat_box') },
    ]);
    const sourceId = activeModel(base).id;
    const converted = applyCommand(base, {
      type: 'component/convert-model',
      modelId: sourceId,
      modelName: 'Model',
      componentName: 'Component Model',
    });

    expect(converted.superObjects).toHaveLength(2);
    const component = converted.superObjects.find((candidate) => candidate.id === sourceId)!;
    expect(component.type).toBe('component');
    expect(component.name).toBe('Component Model');
    expect(component.features.map((feature) => feature.id)).toEqual(['feat_box']);
    expect(component.parameters).toEqual([]);

    const model = activeModel(converted);
    expect(model.id).not.toBe(sourceId);
    expect(model.name).toBe('Model');
    expect(model.features).toHaveLength(1);
    const feature = model.features[0] as ComponentInstanceFeature;
    expect(feature.type).toBe('component');
    expect(feature.componentId).toBe(sourceId);
    expect(converted.activeSuperObjectId).toBe(model.id);
  });

  it('refuses to convert a component again', () => {
    const { project, componentId } = projectWithComponent();
    expect(() =>
      applyCommand(project, {
        type: 'component/convert-model',
        modelId: componentId,
        modelName: 'Model',
        componentName: 'Component Model',
      }),
    ).toThrow(CommandError);
  });

  it('turns a component back into a model and drops its form', () => {
    const component = createComponent('Bracket');
    let project = applyCommand(createProject('Back'), { type: 'model/add', model: component });
    project = applyCommands(project, [
      { type: 'model/activate', modelId: component.id },
      { type: 'feature/add', feature: box('feat_box') },
      {
        type: 'component/parameter/add',
        componentId: component.id,
        parameter: createComponentParameter('width', 'Width', 'number', '20'),
      },
      {
        type: 'component/preset/add',
        componentId: component.id,
        preset: { id: 'preset_1', name: 'Wide', values: {} },
      },
    ]);

    const converted = applyCommand(project, {
      type: 'component/convert-to-model',
      componentId: component.id,
    });
    const model = converted.superObjects.find((candidate) => candidate.id === component.id)!;
    expect(model.type).toBe('model');
    expect(model.features.map((feature) => feature.id)).toEqual(['feat_box']);
    expect('parameters' in model).toBe(false);
    expect('presets' in model).toBe(false);
    expect(converted.activeSuperObjectId).toBe(component.id);
  });

  it('refuses to turn a used component or a model into a model', () => {
    const { project, componentId, modelId } = projectWithComponent();
    expect(() =>
      applyCommand(project, { type: 'component/convert-to-model', componentId }),
    ).toThrow(/used by an instance/i);
    expect(() =>
      applyCommand(project, { type: 'component/convert-to-model', componentId: modelId }),
    ).toThrow(CommandError);
  });

  it('rejects an instance of a missing component', () => {
    const project = createProject('Missing');
    expect(() =>
      applyCommand(project, { type: 'feature/add', feature: instance('comp_missing') }),
    ).toThrow(/unknown component/i);
  });

  it('rejects a cycle between components', () => {
    const first = createComponent('A');
    const second = createComponent('B');
    let project = applyCommands(createProject('Cycle'), [
      { type: 'model/add', model: first },
      { type: 'model/add', model: second },
    ]);
    project = applyCommands(project, [
      { type: 'model/activate', modelId: first.id },
      { type: 'feature/add', feature: instance(second.id, 'feat_a') },
    ]);
    expect(() =>
      applyCommands(project, [
        { type: 'model/activate', modelId: second.id },
        { type: 'feature/add', feature: instance(first.id, 'feat_b') },
      ]),
    ).toThrow(/cycle/i);
  });

  it('refuses to delete a component an instance uses', () => {
    const { project, componentId } = projectWithComponent();
    expect(() => applyCommand(project, { type: 'model/remove', modelId: componentId })).toThrow(
      /used by an instance/i,
    );
  });

  it('keeps at least one model, even when a component stays', () => {
    const { project } = projectWithComponent();
    const model = project.superObjects.find((candidate) => candidate.type === 'model')!;
    // The model is the only one, so deleting it would leave the project without
    // a part to edit; the component cannot take its place.
    expect(() => applyCommand(project, { type: 'model/remove', modelId: model.id })).toThrow(
      /at least one model/i,
    );
  });
});

describe('component parameters', () => {
  it('adds, replaces and removes a parameter', () => {
    const { project, componentId } = projectWithComponent();
    const parameter = createComponentParameter('width', 'Ширина', 'number', '20');
    const added = applyCommand(project, {
      type: 'component/parameter/add',
      componentId,
      parameter,
    });
    expect(componentById(added, componentId)?.parameters[0]).toEqual(parameter);

    const replaced = applyCommand(added, {
      type: 'component/parameter/replace',
      componentId,
      parameter: { ...parameter, default: '30' },
    });
    expect(componentById(replaced, componentId)?.parameters[0]?.default).toBe('30');

    const removed = applyCommand(replaced, {
      type: 'component/parameter/remove',
      componentId,
      parameterId: parameter.id,
    });
    expect(componentById(removed, componentId)?.parameters).toEqual([]);
  });

  it('rejects a duplicate or shadowing parameter name', () => {
    const { project, componentId } = projectWithComponent();
    const first = createComponentParameter('width', 'Width');
    const added = applyCommand(project, {
      type: 'component/parameter/add',
      componentId,
      parameter: first,
    });
    const second = createComponentParameter('width', 'Width again');
    expect(() =>
      applyCommand(added, { type: 'component/parameter/add', componentId, parameter: second }),
    ).toThrow(/duplicate parameter name/i);

    const withProjectVariable = applyCommand(createProject('Vars'), {
      type: 'variable/add',
      variable: { id: 'var_w', name: 'height', type: 'number', source: '10' },
    });
    expect(() =>
      applyCommand(withProjectVariable, {
        type: 'component/parameter/add',
        componentId,
        parameter: createComponentParameter('height', 'Height'),
      }),
    ).toThrow(/unknown model/i);
  });

  it('drops the parameter from presets and instance overrides', () => {
    const parameter = createComponentParameter('width', 'Width', 'number', '20');
    const { project, componentId } = projectWithComponent();
    let next = applyCommand(project, { type: 'component/parameter/add', componentId, parameter });
    next = applyCommand(next, {
      type: 'component/preset/add',
      componentId,
      preset: { id: 'preset_1', name: 'Wide', values: { [parameter.id]: '40' } },
    });
    next = applyCommands(next, [
      {
        type: 'feature/replace',
        feature: { ...instance(componentId), parameters: { [parameter.id]: 12 } },
      },
    ]);
    const removed = applyCommand(next, {
      type: 'component/parameter/remove',
      componentId,
      parameterId: parameter.id,
    });
    expect(componentById(removed, componentId)?.presets?.[0]?.values).toEqual({});
    const feature = activeModel(removed).features[0] as ComponentInstanceFeature;
    expect(feature.parameters).toEqual({});
    expect(componentIssues(removed)).toEqual([]);
  });

  it('reads parameters as project-scope values with presets and overrides', () => {
    const { project, componentId } = projectWithComponent();
    const width = createComponentParameter('width', 'Width', 'number', '20');
    const withParameter = applyCommand(project, {
      type: 'component/parameter/add',
      componentId,
      parameter: width,
    });
    const component = componentById(withParameter, componentId)!;
    expect(parameterSources(component)).toEqual([
      { id: width.id, name: 'width', type: 'number', source: '20', scope: 'project' },
    ]);
    expect(parameterSources(component, { [width.id]: 35 })[0]?.source).toBe('35');
    expect(
      parameterSources(component, {}, { id: 'p', name: 'Wide', values: { [width.id]: '40' } })[0]
        ?.source,
    ).toBe('40');
    expect(
      parameterSources(
        component,
        { [width.id]: 12 },
        {
          id: 'p',
          name: 'Wide',
          values: { [width.id]: '40' },
        },
      )[0]?.source,
    ).toBe('12');
  });

  it('lets a parameter be written before it has a code', () => {
    const { project, componentId } = projectWithComponent();
    const draft = createComponentParameter('', '', 'number', '');
    const added = applyCommand(project, {
      type: 'component/parameter/add',
      componentId,
      parameter: draft,
    });
    const component = componentById(added, componentId)!;
    // A parameter without a code breaks nothing and is simply not read yet.
    expect(componentIssues(added)).toEqual([]);
    expect(parameterSources(component)).toEqual([]);
  });

  it('keeps the description of a parameter through the schema', () => {
    const { project, componentId } = projectWithComponent();
    const parameter = {
      ...createComponentParameter('width', 'Ширина'),
      description: 'Ширина полки',
    };
    const added = applyCommand(project, {
      type: 'component/parameter/add',
      componentId,
      parameter,
    });
    const parsed = parseProject(JSON.parse(JSON.stringify(added)));
    const component = parsed.superObjects.find((candidate) => candidate.id === componentId)!;
    expect(component.parameters?.[0]?.description).toBe('Ширина полки');
  });

  it('will not insert a component into itself or into one of its own instances', () => {
    const first = createComponent('A');
    const second = createComponent('B');
    const project = applyCommands(createProject('Cycle'), [
      { type: 'model/add', model: first },
      { type: 'model/add', model: second },
      { type: 'model/activate', modelId: first.id },
      { type: 'feature/add', feature: instance(second.id, 'feat_a') },
    ]);
    expect(componentWouldCycle(project, first.id, first.id)).toBe(true);
    expect(componentWouldCycle(project, second.id, first.id)).toBe(true);
    // A already holds B, so adding B to A again is redundant but not a cycle.
    expect(componentWouldCycle(project, first.id, second.id)).toBe(false);
    const modelId = project.superObjects.find((candidate) => candidate.type === 'model')!.id;
    expect(componentWouldCycle(project, modelId, second.id)).toBe(false);
  });

  it('declares the instance parameters as formula addresses', () => {
    const { project, componentId } = projectWithComponent();
    const feature = activeModel(project).features[0] as ComponentInstanceFeature;
    const withValue = {
      ...feature,
      parameters: { param_width: 30, param_name: 'wide' },
    } as ComponentInstanceFeature;
    const paths = featureParameterSpecs(withValue).map((spec) => spec.path);
    expect(paths).toContain('parameters.param_width');
    expect(paths).not.toContain('parameters.param_name');
    expect(componentId).toBe(feature.componentId);
  });

  it('names objects in the instance scope', () => {
    expect(componentBodyId('feat_c', 'feat_box')).toBe('feat_c:part-feat_box');
    expect(innerComponentObjectId('feat_c', 'feat_c:part-feat_box')).toBe('feat_box');
    expect(innerComponentObjectId('feat_other', 'feat_c:part-feat_box')).toBeNull();
    expect(componentSketchObjectId('feat_c', 'feat_s')).toBe('feat_c:sketch-feat_s');
  });
});

describe('published objects', () => {
  function projectWith(features: Feature[], bodies: BodyRef[]): Project {
    return applyCommands(createProject('Published'), [
      ...features.map((feature) => ({ type: 'feature/add' as const, feature })),
      ...bodies.map((body) => ({ type: 'body/add' as const, body })),
    ]);
  }

  function modelWith(features: Feature[], bodies: BodyRef[]): Model {
    return projectWith(features, bodies).superObjects[0]!;
  }

  it('publishes what is visible after all operations', () => {
    const model = modelWith([box('feat_a'), sketch('feat_s')], [bodyFor('feat_a')]);
    const published = publishedObjects(model);
    expect(published.bodies.map((body) => body.id)).toEqual([featureBodyId('feat_a')]);
    expect(published.sketches.map((feature) => feature.id)).toEqual(['feat_s']);
  });

  it('leaves hidden objects inside the component', () => {
    const hidden = applyCommands(
      projectWith([box('feat_a'), sketch('feat_s')], [bodyFor('feat_a')]),
      [
        { type: 'metadata/patch', objectId: featureBodyId('feat_a'), patch: { visible: false } },
        { type: 'metadata/patch', objectId: sketchObjectId('feat_s'), patch: { visible: false } },
      ],
    ).superObjects[0]!;
    const published = publishedObjects(hidden);
    expect(published.bodies).toEqual([]);
    expect(published.sketches).toEqual([]);
  });

  it('drops a body removed by a later operation and ignores the timeline cursor', () => {
    const model = modelWith(
      [
        box('feat_a'),
        box('feat_b'),
        {
          id: 'feat_del',
          name: 'Delete',
          suppressed: false,
          type: 'delete-body',
          bodyId: featureBodyId('feat_b'),
        },
      ],
      [bodyFor('feat_a'), bodyFor('feat_b')],
    );
    expect(publishedObjects(model).bodies.map((body) => body.id)).toEqual([
      featureBodyId('feat_a'),
    ]);
    // Rolling the cursor back to the first operation does not change what the
    // component offers its instances: publication follows the finished part.
    const rolledBack = applyCommands(
      projectWith(
        [
          box('feat_a'),
          box('feat_b'),
          {
            id: 'feat_del',
            name: 'Delete',
            suppressed: false,
            type: 'delete-body',
            bodyId: featureBodyId('feat_b'),
          },
        ],
        [bodyFor('feat_a'), bodyFor('feat_b')],
      ),
      [{ type: 'history/set-end', featureId: 'feat_a' }],
    ).superObjects[0]!;
    expect(publishedObjects(rolledBack).bodies.map((body) => body.id)).toEqual([
      featureBodyId('feat_a'),
    ]);
  });

  it('honours the keep flags of a boolean', () => {
    const boolean: Feature = {
      id: 'feat_bool',
      name: 'Cut',
      suppressed: false,
      type: 'boolean',
      op: 'subtract',
      bodyIds: [featureBodyId('feat_a'), featureBodyId('feat_b')],
      toolIds: [featureBodyId('feat_c')],
      keepBodies: false,
      keepTools: false,
    };
    const model = modelWith(
      [box('feat_a'), box('feat_b'), box('feat_c'), boolean],
      [bodyFor('feat_a'), bodyFor('feat_b'), bodyFor('feat_c')],
    );
    expect(publishedObjects(model).bodies.map((body) => body.id)).toEqual([
      featureBodyId('feat_a'),
    ]);
  });

  it('publishes visible meshes separately from solid bodies', () => {
    const mesh: Feature = {
      id: 'feat_mesh',
      name: 'Mesh',
      suppressed: false,
      type: 'import-mesh',
      assetId: 'asset_1',
      format: 'stl',
      unit: 'mm',
      transform,
      scale: 1,
    };
    const model = modelWith([mesh], [bodyFor('feat_mesh', 'mesh')]);
    const published = publishedObjects(model);
    expect(published.bodies).toEqual([]);
    expect(published.meshes.map((body) => body.id)).toEqual([featureBodyId('feat_mesh')]);
  });

  it('ignores a suppressed operation', () => {
    const suppressed = { ...box('feat_a'), suppressed: true };
    const model = modelWith([suppressed], [bodyFor('feat_a')]);
    expect(publishedObjects(model).bodies).toEqual([]);
  });
});

describe('component schema', () => {
  it('stores a component and its instance through the project schema', () => {
    const { project } = projectWithComponent();
    const parsed = parseProject(JSON.parse(JSON.stringify(project)));
    expect(parsed.schemaVersion).toBe(12);
    const component = parsed.superObjects.find((candidate) => candidate.type === 'component')!;
    expect(component.parameters).toEqual([]);
    expect(component.presets).toEqual([]);
    const feature = activeModel(parsed).features[0] as ComponentInstanceFeature;
    expect(feature.type).toBe('component');
    expect(feature.transform.scale).toBe(1);
    // A model carries no empty form of its own.
    expect('parameters' in activeModel(parsed)).toBe(false);
  });

  it('reads a parameter of an older component as millimetres', () => {
    const component = createComponent('Old');
    component.parameters = [
      { id: 'param_w', name: 'w', title: 'Width', type: 'number', default: '10' },
      { id: 'param_grade', name: 'grade', title: 'Grade', type: 'string', default: 'A' },
    ];
    const project = applyCommand(createProject('Old'), { type: 'model/add', model: component });
    const parsed = parseProject({ ...project, schemaVersion: 11 });
    const parameters = parsed.superObjects.find(
      (superObject) => superObject.type === 'component',
    )!.parameters!;
    expect(parameters.map((parameter) => parameter.unit)).toEqual(['mm', 'none']);
  });

  it('reads a version 10 project as the current version', () => {
    const project = createProject('Old', 'Model');
    const parsed = parseProject({ ...project, schemaVersion: 10 });
    expect(parsed.schemaVersion).toBe(12);
    expect(parsed.superObjects.every((superObject) => superObject.type === 'model')).toBe(true);
  });
});

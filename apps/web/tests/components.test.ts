import {
  activeModel,
  applyCommands,
  componentBodyId,
  componentById,
  createComponentParameter,
  createProject,
  featureBodyId,
  sketchObjectId,
  type ComponentInstanceFeature,
  type Project,
} from '@icancad/model';
import { beforeEach, describe, expect, it } from 'vitest';
import { instanceSketchObjects } from '../src/component/instances';
import { rebuildInputKey } from '../src/kernel/buildInput';
import { useDocumentStore } from '../src/stores/documentStore';
import { type ComponentVariants } from '../src/stores/formulaStore';
import { useUiStore } from '../src/stores/uiStore';

function reset(): void {
  useUiStore.setState({
    activeSketchId: null,
    toast: null,
    modelDeleteRequest: null,
    componentConvertRequest: null,
    componentPresets: {},
  });
  useDocumentStore.getState().hydrate(createProject('Test', 'Model'));
}

function instanceOf(project: Project, modelId?: string): ComponentInstanceFeature {
  const model = modelId
    ? project.superObjects.find((candidate) => candidate.id === modelId)!
    : activeModel(project);
  return model.features.find(
    (feature): feature is ComponentInstanceFeature => feature.type === 'component',
  )!;
}

/** A project whose active model is a box, converted into a placed instance. */
function convertedProject(): Project {
  const store = useDocumentStore.getState();
  store.addPrimitiveBox('Box');
  const modelId = activeModel(useDocumentStore.getState().project).id;
  useDocumentStore.getState().convertModelToComponent(modelId, 'Component');
  return useDocumentStore.getState().project;
}

describe('components in the document store', () => {
  beforeEach(reset);

  it('adds an empty component and makes it active', () => {
    const id = useDocumentStore.getState().addComponent('Component');
    expect(id).toBeTruthy();
    const project = useDocumentStore.getState().project;
    const component = componentById(project, id!);
    expect(component?.type).toBe('component');
    expect(component?.parameters).toEqual([]);
    expect(project.activeSuperObjectId).toBe(id);
    expect(activeModel(project).features).toEqual([]);
  });

  it('converts the model into a component with an instance in a new model', () => {
    const project = convertedProject();
    expect(project.superObjects).toHaveLength(2);
    const component = project.superObjects.find((candidate) => candidate.type === 'component')!;
    expect(component.features).toHaveLength(1);
    expect(component.name).toBe('Component Model');
    const instance = instanceOf(project);
    expect(instance.componentId).toBe(component.id);
    expect(activeModel(project).name).toBe('Model');
    expect(activeModel(project).id).not.toBe(component.id);
  });

  it('places an instance from the primitives menu action', () => {
    const componentId = useDocumentStore.getState().addComponent('Bracket')!;
    const modelId = useDocumentStore.getState().addModel('Model')!;
    expect(modelId).toBeTruthy();
    const instanceId = useDocumentStore.getState().addComponentInstance(componentId);
    expect(instanceId).toBeTruthy();
    const feature = instanceOf(useDocumentStore.getState().project, modelId);
    expect(feature.id).toBe(instanceId);
    expect(feature.name).toBe('Bracket');
    expect(useDocumentStore.getState().selection).toEqual([{ kind: 'feature', id: instanceId }]);
  });

  it('keeps instance parameter overrides and clears them back to the default', () => {
    const project = convertedProject();
    const component = project.superObjects.find((candidate) => candidate.type === 'component')!;
    const parameter = createComponentParameter('width', 'Ширина', 'number', '20');
    useDocumentStore.getState().addComponentParameter(component.id, parameter);
    const instance = instanceOf(useDocumentStore.getState().project);
    useDocumentStore
      .getState()
      .setInstanceParameter(instance.id, parameter.id, { formula: 'width * 2' });
    let feature = instanceOf(useDocumentStore.getState().project);
    expect(feature.parameters).toEqual({ [parameter.id]: { formula: 'width * 2' } });
    useDocumentStore.getState().setInstanceParameter(instance.id, parameter.id, null);
    feature = instanceOf(useDocumentStore.getState().project);
    expect(feature.parameters).toEqual({});
  });

  it('edits the form of the component and drops a removed parameter everywhere', () => {
    const project = convertedProject();
    const component = project.superObjects.find((candidate) => candidate.type === 'component')!;
    const parameter = createComponentParameter('width', 'Ширина', 'number', '20');
    useDocumentStore.getState().addComponentParameter(component.id, parameter);
    const instance = instanceOf(useDocumentStore.getState().project);
    useDocumentStore.getState().setInstanceParameter(instance.id, parameter.id, 30);
    expect(
      componentById(useDocumentStore.getState().project, component.id)?.parameters,
    ).toHaveLength(1);

    useDocumentStore.getState().updateComponentParameter(component.id, parameter.id, {
      default: '40',
    });
    expect(
      componentById(useDocumentStore.getState().project, component.id)?.parameters?.[0]?.default,
    ).toBe('40');

    useDocumentStore.getState().removeComponentParameter(component.id, parameter.id);
    expect(componentById(useDocumentStore.getState().project, component.id)?.parameters).toEqual(
      [],
    );
    expect(instanceOf(useDocumentStore.getState().project).parameters).toEqual({});
  });

  it('keeps preview presets on the component, not in the document view', () => {
    const project = convertedProject();
    const component = project.superObjects.find((candidate) => candidate.type === 'component')!;
    const parameter = createComponentParameter('width', 'Ширина', 'number', '20');
    useDocumentStore.getState().addComponentParameter(component.id, parameter);
    useDocumentStore
      .getState()
      .addComponentPreset(component.id, { id: 'preset_1', name: 'Wide', values: {} });
    useDocumentStore.getState().updateComponentPreset(component.id, 'preset_1', {
      values: { [parameter.id]: '30' },
    });
    expect(
      componentById(useDocumentStore.getState().project, component.id)?.presets?.[0]?.values,
    ).toEqual({ [parameter.id]: '30' });
    useDocumentStore.getState().removeComponentPreset(component.id, 'preset_1');
    expect(componentById(useDocumentStore.getState().project, component.id)?.presets).toEqual([]);
  });

  it('refuses to delete a component an instance uses', () => {
    const project = convertedProject();
    const component = project.superObjects.find((candidate) => candidate.type === 'component')!;
    useDocumentStore.getState().deleteModel(component.id);
    expect(useUiStore.getState().toast?.key).toBe('errors.COMPONENT_IN_USE');
    expect(
      useDocumentStore
        .getState()
        .project.superObjects.some((candidate) => candidate.id === component.id),
    ).toBe(true);
  });

  it('turns an unused component back into a model and drops its form', () => {
    const componentId = useDocumentStore.getState().addComponent('Bracket')!;
    const parameter = createComponentParameter('width', 'Ширина', 'number', '20');
    useDocumentStore.getState().addComponentParameter(componentId, parameter);
    useUiStore.getState().setComponentPreset(componentId, 'preset_1');

    expect(useDocumentStore.getState().convertComponentToModel(componentId)).toBe(true);
    const model = useDocumentStore
      .getState()
      .project.superObjects.find((candidate) => candidate.id === componentId)!;
    expect(model.type).toBe('model');
    expect(model.parameters).toBeUndefined();
    expect(model.presets).toBeUndefined();
    expect(useUiStore.getState().componentPresets[componentId]).toBeNull();
  });

  it('refuses to turn a component an instance uses into a model', () => {
    const project = convertedProject();
    const component = project.superObjects.find((candidate) => candidate.type === 'component')!;
    expect(useDocumentStore.getState().convertComponentToModel(component.id)).toBe(false);
    expect(useUiStore.getState().toast?.key).toBe('errors.COMPONENT_IN_USE');
    expect(componentById(useDocumentStore.getState().project, component.id)?.type).toBe(
      'component',
    );
  });
});

describe('instance objects', () => {
  beforeEach(reset);

  function withSketchComponent(): Project {
    const componentId = useDocumentStore.getState().addComponent('Bracket')!;
    const project = applyCommands(useDocumentStore.getState().project, [
      {
        type: 'feature/add',
        feature: {
          id: 'feat_sketch',
          name: 'Profile',
          suppressed: false,
          type: 'sketch',
          plane: { type: 'datum', plane: 'XY', offset: 0 },
          entities: [
            { id: 'line_1', type: 'line', construction: false, x1: 0, y1: 0, x2: 10, y2: 0 },
          ],
          constraints: [],
          references: [],
        },
      },
    ]);
    useDocumentStore.getState().hydrate(project);
    useDocumentStore.getState().addModel('Model');
    useDocumentStore.getState().addComponentInstance(componentId);
    return useDocumentStore.getState().project;
  }

  it('lists a published sketch as an object of the model, not an operation', () => {
    const project = withSketchComponent();
    const model = activeModel(project);
    const instance = instanceOf(project);
    const objects = instanceSketchObjects(project, model);
    expect(objects).toHaveLength(1);
    expect(objects[0]?.id).toBe(`${instance.id}:sketch-feat_sketch`);
    expect(objects[0]?.name).toBe(`${instance.name} / Profile`);
    expect(model.features.some((feature) => feature.id === objects[0]?.id)).toBe(false);
  });

  it('leaves a hidden sketch inside the component', () => {
    withSketchComponent();
    const component = useDocumentStore
      .getState()
      .project.superObjects.find((candidate) => candidate.type === 'component')!;
    const modelId = activeModel(useDocumentStore.getState().project).id;
    // The eye in the component editor is the publication control.
    useDocumentStore.getState().setActiveModel(component.id);
    useDocumentStore
      .getState()
      .setObjectsVisible([{ objectId: sketchObjectId('feat_sketch'), visible: false }]);
    const project = useDocumentStore.getState().project;
    const model = project.superObjects.find((candidate) => candidate.id === modelId)!;
    expect(instanceSketchObjects(project, model)).toEqual([]);
    expect(
      project.superObjects
        .find((candidate) => candidate.id === component.id)!
        .features.some((feature) => feature.id === 'feat_sketch'),
    ).toBe(true);
  });

  it('keeps an inserted mesh a mesh object', () => {
    const componentId = useDocumentStore.getState().addComponent('Mesh part')!;
    useDocumentStore.getState().addImportedMesh('Mesh', 'feat_mesh', 'stl');
    useDocumentStore.getState().addModel('Model');
    const instanceId = useDocumentStore.getState().addComponentInstance(componentId)!;
    const copyId = componentBodyId(instanceId, featureBodyId('feat_mesh'));
    useDocumentStore.getState().syncCreatedBodies(new Map([[instanceId, [copyId]]]));
    const next = useDocumentStore.getState().project;
    const body = activeModel(next).bodies.find((candidate) => candidate.id === copyId);
    expect(body?.kind).toBe('mesh');
  });

  it('names an inserted body after the component body and colours it', () => {
    const project = convertedProject();
    const instance = instanceOf(project);
    const component = project.superObjects.find((candidate) => candidate.type === 'component')!;
    const innerBodyId = featureBodyId(component.features[0]!.id);
    const copyId = componentBodyId(instance.id, innerBodyId);
    useDocumentStore.getState().syncCreatedBodies(new Map([[instance.id, [copyId]]]));
    const next = useDocumentStore.getState().project;
    const metadata = activeModel(next).metadata[copyId];
    expect(metadata?.name).toBe(instance.name);
    expect(metadata?.color).toBeTruthy();
  });
});

describe('component build input', () => {
  it('makes a changed component a new build input', () => {
    const model = activeModel(createProject('Key')) as never;
    const base: Parameters<typeof rebuildInputKey>[0] = {
      modelId: 'model',
      model,
      historyEnd: null,
      editingFeatureId: null,
      expressionErrors: [],
      drivenSketches: [],
    };
    const variants: ComponentVariants = {
      stamp: 'one',
      variants: {
        'comp_1:[]': {
          model,
          drivenSketches: [],
          errorFeatureIds: [],
        },
      },
    };
    const first = rebuildInputKey({ ...base, components: variants });
    const second = rebuildInputKey({
      ...base,
      components: { ...variants, stamp: 'two' },
    });
    expect(first).not.toBe(second);
  });
});

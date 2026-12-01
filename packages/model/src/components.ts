import { isFormula, type ComponentParameterValue, type ParamValue } from './types';
import { objectVisible, resolveBody, sketchObjectId, type BodyObject } from './project';
import { variableNameProblem } from './variables';
import type {
  Component,
  ComponentInstanceFeature,
  ComponentParameter,
  ComponentPreset,
  Model,
  Project,
  Resolved,
  SketchFeature,
} from './types';

export type ComponentIssueCode =
  'UNKNOWN_COMPONENT' | 'COMPONENT_CYCLE' | 'UNKNOWN_PARAMETER' | 'COMPONENT_PARAMETER_CONFLICT';

export interface ComponentIssue {
  code: ComponentIssueCode;
  message: string;
  componentId?: string;
  featureId?: string;
  /** Set when one parameter of the form is what the issue is about. */
  parameterId?: string;
  /** Set when one preset of the form is what the issue is about. */
  presetId?: string;
}

export function projectComponents(project: Project): Component[] {
  return project.superObjects.filter(
    (superObject): superObject is Component => superObject.type === 'component',
  );
}

export function componentById(project: Project, componentId: string): Component | undefined {
  return projectComponents(project).find((component) => component.id === componentId);
}

/** One instance, with the super-object that holds it. */
export interface ComponentInstanceRef {
  model: Model;
  feature: ComponentInstanceFeature;
}

export function componentInstances(project: Project): ComponentInstanceRef[] {
  return project.superObjects.flatMap((model) =>
    model.features
      .filter((feature): feature is ComponentInstanceFeature => feature.type === 'component')
      .map((feature) => ({ model, feature })),
  );
}

/** The super-objects that would lose objects if a component disappeared. */
export function componentUsage(project: Project, componentId: string): Model[] {
  return componentInstances(project)
    .filter((reference) => reference.feature.componentId === componentId)
    .map((reference) => reference.model);
}

/**
 * A component may hold instances of other components, never of itself: the
 * graph of component-to-component references has to stay acyclic for the
 * rebuild to terminate.
 */
function componentGraphIssues(
  project: Project,
  components: Map<string, Component>,
): ComponentIssue[] {
  const issues: ComponentIssue[] = [];
  const edges = new Map<string, string[]>();
  for (const reference of componentInstances(project)) {
    const { model, feature } = reference;
    const target = components.get(feature.componentId);
    if (!target) {
      issues.push({
        code: 'UNKNOWN_COMPONENT',
        message: `Instance ${feature.id} references unknown component ${feature.componentId}`,
        componentId: feature.componentId,
        featureId: feature.id,
      });
      continue;
    }
    // Only a component can close a loop: a model is never an instance target.
    if (model.type !== 'component') continue;
    const list = edges.get(model.id) ?? [];
    list.push(feature.componentId);
    edges.set(model.id, list);
  }

  const state = new Map<string, 'open' | 'done'>();
  const visit = (componentId: string, path: string[]): void => {
    if (state.get(componentId) === 'done') return;
    if (state.get(componentId) === 'open') {
      issues.push({
        code: 'COMPONENT_CYCLE',
        message: `Components form a cycle: ${[...path, componentId].join(' -> ')}`,
        componentId,
      });
      return;
    }
    state.set(componentId, 'open');
    for (const next of edges.get(componentId) ?? []) visit(next, [...path, componentId]);
    state.set(componentId, 'done');
  };
  for (const component of components.values()) visit(component.id, []);
  return issues;
}

/**
 * Names a parameter must not take: they are read as values of the component.
 * An empty name is a parameter still being written, so it breaks nothing.
 */
function parameterNameIssue(
  project: Project,
  component: Component,
  parameter: ComponentParameter,
  index: number,
): string | null {
  const name = parameter.name.trim();
  if (name === '') return null;
  const problem = variableNameProblem(name);
  if (problem === 'INVALID') return `Invalid parameter name: ${name}`;
  if (problem === 'RESERVED') return `Reserved parameter name: ${name}`;
  const duplicate = component.parameters!.some(
    (candidate, other) => other !== index && candidate.name.trim() === name,
  );
  if (duplicate) return `Duplicate parameter name: ${name}`;
  const conflict =
    project.variables.some((variable) => variable.name === name) ||
    component.variables.some((variable) => variable.name === name);
  if (conflict) return `The parameter ${name} shadows another name`;
  return null;
}

function parameterIssues(project: Project, component: Component): ComponentIssue[] {
  const issues: ComponentIssue[] = [];
  const source = component.parameters ?? [];
  const seen = new Set<string>();
  source.forEach((parameter, index) => {
    const message = parameterNameIssue(project, component, parameter, index);
    if (message) {
      issues.push({
        code: 'COMPONENT_PARAMETER_CONFLICT',
        message,
        componentId: component.id,
        parameterId: parameter.id,
      });
    }
    const name = parameter.name.trim();
    if (name !== '' && seen.has(name)) {
      issues.push({
        code: 'COMPONENT_PARAMETER_CONFLICT',
        message: `Duplicate parameter name: ${name}`,
        componentId: component.id,
        parameterId: parameter.id,
      });
    }
    if (name !== '') seen.add(name);
  });
  for (const preset of component.presets ?? []) {
    for (const parameterId of Object.keys(preset.values)) {
      if (!source.some((parameter) => parameter.id === parameterId)) {
        issues.push({
          code: 'UNKNOWN_PARAMETER',
          message: `Preset ${preset.name} sets an unknown parameter ${parameterId}`,
          componentId: component.id,
          presetId: preset.id,
        });
      }
    }
  }
  return issues;
}

function instanceIssues(project: Project, components: Map<string, Component>): ComponentIssue[] {
  const issues: ComponentIssue[] = [];
  for (const { feature } of componentInstances(project)) {
    const component = components.get(feature.componentId);
    if (!component) continue;
    const known = new Set((component.parameters ?? []).map((parameter) => parameter.id));
    for (const parameterId of Object.keys(feature.parameters ?? {})) {
      if (known.has(parameterId)) continue;
      issues.push({
        code: 'UNKNOWN_PARAMETER',
        message: `Instance ${feature.id} sets an unknown parameter ${parameterId}`,
        componentId: component.id,
        featureId: feature.id,
      });
    }
  }
  return issues;
}

/** Everything the component layer promises a project: ids, names and no cycles. */
export function componentIssues(project: Project): ComponentIssue[] {
  const components = new Map(
    projectComponents(project).map((component) => [component.id, component]),
  );
  return [
    ...componentGraphIssues(project, components),
    ...[...components.values()].flatMap((component) => parameterIssues(project, component)),
    ...instanceIssues(project, components),
  ];
}

/** What an instance inserts: the objects of the component that are not hidden. */
export interface PublishedObjects {
  /** Solid B-rep bodies, in the order the component lists them. */
  bodies: BodyObject[];
  /** Imported meshes, which are objects too but never solid-body targets. */
  meshes: BodyObject[];
  /** Sketches kept visible, inserted as read-only objects of the model. */
  sketches: SketchFeature[];
}

/**
 * The objects a component publishes. Publication is visibility: the objects
 * that exist after all of its operations and are not hidden are what its
 * instances insert. The timeline cursor is the author's place in the history,
 * so it is ignored here — hiding an object is the one deliberate way to keep it
 * inside the component.
 */
export function publishedObjects(component: Model): PublishedObjects {
  const active = new Set(
    component.features.filter((feature) => !feature.suppressed).map((feature) => feature.id),
  );
  const removed = new Set<string>();
  for (const feature of component.features) {
    if (feature.suppressed) continue;
    if (feature.type === 'delete-body') {
      removed.add(feature.bodyId);
    } else if (feature.type === 'boolean') {
      if (!feature.keepBodies) {
        for (const bodyId of feature.bodyIds.slice(1)) removed.add(bodyId);
      }
      if (!feature.keepTools) {
        for (const bodyId of feature.toolIds) removed.add(bodyId);
      }
    }
  }

  const objects = component.bodies
    .filter(
      (body) =>
        active.has(body.createdBy) && !removed.has(body.id) && objectVisible(component, body.id),
    )
    .map((body) => resolveBody(component, body));
  const sketches = component.features.filter(
    (feature): feature is SketchFeature =>
      feature.type === 'sketch' &&
      !feature.suppressed &&
      objectVisible(component, sketchObjectId(feature.id)),
  );
  return {
    bodies: objects.filter((body) => body.kind === 'solid'),
    meshes: objects.filter((body) => body.kind === 'mesh'),
    sketches,
  };
}

/** A value of a parameter as the formula engine reads it. */
export interface ParameterSource {
  id: string;
  name: string;
  type: 'number' | 'string';
  source: string;
  scope: 'project';
}

/** The text an override or a preset writes into a parameter. */
function parameterText(value: ComponentParameterValue): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
  if (isFormula(value)) return value.formula;
  return value;
}

/**
 * Parameters as variables for the engine: the preset (or the component's
 * defaults) first, then whatever the instance overrides. They are project-scope
 * values, so the component's own variables and its operation formulas can read
 * them, and an override resolved in the model that holds the instance wins.
 */
export function parameterSources(
  component: Model,
  overrides: Readonly<Record<string, ComponentParameterValue>> = {},
  preset?: ComponentPreset | null,
): ParameterSource[] {
  return (component.parameters ?? [])
    .filter((parameter) => parameter.name.trim() !== '')
    .map((parameter) => {
      const override = overrides[parameter.id];
      const presetValue = preset?.values[parameter.id];
      const raw =
        override !== undefined
          ? parameterText(override)
          : presetValue !== undefined
            ? presetValue
            : parameter.default;
      // An empty field stands for zero on a number and for the empty text on a
      // string: a parameter may be created before its default is typed.
      const source = raw.trim() === '' ? (parameter.type === 'number' ? '0' : '') : raw;
      return {
        id: parameter.id,
        name: parameter.name,
        type: parameter.type,
        source,
        scope: 'project',
      };
    });
}

/**
 * Values one instance gives its parameters, by id. A resolved instance holds
 * numbers and strings; an expression an error kept unresolved is dropped, and
 * the parameter falls back to the component's default.
 */
export function instanceOverrides(
  feature: Resolved<ComponentInstanceFeature>,
): Record<string, number | string> {
  const result: Record<string, number | string> = {};
  for (const [id, value] of Object.entries(feature.parameters ?? {})) {
    if (typeof value === 'number' || typeof value === 'string') result[id] = value;
  }
  return result;
}

/**
 * What a resolved variant depends on besides the values of its parameters: the
 * whole component, without the folders of its strip, which are a view and never
 * a formula or build input (ADR 0032).
 */
export function componentFingerprint(component: Model): string {
  return JSON.stringify({ ...component, groups: undefined });
}

/**
 * Key of one resolved variant of a component: the same component with the same
 * parameter values is built once and copied into every instance that asks for
 * it.
 */
export function componentVariantKey(
  componentId: string,
  values: Readonly<Record<string, number | string>>,
): string {
  const entries = Object.entries(values).sort(([left], [right]) => left.localeCompare(right));
  return `${componentId}:${JSON.stringify(entries)}`;
}

/** Resolved values of the parameters, by parameter name, as the engine reported. */
export function parameterValuesByName(
  component: Component,
  values: Readonly<Record<string, number | string>>,
): Record<string, number | string> {
  const result: Record<string, number | string> = {};
  for (const parameter of component.parameters ?? []) {
    const value = values[parameter.id];
    if (value !== undefined && parameter.name.trim() !== '') result[parameter.name] = value;
  }
  return result;
}

/** The components one super-object inserts directly. */
function insertedComponentIds(model: Model): string[] {
  return model.features
    .filter((feature) => feature.type === 'component' && !feature.suppressed)
    .map((feature) => (feature as ComponentInstanceFeature).componentId);
}

/** True when one super-object reaches another through the components it inserts. */
export function componentReaches(
  project: Project,
  fromId: string,
  toId: string,
  seen: ReadonlySet<string> = new Set(),
): boolean {
  if (fromId === toId) return true;
  if (seen.has(fromId)) return false;
  const model = project.superObjects.find((superObject) => superObject.id === fromId);
  if (!model) return false;
  const guard = new Set(seen).add(fromId);
  return insertedComponentIds(model).some((componentId) =>
    componentReaches(project, componentId, toId, guard),
  );
}

/**
 * True when inserting a component into a super-object would close a loop: a
 * component may hold instances of other components, never of itself.
 */
export function componentWouldCycle(
  project: Project,
  targetId: string,
  componentId: string,
): boolean {
  return componentReaches(project, componentId, targetId);
}

/** A numeric parameter of an instance is a length or a plain number. */
export function instanceParameterPaths(
  feature: ComponentInstanceFeature,
): { path: string; value: ParamValue }[] {
  return Object.entries(feature.parameters ?? {}).flatMap(([id, value]) =>
    typeof value === 'number' || isFormula(value) ? [{ path: `parameters.${id}`, value }] : [],
  );
}

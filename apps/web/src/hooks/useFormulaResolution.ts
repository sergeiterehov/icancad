import type { ExpressionDiagnostic, FormulaResponse, VariableSource } from '@icancad/formula';
import {
  activeModel,
  applyResolvedValues,
  collectFormulas,
  componentFingerprint,
  componentVariantKey,
  featureParameterSpecs,
  instanceOverrides,
  normalizeParameter,
  parameterSources,
  projectComponents,
  type Component,
  type ComponentInstanceFeature,
  type Feature,
  type Model,
  type Resolved,
  type ResolvedFeature,
  type ResolvedModel,
} from '@icancad/model';
import { useEffect, useMemo, useRef } from 'react';
import { getFormulaEngine } from '../formula/client';
import { useDocumentStore } from '../stores/documentStore';
import {
  useFormulaStore,
  type ComponentSource,
  type ComponentVariant,
  type FormulaResolution,
} from '../stores/formulaStore';
import { useUiStore } from '../stores/uiStore';

const DEBOUNCE_MS = 80;
/** A resolved variant is reused while its component and values are the same. */
const VARIANT_CACHE_LIMIT = 64;

interface CachedResolution {
  valuesKey: string;
  resolved: ResolvedFeature;
}

/** Keeps feature identity while its formula values did not change. */
const featureMemo = new WeakMap<Feature, CachedResolution>();

interface ResolvedPass {
  model: ResolvedModel;
  errors: Record<string, Record<string, ExpressionDiagnostic>>;
  drivenSketches: Set<string>;
  variableValues: Record<string, number | string>;
  variableErrors: Record<string, ExpressionDiagnostic>;
}

function projectVariables(model: Pick<Model, 'variables'>): VariableSource[] {
  return model.variables.map((variable) => ({
    id: variable.id,
    name: variable.name,
    type: variable.type,
    source: variable.source,
    scope: 'model',
  }));
}

function expressionsOf(model: Model) {
  return model.features.flatMap((feature) => collectFormulas(feature, feature.id));
}

function emptyResponse(): FormulaResponse {
  return { variables: [], results: [], engine: { python: '', pyodide: '' } };
}

function resolvedPass(model: Model, response: FormulaResponse): ResolvedPass {
  const variableValues: Record<string, number | string> = {};
  const variableErrors: Record<string, ExpressionDiagnostic> = {};
  for (const variable of response.variables) {
    if (variable.error) variableErrors[variable.name] = variable.error;
    else if (variable.value !== undefined) variableValues[variable.name] = variable.value;
  }

  const errors: Record<string, Record<string, ExpressionDiagnostic>> = {};
  const drivenSketches = new Set<string>();
  const valuesByTarget = new Map<string, Record<string, number>>();
  for (const result of response.results) {
    if (result.error) {
      (errors[result.targetId] ??= {})[result.path] = result.error;
    } else if (typeof result.value === 'number') {
      if (result.path.startsWith('constraints.')) drivenSketches.add(result.targetId);
      const values = valuesByTarget.get(result.targetId) ?? {};
      values[result.path] = result.value;
      valuesByTarget.set(result.targetId, values);
    }
  }

  const resolvedFeatures = model.features.map((feature): ResolvedFeature => {
    const raw = valuesByTarget.get(feature.id);
    const featureErrors = errors[feature.id];
    const hasFormulas = collectFormulas(feature, feature.id).length > 0;
    if (!raw && !featureErrors && !hasFormulas) return feature as ResolvedFeature;

    const specs = new Map(featureParameterSpecs(feature).map((spec) => [spec.path, spec]));
    const values: Record<string, number> = {};
    for (const [path, value] of Object.entries(raw ?? {})) {
      const spec = specs.get(path);
      values[path] = spec ? normalizeParameter(spec, value) : value;
    }
    const valuesKey = JSON.stringify(values);
    const cached = featureMemo.get(feature);
    if (cached && cached.valuesKey === valuesKey) return cached.resolved;

    const resolved = applyResolvedValues(feature, values) as ResolvedFeature;
    featureMemo.set(feature, { valuesKey, resolved });
    return resolved;
  });

  return {
    model: { ...model, features: resolvedFeatures } as ResolvedModel,
    errors,
    drivenSketches,
    variableValues,
    variableErrors,
  };
}

/** Variants already resolved, keyed by the component and the values it was given. */
const variantCache = new Map<string, ComponentVariant>();
/** Project variables and parameters resolve into every variant. */
let variantSharedKey = '';

function instanceFeatures(model: ResolvedModel): Resolved<ComponentInstanceFeature>[] {
  return model.features.filter(
    (feature): feature is Resolved<ComponentInstanceFeature> => feature.type === 'component',
  );
}

function overridesOf(feature: Resolved<ComponentInstanceFeature>): Record<string, number | string> {
  return instanceOverrides(feature);
}

function variantCacheKey(
  component: Component,
  overrides: Readonly<Record<string, number | string>>,
): string {
  const values = Object.entries(overrides).sort(([left], [right]) => left.localeCompare(right));
  return `${componentFingerprint(component)}|${JSON.stringify(values)}`;
}

async function evaluateVariant(
  component: Component,
  overrides: Readonly<Record<string, number | string>>,
  projectVariablesSource: VariableSource[],
): Promise<ComponentVariant> {
  const shared = JSON.stringify(projectVariablesSource);
  if (shared !== variantSharedKey) {
    variantCache.clear();
    variantSharedKey = shared;
  }
  const cacheKey = variantCacheKey(component, overrides);
  const cached = variantCache.get(cacheKey);
  if (cached) return cached;

  const variables = [
    ...projectVariablesSource,
    ...parameterSources(component, overrides),
    ...projectVariables(component),
  ];
  const expressions = expressionsOf(component);
  const response =
    variables.length === 0 && expressions.length === 0
      ? emptyResponse()
      : await getFormulaEngine().evaluate({ variables, expressions });
  const pass = resolvedPass(component, response);
  const variant: ComponentVariant = {
    model: pass.model,
    drivenSketches: [...pass.drivenSketches],
    errorFeatureIds: Object.keys(pass.errors),
  };
  if (variantCache.size >= VARIANT_CACHE_LIMIT) variantCache.clear();
  variantCache.set(cacheKey, variant);
  return variant;
}

/**
 * Resolves every component the part uses, one variant per set of parameter
 * values. A variant of one component may hold an instance of another, so the
 * queue walks the resolved features instead of the document.
 */
async function collectVariants(
  componentList: Component[],
  root: ResolvedModel,
  projectVariablesSource: VariableSource[],
): Promise<Record<string, ComponentVariant>> {
  const byId = new Map(componentList.map((component) => [component.id, component]));
  const variants: Record<string, ComponentVariant> = {};
  const queue = instanceFeatures(root);
  const seen = new Set<string>();
  while (queue.length > 0) {
    const feature = queue.shift()!;
    const component = byId.get(feature.componentId);
    if (!component) continue;
    const overrides = overridesOf(feature);
    const key = componentVariantKey(component.id, overrides);
    if (seen.has(key)) continue;
    seen.add(key);
    const variant = await evaluateVariant(component, overrides, projectVariablesSource);
    variants[key] = variant;
    queue.push(...instanceFeatures(variant.model));
  }
  return variants;
}

function componentSources(component: Model): boolean {
  return (
    (component.parameters ?? []).length > 0 ||
    component.variables.length > 0 ||
    component.features.some((feature) => collectFormulas(feature, feature.id).length > 0)
  );
}

function usedComponentsCouldNeedEngine(project: Model[], active: Model): boolean {
  // Before the variants are resolved the tree of components is unknown, so a
  // project that has any component with sources waits for the engine. The
  // engine loads once per session anyway.
  return (
    project.some((component) => component.type === 'component' && componentSources(component)) ||
    (active.type === 'component' && componentSources(active))
  );
}

/**
 * Resolves the active super-object through the Python engine and every
 * component it uses through the same engine. The result is memoised by the
 * source text, and features whose values did not change keep their identity so
 * the rebuild cache keeps matching.
 */
export function useFormulaResolution(): void {
  const project = useDocumentStore((state) => state.project);
  const activeId = project.activeSuperObjectId;
  const active = useMemo(
    () =>
      project.superObjects.find((superObject) => superObject.id === activeId) ??
      activeModel(project),
    [project, activeId],
  );
  const status = useFormulaStore((state) => state.status);
  const presetId = useUiStore((state) =>
    active.type === 'component' ? (state.componentPresets[active.id] ?? null) : null,
  );
  const preset = useMemo(
    () =>
      active.type === 'component'
        ? ((active.presets ?? []).find((candidate) => candidate.id === presetId) ?? null)
        : null,
    [active, presetId],
  );

  const variables = useMemo(() => {
    const shared = project.variables.map((variable) => ({
      id: variable.id,
      name: variable.name,
      type: variable.type,
      source: variable.source,
      scope: 'project' as const,
    }));
    if (active.type === 'component') {
      return [
        ...shared,
        ...parameterSources(active, {}, preset),
        ...active.variables.map((variable) => ({
          id: variable.id,
          name: variable.name,
          type: variable.type,
          source: variable.source,
          scope: 'model' as const,
        })),
      ];
    }
    return [
      ...shared,
      ...active.variables.map((variable) => ({
        id: variable.id,
        name: variable.name,
        type: variable.type,
        source: variable.source,
        scope: 'model' as const,
      })),
    ];
  }, [project.variables, active, preset]);
  const expressions = useMemo(() => expressionsOf(active), [active]);
  const components = useMemo(() => projectComponents(project), [project.superObjects]);
  // A component is not an operation of this part, so its edits reach the build
  // through the stamp alone. Keeping the stamp per component lets the rebuild
  // start in front of the first instance of what changed.
  const componentSources = useMemo(() => {
    const sources: Record<string, ComponentSource> = {};
    for (const component of components) {
      sources[component.id] = {
        fingerprint: componentFingerprint(component),
        uses: component.features
          .filter((feature) => feature.type === 'component')
          .map((feature) => feature.componentId),
      };
    }
    return sources;
  }, [components]);
  const componentStamp = useMemo(
    () =>
      Object.entries(componentSources)
        .map(([id, source]) => `${id}=${source.fingerprint}`)
        .join('|'),
    [componentSources],
  );

  // The resolved model is the document with formulas replaced, so a literal
  // edit has to reach it too: the key covers the part itself, the components it
  // may use, and the preview preset. Folders are a view of the strip and never a
  // formula or build input (ADR 0032), so their membership and names are
  // dropped: grouping must not restart evaluation or the kernel.
  const inputKey = useMemo(
    () =>
      JSON.stringify(
        {
          part: { ...active, groups: undefined },
          variables,
          expressions,
          componentStamp,
        },
        (key, value) => (key === 'groupId' ? undefined : value),
      ),
    [active, variables, expressions, componentStamp],
  );
  // What the engine actually reads. Literal edits and sketch geometry change
  // the model but not this key, so their evaluation result is reused.
  const sourceKey = useMemo(
    () => JSON.stringify({ variables, expressions }),
    [variables, expressions],
  );
  const evaluated = useRef<{ key: string; response: FormulaResponse } | null>(null);

  useEffect(() => {
    const store = useFormulaStore.getState();
    if (store.resolution?.inputKey === inputKey) return;

    const sources =
      variables.length > 0 ||
      expressions.length > 0 ||
      usedComponentsCouldNeedEngine(components, active);
    if (sources && status !== 'ready') return;

    let cancelled = false;
    const publish = (response: FormulaResponse | null) => {
      if (cancelled) return;
      const pass = response
        ? resolvedPass(active, response)
        : resolvedPass(active, emptyResponse());
      void (async () => {
        let variants: Record<string, ComponentVariant>;
        try {
          variants = await collectVariants(
            components,
            pass.model,
            project.variables.map((variable) => ({
              id: variable.id,
              name: variable.name,
              type: variable.type,
              source: variable.source,
              scope: 'project' as const,
            })),
          );
        } catch (error) {
          if (!cancelled) {
            useFormulaStore
              .getState()
              .setError(error instanceof Error ? error.message : String(error));
          }
          return;
        }
        if (cancelled) return;
        const resolution: FormulaResolution = {
          model: pass.model,
          inputKey,
          variableValues: pass.variableValues,
          variableErrors: pass.variableErrors,
          errors: pass.errors,
          drivenSketches: pass.drivenSketches,
          components: { stamp: componentStamp, variants, sources: componentSources },
          revision: (useFormulaStore.getState().resolution?.revision ?? 0) + 1,
        };
        useFormulaStore.getState().setResolution(resolution);
      })();
    };

    if (!sources) {
      publish(null);
      return;
    }

    const cached = evaluated.current;
    if (cached?.key === sourceKey) {
      publish(cached.response);
      return;
    }

    let activeHandle = true;
    store.setPending(inputKey);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const response = await getFormulaEngine().evaluate({ variables, expressions });
          activeHandle = false;
          if (cancelled) return;
          evaluated.current = { key: sourceKey, response };
          publish(response);
        } catch (error) {
          if (cancelled || !activeHandle) return;
          useFormulaStore
            .getState()
            .setError(error instanceof Error ? error.message : String(error));
        }
      })();
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    inputKey,
    sourceKey,
    status,
    active,
    variables,
    expressions,
    components,
    componentSources,
    componentStamp,
  ]);
}

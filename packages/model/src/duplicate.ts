import { createId } from './ids';
import type {
  ArrayDirection,
  BodyRef,
  Component,
  Feature,
  FeatureGroup,
  Model,
  RevolveAxis,
  SketchConstraint,
  SketchEntity,
  SketchFeature,
  SketchProjection,
  SketchReference,
  SuperObject,
  Variable,
} from './types';

/** Old id -> new id, for every kind of object a super-object owns. */
type IdMap = Map<string, string>;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function remap(map: IdMap, id: string | undefined): string | undefined {
  if (id === undefined) return undefined;
  return map.get(id) ?? id;
}

/**
 * Remaps an id that carries a feature in its scope. Objects are named after the
 * operation that made them (`<featureId>:solid-0`, `sketch:<featureId>`, an
 * instance's `<instanceId>:part-<inner>`), so changing the operation id has to
 * carry its objects with it.
 */
function remapScoped(features: IdMap, id: string): string {
  if (id.startsWith('sketch:')) {
    const featureId = id.slice('sketch:'.length);
    return `sketch:${features.get(featureId) ?? featureId}`;
  }
  for (const [oldId, newId] of features) {
    if (id.startsWith(`${oldId}:`)) return `${newId}${id.slice(oldId.length)}`;
  }
  return id;
}

function remapRevolveAxis(axis: RevolveAxis, body: IdMap, sketch: IdMap, entity: IdMap): RevolveAxis {
  if (axis.kind === 'body-edge') return { ...axis, bodyId: body.get(axis.bodyId) ?? axis.bodyId };
  if (axis.kind === 'sketch-edge') {
    return {
      ...axis,
      sketchId: sketch.get(axis.sketchId) ?? axis.sketchId,
      entityId: entity.get(axis.entityId) ?? axis.entityId,
    };
  }
  return axis;
}

function remapDirections(
  directions: ArrayDirection[],
  body: IdMap,
  sketch: IdMap,
  entity: IdMap,
): ArrayDirection[] {
  return directions.map((direction) => {
    if (direction.kind !== 'rotation' && direction.kind !== 'path') return direction;
    if (direction.kind === 'rotation') {
      const axis = direction.axis;
      if (axis.kind === 'face') {
        return { ...direction, axis: { ...axis, bodyId: body.get(axis.bodyId) ?? axis.bodyId } };
      }
      if (axis.kind === 'sketch-face') {
        return {
          ...direction,
          axis: { ...axis, sketchId: sketch.get(axis.sketchId) ?? axis.sketchId },
        };
      }
      return direction;
    }
    return {
      ...direction,
      paths: direction.paths.map((path) =>
        path.kind === 'body-edge'
          ? { ...path, bodyId: body.get(path.bodyId) ?? path.bodyId }
          : {
              ...path,
              sketchId: sketch.get(path.sketchId) ?? path.sketchId,
              entityId: entity.get(path.entityId) ?? path.entityId,
            },
      ),
    };
  });
}

/** The object order key of an extrude: `s:<sketchId>#<region>` or `b:<faceName>`. */
function remapOrderKey(key: string, sketch: IdMap): string {
  if (!key.startsWith('s:')) return key;
  const rest = key.slice('s:'.length);
  const split = rest.indexOf('#');
  const sketchId = split === -1 ? rest : rest.slice(0, split);
  const next = sketch.get(sketchId);
  return next ? `s:${next}${split === -1 ? '' : rest.slice(split)}` : key;
}

interface Maps {
  features: IdMap;
  groups: IdMap;
  entities: IdMap;
  constraints: IdMap;
  references: IdMap;
  projections: IdMap;
  bodies: IdMap;
  parameters: IdMap;
  presets: IdMap;
}

function remapSketch(
  feature: SketchFeature,
  maps: Maps,
  bodyOf: (id: string | undefined) => string | undefined,
): SketchFeature {
  const entities: SketchEntity[] = feature.entities.map((entity) => ({
    ...entity,
    id: maps.entities.get(entity.id) ?? entity.id,
  }));
  const constraints: SketchConstraint[] = feature.constraints.map((constraint) => ({
    ...constraint,
    id: maps.constraints.get(constraint.id) ?? constraint.id,
    refs: constraint.refs.map((ref) => ({
      ...ref,
      entityId: maps.entities.get(ref.entityId) ?? ref.entityId,
    })),
  }));
  const references: SketchReference[] = feature.references.map((reference) => ({
    ...reference,
    id: maps.references.get(reference.id) ?? reference.id,
    entityId: maps.entities.get(reference.entityId) ?? reference.entityId,
  }));
  const projections = feature.projections?.map((projection): SketchProjection => {
    const source =
      projection.source.kind === 'sketch'
        ? {
            ...projection.source,
            sketchId: maps.features.get(projection.source.sketchId) ?? projection.source.sketchId,
            name: maps.entities.get(projection.source.name) ?? projection.source.name,
          }
        : { ...projection.source, bodyId: maps.bodies.get(projection.source.bodyId) ?? projection.source.bodyId };
    return {
      ...projection,
      id: maps.projections.get(projection.id) ?? projection.id,
      entityId: maps.entities.get(projection.entityId) ?? projection.entityId,
      source,
    };
  });
  const plane =
    feature.plane.type === 'face' && feature.plane.bodyId !== undefined
      ? { ...feature.plane, bodyId: bodyOf(feature.plane.bodyId) ?? feature.plane.bodyId }
      : feature.plane;
  return { ...feature, plane, entities, constraints, references, ...(projections ? { projections } : {}) };
}

function remapFeature(feature: Feature, maps: Maps): Feature {
  const bodyOf = (id: string | undefined) => remap(maps.bodies, id);
  const sketchOf = (id: string | undefined) => remap(maps.features, id);
  switch (feature.type) {
    case 'sketch':
      return remapSketch(feature, maps, bodyOf);
    case 'extrude':
      return {
        ...feature,
        sketchId: sketchOf(feature.sketchId),
        bodyIds: feature.bodyIds.map((id) => bodyOf(id) ?? id),
        faceRefs: feature.faceRefs.map((ref) => ({ ...ref, bodyId: bodyOf(ref.bodyId) ?? ref.bodyId })),
        objectOrder: feature.objectOrder.map((key) => remapOrderKey(key, maps.features)),
        ...(feature.toBody
          ? { toBody: { ...feature.toBody, bodyId: bodyOf(feature.toBody.bodyId) } }
          : {}),
        ...(feature.revolve
          ? {
              revolve: {
                ...feature.revolve,
                axis: remapRevolveAxis(
                  feature.revolve.axis,
                  maps.bodies,
                  maps.features,
                  maps.entities,
                ),
              },
            }
          : {}),
      };
    case 'shell':
      return {
        ...feature,
        bodyIds: feature.bodyIds.map((id) => bodyOf(id) ?? id),
        removeFaces: feature.removeFaces.map((ref) => ({ ...ref, bodyId: bodyOf(ref.bodyId) ?? ref.bodyId })),
      };
    case 'hole':
      return {
        ...feature,
        bodyId: bodyOf(feature.bodyId) ?? feature.bodyId,
        faceRef: { ...feature.faceRef, bodyId: bodyOf(feature.faceRef.bodyId) ?? feature.faceRef.bodyId },
      };
    case 'rib':
      return {
        ...feature,
        bodyId: bodyOf(feature.bodyId) ?? feature.bodyId,
        sketchId: sketchOf(feature.sketchId) ?? feature.sketchId,
      };
    case 'edge-treatment':
      return {
        ...feature,
        faceRefs: feature.faceRefs.map((ref) => ({ ...ref, bodyId: bodyOf(ref.bodyId) ?? ref.bodyId })),
        edgeRefs: feature.edgeRefs.map((ref) => ({ ...ref, bodyId: bodyOf(ref.bodyId) ?? ref.bodyId })),
      };
    case 'thread':
      return {
        ...feature,
        faceRefs: feature.faceRefs.map((ref) => ({ ...ref, bodyId: bodyOf(ref.bodyId) ?? ref.bodyId })),
      };
    case 'boolean':
      return {
        ...feature,
        bodyIds: feature.bodyIds.map((id) => bodyOf(id) ?? id),
        toolIds: feature.toolIds.map((id) => bodyOf(id) ?? id),
      };
    case 'delete-body':
      return { ...feature, bodyId: bodyOf(feature.bodyId) ?? feature.bodyId };
    case 'transform':
      return {
        ...feature,
        bodyIds: feature.bodyIds.map((id) => bodyOf(id) ?? id),
        sketchIds: feature.sketchIds.map((id) => sketchOf(id) ?? id),
      };
    case 'array':
      return {
        ...feature,
        bodyIds: feature.bodyIds.map((id) => bodyOf(id) ?? id),
        featureIds: feature.featureIds.map((id) => sketchOf(id) ?? id),
        directions: remapDirections(feature.directions, maps.bodies, maps.features, maps.entities),
      };
    case 'convert-to-solid':
      return { ...feature, sourceBodyId: bodyOf(feature.sourceBodyId) ?? feature.sourceBodyId };
    // A component instance points at another super-object, which the copy does
    // not own: the reference stays as it is, like an asset id.
    case 'component':
    case 'primitive':
    case 'import-mesh':
    case 'import-step':
      return feature;
  }
}

function remapComponentForm(component: Component, maps: Maps): Component {
  return {
    ...component,
    parameters: component.parameters.map((parameter) => ({
      ...parameter,
      id: maps.parameters.get(parameter.id) ?? parameter.id,
    })),
    presets: component.presets.map((preset) => ({
      ...preset,
      id: maps.presets.get(preset.id) ?? preset.id,
      values: Object.fromEntries(
        Object.entries(preset.values).map(([parameterId, text]) => [
          maps.parameters.get(parameterId) ?? parameterId,
          text,
        ]),
      ),
    })),
  };
}

/**
 * A copy of a super-object with nothing shared: every id it owns is fresh, every
 * reference inside it follows its object, and every reference out of it — a
 * component it uses, an importing asset, a persistent topology name — stays as
 * it was (ADR 0007). The copy is not added to a project here: the caller names
 * it and puts it in.
 */
export function duplicateSuperObject(model: SuperObject): SuperObject {
  const copy = clone(model);

  const features: IdMap = new Map(copy.features.map((feature) => [feature.id, createId('feature')]));
  const groups: IdMap = new Map(copy.groups.map((group) => [group.id, createId('group')]));
  const entities: IdMap = new Map();
  const constraints: IdMap = new Map();
  const references: IdMap = new Map();
  const projections: IdMap = new Map();
  for (const feature of copy.features) {
    if (feature.type !== 'sketch') continue;
    for (const entity of feature.entities) entities.set(entity.id, createId('entity'));
    for (const constraint of feature.constraints) constraints.set(constraint.id, createId('constraint'));
    for (const reference of feature.references) references.set(reference.id, createId('ref'));
    for (const projection of feature.projections ?? []) projections.set(projection.id, createId('projection'));
  }
  const bodies: IdMap = new Map();
  for (const body of copy.bodies) {
    const creator = features.get(body.createdBy) ?? body.createdBy;
    bodies.set(
      body.id,
      body.id.startsWith(body.createdBy) ? `${creator}${body.id.slice(body.createdBy.length)}` : createId('body'),
    );
  }
  const parameters: IdMap = new Map(
    (copy.type === 'component' ? (copy.parameters ?? []) : []).map((parameter) => [
      parameter.id,
      createId('param'),
    ]),
  );
  const presets: IdMap = new Map(
    (copy.type === 'component' ? (copy.presets ?? []) : []).map((preset) => [
      preset.id,
      createId('preset'),
    ]),
  );
  const maps: Maps = {
    features,
    groups,
    entities,
    constraints,
    references,
    projections,
    bodies,
    parameters,
    presets,
  };

  const nextBodies: BodyRef[] = copy.bodies.map((body) => ({
    ...body,
    id: maps.bodies.get(body.id) ?? body.id,
    createdBy: features.get(body.createdBy) ?? body.createdBy,
  }));

  const metadata: Model['metadata'] = {};
  for (const [objectId, fields] of Object.entries(copy.metadata)) {
    metadata[remapScoped(features, objectId)] = fields;
  }

  const variables: Variable[] = copy.variables.map((variable) => ({
    ...variable,
    id: createId('variable'),
  }));

  const nextGroups: FeatureGroup[] = copy.groups.map((group) => ({
    ...group,
    id: groups.get(group.id) ?? group.id,
    parentId: group.parentId === null ? null : (groups.get(group.parentId) ?? group.parentId),
  }));

  const result: SuperObject = {
    ...copy,
    type: model.type,
    id: createId(model.type === 'component' ? 'component' : 'model'),
    features: copy.features.map((feature) => {
      const remapped = remapFeature(feature, maps);
      return {
        ...remapped,
        id: features.get(feature.id) ?? feature.id,
        ...(remapped.groupId
          ? { groupId: groups.get(remapped.groupId) ?? remapped.groupId }
          : {}),
      };
    }),
    bodies: nextBodies,
    metadata,
    variables,
    groups: nextGroups,
    historyEnd:
      copy.historyEnd === null ? null : (features.get(copy.historyEnd) ?? copy.historyEnd),
    view: {
      ...copy.view,
      sectionPlanes: copy.view.sectionPlanes.map((plane) => ({
        ...plane,
        id: createId('section'),
        ...(plane.face
          ? { face: { ...plane.face, bodyId: maps.bodies.get(plane.face.bodyId) ?? plane.face.bodyId } }
          : {}),
      })),
    },
  };

  return result.type === 'component' ? remapComponentForm(result as Component, maps) : result;
}

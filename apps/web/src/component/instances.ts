import {
  componentById,
  componentSketchObjectId,
  objectVisible,
  sketchObjectId,
  type Model,
  type Project,
  type SketchFeature,
} from '@icancad/model';

/** A sketch an instance inserted: an object of the model, not an operation. */
export interface InstanceSketchObject {
  id: string;
  /** Name shown in the tree: the instance and the sketch inside it. */
  name: string;
  /** The record the drawing and picking code reads; it is never a feature. */
  feature: SketchFeature;
  instanceId: string;
}

/**
 * The sketch objects every instance of the model inserts. Publication is
 * visibility on the component side, so this list follows the component as the
 * author left it; the geometry itself is published by the rebuild, keyed by the
 * same ids.
 */
interface InnerSketch {
  /** Id inside the component, already qualified by the instances on the way. */
  id: string;
  name: string;
  sketch: SketchFeature;
}

/** The sketches a component offers, walking the instances of components it holds. */
function sketchObjectsOf(project: Project, model: Model, seen: ReadonlySet<string>): InnerSketch[] {
  if (seen.has(model.id)) return [];
  const guard = new Set(seen).add(model.id);
  const result: InnerSketch[] = [];
  for (const feature of model.features) {
    if (feature.suppressed) continue;
    if (feature.type === 'sketch') {
      if (!objectVisible(model, sketchObjectId(feature.id))) continue;
      result.push({ id: feature.id, name: feature.name, sketch: feature });
      continue;
    }
    if (feature.type !== 'component') continue;
    const nested = componentById(project, feature.componentId);
    if (!nested) continue;
    for (const inner of sketchObjectsOf(project, nested, guard)) {
      result.push({
        id: `${feature.id}:sketch-${inner.id}`,
        name: `${feature.name} / ${inner.name}`,
        sketch: inner.sketch,
      });
    }
  }
  return result;
}

export function instanceSketchObjects(project: Project, model: Model): InstanceSketchObject[] {
  const objects: InstanceSketchObject[] = [];
  for (const feature of model.features) {
    if (feature.type !== 'component' || feature.suppressed) continue;
    const component = componentById(project, feature.componentId);
    if (!component) continue;
    for (const sketch of sketchObjectsOf(project, component, new Set())) {
      const id = componentSketchObjectId(feature.id, sketch.id);
      const name = `${feature.name} / ${sketch.name}`;
      objects.push({
        id,
        name,
        instanceId: feature.id,
        feature: {
          ...sketch.sketch,
          id,
          name,
          // The pose of an inserted sketch is the one the rebuild publishes; a
          // datum plane keeps the record valid before the first build.
          plane: { type: 'datum', plane: 'XY', offset: 0 },
          entities: [],
          constraints: [],
          references: [],
          projections: undefined,
        },
      });
    }
  }
  return objects;
}

export function instanceSketchObject(
  project: Project,
  model: Model,
  id: string,
): InstanceSketchObject | undefined {
  return instanceSketchObjects(project, model).find((object) => object.id === id);
}

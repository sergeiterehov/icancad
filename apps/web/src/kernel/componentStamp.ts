import type { ComponentSource } from '../stores/formulaStore';

/** What the scan needs of an operation: both source and resolved features have it. */
interface ComponentUse {
  type: string;
  componentId?: string;
}

/**
 * Ids of the components whose own build inputs changed. A component that
 * instantiates a changed one moves with it: its fingerprint covers the instance
 * (its id, its values), never the operations of the component behind it.
 */
export function changedComponentIds(
  next: Record<string, ComponentSource>,
  previous: Record<string, ComponentSource> | null,
): Set<string> {
  const changed = new Set<string>();
  for (const [id, source] of Object.entries(next)) {
    if (previous?.[id]?.fingerprint !== source.fingerprint) changed.add(id);
  }
  for (const id of Object.keys(previous ?? {})) {
    if (!(id in next)) changed.add(id);
  }
  let grew = changed.size > 0;
  while (grew) {
    grew = false;
    for (const [id, source] of Object.entries(next)) {
      if (changed.has(id)) continue;
      if (!source.uses.some((use) => changed.has(use))) continue;
      changed.add(id);
      grew = true;
    }
  }
  return changed;
}

/** The first operation that inserts one of these components, if it has any. */
export function firstComponentInstanceIndex(
  features: readonly ComponentUse[],
  componentIds: ReadonlySet<string>,
): number | null {
  if (componentIds.size === 0) return null;
  const index = features.findIndex(
    (feature) =>
      feature.type === 'component' &&
      feature.componentId !== undefined &&
      componentIds.has(feature.componentId),
  );
  return index < 0 ? null : index;
}

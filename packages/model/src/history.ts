import { groupFeatureIds, groupRanges } from './groups';
import { resolveBody, type BodyObject } from './project';
import { HISTORY_START, type Feature, type Model } from './types';

export type HistoryIssueCode =
  | 'DUPLICATE_FEATURE_ID'
  | 'MISSING_DEPENDENCY'
  | 'DEPENDENCY_AFTER_USE'
  | 'UNKNOWN_BODY'
  | 'ORPHAN_BODY'
  | 'SUPPRESSED_DEPENDENCY'
  | 'MISSING_HISTORY_END'
  | 'UNKNOWN_GROUP'
  | 'GROUP_CYCLE'
  | 'GROUP_NOT_CONTIGUOUS';

export interface HistoryIssue {
  code: HistoryIssueCode;
  severity: 'error' | 'warning';
  message: string;
  featureId?: string;
}

export function activeFeatureIds(project: Model): Set<string> {
  if (project.historyEnd === null) {
    return new Set(project.features.map((feature) => feature.id));
  }
  if (project.historyEnd === HISTORY_START) return new Set();
  const end = project.features.findIndex((feature) => feature.id === project.historyEnd);
  if (end < 0) return new Set();
  return new Set(project.features.slice(0, end + 1).map((feature) => feature.id));
}

export function isFeatureInHistory(project: Model, featureId: string): boolean {
  return activeFeatureIds(project).has(featureId);
}

// New operations are inserted at the timeline cursor, not at the end of the list.
export function historyInsertIndex(project: Model): number {
  if (project.historyEnd === null) return project.features.length;
  if (project.historyEnd === HISTORY_START) return 0;
  const index = project.features.findIndex((feature) => feature.id === project.historyEnd);
  return index < 0 ? project.features.length : index + 1;
}

/**
 * The objects the model holds at its current timeline position. `consumed` is
 * what the rebuild reported as used up by an operation: those refs stay in the
 * document with their names and colours, so turning Keep back on returns the
 * same object, but they are not in the model any more.
 */
export function bodiesInHistory(project: Model, consumed?: ReadonlySet<string>): BodyObject[] {
  const active = activeFeatureIds(project);
  return project.bodies
    .filter(
      (body) => active.has(body.createdBy) && !isBodyDeleted(project, body.id, active, consumed),
    )
    .map((body) => resolveBody(project, body));
}

/** Only B-rep bodies; imported meshes are separate objects and not valid targets. */
export function solidBodiesInHistory(project: Model, consumed?: ReadonlySet<string>): BodyObject[] {
  return bodiesInHistory(project, consumed).filter((body) => body.kind === 'solid');
}

function isBodyDeleted(
  project: Model,
  bodyId: string,
  active: Set<string>,
  consumed?: ReadonlySet<string>,
): boolean {
  if (consumed?.has(bodyId)) return true;
  return project.features.some(
    (feature) =>
      active.has(feature.id) && feature.type === 'delete-body' && feature.bodyId === bodyId,
  );
}

/** Features that would break if the given feature disappeared, transitively. */
export function dependentFeatures(
  project: Model,
  featureId: string,
): { id: string; name: string }[] {
  return dependentFeaturesOf(project, [featureId]);
}

/** Features that would break if any of the given features disappeared. */
export function dependentFeaturesOf(
  project: Model,
  featureIds: readonly string[],
): { id: string; name: string }[] {
  const removed = new Set(featureIds);
  const found: { id: string; name: string }[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const feature of project.features) {
      if (removed.has(feature.id)) continue;
      if (getFeatureDependencies(feature, project).some((id) => removed.has(id))) {
        removed.add(feature.id);
        found.push({ id: feature.id, name: feature.name });
        changed = true;
      }
    }
  }
  return found;
}

function referencedBodyIds(feature: Feature): string[] {
  switch (feature.type) {
    case 'primitive':
    case 'import-mesh':
    case 'import-step':
      return [];
    case 'convert-to-solid':
      return [feature.sourceBodyId];
    case 'sketch':
      return feature.plane.type === 'face' && feature.plane.bodyId ? [feature.plane.bodyId] : [];
    case 'extrude':
      return [...feature.bodyIds, ...(feature.faceRefs ?? []).map((ref) => ref.bodyId)];
    case 'shell':
      return [...(feature.bodyIds ?? []), ...(feature.removeFaces ?? []).map((ref) => ref.bodyId)];
    case 'hole':
      return [feature.bodyId];
    case 'transform':
      return feature.bodyIds;
    case 'edge-treatment':
      return [...feature.faceRefs, ...feature.edgeRefs].map((ref) => ref.bodyId);
    case 'thread':
      return feature.faceRefs.map((ref) => ref.bodyId);
    case 'array':
      return feature.target === 'bodies' ? feature.bodyIds : [];
    case 'rib':
      return [feature.bodyId];
    case 'boolean':
      return [...feature.bodyIds, ...feature.toolIds];
    case 'delete-body':
      return [feature.bodyId];
    case 'component':
      // An instance inserts objects of its own; it reads no body of the model.
      return [];
  }
}

export function getFeatureDependencies(feature: Feature, project: Model): string[] {
  const dependencies = new Set<string>();
  if (feature.type === 'extrude' && feature.sketchId) {
    dependencies.add(feature.sketchId);
  }
  if (feature.type === 'rib') {
    dependencies.add(feature.sketchId);
  }
  if (feature.type === 'transform') {
    // A sketch is moved as its result from this point on, so it has to exist
    // before the operation that moves it.
    for (const sketchId of feature.sketchIds) dependencies.add(sketchId);
  }
  if (feature.type === 'array') {
    // Repeating the bodies an operation made depends on that operation.
    if (feature.target === 'geometry') {
      for (const featureId of feature.featureIds) dependencies.add(featureId);
    }
    for (const direction of feature.directions) {
      if (direction.kind !== 'path') continue;
      for (const path of direction.paths) {
        if (path.kind === 'sketch-edge') dependencies.add(path.sketchId);
      }
    }
  }
  if (feature.type === 'delete-body') {
    const body = project.bodies.find((candidate) => candidate.id === feature.bodyId);
    if (body) dependencies.add(body.createdBy);
  }
  for (const bodyId of referencedBodyIds(feature)) {
    const body = project.bodies.find((candidate) => candidate.id === bodyId);
    if (body) dependencies.add(body.createdBy);
  }
  return [...dependencies];
}

export function validateHistory(project: Model): HistoryIssue[] {
  const issues: HistoryIssue[] = [];
  const featureIndices = new Map<string, number>();

  project.features.forEach((feature, index) => {
    if (featureIndices.has(feature.id)) {
      issues.push({
        code: 'DUPLICATE_FEATURE_ID',
        severity: 'error',
        message: `Duplicate feature id: ${feature.id}`,
        featureId: feature.id,
      });
    } else {
      featureIndices.set(feature.id, index);
    }
  });

  if (
    project.historyEnd !== null &&
    project.historyEnd !== HISTORY_START &&
    !featureIndices.has(project.historyEnd)
  ) {
    issues.push({
      code: 'MISSING_HISTORY_END',
      severity: 'error',
      message: `History end references unknown feature: ${project.historyEnd}`,
      featureId: project.historyEnd,
    });
  }

  issues.push(...groupIssues(project));

  for (const body of project.bodies) {
    if (!featureIndices.has(body.createdBy)) {
      issues.push({
        code: 'ORPHAN_BODY',
        severity: 'error',
        message: `Body ${body.id} references unknown creator ${body.createdBy}`,
      });
    }
  }

  for (const feature of project.features) {
    const index = featureIndices.get(feature.id) ?? -1;

    if (feature.type === 'extrude' && feature.sketchId && !featureIndices.has(feature.sketchId)) {
      issues.push({
        code: 'MISSING_DEPENDENCY',
        severity: 'error',
        message: `Extrude ${feature.id} references unknown sketch ${feature.sketchId}`,
        featureId: feature.id,
      });
    }
    if (feature.type === 'rib' && !featureIndices.has(feature.sketchId)) {
      issues.push({
        code: 'MISSING_DEPENDENCY',
        severity: 'error',
        message: `Rib ${feature.id} references unknown sketch ${feature.sketchId}`,
        featureId: feature.id,
      });
    }

    for (const bodyId of referencedBodyIds(feature)) {
      if (!project.bodies.some((body) => body.id === bodyId)) {
        issues.push({
          code: 'UNKNOWN_BODY',
          severity: 'error',
          message: `Feature ${feature.id} references unknown body ${bodyId}`,
          featureId: feature.id,
        });
      }
    }

    for (const dependency of getFeatureDependencies(feature, project)) {
      const dependencyIndex = featureIndices.get(dependency);
      if (dependencyIndex === undefined) {
        issues.push({
          code: 'MISSING_DEPENDENCY',
          severity: 'error',
          message: `Feature ${feature.id} references unknown feature ${dependency}`,
          featureId: feature.id,
        });
        continue;
      }
      if (dependencyIndex > index) {
        issues.push({
          code: 'DEPENDENCY_AFTER_USE',
          severity: 'error',
          message: `Feature ${feature.id} depends on later feature ${dependency}`,
          featureId: feature.id,
        });
      }
      const dependencyFeature = project.features[dependencyIndex];
      if (dependencyFeature?.suppressed) {
        issues.push({
          code: 'SUPPRESSED_DEPENDENCY',
          severity: 'warning',
          message: `Feature ${feature.id} depends on suppressed feature ${dependency}`,
          featureId: feature.id,
        });
      }
    }
  }

  return issues;
}

/**
 * Folders are a place in the strip, not a build step: these checks only keep
 * the strip readable. A missing folder is treated as the top level when the
 * timeline is drawn, so a broken project stays editable until the user fixes
 * or removes the reference.
 */
function groupIssues(model: Model): HistoryIssue[] {
  const issues: HistoryIssue[] = [];
  const byId = new Map(model.groups.map((group) => [group.id, group]));
  for (const group of model.groups) {
    const seen = new Set<string>([group.id]);
    let parent = group.parentId;
    while (parent !== null) {
      if (!byId.has(parent)) {
        issues.push({
          code: 'UNKNOWN_GROUP',
          severity: 'error',
          message: `Group ${group.id} is nested in unknown group ${parent}`,
        });
        break;
      }
      if (seen.has(parent)) {
        issues.push({
          code: 'GROUP_CYCLE',
          severity: 'error',
          message: `Group ${group.id} is nested in itself`,
        });
        break;
      }
      seen.add(parent);
      parent = byId.get(parent)?.parentId ?? null;
    }
  }
  for (const feature of model.features) {
    if (feature.groupId !== undefined && !byId.has(feature.groupId)) {
      issues.push({
        code: 'UNKNOWN_GROUP',
        severity: 'error',
        message: `Feature ${feature.id} is in unknown group ${feature.groupId}`,
        featureId: feature.id,
      });
    }
  }
  for (const [groupId, range] of groupRanges(model)) {
    if (range.end - range.start + 1 === groupFeatureIds(model, groupId).length) continue;
    issues.push({
      code: 'GROUP_NOT_CONTIGUOUS',
      severity: 'error',
      message: `Group ${groupId} is not a run of neighbouring operations`,
    });
  }
  return issues;
}

export function historyErrors(project: Model): HistoryIssue[] {
  return validateHistory(project).filter((issue) => issue.severity === 'error');
}

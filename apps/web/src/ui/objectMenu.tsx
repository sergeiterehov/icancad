import {
  BODY_COLORS,
  objectColor,
  objectVisible,
  resolveBody,
  SKETCH_COLOR,
  sketchObjectId,
  type Model,
} from '@icancad/model';
import type { TessellationResult } from '@icancad/kernel';
import { Download, Eye, EyeOff, Move3d, Trash2 } from 'lucide-react';
import { sketchPlaneFromFace } from '../sketch/facePlane';
import { startSketchOnFace } from '../sketch/startSketchOnFace';
import type { SelectionItem } from '../stores/documentStore';
import { useDocumentStore } from '../stores/documentStore';
import { useExportStore } from '../stores/exportStore';
import type { ContextMenuItem } from './ContextMenu';
import { SketchIcon } from './featureIcons';

/** An object the context menu can act on, taken from the current selection. */
export interface MenuTarget {
  kind: 'body' | 'mesh' | 'sketch';
  /** Body id or sketch feature id. */
  id: string;
  /** Key of the object metadata: a body id or `sketch:<feature>`. */
  objectId: string;
  name: string;
  color: string;
  visible: boolean;
}

/**
 * Objects of a selection, in selection order. Faces and operations are not
 * objects of the tree, so they are skipped.
 */
export function objectTargets(project: Model, selection: readonly SelectionItem[]): MenuTarget[] {
  const targets: MenuTarget[] = [];
  for (const item of selection) {
    if (item.kind === 'body' || item.kind === 'mesh') {
      const ref = project.bodies.find((body) => body.id === item.id);
      if (!ref) continue;
      const body = resolveBody(project, ref);
      targets.push({
        kind: body.kind === 'mesh' ? 'mesh' : 'body',
        id: body.id,
        objectId: body.id,
        name: body.name,
        color: body.color,
        visible: body.visible,
      });
      continue;
    }
    if (item.kind !== 'sketch') continue;
    const feature = project.features.find(
      (candidate) => candidate.id === item.id && candidate.type === 'sketch',
    );
    if (!feature) continue;
    const objectId = sketchObjectId(feature.id);
    targets.push({
      kind: 'sketch',
      id: feature.id,
      objectId,
      name: feature.name,
      color: objectColor(project, objectId, SKETCH_COLOR),
      visible: objectVisible(project, objectId),
    });
  }
  return targets;
}

/**
 * Objects a viewport context menu acts on: the clicked object, or the whole
 * selection when it includes that object. Opening a menu never changes what is
 * selected.
 */
export function objectMenuTargets(
  project: Model,
  selection: readonly SelectionItem[],
  clicked: { kind: 'body' | 'mesh' | 'sketch'; id: string },
): MenuTarget[] {
  const inSelection = selection.some(
    (item) => item.kind === clicked.kind && item.id === clicked.id,
  );
  return objectTargets(project, inSelection ? selection : [clicked]);
}

/**
 * What a transform would move from these objects, or null when they cannot be
 * moved as one: a mesh has no B-rep, and a sketch is moved as its result.
 */
export function transformInputFromTargets(
  targets: readonly MenuTarget[],
): { bodyIds: string[]; sketchIds: string[] } | null {
  if (targets.length === 0) return null;
  if (targets.some((target) => target.kind === 'mesh')) return null;
  return {
    bodyIds: targets.filter((target) => target.kind === 'body').map((target) => target.id),
    sketchIds: targets.filter((target) => target.kind === 'sketch').map((target) => target.id),
  };
}

/** The transform operation the targets offer, or null when one cannot move. */
export function transformMenuItem(
  targets: readonly MenuTarget[],
  label: string,
): ContextMenuItem | null {
  const input = transformInputFromTargets(targets);
  if (!input) return null;
  return {
    id: 'transform',
    label,
    icon: <Move3d size={14} />,
    onSelect: () => useDocumentStore.getState().addTransform(label, input),
  };
}

/**
 * The way into a sketch from the face under the pointer: a planar face is a
 * plane, so the menu that opens on it offers the sketch straight away instead
 * of sending the user to the sketch tool's face picker.
 */
export function faceSketchMenuItem(
  face: { bodyId: string; faceId: string; planar: boolean },
  meshes: Record<string, TessellationResult>,
  labels: { action: string; name: string },
): ContextMenuItem | null {
  if (!face.planar) return null;
  const plane = sketchPlaneFromFace(face.bodyId, Number(face.faceId), meshes);
  if (!plane) return null;
  return {
    id: 'sketch-on-face',
    label: labels.action,
    icon: <SketchIcon size={14} />,
    onSelect: () => {
      startSketchOnFace(plane, labels.name);
    },
  };
}

/** Colour of every target, chosen from the shared palette. */
export function colorMenuItem(targets: MenuTarget[], label: string): ContextMenuItem | null {
  const first = targets[0];
  if (!first) return null;
  return {
    id: 'color',
    label,
    icon: <span className="context-menu-swatch" style={{ background: first.color }} />,
    palette: BODY_COLORS,
    value: first.color,
    onPick: (color: string) =>
      useDocumentStore
        .getState()
        .setObjectColors(targets.map((target) => ({ objectId: target.objectId, color }))),
  };
}

/** Hide or show every target, depending on whether they are all visible. */
export function visibilityMenuItem(
  targets: MenuTarget[],
  labels: { hide: string; show: string },
): ContextMenuItem | null {
  if (targets.length === 0) return null;
  const allVisible = targets.every((target) => target.visible);
  return {
    id: 'visibility',
    label: allVisible ? labels.hide : labels.show,
    icon: allVisible ? <EyeOff size={14} /> : <Eye size={14} />,
    onSelect: () =>
      useDocumentStore
        .getState()
        .setObjectsVisible(
          targets.map((target) => ({ objectId: target.objectId, visible: !allVisible })),
        ),
  };
}

export interface ExportMenuLabels {
  export: string;
  stl: string;
  step: string;
}

/**
 * Export of the picked objects: STL for anything with geometry, STEP only when
 * the selection contains a solid body. The action goes through the same flow as
 * the project menu, so STL asks for its quality and STEP reports skipped meshes
 * in the same way.
 */
export function exportMenuItem(
  targets: readonly MenuTarget[],
  labels: ExportMenuLabels,
): ContextMenuItem | null {
  const objects = targets.filter((target) => target.kind !== 'sketch');
  if (objects.length === 0) return null;
  const bodyIds = objects.map((target) => target.id);
  const formats: ContextMenuItem[] = [
    {
      id: 'export-stl',
      label: labels.stl,
      onSelect: () => useExportStore.getState().requestStl(bodyIds, true),
    },
  ];
  if (objects.some((target) => target.kind === 'body')) {
    formats.push({
      id: 'export-step',
      label: labels.step,
      onSelect: () => void useExportStore.getState().requestStep(bodyIds, true),
    });
  }
  return {
    id: 'export',
    label: labels.export,
    icon: <Download size={14} />,
    submenu: formats,
  };
}

/** Delete every target: bodies as delete operations, sketches with dependents. */
export function deleteMenuItem(targets: MenuTarget[], label: string): ContextMenuItem | null {
  if (targets.length === 0) return null;
  return {
    id: 'delete',
    label,
    icon: <Trash2 size={14} />,
    danger: true,
    onSelect: () =>
      useDocumentStore
        .getState()
        .deleteObjects(targets.map((target) => ({ kind: target.kind, id: target.id }))),
  };
}

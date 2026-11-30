import type { TessellationResult } from '@icancad/kernel';
import type { SketchFrame } from '@icancad/model';
import { faceFrame } from '@icancad/sketch';
import { outwardNormal } from '../quick/geometry';
import type { SelectionItem } from '../stores/documentStore';
import { selectedBodyFaces } from '../stores/selection';
import { isPlanarFace } from '../viewport/planarFace';

export interface SelectedFacePlane {
  bodyId: string;
  name: string;
  frame: SketchFrame;
}

/**
 * Plane for a sketch created on the face the user has already selected. Only a
 * single planar face of a tessellated body qualifies; anything else leaves the
 * sketch without a plane so the usual face picking takes over.
 */
export function sketchPlaneFromSelection(
  selection: readonly SelectionItem[],
  meshes: Record<string, TessellationResult>,
): SelectedFacePlane | null {
  const faces = selectedBodyFaces(selection);
  if (faces.length !== 1) return null;
  const parsed = faces[0]!;
  return sketchPlaneFromFace(parsed.bodyId, Number(parsed.faceId), meshes);
}

/**
 * Plane for a sketch on one face of a body: only a planar face of a tessellated
 * body qualifies, and the plane is rebuilt from the current face geometry.
 */
export function sketchPlaneFromFace(
  bodyId: string,
  faceId: number,
  meshes: Record<string, TessellationResult>,
): SelectedFacePlane | null {
  const mesh = meshes[bodyId];
  if (!mesh || !Number.isInteger(faceId) || !isPlanarFace(mesh, faceId)) return null;
  const name = mesh.faceNames?.[faceId];
  const normal = outwardNormal(mesh, faceId);
  if (!name || !normal) return null;
  return {
    bodyId,
    name,
    frame: faceFrame(normal.centroid, normal.normal),
  };
}

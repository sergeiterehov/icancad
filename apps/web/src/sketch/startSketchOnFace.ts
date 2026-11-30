import { useDocumentStore } from '../stores/documentStore';
import { useKernelStore } from '../stores/kernelStore';
import { useUiStore } from '../stores/uiStore';
import type { SelectedFacePlane } from './facePlane';

/**
 * Starts a sketch on a face the user has already picked. A known plane places
 * the sketch and opens its editor at once, so the face is never picked twice;
 * without one the sketch waits for the usual face picking.
 */
export function startSketchOnFace(plane: SelectedFacePlane | null, name: string): string | null {
  const sketchId = useDocumentStore.getState().addSketchOnFace(name, plane ?? undefined);
  if (!sketchId) return null;
  const ui = useUiStore.getState();
  useKernelStore.getState().clearFeatureError(sketchId);
  if (plane) ui.setActiveSketch(sketchId);
  else ui.startSketchPlanePicking(sketchId, true);
  return sketchId;
}

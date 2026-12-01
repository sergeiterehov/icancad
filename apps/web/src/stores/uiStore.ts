import { create } from 'zustand';
import { matchesNarrowLayout } from '../hooks/useNarrowLayout';
import type { SketchTool } from '../sketch/tool';
import {
  DEFAULT_CAMERA_SCHEME,
  DEFAULT_ORBIT_STYLE,
  isCameraSchemeId,
  isOrbitStyle,
  type CameraSchemeId,
  type OrbitStyle,
} from '../viewport/cameraControls';
import {
  DEFAULT_INPUT_PREFERENCE,
  isInputPreference,
  type InputPreference,
} from '../viewport/inputProfile';
import {
  DEFAULT_VIEW_ELEMENTS,
  viewElementsFrom,
  type ViewElement,
  type ViewElements,
} from '../viewport/viewElements';

export interface DeleteRequest {
  /** Operations the user asked to delete, without their dependents. */
  featureIds: string[];
  /** Name of the operation, or of the first one when several were selected. */
  name: string;
  dependents: { id: string; name: string }[];
}

/** A button inside a toast, such as reloading into a downloaded update. */
export interface ToastAction {
  /** Translation key of the button label. */
  key: string;
  onSelect: () => void;
}

export interface ToastMessage {
  id: number;
  key: string;
  kind: 'info' | 'error';
  params?: Record<string, unknown>;
  /** A toast with an action waits for the user instead of timing out. */
  action?: ToastAction;
}

/** The settings surfaces the right panel can show. */
export type RightPanelTab = 'superObject' | 'selection' | 'sections' | 'project';

export interface ProjectDeleteRequest {
  id: string;
  name: string;
}

export interface ModelDeleteRequest {
  id: string;
  name: string;
}

/** A component about to lose its form; the dialog names it before it goes. */
export interface ComponentConvertRequest {
  id: string;
  name: string;
}

/** One direction of one array, named so a pick knows where it lands. */
export interface ArrayDirectionPicker {
  featureId: string;
  index: number;
}

interface UiState {
  toast: ToastMessage | null;
  deleteRequest: DeleteRequest | null;
  projectDeleteRequest: ProjectDeleteRequest | null;
  modelDeleteRequest: ModelDeleteRequest | null;
  componentConvertRequest: ComponentConvertRequest | null;
  /**
   * The width of each side dock, dragged by its inner edge. It is the user's
   * room for a form, so it outlives the session.
   */
  dockWidths: Record<'left' | 'right', number>;
  setDockWidth: (side: 'left' | 'right', width: number) => void;
  /**
   * Which settings tab the right panel shows, by super-object. A tab that no
   * longer exists — the selection is gone, sections are off — falls back to the
   * super-object itself.
   */
  rightPanelTabs: Record<string, RightPanelTab>;
  setRightPanelTab: (superObjectId: string, tab: RightPanelTab) => void;
  /** Panels a side of the workspace shows; an open one stays until it is closed. */
  leftDockOpen: boolean;
  rightDockOpen: boolean;
  /**
   * Whether the panel is on screen right now, which is not the same wish: a
   * panel unfolds for its subject too. The layout follows this, so a bar keeps
   * clear of a panel that was opened by a selected operation.
   */
  leftDockShown: boolean;
  rightDockShown: boolean;
  /** Panels stop at their content instead of running the full height. */
  compactPanels: boolean;
  /**
   * Both panels are held on screen: for a finger that means no tongues at all,
   * for a cursor that the panels never close as it leaves them.
   */
  pinnedPanels: boolean;
  /** Pointer and wheel bindings the camera follows. */
  cameraScheme: CameraSchemeId;
  setCameraScheme: (scheme: CameraSchemeId) => void;
  /** How a drag turns the view: a level turntable or a free trackball. */
  orbitStyle: OrbitStyle;
  setOrbitStyle: (style: OrbitStyle) => void;
  /** What the 3D view draws besides the model; a view setting, not the project. */
  viewElements: ViewElements;
  setViewElement: (element: ViewElement, shown: boolean) => void;
  /** Which gestures the device needs: the user's choice or the detected device. */
  inputPreference: InputPreference;
  setInputPreference: (preference: InputPreference) => void;
  /** The project structure is open; the model dock stays while it is. */
  modelListExpanded: boolean;
  /**
   * Object whose name the tree is editing, keyed by the object id (a body or
   * mesh) or the sketch feature id. Any menu can open it, so a rename is not a
   * double click the user has to remember.
   */
  renamingObjectId: string | null;
  /**
   * Preview preset chosen in the component editor, by component id. It is the
   * view of one author debugging a form, not a property of the document, so it
   * is neither saved nor an undo step.
   */
  componentPresets: Record<string, string | null>;
  setRenamingObjectId: (id: string | null) => void;
  setComponentPreset: (componentId: string, presetId: string | null) => void;
  /**
   * A panel asked to show itself and step back again once the pointer proves to
   * be elsewhere: the same look a hover gives it, without waiting for a hover.
   * The id changes on every request, so two in a row are two requests.
   */
  dockPeek: { side: 'left' | 'right'; id: number } | null;
  peekDock: (side: 'left' | 'right') => void;
  setLeftDockOpen: (open: boolean) => void;
  setRightDockOpen: (open: boolean) => void;
  setLeftDockShown: (shown: boolean) => void;
  setRightDockShown: (shown: boolean) => void;
  setCompactPanels: (compact: boolean) => void;
  setPinnedPanels: (pinned: boolean) => void;
  setModelListExpanded: (expanded: boolean) => void;
  requestProjectDelete: (request: ProjectDeleteRequest) => void;
  cancelProjectDelete: () => void;
  requestModelDelete: (request: ModelDeleteRequest) => void;
  cancelModelDelete: () => void;
  requestComponentConvert: (request: ComponentConvertRequest) => void;
  cancelComponentConvert: () => void;
  /** Operation waiting for faces to be picked in the 3D view. */
  pickingExtrude: string | null;
  /** Operation waiting for target bodies to be picked in the 3D view. */
  pickingExtrudeBodies: string | null;
  /** Edge treatment waiting for edges or faces to be picked in the 3D view. */
  pickingEdges: string | null;
  /** Shell waiting for whole bodies to be picked in the 3D view. */
  pickingShellBodies: string | null;
  /** Shell waiting for the faces it should leave open. */
  pickingShellFaces: string | null;
  /** Thread waiting for cylindrical faces to run on. */
  pickingThreadFaces: string | null;
  /** Boolean operation waiting for its first list of bodies. */
  pickingBooleanBodies: string | null;
  /** Boolean operation waiting for its second list of bodies. */
  pickingBooleanTools: string | null;
  /** Sketch operation waiting for its plane face to be picked in the 3D view. */
  pickingSketchPlane: string | null;
  /** Section plane waiting for the face it should follow. */
  pickingSectionFace: string | null;
  /** Extrude revolve waiting for the edge it turns around. */
  pickingRevolveAxis: string | null;
  /** "To body" extent waiting for the body it stops at. */
  pickingExtrudeToBody: string | null;
  /** Transform waiting for the bodies and sketches it should move. */
  pickingTransformTargets: string | null;
  /** Array waiting for the bodies it should repeat. */
  pickingArrayBodies: string | null;
  /** Array waiting for the operations whose bodies it should repeat. */
  pickingArrayOperations: string | null;
  /** Array rotation waiting for the face it should turn around. */
  pickingArrayFace: ArrayDirectionPicker | null;
  /** Array path waiting for curves that run end to end. */
  pickingArrayPath: ArrayDirectionPicker | null;
  /** Face pick started from the sketch tool: open the editor after a pick. */
  sketchPlanePickThenEdit: string | null;
  /** Sections are a view of one super-object, so each keeps its own switch. */
  sectionEnabledByModel: Record<string, boolean>;
  /**
   * Whether section planes show their handles in the view. A session setting:
   * switching sections off and on keeps it, and the first plane after none at
   * all brings the handles back.
   */
  sectionHandlesVisibleByModel: Record<string, boolean>;
  setSectionHandlesVisible: (modelId: string, visible: boolean) => void;
  sketchSectionEnabledByModel: Record<string, boolean>;
  activeSketchId: string | null;
  /** False while the rebuild for the sketch's timeline position is running. */
  activeSketchReady: boolean;
  sketchSelectionIds: string[];
  sketchConstraintIds: string[];
  /** A dimension the constraint list asked the canvas editor to open. */
  sketchDimensionEditId: string | null;
  sketchFrozenEntityIds: string[];
  sketchAutoHighlightIds: string[];
  /** Geometry under the pointer while selecting; empty while a tool creates. */
  sketchHoverIds: string[];
  /**
   * The operation the geometry under the pointer belongs to. The timeline reads
   * the id to light the chip up, and the tooltip reads the position.
   */
  hoveredFeature: { featureId: string; x: number; y: number } | null;
  sketchProblemConstraintIds: string[];
  /** Folder the operations strip is inside; null is the top level (ADR 0032). */
  timelineGroupId: string | null;
  sketchMagnetEnabled: boolean;
  sketchTool: SketchTool;
  /** Bumped whenever a tool is chosen, so re-clicking it restarts its draft. */
  sketchToolNonce: number;
  requestDelete: (request: DeleteRequest) => void;
  setPickingExtrude: (featureId: string | null) => void;
  setPickingEdges: (featureId: string | null) => void;
  setPickingShellBodies: (featureId: string | null) => void;
  setPickingThreadFaces: (featureId: string | null) => void;
  setPickingShellFaces: (featureId: string | null) => void;
  setPickingBooleanBodies: (featureId: string | null) => void;
  setPickingBooleanTools: (featureId: string | null) => void;
  setPickingExtrudeBodies: (featureId: string | null) => void;
  setPickingSketchPlane: (featureId: string | null) => void;
  setPickingSectionFace: (planeId: string | null) => void;
  setPickingRevolveAxis: (featureId: string | null) => void;
  setPickingExtrudeToBody: (featureId: string | null) => void;
  setPickingTransformTargets: (featureId: string | null) => void;
  setPickingArrayBodies: (featureId: string | null) => void;
  setPickingArrayOperations: (featureId: string | null) => void;
  setPickingArrayFace: (picker: ArrayDirectionPicker | null) => void;
  setPickingArrayPath: (picker: ArrayDirectionPicker | null) => void;
  setTimelineGroup: (groupId: string | null) => void;
  /** Leaves whichever picker is open; every operation shares one. */
  endPicking: () => void;
  startSketchPlanePicking: (featureId: string, enterEdit: boolean) => void;
  cancelDelete: () => void;
  showToast: (
    key: string,
    kind?: 'info' | 'error',
    params?: Record<string, unknown>,
    action?: ToastAction,
  ) => void;
  dismissToast: () => void;
  setSectionEnabled: (modelId: string, enabled: boolean) => void;
  setSketchSectionEnabled: (modelId: string, enabled: boolean) => void;
  setActiveSketch: (sketchId: string | null) => void;
  setActiveSketchReady: (ready: boolean) => void;
  setSketchSelection: (ids: string[]) => void;
  selectSketchConstraint: (id: string | null) => void;
  setSketchDimensionEdit: (id: string | null) => void;
  selectSketchConstraints: (ids: string[]) => void;
  setSketchFrozen: (ids: string[]) => void;
  setSketchAutoHighlight: (ids: string[]) => void;
  setSketchHover: (ids: string[]) => void;
  setHoveredFeature: (hover: { featureId: string; x: number; y: number } | null) => void;
  setSketchProblems: (ids: string[]) => void;
  setSketchMagnetEnabled: (enabled: boolean) => void;
  setSketchTool: (tool: SketchTool) => void;
}

/**
 * Every picker of the app. Opening one closes the others, so a click in the 3D
 * view can never feed two operations at once.
 */
export const PICKER_KEYS = [
  'pickingExtrude',
  'pickingExtrudeBodies',
  'pickingEdges',
  'pickingShellBodies',
  'pickingShellFaces',
  'pickingThreadFaces',
  'pickingBooleanBodies',
  'pickingBooleanTools',
  'pickingSketchPlane',
  'pickingSectionFace',
  'pickingRevolveAxis',
  'pickingExtrudeToBody',
  'pickingTransformTargets',
  'pickingArrayBodies',
  'pickingArrayOperations',
  'pickingArrayFace',
  'pickingArrayPath',
] as const;

type PickerKey = (typeof PICKER_KEYS)[number];

function clearedPickers(): Pick<UiState, PickerKey> {
  return Object.fromEntries(PICKER_KEYS.map((key) => [key, null])) as Pick<UiState, PickerKey>;
}

/** The state of opening one picker, with every other picker closed. */
function onlyPicker<K extends PickerKey>(key: K, value: UiState[K]): Partial<UiState> {
  return (value ? { ...clearedPickers(), [key]: value } : { [key]: value }) as Partial<UiState>;
}

let toastSequence = 0;

const SECTION_ENABLED_KEY = 'icancad.sectionEnabledByModel';
const SECTION_HANDLES_KEY = 'icancad.sectionHandlesByModel';
const SKETCH_SECTION_KEY = 'icancad.sketchSectionByModel';
const SKETCH_MAGNET_KEY = 'icancad.sketchMagnet';
const COMPACT_PANELS_KEY = 'icancad.compactPanels';
const PINNED_PANELS_KEY = 'icancad.pinnedPanels';
const CAMERA_SCHEME_KEY = 'icancad.cameraScheme';
const DOCK_WIDTH_KEY = 'icancad.dockWidths';
/** The width a side dock starts with, before the user drags its edge. */
export const DEFAULT_DOCK_WIDTH: Record<'left' | 'right', number> = { left: 300, right: 312 };
export const MIN_DOCK_WIDTH = 240;
export const MAX_DOCK_WIDTH = 560;
const INPUT_PREFERENCE_KEY = 'icancad.input';
const ORBIT_STYLE_KEY = 'icancad.orbit';
const VIEW_ELEMENTS_KEY = 'icancad.viewElements';

function loadViewElements(): ViewElements {
  try {
    return viewElementsFrom(JSON.parse(localStorage.getItem(VIEW_ELEMENTS_KEY) ?? 'null'));
  } catch {
    // localStorage can be unavailable in private mode, and a broken entry is
    // the same as none: the defaults say what a view shows.
  }
  return { ...DEFAULT_VIEW_ELEMENTS };
}

function loadSketchMagnet(): boolean {
  try {
    const stored = localStorage.getItem(SKETCH_MAGNET_KEY);
    if (stored !== null) return stored === 'true';
  } catch {
    // localStorage can be unavailable in private mode.
  }
  return true;
}

function loadCompactPanels(): boolean {
  try {
    return localStorage.getItem(COMPACT_PANELS_KEY) === 'true';
  } catch {
    // localStorage can be unavailable in private mode.
  }
  return false;
}

function loadPinnedPanels(): boolean {
  try {
    return localStorage.getItem(PINNED_PANELS_KEY) === 'true';
  } catch {
    // localStorage can be unavailable in private mode.
  }
  return false;
}

function loadSectionMap(key: string): Record<string, boolean> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    const result: Record<string, boolean> = {};
    for (const [modelId, value] of Object.entries(stored as Record<string, unknown>)) {
      if (typeof value === 'boolean') result[modelId] = value;
    }
    return result;
  } catch {
    // localStorage can be unavailable in private mode; an empty map is the
    // defaults for every model.
    return {};
  }
}

function saveSectionMap(key: string, value: Record<string, boolean>): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage failures.
  }
}

function loadDockWidths(): Record<'left' | 'right', number> {
  const fallback = { ...DEFAULT_DOCK_WIDTH };
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(DOCK_WIDTH_KEY) ?? 'null');
    if (!stored || typeof stored !== 'object') return fallback;
    const source = stored as Record<string, unknown>;
    const width = (side: 'left' | 'right') => {
      const value = source[side];
      if (typeof value !== 'number' || !Number.isFinite(value)) return fallback[side];
      return Math.min(MAX_DOCK_WIDTH, Math.max(MIN_DOCK_WIDTH, Math.round(value)));
    };
    return { left: width('left'), right: width('right') };
  } catch {
    return fallback;
  }
}

function loadCameraScheme(): CameraSchemeId {
  try {
    const stored = localStorage.getItem(CAMERA_SCHEME_KEY);
    if (isCameraSchemeId(stored)) return stored;
  } catch {
    // localStorage can be unavailable in private mode.
  }
  return DEFAULT_CAMERA_SCHEME;
}

function loadInputPreference(): InputPreference {
  try {
    const stored = localStorage.getItem(INPUT_PREFERENCE_KEY);
    if (isInputPreference(stored)) return stored;
  } catch {
    // localStorage can be unavailable in private mode.
  }
  return DEFAULT_INPUT_PREFERENCE;
}

function loadOrbitStyle(): OrbitStyle {
  try {
    const stored = localStorage.getItem(ORBIT_STYLE_KEY);
    if (isOrbitStyle(stored)) return stored;
  } catch {
    // localStorage can be unavailable in private mode.
  }
  return DEFAULT_ORBIT_STYLE;
}

const NARROW_LAYOUT = matchesNarrowLayout();
const INITIAL_PINNED_PANELS = loadPinnedPanels();

export const useUiStore = create<UiState>((set, get) => ({
  toast: null,
  deleteRequest: null,
  projectDeleteRequest: null,
  modelDeleteRequest: null,
  componentConvertRequest: null,
  dockWidths: loadDockWidths(),
  rightPanelTabs: {},
  leftDockOpen: !NARROW_LAYOUT,
  rightDockOpen: !NARROW_LAYOUT,
  leftDockShown: !NARROW_LAYOUT || INITIAL_PINNED_PANELS,
  rightDockShown: !NARROW_LAYOUT || INITIAL_PINNED_PANELS,
  compactPanels: loadCompactPanels(),
  pinnedPanels: INITIAL_PINNED_PANELS,
  cameraScheme: loadCameraScheme(),
  setCameraScheme: (cameraScheme) => {
    try {
      localStorage.setItem(CAMERA_SCHEME_KEY, cameraScheme);
    } catch {
      // A preference that cannot be stored still applies to this session.
    }
    set({ cameraScheme });
  },
  inputPreference: loadInputPreference(),
  setInputPreference: (inputPreference) => {
    try {
      localStorage.setItem(INPUT_PREFERENCE_KEY, inputPreference);
    } catch {
      // A preference that cannot be stored still applies to this session.
    }
    set({ inputPreference });
  },
  orbitStyle: loadOrbitStyle(),
  setOrbitStyle: (orbitStyle) => {
    try {
      localStorage.setItem(ORBIT_STYLE_KEY, orbitStyle);
    } catch {
      // A preference that cannot be stored still applies to this session.
    }
    set({ orbitStyle });
  },
  viewElements: loadViewElements(),
  setViewElement: (element, shown) =>
    set((state) => {
      const viewElements = { ...state.viewElements, [element]: shown };
      try {
        localStorage.setItem(VIEW_ELEMENTS_KEY, JSON.stringify(viewElements));
      } catch {
        // A preference that cannot be stored still applies to this session.
      }
      return { viewElements };
    }),
  modelListExpanded: false,
  renamingObjectId: null,
  componentPresets: {},
  dockPeek: null,
  setLeftDockOpen: (leftDockOpen) => set({ leftDockOpen }),
  setRightDockOpen: (rightDockOpen) => set({ rightDockOpen }),
  setLeftDockShown: (leftDockShown) =>
    set((state) => (state.leftDockShown === leftDockShown ? state : { leftDockShown })),
  setRightDockShown: (rightDockShown) =>
    set((state) => (state.rightDockShown === rightDockShown ? state : { rightDockShown })),
  setCompactPanels: (compactPanels) => {
    try {
      localStorage.setItem(COMPACT_PANELS_KEY, String(compactPanels));
    } catch {
      // A preference that cannot be stored still applies to this session.
    }
    set({ compactPanels });
  },
  setPinnedPanels: (pinnedPanels) => {
    try {
      localStorage.setItem(PINNED_PANELS_KEY, String(pinnedPanels));
    } catch {
      // A preference that cannot be stored still applies to this session.
    }
    set({ pinnedPanels });
  },
  setModelListExpanded: (modelListExpanded) => set({ modelListExpanded }),
  setRenamingObjectId: (renamingObjectId) => set({ renamingObjectId }),
  setComponentPreset: (componentId, presetId) =>
    set((state) => ({
      componentPresets: { ...state.componentPresets, [componentId]: presetId },
    })),
  peekDock: (side) => set((state) => ({ dockPeek: { side, id: (state.dockPeek?.id ?? 0) + 1 } })),
  requestProjectDelete: (projectDeleteRequest) => set({ projectDeleteRequest }),
  cancelProjectDelete: () => set({ projectDeleteRequest: null }),
  setDockWidth: (side, width) =>
    set((state) => {
      const next = Math.min(MAX_DOCK_WIDTH, Math.max(MIN_DOCK_WIDTH, Math.round(width)));
      if (next === state.dockWidths[side]) return state;
      const dockWidths = { ...state.dockWidths, [side]: next };
      try {
        localStorage.setItem(DOCK_WIDTH_KEY, JSON.stringify(dockWidths));
      } catch {
        // A width that cannot be stored still applies to this session.
      }
      return { dockWidths };
    }),
  setRightPanelTab: (superObjectId, tab) =>
    set((state) => ({ rightPanelTabs: { ...state.rightPanelTabs, [superObjectId]: tab } })),
  requestModelDelete: (modelDeleteRequest) => set({ modelDeleteRequest }),
  cancelModelDelete: () => set({ modelDeleteRequest: null }),
  requestComponentConvert: (componentConvertRequest) => set({ componentConvertRequest }),
  cancelComponentConvert: () => set({ componentConvertRequest: null }),
  pickingExtrude: null,
  pickingExtrudeBodies: null,
  pickingEdges: null,
  pickingShellBodies: null,
  pickingShellFaces: null,
  pickingThreadFaces: null,
  pickingBooleanBodies: null,
  pickingBooleanTools: null,
  pickingSketchPlane: null,
  pickingSectionFace: null,
  pickingRevolveAxis: null,
  pickingExtrudeToBody: null,
  pickingTransformTargets: null,
  pickingArrayBodies: null,
  pickingArrayOperations: null,
  pickingArrayFace: null,
  pickingArrayPath: null,
  sketchPlanePickThenEdit: null,
  sectionEnabledByModel: loadSectionMap(SECTION_ENABLED_KEY),
  sectionHandlesVisibleByModel: loadSectionMap(SECTION_HANDLES_KEY),
  sketchSectionEnabledByModel: loadSectionMap(SKETCH_SECTION_KEY),
  activeSketchId: null,
  activeSketchReady: true,
  sketchSelectionIds: [],
  sketchConstraintIds: [],
  sketchDimensionEditId: null,
  sketchFrozenEntityIds: [],
  sketchAutoHighlightIds: [],
  sketchHoverIds: [],
  hoveredFeature: null,
  sketchProblemConstraintIds: [],
  timelineGroupId: null,
  sketchMagnetEnabled: loadSketchMagnet(),
  sketchTool: 'select',
  sketchToolNonce: 0,
  showToast: (key, kind = 'info', params, action) => {
    set({ toast: { id: ++toastSequence, key, kind, params, action } });
  },
  dismissToast: () => set({ toast: null }),
  requestDelete: (deleteRequest) => set({ deleteRequest }),
  // Face, edge and body picking are mutually exclusive; the flag that is set
  // names the operation the pick belongs to.
  setPickingExtrude: (pickingExtrude) => set(onlyPicker('pickingExtrude', pickingExtrude)),
  setPickingEdges: (pickingEdges) => set(onlyPicker('pickingEdges', pickingEdges)),
  setPickingShellBodies: (pickingShellBodies) =>
    set(onlyPicker('pickingShellBodies', pickingShellBodies)),
  setPickingShellFaces: (pickingShellFaces) =>
    set(onlyPicker('pickingShellFaces', pickingShellFaces)),
  setPickingThreadFaces: (pickingThreadFaces) =>
    set(onlyPicker('pickingThreadFaces', pickingThreadFaces)),
  setPickingBooleanBodies: (pickingBooleanBodies) =>
    set(onlyPicker('pickingBooleanBodies', pickingBooleanBodies)),
  setPickingBooleanTools: (pickingBooleanTools) =>
    set(onlyPicker('pickingBooleanTools', pickingBooleanTools)),
  setPickingExtrudeBodies: (pickingExtrudeBodies) =>
    set(onlyPicker('pickingExtrudeBodies', pickingExtrudeBodies)),
  setPickingSketchPlane: (pickingSketchPlane) =>
    set({ ...onlyPicker('pickingSketchPlane', pickingSketchPlane), sketchPlanePickThenEdit: null }),
  setPickingSectionFace: (pickingSectionFace) =>
    set(onlyPicker('pickingSectionFace', pickingSectionFace)),
  setPickingRevolveAxis: (pickingRevolveAxis) =>
    set(onlyPicker('pickingRevolveAxis', pickingRevolveAxis)),
  setPickingExtrudeToBody: (pickingExtrudeToBody) =>
    set(onlyPicker('pickingExtrudeToBody', pickingExtrudeToBody)),
  setPickingTransformTargets: (pickingTransformTargets) =>
    set(onlyPicker('pickingTransformTargets', pickingTransformTargets)),
  setPickingArrayBodies: (pickingArrayBodies) =>
    set(onlyPicker('pickingArrayBodies', pickingArrayBodies)),
  setPickingArrayOperations: (pickingArrayOperations) =>
    set(onlyPicker('pickingArrayOperations', pickingArrayOperations)),
  setPickingArrayFace: (picker) => set(onlyPicker('pickingArrayFace', picker)),
  setPickingArrayPath: (picker) => set(onlyPicker('pickingArrayPath', picker)),
  startSketchPlanePicking: (sketchPlanePickThenEdit, enterEdit) =>
    set({
      ...clearedPickers(),
      pickingSketchPlane: sketchPlanePickThenEdit,
      sketchPlanePickThenEdit: enterEdit ? sketchPlanePickThenEdit : null,
    }),
  endPicking: () => set({ ...clearedPickers(), sketchPlanePickThenEdit: null }),
  setTimelineGroup: (timelineGroupId) => set({ timelineGroupId }),
  cancelDelete: () => set({ deleteRequest: null }),
  setActiveSketch: (activeSketchId) =>
    set({
      activeSketchId,
      activeSketchReady: activeSketchId === null,
      sketchSelectionIds: [],
      sketchConstraintIds: [],
      sketchDimensionEditId: null,
      sketchFrozenEntityIds: [],
      sketchAutoHighlightIds: [],
      sketchHoverIds: [],
      sketchProblemConstraintIds: [],
      sketchTool: 'select',
    }),
  setActiveSketchReady: (activeSketchReady) => set({ activeSketchReady }),
  setSketchSelection: (sketchSelectionIds) =>
    set({
      sketchSelectionIds,
      sketchConstraintIds: [],
      sketchAutoHighlightIds: [],
      sketchHoverIds: [],
    }),
  setSketchDimensionEdit: (sketchDimensionEditId) => set({ sketchDimensionEditId }),

  selectSketchConstraint: (sketchConstraintId) =>
    set({
      sketchConstraintIds: sketchConstraintId ? [sketchConstraintId] : [],
      sketchSelectionIds: [],
    }),
  selectSketchConstraints: (sketchConstraintIds) =>
    set({ sketchConstraintIds, sketchSelectionIds: [] }),
  setSketchFrozen: (sketchFrozenEntityIds) => set({ sketchFrozenEntityIds }),
  setSketchProblems: (sketchProblemConstraintIds) =>
    set((state) =>
      state.sketchProblemConstraintIds.length === sketchProblemConstraintIds.length &&
      state.sketchProblemConstraintIds.every(
        (id, index) => id === sketchProblemConstraintIds[index],
      )
        ? state
        : { sketchProblemConstraintIds },
    ),
  setSketchAutoHighlight: (sketchAutoHighlightIds) =>
    set((state) =>
      state.sketchAutoHighlightIds.length === sketchAutoHighlightIds.length &&
      state.sketchAutoHighlightIds.every((id, index) => id === sketchAutoHighlightIds[index])
        ? state
        : { sketchAutoHighlightIds },
    ),
  setSketchHover: (sketchHoverIds) =>
    set((state) =>
      state.sketchHoverIds.length === sketchHoverIds.length &&
      state.sketchHoverIds.every((id, index) => id === sketchHoverIds[index])
        ? state
        : { sketchHoverIds },
    ),
  // The pointer reports the same operation many times in a row; only a real
  // change of the operation or of the position it is shown at is stored.
  setHoveredFeature: (hoveredFeature) =>
    set((state) => {
      if (hoveredFeature === null) {
        return state.hoveredFeature === null ? state : { hoveredFeature: null };
      }
      const current = state.hoveredFeature;
      if (
        current &&
        current.featureId === hoveredFeature.featureId &&
        Math.abs(current.x - hoveredFeature.x) < 1 &&
        Math.abs(current.y - hoveredFeature.y) < 1
      ) {
        return state;
      }
      return { hoveredFeature };
    }),
  setSketchMagnetEnabled: (sketchMagnetEnabled) => {
    try {
      localStorage.setItem(SKETCH_MAGNET_KEY, String(sketchMagnetEnabled));
    } catch {
      // Ignore storage failures.
    }
    set({ sketchMagnetEnabled });
  },
  setSketchTool: (sketchTool) =>
    set((state) => ({
      sketchTool,
      sketchToolNonce: state.sketchToolNonce + 1,
      sketchAutoHighlightIds: [],
      sketchHoverIds: [],
    })),
  setSectionEnabled: (modelId, sectionEnabled) => {
    set((state) => {
      const sectionEnabledByModel = { ...state.sectionEnabledByModel, [modelId]: sectionEnabled };
      saveSectionMap(SECTION_ENABLED_KEY, sectionEnabledByModel);
      return {
        sectionEnabledByModel,
        pickingSectionFace: sectionEnabled ? state.pickingSectionFace : null,
        // Turning sections on shows the sketch plane by default.
        sketchSectionEnabledByModel: sectionEnabled
          ? { ...state.sketchSectionEnabledByModel, [modelId]: true }
          : state.sketchSectionEnabledByModel,
        // Turning sections on brings the panel out the way a hover would: their
        // switch is the first thing to reach for on the way in.
        ...(sectionEnabled ? { rightDockOpen: true } : {}),
      };
    });
    if (sectionEnabled) get().peekDock('right');
  },
  setSectionHandlesVisible: (modelId, visible) =>
    set((state) => {
      const sectionHandlesVisibleByModel = {
        ...state.sectionHandlesVisibleByModel,
        [modelId]: visible,
      };
      saveSectionMap(SECTION_HANDLES_KEY, sectionHandlesVisibleByModel);
      return { sectionHandlesVisibleByModel };
    }),
  setSketchSectionEnabled: (modelId, sketchSectionEnabled) =>
    set((state) => {
      const sketchSectionEnabledByModel = {
        ...state.sketchSectionEnabledByModel,
        [modelId]: sketchSectionEnabled,
      };
      saveSectionMap(SKETCH_SECTION_KEY, sketchSectionEnabledByModel);
      return { sketchSectionEnabledByModel };
    }),
}));

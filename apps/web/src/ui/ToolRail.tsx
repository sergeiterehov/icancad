import {
  activeModel,
  componentWouldCycle,
  projectComponents,
  type PrimitiveKind,
} from '@icancad/model';
import {
  Blend,
  Circle,
  Cone,
  Cuboid,
  Cylinder,
  Torus,
  Component as ComponentIcon,
  LayersArrowUp,
  Hexagon,
  Pill,
  Pyramid,
  Shapes,
  Square,
  SquareStack,
} from 'lucide-react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { arrayInputFromSelection } from '../quick/array';
import { booleanInputFromSelection } from '../quick/boolean';
import { edgeTreatmentTargetFromSelection } from '../quick/edgeTreatment';
import { extrudeInputFromSelection } from '../quick/extrude';
import { shellInputFromSelection } from '../quick/shell';
import { threadInputFromSelection } from '../quick/thread';
import { sketchPlaneFromSelection } from '../sketch/facePlane';
import { startSketchOnFace } from '../sketch/startSketchOnFace';
import { useDocumentStore } from '../stores/documentStore';
import { useKernelStore } from '../stores/kernelStore';
import { toggleContextMenu, type ContextMenuItem } from './ContextMenu';
import { useUiStore } from '../stores/uiStore';
import { IconButton } from './Controls';
import { EdgeToolIcon } from './edgeIcons';
import { ShellIcon, SketchIcon, ThreadIcon } from './featureIcons';

export function ToolRail() {
  const { t } = useTranslation();
  const activeSketchId = useUiStore((state) => state.activeSketchId);
  const setActiveSketch = useUiStore((state) => state.setActiveSketch);
  const addSketch = useDocumentStore((state) => state.addSketch);
  const addExtrude = useDocumentStore((state) => state.addExtrude);
  const addEdgeTreatment = useDocumentStore((state) => state.addEdgeTreatment);
  const addShell = useDocumentStore((state) => state.addShell);
  const addThread = useDocumentStore((state) => state.addThread);
  const addBoolean = useDocumentStore((state) => state.addBoolean);
  const addArray = useDocumentStore((state) => state.addArray);
  const addPrimitive = useDocumentStore((state) => state.addPrimitive);
  const addComponentInstance = useDocumentStore((state) => state.addComponentInstance);
  const project = useDocumentStore((state) => state.project);
  const activeId = project.activeSuperObjectId;
  // A component cannot be inserted into itself, directly or through another
  // component that already holds it. It stays in the list with the reason, so
  // the menu does not silently lose an entry the user expects to find.
  const components = projectComponents(project);
  const openSketchMenu = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const sideHint = { XY: 'sideTop', XZ: 'sideFront', YZ: 'sideRight' } as const;
    toggleContextMenu('sketch-menu', rect.left, rect.bottom + 6, [
      {
        id: 'face',
        label: t('sketch.chooseFace'),
        icon: <Hexagon size={14} />,
        onSelect: () => {
          // The new sketch takes over the selection, so read the selected face
          // first: it becomes the plane without another pick.
          const plane = sketchPlaneFromSelection(
            useDocumentStore.getState().selection,
            useKernelStore.getState().meshes,
          );
          startSketchOnFace(plane, t('features.sketch'));
        },
      },
      ...(['XY', 'XZ', 'YZ'] as const).map((plane) => ({
        id: plane,
        label: t(`sketch.${sideHint[plane]}`),
        hint: plane,
        ariaLabel: `${t(`sketch.${sideHint[plane]}`)} · ${t(`sketch.plane${plane}`)}`,
        icon: <Square size={14} />,
        onSelect: () => {
          const sketchId = addSketch(t('features.sketch'), plane);
          if (sketchId) setActiveSketch(sketchId);
        },
      })),
    ]);
  };

  const openPrimitiveMenu = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const create = (
      kind: PrimitiveKind,
      labelKey:
        | 'features.cube'
        | 'features.sphere'
        | 'features.cylinder'
        | 'features.cone'
        | 'features.torus'
        | 'features.pyramid'
        | 'features.capsule',
    ) => {
      addPrimitive(t(labelKey), kind);
    };
    const items: ContextMenuItem[] = [
      {
        id: 'box',
        label: t('features.cube'),
        icon: <Cuboid size={14} />,
        onSelect: () => create('box', 'features.cube'),
      },
      {
        id: 'sphere',
        label: t('features.sphere'),
        icon: <Circle size={14} />,
        onSelect: () => create('sphere', 'features.sphere'),
      },
      {
        id: 'cylinder',
        label: t('features.cylinder'),
        icon: <Cylinder size={14} />,
        onSelect: () => create('cylinder', 'features.cylinder'),
      },
      {
        id: 'cone',
        label: t('features.cone'),
        icon: <Cone size={14} />,
        onSelect: () => create('cone', 'features.cone'),
      },
      {
        id: 'torus',
        label: t('features.torus'),
        icon: <Torus size={14} />,
        onSelect: () => create('torus', 'features.torus'),
      },
      {
        id: 'pyramid',
        label: t('features.pyramid'),
        icon: <Pyramid size={14} />,
        onSelect: () => create('pyramid', 'features.pyramid'),
      },
      {
        id: 'capsule',
        label: t('features.capsule'),
        icon: <Pill size={14} />,
        onSelect: () => create('capsule', 'features.capsule'),
      },
    ];
    // Only a project that has components gets the section: primitives alone
    // keep the menu as it was.
    if (components.length > 0) {
      items.push(
        { id: 'components-separator', separator: true },
        { id: 'components-heading', heading: t('components.heading') },
        ...components.map((component) => {
          const cycle = componentWouldCycle(project, activeId, component.id);
          return {
            id: `component:${component.id}`,
            label: component.name,
            icon: <ComponentIcon size={14} />,
            disabled: cycle,
            hint: cycle ? t('components.cannotInsertSelf') : undefined,
            onSelect: () => addComponentInstance(component.id),
          };
        }),
      );
    }
    toggleContextMenu('primitive-menu', rect.left, rect.bottom + 6, items);
  };

  return (
    <nav className="tool-rail" aria-label={t('panels.tools')}>
      {/* What is drawn first, then what is built from it, then what is done to
          the result (ADR 0030). */}
      <IconButton
        label={t('tools.sketch')}
        active={Boolean(activeSketchId)}
        data-menu-trigger="sketch-menu"
        onClick={openSketchMenu}
      >
        <SketchIcon size={17} />
      </IconButton>

      <div className="tool-separator" />

      <IconButton
        label={t('tools.primitives')}
        tooltip={t('tools.primitives')}
        data-menu-trigger="primitive-menu"
        onClick={openPrimitiveMenu}
      >
        <Shapes size={17} />
      </IconButton>

      <IconButton
        label={t('tools.extrude')}
        tooltip={t('tools.extrude')}
        onClick={() => {
          const store = useDocumentStore.getState();
          const input = extrudeInputFromSelection(
            activeModel(store.project),
            store.selection,
            useKernelStore.getState().meshes,
          );
          addExtrude(t('features.extrude'), input ?? undefined);
        }}
      >
        <LayersArrowUp size={17} />
      </IconButton>

      <IconButton
        label={t('tools.array')}
        tooltip={t('tools.array')}
        onClick={() => {
          const store = useDocumentStore.getState();
          const input = arrayInputFromSelection(activeModel(store.project), store.selection);
          // A picked body or operation is what the array repeats, so it opens
          // configured; only an empty one has to ask for its input.
          addArray(t('features.array'), input ?? undefined);
        }}
      >
        <SquareStack size={17} />
      </IconButton>

      <div className="tool-separator" />

      <IconButton
        label={t('tools.edgeTreatment')}
        tooltip={t('tools.edgeTreatment')}
        onClick={() => {
          const store = useDocumentStore.getState();
          const input = edgeTreatmentTargetFromSelection(
            activeModel(store.project),
            store.selection,
            useKernelStore.getState().meshes,
          );
          const id = addEdgeTreatment(t('features.edgeTreatment'), input ?? undefined);
          if (id && !input) useUiStore.getState().setPickingEdges(id);
        }}
      >
        <EdgeToolIcon size={17} />
      </IconButton>

      <IconButton
        label={t('tools.shell')}
        tooltip={t('tools.shell')}
        onClick={() => {
          const store = useDocumentStore.getState();
          const input = shellInputFromSelection(
            activeModel(store.project),
            store.selection,
            useKernelStore.getState().meshes,
          );
          const id = addShell(t('features.shell'), input ?? undefined);
          if (id && !input) useUiStore.getState().setPickingShellBodies(id);
        }}
      >
        <ShellIcon size={17} />
      </IconButton>

      <IconButton
        label={t('tools.thread')}
        tooltip={t('tools.thread')}
        onClick={() => {
          const store = useDocumentStore.getState();
          const input = threadInputFromSelection(
            activeModel(store.project),
            store.selection,
            useKernelStore.getState().meshes,
          );
          const id = addThread(t('features.thread'), input ?? undefined);
          if (id && !input) useUiStore.getState().setPickingThreadFaces(id);
        }}
      >
        <ThreadIcon size={17} />
      </IconButton>

      <IconButton
        label={t('tools.boolean')}
        tooltip={t('tools.boolean')}
        onClick={() => {
          // The first picked body starts the first list and every later one goes
          // to the second: a two-body selection creates a ready operation.
          const store = useDocumentStore.getState();
          const input = booleanInputFromSelection(activeModel(store.project), store.selection);
          addBoolean(t('features.boolean'), input);
        }}
      >
        <Blend size={17} />
      </IconButton>
    </nav>
  );
}

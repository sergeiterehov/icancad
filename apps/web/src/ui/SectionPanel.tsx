import { createId, objectName, type SectionPlane, type SketchFeature } from '@icancad/model';
import { ArrowLeftRight, Eye, EyeOff, Hexagon, Move3d, Plus, Rotate3d, Trash2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { hasSectionRotation, resolveSectionPlane } from '../sketch/sectionPlane';
import { useDocumentStore, useViewModel } from '../stores/documentStore';
import { useKernelStore } from '../stores/kernelStore';
import { useUiStore } from '../stores/uiStore';
import { IconButton, NumberField, ObjectPickerField, Switch } from './Controls';
import { bodyFaceNumber, geometryName } from './geometryNames';
import { Tooltip } from './Tooltip';

type Axis = 'x' | 'y' | 'z';

function axisNormal(axis: Axis): SectionPlane['normal'] {
  if (axis === 'x') return [1, 0, 0];
  if (axis === 'y') return [0, 1, 0];
  return [0, 0, 1];
}

/** A plane follows a face once the face tab is chosen, even before a pick. */
function onFace(plane: SectionPlane): boolean {
  return plane.face !== undefined;
}

function currentAxis(plane: SectionPlane): Axis {
  const [x, y, z] = plane.normal;
  if (Math.abs(x) >= Math.abs(y) && Math.abs(x) >= Math.abs(z)) return 'x';
  if (Math.abs(y) >= Math.abs(z)) return 'y';
  return 'z';
}

function NumericInput({
  label,
  value,
  suffix,
  onCommit,
  disabled,
}: {
  label: string;
  value: number;
  suffix?: string;
  onCommit: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <Tooltip content={label}>
      <NumberField
        label={label}
        value={value}
        allowNegative
        onCommit={onCommit}
        disabled={disabled}
        className="section-input"
        suffix={suffix ? <span className="section-input-suffix">{suffix}</span> : undefined}
      />
    </Tooltip>
  );
}

export function SectionPanel() {
  const { t } = useTranslation();
  const project = useViewModel();
  const planes = project.view.sectionPlanes;
  const setSectionPlanes = useDocumentStore((state) => state.setSectionPlanes);
  const meshes = useKernelStore((state) => state.meshes);
  const pickingSectionFace = useUiStore((state) => state.pickingSectionFace);
  const setPickingSectionFace = useUiStore((state) => state.setPickingSectionFace);
  const enabled = useUiStore((state) => state.sectionEnabledByModel[project.id] ?? true);
  const setSectionEnabled = useUiStore((state) => state.setSectionEnabled);
  const activeSketchId = useUiStore((state) => state.activeSketchId);
  const sketchSectionEnabled = useUiStore(
    (state) => state.sketchSectionEnabledByModel[project.id] ?? true,
  );
  const setSketchSectionEnabled = useUiStore((state) => state.setSketchSectionEnabled);
  const handlesVisible = useUiStore(
    (state) => state.sectionHandlesVisibleByModel[project.id] ?? true,
  );
  const setHandlesVisible = useUiStore((state) => state.setSectionHandlesVisible);

  const sketch = project.features.find(
    (feature): feature is SketchFeature =>
      feature.type === 'sketch' && feature.id === activeSketchId,
  );

  useEffect(() => {
    if (!pickingSectionFace) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPickingSectionFace(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pickingSectionFace, setPickingSectionFace]);

  useEffect(() => () => setPickingSectionFace(null), [setPickingSectionFace]);

  // The handles are a session setting, but a section the user removed by hand
  // takes them with it: the next plane starts with its grips on screen.
  const previousCount = useRef(planes.length);
  useEffect(() => {
    if (previousCount.current > 0 && planes.length === 0) setHandlesVisible(project.id, true);
    previousCount.current = planes.length;
  }, [planes.length, setHandlesVisible]);

  /** Writes a plane and forgets a turn that has come back to nothing. */
  const update = (id: string, patch: Partial<SectionPlane>) => {
    setSectionPlanes(
      planes.map((plane) => {
        if (plane.id !== id) return plane;
        const next = { ...plane, ...patch };
        if (!hasSectionRotation(next)) delete next.rotation;
        return next;
      }),
    );
  };

  /** A plane of the world axes: the origin, and the pose without a face or a turn. */
  const axisPose = (axis: Axis): Partial<SectionPlane> => ({
    normal: axisNormal(axis),
    origin: [0, 0, 0],
    face: undefined,
    rotation: undefined,
  });

  const addPlane = () => {
    const axis = (['y', 'x', 'z'] as const)[planes.length % 3]!;
    setSectionPlanes([
      ...planes,
      {
        id: createId('section'),
        name: t('section.plane', { index: planes.length + 1 }),
        origin: [0, 0, 0],
        normal: axisNormal(axis),
        offset: 0,
        visible: true,
      },
    ]);
  };

  return (
    <div className="panel" data-testid="section-panel">
      <header className="panel-header">
        <span>{t('section.title')}</span>
        {enabled && planes.length > 0 && (
          <IconButton
            label={handlesVisible ? t('section.hideHandles') : t('section.showHandles')}
            className="tiny"
            active={handlesVisible}
            data-testid="section-handles-toggle"
            onClick={() => setHandlesVisible(project.id, !handlesVisible)}
          >
            <Move3d size={14} />
          </IconButton>
        )}
        {enabled && (
          <IconButton
            label={t('section.add')}
            tooltip={t('section.add')}
            className="tiny"
            onClick={addPlane}
          >
            <Plus size={14} />
          </IconButton>
        )}
        {/* The switch closes the row: it is what turns the planes on and off, and
            what it takes away must never leave it in a different place. */}
        <Switch
          label={t('section.title')}
          checked={enabled}
          onChange={(checked) => setSectionEnabled(project.id, checked)}
        />
      </header>
      <div className="panel-body">
        {enabled && (
          <div className="panel-section section-panel-body">
            <div className="section-planes">
              {sketch && (
                <div className="section-plane sketch-plane">
                  <IconButton
                    label={sketchSectionEnabled ? t('section.hide') : t('section.show')}
                    onClick={() => setSketchSectionEnabled(project.id, !sketchSectionEnabled)}
                  >
                    {sketchSectionEnabled ? <Eye size={14} /> : <EyeOff size={14} />}
                  </IconButton>
                  <span className="section-plane-name">{t('section.sketchPlane')}</span>
                </div>
              )}
              {planes.map((plane) => {
                const face = plane.face ?? null;
                const linked = face ? resolveSectionPlane(plane, meshes).faceLinked : false;
                // A face whose body has no mesh yet is still loading, not lost.
                const loading =
                  face !== null &&
                  !meshes[face.bodyId] &&
                  project.bodies.some((body) => body.id === face.bodyId);
                const invalid = Boolean(face) && !linked && !loading;
                return (
                  <div
                    key={plane.id}
                    className="section-plane"
                    data-hidden={plane.visible ? undefined : 'true'}
                  >
                    <IconButton
                      label={plane.visible ? t('section.hide') : t('section.show')}
                      onClick={() => update(plane.id, { visible: !plane.visible })}
                    >
                      {plane.visible ? <Eye size={14} /> : <EyeOff size={14} />}
                    </IconButton>
                    {onFace(plane) ? (
                      // The cross is there before a face is picked: it is the way
                      // back to a plane of the axes.
                      <div className="section-face">
                        <ObjectPickerField
                          compact
                          alwaysClear
                          disabled={!plane.visible}
                          label={t('section.selectFace')}
                          value={
                            face
                              ? geometryName(
                                  objectName(project, face.bodyId, 'Body'),
                                  bodyFaceNumber(meshes[face.bodyId], face.name),
                                )
                              : undefined
                          }
                          // The row is one line, so the empty picker says "face"
                          // in a word and leaves its room to the cross beside it.
                          placeholder={t('section.faceShort')}
                          icon={<Hexagon size={12} />}
                          active={pickingSectionFace === plane.id}
                          invalid={invalid}
                          onClick={() =>
                            setPickingSectionFace(pickingSectionFace === plane.id ? null : plane.id)
                          }
                          onClear={() => {
                            setPickingSectionFace(null);
                            update(plane.id, axisPose('x'));
                          }}
                          clearLabel={t('common.clear')}
                          testId="section-face-picker"
                        />
                      </div>
                    ) : (
                      <select
                        className="select compact section-select"
                        aria-label={t('section.axis')}
                        value={currentAxis(plane)}
                        disabled={!plane.visible}
                        onChange={(event) => {
                          if (event.target.value === 'face') {
                            update(plane.id, { face: null });
                            setPickingSectionFace(plane.id);
                            return;
                          }
                          setPickingSectionFace(null);
                          update(plane.id, axisPose(event.target.value as Axis));
                        }}
                      >
                        {(['x', 'y', 'z'] as const).map((axis) => (
                          <option key={axis} value={axis}>
                            {axis.toUpperCase()}
                          </option>
                        ))}
                        <option value="face">{t('section.faceShort')}</option>
                      </select>
                    )}
                    <div className="section-offset">
                      <NumericInput
                        label={t('section.offset')}
                        value={plane.offset}
                        suffix="mm"
                        disabled={!plane.visible}
                        onCommit={(offset) => update(plane.id, { offset })}
                      />
                    </div>
                    <IconButton
                      label={t('section.invert')}
                      className="section-invert"
                      active={plane.inverted}
                      disabled={!plane.visible}
                      onClick={() => update(plane.id, { inverted: !plane.inverted })}
                    >
                      <ArrowLeftRight size={14} />
                    </IconButton>
                    {hasSectionRotation(plane) && (
                      <IconButton
                        label={t('section.resetRotation')}
                        className="section-rotation"
                        active
                        disabled={!plane.visible}
                        data-testid="section-reset-rotation"
                        onClick={() => update(plane.id, { rotation: undefined })}
                      >
                        <Rotate3d size={14} />
                      </IconButton>
                    )}
                    <IconButton
                      label={t('section.remove')}
                      onClick={() => {
                        setPickingSectionFace(null);
                        setSectionPlanes(planes.filter((candidate) => candidate.id !== plane.id));
                      }}
                    >
                      <Trash2 size={14} />
                    </IconButton>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

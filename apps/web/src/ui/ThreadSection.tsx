import type { FaceCylinder } from '@icancad/kernel';
import {
  activeModel,
  ISO_METRIC_SIZES,
  isoMetricProfile,
  resolveBody,
  threadNominalDiameter,
  threadRootFlat,
  threadSleeveTolerance,
  threadSurfaceRadius,
  type BodyFaceRef,
  type Model,
  type ParamValue,
  type ThreadFeature,
  type ThreadProfile,
} from '@icancad/model';
import {
  Angle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpFromLine,
  ArrowsToAxisDashedVertical,
  Hexagon,
  LogIn,
  RotateCcw,
  RotateCw,
  SkipForward,
  ZodiacAquarius,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useResolvedFeature } from '../hooks/useResolvedFeature';
import { useDocumentStore } from '../stores/documentStore';
import { useKernelStore } from '../stores/kernelStore';
import { useUiStore } from '../stores/uiStore';
import { threadFaceGeometry } from '../quick/thread';
import {
  IconButton,
  InfoPopover,
  ParamField,
  PanelSection,
  Segmented,
  SegmentedTab,
} from './Controls';
import { ExtrudeOpIcon } from './featureIcons';
import { PickableSection, type PickableRow } from './PickableSection';

/** Colour of the body a picked face belongs to. */
function bodyColor(project: Model, bodyId: string): string | undefined {
  const body = project.bodies.find((candidate) => candidate.id === bodyId);
  return body ? resolveBody(project, body).color : undefined;
}

interface FaceRow {
  ref: BodyFaceRef;
  cylinder: FaceCylinder | null;
}

/**
 * Settings of the thread operation: how the material is removed or grown, the
 * profile, and where along each picked cylinder it runs.
 */
export function ThreadSection({ feature }: { feature: ThreadFeature }) {
  const { t } = useTranslation();
  const resolved = useResolvedFeature(feature);
  const project = useDocumentStore((state) => state.project);
  const model = activeModel(project);
  const meshes = useKernelStore((state) => state.meshes);
  const featureObjectErrors = useKernelStore((state) => state.featureObjectErrors);
  const featureBodyErrors = useKernelStore((state) => state.featureBodyErrors);
  const setThreadMode = useDocumentStore((state) => state.setThreadMode);
  const setThreadHand = useDocumentStore((state) => state.setThreadHand);
  const setThreadInverted = useDocumentStore((state) => state.setThreadInverted);
  const setThreadProfile = useDocumentStore((state) => state.setThreadProfile);
  const toggleThreadFace = useDocumentStore((state) => state.toggleThreadFace);
  const setFeatureParameter = useDocumentStore((state) => state.setFeatureParameter);
  const pickingThreadFaces = useUiStore((state) => state.pickingThreadFaces);
  const setPickingThreadFaces = useUiStore((state) => state.setPickingThreadFaces);

  const rows: FaceRow[] = feature.faceRefs.map((ref) => ({
    ref,
    cylinder: threadFaceGeometry(meshes[ref.bodyId], ref),
  }));
  const primary = rows.find((row) => row.cylinder)?.cylinder ?? null;
  const external = primary?.external ?? true;
  const profile = resolved?.profile ?? null;
  const height = profile ? Math.max(profile.pitch * 0.15, profile.height - profile.allowance) : 0;
  const rootFlat = profile
    ? threadRootFlat({
        pitch: profile.pitch,
        angle: profile.angle,
        height: profile.height,
        crestFlat: profile.crestFlat,
      })
    : 0;
  const nominal = profile ? threadNominalDiameter(profile) : null;

  const setProfile = (patch: Partial<ThreadProfile>) => setThreadProfile(feature.id, patch);
  // Every length in the panel is millimetres, and a hundredth of one is the
  // precision anyone reads: a preset's computed height comes back as 0.92, not
  // as 0.920145.
  const hundredths = (value: ParamValue): ParamValue =>
    typeof value === 'number' ? Math.round(value * 100) / 100 : value;
  const selectPreset = (value: string) => {
    if (value === 'custom') {
      setThreadProfile(feature.id, {
        ...feature.profile,
        standard: 'custom',
        size: undefined,
        pitch: hundredths(feature.profile.pitch),
        height: hundredths(feature.profile.height),
        crestFlat: hundredths(feature.profile.crestFlat),
      });
      return;
    }
    setThreadProfile(feature.id, isoMetricProfile(value, external));
  };

  const faceRows: PickableRow[] = rows.map((row, index) => {
    const color = bodyColor(model, row.ref.bodyId);
    const error =
      featureObjectErrors[feature.id]?.[row.ref.name] ??
      featureBodyErrors[feature.id]?.[row.ref.bodyId];
    const side = row.cylinder
      ? row.cylinder.external
        ? t('thread.external')
        : t('thread.internal')
      : '';
    const size = row.cylinder ? `Ø${(row.cylinder.radius * 2).toFixed(2)}` : '';
    const meta = [side, size].filter(Boolean).join(' · ');
    return {
      key: `${row.ref.bodyId}:${row.ref.name}`,
      icon: <Hexagon size={13} style={color ? { color } : undefined} />,
      name: t('sketch.face', { index: index + 1 }),
      meta,
      ...(error ? { error: t(`errors.${error}`, { defaultValue: error }) } : {}),
      onRemove: () => toggleThreadFace(feature.id, row.ref),
    };
  });

  const notes = rows.flatMap((row) => {
    if (!row.cylinder || !profile) return [];
    const surface = threadSurfaceRadius({
      faceRadius: row.cylinder.radius,
      external: row.cylinder.external,
      mode: feature.mode,
      height,
      nominalDiameter: nominal,
    });
    const tolerance = threadSleeveTolerance(height);
    if (nominal !== null && surface < row.cylinder.radius - tolerance) {
      return [t('thread.turnedDown', { value: (surface * 2).toFixed(2) })];
    }
    if (nominal !== null && surface > row.cylinder.radius + tolerance) {
      return [t('thread.builtUp', { value: (surface * 2).toFixed(2) })];
    }
    // The size the profile asks for, before the stock has a say: a thread that
    // cannot reach it is cut to the face instead, and that has to be said.
    const startsAtCrest = row.cylinder.external
      ? feature.mode === 'cut'
      : feature.mode === 'add';
    const ideal =
      nominal === null ? null : startsAtCrest ? nominal / 2 : nominal / 2 - height;
    if (ideal !== null && Math.abs(surface - ideal) > tolerance) {
      return [t('thread.undersized', { size: profile.size ?? '' })];
    }
    return [];
  });

  return (
    <>
      <PanelSection title={t('thread.hand')}>
        <Segmented ariaLabel={t('thread.hand')}>
          <SegmentedTab
            label={t('thread.right')}
            icon={<RotateCw size={12} />}
            active={feature.hand === 'right'}
            onClick={() => setThreadHand(feature.id, 'right')}
          />
          <SegmentedTab
            label={t('thread.left')}
            icon={<RotateCcw size={12} />}
            active={feature.hand === 'left'}
            onClick={() => setThreadHand(feature.id, 'left')}
          />
        </Segmented>
      </PanelSection>

      <PanelSection title={t('thread.mode')}>
        <Segmented ariaLabel={t('thread.mode')}>
          <SegmentedTab
            label={t('thread.cut')}
            icon={<ExtrudeOpIcon op="subtract" />}
            active={feature.mode === 'cut'}
            onClick={() => setThreadMode(feature.id, 'cut')}
          />
          <SegmentedTab
            label={t('thread.add')}
            icon={<ExtrudeOpIcon op="add" />}
            active={feature.mode === 'add'}
            onClick={() => setThreadMode(feature.id, 'add')}
          />
        </Segmented>
      </PanelSection>

      {/* A preset owns the numbers behind it, so they sit behind the question
          mark instead of in the panel; «Настроить» opens the same fields for
          editing. */}
      <PanelSection title={t('thread.standard')}>
        <div className="section-stack">
          <div className="dimension-row">
            <select
              className="select"
              aria-label={t('thread.size')}
              value={profile?.standard === 'iso-metric' ? (profile.size ?? '') : 'custom'}
              onChange={(event) => selectPreset(event.target.value)}
            >
              <option value="custom">{t('thread.configure')}</option>
              {(['coarse', 'fine'] as const).map((kind) => (
                <optgroup key={kind} label={t(`thread.${kind}`)}>
                  {ISO_METRIC_SIZES.filter((size) => size.kind === kind).map((size) => (
                    <option key={size.id} value={size.id}>
                      {size.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {/* A preset hides its numbers, so this is how they are read; a
                custom profile shows them as fields and needs no button. */}
            {profile && nominal !== null && (
              <InfoPopover
                label={t('thread.profileInfo')}
                title={profile.size ?? ''}
                rows={[
                  {
                    icon: <ZodiacAquarius size={13} />,
                    label: t('thread.pitch'),
                    value: `${(profile.pitch as number).toFixed(2)} mm`,
                  },
                  {
                    icon: <Angle size={13} />,
                    label: t('thread.angle'),
                    value: `${(profile.angle as number).toFixed(0)}°`,
                  },
                  {
                    icon: <LogIn size={13} />,
                    label: t('thread.height'),
                    value: `${(profile.height as number).toFixed(2)} mm`,
                  },
                  {
                    icon: <SkipForward size={13} />,
                    label: t('thread.crestFlat'),
                    value: `${(profile.crestFlat as number).toFixed(2)} mm`,
                  },
                  {
                    icon: <ArrowsToAxisDashedVertical size={13} />,
                    label: t('thread.allowance'),
                    value: `${(profile.allowance as number).toFixed(2)} mm`,
                  },
                  { label: t('thread.major'), value: `Ø${nominal.toFixed(2)}` },
                  {
                    label: t('thread.minor'),
                    value: `Ø${(nominal - height * 2).toFixed(2)}`,
                  },
                ]}
              />
            )}
          </div>

          {nominal === null && (
            <>
              <div className="dimension-row">
                <ParamField
                  icon={<ZodiacAquarius size={13} />}
                  label={t('thread.pitch')}
                  tooltip={t('thread.pitchHint')}
                  suffix="mm"
                  value={feature.profile.pitch}
                  resolved={profile?.pitch}
                  onCommit={(value) => setProfile({ pitch: value })}
                />
                <ParamField
                  icon={<Angle size={13} />}
                  label={t('thread.angle')}
                  tooltip={t('thread.angleHint')}
                  suffix="°"
                  value={feature.profile.angle}
                  resolved={profile?.angle}
                  onCommit={(value) => setProfile({ angle: value })}
                />
              </div>
              <div className="dimension-row">
                <ParamField
                  icon={<LogIn size={13} />}
                  label={t('thread.height')}
                  tooltip={t('thread.heightHint')}
                  suffix="mm"
                  value={feature.profile.height}
                  resolved={profile?.height}
                  onCommit={(value) => setProfile({ height: value })}
                />
                <ParamField
                  icon={<SkipForward size={13} />}
                  label={t('thread.crestFlat')}
                  tooltip={t('thread.crestFlatHint')}
                  suffix="mm"
                  allowZero
                  value={feature.profile.crestFlat}
                  resolved={profile?.crestFlat}
                  onCommit={(value) => setProfile({ crestFlat: value })}
                />
                <ParamField
                  icon={<ArrowsToAxisDashedVertical size={13} />}
                  label={t('thread.allowance')}
                  tooltip={t('thread.allowanceHint')}
                  suffix="mm"
                  allowZero
                  value={feature.profile.allowance}
                  resolved={profile?.allowance}
                  onCommit={(value) => setProfile({ allowance: value })}
                />
              </div>
              {rootFlat <= 0 && (
                <div className="panel-hint">{t('errors.THREAD_PROFILE_INVALID')}</div>
              )}
            </>
          )}
        </div>
      </PanelSection>

      <PanelSection title={t('thread.length')}>
        <div className="dimension-row">
          <ParamField
            icon={<ArrowUp size={13} />}
            label={t('thread.length')}
            tooltip={t('thread.lengthHint')}
            placeholder={t('thread.anyLength')}
            suffix="mm"
            allowZero
            blankValue={0}
            value={feature.length}
            resolved={resolved?.length}
            onCommit={(value) => setFeatureParameter(feature.id, 'length', value)}
          />
          <ParamField
            icon={<ArrowDown size={13} />}
            label={t('thread.second')}
            tooltip={t('thread.secondHint')}
            placeholder="0"
            suffix="mm"
            allowZero
            value={feature.secondLength}
            resolved={resolved?.secondLength}
            onCommit={(value) => setFeatureParameter(feature.id, 'secondLength', value)}
          />
          <span className="dimension-toggle">
            <IconButton
              label={t('thread.invert')}
              tooltip={t('thread.invertHint')}
              active={feature.inverted}
              className="dimension-toggle-button"
              onClick={() => setThreadInverted(feature.id, !feature.inverted)}
            >
              <ArrowUpDown size={15} />
            </IconButton>
          </span>
        </div>
      </PanelSection>

      <PanelSection title={t('thread.offset')}>
        <div className="dimension-row">
          <ParamField
            icon={<ArrowUpFromLine size={13} />}
            label={t('thread.offset')}
            tooltip={t('thread.offsetHint')}
            suffix="mm"
            allowNegative
            value={feature.offset}
            resolved={resolved?.offset}
            onCommit={(value) => setFeatureParameter(feature.id, 'offset', value)}
          />
        </div>
      </PanelSection>

      <PickableSection
        title={t('thread.targets')}
        count={faceRows.length}
        picking={pickingThreadFaces === feature.id}
        onTogglePicking={() =>
          setPickingThreadFaces(pickingThreadFaces === feature.id ? null : feature.id)
        }
        pickLabel={t('thread.pickFaces')}
        finishLabel={t('extrude.finishPick')}
        emptyHint={t('thread.emptyFaces')}
        pickHint={t('thread.pickHint')}
        removeLabel={t('thread.removeFace')}
        rows={faceRows}
      />

      {notes.length > 0 && (
        <PanelSection title={t('thread.notes')}>
          {[...new Set(notes)].map((note) => (
            <div key={note} className="panel-hint">
              {note}
            </div>
          ))}
        </PanelSection>
      )}
    </>
  );
}

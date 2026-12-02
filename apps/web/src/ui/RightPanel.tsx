import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentStore } from '../stores/documentStore';
import { useUiStore, type RightPanelTab } from '../stores/uiStore';
import { Inspector } from './Inspector';

/**
 * The settings of one thing at a time. The right panel is always about
 * settings, and the surfaces it can show are its tabs: the super-object itself,
 * whatever is selected, and the project. They are named after the kind of thing
 * they configure rather than after the thing, so the row reads the same in every
 * project. Sections are view state now, configured from the nav cube.
 */
export function RightPanel() {
  const { t } = useTranslation();
  const project = useDocumentStore((state) => state.project);
  const selection = useDocumentStore((state) => state.selection);
  const editingFeatureId = useDocumentStore((state) => state.editingFeatureId);
  const activeSketchId = useUiStore((state) => state.activeSketchId);
  const tab = useUiStore(
    (state) => state.rightPanelTabs[project.activeSuperObjectId] ?? 'superObject',
  );
  const setTab = useUiStore((state) => state.setRightPanelTab);
  const active = project.superObjects.find(
    (superObject) => superObject.id === project.activeSuperObjectId,
  );
  const activeId = project.activeSuperObjectId;

  const hasSelection = selection.length > 0 || editingFeatureId !== null || activeSketchId !== null;

  // A tab that has gone away — the selection was dropped, or sections moved to
  // the nav cube — gives the panel back to the super-object.
  const shown: RightPanelTab =
    tab === 'sections' || (tab === 'selection' && !hasSelection) ? 'superObject' : tab;
  useEffect(() => {
    if (shown !== tab) setTab(activeId, shown);
  }, [activeId, setTab, shown, tab]);

  // Selecting something opens its settings: the user picked the object to work
  // on it. A press inside the panel does not change what is selected here, so
  // the panel does not jump under the hand that reads it.
  const selectionKey = useMemo(() => {
    const subjects = selection
      .map((item) => `${item.kind}:${item.id}`)
      .sort()
      .join('|');
    return `${activeId}|${subjects}|${editingFeatureId ?? ''}|${activeSketchId ?? ''}`;
  }, [activeId, activeSketchId, editingFeatureId, selection]);
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!hasSelection) {
      // Nothing is picked any more, so the next pick is a new subject again.
      opened.current = null;
      return;
    }
    if (opened.current === selectionKey) return;
    opened.current = selectionKey;
    setTab(activeId, 'selection');
  }, [activeId, hasSelection, selectionKey, setTab, shown]);

  // The tab of the selection is named after the kind of thing it configures, so
  // the row never reads like a title of the object picked.
  const subjectLabel = useMemo(() => {
    if (activeSketchId !== null) return t('inspector.sketch');
    const item = selection[0];
    if (!item) return t('inspector.object');
    if (item.kind === 'feature' || item.kind === 'sketch') {
      const feature = active?.features.find((candidate) => candidate.id === item.id);
      if (feature) {
        return feature.type === 'sketch' ? t('inspector.sketch') : t('inspector.operation');
      }
    }
    if (item.kind === 'mesh') return t('inspector.mesh');
    if (item.kind === 'body') return t('inspector.body');
    return t('inspector.object');
  }, [active?.features, activeSketchId, selection, t]);

  // The row reads left to right as the thing in hand, the thing it belongs to,
  // then the project: words only, so it is read at a glance.
  const tabs: Array<{ id: RightPanelTab; label: string }> = [
    ...(hasSelection ? [{ id: 'selection' as const, label: subjectLabel }] : []),
    {
      id: 'superObject' as const,
      label: active?.type === 'component' ? t('model.component') : t('inspector.model'),
    },
    { id: 'project' as const, label: t('inspector.project') },
  ];
  const tabButton = (entry: { id: RightPanelTab; label: string }) => (
    <button
      key={entry.id}
      type="button"
      className="dock-settings-tab"
      data-active={shown === entry.id ? 'true' : undefined}
      aria-label={entry.label}
      aria-pressed={shown === entry.id}
      onClick={() => setTab(activeId, entry.id)}
    >
      <span className="dock-settings-tab-label">{entry.label}</span>
    </button>
  );

  return (
    <>
      <div className="dock-tabs" role="tablist" data-testid="right-panel-tabs">
        {tabs.map(tabButton)}
      </div>
      {shown === 'selection' ? (
        <Inspector scope="selection" />
      ) : shown === 'project' ? (
        <Inspector scope="project" />
      ) : (
        <Inspector scope="superObject" />
      )}
    </>
  );
}

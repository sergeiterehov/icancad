import { componentInstances, type Project } from '@icancad/model';
import { Boxes, Component as ComponentIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDocumentStore } from '../stores/documentStore';
import { PanelSection } from './Controls';

/**
 * The super-objects that hold an instance of the one on screen. It answers
 * "what would break if this changed". A click opens the place it is used and
 * selects the operation that depends on it, ready to be edited.
 */
export function SuperObjectUsage({ project }: { project: Project }) {
  const { t } = useTranslation();
  const setActiveModel = useDocumentStore((state) => state.setActiveModel);
  const select = useDocumentStore((state) => state.select);

  const usages = componentInstances(project).filter(
    (reference) => reference.feature.componentId === project.activeSuperObjectId,
  );
  if (usages.length === 0) return null;

  return (
    <PanelSection title={t('inspector.usage')} divided>
      <div className="selection-list" data-testid="super-object-usage">
        {usages.map(({ model, feature }) => (
          <button
            key={`${model.id}:${feature.id}`}
            type="button"
            className="selection-item"
            title={t('inspector.usageOpen', { name: model.name })}
            onClick={() => {
              setActiveModel(model.id);
              select({ kind: 'feature', id: feature.id });
            }}
          >
            <span className="tree-icon">
              {model.type === 'component' ? <ComponentIcon size={14} /> : <Boxes size={14} />}
            </span>
            <span className="tree-name">{model.name}</span>
          </button>
        ))}
      </div>
    </PanelSection>
  );
}

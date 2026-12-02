import { activeModel, componentUsage } from '@icancad/model';
import clsx from 'clsx';
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  Component as ComponentIcon,
  Copy,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentStore } from '../stores/documentStore';
import { useUiStore } from '../stores/uiStore';
import { IconButton } from './Controls';
import { showContextMenu, type ContextMenuItem } from './ContextMenu';
import { RenameInput } from './RenameInput';

/**
 * The project's super-objects above the object tree: a collapsed header names
 * the edited model, expanding it shows the project structure and the models in
 * it. The plus opens the list of super-object kinds; adding one starts naming it
 * at once, while renaming and deleting live in the row menu.
 */
export function ModelSwitcher() {
  const { t } = useTranslation();
  const project = useDocumentStore((state) => state.project);
  const setActiveModel = useDocumentStore((state) => state.setActiveModel);
  const addModel = useDocumentStore((state) => state.addModel);
  const addComponent = useDocumentStore((state) => state.addComponent);
  const convertModelToComponent = useDocumentStore((state) => state.convertModelToComponent);
  const duplicateModel = useDocumentStore((state) => state.duplicateModel);
  const requestComponentConvert = useUiStore((state) => state.requestComponentConvert);
  const renameModel = useDocumentStore((state) => state.renameModel);
  const deleteModel = useDocumentStore((state) => state.deleteModel);
  const expanded = useUiStore((state) => state.modelListExpanded);
  const setExpanded = useUiStore((state) => state.setModelListExpanded);
  const [renaming, setRenaming] = useState<string | null>(null);
  const model = activeModel(project);
  const onlyModel =
    project.superObjects.filter((superObject) => superObject.type === 'model').length <= 1;

  const menuItems = (modelId: string): ContextMenuItem[] => {
    const target = project.superObjects.find((superObject) => superObject.id === modelId);
    const isModel = target?.type === 'model';
    // A component an instance reads cannot lose its form, and the one model the
    // project keeps cannot go: the row says why instead of failing afterwards.
    const usedBy = target?.type === 'component' ? componentUsage(project, modelId).length : 0;
    return [
      {
        id: 'rename',
        label: t('model.rename'),
        icon: <Pencil size={14} />,
        onSelect: () => setRenaming(modelId),
      },
      {
        id: 'duplicate',
        label: t('model.duplicate'),
        icon: <Copy size={14} />,
        onSelect: () => void duplicateModel(modelId),
      },
      ...(isModel
        ? [
            {
              id: 'convert',
              label: t('model.convertToComponent'),
              icon: <ComponentIcon size={14} />,
              onSelect: () => convertModelToComponent(modelId, t('model.component')),
            },
          ]
        : [
            {
              id: 'convert',
              label: t('model.convertToModel'),
              icon: <Boxes size={14} />,
              disabled: usedBy > 0,
              hint: usedBy > 0 ? t('model.usedBy', { count: usedBy }) : undefined,
              onSelect: () => requestComponentConvert({ id: modelId, name: target?.name ?? '' }),
            },
          ]),
      {
        id: 'delete',
        label: t('model.delete'),
        icon: <Trash2 size={14} />,
        danger: true,
        disabled: usedBy > 0 || (isModel && onlyModel),
        hint:
          usedBy > 0
            ? t('model.usedBy', { count: usedBy })
            : isModel && onlyModel
              ? t('model.lastModel')
              : undefined,
        onSelect: () => deleteModel(modelId),
      },
    ];
  };

  return (
    <div className="model-switcher" data-testid="model-switcher">
      <div className="disclosure-header">
        <button
          type="button"
          className="disclosure-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? (
            <ChevronDown size={14} className="disclosure-chevron" aria-hidden="true" />
          ) : (
            <ChevronRight size={14} className="disclosure-chevron" aria-hidden="true" />
          )}
          <span className="disclosure-title">{expanded ? t('model.structure') : model.name}</span>
        </button>
        <IconButton
          label={t('model.add')}
          className="tiny"
          onClick={(event) =>
            showContextMenu(event, [
              {
                id: 'model',
                label: t('model.defaultName'),
                icon: <Boxes size={14} />,
                onSelect: () => {
                  const id = addModel(t('model.defaultName'));
                  if (!id) return;
                  setExpanded(true);
                  setRenaming(id);
                },
              },
              {
                id: 'component',
                label: t('model.componentDefaultName'),
                icon: <ComponentIcon size={14} />,
                onSelect: () => {
                  const id = addComponent(t('model.componentDefaultName'));
                  if (!id) return;
                  setExpanded(true);
                  setRenaming(id);
                },
              },
            ])
          }
        >
          <Plus size={14} />
        </IconButton>
      </div>

      {expanded && (
        <div className="model-list" role="list">
          {project.superObjects.map((superObject) => {
            const active = superObject.id === project.activeSuperObjectId;
            return (
              <div
                key={superObject.id}
                role="listitem"
                className={clsx('model-row', active && 'active')}
                onContextMenu={(event) => showContextMenu(event, menuItems(superObject.id))}
              >
                {renaming === superObject.id ? (
                  <span className="tree-main">
                    <span className="tree-icon">
                      {superObject.type === 'component' ? (
                        <ComponentIcon size={14} />
                      ) : (
                        <Boxes size={14} />
                      )}
                    </span>
                    <RenameInput
                      label={t('model.name')}
                      value={superObject.name}
                      onCommit={(name) => {
                        setRenaming(null);
                        renameModel(superObject.id, name);
                      }}
                      onCancel={() => setRenaming(null)}
                    />
                  </span>
                ) : (
                  <button
                    type="button"
                    className="tree-main"
                    aria-current={active ? 'true' : undefined}
                    onClick={() => setActiveModel(superObject.id)}
                    onDoubleClick={() => setRenaming(superObject.id)}
                  >
                    <span className="tree-icon">
                      {superObject.type === 'component' ? (
                        <ComponentIcon size={14} />
                      ) : (
                        <Boxes size={14} />
                      )}
                    </span>
                    <span className="tree-name">{superObject.name}</span>
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div className="model-switcher-divider" />
    </div>
  );
}

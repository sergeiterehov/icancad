import {
  componentIssues,
  createId,
  type ComponentParameter,
  type Model,
  type ParameterUnit,
} from '@icancad/model';
import {
  Asterisk,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Hash,
  Plus,
  Trash2,
  Type,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentStore } from '../stores/documentStore';
import { useFormulaStore } from '../stores/formulaStore';
import { DraftField, FieldMark, IconButton, PanelSection } from './Controls';
import { showContextMenu } from './ContextMenu';
import { formulaMessage } from './formulaMessage';
import { Tooltip } from './Tooltip';

/** The unit a value is measured in, as the field writes it. */
export function unitLabel(unit: ComponentParameter['unit']): string {
  if (unit === 'mm') return 'mm';
  if (unit === 'deg') return '°';
  return '';
}

/**
 * The form of the component being edited: one row per parameter, with a header
 * over the columns so the row does not have to explain itself. The second
 * level — the visible name, the description, deleting — opens inside the row,
 * so nothing is hidden behind another popover.
 */
export function ComponentParametersSection({ component }: { component: Model }) {
  const { t } = useTranslation();
  const parameters = component.parameters ?? [];
  const update = useDocumentStore((state) => state.updateComponentParameter);
  const add = useDocumentStore((state) => state.addComponentParameter);
  const remove = useDocumentStore((state) => state.removeComponentParameter);
  const project = useDocumentStore((state) => state.project);
  const resolution = useFormulaStore((state) => state.resolution);
  const [openId, setOpenId] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);

  const issues = componentIssues(project).filter(
    (issue) => issue.componentId === component.id && issue.parameterId !== undefined,
  );

  const addParameter = () => {
    const parameter: ComponentParameter = {
      id: createId('param'),
      name: '',
      title: '',
      type: 'number',
      unit: 'mm',
      default: '',
    };
    add(component.id, parameter);
    setOpenId(null);
    setFreshId(parameter.id);
  };

  const changeKind = (
    parameter: ComponentParameter,
    type: ComponentParameter['type'],
    unit: ParameterUnit,
  ) => {
    if (parameter.type === type && (parameter.unit ?? 'none') === unit) return;
    update(component.id, parameter.id, { type, unit });
  };

  const error = (parameter: ComponentParameter) =>
    issues.find((issue) => issue.parameterId === parameter.id)?.message ??
    formulaMessage(t, resolution?.variableErrors[parameter.name]);

  return (
    <PanelSection
      title={t('components.parameters')}
      testId="component-parameters"
      divided
      action={
        <IconButton
          label={t('components.addParameter')}
          tooltip={t('components.addParameter')}
          className="tiny"
          onClick={addParameter}
        >
          <Plus size={14} />
        </IconButton>
      }
    >
      {parameters.length > 0 && (
        <div className="parameter-table" role="list">
          <div className="parameter-table-head" aria-hidden="true">
            <span>{t('inspector.parameterType')}</span>
            <span>
              {t('components.code')} <Asterisk size={8} />
            </span>
            <span>{t('inspector.parameterDefault')}</span>
            <span />
          </div>
          {parameters.map((parameter) => {
            const message = error(parameter);
            const open = openId === parameter.id;
            const incomplete = parameter.name.trim() === '';
            return (
              <div
                className="parameter-table-row"
                role="listitem"
                key={parameter.id}
                data-open={open ? 'true' : undefined}
              >
                <div className="parameter-table-main">
                  <button
                    type="button"
                    className="parameter-type"
                    aria-label={t('inspector.parameterType')}
                    data-testid="parameter-type"
                    onClick={(event) =>
                      showContextMenu(event, [
                        {
                          id: 'number-mm',
                          label: `${t('formula.typeNumber')} · mm`,
                          icon: <Hash size={14} />,
                          checked: parameter.type === 'number' && parameter.unit === 'mm',
                          onSelect: () => changeKind(parameter, 'number', 'mm'),
                        },
                        {
                          id: 'number-deg',
                          label: `${t('formula.typeNumber')} · °`,
                          icon: <Hash size={14} />,
                          checked: parameter.type === 'number' && parameter.unit === 'deg',
                          onSelect: () => changeKind(parameter, 'number', 'deg'),
                        },
                        {
                          id: 'number-none',
                          label: t('components.bareNumber'),
                          icon: <Hash size={14} />,
                          checked:
                            parameter.type === 'number' && (parameter.unit ?? 'none') === 'none',
                          onSelect: () => changeKind(parameter, 'number', 'none'),
                        },
                        {
                          id: 'string',
                          label: t('formula.typeString'),
                          icon: <Type size={14} />,
                          checked: parameter.type === 'string',
                          onSelect: () => changeKind(parameter, 'string', 'none'),
                        },
                      ])
                    }
                  >
                    {parameter.type === 'number' ? <Hash size={12} /> : <Type size={12} />}
                    {unitLabel(parameter.unit) && (
                      <span className="parameter-unit">{unitLabel(parameter.unit)}</span>
                    )}
                  </button>
                  <DraftField
                    label={`${parameter.name || t('components.unnamedParameter')} · ${t('components.codePlaceholder')}`}
                    value={parameter.name}
                    placeholder={t('components.codePlaceholder')}
                    autoFocus={freshId === parameter.id}
                    onCommit={(name) => {
                      setFreshId(null);
                      update(component.id, parameter.id, { name: name.trim() });
                    }}
                    suffix={
                      incomplete ? (
                        <Tooltip content={t('components.incompleteCode')}>
                          <FieldMark label={t('components.incompleteCode')}>
                            <CircleAlert size={12} />
                          </FieldMark>
                        </Tooltip>
                      ) : undefined
                    }
                  />
                  <DraftField
                    label={`${parameter.name || t('components.unnamedParameter')} · ${t('components.defaultPlaceholder')}`}
                    value={parameter.default}
                    placeholder={t('components.defaultPlaceholder')}
                    onCommit={(value) => update(component.id, parameter.id, { default: value })}
                  />
                  <IconButton
                    label={open ? t('components.hideDetails') : t('components.parameterDetails')}
                    tooltip={open ? t('components.hideDetails') : t('components.parameterDetails')}
                    className="tiny"
                    aria-expanded={open}
                    onClick={() => setOpenId(open ? null : parameter.id)}
                  >
                    {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  </IconButton>
                </div>
                {open && (
                  <div className="parameter-table-detail">
                    <DraftField
                      label={t('inspector.parameterTitle')}
                      caption={t('inspector.parameterTitle')}
                      value={parameter.title}
                      placeholder={parameter.name}
                      onCommit={(title) => update(component.id, parameter.id, { title })}
                    />
                    <DraftField
                      label={t('components.description')}
                      caption={t('components.description')}
                      value={parameter.description ?? ''}
                      onCommit={(description) =>
                        update(component.id, parameter.id, {
                          description: description.trim() || undefined,
                        })
                      }
                    />
                    <button
                      type="button"
                      className="component-delete"
                      onClick={() => {
                        setOpenId(null);
                        remove(component.id, parameter.id);
                      }}
                    >
                      <Trash2 size={13} />
                      {t('components.deleteParameter')}
                    </button>
                  </div>
                )}
                {message && <p className="variable-error">{message}</p>}
              </div>
            );
          })}
        </div>
      )}
    </PanelSection>
  );
}

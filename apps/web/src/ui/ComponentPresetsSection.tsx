import { createId, type ComponentPreset, type Model } from '@icancad/model';
import { Circle, CircleDot, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDocumentStore } from '../stores/documentStore';
import { useFormulaStore } from '../stores/formulaStore';
import { useUiStore } from '../stores/uiStore';
import { ComponentParameterValues, type ParameterValueRow } from './ComponentParameterValues';
import { DraftField, IconButton, PanelSection } from './Controls';

function uniquePresetName(taken: string[], base: string): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let index = 2; ; index += 1) {
    const candidate = `${base} ${index}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * The variants of the component, in the same form as its parameters: one list,
 * the chosen row is what the editor builds, and its values are the same fields
 * an instance is given. "Default" is the component as it is stored, so its
 * values are shown but not typed in.
 */
export function ComponentPresetsSection({ component }: { component: Model }) {
  const { t } = useTranslation();
  const addPreset = useDocumentStore((state) => state.addComponentPreset);
  const updatePreset = useDocumentStore((state) => state.updateComponentPreset);
  const removePreset = useDocumentStore((state) => state.removeComponentPreset);
  const active = useUiStore((state) => state.componentPresets[component.id] ?? null);
  const setPreset = useUiStore((state) => state.setComponentPreset);
  const resolution = useFormulaStore((state) => state.resolution);

  const presets = component.presets ?? [];
  const parameters = (component.parameters ?? []).filter(
    (parameter) => parameter.name.trim() !== '',
  );
  const selected = presets.find((candidate) => candidate.id === active) ?? null;

  // A component with no form has no variants: the section stays out of the way
  // until there is a parameter a preset could set.
  if (parameters.length === 0) return null;

  const createPreset = () => {
    const preset: ComponentPreset = {
      id: createId('preset'),
      name: uniquePresetName(
        presets.map((candidate) => candidate.name),
        t('components.preset'),
      ),
      values: {},
    };
    addPreset(component.id, preset);
    setPreset(component.id, preset.id);
  };

  const rows = (target: ComponentPreset | null): ParameterValueRow[] =>
    parameters.map((parameter) => ({
      parameter,
      text: target ? (target.values[parameter.id] ?? '') : parameter.default,
      placeholder: target
        ? parameter.default.trim() || t('components.defaultPlaceholder')
        : t('components.defaultPlaceholder'),
      resolved: resolution?.variableValues[parameter.name],
    }));

  const setValue = (target: ComponentPreset, parameterId: string, text: string) => {
    const values = { ...target.values };
    if (text.trim() === '') delete values[parameterId];
    else values[parameterId] = text;
    updatePreset(component.id, target.id, { values });
  };

  const choice = (id: string | null, label: string, testId: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={active === id}
      className="preset-choice"
      data-active={active === id ? 'true' : undefined}
      data-testid={testId}
      onClick={() => setPreset(component.id, id)}
    >
      {active === id ? <CircleDot size={13} /> : <Circle size={13} />}
      <span className="preset-choice-name">{label}</span>
    </button>
  );

  return (
    <PanelSection
      title={t('components.presets')}
      testId="component-presets"
      divided
      action={
        <IconButton
          label={t('components.addPreset')}
          tooltip={t('components.addPreset')}
          className="tiny"
          onClick={createPreset}
        >
          <Plus size={14} />
        </IconButton>
      }
    >
      {presets.length === 0 ? null : (
        <>
          <div className="preset-list" role="radiogroup" aria-label={t('components.presets')}>
            {choice(null, t('components.defaultPreset'), 'preset-default')}
            {presets.map((preset) => choice(preset.id, preset.name, `preset-${preset.id}`))}
          </div>
          {selected ? (
            <>
              <DraftField
                label={t('components.name')}
                caption={t('components.name')}
                value={selected.name}
                autoFocus
                onCommit={(name) =>
                  updatePreset(component.id, selected.id, { name: name.trim() || selected.name })
                }
              />
              <ComponentParameterValues
                rows={rows(selected)}
                testId="preset-values"
                onChange={(parameterId, text) => setValue(selected, parameterId, text)}
              />
              <button
                type="button"
                className="component-delete"
                onClick={() => {
                  setPreset(component.id, null);
                  removePreset(component.id, selected.id);
                }}
              >
                <Trash2 size={13} />
                {t('components.deletePreset')}
              </button>
            </>
          ) : (
            <>
              <p className="panel-hint">{t('components.defaultValues')}</p>
              <ComponentParameterValues rows={rows(null)} disabled testId="preset-values" />
            </>
          )}
        </>
      )}
    </PanelSection>
  );
}

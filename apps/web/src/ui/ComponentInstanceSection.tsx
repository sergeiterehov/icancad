import { type ComponentInstanceFeature, type Model, type ParamValue } from '@icancad/model';
import { Scaling } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useResolvedFeature } from '../hooks/useResolvedFeature';
import { scaleFactor, scalePercent } from '../quick/transform';
import { useDocumentStore } from '../stores/documentStore';
import { useFormulaStore } from '../stores/formulaStore';
import { ParamField, PanelSection } from './Controls';
import { ComponentParameterValues, type ParameterValueRow } from './ComponentParameterValues';
import { formulaMessage } from './formulaMessage';

const AXES = ['X', 'Y', 'Z'] as const;
const AXIS_INDEX = [0, 1, 2] as const;

/** The percentage the field shows for a parameter that stores a factor. */
function percentOf(value: ParamValue): ParamValue {
  return typeof value === 'number' ? scalePercent(value) : value;
}

function factorOf(value: ParamValue): ParamValue {
  return typeof value === 'number' ? scaleFactor(value) : { formula: `(${value.formula}) / 100` };
}

/** The text a field shows for an override: empty means "the default". */
function overrideText(value: ParamValue | string | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value;
  return `=${value.formula}`;
}

function parseOverride(text: string): ParamValue | string | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (trimmed.startsWith('=')) return { formula: trimmed.slice(1) };
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : { formula: trimmed };
}

/** The parameter values of one instance and the transform that places it. */
export function ComponentInstanceSection({
  feature,
  component,
}: {
  feature: ComponentInstanceFeature;
  component: Model;
}) {
  const { t } = useTranslation();
  const geometry = useResolvedFeature(feature);
  const setFeatureParameter = useDocumentStore((state) => state.setFeatureParameter);
  const setInstanceParameter = useDocumentStore((state) => state.setInstanceParameter);
  const formulaErrors = useFormulaStore((state) => state.resolution?.errors ?? {});
  const resolved = useFormulaStore((state) =>
    state.resolution?.model.features.find((candidate) => candidate.id === feature.id),
  );
  const resolvedParameters =
    resolved && 'parameters' in resolved ? (resolved.parameters ?? {}) : {};
  const paramError = (path: string) => formulaMessage(t, formulaErrors[feature.id]?.[path]);

  const rows: ParameterValueRow[] = (component.parameters ?? [])
    .filter((parameter) => parameter.name.trim() !== '')
    .map((parameter) => ({
      parameter,
      text: overrideText(feature.parameters?.[parameter.id]),
      placeholder: parameter.default.trim() || t('components.defaultPlaceholder'),
      resolved: resolvedParameters[parameter.id],
      error: paramError(`parameters.${parameter.id}`),
    }));

  return (
    <>
      {rows.length > 0 && (
        <PanelSection title={t('inspector.parameters')} divided>
          <ComponentParameterValues
            rows={rows}
            testId="instance-parameters"
            onChange={(parameterId, text) =>
              setInstanceParameter(feature.id, parameterId, parseOverride(text))
            }
          />
        </PanelSection>
      )}

      <PanelSection title={t('transform.position')} titleAs="label" divided>
        <div className="dimension-row">
          {AXES.map((axis, index) => (
            <ParamField
              key={axis}
              axis={axis}
              allowNegative
              label={`${t(`inspector.position${axis}` as never)} · mm`}
              suffix="mm"
              value={feature.transform.translation[index]!}
              resolved={geometry?.transform.translation[index]}
              error={paramError(`transform.translation.${index}`)}
              onCommit={(value) =>
                setFeatureParameter(feature.id, `transform.translation.${index}`, value)
              }
            />
          ))}
        </div>
      </PanelSection>

      <PanelSection title={t('transform.rotation')} titleAs="label">
        <div className="dimension-row">
          {AXIS_INDEX.map((index) => (
            <ParamField
              key={index}
              axis={AXES[index]!}
              allowNegative
              label={t('sketch.rotationAxis', { axis: AXES[index]! })}
              suffix="°"
              value={feature.transform.rotation[index]!}
              resolved={geometry?.transform.rotation[index]}
              error={paramError(`transform.rotation.${index}`)}
              onCommit={(value) =>
                setFeatureParameter(feature.id, `transform.rotation.${index}`, value)
              }
            />
          ))}
        </div>
      </PanelSection>

      <PanelSection title={t('transform.scale')} titleAs="label">
        <div className="dimension-row">
          <ParamField
            icon={<Scaling size={13} />}
            label={t('transform.scale')}
            suffix="%"
            value={percentOf(feature.transform.scale)}
            resolved={geometry ? scalePercent(geometry.transform.scale) : undefined}
            error={paramError('transform.scale')}
            onCommit={(value) =>
              setFeatureParameter(feature.id, 'transform.scale', factorOf(value))
            }
          />
        </div>
      </PanelSection>
    </>
  );
}

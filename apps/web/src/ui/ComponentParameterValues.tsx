import type { ComponentParameter } from '@icancad/model';
import { CircleHelp, Hash, Type } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatNumber } from './format';
import { unitLabel } from './ComponentParametersSection';
import { DraftField, FieldMark } from './Controls';
import { Tooltip } from './Tooltip';

/** One input of a values form: what the parameter is called and what it holds. */
export interface ParameterValueRow {
  parameter: ComponentParameter;
  /** Raw text of the field; empty means the default. */
  text: string;
  placeholder: string;
  /** The number or text the value resolves to, when it is known. */
  resolved?: number | string;
  error?: string;
}

/** Whether the text is an expression rather than a number or a literal. */
function isExpression(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === '' || trimmed.startsWith('=')) return false;
  return !Number.isFinite(Number(trimmed));
}

/** What a value field calls its parameter: the visible name, else the code. */
export function parameterLabel(parameter: ComponentParameter): string {
  return parameter.title.trim() || parameter.name.trim();
}

/**
 * The values of a component's parameters, filled in the same way wherever they
 * are collected: by an instance, by a preset and by the component itself.
 */
export function ComponentParameterValues({
  rows,
  onChange,
  disabled,
  testId,
}: {
  rows: readonly ParameterValueRow[];
  onChange?: (parameterId: string, text: string) => void;
  /** The component's own values are shown, not edited. */
  disabled?: boolean;
  testId?: string;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? 'en';
  return (
    <div className="parameter-values" data-testid={testId}>
      {rows.map(({ parameter, text, placeholder, resolved, error }) => {
        const label = parameterLabel(parameter);
        const expression = parameter.type === 'number' && isExpression(text);
        const caption = (
          <>
            {label}
            {parameter.description && (
              <Tooltip content={parameter.description}>
                <span
                  className="parameter-info"
                  role="img"
                  aria-label={parameter.description}
                  tabIndex={0}
                >
                  <CircleHelp size={11} />
                </span>
              </Tooltip>
            )}
          </>
        );
        return (
          <div className="parameter-value-field" key={parameter.id}>
            <DraftField
              label={label}
              caption={caption}
              value={text}
              display={
                expression
                  ? {
                      text:
                        resolved === undefined
                          ? '—'
                          : typeof resolved === 'number'
                            ? formatNumber(resolved, locale, 2)
                            : resolved,
                      accent: true,
                    }
                  : undefined
              }
              placeholder={placeholder}
              disabled={disabled}
              suffix={
                unitLabel(parameter.unit) ? (
                  <span className="dimension-unit">{unitLabel(parameter.unit)}</span>
                ) : (
                  <Tooltip
                    content={
                      parameter.type === 'number' ? t('formula.typeNumber') : t('formula.typeString')
                    }
                  >
                    <FieldMark>
                      {parameter.type === 'number' ? <Hash size={12} /> : <Type size={12} />}
                    </FieldMark>
                  </Tooltip>
                )
              }
              onCommit={(next) => onChange?.(parameter.id, next)}
            />
            {error && !disabled && <p className="variable-error">{error}</p>}
          </div>
        );
      })}
    </div>
  );
}

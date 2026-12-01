import { useTranslation } from 'react-i18next';
import { useDocumentStore } from '../stores/documentStore';
import { useUiStore } from '../stores/uiStore';
import { Button } from './Controls';

/** Turning a component back into a model drops its parameters and presets. */
export function ComponentConvertDialog() {
  const { t } = useTranslation();
  const request = useUiStore((state) => state.componentConvertRequest);
  const cancel = useUiStore((state) => state.cancelComponentConvert);
  const convert = useDocumentStore((state) => state.convertComponentToModel);

  if (!request) return null;

  return (
    <div className="dialog-backdrop" role="presentation" onClick={cancel}>
      <div
        className="dialog confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('model.convertTitle')}
        data-testid="component-convert-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="dialog-title">{t('model.convertTitle')}</h2>
        <p className="dialog-text">{t('model.convertText', { name: request.name })}</p>
        <div className="dialog-actions">
          <Button variant="ghost" className="dialog-cancel" onClick={cancel}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              cancel();
              convert(request.id);
            }}
          >
            {t('model.convertConfirm')}
          </Button>
        </div>
      </div>
    </div>
  );
}

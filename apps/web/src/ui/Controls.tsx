import clsx from 'clsx';
import { isFormula, type ParamValue } from '@icancad/model';
import { CircleHelp, TriangleAlert, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Tooltip } from './Tooltip';
import { formatNumber } from './format';
import { useContextMenuStore } from './ContextMenu';
import { formatStep, parseNumber, steppedValue, wheelStep } from './numberStep';
import { useDocumentStore } from '../stores/documentStore';

export function IconButton({
  label,
  tooltip,
  active,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  tooltip?: ReactNode;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip content={tooltip ?? label}>
      <button
        type="button"
        aria-label={label}
        data-active={active ? 'true' : undefined}
        className={clsx('icon-btn', className)}
        {...props}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/**
 * A `?` button and the panel it opens. A handful of read-only numbers that would
 * otherwise take a block of the inspector sits behind it instead.
 */
export function InfoPopover({
  label,
  title,
  rows,
}: {
  label: string;
  title?: string;
  rows: Array<{ icon?: ReactNode; label: string; value: ReactNode }>;
}) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number }>({ left: -9999, top: 0 });

  useEffect(() => {
    if (!open) return;
    // The panel hangs off the right of its button, but it must stay on screen:
    // it is measured once it is in the document and then pulled back inside the
    // viewport on both axes.
    const anchor = anchorRef.current?.getBoundingClientRect();
    const panel = popoverRef.current?.getBoundingClientRect();
    if (anchor && panel) {
      const margin = 8;
      const left = Math.max(
        margin,
        Math.min(anchor.right - panel.width, window.innerWidth - panel.width - margin),
      );
      const top = Math.max(
        margin,
        Math.min(anchor.bottom + 6, window.innerHeight - panel.height - margin),
      );
      setPosition({ left, top });
    }
    // The panel is a dialog, not a hover hint: it stays until the pointer lands
    // somewhere else, Escape is pressed, or the window moves under it.
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const dismiss = () => setOpen(false);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', dismiss);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [open]);

  return (
    <span className="info-popover-anchor" ref={anchorRef}>
      <IconButton
        label={label}
        tooltip={label}
        active={open}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <CircleHelp size={13} />
      </IconButton>
      {open &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={title ?? label}
            className="kernel-popover info-popover"
            style={position}
          >
            {title && <span className="kernel-popover-title">{title}</span>}
            <div className="kernel-rows">
              {rows.map((row) => (
                <div key={row.label} className="kernel-row">
                  <span className="kernel-row-icon">
                    {row.icon}
                    {row.label}
                  </span>
                  <span>{row.value}</span>
                </div>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </span>
  );
}

/** Whether the row the tab sits in has folded its inactive labels to icons. */
const SegmentedCollapsed = createContext(false);

/** Where the slots of a row sit, and how much of a label each one shows. */
interface RowLayout {
  width: number;
  items: { width: number; label: number }[];
}

const MORPH_MS = 170;
const MORPH_EASING = 'cubic-bezier(0.2, 0, 0, 1)';

/** The system's "less motion" answer: the row still re-folds, it just lands. */
function reducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

/** A slot is the anchor when the tab has a bubble; the tab itself otherwise. */
function slotOf(child: Element): HTMLElement[] {
  const item = child as HTMLElement;
  const tab = item.firstElementChild;
  return item.classList.contains('segmented-anchor') && tab instanceof HTMLElement
    ? [item, tab]
    : [item];
}

function rowLayout(element: HTMLElement): RowLayout {
  const rect = element.getBoundingClientRect();
  return {
    width: rect.width,
    items: Array.from(element.children, (child) => {
      const item = child as HTMLElement;
      const label = item.querySelector<HTMLElement>('.segmented-tab-label');
      // A folded label keeps its box in the flow at zero width, so its text is
      // still measurable; a visible one is clipped by the slot, never by its
      // own max-width, which is what the morph would animate.
      const hidden = label?.parentElement?.dataset.labelHidden === 'true';
      return {
        width: item.getBoundingClientRect().width,
        label: label && !hidden ? label.scrollWidth : 0,
      };
    }),
  };
}

/** What the row is showing, and how wide the panel lets it be. */
function rowKey(element: HTMLElement): string {
  const width = Math.round(element.getBoundingClientRect().width * 10);
  const slots = Array.from(element.children, (child) => {
    const item = child as HTMLElement;
    const tab = item.matches('.segmented-tab') ? item : item.querySelector('.segmented-tab');
    return [
      item.className,
      tab?.getAttribute('data-active') ?? '',
      tab?.getAttribute('data-label-hidden') ?? '',
      tab?.textContent ?? '',
    ].join('|');
  });
  return `${width}#${slots.join('~')}`;
}

export function Segmented({
  ariaLabel,
  compact,
  children,
}: {
  ariaLabel: string;
  /** The row shrinks to its tabs instead of filling the panel. */
  compact?: boolean;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const folded = useRef(false);
  // The very first fold is the row's arrival, not a change of what it shows:
  // it lands in its folded shape instead of morphing into it.
  const arrived = useRef(false);
  // No morph of any kind before the row has painted once: a control that has
  // just appeared sets its first layout without animating into it.
  const settled = useRef(false);
  const layout = useRef<RowLayout | null>(null);
  const shown = useRef<string | null>(null);
  const running = useRef<Animation[]>([]);

  const stop = useCallback(() => {
    running.current.forEach((animation) => animation.cancel());
    running.current = [];
  }, []);

  const moving = useCallback(
    () => running.current.some((animation) => animation.playState === 'running'),
    [],
  );

  // A row that cannot hold every label keeps the whole word only on the active
  // tab and folds the rest into their icons. Whether they fit is read in a
  // measuring pass: the row lays its tabs out with their full labels for one
  // synchronous read and drops the attribute again before the browser paints.
  const measure = useCallback(
    (fromResize = false) => {
      const element = row.current;
      if (!element) return;
      element.dataset.measure = 'true';
      const fits = element.scrollWidth <= element.clientWidth + 1;
      delete element.dataset.measure;
      const first = !arrived.current;
      arrived.current = true;
      if (folded.current === !fits) {
        // A resize moves the tabs without a render, so the snapshot the next
        // morph starts from would go stale. Refresh it unless a morph of its
        // own is still in flight.
        if (fromResize && !moving()) layout.current = rowLayout(element);
        return;
      }
      stop();
      // The row's first appearance settles straight into its folded shape: there
      // is nothing it is morphing from, so no snapshot is taken for the morph
      // that a first fold would otherwise play.
      if (first) {
        folded.current = !fits;
        setCollapsed(!fits);
        return;
      }
      // Folding changes the layout in this very pass: remember where the slots
      // sit at this width, so the morph starts from the squeezed row instead of
      // from the layout of the previous render.
      layout.current = rowLayout(element);
      folded.current = !fits;
      setCollapsed(!fits);
    },
    [moving, stop],
  );

  useLayoutEffect(() => {
    measure();
  });

  useEffect(() => {
    const element = row.current;
    if (!element) return;
    // A panel that is resized (a pinned inspector, a narrower window) re-decides
    // whether the labels still fit.
    const observer = new ResizeObserver(() => measure(true));
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure]);

  // The row settles one frame after it appears: its first layout, folded or
  // not, is written without a transition.
  useEffect(() => {
    settled.current = false;
    const id = requestAnimationFrame(() => {
      settled.current = true;
    });
    return () => cancelAnimationFrame(id);
  }, []);

  // Morph the row from where its slots were to where they are. The widths add
  // up to the container, so freezing the flex sharing while they animate cannot
  // leave a gap; the labels are clipped by their own max-width at the same
  // time, so a word grows out of the icon instead of popping in.
  //
  // A click on a tab re-renders the whole panel, and every one of those renders
  // passes through here. Only a row that actually shows something different is
  // a morph: measuring on the others would read the widths mid-flight and
  // restart the animation from its own end.
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const key = rowKey(element);
    if (key === shown.current) return;
    shown.current = key;
    stop();
    const next = rowLayout(element);
    const previous = layout.current;
    layout.current = next;
    // The first paint of a control that has just appeared is its placement, not
    // a move: it lands where it belongs instead of morphing into place.
    if (!settled.current) return;
    // A resize is already a continuous movement, and two different sets of tabs
    // have nothing to move between.
    if (!previous || reducedMotion()) return;
    if (previous.items.length !== next.items.length) return;
    if (Math.abs(previous.width - next.width) > 0.5) return;

    Array.from(element.children).forEach((child, index) => {
      const from = previous.items[index];
      const to = next.items[index];
      if (!from || !to) return;
      const options: KeyframeAnimationOptions = { duration: MORPH_MS, easing: MORPH_EASING };
      // A frozen slot: the keyframes carry flex-grow/shrink 0 so the row does
      // not redistribute the space while the widths are in flight.
      if (Math.abs(from.width - to.width) > 0.5) {
        for (const target of slotOf(child)) {
          running.current.push(
            target.animate(
              [
                { width: `${from.width}px`, minWidth: '0px', flexGrow: '0', flexShrink: '0' },
                { width: `${to.width}px`, minWidth: '0px', flexGrow: '0', flexShrink: '0' },
              ],
              options,
            ),
          );
        }
      }
      const label = child.querySelector<HTMLElement>('.segmented-tab-label');
      if (label && Math.abs(from.label - to.label) > 0.5) {
        running.current.push(
          label.animate(
            [
              { maxWidth: `${from.label}px`, opacity: from.label > 0 ? 1 : 0 },
              { maxWidth: `${to.label}px`, opacity: to.label > 0 ? 1 : 0 },
            ],
            options,
          ),
        );
      }
    });
  });

  return (
    <div
      ref={row}
      className={clsx('segmented', compact && 'compact')}
      data-collapsed={collapsed ? 'true' : undefined}
      role="group"
      aria-label={ariaLabel}
    >
      <SegmentedCollapsed.Provider value={collapsed}>{children}</SegmentedCollapsed.Provider>
    </div>
  );
}

export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      className="switch"
      data-active={checked ? 'true' : undefined}
      onClick={() => onChange(!checked)}
    />
  );
}

// A tab is one option of a segmented switch. Labels never wrap: the row is a
// single line like the sketch plane selector.
export function SegmentedTab({
  label,
  icon,
  active,
  disabled,
  square,
  tooltip,
  onClick,
}: {
  label: string;
  icon?: ReactNode;
  active?: boolean;
  disabled?: boolean;
  /** A square tab: one symbol, as wide as it is tall. */
  square?: boolean;
  /** What the tab does, shown in its bubble under the name (ADR 0052). */
  tooltip?: string;
  onClick?: () => void;
}) {
  const collapsed = useContext(SegmentedCollapsed);
  // A square tab is a symbol always. In a folded row every inactive tab with a
  // symbol becomes one, so the active tab is the only word left on the line.
  const hidesLabel = icon !== undefined && (square === true || (collapsed && !active));
  // The name is not on the button, so the bubble has to carry it: the label
  // first, then the tab's own hint with a small offset under it.
  const named = square === true || hidesLabel;
  const bubble = named ? (
    tooltip ? (
      <span className="tooltip-stack">
        <span>{label}</span>
        <span className="tooltip-hint">{tooltip}</span>
      </span>
    ) : (
      label
    )
  ) : (
    tooltip
  );

  const tab = (
    <button
      type="button"
      className={clsx('segmented-tab', square && 'square')}
      data-active={active ? 'true' : undefined}
      data-label-hidden={hidesLabel ? 'true' : undefined}
      disabled={disabled}
      aria-pressed={active}
      aria-label={named ? label : undefined}
      onClick={onClick}
    >
      {icon ? (
        <span className="segmented-tab-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {/* A square tab with an icon is the symbol alone: the label is its name,
          for the screen reader and the bubble, not a word on the button. A tab
          folded by the row keeps its label in the DOM — the measuring pass
          needs it — and hides it with CSS instead. */}
      {square && icon ? null : <span className="segmented-tab-label">{label}</span>}
    </button>
  );

  if (bubble === null || bubble === undefined || bubble === '') return tab;
  return (
    <Tooltip content={bubble} className={clsx('segmented-anchor', named && 'narrow')}>
      {tab}
    </Tooltip>
  );
}

export function Button({
  variant = 'secondary',
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  'data-testid'?: string;
}) {
  return (
    <button type="button" className={clsx('btn', `btn-${variant}`, className)} {...props}>
      {children}
    </button>
  );
}

export function PanelSection({
  title,
  titleAs = 'heading',
  icon,
  action,
  divided,
  className,
  testId,
  children,
}: {
  /** Omitted when the control above already names the section. */
  title?: string;
  /**
   * A heading opens a section of the panel; a label names a cluster of fields
   * that belong together and reads like the name of a control.
   */
  titleAs?: 'heading' | 'label';
  icon?: ReactNode;
  action?: ReactNode;
  divided?: boolean;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={clsx('panel-section', divided && 'panel-section-divided', className)}
      data-testid={testId}
    >
      <header className="panel-section-header">
        {titleAs === 'label' ? (
          <span className="field-label">{title}</span>
        ) : (
          <span className="panel-section-title">
            {icon && <span className="panel-section-icon">{icon}</span>}
            {title}
          </span>
        )}
        {action}
      </header>
      {children}
    </section>
  );
}

/**
 * The one place an error is shown inside a panel: a strip from edge to edge of
 * its section, red text on a tinted background. Dialogs and pickers use it too,
 * so a failure always reads the same way.
 */
export function FormError({ title, message }: { title?: string; message: string }) {
  return (
    <div className="form-error" role="alert">
      {title && <span className="form-error-title">{title}</span>}
      <span>{message}</span>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}

/** A mark inside a field frame: the type of a value, the required star. */
export function FieldMark({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <span
      className="dimension-mark"
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? 'img' : undefined}
    >
      {children}
    </span>
  );
}

/** A button inside a field frame: the type of a parameter, the list of presets. */
export function FieldAction({
  label,
  tooltip,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  tooltip?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Tooltip content={tooltip ?? label}>
      <button type="button" className="dimension-action" aria-label={label} {...props}>
        {children}
      </button>
    </Tooltip>
  );
}

/** What a field shows while it is not being edited, when it is not its text. */
export interface FieldDisplay {
  text: string;
  /** The value was computed, so it reads in the accent colour. */
  accent?: boolean;
}

/**
 * The one text input of the app drawn in a field frame: a value is edited in a
 * draft and committed on Enter or when the field is left. A field that computes
 * something shows the result — in the accent colour — until it is focused.
 */
export function DraftField({
  label,
  caption,
  value,
  display,
  placeholder,
  onCommit,
  prefix,
  suffix,
  disabled,
  autoFocus,
  testId,
}: {
  label: string;
  /** A small label above the frame, as the inspector writes its fields. */
  caption?: ReactNode;
  value: string;
  /** What a resting field shows instead of `value`; the text itself by default. */
  display?: FieldDisplay;
  placeholder?: string;
  onCommit: (value: string) => void;
  prefix?: ReactNode;
  suffix?: ReactNode;
  disabled?: boolean;
  /** Takes the caret as soon as the field is drawn, for a value being written. */
  autoFocus?: boolean;
  testId?: string;
}) {
  const resting = display ?? { text: value };
  const [draft, setDraft] = useState(resting.text);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(resting.text);
  }, [resting.text, focused]);

  const frame = (
    <span
      className={clsx(
        'dimension-field',
        resting.accent && !focused && 'is-formula',
        disabled && 'is-disabled',
      )}
    >
      {prefix}
      <input
        className="dimension-input"
        aria-label={caption ? undefined : label}
        data-testid={testId}
        value={draft}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={() => {
          setFocused(true);
          setDraft(value);
        }}
        onBlur={() => {
          setFocused(false);
          if (draft !== value) onCommit(draft);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            setDraft(value);
            event.currentTarget.blur();
          }
        }}
      />
      {suffix}
    </span>
  );
  if (caption === undefined) return frame;
  return (
    <label className="field">
      <span className="field-label">{caption}</span>
      {frame}
    </label>
  );
}

export function TextField({
  label,
  value,
  onCommit,
  placeholder,
}: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commit = () => {
    const next = draft.trim();
    if (next && next !== value) onCommit(next);
    else setDraft(value);
  };

  return (
    <Field label={label}>
      <input
        className="input"
        value={draft}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            setDraft(value);
            event.currentTarget.blur();
          }
        }}
      />
    </Field>
  );
}

// An input-like control for picking one object in the viewport. The value is
// optional: an empty picker is only marked invalid when the caller says so.
export function ObjectPickerField({
  label,
  value,
  placeholder,
  icon,
  active,
  invalid,
  onClick,
  onClear,
  clearLabel,
  testId,
  compact = false,
  disabled = false,
  alwaysClear = false,
}: {
  label: string;
  value?: string;
  placeholder: string;
  icon: ReactNode;
  active?: boolean;
  invalid?: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Drops the picked object; the picker then holds nothing again. */
  onClear?: () => void;
  /** Name of the clear action, for its tooltip and its menu entry. */
  clearLabel?: string;
  testId?: string;
  /** Sits in a row of controls instead of a labelled form field. */
  compact?: boolean;
  disabled?: boolean;
  /** Shows the clear cross even when nothing is picked yet. */
  alwaysClear?: boolean;
}) {
  const openMenu = useContextMenuStore((state) => state.open);
  const clear = disabled ? undefined : value || alwaysClear ? onClear : undefined;
  const button = (
    <button
      type="button"
      className="picker-field"
      aria-label={compact ? label : undefined}
      data-active={active ? 'true' : undefined}
      data-invalid={invalid ? 'true' : undefined}
      data-testid={testId}
      data-always-clear={alwaysClear ? 'true' : undefined}
      disabled={disabled}
      onClick={onClick}
      // A single picker holds one object: Delete and Backspace drop it, and the
      // context menu offers the same thing for a mouse.
      onKeyDown={(event) => {
        if (!clear) return;
        if (event.key !== 'Delete' && event.key !== 'Backspace') return;
        event.preventDefault();
        clear();
      }}
      onContextMenu={(event) => {
        if (!clear || !clearLabel) return;
        event.preventDefault();
        openMenu(event.clientX, event.clientY, [
          { id: 'clear', label: clearLabel, icon: <X size={13} />, onSelect: clear },
        ]);
      }}
    >
      <span className="picker-field-icon" aria-hidden="true">
        {icon}
      </span>
      <span className={clsx('picker-field-value', !value && 'placeholder')}>
        {value ?? placeholder}
      </span>
      {clear && clearLabel && (
        <span
          className="picker-field-clear"
          role="button"
          tabIndex={-1}
          aria-label={clearLabel}
          title={clearLabel}
          onClick={(event) => {
            event.stopPropagation();
            clear();
          }}
        >
          <X size={12} />
        </span>
      )}
    </button>
  );
  if (compact) return button;
  return <Field label={label}>{button}</Field>;
}

/** A wheel notch is a hundred pixels; line-mode deltas are scaled to it. */
const WHEEL_NOTCH_PX = 100;

/**
 * Wheel stepping while the field has the caret. The listener is native because
 * React's wheel handlers are passive and could not keep the panel from
 * scrolling under the pointer. `active` re-attaches it when the input mounts.
 */
export function useWheelStep(
  ref: RefObject<HTMLInputElement | null>,
  onStep: (direction: number) => void,
  active = true,
) {
  const stepRef = useRef(onStep);
  stepRef.current = onStep;

  useEffect(() => {
    const input = ref.current;
    if (!input || !active) return;
    let accumulated = 0;
    const onWheel = (event: WheelEvent) => {
      // The panel keeps its own scrolling until the field is actually edited.
      if (document.activeElement !== input) return;
      // Pinch-zoom and browser zoom stay with the browser.
      if (event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const delta =
        event.deltaMode === 1
          ? event.deltaY * 40
          : event.deltaMode === 2
            ? event.deltaY * WHEEL_NOTCH_PX
            : event.deltaY;
      if (accumulated !== 0 && Math.sign(delta) !== Math.sign(accumulated)) accumulated = 0;
      accumulated += delta;
      if (Math.abs(accumulated) < WHEEL_NOTCH_PX) return;
      accumulated = 0;
      stepRef.current(-Math.sign(delta));
    };
    input.addEventListener('wheel', onWheel, { passive: false });
    return () => input.removeEventListener('wheel', onWheel);
  }, [ref, active]);
}

function useNumberDraft({
  value,
  onCommit,
  allowNegative = true,
}: {
  value: number;
  onCommit: (value: number) => void;
  allowNegative?: boolean;
}) {
  const [draft, setDraft] = useState(() => String(value));
  const beginWheelGesture = useDocumentStore((state) => state.beginWheelGesture);
  const endApplyGesture = useDocumentStore((state) => state.endApplyGesture);
  const cancelApplyGesture = useDocumentStore((state) => state.cancelApplyGesture);
  const inputRef = useRef<HTMLInputElement>(null);
  // The precision the user started from. It is not read back from the draft on
  // every notch: 12.3 keeps stepping by 0.1 after the value reaches 12.
  const step = useRef(wheelStep(String(value)));
  // The draft came from a wheel step, so it keeps the padding of that step.
  const stepping = useRef(false);
  const latest = useRef({ draft, value, onCommit });
  latest.current = { draft, value, onCommit };

  useEffect(() => {
    setDraft(stepping.current ? formatStep(value, step.current) : String(value));
  }, [value]);

  // The whole visit to the field is one edit: it is recorded when the field is
  // left, and dropped when the field disappears with the page.
  useEffect(() => () => endApplyGesture(), []);

  const accepts = (next: number) => Number.isFinite(next) && (allowNegative || next > 0);

  const change = (text: string) => {
    stepping.current = false;
    setDraft(text);
    step.current = wheelStep(text);
  };

  // Typing and focusing decide the precision, so a scroll keeps it.
  const focus = () => {
    // A new visit to a field never extends the gesture of the previous one.
    endApplyGesture();
    const current = latest.current;
    stepping.current = false;
    step.current = wheelStep(current.draft.trim() === '' ? String(current.value) : current.draft);
  };

  const commit = () => {
    endApplyGesture();
    const current = latest.current;
    const parsed = parseNumber(current.draft);
    if (!accepts(parsed)) {
      stepping.current = false;
      setDraft(String(current.value));
      return;
    }
    if (parsed !== current.value) current.onCommit(parsed);
    else {
      stepping.current = false;
      setDraft(String(current.value));
    }
  };

  useWheelStep(inputRef, (direction) => {
    const current = latest.current;
    if (current.draft.trim() === '') return;
    const parsed = parseNumber(current.draft);
    if (!Number.isFinite(parsed)) return;
    const next = steppedValue(parsed, step.current, direction);
    if (!accepts(next) || next === current.value) return;
    // The whole scroll is one undo step; a pause starts a new one.
    beginWheelGesture();
    stepping.current = true;
    setDraft(formatStep(next, step.current));
    current.onCommit(next);
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') event.currentTarget.blur();
    if (event.key === 'Escape') {
      cancelApplyGesture();
      stepping.current = false;
      setDraft(String(latest.current.value));
      event.currentTarget.blur();
    }
  };

  return { draft, change, focus, inputRef, commit, onKeyDown };
}

/**
 * The one numeric input of the app: themed by the classes of its frame, edited
 * in a draft and changed by one unit of the typed precision per wheel notch.
 */
export function NumberField({
  label,
  value,
  onCommit,
  allowNegative,
  className,
  inputClassName = 'input',
  prefix,
  suffix,
  trailing,
  testId,
  disabled,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  /** Positions are signed and may be zero; sizes are positive lengths. */
  allowNegative?: boolean;
  /** Frame around the input, e.g. `dimension-field`. */
  className?: string;
  inputClassName?: string;
  prefix?: ReactNode;
  suffix?: ReactNode;
  /** Mark after the input, e.g. the warning of a reduced value. */
  trailing?: ReactNode;
  testId?: string;
  disabled?: boolean;
}) {
  const field = useNumberDraft({ value, onCommit, allowNegative });
  return (
    <label className={className}>
      {prefix}
      <input
        ref={field.inputRef}
        className={inputClassName}
        inputMode="decimal"
        aria-label={label}
        value={field.draft}
        data-testid={testId}
        disabled={disabled}
        onChange={(event) => field.change(event.target.value)}
        onFocus={field.focus}
        onBlur={field.commit}
        onKeyDown={field.onKeyDown}
      />
      {suffix}
      {trailing}
    </label>
  );
}

export function DimensionField({
  axis,
  icon,
  label,
  tooltip,
  value,
  suffix,
  allowNegative,
  warning,
  onCommit,
}: {
  axis?: string;
  icon?: ReactNode;
  label: string;
  /** Longer explanation shown on hover; the label itself stays short. */
  tooltip?: ReactNode;
  value: number;
  suffix?: string;
  /** Positions are signed and may be zero; sizes are positive lengths. */
  allowNegative?: boolean;
  /** Shown as a yellow mark next to the field; the value was reduced. */
  warning?: string;
  onCommit: (value: number) => void;
}) {
  return (
    <Tooltip content={tooltip ?? label}>
      <NumberField
        label={label}
        value={value}
        allowNegative={allowNegative}
        onCommit={onCommit}
        className="dimension-field"
        inputClassName="dimension-input"
        prefix={
          icon ? (
            <span className="dimension-axis" aria-hidden="true">
              {icon}
            </span>
          ) : (
            <span className="dimension-axis">{axis}</span>
          )
        }
        suffix={suffix ? <span className="dimension-unit">{suffix}</span> : undefined}
        trailing={
          warning ? (
            <Tooltip content={warning}>
              <span className="dimension-warning" data-testid="dimension-warning">
                <TriangleAlert size={13} aria-hidden="true" />
                <span className="visually-hidden">{warning}</span>
              </span>
            </Tooltip>
          ) : undefined
        }
      />
    </Tooltip>
  );
}

const FORMULA_PREFIX = '=';

/** A draft is a formula when its leading non-space character is `=`. */
function isFormulaDraft(draft: string): boolean {
  return draft.trimStart().startsWith(FORMULA_PREFIX);
}

function formulaSource(draft: string): string {
  return draft.trimStart().slice(FORMULA_PREFIX.length).trim();
}

/** The text a field shows for an authored parameter. */
export function paramText(value: ParamValue): string {
  return isFormula(value) ? `${FORMULA_PREFIX}${value.formula}` : String(value);
}

/**
 * A numeric input that also takes a Python expression: `=` as the first
 * character switches the field to a formula. The field then shows the number it
 * computes and reveals the expression while focused.
 */
export function ParamField({
  axis,
  icon,
  label,
  tooltip,
  value,
  resolved,
  suffix,
  allowNegative,
  allowZero,
  blankValue,
  warning,
  error,
  placeholder,
  onCommit,
}: {
  axis?: string;
  icon?: ReactNode;
  label: string;
  /** Longer explanation shown on hover; the label itself stays short. */
  tooltip?: ReactNode;
  /** The authored parameter: a literal or a formula. */
  value: ParamValue;
  /** The formula result; undefined until the engine has one. */
  resolved?: number;
  suffix?: string;
  /** Positions are signed and may be zero; sizes are positive lengths. */
  allowNegative?: boolean;
  /** Shown as a yellow mark next to the field; the value was reduced. */
  warning?: string;
  /** Formula diagnostic shown in red; the field stays editable. */
  error?: string;
  /** Shown while the field is empty, which is how a size stays unset. */
  placeholder?: string;
  /** Zero is a value of its own here, not an input mistake. */
  allowZero?: boolean;
  /**
   * The number an empty field stands for. That number reads as an empty field,
   * so the placeholder names it rather than the field showing a bare zero.
   */
  blankValue?: number;
  onCommit: (value: ParamValue) => void;
}) {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? 'en';
  const formula = isFormula(value);
  const computed = resolved !== undefined && Number.isFinite(resolved) ? resolved : undefined;
  const text = paramText(value);
  // A driven field shows what it computes, in the accent colour; its formula
  // appears only while the field is being edited.
  const blank = blankValue !== undefined && typeof value === 'number' && value === blankValue;
  const display = error
    ? '—'
    : formula
      ? computed === undefined
        ? '—'
        : formatNumber(computed, locale, 2)
      : blank
        ? ''
        : text;
  const [draft, setDraft] = useState(display);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const step = useRef(wheelStep(text));
  // The draft came from a wheel step, so it keeps the padding of that step and
  // follows the value the parent accepted.
  const stepping = useRef(false);
  const beginWheelGesture = useDocumentStore((state) => state.beginWheelGesture);
  const endApplyGesture = useDocumentStore((state) => state.endApplyGesture);
  const cancelApplyGesture = useDocumentStore((state) => state.cancelApplyGesture);
  const latest = useRef({ draft, value, resolved, onCommit });
  latest.current = { draft, value, resolved, onCommit };

  // An unchanged authored value replaces the draft; a focused field keeps what
  // is being typed. The text, not the object, is the identity: a parent may
  // build `{ formula }` inline on every render.
  useEffect(() => {
    if (!focused) {
      setDraft(display);
      return;
    }
    // A wheel step changes the resolved value, not the authored text. Keep the
    // field showing the number it landed on while the scroll continues.
    if (stepping.current) {
      const shown = typeof value === 'number' ? value : computed;
      if (shown !== undefined) setDraft(formatStep(shown, step.current));
    }
  }, [display, focused, value, computed]);

  // The whole visit to the field is one edit, like the plain numeric field.
  useEffect(() => () => endApplyGesture(), [endApplyGesture]);

  const accepts = (next: number) =>
    Number.isFinite(next) && (allowNegative || (allowZero ? next >= 0 : next > 0));

  const commit = () => {
    endApplyGesture();
    const current = latest.current;
    const text = current.draft.trim();
    stepping.current = false;
    if (isFormulaDraft(text)) {
      const source = formulaSource(text);
      // An empty expression is not a formula: the saved value comes back.
      if (!source) {
        setDraft(paramText(current.value));
        return;
      }
      if (!isFormula(current.value) || current.value.formula !== source) {
        current.onCommit({ formula: source });
      }
      setDraft(`${FORMULA_PREFIX}${source}`);
      return;
    }
    // An emptied field keeps the number it stands for, which is how "no length"
    // and "no second direction" are written down.
    const cleared = text === '' && blankValue !== undefined;
    const parsed = cleared ? blankValue! : parseNumber(text);
    if (!accepts(parsed)) {
      setDraft(paramText(current.value));
      return;
    }
    if (typeof current.value !== 'number' || parsed !== current.value) current.onCommit(parsed);
    setDraft(cleared ? '' : String(parsed));
  };

  // A formula scrolls the panel instead of stepping its value.
  useWheelStep(
    inputRef,
    (direction) => {
      const current = latest.current;
      if (isFormulaDraft(current.draft)) return;
      const parsed = parseNumber(current.draft);
      if (!Number.isFinite(parsed)) return;
      const next = steppedValue(parsed, step.current, direction);
      if (!accepts(next)) return;
      if (typeof current.value === 'number' && next === current.value) return;
      // The draft has to move with the value: the next notch is measured from
      // the text in the field, and the user has to see where the scroll landed.
      beginWheelGesture();
      stepping.current = true;
      setDraft(formatStep(next, step.current));
      current.onCommit(next);
    },
    !formula,
  );

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') event.currentTarget.blur();
    if (event.key === 'Escape') {
      cancelApplyGesture();
      stepping.current = false;
      setDraft(paramText(latest.current.value));
      event.currentTarget.blur();
    }
  };

  return (
    <Tooltip content={error ?? tooltip ?? label}>
      <label
        className={clsx('dimension-field', formula && 'is-formula', error && 'has-error')}
        data-testid={error ? 'param-error' : undefined}
      >
        {icon ? (
          <span className="dimension-axis" aria-hidden="true">
            {icon}
          </span>
        ) : (
          axis && <span className="dimension-axis">{axis}</span>
        )}
        <input
          ref={inputRef}
          className="dimension-input"
          // Formulas are available in every parameter, so the on-screen keyboard
          // must offer letters and "="; a decimal pad cannot type an expression.
          inputMode="text"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          placeholder={placeholder}
          value={draft}
          onChange={(event) => {
            stepping.current = false;
            step.current = wheelStep(event.target.value);
            setDraft(event.target.value);
          }}
          onFocus={(event) => {
            // A new visit never extends the gesture of the previous one.
            endApplyGesture();
            setFocused(true);
            stepping.current = false;
            setDraft(text);
            step.current = wheelStep(text);
            // Focus reveals the authored value: a number or the formula.
            const input = event.currentTarget;
            requestAnimationFrame(() => input.setSelectionRange(0, text.length));
          }}
          onBlur={() => {
            setFocused(false);
            commit();
          }}
          onKeyDown={onKeyDown}
        />
        {suffix && <span className="dimension-unit">{suffix}</span>}
        {warning && (
          <span className="dimension-warning" data-testid="dimension-warning">
            <TriangleAlert size={13} aria-hidden="true" />
            <span className="visually-hidden">{warning}</span>
          </span>
        )}
      </label>
    </Tooltip>
  );
}

export function StatRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="stat-row">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
}

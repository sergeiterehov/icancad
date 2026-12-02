import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { matchesNarrowLayout } from '../hooks/useNarrowLayout';
import { DEFAULT_DOCK_WIDTH, MIN_DOCK_WIDTH, useUiStore } from '../stores/uiStore';
import { lastPointerType, primaryInputProfile } from '../viewport/inputProfile';
import { useContextMenuStore } from './ContextMenu';
import {
  closesOnLeave,
  closesWhenFocusLeaves,
  dockHand,
  opensOnHover,
  showsTab,
  type DockHand,
} from './dockGesture';

/** How long a panel shows itself at start before it tucks away. */
export const STARTUP_TUCK_MS = 1000;

/**
 * How long an open panel stays after the cursor leaves before it tucks away.
 * Without a pause, moving from the panel to the scene would close it the moment
 * the pointer crosses the edge, so a value is picked rather than zero.
 */
export const AUTO_HIDE_DELAY_MS = 1000;

/**
 * Whether the panel holds a text field the user is typing in. An input that
 * takes the focus is the reason the panel is on screen, so the pointer leaving
 * mid-word does not take it away: the form is given back once it is finished.
 */
function holdsTypingForm(root: HTMLElement | null): boolean {
  const focused = document.activeElement;
  if (!root || !focused || !root.contains(focused)) return false;
  if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) return true;
  return focused instanceof HTMLElement && focused.isContentEditable;
}

/**
 * A side panel that floats above the 3D view and slides out to an edge tab.
 *
 * The panel is worked in one of two ways, because the hands are two. A cursor
 * opens it by coming to its edge or its tongue and gives it back by leaving, so
 * an open panel carries no way out. A finger cannot hover and cannot leave, so
 * for it the tongue is the control: it opens the panel and it is the only thing
 * that closes it, which keeps a panel from vanishing under the hand that works
 * in it.
 *
 * A panel has two states besides that. Its own is what the user left it in. The
 * other is the state its subject asks for: while something on screen needs the
 * panel — the inspector and the parameters of the operation being edited — that
 * state rules, and it starts unfolded. The panel's own state is not touched
 * meanwhile, so it is exactly as the user left it once the subject is gone. A
 * subject also keeps the panel under a cursor, because a form is read, not
 * passed by.
 *
 * The one planned move is at the very start: a panel is open so the workspace
 * shows what it has, and it tucks itself away a moment later on every device, so
 * the model keeps the screen. A panel the user pinned is the exception: it is on
 * screen because of that wish, so it does not tuck away and keeps no tongue.
 */
export function FloatDock({
  side,
  label,
  testId,
  subject = null,
  children,
}: {
  side: 'left' | 'right';
  label: string;
  testId?: string;
  /**
   * What on screen needs this panel, if anything. It unfolds the panel and rules
   * over its own state; a different subject unfolds it again.
   */
  subject?: string | null;
  children: ReactNode;
}) {
  const open = useUiStore((state) => (side === 'left' ? state.leftDockOpen : state.rightDockOpen));
  const setOpen = useUiStore((state) =>
    side === 'left' ? state.setLeftDockOpen : state.setRightDockOpen,
  );
  const setShown = useUiStore((state) =>
    side === 'left' ? state.setLeftDockShown : state.setRightDockShown,
  );
  // Panels the user has pinned stay on screen whatever the hand does.
  const pinnedPanels = useUiStore((state) => state.pinnedPanels);
  // Set the moment the user works the panel, so the start-up tuck below leaves it
  // alone from then on.
  const touched = useRef(false);
  // Whether the pointer stands on the dock right now. Enter and leave keep it,
  // so a focus that leaves the panel knows where the hand is.
  const dockRef = useRef<HTMLDivElement | null>(null);
  const pointerInside = useRef(false);
  // A width drag owns the pointer: the panel must not tuck away while the hand
  // is still working its edge.
  const resizing = useRef(false);
  // The subject's own state, unfolded by default. It does not outlive the
  // subject: the next one arrives unfolded as well.
  const [subjectOpen, setSubjectOpen] = useState(true);
  // What is working the panel right now. The platform's own pointer decides
  // before anything touches the dock, so a tablet never starts out believing it
  // has a mouse; from then on the last pointer over the dock says.
  const [hand, setHand] = useState<DockHand>(() =>
    primaryInputProfile() === 'touch' ? 'touch' : dockHand(lastPointerType()),
  );
  useEffect(() => {
    if (subject) setSubjectOpen(true);
  }, [subject]);

  const held = subject !== null;
  const shown = pinnedPanels || (held ? subjectOpen : open);

  // The edge of the dock is a grip: a panel is the user's room for a form, so
  // its width follows the hand that drags it and outlives the session. A narrow
  // screen has no room to give, so the grip is not drawn there.
  const width = useUiStore((state) => state.dockWidths[side]);
  const setDockWidth = useUiStore((state) => state.setDockWidth);
  const [narrow, setNarrow] = useState(() => matchesNarrowLayout());
  useEffect(() => {
    const update = () => setNarrow(matchesNarrowLayout());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const grabEdge = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    cancelHide();
    const start = event.clientX;
    const from = width;
    const target = event.currentTarget;
    resizing.current = true;
    target.dataset.dragging = 'true';
    target.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent) => {
      const delta = (side === 'right' ? -1 : 1) * (moveEvent.clientX - start);
      setDockWidth(side, from + delta);
    };
    const end = () => {
      resizing.current = false;
      delete target.dataset.dragging;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
  };
  // The rest of the layout follows what is on screen, not what the user asked
  // for: a panel unfolded by its subject takes the same room as one unfolded by
  // hand, and the bars and the cube keep clear of it either way.
  useEffect(() => {
    setShown(shown);
  }, [setShown, shown]);

  const show = useCallback(() => {
    touched.current = true;
    if (held) setSubjectOpen(true);
    else setOpen(true);
  }, [held, setOpen]);

  const hide = useCallback(() => {
    if (held) setSubjectOpen(false);
    else setOpen(false);
  }, [held, setOpen]);

  const toggle = useCallback(() => {
    touched.current = true;
    if (held) setSubjectOpen((current) => !current);
    else setOpen(!open);
  }, [held, open, setOpen]);

  // A leave gives the panel back after a pause, so a pointer that crosses the
  // edge on its way to the scene does not close it. The references let the
  // timer re-read the state it was scheduled under: a panel that becomes held,
  // pinned or covered by its menu during the pause stays open.
  const handRef = useRef(hand);
  handRef.current = hand;
  const heldRef = useRef(held);
  heldRef.current = held;
  const hideRef = useRef(hide);
  hideRef.current = hide;
  const hideTimer = useRef<number | null>(null);
  const cancelHide = useCallback(() => {
    if (hideTimer.current === null) return;
    window.clearTimeout(hideTimer.current);
    hideTimer.current = null;
  }, []);
  useEffect(() => cancelHide, [cancelHide]);
  const scheduleHide = useCallback(() => {
    cancelHide();
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = null;
      if (resizing.current) return;
      if (holdsTypingForm(dockRef.current)) return;
      if (
        closesOnLeave(
          handRef.current,
          heldRef.current,
          useContextMenuStore.getState().menu !== null,
          useUiStore.getState().pinnedPanels,
        )
      ) {
        hideRef.current();
      }
    }, AUTO_HIDE_DELAY_MS);
  }, [cancelHide]);

  // A panel another part of the app asks for — turning sections on brings the
  // inspector out — shows itself like a hover, and steps back on the same pause
  // when the pointer proves to be elsewhere. A subject does not hold it here: the
  // ask was for a look, not for the panel.
  const dockPeek = useUiStore((state) => state.dockPeek);
  useEffect(() => {
    if (!dockPeek || dockPeek.side !== side) return;
    const timer = window.setTimeout(() => {
      if (pointerInside.current) return;
      if (useUiStore.getState().pinnedPanels) return;
      if (useContextMenuStore.getState().menu !== null) return;
      hideRef.current();
    }, AUTO_HIDE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [dockPeek, side]);

  // The panel shows itself at start and tucks away once, a moment later: an
  // open panel at launch is an invitation, not a state the user chose. A hand on
  // the panel cancels the timer, on every device.
  //
  // The clock starts only after the open panel has been painted: on a slow
  // device the kernel and the shaders keep the main thread busy for seconds, and
  // a collapse set before the first frame of the panel would have nothing to
  // animate from — it would simply not be there.
  useEffect(() => {
    // A narrow screen starts with both docks away and has no room for the
    // show-then-tuck invitation; opening one is the user's own move.
    if (matchesNarrowLayout()) return;
    let timer: number | null = null;
    let inner = 0;
    const outer = window.requestAnimationFrame(() => {
      inner = window.requestAnimationFrame(() => {
        timer = window.setTimeout(() => {
          timer = null;
          // A pinned panel is open by the user's wish, not as an invitation.
          if (!touched.current && !useUiStore.getState().pinnedPanels) setOpen(false);
        }, STARTUP_TUCK_MS);
      });
    });
    return () => {
      window.cancelAnimationFrame(outer);
      window.cancelAnimationFrame(inner);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [setOpen]);

  return (
    <div
      ref={dockRef}
      className={`dock dock-${side}`}
      data-open={shown ? 'true' : 'false'}
      data-tab={showsTab(hand, shown, pinnedPanels) ? 'true' : 'false'}
      // Enter and leave are read on the dock as a whole, so moving between the
      // edge, the tongue and the panel itself is not a departure.
      onPointerEnter={(event) => {
        const next = dockHand(event.pointerType);
        if (next !== hand) setHand(next);
        pointerInside.current = true;
        // Coming back before the pause runs out keeps the panel where it was.
        cancelHide();
        if (opensOnHover(next)) show();
      }}
      onPointerLeave={() => {
        pointerInside.current = false;
        if (resizing.current) return;
        // A menu opened from the panel is drawn over the scene, so it counts as
        // still being at the panel rather than having left it.
        if (closesOnLeave(hand, held, useContextMenuStore.getState().menu !== null, pinnedPanels)) {
          scheduleHide();
        }
      }}
    >
      <div
        className="dock-trigger"
        aria-hidden="true"
        onClick={() => {
          cancelHide();
          show();
        }}
      />
      {!narrow && (
        <div
          className="dock-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label={label}
          aria-valuenow={width}
          aria-valuemin={MIN_DOCK_WIDTH}
          tabIndex={0}
          onPointerDown={grabEdge}
          onDoubleClick={() => setDockWidth(side, DEFAULT_DOCK_WIDTH[side])}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const step = (event.key === 'ArrowRight' ? 1 : -1) * (side === 'right' ? -16 : 16);
            setDockWidth(side, width + step);
          }}
        />
      )}
      <aside
        className="dock-surface"
        aria-label={label}
        data-testid={testId}
        inert={!shown}
        onFocusCapture={() => {
          cancelHide();
          show();
        }}
        // The panel's own form is the reason it is open; once the focus leaves
        // it, the pointer's absence takes over. A rename finished while the
        // cursor stayed in the scene used to leave the panel open for good.
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null;
          if (next && dockRef.current?.contains(next)) return;
          if (
            closesWhenFocusLeaves(
              hand,
              held,
              pointerInside.current,
              useContextMenuStore.getState().menu !== null,
              pinnedPanels,
            )
          ) {
            scheduleHide();
          }
        }}
      >
        {children}
      </aside>
      <button
        type="button"
        className="dock-tab"
        aria-label={label}
        aria-expanded={shown}
        title={label}
        onClick={() => {
          cancelHide();
          toggle();
        }}
      >
        {side === 'left' ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
      </button>
    </div>
  );
}

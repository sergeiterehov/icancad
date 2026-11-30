import { useRef, useState } from 'react';

/** The tree renames in place; committing happens on Enter or on blur. */
export function RenameInput({
  label,
  value,
  onCommit,
  onCancel,
}: {
  label: string;
  value: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  // Escape leaves the field by blurring it, so the panel around it is given
  // back the same way a finished rename gives it back. The flag keeps that
  // blur from committing the text the user just dropped.
  const cancelled = useRef(false);
  const commit = () => {
    if (cancelled.current) return;
    const next = draft.trim();
    if (next && next !== value) onCommit(next);
    else onCancel();
  };
  return (
    <input
      className="tree-rename"
      aria-label={label}
      value={draft}
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelled.current = true;
          onCancel();
          event.currentTarget.blur();
        }
      }}
    />
  );
}

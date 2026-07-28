import { useEffect, useRef, useState } from 'react';

export interface PaletteCommand {
  readonly id: string;
  readonly label: string;
  /** Shortcut or context hint shown right-aligned. */
  readonly hint?: string;
  readonly run: () => void;
  readonly enabled: boolean;
}

/**
 * Minimal command palette (v1.0 cut-line: core actions only). Native
 * <dialog> for the focus trap; plain buttons for the rows so keyboard and
 * assistive tech get standard semantics — arrows move, Enter runs, Escape
 * closes. No motion: it appears, it disappears.
 */
export function CommandPalette({
  open,
  commands,
  onClose,
}: {
  open: boolean;
  commands: readonly PaletteCommand[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open && !dialog.open) {
      setQuery('');
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const visible = commands.filter(
    (command) =>
      command.enabled && command.label.toLowerCase().includes(query.trim().toLowerCase()),
  );

  function runAndClose(command: PaletteCommand) {
    // Close FIRST: a native dialog restores focus on close, which would
    // clobber any focus the command itself sets.
    onClose();
    setTimeout(() => command.run(), 0);
  }

  function moveFocus(delta: number) {
    const buttons = [...(listRef.current?.querySelectorAll('button') ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = buttons[index + delta];
    if (next !== undefined) next.focus();
    else if (delta < 0) dialogRef.current?.querySelector('input')?.focus();
  }

  return (
    <dialog
      ref={dialogRef}
      className="ss-palette"
      data-testid="command-palette"
      aria-label="Command palette"
      onClose={onClose}
    >
      <input
        type="text"
        value={query}
        placeholder="Type a command…"
        aria-label="Filter commands"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            listRef.current?.querySelector('button')?.focus();
          }
          if (event.key === 'Enter' && visible[0] !== undefined) {
            event.preventDefault();
            runAndClose(visible[0]);
          }
        }}
      />
      <div ref={listRef} className="ss-palette-list" role="list">
        {visible.length === 0 && <p className="ss-trace-empty">No matching command.</p>}
        {visible.map((command) => (
          <button
            key={command.id}
            type="button"
            role="listitem"
            onClick={() => runAndClose(command)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                moveFocus(1);
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                moveFocus(-1);
              }
            }}
          >
            <span>{command.label}</span>
            {command.hint !== undefined && <span className="ss-palette-hint">{command.hint}</span>}
          </button>
        ))}
      </div>
      <p className="ss-palette-footer">
        Ctrl/⌘K opens · Ctrl/⌘⏎ compiles · Esc clears a pin or closes dialogs
      </p>
    </dialog>
  );
}

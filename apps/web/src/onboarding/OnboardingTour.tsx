import { useEffect, useRef, useState } from 'react';

const STORAGE_KEY = 'ss-onboarding-done-v1';

const STEPS: readonly { title: string; body: string }[] = [
  {
    title: 'Everything runs locally',
    body: 'SlotScope compiles Solidity with a real solc (0.8.36, Cancun) in a worker and executes on a local EVM. Nothing you type leaves this page — there is no backend.',
  },
  {
    title: 'Compile, then read the storage grid',
    body: 'Press Compile. The Storage pane renders the exact layout solc reports — packed cells, structs, inheritance — byte by byte. Compiler output is the only truth here; nothing is guessed.',
  },
  {
    title: 'Deploy, call, and scrub the trace',
    body: 'Deploy locally and call a function. Every storage access gets an honest name: EXACT when the keccak math grounds it, INFERRED when only the shadow stack suggests it, UNRESOLVED when naming it would be a guess.',
  },
  {
    title: 'Learn by measuring',
    body: 'The Challenges pane (below, after your first compile) asks questions the instrument itself can answer. Load a challenge, measure, and check — the validator derives the truth from the same compiler output you see.',
  },
];

/**
 * First-run tour: a native <dialog> (free focus trap + Escape), static
 * panels — no motion to reduce. Dismissal persists; it never reappears
 * unless storage is cleared.
 */
export function OnboardingTour() {
  const [step, setStep] = useState(0);
  const [open, setOpen] = useState(() => window.localStorage.getItem(STORAGE_KEY) === null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function finish() {
    window.localStorage.setItem(STORAGE_KEY, '1');
    setOpen(false);
  }

  if (!open) return null;
  const current = STEPS[step]!;
  return (
    <dialog
      ref={dialogRef}
      className="ss-onboarding"
      data-testid="onboarding"
      aria-label="Welcome to SlotScope"
      onClose={finish}
      onCancel={finish}
    >
      <p className="ss-eyebrow">
        First run · {step + 1} / {STEPS.length}
      </p>
      <h2>{current.title}</h2>
      <p>{current.body}</p>
      <div className="ss-onboarding-controls">
        {step > 0 && (
          <button type="button" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        {step < STEPS.length - 1 ? (
          <>
            <button type="button" data-testid="onboarding-next" onClick={() => setStep(step + 1)}>
              Next
            </button>
            <button type="button" onClick={finish}>
              Skip tour
            </button>
          </>
        ) : (
          <button type="button" data-testid="onboarding-done" onClick={finish}>
            Start measuring
          </button>
        )}
      </div>
    </dialog>
  );
}

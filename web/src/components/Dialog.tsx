import { type ReactNode, useLayoutEffect, useRef } from 'react';

/** The browser's own dialog: it traps the keyboard, closes on Escape and returns focus afterwards. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  // A layout effect, because focus can only be given back while the dialog is still on the page.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="dialog-title" onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog-body">
        <header><h2 id="dialog-title">{title}</h2><button onClick={onClose}>Close</button></header>
        {children}
      </div>
    </dialog>
  );
}

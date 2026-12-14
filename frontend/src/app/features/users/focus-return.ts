/**
 * Keyboard focus bookkeeping for the people/admin pages' dialogs.
 *
 * `brand-modal` closes on Esc and backdrop click but does not move focus in or hand it back, so a
 * keyboard user who opened "Edit" lands at the top of the document when the dialog closes. Each
 * page captures the opener before showing a dialog and restores it afterwards.
 */
export class FocusReturn {
  private opener: HTMLElement | null = null;

  /** Remember whatever is focused now (normally the button that opened the dialog). */
  capture(): void {
    const active = typeof document === 'undefined' ? null : document.activeElement;
    this.opener = active instanceof HTMLElement ? active : null;
  }

  /** Put focus back on the opener once the dialog has been removed from the DOM. */
  restore(): void {
    const target = this.opener;
    this.opener = null;
    if (!target) return;
    setTimeout(() => { if (target.isConnected) target.focus(); });
  }
}

/** Focus an element by id after the current render, e.g. a dialog's first field. */
export function focusById(id: string): void {
  if (typeof document === 'undefined') return;
  setTimeout(() => document.getElementById(id)?.focus());
}

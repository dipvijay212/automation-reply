"use client";

import { useEffect, useLayoutEffect, useRef, type MouseEvent, type SyntheticEvent } from "react";

/**
 * Drives a native `<dialog>` from a controlled `open` prop.
 *
 * `showModal()` gives focus trapping, an inert background, Esc handling and
 * focus restoration for free. Esc and backdrop clicks call `onClose` so the
 * parent stays the source of truth.
 */
export function useNativeDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // Close when Next.js hides this route with <Activity> (see preserving-ui-state).
  useLayoutEffect(() => {
    const dialog = ref.current;
    return () => dialog?.close();
  }, []);

  const dialogProps = {
    ref,
    onCancel: (event: SyntheticEvent<HTMLDialogElement>) => {
      event.preventDefault();
      onClose();
    },
    onClick: (event: MouseEvent<HTMLDialogElement>) => {
      // A click on the <dialog> element itself is a click on the backdrop.
      if (event.target === event.currentTarget) onClose();
    },
  };

  return dialogProps;
}

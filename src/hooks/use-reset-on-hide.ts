"use client";

import { useLayoutEffect } from "react";

/**
 * Runs `reset` when the component is hidden or unmounted.
 *
 * With Cache Components, Next.js hides previous routes with React `<Activity>`
 * instead of unmounting them, so transient UI (menus, modals, tooltips) would
 * otherwise still be open when the user navigates back. Layout effect cleanups
 * run when Activity hides a subtree.
 */
export function useResetOnHide(reset: () => void) {
  useLayoutEffect(() => {
    return () => reset();
    // `reset` is expected to be a stable state setter wrapper.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

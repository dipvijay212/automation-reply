"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useResetOnHide } from "./use-reset-on-hide";

/**
 * Open state for a click-triggered floating panel (menu, popover).
 * Closes on outside pointer down and Escape (returning focus to the trigger),
 * and when Next.js hides the route.
 */
export function usePopover<TTrigger extends HTMLElement = HTMLButtonElement>() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<TTrigger>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useResetOnHide(() => setOpen(false));

  const close = useCallback((options?: { focusTrigger?: boolean }) => {
    setOpen(false);
    if (options?.focusTrigger) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (contentRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return { open, setOpen, close, triggerRef, contentRef };
}

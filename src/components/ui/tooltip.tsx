"use client";

import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

import { useResetOnHide } from "@/hooks/use-reset-on-hide";
import { cn } from "@/lib/utils/cn";

type Side = "top" | "right" | "bottom";
type Position = { x: number; y: number };

const OFFSET = 8;
const DELAY_MS = 250;

function positionFor(rect: DOMRect, side: Side): Position {
  if (side === "right") return { x: rect.right + OFFSET, y: rect.top + rect.height / 2 };
  if (side === "bottom") return { x: rect.left + rect.width / 2, y: rect.bottom + OFFSET };
  return { x: rect.left + rect.width / 2, y: rect.top - OFFSET };
}

const transforms: Record<Side, string> = {
  top: "-translate-x-1/2 -translate-y-full",
  right: "-translate-y-1/2",
  bottom: "-translate-x-1/2",
};

/**
 * Short, non-essential hint shown on hover and keyboard focus; Escape hides
 * it. Positioned with `fixed` so scroll containers (e.g. the sidebar) don't
 * clip it. The child must be a single focusable element; it receives
 * `aria-describedby`. Never put essential information only in a tooltip.
 */
export function Tooltip({
  content,
  side = "top",
  disabled = false,
  className,
  children,
}: {
  content: ReactNode;
  side?: Side;
  disabled?: boolean;
  /** Classes for the wrapper (e.g. `w-full` for block triggers). */
  className?: string;
  children: ReactElement<{ "aria-describedby"?: string }>;
}) {
  const id = useId();
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [position, setPosition] = useState<Position | null>(null);

  useResetOnHide(() => setPosition(null));

  const show = (delay: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const rect = wrapperRef.current?.getBoundingClientRect();
      if (rect) setPosition(positionFor(rect, side));
    }, delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setPosition(null);
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!position) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPosition(null);
    };
    const onScroll = () => setPosition(null);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [position]);

  if (disabled || !isValidElement(children)) return children;

  const visible = position !== null;

  return (
    <span
      ref={wrapperRef}
      className={cn("inline-flex", className)}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") show(DELAY_MS);
      }}
      onPointerLeave={hide}
      onFocus={() => show(0)}
      onBlur={hide}
    >
      {cloneElement(children, { "aria-describedby": visible ? id : undefined })}
      {visible ? (
        <span
          id={id}
          role="tooltip"
          style={{ left: position.x, top: position.y }}
          className={cn(
            "pointer-events-none fixed z-[60] max-w-64 rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white shadow-md",
            transforms[side],
          )}
        >
          {content}
        </span>
      ) : null}
    </span>
  );
}

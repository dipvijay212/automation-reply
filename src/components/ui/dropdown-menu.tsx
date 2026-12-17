"use client";

import { Check } from "lucide-react";
import Link from "next/link";
import { createContext, use, useEffect, useId, type KeyboardEvent, type ReactNode } from "react";

import { usePopover } from "@/hooks/use-popover";
import { cn } from "@/lib/utils/cn";

const ITEM_SELECTOR = '[role^="menuitem"]:not([aria-disabled="true"])';

type MenuContextValue = { close: () => void };
const MenuContext = createContext<MenuContextValue | null>(null);

function useMenu() {
  const context = use(MenuContext);
  if (!context) throw new Error("Menu items must be rendered inside <DropdownMenu>.");
  return context;
}

function focusItem(container: HTMLElement | null, which: "first" | "last" | "next" | "prev") {
  if (!container) return;
  const items = Array.from(container.querySelectorAll<HTMLElement>(ITEM_SELECTOR));
  if (items.length === 0) return;
  const current = items.indexOf(document.activeElement as HTMLElement);
  const index =
    which === "first"
      ? 0
      : which === "last"
        ? items.length - 1
        : which === "next"
          ? (current + 1) % items.length
          : (current - 1 + items.length) % items.length;
  items[index]?.focus();
}

export type DropdownMenuProps = {
  /** Content of the trigger button (icon, avatar, text...). */
  trigger: ReactNode;
  /** Accessible name for icon-only triggers. */
  triggerLabel?: string;
  triggerClassName?: string;
  /** Accessible name for the menu itself. */
  menuLabel?: string;
  align?: "start" | "end";
  contentClassName?: string;
  children: ReactNode;
};

/**
 * Accessible menu button (WAI-ARIA menu pattern): Enter/Space/ArrowDown open
 * it, arrow keys, Home and End move between items, Escape and Tab close it.
 */
export function DropdownMenu({
  trigger,
  triggerLabel,
  triggerClassName,
  menuLabel,
  align = "end",
  contentClassName,
  children,
}: DropdownMenuProps) {
  const { open, setOpen, close, triggerRef, contentRef } = usePopover();
  const menuId = useId();

  useEffect(() => {
    if (open) focusItem(contentRef.current, "first");
  }, [open, contentRef]);

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
    }
  };

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, "first" | "last" | "next" | "prev"> = {
      ArrowDown: "next",
      ArrowUp: "prev",
      Home: "first",
      End: "last",
    };
    const move = keys[event.key];
    if (move) {
      event.preventDefault();
      focusItem(contentRef.current, move);
    } else if (event.key === "Tab") {
      close();
    }
  };

  return (
    <MenuContext value={{ close: () => close({ focusTrigger: true }) }}>
      <div className="relative inline-flex">
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-label={triggerLabel}
          onClick={() => setOpen((value) => !value)}
          onKeyDown={onTriggerKeyDown}
          className={cn(
            "inline-flex items-center rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            triggerClassName,
          )}
        >
          {trigger}
        </button>
        {open ? (
          <div
            ref={contentRef}
            id={menuId}
            role="menu"
            aria-label={menuLabel ?? triggerLabel}
            onKeyDown={onMenuKeyDown}
            className={cn(
              "absolute top-full z-50 mt-2 min-w-52 rounded-xl border bg-surface p-1.5 shadow-lg ring-1 ring-black/5",
              align === "end" ? "right-0" : "left-0",
              contentClassName,
            )}
          >
            {children}
          </div>
        ) : null}
      </div>
    </MenuContext>
  );
}

const itemClass = cn(
  "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-foreground outline-none",
  "hover:bg-surface-muted focus-visible:bg-surface-muted",
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
);

type MenuItemProps = {
  children: ReactNode;
  icon?: ReactNode;
  tone?: "default" | "danger";
  disabled?: boolean;
  className?: string;
} & (
  | { href: string; onSelect?: never; type?: never }
  | { href?: never; onSelect?: () => void; type?: "button" | "submit" }
);

/** A menu action. Pass `href` for navigation or `type="submit"` inside a `<form>`. */
export function MenuItem({
  children,
  icon,
  tone = "default",
  disabled,
  className,
  href,
  onSelect,
  type = "button",
}: MenuItemProps) {
  const { close } = useMenu();
  const classes = cn(itemClass, tone === "danger" && "text-danger", className);

  if (href) {
    return (
      <Link
        href={href}
        role="menuitem"
        tabIndex={-1}
        aria-disabled={disabled || undefined}
        className={classes}
        onClick={() => close()}
      >
        {icon}
        {children}
      </Link>
    );
  }

  return (
    <button
      type={type}
      role="menuitem"
      tabIndex={-1}
      aria-disabled={disabled || undefined}
      className={classes}
      onClick={(event) => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        onSelect?.();
        if (type !== "submit") close();
      }}
    >
      {icon}
      {children}
    </button>
  );
}

/** Toggleable item (multi-select). The menu stays open after selection. */
export function MenuCheckboxItem({
  checked,
  onCheckedChange,
  children,
  role = "menuitemcheckbox",
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  children: ReactNode;
  /** `menuitemradio` for single-select groups. */
  role?: "menuitemcheckbox" | "menuitemradio";
}) {
  useMenu();
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      tabIndex={-1}
      className={itemClass}
      onClick={() => onCheckedChange(!checked)}
    >
      <span
        className={cn(
          "flex size-4 shrink-0 items-center justify-center border",
          role === "menuitemradio" ? "rounded-full" : "rounded",
          checked ? "border-brand bg-brand text-brand-foreground" : "border-border-strong",
        )}
        aria-hidden
      >
        {checked ? <Check className="size-3" strokeWidth={3} /> : null}
      </span>
      {children}
    </button>
  );
}

export function MenuLabel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      role="presentation"
      className={cn("px-2.5 py-1.5 text-xs font-medium text-muted", className)}
    >
      {children}
    </div>
  );
}

export function MenuSeparator() {
  return <div role="separator" className="my-1.5 h-px bg-border" />;
}

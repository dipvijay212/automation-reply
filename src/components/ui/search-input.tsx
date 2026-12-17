"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";

import { cn } from "@/lib/utils/cn";

import { fieldBaseClass } from "./input";

export type SearchInputProps = Omit<ComponentProps<"input">, "value" | "onChange" | "type"> & {
  /** Initial / externally reset value. */
  value?: string;
  /** Called after the user stops typing for `debounceMs`. */
  onSearch: (value: string) => void;
  debounceMs?: number;
  /** Accessible label (required because there is no visible label). */
  label: string;
};

/** Debounced search field with a clear button. Escape clears it. */
export function SearchInput({
  value = "",
  onSearch,
  debounceMs = 300,
  label,
  className,
  placeholder = "Search…",
  ...props
}: SearchInputProps) {
  const [text, setText] = useState(value);
  const [lastExternal, setLastExternal] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const onSearchRef = useRef(onSearch);
  const lastEmitted = useRef(value.trim());

  // Adopt a new external value (e.g. filters reset) without an effect.
  if (value !== lastExternal) {
    setLastExternal(value);
    setText(value);
  }

  useEffect(() => {
    onSearchRef.current = onSearch;
  }, [onSearch]);

  useEffect(() => {
    lastEmitted.current = value.trim();
  }, [value]);

  const emit = (next: string) => {
    if (next === lastEmitted.current) return;
    lastEmitted.current = next;
    onSearchRef.current(next);
  };

  useEffect(() => {
    const next = text.trim();
    if (next === lastEmitted.current) return;
    const timer = setTimeout(() => {
      lastEmitted.current = next;
      onSearchRef.current(next);
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [text, debounceMs]);

  const clear = () => {
    setText("");
    emit("");
    inputRef.current?.focus();
  };

  return (
    <div className={cn("relative w-full sm:max-w-xs", className)}>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
        aria-hidden
      />
      <input
        ref={inputRef}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && text) {
            event.preventDefault();
            clear();
          }
        }}
        className={cn(
          fieldBaseClass,
          "h-10 pr-9 pl-9 [&::-webkit-search-cancel-button]:appearance-none",
        )}
        {...props}
      />
      {text ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={clear}
          className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

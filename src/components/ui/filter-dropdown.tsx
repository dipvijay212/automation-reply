"use client";

import { ChevronDown, ListFilter } from "lucide-react";

import { cn } from "@/lib/utils/cn";

import { buttonVariants } from "./button";
import {
  DropdownMenu,
  MenuCheckboxItem,
  MenuItem,
  MenuLabel,
  MenuSeparator,
} from "./dropdown-menu";

export type FilterOption = { value: string; label: string };

export type FilterDropdownProps = {
  /** Visible trigger text, e.g. "Status". */
  label: string;
  options: FilterOption[];
  /** Selected values. For single-select, at most one. */
  value: string[];
  onChange: (value: string[]) => void;
  /** Allow choosing several options (default true). */
  multiple?: boolean;
  className?: string;
};

/** Menu-based filter with checkbox (multi) or radio (single) options. */
export function FilterDropdown({
  label,
  options,
  value,
  onChange,
  multiple = true,
  className,
}: FilterDropdownProps) {
  const count = value.length;
  const summary =
    count === 0
      ? null
      : !multiple || count === 1
        ? options.find((option) => option.value === value[0])?.label
        : `${count} selected`;

  const toggle = (optionValue: string, checked: boolean) => {
    if (!multiple) return onChange(checked ? [optionValue] : []);
    onChange(checked ? [...value, optionValue] : value.filter((v) => v !== optionValue));
  };

  return (
    <DropdownMenu
      align="start"
      menuLabel={`Filter by ${label.toLowerCase()}`}
      triggerClassName={cn(
        buttonVariants({ variant: "secondary", size: "md" }),
        count > 0 && "border-brand/40 bg-brand-soft text-brand hover:bg-brand-soft",
        className,
      )}
      trigger={
        <>
          <ListFilter className="size-4" aria-hidden />
          <span>{label}</span>
          {summary ? (
            <span className="max-w-28 truncate rounded bg-surface px-1.5 text-xs font-semibold">
              {summary}
            </span>
          ) : null}
          <ChevronDown className="size-4 opacity-60" aria-hidden />
        </>
      }
    >
      <MenuLabel>{label}</MenuLabel>
      {options.map((option) => (
        <MenuCheckboxItem
          key={option.value}
          role={multiple ? "menuitemcheckbox" : "menuitemradio"}
          checked={value.includes(option.value)}
          onCheckedChange={(checked) => toggle(option.value, checked)}
        >
          {option.label}
        </MenuCheckboxItem>
      ))}
      {count > 0 ? (
        <>
          <MenuSeparator />
          <MenuItem onSelect={() => onChange([])}>Clear filter</MenuItem>
        </>
      ) : null}
    </DropdownMenu>
  );
}

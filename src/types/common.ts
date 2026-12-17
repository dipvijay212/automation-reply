import type { LucideIcon } from "lucide-react";

/** ISO-8601 timestamp string as returned by PostgreSQL `timestamptz`. */
export type ISODateString = string;

/** UUID primary key. */
export type UUID = string;

export type Nullable<T> = T | null;

export type PaginationParams = {
  page: number;
  pageSize: number;
};

export type Paginated<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
  description?: string;
};

export type NavSection = {
  title?: string;
  items: NavItem[];
};

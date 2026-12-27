"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { routes } from "@/lib/constants/routes";
import { addDaysToDateKey, toIstDateKey } from "@/lib/studio/scheduler";
import { formatDate } from "@/lib/utils/format";
import type { CalendarView } from "@/lib/validations/studio";
import type { ScheduledReelListItem } from "@/services/studio.service";

import { StudioStatusBadge } from "./studio-status-badge";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function formatIstTime(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

function getMondayKey(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const offset = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + offset);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function getMonthGrid(anchorKey: string): { key: string; inMonth: boolean }[] {
  const [y, m] = anchorKey.split("-").map(Number);
  const first = `${y}-${String(m).padStart(2, "0")}-01`;
  const start = getMondayKey(first);
  const cells: { key: string; inMonth: boolean }[] = [];
  for (let i = 0; i < 42; i += 1) {
    const key = addDaysToDateKey(start, i);
    const inMonth = key.slice(0, 7) === anchorKey.slice(0, 7);
    cells.push({ key, inMonth });
  }
  return cells;
}

function shiftAnchor(view: CalendarView, anchor: string, dir: -1 | 1): string {
  if (view === "day") return addDaysToDateKey(anchor, dir);
  if (view === "week") return addDaysToDateKey(anchor, dir * 7);
  const [y, m] = anchor.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1 + dir, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function calendarHref(view: CalendarView, date: string): string {
  const qs = new URLSearchParams({ tab: "calendar", view, date });
  return `${routes.admin.studio}?${qs.toString()}`;
}

export function StudioCalendar({
  rows,
  view,
  date,
}: {
  rows: ScheduledReelListItem[];
  view: CalendarView;
  date?: string;
}) {
  const todayKey = toIstDateKey(new Date());
  const anchor = date ?? todayKey;

  const byDay = useMemo(() => {
    const map = new Map<string, ScheduledReelListItem[]>();
    for (const row of rows) {
      const ts = row.scheduled_for ?? row.published_at;
      if (!ts) continue;
      const key = toIstDateKey(new Date(ts));
      const list = map.get(key) ?? [];
      list.push(row);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) =>
        (a.scheduled_for ?? a.published_at ?? "").localeCompare(
          b.scheduled_for ?? b.published_at ?? "",
        ),
      );
    }
    return map;
  }, [rows]);

  const title =
    view === "day"
      ? formatDate(`${anchor}T12:00:00+05:30`, { dateStyle: "full" })
      : view === "week"
        ? `Week of ${formatDate(`${getMondayKey(anchor)}T12:00:00+05:30`, { dateStyle: "medium" })}`
        : formatDate(`${anchor.slice(0, 7)}-01T12:00:00+05:30`, { month: "long", year: "numeric" });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link
            href={calendarHref(view, shiftAnchor(view, anchor, -1))}
            className={buttonVariants({ variant: "secondary", size: "icon-sm" })}
            aria-label="Previous"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </Link>
          <Link
            href={calendarHref(view, todayKey)}
            className={buttonVariants({ variant: "secondary", size: "sm" })}
          >
            Today
          </Link>
          <Link
            href={calendarHref(view, shiftAnchor(view, anchor, 1))}
            className={buttonVariants({ variant: "secondary", size: "icon-sm" })}
            aria-label="Next"
          >
            <ChevronRight className="size-4" aria-hidden />
          </Link>
          <h2 className="ml-2 text-sm font-semibold">{title} (IST)</h2>
        </div>

        <div className="flex items-center gap-1">
          {(["month", "week", "day"] as const).map((v) => (
            <Link
              key={v}
              href={calendarHref(v, anchor)}
              className={buttonVariants({
                variant: view === v ? "primary" : "secondary",
                size: "sm",
              })}
            >
              {v[0]!.toUpperCase() + v.slice(1)}
            </Link>
          ))}
        </div>
      </div>

      {view === "month" ? (
        <Card className="overflow-x-auto p-3">
          <div className="grid min-w-[700px] grid-cols-7 gap-px bg-border">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="bg-surface-muted px-2 py-1.5 text-center text-xs font-medium text-muted"
              >
                {day}
              </div>
            ))}
            {getMonthGrid(anchor).map(({ key, inMonth }) => {
              const items = byDay.get(key) ?? [];
              const isToday = key === todayKey;
              return (
                <div
                  key={key}
                  className={`flex min-h-24 flex-col gap-1 bg-surface p-1.5 ${inMonth ? "" : "opacity-45"}`}
                >
                  <Link
                    href={calendarHref("day", key)}
                    className={`self-start rounded px-1.5 py-0.5 text-xs font-medium ${
                      isToday ? "bg-brand text-brand-foreground" : "hover:bg-surface-muted"
                    }`}
                  >
                    {Number(key.slice(8))}
                  </Link>
                  {items.slice(0, 3).map((item) => (
                    <Link
                      key={item.id}
                      href={routes.admin.studioReel(item.id)}
                      className="truncate rounded bg-surface-muted px-1.5 py-0.5 text-[11px] hover:underline"
                      title={item.title || item.caption || "Untitled Reel"}
                    >
                      <span className="font-medium">
                        {formatIstTime(item.scheduled_for ?? item.published_at!)}
                      </span>{" "}
                      {item.title || item.caption?.slice(0, 20) || "Reel"}
                    </Link>
                  ))}
                  {items.length > 3 ? (
                    <Link
                      href={calendarHref("day", key)}
                      className="px-1 text-[11px] text-muted hover:underline"
                    >
                      +{items.length - 3} more
                    </Link>
                  ) : null}
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      {view === "week" ? (
        <div className="grid gap-3 md:grid-cols-7">
          {Array.from({ length: 7 }, (_, i) => addDaysToDateKey(getMondayKey(anchor), i)).map(
            (key) => {
              const items = byDay.get(key) ?? [];
              const isToday = key === todayKey;
              return (
                <Card key={key} className="flex flex-col gap-2 p-3">
                  <div className="flex items-center justify-between border-b pb-1.5">
                    <Link
                      href={calendarHref("day", key)}
                      className={`text-xs font-semibold hover:underline ${isToday ? "text-brand" : ""}`}
                    >
                      {formatDate(`${key}T12:00:00+05:30`, { weekday: "short", day: "numeric" })}
                    </Link>
                    <Badge>{items.length}</Badge>
                  </div>
                  {items.length === 0 ? (
                    <p className="text-xs text-muted">No Reels</p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {items.map((item) => (
                        <li key={item.id} className="rounded border p-2 text-xs">
                          <p className="font-medium">
                            {formatIstTime(item.scheduled_for ?? item.published_at!)}
                          </p>
                          <Link
                            href={routes.admin.studioReel(item.id)}
                            className="line-clamp-2 hover:underline"
                          >
                            {item.title || item.caption?.slice(0, 40) || "Untitled Reel"}
                          </Link>
                          <div className="mt-1">
                            <StudioStatusBadge status={item.status} />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              );
            },
          )}
        </div>
      ) : null}

      {view === "day" ? (
        <Card className="p-5">
          {(byDay.get(anchor) ?? []).length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">No Reels scheduled for this day.</p>
          ) : (
            <ul className="divide-y">
              {(byDay.get(anchor) ?? []).map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold tabular-nums">
                        {formatIstTime(item.scheduled_for ?? item.published_at!)}
                      </span>
                      <Link
                        href={routes.admin.studioReel(item.id)}
                        className="font-medium hover:underline"
                      >
                        {item.title || item.caption?.slice(0, 60) || "Untitled Reel"}
                      </Link>
                      <StudioStatusBadge status={item.status} />
                    </div>
                    {item.product ? (
                      <p className="mt-0.5 text-xs text-muted">
                        Product: {item.product.name} ({item.product.product_code})
                      </p>
                    ) : null}
                  </div>
                  <Link
                    href={routes.admin.studioReel(item.id)}
                    className={buttonVariants({ variant: "secondary", size: "sm" })}
                  >
                    Open
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}
    </div>
  );
}

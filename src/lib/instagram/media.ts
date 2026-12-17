import { routes } from "@/lib/constants/routes";
import type { MediaKind, MediaListParams } from "@/lib/validations/instagram-media";
import type { Tables } from "@/types/database";

const FILTERS = ["q", "type", "product", "automation", "availability"] as const;

/** List URL with only the non-default parameters. */
export function mediaListHref(
  params: MediaListParams,
  overrides: Partial<MediaListParams> = {},
): string {
  const merged = { ...params, ...overrides };
  const search = new URLSearchParams();
  for (const key of FILTERS) {
    const value = merged[key];
    if (value) search.set(key, value);
  }
  if (merged.sort !== "published_desc") search.set("sort", merged.sort);
  if (merged.page > 1) search.set("page", String(merged.page));
  const query = search.toString();
  return query ? `${routes.admin.reels}?${query}` : routes.admin.reels;
}

export const hasMediaFilters = (params: MediaListParams) =>
  FILTERS.some((key) => Boolean(params[key]));

export const NO_MEDIA_FILTERS = Object.fromEntries(
  FILTERS.map((key) => [key, undefined]),
) as Partial<MediaListParams>;

type Media = Pick<
  Tables<"instagram_reels">,
  "media_type" | "media_product_type" | "thumbnail_url" | "media_url"
>;

export function mediaKind(media: Pick<Media, "media_type" | "media_product_type">): MediaKind {
  if (media.media_product_type === "REELS") return "reel";
  if (media.media_type === "CAROUSEL_ALBUM") return "carousel";
  return media.media_type === "IMAGE" ? "image" : "video";
}

/** Meta gives thumbnails only for videos; other posts are their own preview. */
export const mediaPreviewUrl = (media: Media): string | null =>
  media.thumbnail_url ?? (media.media_type === "VIDEO" ? null : media.media_url);

/** Matches begin_instagram_media_sync(): an older run was killed. */
const STOPPED_AFTER_MS = 5 * 60 * 1000;

export type MediaSync = Pick<
  Tables<"instagram_media_sync">,
  | "status"
  | "started_at"
  | "finished_at"
  | "last_completed_at"
  | "fetched_count"
  | "missing_count"
  | "captions_available"
  | "error"
  | "retry_at"
>;

export type SyncState = "never" | "running" | "completed" | "partial" | "failed";

export function syncState(
  sync: Pick<MediaSync, "status" | "started_at"> | null,
  now = new Date(),
): SyncState {
  if (!sync) return "never";
  if (sync.status === "running") {
    return now.getTime() - new Date(sync.started_at).getTime() < STOPPED_AFTER_MS
      ? "running"
      : "failed";
  }
  return sync.status === "completed" || sync.status === "partial" ? sync.status : "failed";
}

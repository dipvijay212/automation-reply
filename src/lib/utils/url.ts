/** Returns a parsed URL only for absolute http(s) URLs; otherwise null. */
export function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function isHttpUrl(value: string): boolean {
  return parseHttpUrl(value) !== null;
}

export type UtmParams = Partial<
  Record<"utm_source" | "utm_medium" | "utm_campaign" | "utm_term" | "utm_content", string>
>;

/** Add UTM parameters without overwriting ones already on the URL. */
export function withUtmParams(value: string, params: UtmParams): string {
  const url = parseHttpUrl(value);
  if (!url) return value;
  for (const [key, paramValue] of Object.entries(params)) {
    if (paramValue && !url.searchParams.has(key)) url.searchParams.set(key, paramValue);
  }
  return url.toString();
}

/**
 * Only allow same-origin relative redirect targets (prevents open redirects
 * via `?next=https://evil.example`). Falls back when the value is unsafe.
 */
export function safeRedirectPath(value: string | null | undefined, fallback: string): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return fallback;
  }
  return value;
}

export function getHostname(value: string): string | null {
  return parseHttpUrl(value)?.hostname.replace(/^www\./, "") ?? null;
}

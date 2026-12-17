import type { Json } from "@/types/database";

const SENSITIVE_KEY = /token|secret|password|authorization|cookie|private_key/i;

/** Masks an opaque customer/account identifier, keeping only its last 4 chars. */
export function maskIdentifier(value: string | null | undefined): string {
  if (!value) return "—";
  if (value.length <= 4) return "****";
  return `***${value.slice(-4)}`;
}

/** Masks an Instagram username so customer handles are not exposed in raw logs. */
export function maskHandle(username: string | null | undefined): string | null {
  if (!username) return null;
  const clean = username.replace(/^@+/, "");
  if (clean.length <= 2) return `${clean[0] ?? "*"}*`;
  return `${clean[0]}***${clean[clean.length - 1]}`;
}

/**
 * Redacts secrets and customer identifiers from JSON payloads before rendering
 * in admin log/event inspection views.
 */
export function sanitizeEventPayload(value: Json): Json {
  if (Array.isArray(value)) return value.map(sanitizeEventPayload);
  if (!value || typeof value !== "object") return value;

  const out: Record<string, Json | undefined> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) continue;
    if (SENSITIVE_KEY.test(key)) {
      out[key] = "[REDACTED]";
      continue;
    }
    if (key === "from" && entry && typeof entry === "object" && !Array.isArray(entry)) {
      const fromObj = entry as Record<string, Json | undefined>;
      out[key] = {
        ...(typeof fromObj.id === "string" ? { id: maskIdentifier(fromObj.id) } : {}),
        ...(typeof fromObj.username === "string"
          ? { username: maskHandle(fromObj.username) }
          : {}),
      };
      continue;
    }
    out[key] = sanitizeEventPayload(entry);
  }
  return out;
}

/** Redacts secret-like fields from audit log snapshots before display. */
export function sanitizeAuditSnapshot(value: Json | null): Json | null {
  if (value === null) return null;
  if (Array.isArray(value)) return value.map((item) => sanitizeAuditSnapshot(item) ?? null);
  if (typeof value !== "object") return value;

  const out: Record<string, Json | undefined> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) continue;
    if (SENSITIVE_KEY.test(key)) {
      out[key] = "[REDACTED]";
    } else if (key === "counterpart_id" && typeof entry === "string") {
      out[key] = maskIdentifier(entry);
    } else if (key === "counterpart_username" && typeof entry === "string") {
      out[key] = maskHandle(entry);
    } else {
      out[key] = sanitizeAuditSnapshot(entry);
    }
  }
  return out;
}


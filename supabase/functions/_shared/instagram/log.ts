type Fields = Record<string, string | number | boolean | null | undefined>;

/**
 * One JSON line per step, searchable in Supabase's function logs. Only IDs,
 * codes and counts: never tokens, usernames, or what someone wrote.
 */
export function logStep(event: string, fields: Fields = {}, level: "info" | "error" = "info") {
  const line = JSON.stringify({ event, ...fields });
  if (level === "error") console.error(line);
  else console.info(line);
}

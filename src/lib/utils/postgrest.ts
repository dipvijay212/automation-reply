/**
 * Escapes and double-quotes a user search term for use inside a PostgREST
 * `.or()` `ilike` filter so commas, parentheses, dots, and quotes cannot
 * break filter syntax or inject extra filter clauses.
 */
export function postgrestIlikePattern(raw: string): string {
  // PostgREST unescapes `\c` -> `c` inside `"..."`, so LIKE wildcards (`\%`,
  // `\_`) and literal backslashes need an extra backslash layer.
  const escaped = raw
    .replace(/\\/g, "\\\\\\\\")
    .replace(/%/g, "\\\\%")
    .replace(/_/g, "\\\\_")
    .replace(/"/g, '\\"');
  return `"%${escaped}%"`;
}

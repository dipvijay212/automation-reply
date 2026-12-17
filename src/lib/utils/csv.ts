export type CsvCell = string | number | boolean | null | undefined;

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula
 * injection by prefixing cells starting with =, +, -, @, tab, or CR.
 */
export function formatCsvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function buildCsv(headers: string[], rows: CsvCell[][]): string {
  const lines = [headers.map(formatCsvCell).join(",")];
  for (const row of rows) {
    lines.push(row.map(formatCsvCell).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}


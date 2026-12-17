import { AFFILIATE_NETWORK_LABELS } from "@/lib/constants/domain";
import { MAX_IMPORT_ROWS, earningSchema, type Earning } from "@/lib/validations/earnings";

/**
 * Reads a CSV of commissions. Programs all export different columns, so the
 * admin copies them into this one layout. Runs in the browser for the preview
 * and again on the server.
 */

export const IMPORT_COLUMNS = ["date", "program", "status", "amount", "reference", "note"] as const;
const REQUIRED_COLUMNS = IMPORT_COLUMNS.filter((column) => column !== "note");

export const IMPORT_TEMPLATE = `${IMPORT_COLUMNS.join(",")}\r\n`;

/** RFC 4180: quoted fields may hold commas, line breaks and "" for a quote. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const endRow = () => {
    row.push(field);
    field = "";
    if (row.some((value) => value.trim() !== "")) rows.push(row);
    row = [];
  };
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[i + 1] === '"') field += input[i++];
      else quoted = false;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i++;
      endRow();
    } else field += char;
  }
  endRow();
  return rows;
}

/** YYYY-MM-DD, or day first as in India: 05/12/2026 is 5 December. */
function toIsoDate(value: string): string {
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  return match ? `${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}` : value;
}

/** "EarnKaro", "earnkaro" and "Amazon Associates" all work. */
function toNetwork(value: string): string {
  const wanted = value.toLowerCase();
  const found = Object.entries(AFFILIATE_NETWORK_LABELS).find(
    ([slug, label]) => slug === wanted || label.toLowerCase() === wanted,
  );
  return found?.[0] ?? value;
}

/** Either every row is usable, or there are only errors. */
export function parseEarningsCsv(text: string): { rows: Earning[]; errors: string[] } {
  const fail = (...errors: string[]) => ({ rows: [], errors });
  const [header, ...lines] = parseCsv(text);
  if (!header) return fail("The file is empty.");

  const columns = header.map((name) => name.trim().toLowerCase());
  const missing = REQUIRED_COLUMNS.filter((name) => !columns.includes(name));
  if (missing.length > 0) return fail(`Missing column: ${missing.join(", ")}.`);
  if (lines.length === 0) return fail("The file has no rows below the header.");
  if (lines.length > MAX_IMPORT_ROWS) {
    return fail(`The file has ${lines.length} rows. Import at most ${MAX_IMPORT_ROWS} at a time.`);
  }

  const rows: Earning[] = [];
  const errors: string[] = [];
  const seen = new Map<string, number>();
  lines.forEach((line, index) => {
    const number = index + 1;
    const get = (name: (typeof IMPORT_COLUMNS)[number]) =>
      (line[columns.indexOf(name)] ?? "").trim();
    const parsed = earningSchema.safeParse({
      earned_on: toIsoDate(get("date")),
      affiliate_network: toNetwork(get("program")),
      status: get("status").toLowerCase(),
      amount: get("amount"),
      reference: get("reference"),
      note: get("note"),
    });
    if (!parsed.success) {
      errors.push(`Row ${number}: ${parsed.error.issues.map((i) => i.message).join(". ")}.`);
      return;
    }
    const { affiliate_network, reference } = parsed.data;
    if (!reference) {
      errors.push(`Row ${number}: The reference is missing.`);
      return;
    }
    const key = `${affiliate_network} ${reference}`;
    const earlier = seen.get(key);
    if (earlier) errors.push(`Row ${number}: Same reference as row ${earlier}.`);
    seen.set(key, number);
    rows.push(parsed.data);
  });
  return errors.length > 0 ? fail(...errors) : { rows, errors };
}

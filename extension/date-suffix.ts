// Month-resolution date for prompts and search queries.

export const DATE_LINE = "as of {current_month}, {current_year}";
export const QUERY_PREFIX = "as of {current_month}, {current_year}, ";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

/** `{ month, year }` for `date` (default: now). */
export function monthYear(date: Date | string | number = new Date()): { month: string; year: string } {
  let d: Date = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) d = new Date();
  return { month: MONTHS[d.getMonth()]!, year: String(d.getFullYear()) };
}

/** Replaces `{current_month}` and `{current_year}` in `text`. */
export function fillDate(text: string | null | undefined, date?: Date | string | number): string {
  const { month, year } = monthYear(date);
  return String(text ?? "").replaceAll("{current_month}", month).replaceAll("{current_year}", year);
}

/** Prefixes a search query with the current month and year. */
export function datedQuery(query: string | null | undefined, date?: Date | string | number): string {
  return fillDate(QUERY_PREFIX + String(query ?? ""), date);
}

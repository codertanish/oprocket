import { num } from "./units.js";

export interface ToolResult {
  [k: string]: unknown;
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export const CHARACTER_LIMIT = 24_000;

/** Successful result: human-readable markdown text plus machine-readable structuredContent. */
export function ok(text: string, data: Record<string, unknown>): ToolResult {
  let t = text;
  if (t.length > CHARACTER_LIMIT) {
    t = t.slice(0, CHARACTER_LIMIT) + `\n\n[output truncated at ${CHARACTER_LIMIT} characters; the full data is in structuredContent. Ask for less (fewer rows/variables, smaller limit).]`;
  }
  return { content: [{ type: "text", text: t }], structuredContent: data };
}

/** Markdown table. Cells are stringified; numbers use 4 significant digits unless already strings. */
export function mdTable(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) =>
    v === null || v === undefined ? "" : typeof v === "number" ? num(v, 5) : String(v).replace(/\|/g, "\\|");
  const lines = [`| ${headers.join(" | ")} |`, `|${headers.map(() => "---").join("|")}|`];
  for (const r of rows) lines.push(`| ${r.map(cell).join(" | ")} |`);
  return lines.join("\n");
}

export function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Remove zero-width / odd characters the engine puts in unit labels for dimensionless variables. */
export function cleanUnit(u: string | undefined): string {
  return (u ?? "").replace(/[\u200b-\u200d\ufeff]/g, "").trim();
}

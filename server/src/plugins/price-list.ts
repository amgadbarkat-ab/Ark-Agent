/**
 * The business's own price list (#109, MD 15 Nov: the business adds it after setup).
 *
 * An administrator uploads a CSV or XLSX in Settings, then Price list. Its rows are kept as the text
 * they were written with, one line per row, under the header row. The employees the trial profile
 * marks `priceList` get one tool, `find_price`, which returns the rows matching what was asked,
 * exactly as written, and nothing it did not find. Until a list is uploaded, the tool says the
 * prices are not loaded, so an employee says so rather than guesses.
 *
 * Nothing here reaches outside this deployment: the list lives in its database, and the tool reads
 * it from there.
 */
import { eq } from "drizzle-orm";
import {
  officeKindOf,
  UnreadableDocument,
  xlsxText,
} from "../channels/office-text";
import { cutAtCodeUnits } from "../channels/text";
import type { Database } from "../db/client";
import { priceList } from "../db/schema";
import { MAX_RESULT_CHARS, type McpCallResult, type McpTool } from "./mcp";

export const MAX_PRICE_LIST_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 20_000;
const MAX_LINE = 1000;
const MAX_MATCHES = 30;
const LIST_ID = "list";

/** What an employee says, in Greek first, when there is no list yet. */
export const NOT_LOADED =
  "Οι τιμές δεν έχουν φορτωθεί ακόμη (prices are not loaded yet). Do not give a price: say the price list has not been loaded yet, and offer to have a person reply.";

export class PriceListRefusedError extends Error {}

export type PriceListView = {
  fileName: string;
  uploadedAt: string;
  rows: number;
  header: string;
};

/**
 * The text of a CSV, whichever way Excel saved it. A Greek Windows writes windows-1253 for "CSV" and
 * UTF-16 for "Unicode text"; everything else writes UTF-8. A file that is UTF-8 but for a damaged
 * letter stays UTF-8: read as windows-1253, nearly every Greek letter would come out as two wrong ones.
 */
function textOf(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  const text = new TextDecoder("utf-8").decode(bytes);
  const damaged = text.split("\uFFFD").length - 1;
  if (damaged === 0) return text;
  const beyondAscii = text.match(/[^\p{ASCII}\uFFFD]/gu)?.length ?? 0;
  return damaged > beyondAscii
    ? new TextDecoder("windows-1253").decode(bytes)
    : text;
}

/** The rows of a CSV or XLSX, as lines of text, the header first. */
export function priceRowsFrom(
  fileName: string,
  bytes: Uint8Array,
): { header: string; rows: string[] } {
  if (bytes.byteLength === 0)
    throw new PriceListRefusedError("The file is empty.");
  if (bytes.byteLength > MAX_PRICE_LIST_BYTES) {
    throw new PriceListRefusedError("The file is larger than 8 MB.");
  }
  let lines: string[];
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".xlsx")) {
    if (officeKindOf(bytes) !== "xlsx") {
      throw new PriceListRefusedError("That is not an Excel (.xlsx) file.");
    }
    let text: string;
    try {
      text = xlsxText(bytes);
    } catch (error) {
      throw new PriceListRefusedError(
        error instanceof UnreadableDocument
          ? `The workbook could not be read: ${error.message}.`
          : "The workbook could not be read.",
      );
    }
    // The first sheet only: a price list is one table.
    const first = text.split(/\n\n(?=Sheet ")/)[0] ?? "";
    lines = first.split("\n").slice(1);
  } else if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
    lines = textOf(bytes).split(/\r?\n/);
  } else {
    throw new PriceListRefusedError("Upload a .csv or .xlsx file.");
  }
  const kept = lines
    .map((line) => line.replace(/\s+$/, ""))
    .filter((line) => line.replace(/[,;\t\s"]/g, "") !== "")
    .map((line) => cutAtCodeUnits(line, MAX_LINE));
  const [header, ...rows] = kept;
  if (!header || rows.length === 0) {
    throw new PriceListRefusedError(
      "The file needs a header row and at least one product row.",
    );
  }
  if (rows.length > MAX_ROWS) {
    throw new PriceListRefusedError(`The list has more than ${MAX_ROWS} rows.`);
  }
  return { header, rows };
}

/** Lower case, no Greek accents, so «Ροζέ» finds «ροζε» and the other way round. */
export function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function matchingRows(rows: string[], query: string): string[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return rows.filter((row) => {
    const folded = fold(row);
    return words.every((word) => folded.includes(word));
  });
}

/** The words of a lookup, without the signs around them. */
const wordsOf = (query: string): string[] =>
  query
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean);

const columnWords = (header: string): Set<string> =>
  new Set(fold(header).split(/[^\p{L}\p{N}]+/u));

/** A lookup that names columns and no value: it asks what the file holds there. */
export function onlyColumns(header: string, query: string): boolean {
  const columns = columnWords(header);
  const words = wordsOf(query);
  return words.length > 0 && words.every((word) => namesColumn(word, columns));
}

/** «row_id» is one word of a lookup and two of a header. */
const namesColumn = (word: string, columns: Set<string>): boolean =>
  fold(word)
    .split(/[^\p{L}\p{N}]+/u)
    .every((part) => columns.has(part));

/** The cells of a row, by the sign the header is split with. */
function cellsOf(header: string, row: string): string[] {
  const sign = [";", "\t"].find((one) => header.includes(one)) ?? ",";
  return row.split(sign).map((cell) => fold(cell.trim().replace(/^"|"$/g, "")));
}

/**
 * The rows a lookup means, and how they were found: facts only, because a file's rows go under the
 * note on outside text (what to do with them stands in the tool's description).
 *
 * Every word must be in the row. When no row has them all, the names of the columns and the signs
 * around a value are left out («SKU = "0042"» looks for 0042). When that finds nothing either,
 * several codes may have been asked at once («SKU A SKU B»): then the rows that have one of the words
 * as a whole cell.
 */
export function findRows(
  header: string,
  rows: string[],
  query: string,
): { found: string[]; note: string } {
  const shown = (found: string[], note = "") => ({
    found,
    note: `${note}${found.length} of its ${rows.length} rows match.`,
  });
  const exact = matchingRows(rows, query);
  if (exact.length > 0) return shown(exact);
  const columns = columnWords(header);
  const words = wordsOf(query).filter((word) => !namesColumn(word, columns));
  const looked = matchingRows(rows, words.join(" "));
  if (looked.length > 0) {
    return shown(
      looked,
      `No row has every word asked; looked for “${words.join(" ")}”. `,
    );
  }
  const cells = rows.map((row) => new Set(cellsOf(header, row)));
  const inCell = (word: string) => cells.some((row) => row.has(fold(word)));
  const there = words.filter(inCell);
  if (there.length === 0) return { found: [], note: "" };
  const others = [...new Set(words.filter((word) => !inCell(word)))];
  return shown(
    rows.filter((_, at) => there.some((word) => cells[at]?.has(fold(word)))),
    `No row has every word asked; these have one as a whole cell: ${there.join(", ")}.${others.length > 0 ? ` Not looked up alone yet: ${others.join(", ")}.` : ""} `,
  );
}

// ---- storage ---------------------------------------------------------------------------------

let database: Database | null = null;

/** Wired once at start (index.ts). */
export function usePriceListDatabase(value: Database | null): void {
  database = value;
}

async function load() {
  if (!database) return null;
  const [row] = await database
    .select()
    .from(priceList)
    .where(eq(priceList.id, LIST_ID));
  return row ?? null;
}

export async function priceListStatus(): Promise<PriceListView | null> {
  const row = await load();
  return row
    ? {
        fileName: row.fileName,
        uploadedAt: row.uploadedAt.toISOString(),
        rows: row.rows.length,
        header: row.header,
      }
    : null;
}

export async function savePriceList(input: {
  fileName: string;
  bytes: Uint8Array;
  by: string;
}): Promise<PriceListView> {
  if (!database) throw new PriceListRefusedError("No database.");
  const name = input.fileName.trim().slice(0, 200) || "price-list";
  const { header, rows } = priceRowsFrom(name, input.bytes);
  const values = {
    id: LIST_ID,
    fileName: name,
    header,
    rows,
    uploadedBy: input.by,
    uploadedAt: new Date(),
  };
  await database
    .insert(priceList)
    .values(values)
    .onConflictDoUpdate({ target: priceList.id, set: values });
  return (await priceListStatus()) as PriceListView;
}

export async function removePriceList(): Promise<void> {
  if (!database) return;
  await database.delete(priceList).where(eq(priceList.id, LIST_ID));
}

// ---- the tool --------------------------------------------------------------------------------

const TOOLS: readonly McpTool[] = Object.freeze([
  {
    name: "find_price",
    description:
      "Look a product up in the business's own price list and get its rows exactly as written there (code, name, size, price, VAT, whatever the list has). Only for a question about a price, not about stock. This is the only place a price may come from: never give a price from memory or guess one. You get the matching rows, never the whole list: say that a product is not on it only after a lookup for that product alone found nothing. If it says the prices are not loaded, tell the person that, and do not give any price.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Words from the product's name or code, for example «Ασύρτικο 2023» or a product code.",
        },
      },
      required: ["query"],
    },
  },
]);

export const listNeedsCredential = false;

export async function listTools(): Promise<McpTool[]> {
  return TOOLS.map((tool) => ({ ...tool }));
}

function answer(text: string, isError = false): McpCallResult {
  const truncated = text.length > MAX_RESULT_CHARS;
  return {
    text: truncated ? cutAtCodeUnits(text, MAX_RESULT_CHARS) : text,
    isError,
    truncated,
  };
}

export async function callTool(
  _connection: { url: string },
  toolName: string,
  args: Record<string, unknown>,
): Promise<McpCallResult> {
  if (toolName !== "find_price") {
    return answer(`There is no price-list tool called ${toolName}.`, true);
  }
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (!query || query.length > 200) {
    return answer(
      "Say which product to look up, in up to 200 characters.",
      true,
    );
  }
  const row = await load();
  if (!row) return answer(NOT_LOADED);
  const { found, note } = findRows(row.header, row.rows, query);
  if (found.length === 0) {
    return answer(
      `No product in the price list (${row.fileName}) matches “${query}”. Do not give a price; look for one item at a time, by its name or code; if it is still not there, say it is not on the list. Do not search elsewhere unless asked.`,
    );
  }
  const shown = found.slice(0, MAX_MATCHES);
  return answer(
    [
      `From the price list ${row.fileName}, uploaded ${row.uploadedAt.toISOString().slice(0, 10)}. ${note} Give each price exactly as it is written in its row (14.90 stays 14.90: do not add a currency sign, change the decimal mark or round it). Say whether a price includes VAT only if the header or the row says so: “net” or “καθαρή” means without VAT. If neither says anything about it, say that the list does not say.`,
      row.header,
      ...shown,
      ...(found.length > shown.length
        ? [
            `… and ${found.length - shown.length} more rows. Ask for more exact words to narrow it down.`,
          ]
        : []),
    ].join("\n"),
  );
}

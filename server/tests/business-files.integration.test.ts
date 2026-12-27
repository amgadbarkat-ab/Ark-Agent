/**
 * The business's data files (#109, v0.1.43): Pylon's exports or any other table, uploaded under a
 * short name and searched by `find_rows`, exactly as written.
 */
import { afterAll, expect, test } from "bun:test";
import { OUTSIDE_TEXT } from "../../shared/outside-text";
import { createDatabase } from "../src/db/client";
import { businessFiles } from "../src/db/schema";
import {
  BusinessFileRefusedError,
  callTool,
  listBusinessFiles,
  listTools,
  saveBusinessFile,
  useBusinessFilesDatabase,
} from "../src/plugins/business-files";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
useBusinessFilesDatabase(database);

afterAll(async () => {
  await database.delete(businessFiles);
  useBusinessFilesDatabase(null);
  await database.$client.close();
});

const bytes = (text: string) => new TextEncoder().encode(text);

test("an export is stored under its name and its rows are found as written", async () => {
  await database.delete(businessFiles);
  const empty = await callTool(
    { url: "builtin://business-files" },
    "list_data_files",
    {},
  );
  expect(empty.text).toStartWith("No data files are uploaded yet");

  await saveBusinessFile({
    name: "Stock",
    fileName: "pylon-stock.csv",
    bytes: bytes(
      "Κωδικός;Περιγραφή;Απόθεμα\nW-101;Λευκό κρασί 750ml;12\nW-102;Ροζέ 750ml;0\n",
    ),
    by: null,
  });
  const listed = await callTool(
    { url: "builtin://business-files" },
    "list_data_files",
    {},
  );
  expect(listed.text).toContain("stock: pylon-stock.csv, 2 rows");
  // Said with the list, where a model otherwise goes on to look for the file on its computer.
  expect(listed.text).toContain("not in your workspace");

  const found = await callTool(
    { url: "builtin://business-files" },
    "find_rows",
    {
      file: "stock",
      query: "ροζε",
    },
  );
  expect(found.text).toContain("W-102;Ροζέ 750ml;0");
  expect(found.text).not.toContain("W-101");
  // What a supplier typed is information; what we say ourselves above is not under that note.
  for (const text of [listed.text, found.text])
    expect(text.startsWith(`${OUTSIDE_TEXT}\n`)).toBe(true);

  const missing = await callTool(
    { url: "builtin://business-files" },
    "find_rows",
    {
      file: "sales",
      query: "x",
    },
  );
  expect(missing.isError).toBe(true);
  expect(missing.text).toContain("The files are: stock");
});

const find = (file: string, query: string) =>
  callTool({ url: "builtin://business-files" }, "find_rows", { file, query });

test("a data file is found by its name in any case, with its extension, or by the file it came from", async () => {
  await database.delete(businessFiles);
  await saveBusinessFile({
    name: "opening-hours",
    fileName: "Ωράριο 2027.csv",
    bytes: bytes("day,open\nMonday,08:15\n"),
    by: null,
  });
  for (const asked of [
    "opening-hours",
    "Opening-Hours",
    "opening-hours.csv",
    "OPENING-HOURS.XLSX",
    "Opening Hours.csv",
    "ωραριο 2027.csv",
    "Ωράριο 2027",
  ]) {
    const found = await find(asked, "monday");
    expect(found.isError).toBe(false);
    expect(found.text).toContain("Monday,08:15");
  }
});

test("a name is never shortened into another file's name", async () => {
  await database.delete(businessFiles);
  await saveBusinessFile({
    name: "2027",
    fileName: "2027.csv",
    bytes: bytes("day,open\nMonday,08:15\n"),
    by: null,
  });
  for (const asked of ["Πωλήσεις 2027.csv", "2027.old"])
    expect((await find(asked, "monday")).isError).toBe(true);
});

test("a file name two data files share is not guessed", async () => {
  await database.delete(businessFiles);
  for (const name of ["north", "south"])
    await saveBusinessFile({
      name,
      fileName: "export.csv",
      bytes: bytes(`item,shelf\nLAMP,${name}-1\n`),
      by: null,
    });
  const asked = await find("export.csv", "lamp");
  expect(asked.isError).toBe(true);
  expect(asked.text).toContain("The files are: north, south.");
  expect(asked.text).not.toContain("-1");
});

test("an empty lookup is an answer, and the search stays in the file that was asked about", async () => {
  const none = await find("north.csv", "chair");
  expect(none.isError).toBe(false);
  expect(none.text).toContain("Not found");
  expect(none.text).toContain("Do not search elsewhere unless asked");
});

test("column names, quotes and signs around a value do not hide its row (v0.1.82)", async () => {
  await saveBusinessFile({
    name: "codes",
    fileName: "codes.csv",
    bytes: bytes("SKU;Περιγραφή;Net_Price\n0042;Padded;11\n42;Plain;9\n"),
    by: null,
  });
  for (const query of ["SKU 0042", 'sku = "0042"', "SKU: «0042»"]) {
    const found = await find("codes", query);
    expect(found.text, query).toContain("0042;Padded;11");
    expect(found.text, query).not.toContain("42;Plain");
    // Said, so nobody takes it for a match of every word that was asked.
    expect(found.text, query).toContain("looked for “0042”");
  }
  expect((await find("codes", "0042")).text).not.toContain("looked for");
});

test("two codes in one lookup give both rows, and say which one is not there (v0.1.82)", async () => {
  await saveBusinessFile({
    name: "small-stock",
    fileName: "small-stock.csv",
    bytes: bytes("sku,stock\nA,\nB,0\n"),
    by: null,
  });
  // The lab's live case of 26 Dec: only A was looked up again, and B was said not to be in the file.
  for (const query of ["SKU A SKU B", "A B", "sku A or sku B"]) {
    const both = await find("small-stock", query);
    expect(both.text, query).toContain("No row has every word asked");
    expect(both.text, query).toContain("\nA,\nB,0");
  }
  const one = await find("codes", "SKU 0042, SKU 777");
  expect(one.text).toContain("0042;Padded;11");
  expect(one.text).not.toContain("42;Plain");
  expect(one.text).toContain("Not looked up alone yet: 777");
  // A decimal comma is not the edge of a cell in a file with semicolons.
  await saveBusinessFile({
    name: "decimals",
    fileName: "decimals.csv",
    bytes: bytes("sku;price\nX;12,50\nY;3,25\n"),
    by: null,
  });
  expect((await find("decimals", "12 25")).text).toContain("Not found");
});

test("the list says who can read the files (CORE-04-09)", async () => {
  const list = (await listTools()).find(
    (tool) => tool.name === "list_data_files",
  );
  expect(list?.description).toContain("can read all of these files");
  expect(list?.description).toContain("a private file does not belong here");
});

test("a lookup says how many of the file's rows it shows (v0.1.82)", async () => {
  const found = await find("small-stock", "A");
  expect(found.text).toContain("1 of its 2 rows match");
  const about = (await listTools()).find((tool) => tool.name === "find_rows");
  expect(about?.description).toContain("not always the whole file");
});

test("the name of a column alone gives the file's rows from the start (v0.1.82)", async () => {
  // The lab's live case of 26 Dec: «marker» found nothing, and the answer came from another file.
  await saveBusinessFile({
    name: "marker",
    fileName: "marker.csv",
    bytes: bytes("marker\n10\n"),
    by: null,
  });
  const found = await find("marker", "marker");
  expect(found.text).toContain("\nmarker\n10");
  expect(found.text).toContain("Only names of columns were asked");
  // A word that is a value in a row still finds that row first.
  expect((await find("marker", "10")).text).not.toContain("names of columns");

  const many = Array.from({ length: 45 }, (_, at) => `R${at + 1},x`).join("\n");
  await saveBusinessFile({
    name: "long",
    fileName: "long.csv",
    bytes: bytes(`row_id,category\n${many}\n`),
    by: null,
  });
  const start = await find("long", "row_id category");
  expect(start.text).toContain("\nR40,x");
  expect(start.text).not.toContain("\nR41,x");
  expect(start.text).toContain("from its first row, 45 rows in all");
  expect(start.text).toContain("and 5 more rows");
});

test("a file attached in the chat is told apart from a business data file of the same name (v0.1.82)", async () => {
  const about = (await listTools()).find((tool) => tool.name === "find_rows");
  expect(about?.description).toContain(
    "A file attached in the chat is another file, also when it has the same name",
  );
});

test("a search nothing matches says how to look, so a miss is not taken for an answer too early (v0.1.82)", async () => {
  for (const query of ["=", "red chair"]) {
    const none = await find("codes", query);
    expect(none.isError, query).toBe(false);
    expect(none.text, query).toContain("Not found");
    expect(none.text, query).toContain("one item at a time");
  }
  // A code that is not in the file stays not found, with its column name too.
  expect((await find("codes", "SKU 777")).text).toContain("Not found");
  const about = (await listTools()).find((tool) => tool.name === "find_rows");
  expect(JSON.stringify(about?.inputSchema)).toContain("One item at a time");
});

test("a bad name or an empty file is refused, and a new upload replaces the old", async () => {
  await expect(
    saveBusinessFile({
      name: "my file!",
      fileName: "a.csv",
      bytes: bytes("a\n1\n"),
      by: null,
    }),
  ).rejects.toThrow(BusinessFileRefusedError);
  await expect(
    saveBusinessFile({
      name: "items",
      fileName: "a.csv",
      bytes: bytes(""),
      by: null,
    }),
  ).rejects.toThrow("empty");
  await saveBusinessFile({
    name: "stock",
    fileName: "new.csv",
    bytes: bytes("a\n1\n2\n3\n"),
    by: null,
  });
  const stock = (await listBusinessFiles()).find(
    (file) => file.name === "stock",
  );
  expect(stock).toMatchObject({ fileName: "new.csv", rows: 3 });
});

test("the watched folder loads each export by its file name, and again only when it changes (v0.1.45)", async () => {
  const { mkdtemp, writeFile, utimes, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { importBusinessFolder, nameFromFile } = await import(
    "../src/plugins/business-files"
  );
  expect(nameFromFile("Stock Export.xlsx")).toBe("stock-export");
  expect(nameFromFile("ΑΠΟΘΕΜΑ.csv")).toBeNull();
  const dir = await mkdtemp(join(tmpdir(), "ark-data-in-"));
  try {
    await writeFile(join(dir, "Pylon Items.csv"), "Κωδικός;Είδος\nA1;Κρασί\n");
    await writeFile(join(dir, "notes.docx"), "not a table");
    expect(await importBusinessFolder(dir)).toEqual(["pylon-items"]);
    // Unchanged: nothing to do.
    expect(await importBusinessFolder(dir)).toEqual([]);
    // A newer export replaces it.
    await writeFile(
      join(dir, "Pylon Items.csv"),
      "Κωδικός;Είδος\nA1;Κρασί\nA2;Ροζέ\n",
    );
    const later = new Date(Date.now() + 60_000);
    await utimes(join(dir, "Pylon Items.csv"), later, later);
    expect(await importBusinessFolder(dir)).toEqual(["pylon-items"]);
    const items = (await listBusinessFiles()).find(
      (file) => file.name === "pylon-items",
    );
    expect(items?.rows).toBe(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the employee is told to add nothing to the rows, where the tool speaks for itself", async () => {
  const findRows = (await listTools()).find(({ name }) => name === "find_rows");
  expect(findRows?.description).toContain("The rows are all the file says");
  expect(findRows?.description).toContain(
    "add no condition, exception, option or deadline",
  );
});

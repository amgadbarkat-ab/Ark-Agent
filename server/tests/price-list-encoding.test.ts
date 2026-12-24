import { expect, test } from "bun:test";
import { priceRowsFrom } from "../src/plugins/price-list";

/**
 * A Greek Excel on Windows saves "CSV" in the computer's own letters (windows-1253) and "Unicode text"
 * in UTF-16. Both must arrive as Greek, or an employee reads and quotes a list of question marks.
 */
const LINE = "Κρέμα χεριών ΆΈΉ;12,50 €";
const TEXT = `Προϊόν;Τιμή\r\n${LINE}\r\n`;
const EXPECTED = { header: "Προϊόν;Τιμή", rows: [LINE] };

/** The text in one of the old one-byte alphabets, as the computer's own decoder reads it. */
function inOneByte(text: string, charset: "windows-1253" | "windows-1252") {
  const decoder = new TextDecoder(charset);
  const byte = new Map<string, number>();
  for (let code = 0; code < 256; code++) {
    byte.set(decoder.decode(Uint8Array.of(code)), code);
  }
  return Uint8Array.from([...text], (letter) => {
    const found = byte.get(letter);
    if (found === undefined) throw new Error(`No ${letter} in ${charset}`);
    return found;
  });
}
function inUtf16(text: string, bigEndian: boolean) {
  const bytes = new Uint8Array(2 + text.length * 2);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xfeff, !bigEndian);
  for (let at = 0; at < text.length; at++) {
    view.setUint16(2 + at * 2, text.charCodeAt(at), !bigEndian);
  }
  return bytes;
}

test("a Greek CSV reads as Greek, whichever way Excel saved it", () => {
  const utf8 = new TextEncoder().encode(TEXT);
  const files: [string, string, Uint8Array][] = [
    ["UTF-8", "a.csv", utf8],
    ["UTF-8 with a mark", "a.csv", Uint8Array.of(0xef, 0xbb, 0xbf, ...utf8)],
    ["Greek Windows", "a.csv", inOneByte(TEXT, "windows-1253")],
    ["Unicode text", "a.txt", inUtf16(TEXT, false)],
    ["Unicode text, the other way round", "a.txt", inUtf16(TEXT, true)],
  ];
  for (const [how, name, bytes] of files) {
    expect([how, priceRowsFrom(name, bytes)]).toEqual([how, EXPECTED]);
  }
});

test("a UTF-8 file with one damaged letter is still read as UTF-8", () => {
  const bytes = Uint8Array.of(...new TextEncoder().encode(TEXT), 0xce);
  const { header, rows } = priceRowsFrom("a.csv", bytes);
  expect(header).toBe(EXPECTED.header);
  expect(rows[0]).toBe(LINE);
});

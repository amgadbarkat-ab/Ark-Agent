import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * No retired model name in the code (DT Lab, 2 Dec 2026). `claude-sonnet-4-5` retired on 30 Nov
 * 2026 and was still the default of three agents and the copilot, and the desktop app wrote it as
 * BOT_MODEL for an Anthropic key, so the first message of such an install failed with a 404.
 * Retired and deprecated names, from Anthropic's model list. Tests may still name one to show it
 * is passed through; the changelog keeps its history.
 */
const RETIRED: RegExp[] = [
  /claude-sonnet-4-5/,
  /claude-(?:opus|sonnet)-4(?![-.]?\d)/, // Claude Opus 4 and Sonnet 4, with or without a date
  /claude-opus-4-1/,
  /claude-3-/,
  /claude-2\./,
  /claude-mythos-preview/,
];

const root = join(import.meta.dir, "..");
const SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "target",
  "tests",
  "test",
  "__pycache__",
  ".venv",
  "CHANGELOG.md",
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (SKIP.has(entry)) return [];
    const path = join(dir, entry);
    const info = statSync(path);
    if (info.isDirectory()) return sources(path);
    if (!/\.(ts|tsx|py|rs|json|ya?ml|toml|md|txt)$|^\.env/.test(entry))
      return [];
    if (/\.test\.|_test\.py$|^test_/.test(entry)) return [];
    if (
      /(bun\.lock|package-lock\.json|uv\.lock|poetry\.lock|Cargo\.lock)$/.test(
        entry,
      )
    )
      return [];
    return [path];
  });
}

/**
 * Rust keeps its tests in the same file, in `#[cfg(test)] mod name { ... }` blocks, sometimes
 * between production functions: each such block is left out, by matching its braces.
 */
function code(path: string, text: string): string {
  if (!path.endsWith(".rs")) return text;
  let out = "";
  let from = 0;
  const start = /#\[cfg\(test\)\]\s*mod\s+\w+\s*\{/g;
  for (let match = start.exec(text); match; match = start.exec(text)) {
    out += text.slice(from, match.index);
    let depth = 1;
    let at = match.index + match[0].length;
    for (; at < text.length && depth > 0; at++) {
      if (text[at] === "{") depth++;
      else if (text[at] === "}") depth--;
    }
    from = at;
    start.lastIndex = at;
  }
  return out + text.slice(from);
}

test("no source file names a retired Claude model", () => {
  const found: string[] = [];
  for (const path of sources(root)) {
    const text = code(path, readFileSync(path, "utf8"));
    for (const name of RETIRED) {
      const match = text.match(name);
      if (match) found.push(`${relative(root, path)}: ${match[0]}`);
    }
  }
  expect(found).toEqual([]);
});

import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * No retired model name in the code (DT Lab, 2 Dec 2026). `claude-sonnet-4-5` retired on 30 Nov
 * 2026 and was still the default of three agents and the copilot, so the first message of any
 * install on the Anthropic default failed with a 404. Retired and deprecated names, from
 * Anthropic's model list; a test may still name one to show it is refused or passed through.
 */
const RETIRED = [
  "claude-sonnet-4-5",
  "claude-sonnet-4-2025",
  "claude-opus-4-2025",
  "claude-opus-4-1",
  "claude-3-",
  "claude-2.",
];

const root = join(import.meta.dir, "..");
const SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "tests",
  "test",
  "__pycache__",
  ".venv",
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (SKIP.has(entry)) return [];
    const path = join(dir, entry);
    const info = statSync(path);
    if (info.isDirectory()) return sources(path);
    if (!/\.(ts|tsx|py|json|ya?ml|toml)$/.test(entry)) return [];
    if (/\.test\.|_test\.py$|^test_/.test(entry)) return [];
    if (
      /(^|\/)(bun\.lock|package-lock\.json|uv\.lock|poetry\.lock)$/.test(path)
    )
      return [];
    return [path];
  });
}

test("no source file names a retired Claude model", () => {
  const found: string[] = [];
  for (const path of sources(root)) {
    const text = readFileSync(path, "utf8");
    for (const name of RETIRED) {
      if (text.includes(name)) found.push(`${relative(root, path)}: ${name}`);
    }
  }
  expect(found).toEqual([]);
});

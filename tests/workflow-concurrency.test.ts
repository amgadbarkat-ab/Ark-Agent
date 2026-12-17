import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

/**
 * The concurrency groups of the workflows that publish-release.yml calls.
 *
 * A called workflow's `github` context is the caller's, so a group built from `github.ref` alone puts
 * the release's own checks in the same queue as every ordinary push to main. GitHub keeps one running
 * and one pending run per group, and a newer pending run cancels the older one: on 16 Dec 2026 the
 * merge of PR 250 cancelled the v0.1.73 release's checks that way (run 49785093794), and the publish
 * run ended cancelled. These tests evaluate each called workflow's group and cancel-in-progress
 * expressions for the cases that matter:
 *
 * - two runs on one pull request share a group and the older is cancelled;
 * - runs on main share a group and are never cancelled while running;
 * - a call from publish-release shares a group with neither, nor with another release's call.
 */

const root = new URL("..", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

type Context = Record<string, string>;
type Value = string | boolean;

/**
 * Enough of GitHub's expression language for a concurrency block: `github.*` lookups, string
 * literals, `==` and `!=` (case-insensitive on strings, as GitHub compares them), `&&`, `||`,
 * parentheses and `format()`. Anything else throws, so a group that grows past this is noticed here
 * rather than evaluated wrongly.
 */
function evaluate(expression: string, github: Context): Value {
  const tokens =
    expression.match(/'(?:[^']|'')*'|==|!=|&&|\|\||[(),!]|[A-Za-z_][\w.-]*/g) ??
    [];
  const rest = expression.replace(
    /'(?:[^']|'')*'|==|!=|&&|\|\||[(),!]|[A-Za-z_][\w.-]*|\s+/g,
    "",
  );
  if (rest) throw new Error(`unsupported expression: ${expression}`);
  let at = 0;
  const peek = () => tokens[at];
  const take = (want?: string) => {
    const token = tokens[at++];
    if (want !== undefined && token !== want)
      throw new Error(`expected ${want}, got ${token} in ${expression}`);
    return token as string;
  };
  const truthy = (value: Value) => value !== "" && value !== false;
  const text = (value: Value) => String(value);
  const equal = (a: Value, b: Value) =>
    typeof a === "string" && typeof b === "string"
      ? a.toLowerCase() === b.toLowerCase()
      : a === b;

  const primary = (): Value => {
    const token = take();
    if (token === "(") {
      const value = or();
      take(")");
      return value;
    }
    if (token === "!") return !truthy(primary());
    if (token.startsWith("'")) return token.slice(1, -1).replace(/''/g, "'");
    if (token === "true" || token === "false") return token === "true";
    if (token === "format") {
      take("(");
      const args = [or()];
      while (peek() === ",") {
        take(",");
        args.push(or());
      }
      take(")");
      const [pattern, ...values] = args.map(text);
      return (pattern as string).replace(/\{(\d+)\}/g, (_, i) =>
        text(values[Number(i)] ?? ""),
      );
    }
    if (token.startsWith("github.")) {
      const key = token.slice("github.".length);
      if (!(key in github))
        throw new Error(`no github.${key} in the test context`);
      return github[key] as string;
    }
    throw new Error(`unsupported token ${token} in ${expression}`);
  };
  const comparison = (): Value => {
    let left = primary();
    while (peek() === "==" || peek() === "!=") {
      const op = take();
      const right = primary();
      left = op === "==" ? equal(left, right) : !equal(left, right);
    }
    return left;
  };
  const and = (): Value => {
    let left = comparison();
    while (peek() === "&&") {
      take();
      const right = comparison();
      left = truthy(left) ? right : left;
    }
    return left;
  };
  const or = (): Value => {
    let left = and();
    while (peek() === "||") {
      take();
      const right = and();
      left = truthy(left) ? left : right;
    }
    return left;
  };
  const value = or();
  if (at !== tokens.length) throw new Error(`trailing tokens in ${expression}`);
  return value;
}

/** A YAML value with `${{ }}` in it, as GitHub renders it: a lone expression keeps its type. */
function render(template: string | boolean, github: Context): Value {
  if (typeof template === "boolean") return template;
  const lone = template.match(/^\$\{\{(.*)\}\}$/s);
  if (lone && !lone[1]?.includes("}}"))
    return evaluate(lone[1] as string, github);
  return template.replace(/\$\{\{(.*?)\}\}/gs, (_, inner) =>
    String(evaluate(inner, github)),
  );
}

const publish = read(".github/workflows/publish-release.yml");
const publishName = (parse(publish) as { name: string }).name;
const called = [
  ...publish.matchAll(
    /^\s*uses:\s*\S*?\.github\/workflows\/([\w.-]+\.ya?ml)\s*$/gm,
  ),
]
  .map((match) => match[1] as string)
  .filter((file, index, all) => all.indexOf(file) === index);

test("publish-release calls ci.yml and desktop.yml", () => {
  // If this list changes, the new file is tested below as well; this only says the two that matter
  // most are still found by the pattern.
  expect(called).toEqual(expect.arrayContaining(["ci.yml", "desktop.yml"]));
});

for (const file of called) {
  describe(`${file} concurrency`, () => {
    const workflow = parse(read(`.github/workflows/${file}`)) as {
      name: string;
      concurrency: { group: string; "cancel-in-progress": string | boolean };
    };
    const run = (github: Context) => ({
      group: render(workflow.concurrency.group, github),
      cancel: render(workflow.concurrency["cancel-in-progress"], github),
    });
    const own = (ref: string, run_id: string) => ({
      workflow: workflow.name,
      ref,
      run_id,
    });
    const release = (run_id: string) => ({
      workflow: publishName,
      ref: "refs/heads/main",
      run_id,
    });

    test("a newer run on the same pull request cancels the older one", () => {
      const first = run(own("refs/pull/7/merge", "101"));
      const second = run(own("refs/pull/7/merge", "102"));
      expect(second.group).toBe(first.group);
      expect(second.cancel).toBe(true);
      expect(run(own("refs/pull/8/merge", "103")).group).not.toBe(first.group);
    });

    test("runs on main share one group and are never cancelled while running", () => {
      const first = run(own("refs/heads/main", "201"));
      const second = run(own("refs/heads/main", "202"));
      expect(second.group).toBe(first.group);
      expect(first.cancel).toBe(false);
      expect(second.cancel).toBe(false);
    });

    test("a call from publish-release never shares a group with a push to main", () => {
      const main = run(own("refs/heads/main", "301"));
      const call = run(release("302"));
      expect(call.group).not.toBe(main.group);
      expect(call.cancel).toBe(false);
    });

    test("two releases' calls do not share a group either", () => {
      expect(run(release("401")).group).not.toBe(run(release("402")).group);
    });
  });
}

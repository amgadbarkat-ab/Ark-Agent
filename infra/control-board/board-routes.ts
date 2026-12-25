/**
 * The board's own routes, read from its source, for the tests: a new route is in the list by itself,
 * so a test that no key or no missing session opens one holds for it too. Every path the code compares
 * with (`path === "/…"`, `startsWith("/…")`, `/^\/…$/`) and every link and form on its pages.
 */
import { readdirSync, readFileSync } from "node:fs";

/** Every text that a path pattern of the board's stands for: each choice, and one of each open part. */
export function pathsOf(pattern: string): string[] {
  let at = 0;
  const choices = (): string[] => {
    const all: string[] = [];
    let now = [""];
    const add = (next: string[]) => {
      now = now.flatMap((left) => next.map((right) => left + right));
    };
    /** `+`, `*`, `?` or `{n,m}` after a part: whether it may be left out, and how often it must come. */
    const times = (): [boolean, number] => {
      const found = /^(?:[+*?]|\{(\d+)(?:,\d*)?\})/.exec(pattern.slice(at));
      at += found?.[0].length ?? 0;
      return [
        found?.[0] === "?" || found?.[0] === "*",
        Number(found?.[1] ?? 1),
      ];
    };
    while (at < pattern.length && pattern[at] !== ")") {
      const c = pattern[at] as string;
      if (c === "|") {
        at += 1;
        all.push(...now);
        now = [""];
      } else if (c === "^" || c === "$") at += 1;
      else if (pattern.startsWith("(?!", at)) at = pattern.indexOf(")", at) + 1;
      else if (c === "(") {
        at += pattern.startsWith("(?:", at) ? 3 : 1;
        const inner = choices();
        at += 1;
        add(times()[0] ? ["", ...inner] : inner);
      } else {
        const part = /^(?:\[(?:\\.|[^\]\\])*\]|\\.|.)/.exec(
          pattern.slice(at),
        )?.[0] as string;
        at += part.length;
        const one = ["1", "a", "-"].find((letter) =>
          new RegExp(`^${part}$`).test(letter),
        );
        const text = part.length === 1 || !one ? part.replace("\\", "") : one;
        const [, count] = times();
        add([text.repeat(count)]);
      }
    }
    return [...all, ...now];
  };
  return choices();
}

export function boardRoutes(): string[] {
  const code = readdirSync(import.meta.dir)
    .filter(
      (name) =>
        name.endsWith(".ts") &&
        !name.endsWith(".test.ts") &&
        ![
          "board-routes.ts",
          "test-helpers.ts",
          "assistant-test-helpers.ts",
          "cli.ts",
          "dev.ts",
        ].includes(name),
    )
    .map((name) => readFileSync(`${import.meta.dir}/${name}`, "utf8"))
    .join("\n");
  const routes = new Set<string>();
  for (const pattern of [
    /(?:path|pathname) [!=]== "(\/[^"]*)"/g,
    /startsWith\("(\/[^"]*)"\)/g,
    /(?:href|action|src|data-from|data-passkey)="(\/[^"?#]*)/g,
  ])
    for (const [, path] of code.matchAll(pattern))
      routes.add((path as string).replace(/\$\{[^}]*\}?/g, "1"));
  for (const [, pattern] of code.matchAll(
    /\/((?:\^\\\/|\^\\\/\$\|)(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n[])*)\/[a-z]*/g,
  )) {
    const paths = pathsOf(pattern as string);
    const itself = new RegExp(pattern as string);
    for (const path of paths) {
      if (!itself.test(path))
        throw new Error(`${path} does not follow from ${pattern}`);
      routes.add(path);
    }
  }
  return [...routes].filter((path) => !path.startsWith("//")).sort();
}

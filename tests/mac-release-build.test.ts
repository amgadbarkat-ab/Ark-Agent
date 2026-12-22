import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parse } from "yaml";

/**
 * 22 Dec 2026: GitHub had no Apple-silicon Mac to give for hours, and a release needs one twice: for a
 * check and to build the Mac app. With none, no installer at all came out. A release now uses GitHub's
 * Intel Macs, which build the same Apple-silicon app.
 */
type Step = {
  name?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
};
type Job = {
  strategy: { matrix: Record<string, unknown> };
  steps: Step[];
};
const jobs = (file: string) =>
  (
    parse(
      readFileSync(
        new URL(`../.github/workflows/${file}`, import.meta.url),
        "utf8",
      ),
    ) as { jobs: Record<string, Job> }
  ).jobs;

const app = jobs("desktop.yml").app as Job;
const platforms = app.strategy.matrix.platform as Array<{
  name: string;
  runner: string;
}>;
const TARGET = "aarch64-apple-darwin";

describe("the Mac app of a release", () => {
  test("is built on an Intel Mac; other builds stay on Apple silicon, where its tests belong", () => {
    expect(platforms.find((one) => one.name === "macos")?.runner).toBe(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub's own expression, as the file has it.
      "${{ inputs.channel == 'release' && 'macos-15-intel' || 'macos-latest' }}",
    );
  });

  test("the check every release waits for uses an Intel Mac too", () => {
    expect((jobs("ci.yml").startup as Job).strategy.matrix.os).toEqual([
      "macos-15-intel",
      "windows-latest",
    ]);
  });

  test("is an Apple-silicon app whatever Mac builds it", () => {
    const rust = app.steps.find(
      (step) => step.name === "Install Rust for the Mac app",
    );
    expect(rust?.run).toBe(`rustup target add ${TARGET}`);
    const build = app.steps.find((step) => step.run?.includes("tauri build"));
    expect(build?.env?.EXTRA_CONFIG).toContain(
      `matrix.platform.name == 'macos' && '--target ${TARGET}'`,
    );
    const verify = app.steps.find((step) =>
      step.name?.startsWith("Verify packaged Mac"),
    );
    expect(verify?.run).toContain("lipo");
    expect(verify?.run).toContain("arm64");
  });

  test("every finished app is searched for both fingerprints, and a release without them stops", () => {
    const step = app.steps.find(
      (one) => one.name === "The finished app holds its fingerprints",
    );
    expect(step?.if).toBeUndefined();
    expect(step?.run).toContain('"$SOURCE_SHA256" "$IMAGES_SHA256"');
    expect(step?.run).toContain("exit 1");
    const at = (name: string) =>
      app.steps.findIndex(
        (one) => one.name === name || one.run?.includes(name),
      );
    expect(at("The finished app holds its fingerprints")).toBeGreaterThan(
      at("tauri build"),
    );
  });

  test("every Mac step and the upload look where that build puts it", () => {
    const mac = app.steps.filter((step) => step.run?.includes("bundle/dmg"));
    expect(mac).toHaveLength(2);
    for (const step of mac)
      expect(step.run).toContain(`target/${TARGET}/release/bundle/dmg/*.dmg`);
    const paths =
      app.steps.find((step) => step.with?.path?.includes(".dmg"))?.with?.path ??
      "";
    for (const kind of ["dmg", "app.tar.gz"])
      expect(paths).toContain(
        `desktop/src-tauri/target/${TARGET}/release/bundle/**/*.${kind}`,
      );
    for (const kind of ["exe", "AppImage", "deb", "rpm"])
      expect(paths).toContain(
        `desktop/src-tauri/target/release/bundle/**/*.${kind}`,
      );
  });
});

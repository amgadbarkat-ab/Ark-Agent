import { expect, test } from "bun:test";
import manifest from "../src-tauri/ffmpeg-runtime.json";
import windows from "../src-tauri/tauri.windows-node.conf.json";
import { fetchPinned, publishedDigest, sourcesOf } from "./fetch-ffmpeg";

test("the Windows installer ships a pinned LGPL FFmpeg with its licence and source note (#109)", () => {
  expect(manifest.archive.name).toContain("win64-lgpl");
  expect(manifest.archive.name).not.toContain("gpl-shared");
  expect(manifest.archive.name).not.toMatch(/-gpl[-.]/);
  expect(manifest.archive.url).toEndWith(`/${manifest.archive.name}`);
  // Pinned from the first verified build (17 Nov, against BtbN's own checksums.sha256).
  expect(manifest.archive.sha256).toMatch(/^[0-9a-f]{64}$/);
  // The licence and the corresponding source name exactly what ships (Security Engineer, 1 Dec):
  // BtbN's lgpl builds use --enable-version3, and the source is the commit the build names.
  expect(manifest.licence).toStartWith("LGPL-3.0-or-later");
  const commit =
    manifest.archive.name.match(/-g([0-9a-f]{7,})-/)?.[1] ?? "none";
  expect(manifest.source).toContain(`FFmpeg/FFmpeg/tree/${commit}`);
  expect(manifest.source).toContain(
    manifest.release.split("/tag/")[1] ?? "none",
  );
  const resources = windows.bundle.resources as Record<string, string>;
  for (const name of [
    "ffmpeg.exe",
    "ffprobe.exe",
    "LICENSE.txt",
    "SOURCE.txt",
  ]) {
    expect(resources[`ffmpeg/${name}`]).toBe(`ffmpeg/${name}`);
  }
});

test("BtbN's checksum list is read by file name", () => {
  const list = `${"a".repeat(64)}  other.zip\n${"b".repeat(64)}  ffmpeg-x-win64-lgpl.zip\n`;
  expect(publishedDigest(list, "ffmpeg-x-win64-lgpl.zip")).toBe("b".repeat(64));
  expect(publishedDigest(list, "missing.zip")).toBeNull();
});

// Amgad, 30 Nov 2026: BtbN deletes old builds (v0.1.58's Windows installer failed on a 404), so
// BlackArk keeps its own copy beside its releases, tried first.
test("the pinned archive is fetched from BlackArk's own copy first, then from BtbN", () => {
  expect(manifest.archive.mirror).toBe(
    `https://blackark.uk/get/release/third-party/ffmpeg/${manifest.archive.name}`,
  );
  expect(sourcesOf(manifest)).toEqual([
    manifest.archive.mirror,
    manifest.archive.url,
  ]);
  // A new, unpinned version comes only from BtbN, checked against its own checksums.
  expect(
    sourcesOf({ ...manifest, archive: { ...manifest.archive, sha256: "" } }),
  ).toEqual([manifest.archive.url]);
});

test("a copy is used only if it matches the pin; a missing or altered one falls through to the next", async () => {
  const good = new TextEncoder().encode("the real archive");
  const pin = new Bun.CryptoHasher("sha256").update(good).digest("hex");
  const asked: string[] = [];
  const answers: Record<string, Uint8Array | null> = {
    "https://mirror/a.zip": null,
    "https://upstream/a.zip": good,
  };
  const get = async (url: string) => {
    asked.push(url);
    const body = answers[url];
    if (!body) throw new Error(`${url} answered 404.`);
    return body;
  };
  expect(
    await fetchPinned(
      ["https://mirror/a.zip", "https://upstream/a.zip"],
      pin,
      get,
    ),
  ).toEqual(good);
  expect(asked).toEqual(["https://mirror/a.zip", "https://upstream/a.zip"]);

  answers["https://mirror/a.zip"] = new TextEncoder().encode("tampered");
  asked.length = 0;
  expect(
    await fetchPinned(
      ["https://mirror/a.zip", "https://upstream/a.zip"],
      pin,
      get,
    ),
  ).toEqual(good);
  expect(asked).toEqual(["https://mirror/a.zip", "https://upstream/a.zip"]);

  answers["https://upstream/a.zip"] = null;
  await expect(
    fetchPinned(["https://mirror/a.zip", "https://upstream/a.zip"], pin, get),
  ).rejects.toThrow("No source gave the pinned archive");
});

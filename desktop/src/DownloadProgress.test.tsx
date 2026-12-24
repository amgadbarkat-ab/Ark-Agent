import { afterAll, beforeAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { downloadWords, formatBytes, timeLeftText } from "./DownloadProgress";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

test("sizes are quoted in decimal units", () => {
  expect(formatBytes(512)).toBe("512 B");
  expect(formatBytes(2_400_000)).toBe("2.4 MB");
  expect(formatBytes(5_154_941_280)).toBe("5.2 GB");
});

test("no time is promised until there is something honest to say", () => {
  // Too early to know a speed.
  expect(timeLeftText(5_000_000_000, 1_000_000, 2)).toBeNull();
  // No progress yet, or nothing left.
  expect(timeLeftText(5_000_000_000, 0, 30)).toBeNull();
  expect(timeLeftText(0, 1_000_000, 30)).toBeNull();
});

test("time left is said the way a person would say it", () => {
  expect(timeLeftText(30_000_000, 1_000_000, 10)).toBe(
    "less than a minute left",
  );
  expect(timeLeftText(300_000_000, 1_000_000, 10)).toBe("about 5 min left");
  // 150 s rounds up, not down: promising less than it takes is the worse mistake.
  expect(timeLeftText(150_000_000, 1_000_000, 10)).toBe("about 3 min left");
  expect(timeLeftText(3_600_000_000, 1_000_000, 10)).toBe("about 1 h left");
  expect(timeLeftText(5_400_000_000, 1_000_000, 10)).toBe(
    "about 1 h 30 min left",
  );
});

test("the words say how much of how much, the percent, and the time left once measured", () => {
  expect(
    downloadWords({
      downloaded: 1_300_000_000,
      total: 5_200_000_000,
      // First seen 20 s ago at 100 MB: 1.2 GB in 20 s is 60 MB/s, so 3.9 GB is 65 s from done.
      measured: { at: Date.now() - 20_000, bytes: 100_000_000 },
    }),
  ).toBe("1.3 GB of 5.2 GB · 25% · about 2 min left");
});

test("with nothing measured yet the words give the amount and no time", () => {
  expect(
    downloadWords({ downloaded: 0, total: 5_200_000_000, measured: null }),
  ).toBe("0 B of 5.2 GB · 0%");
});

test("the time left is said in Greek too", () => {
  localStorage.setItem("arkagent.setup.language", "el");
  expect(
    downloadWords({
      downloaded: 1_300_000_000,
      total: 5_200_000_000,
      measured: { at: Date.now() - 20_000, bytes: 100_000_000 },
    }),
  ).toBe("1.3 GB από 5.2 GB · 25% · περίπου 2 λεπτά ακόμη");
  localStorage.clear();
});

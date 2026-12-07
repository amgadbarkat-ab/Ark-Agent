/**
 * Vitrina's 3D map intro (Amgad 6 Dec 2026): free open map data, drawn on the business's own
 * computer. A small vector tile is written here byte by byte, so the reader, the drawing and the
 * whole clip are tested without the network; the clip test needs FFmpeg (CI installs it).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catalogueEntry } from "../src/plugins/catalogue";
import {
  cameraAt,
  decodeTile,
  placeFrom,
  placeFromLink,
  renderFrame,
  sceneFrom,
  TileError,
  tileOf,
  tilesAround,
} from "../src/plugins/map3d";
import {
  callTool,
  detectVideoSetup,
  fetchMapData,
  MAP_CREDIT,
  prepareCall,
  useMapFetch,
  useVideoSetup,
} from "../src/plugins/video";

// ---- a tiny protobuf writer, for a vector tile with one building, one road and one park ---------

const varint = (n: number): number[] => {
  const out: number[] = [];
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
};
const field = (no: number, wire: number) => varint((no << 3) | wire);
const bytesField = (no: number, data: number[]) => [
  ...field(no, 2),
  ...varint(data.length),
  ...data,
];
const str = (s: string) => [...new TextEncoder().encode(s)];
const zig = (n: number) => (n << 1) ^ (n >> 31);
const cmd = (id: number, count: number) => (count << 3) | id;
/** A closed ring as geometry commands, from absolute tile coordinates. */
const ring = (pts: [number, number][], at: [number, number] = [0, 0]) => {
  const out: number[] = [];
  let [x, y] = at;
  pts.forEach(([px, py], i) => {
    if (i === 0) out.push(cmd(1, 1));
    if (i === 1) out.push(cmd(2, pts.length - 1));
    out.push(zig(px - x), zig(py - y));
    x = px;
    y = py;
  });
  out.push(cmd(7, 1));
  return { out, end: [x, y] as [number, number] };
};
const packed = (nums: number[]) => nums.flatMap(varint);
const feature = (type: number, tags: number[], geometry: number[]) =>
  bytesField(2, [
    ...bytesField(2, packed(tags)),
    ...field(3, 0),
    ...varint(type),
    ...bytesField(4, packed(geometry)),
  ]);
const layer = (
  name: string,
  features: number[][],
  keys: string[],
  values: number[][],
) =>
  bytesField(3, [
    ...bytesField(1, str(name)),
    ...features.flat(),
    ...keys.flatMap((k) => bytesField(3, str(k))),
    ...values.flatMap((v) => bytesField(4, v)),
    ...field(5, 0),
    ...varint(4096),
  ]);

function sampleTile(): Uint8Array {
  const building = ring([
    [2000, 2000],
    [2100, 2000],
    [2100, 2100],
    [2000, 2100],
  ]).out;
  const park = ring([
    [1000, 1000],
    [1500, 1000],
    [1500, 1500],
    [1000, 1500],
  ]).out;
  const road = [cmd(1, 1), zig(0), zig(2048), cmd(2, 1), zig(4096), zig(0)];
  return new Uint8Array([
    // render_height (key 0) = 24 as a uint (value field 5)
    ...layer(
      "building",
      [feature(3, [0, 0], building)],
      ["render_height"],
      [[...field(5, 0), ...varint(24)]],
    ),
    ...layer("park", [feature(3, [], park)], [], []),
    ...layer(
      "transportation",
      [feature(2, [0, 0], road)],
      ["class"],
      [bytesField(1, str("primary"))],
    ),
    ...layer(
      "transportation_name",
      [feature(2, [0, 0, 1, 1], road)],
      ["name", "class"],
      [bytesField(1, str("Κηφισίας")), bytesField(1, str("primary"))],
    ),
    ...layer(
      "poi",
      [
        feature(1, [0, 0, 1, 1, 2, 2], [cmd(1, 1), zig(2600), zig(2600)]),
        feature(1, [0, 3, 1, 4], [cmd(1, 1), zig(100), zig(100)]),
      ],
      ["name", "class", "name:latin"],
      [
        bytesField(1, str("Άγιος Νικόλαος")),
        bytesField(1, str("place_of_worship")),
        bytesField(1, str("Agios Nikolaos")),
        bytesField(1, str("Στάση")),
        bytesField(1, str("bus")),
      ],
    ),
    ...layer(
      "place",
      [feature(1, [0, 0, 1, 1], [cmd(1, 1), zig(3000), zig(3000)])],
      ["name", "class"],
      [bytesField(1, str("Κηφισιά")), bytesField(1, str("suburb"))],
    ),
  ]);
}

const KIFISIA = { lat: 38.0736, lon: 23.8114 };

describe("the place", () => {
  test("comes from numbers in range, or from a map link that is only read", () => {
    expect(placeFrom(38.07, 23.81)).toEqual({ lat: 38.07, lon: 23.81 });
    expect(placeFrom("38.07", "23.81")).toEqual({ lat: 38.07, lon: 23.81 });
    expect(placeFrom(91, 0)).toBeNull();
    expect(placeFrom(0, 0)).toBeNull();
    expect(placeFrom("abc", 1)).toBeNull();
    expect(
      placeFromLink("https://www.google.com/maps/place/X/@38.0736,23.8114,17z"),
    ).toEqual(KIFISIA);
    expect(placeFromLink("https://maps.google.com/?q=38.0736,23.8114")).toEqual(
      KIFISIA,
    );
    expect(
      placeFromLink("https://www.openstreetmap.org/#map=17/38.0736/23.8114"),
    ).toEqual(KIFISIA);
    expect(placeFromLink("38.0736, 23.8114")).toEqual(KIFISIA);
    expect(placeFromLink("https://maps.app.goo.gl/AbCdEf")).toBeNull();
    expect(placeFromLink("x".repeat(3000))).toBeNull();
  });

  test("needs only the few tiles around it", () => {
    const tile = tileOf(KIFISIA);
    expect(tile).toMatchObject({ x: 9275, y: 6315 });
    const tiles = tilesAround(KIFISIA, 1100);
    expect(tiles.length).toBeGreaterThanOrEqual(1);
    expect(tiles.length).toBeLessThanOrEqual(9);
    expect(tiles).toContainEqual({ x: 9275, y: 6315 });
  });
});

describe("the map tile", () => {
  test("is read into the layers a flyover draws, with their properties", () => {
    const features = decodeTile(sampleTile());
    expect(features.map((f) => f.layer).sort()).toEqual([
      "building",
      "park",
      "place",
      "poi",
      "poi",
      "transportation",
      "transportation_name",
    ]);
    const building = features.find((f) => f.layer === "building");
    expect(building?.props.render_height).toBe(24);
    expect(building?.geometry[0]).toHaveLength(4);
    expect(
      features.find((f) => f.layer === "transportation")?.props.class,
    ).toBe("primary");
  });

  test("a damaged tile is refused, not half-read", () => {
    const bytes = sampleTile();
    expect(() => decodeTile(bytes.subarray(0, bytes.length - 7))).toThrow(
      TileError,
    );
    expect(() =>
      decodeTile(new Uint8Array([0x1a, 0xff, 0xff, 0xff, 0xff, 0x0f])),
    ).toThrow(TileError);
  });

  test("is drawn: the building stands up, and the pin is on the place", () => {
    const tile = tileOf(KIFISIA);
    const scene = sceneFrom(
      [{ x: tile.x, y: tile.y, features: decodeTile(sampleTile()) }],
      KIFISIA,
      5000,
    );
    expect(
      scene.shapes.some((s) => s.kind === "building" && s.height === 24),
    ).toBe(true);
    const size = 240;
    const frame = renderFrame(scene, cameraAt(1), size, size);
    expect(frame).toHaveLength(size * size * 3);
    const colours = new Set<number>();
    for (let o = 0; o < frame.length; o += 3) {
      colours.add(
        ((frame[o] as number) << 16) |
          ((frame[o + 1] as number) << 8) |
          (frame[o + 2] as number),
      );
    }
    expect(colours.size).toBeGreaterThan(3);
    // The pin's red is drawn somewhere above the middle of the picture.
    let red = 0;
    for (let o = 0; o < frame.length; o += 3) {
      if ((frame[o] as number) > 200 && (frame[o + 1] as number) < 90) red++;
    }
    expect(red).toBeGreaterThan(10);
  });
});

describe("names, the property and the camera", () => {
  const tile = tileOf(KIFISIA);
  const tiles = [{ x: tile.x, y: tile.y, features: decodeTile(sampleTile()) }];

  test("streets, landmarks and areas get names; bus stops do not", () => {
    const scene = sceneFrom(tiles, KIFISIA, 5000);
    const byKind = (kind: string) =>
      scene.labels.filter((l) => l.kind === kind).map((l) => l.text);
    expect(byKind("street")).toEqual(["Κηφισίας"]);
    expect(byKind("landmark")).toEqual(["Άγιος Νικόλαος"]);
    expect(byKind("area")).toEqual(["Κηφισιά"]);
    // For foreign buyers and guests, the Latin-letter name where the map has one.
    const latin = sceneFrom(tiles, KIFISIA, 5000, { language: "latin" });
    expect(latin.labels.find((l) => l.kind === "landmark")?.text).toBe(
      "Agios Nikolaos",
    );
  });

  test("the camera starts high above the area and ends low, aimed at the property", () => {
    const scene = sceneFrom(tiles, KIFISIA, 5000);
    const start = cameraAt(0, scene);
    const end = cameraAt(1, scene);
    expect(start.distance).toBeGreaterThan(1500);
    expect(start.pitch).toBeGreaterThan(55);
    expect(end.pitch).toBeLessThan(10);
    expect(end.distance).toBeLessThan(120);
    expect(end.target[0]).toBeCloseTo(scene.property.x, 0);
    expect(end.target[1]).toBeCloseTo(scene.property.y, 0);
  });

  test("the property's building is found and seen with nothing in between", () => {
    // A place inside the sample building: its middle, at 2050/4096 of the tile.
    const n = 2 ** 14;
    const lon = ((tile.x + 2050 / 4096) / n) * 360 - 180;
    const lat =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (tile.y + 2050 / 4096)) / n))) *
        180) /
      Math.PI;
    const scene = sceneFrom(tiles, { lat, lon }, 5000);
    expect(scene.shapes.some((s) => s.kind === "building" && s.property)).toBe(
      true,
    );
    expect(scene.viewpoint).not.toBeNull();
    const v = scene.viewpoint as { x: number; y: number };
    const away = Math.hypot(v.x - scene.property.x, v.y - scene.property.y);
    expect(away).toBeGreaterThanOrEqual(18);
    expect(away).toBeLessThanOrEqual(95);
  });
});

describe("the map intro tool", () => {
  const setup = detectVideoSetup({ enabled: true });
  const haveFfmpeg = Boolean(setup.ffmpeg && setup.ffprobe && setup.font);
  let root = "";
  const asked: string[] = [];

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ark-map-test-"));
    await mkdir(join(root, "in"), { recursive: true });
    useVideoSetup({ ...setup, mediaDir: root });
    useMapFetch(async (url) => {
      asked.push(url);
      if (url === "https://tiles.openfreemap.org/planet") {
        return new TextEncoder().encode(
          JSON.stringify({
            tiles: [
              "https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf",
            ],
          }),
        );
      }
      return sampleTile();
    });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("waits on an approval card that says where it is and what leaves the computer", async () => {
    expect(catalogueEntry("video")?.writeTools).toContain("make_map_intro");
    const prepared = await prepareCall({}, "make_map_intro", {
      name: "Βίλα χάρτης",
      link: "https://www.google.com/maps/@38.0736,23.8114,17z",
    });
    expect(prepared.refused).toBeUndefined();
    expect(prepared.summary).toContain("38.07360, 23.81140");
    expect(prepared.summary).toContain("maps/vila-chartis.mp4");
    expect(prepared.summary).toContain(
      "sees the area asked for, this computer's internet address",
    );
    expect(prepared.summary).toContain(MAP_CREDIT);
    expect(prepared.args).toMatchObject({
      latitude: 38.0736,
      longitude: 23.8114,
      seconds: 8,
      names: "local",
    });
    const bad = await prepareCall({}, "make_map_intro", {
      name: "x",
      link: "https://maps.app.goo.gl/AbC",
    });
    expect(bad.refused).toContain("latitude and longitude");
    const long = await prepareCall({}, "make_map_intro", {
      name: "x",
      latitude: 38,
      longitude: 23,
      seconds: 30,
    });
    expect(long.refused).toContain("5 to 12");
  });

  test("draws the flyover into media/in/maps from the open map data only", async () => {
    if (!haveFfmpeg) {
      console.log("map3d.test.ts: no FFmpeg here; the clip test did not run.");
      return;
    }
    const result = await callTool(
      { url: "builtin://video" },
      "make_map_intro",
      {
        name: "kifisia-map",
        latitude: KIFISIA.lat,
        longitude: KIFISIA.lon,
        seconds: 5,
      },
    );
    expect(result.isError).toBe(false);
    expect(result.text).toContain("maps/kifisia-map.mp4");
    expect(
      await Bun.file(join(root, "in", "maps", "kifisia-map.mp4")).exists(),
    ).toBe(true);
    expect(asked[0]).toBe("https://tiles.openfreemap.org/planet");
    expect(
      asked
        .slice(1)
        .every((u) =>
          u.startsWith("https://tiles.openfreemap.org/planet/test/14/"),
        ),
    ).toBe(true);
    expect(asked.length - 1).toBeLessThanOrEqual(9);
  });

  test("F1: a map name written as an FFmpeg expression is drawn as text and cannot jam video editing", async () => {
    if (!haveFfmpeg) return;
    const road = [cmd(1, 1), zig(0), zig(2048), cmd(2, 1), zig(4096), zig(0)];
    const hostile = new Uint8Array([
      ...layer(
        "transportation",
        [feature(2, [0, 0], road)],
        ["class"],
        [bytesField(1, str("primary"))],
      ),
      ...layer(
        "transportation_name",
        [feature(2, [0, 0, 1, 1], road)],
        ["name", "class"],
        [
          bytesField(1, str("%{eif:while(1,1):d}")),
          bytesField(1, str("primary")),
        ],
      ),
      ...layer(
        "place",
        [feature(1, [0, 0, 1, 1], [cmd(1, 1), zig(2600), zig(2600)])],
        ["name", "class"],
        [bytesField(1, str("100% Plaka")), bytesField(1, str("suburb"))],
      ),
    ]);
    useMapFetch(async (url) =>
      url === "https://tiles.openfreemap.org/planet"
        ? new TextEncoder().encode(
            JSON.stringify({
              tiles: [
                "https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf",
              ],
            }),
          )
        : hostile,
    );
    const started = Date.now();
    const result = await callTool(
      { url: "builtin://video" },
      "make_map_intro",
      {
        name: "hostile-names",
        latitude: KIFISIA.lat,
        longitude: KIFISIA.lon,
        seconds: 5,
      },
    );
    expect(Date.now() - started).toBeLessThan(90_000);
    expect(result.isError).toBe(false);
    // Both names were drawn (so FFmpeg read them as plain text) and are listed for the person to check.
    expect(result.text).toContain("%{eif:while(1,1):d}");
    expect(result.text).toContain("100% Plaka");
  }, 120_000);

  test("refuses a tile address that leaves the map service", async () => {
    if (!haveFfmpeg) return;
    useMapFetch(async () =>
      new TextEncoder().encode(
        JSON.stringify({ tiles: ["https://evil.example/{z}/{x}/{y}.pbf"] }),
      ),
    );
    const result = await callTool(
      { url: "builtin://video" },
      "make_map_intro",
      {
        name: "elsewhere",
        latitude: KIFISIA.lat,
        longitude: KIFISIA.lon,
      },
    );
    expect(result.isError).toBe(true);
    expect(
      await Bun.file(join(root, "in", "maps", "elsewhere.mp4")).exists(),
    ).toBe(false);
  });
});

describe("map data anyone can edit cannot jam or freeze the app (Security Engineer, v0.1.68)", () => {
  const tile = tileOf(KIFISIA);

  test("F2: a building with a huge or negative height is kept to sane metres, and a frame still draws", () => {
    const building = ring([
      [2000, 2000],
      [2100, 2000],
      [2100, 2100],
      [2000, 2100],
    ]).out;
    const float64 = (v: number) => {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, v, true);
      return [...field(3, 1), ...b];
    };
    const bytes = new Uint8Array(
      layer(
        "building",
        [feature(3, [0, 0, 1, 1], building)],
        ["render_height", "render_min_height"],
        [float64(1e300), float64(-1e300)],
      ),
    );
    const scene = sceneFrom(
      [{ x: tile.x, y: tile.y, features: decodeTile(bytes) }],
      KIFISIA,
      5000,
    );
    const b = scene.shapes.find((s) => s.kind === "building");
    expect(b && b.kind === "building" ? [b.height, b.base] : null).toEqual([
      300, 0,
    ]);
    const started = performance.now();
    renderFrame(scene, cameraAt(1, scene), 200, 200);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  test("F3: a tile with too many features is refused", () => {
    const one = feature(1, [], [cmd(1, 1), 0, 0]);
    const many = Array.from({ length: 60_001 }, () => one);
    const bytes = new Uint8Array(layer("poi", many, [], []));
    expect(() => decodeTile(bytes)).toThrow(TileError);
  });

  test("F5: invisible and direction-changing characters are taken out of names", () => {
    const named = new Uint8Array(
      layer(
        "place",
        [feature(1, [0, 0, 1, 1], [cmd(1, 1), zig(2048), zig(2048)])],
        ["name", "class"],
        [
          bytesField(1, str("Κηφ\u202Eισιά\u200B")),
          bytesField(1, str("suburb")),
        ],
      ),
    );
    const scene = sceneFrom(
      [{ x: tile.x, y: tile.y, features: decodeTile(named) }],
      KIFISIA,
      5000,
    );
    expect(scene.labels.find((l) => l.kind === "area")?.text).toBe("Κηφισιά");
  });
});

describe("the Security Engineer's second look (v0.1.68 N1, N2, N4)", () => {
  const tile = tileOf(KIFISIA);

  test("N1: a small packed reply that unpacks past the limit is refused without filling the memory", async () => {
    const bomb = Bun.gzipSync(new Uint8Array(64 * 1024 * 1024));
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(bomb, {
          headers: {
            "content-encoding": "gzip",
            "content-type": "application/x-protobuf",
          },
        }),
    });
    try {
      const before = process.memoryUsage().rss;
      await expect(
        fetchMapData(`http://127.0.0.1:${server.port}/t.pbf`),
      ).rejects.toThrow("too large");
      expect(process.memoryUsage().rss - before).toBeLessThan(48 * 1024 * 1024);
    } finally {
      server.stop(true);
    }
  });

  test("N2: invisible characters judged on whole code points, tags and fillers included, are taken out", () => {
    const hidden =
      "Pl\u{E0069}\u{E0067}aka\u0085\u3164\u061C\uFE0F\u{E0100}\uFFF9";
    const named = new Uint8Array(
      layer(
        "place",
        [feature(1, [0, 0, 1, 1], [cmd(1, 1), zig(2048), zig(2048)])],
        ["name", "class"],
        [bytesField(1, str(hidden)), bytesField(1, str("suburb"))],
      ),
    );
    const scene = sceneFrom(
      [{ x: tile.x, y: tile.y, features: decodeTile(named) }],
      KIFISIA,
      5000,
    );
    expect(scene.labels.find((l) => l.kind === "area")?.text).toBe("Plaka");
  });

  test("N4: the feature limit counts the whole tile, every layer together", () => {
    const one = feature(1, [], [cmd(1, 1), 0, 0]);
    const half = Array.from({ length: 35_000 }, () => one);
    const bytes = new Uint8Array([
      ...layer("poi", half, [], []),
      ...layer("building", half, [], []),
    ]);
    expect(() => decodeTile(bytes)).toThrow(TileError);
  });
});

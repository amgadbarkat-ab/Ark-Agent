/**
 * A 3D map flyover of a property's area, drawn on the business's own computer (Vitrina, Amgad 6 Dec
 * 2026: "a free map built from OpenStreetMap data, made inside the app", at no cost to BlackArk or
 * the customer).
 *
 * WHERE THE MAP COMES FROM. OpenStreetMap data as vector tiles from OpenFreeMap: free, no key, and
 * commercial use allowed, with the credit "© OpenStreetMap contributors" shown on the video (the
 * data's licence requires it, so the credit is drawn into every frame by the caller). Only the few
 * tiles around the place are fetched (at most 9, well inside OpenFreeMap's limits), once per clip.
 *
 * HOW IT IS DRAWN. No graphics card, browser or library: this module reads the tiles itself
 * (`decodeTile`), keeps what lies within a radius of the place, and draws each frame in software
 * (`renderFrame`): ground, water and parks flat, roads as bands, buildings raised to their height
 * (a default where the data has none), sorted back to front, the property's building in its own
 * colour with a pin on it, and the names of the streets, landmarks and areas around (Amgad, 6 Dec
 * 2026). The camera comes down from high above to street level in front of the property and holds
 * on it (`cameraAt`). Frames are raw RGB for FFmpeg to encode; label pictures come from the caller.
 *
 * WHAT IS TRUSTED. The tile bytes are read with bounds checks; a malformed tile throws and the clip
 * is refused. Coordinates are numbers checked against their ranges before anything is fetched.
 */

// ---- where the place is --------------------------------------------------------------------------

export type Place = { lat: number; lon: number };

/** A place from numbers, or null when they are not a latitude and longitude. */
export function placeFrom(lat: unknown, lon: unknown): Place | null {
  const a = typeof lat === "number" ? lat : Number(lat);
  const b = typeof lon === "number" ? lon : Number(lon);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (Math.abs(a) > 85 || Math.abs(b) > 180) return null;
  if (a === 0 && b === 0) return null;
  return { lat: a, lon: b };
}

/**
 * The place in a map link the person pasted, read from the text only (the link is never opened):
 * `@38.07,23.81` (Google Maps), `q=` / `ll=` / `query=` pairs, `#map=17/38.07/23.81`
 * (OpenStreetMap), or two bare numbers.
 */
export function placeFromLink(link: unknown): Place | null {
  if (typeof link !== "string" || link.length > 2000) return null;
  const n = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const patterns = [
    new RegExp(`@${n},${n}`),
    new RegExp(
      `[?&](?:q|ll|query|center|destination)=${n}(?:,|%2C)\\s*${n}`,
      "i",
    ),
    new RegExp(`#map=\\d{1,2}/${n}/${n}`),
    new RegExp(`!3d${n}!4d${n}`),
    new RegExp(`^\\s*${n}\\s*,\\s*${n}\\s*$`),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(link);
    if (match) {
      const place = placeFrom(match[1], match[2]);
      if (place) return place;
    }
  }
  return null;
}

// ---- tiles -------------------------------------------------------------------------------------

export const TILE_ZOOM = 14;

/** The tile column and row a place falls in, at a zoom, with the fraction inside the tile. */
export function tileOf(
  place: Place,
  zoom = TILE_ZOOM,
): { x: number; y: number; fx: number; fy: number } {
  const n = 2 ** zoom;
  const xf = ((place.lon + 180) / 360) * n;
  const rad = (place.lat * Math.PI) / 180;
  const yf = ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n;
  const x = Math.floor(xf);
  const y = Math.floor(yf);
  return { x, y, fx: xf - x, fy: yf - y };
}

/** The tiles that cover `radius` metres around the place: 1 to 9 of them. */
export function tilesAround(
  place: Place,
  radius: number,
  zoom = TILE_ZOOM,
): { x: number; y: number }[] {
  const { x, y, fx, fy } = tileOf(place, zoom);
  const tileMetres =
    (40_075_016 * Math.cos((place.lat * Math.PI) / 180)) / 2 ** zoom;
  const r = radius / tileMetres;
  const xs = [
    x,
    ...(fx - r < 0 ? [x - 1] : []),
    ...(fx + r > 1 ? [x + 1] : []),
  ];
  const ys = [
    y,
    ...(fy - r < 0 ? [y - 1] : []),
    ...(fy + r > 1 ? [y + 1] : []),
  ];
  const n = 2 ** zoom;
  const out: { x: number; y: number }[] = [];
  for (const tx of xs)
    for (const ty of ys)
      if (ty >= 0 && ty < n) out.push({ x: (tx + n) % n, y: ty });
  return out;
}

// ---- reading a vector tile (Mapbox Vector Tile 2, protobuf) ---------------------------------------

export class TileError extends Error {}

/** More than a dense city tile ever holds; past this the tile is refused (SE v0.1.68 F3). */
export const MAX_TILE_FEATURES = 60_000;
export const MAX_TILE_POINTS = 1_500_000;

class Reader {
  pos = 0;
  constructor(
    readonly buf: Uint8Array,
    readonly end = buf.length,
  ) {}
  varint(): number {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (this.pos >= this.end) throw new TileError("truncated varint");
      const byte = this.buf[this.pos++] as number;
      result += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return result;
      shift += 7;
      if (shift > 49) throw new TileError("varint too long");
    }
  }
  bytes(): Uint8Array {
    const len = this.varint();
    if (this.pos + len > this.end)
      throw new TileError("field runs past the end");
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }
  skip(wire: number): void {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) this.bytes();
    else if (wire === 5) this.pos += 4;
    else throw new TileError(`wire type ${wire}`);
    if (this.pos > this.end) throw new TileError("field runs past the end");
  }
}

const utf8 = new TextDecoder();

function packed(bytes: Uint8Array): number[] {
  const reader = new Reader(bytes);
  const out: number[] = [];
  while (reader.pos < reader.end) out.push(reader.varint());
  return out;
}

type Value = string | number | boolean;

function value(bytes: Uint8Array): Value {
  const reader = new Reader(bytes);
  let out: Value = "";
  while (reader.pos < reader.end) {
    const key = reader.varint();
    const field = key >> 3;
    const wire = key & 7;
    if (field === 1 && wire === 2) out = utf8.decode(reader.bytes());
    else if (field === 2 && wire === 5) {
      if (reader.pos + 4 > reader.end)
        throw new TileError("value runs past the end");
      out = new DataView(
        bytes.buffer,
        bytes.byteOffset + reader.pos,
        4,
      ).getFloat32(0, true);
      reader.pos += 4;
    } else if (field === 3 && wire === 1) {
      if (reader.pos + 8 > reader.end)
        throw new TileError("value runs past the end");
      out = new DataView(
        bytes.buffer,
        bytes.byteOffset + reader.pos,
        8,
      ).getFloat64(0, true);
      reader.pos += 8;
    } else if ((field === 4 || field === 5) && wire === 0)
      out = reader.varint();
    else if (field === 6 && wire === 0) {
      const v = reader.varint();
      out = v % 2 === 1 ? -(v + 1) / 2 : v / 2;
    } else if (field === 7 && wire === 0) out = reader.varint() !== 0;
    else reader.skip(wire);
  }
  return out;
}

export type TileFeature = {
  layer: string;
  type: 1 | 2 | 3;
  props: Record<string, Value>;
  /** Rings (polygons) or lines, in tile units (0..extent). */
  geometry: [number, number][][];
  extent: number;
};

/** Decodes the geometry command stream of one feature. */
function geometryOf(commands: number[]): [number, number][][] {
  const parts: [number, number][][] = [];
  let current: [number, number][] = [];
  let x = 0;
  let y = 0;
  let i = 0;
  while (i < commands.length) {
    const header = commands[i++] as number;
    const id = header & 7;
    const count = header >> 3;
    if (id === 1 || id === 2) {
      for (let k = 0; k < count; k++) {
        if (i + 1 >= commands.length)
          throw new TileError("geometry runs short");
        const dx = commands[i++] as number;
        const dy = commands[i++] as number;
        x += (dx >> 1) ^ -(dx & 1);
        y += (dy >> 1) ^ -(dy & 1);
        if (id === 1) {
          if (current.length > 0) parts.push(current);
          current = [];
        }
        current.push([x, y]);
      }
    } else if (id === 7) {
      if (current.length > 0) parts.push(current);
      current = [];
    } else {
      throw new TileError(`geometry command ${id}`);
    }
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

const WANTED = new Set([
  "water",
  "landcover",
  "landuse",
  "park",
  "transportation",
  "building",
  "transportation_name",
  "poi",
  "place",
]);

/** The features of the layers a flyover draws, from one tile's bytes. */
export function decodeTile(
  bytes: Uint8Array,
  wanted: Set<string> = WANTED,
): TileFeature[] {
  let points = 0;
  let featureCount = 0;
  const tile = new Reader(bytes);
  const features: TileFeature[] = [];
  while (tile.pos < tile.end) {
    const key = tile.varint();
    if (key >> 3 !== 3 || (key & 7) !== 2) {
      tile.skip(key & 7);
      continue;
    }
    const layerBytes = tile.bytes();
    const layer = new Reader(layerBytes);
    let name = "";
    let extent = 4096;
    const keys: string[] = [];
    const values: Value[] = [];
    const raw: { tags: number[]; type: number; geometry: number[] }[] = [];
    while (layer.pos < layer.end) {
      const k = layer.varint();
      const field = k >> 3;
      const wire = k & 7;
      if (field === 1 && wire === 2) name = utf8.decode(layer.bytes());
      else if (field === 2 && wire === 2) {
        const f = new Reader(layer.bytes());
        const feature = {
          tags: [] as number[],
          type: 0,
          geometry: [] as number[],
        };
        while (f.pos < f.end) {
          const fk = f.varint();
          const ff = fk >> 3;
          const fw = fk & 7;
          if (ff === 2 && fw === 2) feature.tags = packed(f.bytes());
          else if (ff === 3 && fw === 0) feature.type = f.varint();
          else if (ff === 4 && fw === 2) feature.geometry = packed(f.bytes());
          else f.skip(fw);
        }
        raw.push(feature);
        // Counted over the whole tile, every layer together (SE v0.1.68 N4).
        if (++featureCount > MAX_TILE_FEATURES)
          throw new TileError("too many features");
      } else if (field === 3 && wire === 2)
        keys.push(utf8.decode(layer.bytes()));
      else if (field === 4 && wire === 2) values.push(value(layer.bytes()));
      else if (field === 5 && wire === 0) extent = layer.varint() || 4096;
      else layer.skip(wire);
    }
    if (!wanted.has(name)) continue;
    for (const f of raw) {
      if (f.type < 1 || f.type > 3) continue;
      const props: Record<string, Value> = {};
      for (let t = 0; t + 1 < f.tags.length; t += 2) {
        const k = keys[f.tags[t] as number];
        const v = values[f.tags[t + 1] as number];
        if (k !== undefined && v !== undefined) props[k] = v;
      }
      points += f.geometry.length;
      if (points > MAX_TILE_POINTS * 2) throw new TileError("too many points");
      features.push({
        layer: name,
        type: f.type as 1 | 2 | 3,
        props,
        geometry: geometryOf(f.geometry),
        extent,
      });
    }
  }
  return features;
}

// ---- the scene, in metres around the place ------------------------------------------------------

type RGB = [number, number, number];
type V3 = [number, number, number];

export type Shape =
  | { kind: "flat"; ring: [number, number][]; color: RGB; order: number }
  | {
      kind: "building";
      ring: [number, number][];
      height: number;
      base: number;
      color: RGB;
      /** The building the property is in. */
      property?: boolean;
    };

/** A label's picture: RGBA pixels, drawn by the caller (FFmpeg) once per label. */
export type Sprite = { w: number; h: number; rgba: Uint8Array };

export type Label = {
  text: string;
  kind: "street" | "landmark" | "area";
  /** Metres east, north and up of the place. */
  at: V3;
  /** Lower comes first when labels would cover each other. */
  priority: number;
  sprite?: Sprite;
};

export type Scene = {
  shapes: Shape[];
  labels: Label[];
  radius: number;
  /** Where the property is (its building's middle, or the place), and how tall. */
  property: { x: number; y: number; height: number };
  /**
   * Where the camera stands at the end: the nearest open spot, preferably on a street, from which
   * no other building stands between it and the property.
   */
  viewpoint: { x: number; y: number } | null;
};

const COLORS = {
  ground: [236, 232, 223] as RGB,
  water: [158, 199, 230] as RGB,
  green: [196, 222, 176] as RGB,
  sand: [240, 228, 196] as RGB,
  road: [255, 255, 255] as RGB,
  major: [252, 222, 160] as RGB,
  building: [214, 206, 196] as RGB,
  property: [232, 160, 106] as RGB,
  sky: [205, 225, 242] as RGB,
  skyTop: [150, 190, 228] as RGB,
  pin: [222, 60, 52] as RGB,
};

const ROAD_WIDTH: Record<string, number> = {
  motorway: 16,
  trunk: 14,
  primary: 12,
  secondary: 10,
  tertiary: 8,
  minor: 6,
  service: 4,
  track: 3,
  path: 2,
};

const STREET_RANK: Record<string, number> = {
  motorway: 0,
  trunk: 0,
  primary: 1,
  secondary: 2,
  tertiary: 3,
  minor: 4,
  service: 6,
};

/** Landmark kinds worth a name on a property video, best first. */
const LANDMARK_RANK: Record<string, number> = {
  railway: 1,
  attraction: 1,
  museum: 1,
  town_hall: 1,
  stadium: 2,
  place_of_worship: 2,
  college: 2,
  hospital: 2,
  park: 2,
  school: 3,
  library: 3,
  beach: 1,
  harbor: 1,
  ferry_terminal: 1,
};

function flatColor(f: TileFeature): RGB | null {
  if (f.layer === "water") return COLORS.water;
  if (f.layer === "park") return COLORS.green;
  const cls = String(f.props.class ?? "");
  if (f.layer === "landcover") {
    if (cls === "sand" || cls === "rock") return COLORS.sand;
    if (cls === "ice") return [245, 248, 250];
    return COLORS.green;
  }
  if (f.layer === "landuse") {
    if (
      [
        "park",
        "cemetery",
        "grass",
        "recreation_ground",
        "pitch",
        "playground",
      ].includes(cls)
    ) {
      return COLORS.green;
    }
    return null;
  }
  return null;
}

function layerOrder(f: TileFeature): number {
  return f.layer === "landcover"
    ? 1
    : f.layer === "landuse"
      ? 2
      : f.layer === "park"
        ? 3
        : f.layer === "water"
          ? 4
          : 5;
}

/** A road line as a band of polygons, `width` metres wide. */
function bands(line: [number, number][], width: number): [number, number][][] {
  const out: [number, number][][] = [];
  const h = width / 2;
  for (let i = 0; i + 1 < line.length; i++) {
    const [x1, y1] = line[i] as [number, number];
    const [x2, y2] = line[i + 1] as [number, number];
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 0.01) continue;
    const nx = (-(y2 - y1) / len) * h;
    const ny = ((x2 - x1) / len) * h;
    // Lengthened by half a width at each end, so the joins between segments close.
    const ex = ((x2 - x1) / len) * h;
    const ey = ((y2 - y1) / len) * h;
    out.push([
      [x1 - ex + nx, y1 - ey + ny],
      [x2 + ex + nx, y2 + ey + ny],
      [x2 + ex - nx, y2 + ey - ny],
      [x1 - ex - nx, y1 - ey - ny],
    ]);
  }
  return out;
}

/** The point of a line nearest to (px, py), with its distance. */
function nearestOnLine(
  line: [number, number][],
  px: number,
  py: number,
): { x: number; y: number; d: number } {
  let best = {
    x: line[0]?.[0] ?? 0,
    y: line[0]?.[1] ?? 0,
    d: Number.POSITIVE_INFINITY,
  };
  for (let i = 0; i + 1 < line.length; i++) {
    const [x1, y1] = line[i] as [number, number];
    const [x2, y2] = line[i + 1] as [number, number];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    const t =
      len2 > 0
        ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2))
        : 0;
    const x = x1 + dx * t;
    const y = y1 + dy * t;
    const d = Math.hypot(px - x, py - y);
    if (d < best.d) best = { x, y, d };
  }
  return best;
}

function inside(ring: [number, number][], px: number, py: number): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)
      hit = !hit;
  }
  return hit;
}

function centroid(ring: [number, number][]): [number, number] {
  let cx = 0;
  let cy = 0;
  for (const [x, y] of ring) {
    cx += x;
    cy += y;
  }
  return [cx / ring.length, cy / ring.length];
}

/** Characters that show nothing or change how the rest shows: controls, formats (bidi, tags), private use. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}]/u;
/** Letters that draw as blank space, and variation selectors. */
const FILLERS = new Set([
  0x115f, 0x1160, 0x3164, 0xffa0, 0x180e, 0x2800, 0x17b4, 0x17b5,
]);
const isFiller = (cp: number) =>
  FILLERS.has(cp) ||
  (cp >= 0xfe00 && cp <= 0xfe0f) ||
  (cp >= 0xe0100 && cp <= 0xe01ef);

/** The language the names are shown in: the local name, or its Latin-letter form for guests. */
export type NameLanguage = "local" | "latin";

function nameOf(props: Record<string, Value>, language: NameLanguage): string {
  const local = typeof props.name === "string" ? props.name : "";
  const latin =
    (typeof props["name:en"] === "string" && props["name:en"]) ||
    (typeof props["name:latin"] === "string" && props["name:latin"]) ||
    "";
  const chosen = language === "latin" ? latin || local : local || latin;
  // One line, short enough for a label, no control characters.
  return (
    [...chosen]
      // No control, format, invisible, filler or private characters from the map data, judged on
      // whole code points (SE v0.1.68 F5, N2): what shows is what the person reads.
      .filter((ch) => !HIDDEN.test(ch) && !isFiller(ch.codePointAt(0) ?? 0))
      .join("")
      .trim()
      .slice(0, 40)
  );
}

function segmentsCross(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * The spot the flyover ends on: around the property at 18 to 95 m, the one nearest to 40 m that
 * is not inside a building and from which no other building's walls cross the line to the
 * property, with a spot on a street preferred.
 */
export function viewpointFor(
  property: Extract<Shape, { kind: "building" }>,
  shapes: Shape[],
  roads: [number, number][][],
): { x: number; y: number } | null {
  const [px, py] = centroid(property.ring);
  const others = shapes.filter(
    (s): s is Extract<Shape, { kind: "building" }> =>
      s.kind === "building" &&
      s !== property &&
      s.ring.some(([x, y]) => Math.hypot(x - px, y - py) < 130),
  );
  const nearRoads = roads.filter((line) => nearestOnLine(line, px, py).d < 130);
  let best: { x: number; y: number; score: number } | null = null;
  for (const d of [18, 25, 35, 50, 70, 95]) {
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const vx = px + Math.sin(a) * d;
      const vy = py + Math.cos(a) * d;
      if (inside(property.ring, vx, vy)) continue;
      let blocked = false;
      for (const o of others) {
        if (inside(o.ring, vx, vy)) {
          blocked = true;
          break;
        }
        for (let i = 0; i < o.ring.length && !blocked; i++) {
          const [x1, y1] = o.ring[i] as [number, number];
          const [x2, y2] = o.ring[(i + 1) % o.ring.length] as [number, number];
          if (segmentsCross(vx, vy, px, py, x1, y1, x2, y2)) blocked = true;
        }
        if (blocked) break;
      }
      if (blocked) continue;
      const onRoad = nearRoads.some(
        (line) => nearestOnLine(line, vx, vy).d < 6,
      );
      // About 40 m away shows the whole building; a spot on a street is preferred.
      const score = Math.abs(d - 40) + (onRoad ? 0 : 30);
      if (!best || score < best.score) best = { x: vx, y: vy, score };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

/** The features of the fetched tiles, in metres east and north of the place, within `radius`. */
export function sceneFrom(
  tiles: { x: number; y: number; features: TileFeature[] }[],
  place: Place,
  radius: number,
  options: { language?: NameLanguage; zoom?: number } = {},
): Scene {
  const zoom = options.zoom ?? TILE_ZOOM;
  const language = options.language ?? "local";
  const n = 2 ** zoom;
  const cosLat = Math.cos((place.lat * Math.PI) / 180);
  const toMetres = (
    tx: number,
    ty: number,
    px: number,
    py: number,
    extent: number,
  ): [number, number] => {
    const lon = ((tx + px / extent) / n) * 360 - 180;
    const lat =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + py / extent)) / n))) *
        180) /
      Math.PI;
    return [(lon - place.lon) * cosLat * 111_320, (lat - place.lat) * 110_574];
  };
  const near = (ring: [number, number][]) =>
    ring.some(([x, y]) => Math.abs(x) < radius && Math.abs(y) < radius);
  const shapes: Shape[] = [];
  const streets = new Map<string, { at: V3; d: number; rank: number }>();
  const landmarks = new Map<string, { at: V3; d: number; rank: number }>();
  const areas = new Map<string, { at: V3; d: number; rank: number }>();
  const roadLines: [number, number][][] = [];
  for (const tile of tiles) {
    for (const f of tile.features) {
      const parts = f.geometry.map((part) =>
        part.map(([px, py]) => toMetres(tile.x, tile.y, px, py, f.extent)),
      );
      if (f.layer === "building" && f.type === 3) {
        if (f.props.hide_3d === true) continue;
        // Kept to sane metres whatever the tile says (Security Engineer, v0.1.68 F2).
        const rawHeight = Number(f.props.render_height ?? 0);
        const height =
          Number.isFinite(rawHeight) && rawHeight > 0
            ? Math.min(rawHeight, 300)
            : 6;
        const rawBase = Number(f.props.render_min_height ?? 0);
        const base =
          Number.isFinite(rawBase) && rawBase > 0 && rawBase < height
            ? rawBase
            : 0;
        for (const ring of parts) {
          if (ring.length >= 3 && near(ring)) {
            shapes.push({
              kind: "building",
              ring,
              height,
              base,
              color: COLORS.building,
            });
          }
        }
      } else if (f.layer === "transportation" && f.type === 2) {
        const cls = String(f.props.class ?? "minor");
        if (f.props.brunnel === "tunnel") continue;
        const width = ROAD_WIDTH[cls] ?? 0;
        if (!width) continue;
        const color = ["motorway", "trunk", "primary"].includes(cls)
          ? COLORS.major
          : COLORS.road;
        for (const line of parts) {
          if (!near(line)) continue;
          if (STREET_RANK[cls] !== undefined) roadLines.push(line);
          for (const band of bands(line, width))
            shapes.push({ kind: "flat", ring: band, color, order: 6 });
        }
      } else if (f.layer === "transportation_name" && f.type === 2) {
        const rank = STREET_RANK[String(f.props.class ?? "")];
        const name = nameOf(f.props, language);
        if (rank === undefined || !name) continue;
        for (const line of parts) {
          const p = nearestOnLine(line, 0, 0);
          if (p.d > radius) continue;
          const seen = streets.get(name);
          if (!seen || p.d < seen.d)
            streets.set(name, { at: [p.x, p.y, 0], d: p.d, rank });
        }
      } else if (f.layer === "poi" && f.type === 1) {
        const cls = String(f.props.class ?? "");
        const sub = String(f.props.subclass ?? "");
        const kindRank = LANDMARK_RANK[cls];
        if (
          kindRank === undefined ||
          (cls === "hospital" && sub !== "hospital")
        )
          continue;
        if (cls === "railway" && !["subway", "station", "halt"].includes(sub))
          continue;
        const name = nameOf(f.props, language);
        if (!name) continue;
        const [x, y] = parts[0]?.[0] ?? [Number.NaN, Number.NaN];
        const d = Math.hypot(x, y);
        if (!(d <= radius)) continue;
        const rank = kindRank * 10 + Math.min(9, Number(f.props.rank ?? 5));
        const seen = landmarks.get(name);
        if (!seen || rank < seen.rank)
          landmarks.set(name, { at: [x, y, 12], d, rank });
      } else if (f.layer === "place" && f.type === 1) {
        const cls = String(f.props.class ?? "");
        if (
          ![
            "suburb",
            "neighbourhood",
            "quarter",
            "village",
            "town",
            "city",
          ].includes(cls)
        )
          continue;
        const name = nameOf(f.props, language);
        const [x, y] = parts[0]?.[0] ?? [Number.NaN, Number.NaN];
        const d = Math.hypot(x, y);
        if (!name || !(d <= radius * 1.6)) continue;
        areas.set(name, {
          at: [x, y, 0],
          d,
          rank: cls === "neighbourhood" || cls === "quarter" ? 1 : 0,
        });
      } else if (f.type === 3) {
        const color = flatColor(f);
        if (!color) continue;
        for (const ring of parts) {
          if (ring.length >= 3 && near(ring))
            shapes.push({ kind: "flat", ring, color, order: layerOrder(f) });
        }
      }
    }
  }

  // The property's building: the one the place is in, else the nearest within 35 m.
  let property: Extract<Shape, { kind: "building" }> | undefined;
  let nearest = 35;
  for (const s of shapes) {
    if (s.kind !== "building") continue;
    if (inside(s.ring, 0, 0)) {
      property = s;
      break;
    }
    const [cx, cy] = centroid(s.ring);
    const d = Math.hypot(cx, cy);
    if (d < nearest) {
      nearest = d;
      property = s;
    }
  }
  if (property) {
    property.property = true;
    property.color = COLORS.property;
  }
  const [px, py] = property ? centroid(property.ring) : [0, 0];

  const viewpoint = property ? viewpointFor(property, shapes, roadLines) : null;

  const labels: Label[] = [];
  const byDistance = (
    a: [string, { d: number; rank: number }],
    b: [string, { d: number; rank: number }],
  ) => a[1].d + a[1].rank * 60 - (b[1].d + b[1].rank * 60);
  for (const [text, s] of [...streets].sort(byDistance).slice(0, 18)) {
    labels.push({
      text,
      kind: "street",
      at: s.at,
      priority: 100 + s.rank * 10 + Math.round(s.d / 50),
    });
  }
  for (const [text, s] of [...landmarks]
    .sort((a, b) => a[1].rank - b[1].rank || a[1].d - b[1].d)
    .slice(0, 10)) {
    labels.push({ text, kind: "landmark", at: s.at, priority: s.rank });
  }
  for (const [text, s] of [...areas]
    .sort((a, b) => a[1].d - b[1].d)
    .slice(0, 4)) {
    labels.push({ text, kind: "area", at: s.at, priority: 50 + s.rank });
  }
  return {
    shapes,
    labels,
    radius,
    property: { x: px, y: py, height: property?.height ?? 0 },
    viewpoint,
  };
}

// ---- the camera ------------------------------------------------------------------------------------

export type Camera = {
  /** The point the camera looks at, metres east, north and up of the place. */
  target: V3;
  /** Degrees clockwise from north that the camera looks towards. */
  bearing: number;
  /** Degrees down from the horizon. */
  pitch: number;
  /** Metres from the target to the camera. */
  distance: number;
  /** Vertical field of view in degrees. */
  fov: number;
};

const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * The flyover (Amgad, 6 Dec 2026): from high above the area, turning and coming down to street
 * level in front of the property, then holding on its outside for the last part of the clip.
 */
export function cameraAt(
  t: number,
  scene?: Pick<Scene, "property" | "viewpoint">,
): Camera {
  const p = scene?.property ?? { x: 0, y: 0, height: 0 };
  const s = scene?.viewpoint ?? null;
  // From the viewpoint towards the property; without one, a fixed view from the south-west.
  const dx = s ? p.x - s.x : 0;
  const dy = s ? p.y - s.y : 0;
  const across = s ? Math.hypot(dx, dy) : 0;
  const finalBearing = across > 0.5 ? (Math.atan2(dx, dy) * 180) / Math.PI : 30;
  const finalPitch = 7;
  // The camera ends standing on the street, looking across at the property's front.
  const finalDistance = s
    ? Math.max(14, across) / Math.cos((finalPitch * Math.PI) / 180)
    : 60;
  const finalTarget: V3 = [
    p.x,
    p.y,
    Math.min(Math.max(p.height * 0.45, 3), 12),
  ];
  // The last 18% holds on the property, drifting a little closer.
  const fly = Math.min(1, t / 0.82);
  const hold = t <= 0.82 ? 0 : (t - 0.82) / 0.18;
  const e = smooth(fly);
  const startDistance = 1700;
  const distance =
    Math.exp(lerp(Math.log(startDistance), Math.log(finalDistance), e)) *
    (1 - 0.08 * smooth(hold));
  const pitch = lerp(60, finalPitch, smooth(Math.min(1, fly * 1.1)));
  const bearing = lerp(finalBearing - 110, finalBearing, e) + 3 * hold;
  const te = e * e;
  return {
    target: [finalTarget[0] * te, finalTarget[1] * te, finalTarget[2] * te],
    bearing,
    pitch,
    distance,
    fov: lerp(42, 55, smooth(Math.max(0, (fly - 0.6) / 0.4))),
  };
}

/** World (east, north, up) to camera space (right, up, forward), aimed at the camera's target. */
function viewOf(cam: Camera): (p: V3) => V3 {
  const b = (cam.bearing * Math.PI) / 180;
  const pitch = (cam.pitch * Math.PI) / 180;
  const fx = Math.sin(b);
  const fy = Math.cos(b);
  const forward: V3 = [
    fx * Math.cos(pitch),
    fy * Math.cos(pitch),
    -Math.sin(pitch),
  ];
  const eye: V3 = [
    cam.target[0] - forward[0] * cam.distance,
    cam.target[1] - forward[1] * cam.distance,
    cam.target[2] - forward[2] * cam.distance,
  ];
  const right: V3 = [fy, -fx, 0];
  const up: V3 = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  return ([x, y, z]) => {
    const dx = x - eye[0];
    const dy = y - eye[1];
    const dz = z - eye[2];
    return [
      dx * right[0] + dy * right[1] + dz * right[2],
      dx * up[0] + dy * up[1] + dz * up[2],
      dx * forward[0] + dy * forward[1] + dz * forward[2],
    ];
  };
}

// ---- drawing ---------------------------------------------------------------------------------------

const NEAR = 2;

/** Clips a camera-space polygon to the near plane (Sutherland–Hodgman). */
function clipNear(poly: V3[]): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as V3;
    const b = poly[(i + 1) % poly.length] as V3;
    const ain = a[2] >= NEAR;
    const bin = b[2] >= NEAR;
    if (ain) out.push(a);
    if (ain !== bin) {
      const t = (NEAR - a[2]) / (b[2] - a[2]);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
    }
  }
  return out;
}

/** Fills a screen polygon (even-odd) into an RGB buffer. */
function fill(
  buf: Uint8Array,
  w: number,
  h: number,
  pts: [number, number][],
  color: RGB,
): void {
  if (pts.length < 3) return;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const y0 = Math.max(0, Math.ceil(minY - 0.5));
  const y1 = Math.min(h - 1, Math.floor(maxY - 0.5));
  const xs: number[] = [];
  for (let y = y0; y <= y1; y++) {
    const sy = y + 0.5;
    xs.length = 0;
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i] as [number, number];
      const [bx, by] = pts[(i + 1) % pts.length] as [number, number];
      if ((ay <= sy && by > sy) || (by <= sy && ay > sy))
        xs.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil((xs[k] as number) - 0.5));
      const xb = Math.min(w - 1, Math.floor((xs[k + 1] as number) - 0.5));
      let o = (y * w + xa) * 3;
      for (let x = xa; x <= xb; x++, o += 3) {
        buf[o] = color[0];
        buf[o + 1] = color[1];
        buf[o + 2] = color[2];
      }
    }
  }
}

/** Draws a label's picture with its alpha, its top-left at (x, y), faded by `alpha`. */
function blit(
  buf: Uint8Array,
  w: number,
  h: number,
  sprite: Sprite,
  x: number,
  y: number,
  alpha: number,
): void {
  const x0 = Math.round(x);
  const y0 = Math.round(y);
  for (let sy = 0; sy < sprite.h; sy++) {
    const ty = y0 + sy;
    if (ty < 0 || ty >= h) continue;
    for (let sx = 0; sx < sprite.w; sx++) {
      const tx = x0 + sx;
      if (tx < 0 || tx >= w) continue;
      const s = (sy * sprite.w + sx) * 4;
      const a = ((sprite.rgba[s + 3] as number) / 255) * alpha;
      if (a <= 0) continue;
      const o = (ty * w + tx) * 3;
      buf[o] =
        (buf[o] as number) +
        ((sprite.rgba[s] as number) - (buf[o] as number)) * a;
      buf[o + 1] =
        (buf[o + 1] as number) +
        ((sprite.rgba[s + 1] as number) - (buf[o + 1] as number)) * a;
      buf[o + 2] =
        (buf[o + 2] as number) +
        ((sprite.rgba[s + 2] as number) - (buf[o + 2] as number)) * a;
    }
  }
}

function shade(color: RGB, factor: number, haze: number): RGB {
  return [0, 1, 2].map((i) => {
    const c = Math.min(255, (color[i] as number) * factor);
    return Math.round(c + ((COLORS.sky[i] as number) - c) * haze);
  }) as RGB;
}

/** How visible a label of this kind is at this depth and camera height: 0 to 1. */
function labelAlpha(kind: Label["kind"], depth: number, cam: Camera): number {
  const ramp = (v: number, a: number, b: number) =>
    Math.max(0, Math.min(1, (v - a) / (b - a)));
  if (kind === "area") return ramp(cam.distance, 500, 900);
  if (kind === "street")
    return Math.min(
      ramp(1700 - cam.distance, 0, 500),
      1 - ramp(depth, 380, 520),
    );
  return 1 - ramp(depth, 900, 1200);
}

/** Draws one frame of the scene from the camera into a `w`×`h` RGB buffer. */
export function renderFrame(
  scene: Scene,
  cam: Camera,
  w: number,
  h: number,
  out?: Uint8Array,
): Uint8Array {
  const buf = out ?? new Uint8Array(w * h * 3);
  const view = viewOf(cam);
  const focal = h / 2 / Math.tan(((cam.fov / 2) * Math.PI) / 180);
  const project = (p: V3): [number, number] => [
    w / 2 + (p[0] / p[2]) * focal,
    h / 2 - (p[1] / p[2]) * focal,
  ];
  const reach = Math.max(cam.distance, 700);
  const hazeAt = (z: number) =>
    Math.min(0.75, Math.max(0, (z - reach * 1.2) / (reach * 3)));
  // Sky: a little deeper blue at the top.
  for (let y = 0; y < h; y++) {
    const k = Math.min(1, y / (h * 0.6));
    const r = Math.round(lerp(COLORS.skyTop[0], COLORS.sky[0], k));
    const g = Math.round(lerp(COLORS.skyTop[1], COLORS.sky[1], k));
    const b = Math.round(lerp(COLORS.skyTop[2], COLORS.sky[2], k));
    for (let o = y * w * 3, end = o + w * 3; o < end; o += 3) {
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
    }
  }
  const R = scene.radius * 1.6;
  const drawPoly = (world: V3[], color: RGB, factor: number) => {
    const cam3 = clipNear(world.map(view));
    if (cam3.length < 3) return;
    const z = cam3.reduce((sum, p) => sum + p[2], 0) / cam3.length;
    fill(buf, w, h, cam3.map(project), shade(color, factor, hazeAt(z)));
  };
  drawPoly(
    [
      [-R, -R, 0],
      [R, -R, 0],
      [R, R, 0],
      [-R, R, 0],
    ],
    COLORS.ground,
    1,
  );
  const flats = scene.shapes.filter(
    (s): s is Extract<Shape, { kind: "flat" }> => s.kind === "flat",
  );
  flats.sort((a, b) => a.order - b.order);
  for (const s of flats)
    drawPoly(
      s.ring.map(([x, y]) => [x, y, 0] as V3),
      s.color,
      1,
    );
  const depthOf = (x: number, y: number, z = 0) => view([x, y, z])[2];
  const buildings = scene.shapes
    .filter(
      (s): s is Extract<Shape, { kind: "building" }> => s.kind === "building",
    )
    .map((s) => {
      // The nearest corner orders neighbours better than the middle when the camera is close.
      let near = Number.POSITIVE_INFINITY;
      for (const [x, y] of s.ring) near = Math.min(near, depthOf(x, y));
      const [cx, cy] = centroid(s.ring);
      return {
        s,
        depth: (near + depthOf(cx, cy)) / 2,
        far: s.ring.reduce(
          (m, [x, y]) => Math.max(m, depthOf(x, y)),
          Number.NEGATIVE_INFINITY,
        ),
      };
    })
    .filter((b) => b.far > NEAR)
    .sort((a, b) => b.depth - a.depth);
  const light: [number, number] = [Math.SQRT1_2, -Math.SQRT1_2];
  for (const { s } of buildings) {
    const ring = s.ring;
    const walls: { quad: V3[]; depth: number; factor: number }[] = [];
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i] as [number, number];
      const [x2, y2] = ring[(i + 1) % ring.length] as [number, number];
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 0.01) continue;
      const nx = (y2 - y1) / len;
      const ny = -(x2 - x1) / len;
      walls.push({
        quad: [
          [x1, y1, s.base],
          [x2, y2, s.base],
          [x2, y2, s.height],
          [x1, y1, s.height],
        ],
        depth: depthOf((x1 + x2) / 2, (y1 + y2) / 2, s.height / 2),
        factor: 0.72 + 0.2 * Math.abs(nx * light[0] + ny * light[1]),
      });
    }
    walls.sort((a, b) => b.depth - a.depth);
    const floors = s.height - s.base >= 5 && cam.distance < 450;
    for (const wall of walls) {
      drawPoly(wall.quad, s.color, wall.factor);
      if (!floors || wall.depth > 320) continue;
      // A thin darker band at each floor, so a building reads as one from the street.
      const [[x1, y1], [x2, y2]] = [wall.quad[0] as V3, wall.quad[1] as V3];
      for (
        let z = s.base + 3, floor = 0;
        z < s.height - 0.5 && floor < 100;
        z += 3, floor++
      ) {
        drawPoly(
          [
            [x1, y1, z],
            [x2, y2, z],
            [x2, y2, z + 0.35],
            [x1, y1, z + 0.35],
          ],
          s.color,
          wall.factor * 0.82,
        );
      }
    }
    drawPoly(
      ring.map(([x, y]) => [x, y, s.height] as V3),
      s.color,
      1.04,
    );
  }

  // Names: drawn over the map, best first, never covering one another.
  const taken: [number, number, number, number][] = [];
  const labels = [...scene.labels].sort((a, b) => a.priority - b.priority);
  for (const label of labels) {
    if (!label.sprite) continue;
    const c = view(label.at);
    if (c[2] < NEAR * 4) continue;
    const alpha = labelAlpha(label.kind, c[2], cam);
    if (alpha <= 0.02) continue;
    const [sx, sy] = project(c);
    const x = sx - label.sprite.w / 2;
    const y = sy - label.sprite.h / 2;
    if (x + label.sprite.w < 0 || x > w || y + label.sprite.h < 0 || y > h)
      continue;
    const box: [number, number, number, number] = [
      x - 6,
      y - 4,
      x + label.sprite.w + 6,
      y + label.sprite.h + 4,
    ];
    if (
      taken.some(
        (t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1],
      )
    )
      continue;
    taken.push(box);
    blit(buf, w, h, label.sprite, x, y, alpha);
  }

  // The pin, standing on the property and shrinking as the camera comes down to the street.
  const base = scene.property.height;
  const stem = Math.max(3, Math.min(70, cam.distance * 0.05));
  const foot = view([scene.property.x, scene.property.y, base]);
  const top = view([scene.property.x, scene.property.y, base + stem]);
  if (foot[2] > NEAR && top[2] > NEAR) {
    const [fx, fy] = project(foot);
    const [tx, ty] = project(top);
    const r = Math.max(10, Math.round(h / 60));
    fill(
      buf,
      w,
      h,
      [
        [fx - 2, fy],
        [fx + 2, fy],
        [tx + 2, ty],
        [tx - 2, ty],
      ],
      [120, 30, 26],
    );
    const head: [number, number][] = [];
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      head.push([tx + Math.cos(a) * r, ty - r + Math.sin(a) * r]);
    }
    fill(buf, w, h, head, COLORS.pin);
    const dot: [number, number][] = head.map(([x, y]) => [
      tx + (x - tx) * 0.38,
      ty - r + (y - (ty - r)) * 0.38,
    ]);
    fill(buf, w, h, dot, [255, 255, 255]);
  }
  return buf;
}

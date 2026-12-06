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
 * (a default where the data has none), sorted back to front, under a slowly circling camera, with a
 * pin on the place. Frames are raw RGB for FFmpeg to encode.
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
      out = new DataView(
        bytes.buffer,
        bytes.byteOffset + reader.pos,
        4,
      ).getFloat32(0, true);
      reader.pos += 4;
    } else if (field === 3 && wire === 1) {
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
]);

/** The features of the layers a flyover draws, from one tile's bytes. */
export function decodeTile(
  bytes: Uint8Array,
  wanted: Set<string> = WANTED,
): TileFeature[] {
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

export type Shape =
  | { kind: "flat"; ring: [number, number][]; color: RGB; order: number }
  | {
      kind: "building";
      ring: [number, number][];
      height: number;
      base: number;
      color: RGB;
    };

export type Scene = { shapes: Shape[]; radius: number };

const COLORS = {
  ground: [236, 232, 223] as RGB,
  water: [158, 199, 230] as RGB,
  green: [196, 222, 176] as RGB,
  sand: [240, 228, 196] as RGB,
  road: [255, 255, 255] as RGB,
  major: [252, 222, 160] as RGB,
  building: [214, 206, 196] as RGB,
  sky: [205, 225, 242] as RGB,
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
    )
      return COLORS.green;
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

/** The features of the fetched tiles, in metres east and north of the place, within `radius`. */
export function sceneFrom(
  tiles: { x: number; y: number; features: TileFeature[] }[],
  place: Place,
  radius: number,
  zoom = TILE_ZOOM,
): Scene {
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
  for (const tile of tiles) {
    for (const f of tile.features) {
      const parts = f.geometry.map((part) =>
        part.map(([px, py]) => toMetres(tile.x, tile.y, px, py, f.extent)),
      );
      if (f.layer === "building" && f.type === 3) {
        if (f.props.hide_3d === true) continue;
        const height = Number(f.props.render_height ?? 0) || 6;
        const base = Number(f.props.render_min_height ?? 0) || 0;
        for (const ring of parts) {
          if (ring.length >= 3 && near(ring)) {
            shapes.push({
              kind: "building",
              ring,
              height: Math.min(height, 300),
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
          for (const band of bands(line, width))
            shapes.push({ kind: "flat", ring: band, color, order: 6 });
        }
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
  return { shapes, radius };
}

// ---- drawing ---------------------------------------------------------------------------------------

export type Camera = {
  /** Degrees clockwise from north that the camera looks towards. */
  bearing: number;
  /** Degrees down from the horizon. */
  pitch: number;
  /** Metres from the place to the camera. */
  distance: number;
  /** Vertical field of view in degrees. */
  fov: number;
};

/** The camera at `t` (0..1) of the flyover: a slow quarter turn while coming closer. */
export function cameraAt(t: number): Camera {
  const ease = t * t * (3 - 2 * t);
  return {
    bearing: -25 + 75 * ease,
    pitch: 38 - 6 * ease,
    distance: 1050 - 500 * ease,
    fov: 42,
  };
}

type V3 = [number, number, number];

/** World (east, north, up) to camera space (right, up, forward), the camera aimed at the place. */
function viewOf(cam: Camera): (p: V3) => V3 {
  const b = (cam.bearing * Math.PI) / 180;
  const pitch = (cam.pitch * Math.PI) / 180;
  // Forward on the ground towards the bearing; the camera stands behind the place.
  const fx = Math.sin(b);
  const fy = Math.cos(b);
  const eye: V3 = [
    -fx * cam.distance * Math.cos(pitch),
    -fy * cam.distance * Math.cos(pitch),
    cam.distance * Math.sin(pitch),
  ];
  const forward: V3 = [
    fx * Math.cos(pitch),
    fy * Math.cos(pitch),
    -Math.sin(pitch),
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

const NEAR = 5;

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

/** Fills a screen polygon (even-odd) into an RGB buffer, blending with `alpha`. */
function fill(
  buf: Uint8Array,
  w: number,
  h: number,
  pts: [number, number][],
  color: RGB,
  alpha = 1,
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
      if ((ay <= sy && by > sy) || (by <= sy && ay > sy)) {
        xs.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil((xs[k] as number) - 0.5));
      const xb = Math.min(w - 1, Math.floor((xs[k + 1] as number) - 0.5));
      let o = (y * w + xa) * 3;
      if (alpha >= 1) {
        for (let x = xa; x <= xb; x++, o += 3) {
          buf[o] = color[0];
          buf[o + 1] = color[1];
          buf[o + 2] = color[2];
        }
      } else {
        for (let x = xa; x <= xb; x++, o += 3) {
          buf[o] = (buf[o] as number) + (color[0] - (buf[o] as number)) * alpha;
          buf[o + 1] =
            (buf[o + 1] as number) +
            (color[1] - (buf[o + 1] as number)) * alpha;
          buf[o + 2] =
            (buf[o + 2] as number) +
            (color[2] - (buf[o + 2] as number)) * alpha;
        }
      }
    }
  }
}

function shade(color: RGB, factor: number, haze: number): RGB {
  return [0, 1, 2].map((i) => {
    const c = (color[i] as number) * factor;
    return Math.round(c + ((COLORS.sky[i] as number) - c) * haze);
  }) as RGB;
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
  const hazeAt = (z: number) =>
    Math.min(
      0.85,
      Math.max(0, (z - cam.distance * 0.9) / (cam.distance * 2.2)),
    );
  // Sky, then the ground plane as far as it reaches.
  for (let o = 0; o < buf.length; o += 3) {
    buf[o] = COLORS.sky[0];
    buf[o + 1] = COLORS.sky[1];
    buf[o + 2] = COLORS.sky[2];
  }
  const R = scene.radius * 1.5;
  const drawPoly = (world: V3[], color: RGB, factor: number) => {
    const cam3 = clipNear(world.map(view));
    if (cam3.length < 3) return;
    const z = cam3.reduce((s, p) => s + p[2], 0) / cam3.length;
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
  // Flat layers in their order, then the buildings far to near.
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
  const eyeDepth = (x: number, y: number) => view([x, y, 0])[2];
  const buildings = scene.shapes
    .filter(
      (s): s is Extract<Shape, { kind: "building" }> => s.kind === "building",
    )
    .map((s) => {
      let cx = 0;
      let cy = 0;
      for (const [x, y] of s.ring) {
        cx += x;
        cy += y;
      }
      return { s, depth: eyeDepth(cx / s.ring.length, cy / s.ring.length) };
    })
    .filter((b) => b.depth > NEAR)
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
        depth: eyeDepth((x1 + x2) / 2, (y1 + y2) / 2),
        factor: 0.72 + 0.2 * Math.abs(nx * light[0] + ny * light[1]),
      });
    }
    walls.sort((a, b) => b.depth - a.depth);
    for (const wall of walls) drawPoly(wall.quad, s.color, wall.factor);
    drawPoly(
      ring.map(([x, y]) => [x, y, s.height] as V3),
      s.color,
      1.04,
    );
  }
  // The pin: a stem and a head, standing on the place.
  const foot = view([0, 0, 0]);
  const top = view([0, 0, 70]);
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

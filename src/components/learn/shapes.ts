import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Bangun ruang: data, geometry, and formulas
// ---------------------------------------------------------------------------

export type V3 = [number, number, number];
export type Params = Record<string, number>;

export interface ParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  def: number;
}

export interface FormulaResult {
  rumus: string;
  substitusi: string;
  hasil: string;
}

export interface ShapeDef {
  id: string;
  name: string;
  color: string;
  flat: boolean;
  params: ParamDef[];
  unsur: { sisi: number; rusuk: number; titik: number };
  geometry: (p: Params) => THREE.BufferGeometry;
  vertices: (p: Params) => V3[];
  /** Helper segments (height, radius, slant…), drawn dashed. */
  helpers: (p: Params) => [V3, V3][];
  labels: (p: Params) => { text: string; pos: V3 }[];
  volume: (p: Params) => FormulaResult;
  luas: (p: Params) => FormulaResult;
}

export const fmt = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
export const piResult = (k: number, unit: string) => `${fmt(k)}π ≈ ${fmt(k * Math.PI)} ${unit}`;

export function boxCorners(w: number, h: number, d: number): V3[] {
  const out: V3[] = [];
  for (const x of [-w / 2, w / 2]) for (const y of [-h / 2, h / 2]) for (const z of [-d / 2, d / 2]) out.push([x, y, z]);
  return out;
}

export const SHAPES: ShapeDef[] = [
  {
    id: 'kubus',
    name: 'Kubus',
    color: '#60a5fa',
    flat: true,
    params: [{ key: 's', label: 'Panjang rusuk (s)', min: 1, max: 10, def: 4 }],
    unsur: { sisi: 6, rusuk: 12, titik: 8 },
    geometry: ({ s }) => new THREE.BoxGeometry(s, s, s),
    vertices: ({ s }) => boxCorners(s, s, s),
    helpers: () => [],
    labels: ({ s }) => [
      { text: `s = ${fmt(s)}`, pos: [0, -s / 2, s / 2] },
      { text: `s = ${fmt(s)}`, pos: [s / 2, 0, s / 2] },
    ],
    volume: ({ s }) => ({ rumus: 'V = s × s × s', substitusi: `${fmt(s)} × ${fmt(s)} × ${fmt(s)}`, hasil: `${fmt(s ** 3)} cm³` }),
    luas: ({ s }) => ({ rumus: 'L = 6 × s × s', substitusi: `6 × ${fmt(s)} × ${fmt(s)}`, hasil: `${fmt(6 * s * s)} cm²` }),
  },
  {
    id: 'balok',
    name: 'Balok',
    color: '#34d399',
    flat: true,
    params: [
      { key: 'p', label: 'Panjang (p)', min: 1, max: 10, def: 6 },
      { key: 'l', label: 'Lebar (l)', min: 1, max: 10, def: 4 },
      { key: 't', label: 'Tinggi (t)', min: 1, max: 10, def: 3 },
    ],
    unsur: { sisi: 6, rusuk: 12, titik: 8 },
    geometry: ({ p, l, t }) => new THREE.BoxGeometry(p, t, l),
    vertices: ({ p, l, t }) => boxCorners(p, t, l),
    helpers: () => [],
    labels: ({ p, l, t }) => [
      { text: `p = ${fmt(p)}`, pos: [0, -t / 2, l / 2] },
      { text: `l = ${fmt(l)}`, pos: [p / 2, -t / 2, 0] },
      { text: `t = ${fmt(t)}`, pos: [p / 2, 0, l / 2] },
    ],
    volume: ({ p, l, t }) => ({ rumus: 'V = p × l × t', substitusi: `${fmt(p)} × ${fmt(l)} × ${fmt(t)}`, hasil: `${fmt(p * l * t)} cm³` }),
    luas: ({ p, l, t }) => ({
      rumus: 'L = 2 × (pl + pt + lt)',
      substitusi: `2 × (${fmt(p * l)} + ${fmt(p * t)} + ${fmt(l * t)})`,
      hasil: `${fmt(2 * (p * l + p * t + l * t))} cm²`,
    }),
  },
  {
    id: 'prisma',
    name: 'Prisma Segitiga',
    color: '#fbbf24',
    flat: true,
    params: [
      { key: 'a', label: 'Alas segitiga (a)', min: 1, max: 10, def: 4 },
      { key: 'b', label: 'Tinggi segitiga (b)', min: 1, max: 10, def: 3 },
      { key: 't', label: 'Tinggi prisma (t)', min: 1, max: 10, def: 6 },
    ],
    unsur: { sisi: 5, rusuk: 9, titik: 6 },
    // Right triangle (right angle at the back-left corner) standing upright.
    geometry: ({ a, b, t }) => {
      const shape = new THREE.Shape([
        new THREE.Vector2(-a / 2, -b / 2),
        new THREE.Vector2(a / 2, -b / 2),
        new THREE.Vector2(-a / 2, b / 2),
      ]);
      const g = new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false });
      g.rotateX(-Math.PI / 2); // shape (x, y) -> (x, ·, -y), extrusion -> +y
      g.translate(0, -t / 2, 0);
      return g;
    },
    vertices: ({ a, b, t }) => {
      const tri: [number, number][] = [[-a / 2, -b / 2], [a / 2, -b / 2], [-a / 2, b / 2]];
      return [-t / 2, t / 2].flatMap((y) => tri.map(([x, sy]) => [x, y, -sy] as V3));
    },
    helpers: () => [],
    labels: ({ a, b, t }) => [
      { text: `a = ${fmt(a)}`, pos: [0, -t / 2, b / 2] },
      { text: `b = ${fmt(b)}`, pos: [-a / 2, -t / 2, 0] },
      { text: `t = ${fmt(t)}`, pos: [a / 2, 0, b / 2] },
    ],
    volume: ({ a, b, t }) => ({
      rumus: 'V = (½ × a × b) × t',
      substitusi: `(½ × ${fmt(a)} × ${fmt(b)}) × ${fmt(t)}`,
      hasil: `${fmt(0.5 * a * b * t)} cm³`,
    }),
    luas: ({ a, b, t }) => {
      const c = Math.hypot(a, b);
      return {
        rumus: 'L = 2 × (½ab) + (a + b + c) × t',
        substitusi: `${fmt(a * b)} + (${fmt(a)} + ${fmt(b)} + ${fmt(c)}) × ${fmt(t)}`,
        hasil: `${fmt(a * b + (a + b + c) * t)} cm²`,
      };
    },
  },
  {
    id: 'limas',
    name: 'Limas Segi Empat',
    color: '#f87171',
    flat: true,
    params: [
      { key: 's', label: 'Sisi alas (s)', min: 1, max: 10, def: 6 },
      { key: 't', label: 'Tinggi limas (t)', min: 1, max: 10, def: 4 },
    ],
    unsur: { sisi: 5, rusuk: 8, titik: 5 },
    geometry: ({ s, t }) => {
      const g = new THREE.ConeGeometry(s / Math.SQRT2, t, 4, 1);
      g.rotateY(Math.PI / 4);
      return g;
    },
    vertices: ({ s, t }) => [
      [-s / 2, -t / 2, -s / 2], [s / 2, -t / 2, -s / 2], [s / 2, -t / 2, s / 2], [-s / 2, -t / 2, s / 2], [0, t / 2, 0],
    ],
    helpers: ({ s, t }) => [
      [[0, t / 2, 0], [0, -t / 2, 0]],
      [[0, t / 2, 0], [0, -t / 2, s / 2]],
    ],
    labels: ({ s, t }) => [
      { text: `s = ${fmt(s)}`, pos: [0, -t / 2, s / 2 + 0.01] },
      { text: `t = ${fmt(t)}`, pos: [0, 0, 0] },
    ],
    volume: ({ s, t }) => ({
      rumus: 'V = ⅓ × s × s × t',
      substitusi: `⅓ × ${fmt(s)} × ${fmt(s)} × ${fmt(t)}`,
      hasil: `${fmt((s * s * t) / 3)} cm³`,
    }),
    luas: ({ s, t }) => {
      const ts = Math.hypot(t, s / 2);
      return {
        rumus: 'L = s² + 4 × (½ × s × tₛ)',
        substitusi: `${fmt(s * s)} + 4 × (½ × ${fmt(s)} × ${fmt(ts)})`,
        hasil: `${fmt(s * s + 2 * s * ts)} cm²`,
      };
    },
  },
  {
    id: 'tabung',
    name: 'Tabung',
    color: '#a78bfa',
    flat: false,
    params: [
      { key: 'r', label: 'Jari-jari (r)', min: 1, max: 6, def: 3 },
      { key: 't', label: 'Tinggi (t)', min: 1, max: 10, def: 5 },
    ],
    unsur: { sisi: 3, rusuk: 2, titik: 0 },
    geometry: ({ r, t }) => new THREE.CylinderGeometry(r, r, t, 64),
    vertices: () => [],
    helpers: ({ r, t }) => [
      [[0, t / 2, 0], [r, t / 2, 0]],
      [[0, t / 2, 0], [0, -t / 2, 0]],
    ],
    labels: ({ r, t }) => [
      { text: `r = ${fmt(r)}`, pos: [r / 2, t / 2, 0] },
      { text: `t = ${fmt(t)}`, pos: [0, 0, 0] },
    ],
    volume: ({ r, t }) => ({ rumus: 'V = π × r² × t', substitusi: `π × ${fmt(r)}² × ${fmt(t)}`, hasil: piResult(r * r * t, 'cm³') }),
    luas: ({ r, t }) => ({ rumus: 'L = 2πr × (r + t)', substitusi: `2π × ${fmt(r)} × (${fmt(r)} + ${fmt(t)})`, hasil: piResult(2 * r * (r + t), 'cm²') }),
  },
  {
    id: 'kerucut',
    name: 'Kerucut',
    color: '#f472b6',
    flat: false,
    params: [
      { key: 'r', label: 'Jari-jari (r)', min: 1, max: 6, def: 3 },
      { key: 't', label: 'Tinggi (t)', min: 1, max: 10, def: 4 },
    ],
    unsur: { sisi: 2, rusuk: 1, titik: 1 },
    geometry: ({ r, t }) => new THREE.ConeGeometry(r, t, 64),
    vertices: ({ t }) => [[0, t / 2, 0]],
    helpers: ({ r, t }) => [
      [[0, -t / 2, 0], [r, -t / 2, 0]],
      [[0, t / 2, 0], [0, -t / 2, 0]],
      [[0, t / 2, 0], [-r, -t / 2, 0]],
    ],
    labels: ({ r, t }) => [
      { text: `r = ${fmt(r)}`, pos: [r / 2, -t / 2, 0] },
      { text: `t = ${fmt(t)}`, pos: [0, 0, 0] },
      { text: `s = ${fmt(Math.hypot(r, t))}`, pos: [-r / 2, 0, 0] },
    ],
    volume: ({ r, t }) => ({ rumus: 'V = ⅓ × π × r² × t', substitusi: `⅓ × π × ${fmt(r)}² × ${fmt(t)}`, hasil: piResult((r * r * t) / 3, 'cm³') }),
    luas: ({ r, t }) => {
      const s = Math.hypot(r, t);
      return { rumus: 'L = πr × (r + s)', substitusi: `π × ${fmt(r)} × (${fmt(r)} + ${fmt(s)})`, hasil: piResult(r * (r + s), 'cm²') };
    },
  },
  {
    id: 'bola',
    name: 'Bola',
    color: '#22d3ee',
    flat: false,
    params: [{ key: 'r', label: 'Jari-jari (r)', min: 1, max: 6, def: 3 }],
    unsur: { sisi: 1, rusuk: 0, titik: 0 },
    geometry: ({ r }) => new THREE.SphereGeometry(r, 64, 48),
    vertices: () => [[0, 0, 0]],
    helpers: ({ r }) => [[[0, 0, 0], [r, 0, 0]]],
    labels: ({ r }) => [{ text: `r = ${fmt(r)}`, pos: [r / 2, 0.02 * r, 0] }],
    volume: ({ r }) => ({ rumus: 'V = ⁴⁄₃ × π × r³', substitusi: `⁴⁄₃ × π × ${fmt(r)}³`, hasil: piResult((4 / 3) * r ** 3, 'cm³') }),
    luas: ({ r }) => ({ rumus: 'L = 4 × π × r²', substitusi: `4 × π × ${fmt(r)}²`, hasil: piResult(4 * r * r, 'cm²') }),
  },
];

export const defaultParams = (def: ShapeDef): Params => Object.fromEntries(def.params.map((p) => [p.key, p.def]));

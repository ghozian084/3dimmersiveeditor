import * as THREE from 'three';
import { fmt, type ParamDef, type Params } from './shapes';

// ---------------------------------------------------------------------------
// Bangun ruang gabungan: parts stacked on top of each other, centred
// ---------------------------------------------------------------------------

export type Footprint = { kind: 'rect'; w: number; d: number } | { kind: 'circle'; r: number } | null;

export interface Calc {
  rumus: string;
  substitusi: string;
  value: number;
  /** True when the value involves π, so it is shown rounded. */
  approx: boolean;
}

export interface PartDef {
  id: string;
  name: string;
  color: string;
  flat: boolean;
  canFlip: boolean;
  params: ParamDef[];
  height: (p: Params) => number;
  /** Footprint at the bottom and the top of the part (x = w, z = d). */
  footprint: (p: Params) => { bottom: Footprint; top: Footprint };
  /** Geometries with the base on y = 0, upright (not flipped). */
  geometries: (p: Params) => THREE.BufferGeometry[];
  volume: (p: Params) => Calc;
  luas: (p: Params) => Calc;
}

const rect = (w: number, d: number): Footprint => ({ kind: 'rect', w, d });
const circle = (r: number): Footprint => ({ kind: 'circle', r });

export const PART_DEFS: PartDef[] = [
  {
    id: 'kubus',
    name: 'Kubus',
    color: '#60a5fa',
    flat: true,
    canFlip: false,
    params: [{ key: 's', label: 'Rusuk (s)', min: 1, max: 10, def: 4 }],
    height: ({ s }) => s,
    footprint: ({ s }) => ({ bottom: rect(s, s), top: rect(s, s) }),
    geometries: ({ s }) => [new THREE.BoxGeometry(s, s, s).translate(0, s / 2, 0)],
    volume: ({ s }) => ({ rumus: 's³', substitusi: `${fmt(s)}³`, value: s ** 3, approx: false }),
    luas: ({ s }) => ({ rumus: '6s²', substitusi: `6 × ${fmt(s)}²`, value: 6 * s * s, approx: false }),
  },
  {
    id: 'balok',
    name: 'Balok',
    color: '#34d399',
    flat: true,
    canFlip: false,
    params: [
      { key: 'p', label: 'Panjang (p)', min: 1, max: 10, def: 6 },
      { key: 'l', label: 'Lebar (l)', min: 1, max: 10, def: 4 },
      { key: 't', label: 'Tinggi (t)', min: 1, max: 10, def: 3 },
    ],
    height: ({ t }) => t,
    footprint: ({ p, l }) => ({ bottom: rect(p, l), top: rect(p, l) }),
    geometries: ({ p, l, t }) => [new THREE.BoxGeometry(p, t, l).translate(0, t / 2, 0)],
    volume: ({ p, l, t }) => ({ rumus: 'p × l × t', substitusi: `${fmt(p)} × ${fmt(l)} × ${fmt(t)}`, value: p * l * t, approx: false }),
    luas: ({ p, l, t }) => ({
      rumus: '2(pl + pt + lt)',
      substitusi: `2(${fmt(p * l)} + ${fmt(p * t)} + ${fmt(l * t)})`,
      value: 2 * (p * l + p * t + l * t),
      approx: false,
    }),
  },
  {
    id: 'tabung',
    name: 'Tabung',
    color: '#a78bfa',
    flat: false,
    canFlip: false,
    params: [
      { key: 'r', label: 'Jari-jari (r)', min: 1, max: 6, def: 3 },
      { key: 't', label: 'Tinggi (t)', min: 1, max: 10, def: 5 },
    ],
    height: ({ t }) => t,
    footprint: ({ r }) => ({ bottom: circle(r), top: circle(r) }),
    geometries: ({ r, t }) => [new THREE.CylinderGeometry(r, r, t, 64).translate(0, t / 2, 0)],
    volume: ({ r, t }) => ({ rumus: 'πr²t', substitusi: `π × ${fmt(r)}² × ${fmt(t)}`, value: Math.PI * r * r * t, approx: true }),
    luas: ({ r, t }) => ({ rumus: '2πr(r + t)', substitusi: `2π × ${fmt(r)} × (${fmt(r)} + ${fmt(t)})`, value: 2 * Math.PI * r * (r + t), approx: true }),
  },
  {
    id: 'kerucut',
    name: 'Kerucut',
    color: '#f472b6',
    flat: false,
    canFlip: true,
    params: [
      { key: 'r', label: 'Jari-jari (r)', min: 1, max: 6, def: 3 },
      { key: 't', label: 'Tinggi (t)', min: 1, max: 10, def: 4 },
    ],
    height: ({ t }) => t,
    footprint: ({ r }) => ({ bottom: circle(r), top: null }),
    geometries: ({ r, t }) => [new THREE.ConeGeometry(r, t, 64).translate(0, t / 2, 0)],
    volume: ({ r, t }) => ({ rumus: '⅓πr²t', substitusi: `⅓ × π × ${fmt(r)}² × ${fmt(t)}`, value: (Math.PI * r * r * t) / 3, approx: true }),
    luas: ({ r, t }) => {
      const s = Math.hypot(r, t);
      return { rumus: 'πr(r + s)', substitusi: `π × ${fmt(r)} × (${fmt(r)} + ${fmt(s)})`, value: Math.PI * r * (r + s), approx: true };
    },
  },
  {
    id: 'limas',
    name: 'Limas Segi Empat',
    color: '#f87171',
    flat: true,
    canFlip: true,
    params: [
      { key: 's', label: 'Sisi alas (s)', min: 1, max: 10, def: 4 },
      { key: 't', label: 'Tinggi (t)', min: 1, max: 10, def: 3 },
    ],
    height: ({ t }) => t,
    footprint: ({ s }) => ({ bottom: rect(s, s), top: null }),
    geometries: ({ s, t }) => [new THREE.ConeGeometry(s / Math.SQRT2, t, 4, 1).rotateY(Math.PI / 4).translate(0, t / 2, 0)],
    volume: ({ s, t }) => ({ rumus: '⅓s²t', substitusi: `⅓ × ${fmt(s)}² × ${fmt(t)}`, value: (s * s * t) / 3, approx: false }),
    luas: ({ s, t }) => {
      const ts = Math.hypot(t, s / 2);
      return { rumus: 's² + 2 × s × tₛ', substitusi: `${fmt(s)}² + 2 × ${fmt(s)} × ${fmt(ts)}`, value: s * s + 2 * s * ts, approx: false };
    },
  },
  {
    id: 'setengahBola',
    name: 'Setengah Bola',
    color: '#22d3ee',
    flat: false,
    canFlip: true,
    params: [{ key: 'r', label: 'Jari-jari (r)', min: 1, max: 6, def: 3 }],
    height: ({ r }) => r,
    footprint: ({ r }) => ({ bottom: circle(r), top: null }),
    geometries: ({ r }) => [
      new THREE.SphereGeometry(r, 64, 32, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.CircleGeometry(r, 64).rotateX(Math.PI / 2),
    ],
    volume: ({ r }) => ({ rumus: '⅔πr³', substitusi: `⅔ × π × ${fmt(r)}³`, value: (2 / 3) * Math.PI * r ** 3, approx: true }),
    luas: ({ r }) => ({ rumus: '2πr² + πr² = 3πr²', substitusi: `3 × π × ${fmt(r)}²`, value: 3 * Math.PI * r * r, approx: true }),
  },
  {
    id: 'prismaAtap',
    name: 'Prisma Atap',
    color: '#fbbf24',
    flat: true,
    canFlip: false,
    params: [
      { key: 'a', label: 'Alas segitiga (a)', min: 1, max: 10, def: 4 },
      { key: 'b', label: 'Tinggi segitiga (b)', min: 1, max: 10, def: 2 },
      { key: 'p', label: 'Panjang prisma (p)', min: 1, max: 10, def: 6 },
    ],
    height: ({ b }) => b,
    footprint: ({ a, p }) => ({ bottom: rect(p, a), top: null }),
    geometries: ({ a, b, p }) => {
      const shape = new THREE.Shape([new THREE.Vector2(-a / 2, 0), new THREE.Vector2(a / 2, 0), new THREE.Vector2(0, b)]);
      return [new THREE.ExtrudeGeometry(shape, { depth: p, bevelEnabled: false }).translate(0, 0, -p / 2).rotateY(Math.PI / 2)];
    },
    volume: ({ a, b, p }) => ({ rumus: '½ × a × b × p', substitusi: `½ × ${fmt(a)} × ${fmt(b)} × ${fmt(p)}`, value: 0.5 * a * b * p, approx: false }),
    luas: ({ a, b, p }) => {
      const m = Math.hypot(a / 2, b);
      return {
        rumus: '2(½ab) + (a + 2m) × p',
        substitusi: `${fmt(a * b)} + (${fmt(a)} + 2 × ${fmt(m)}) × ${fmt(p)}`,
        value: a * b + (a + 2 * m) * p,
        approx: false,
      };
    },
  },
];

export const partDef = (id: string) => PART_DEFS.find((d) => d.id === id)!;

export interface Part {
  uid: number;
  type: string;
  params: Params;
  flipped: boolean;
}

export function partFootprint(part: Part) {
  const fp = partDef(part.type).footprint(part.params);
  return part.flipped ? { bottom: fp.top, top: fp.bottom } : fp;
}

export function footprintArea(f: Footprint) {
  if (!f) return 0;
  return f.kind === 'rect' ? f.w * f.d : Math.PI * f.r * f.r;
}

/** Area shared by two centred footprints touching each other. */
export function overlapArea(a: Footprint, b: Footprint): number {
  if (!a || !b) return 0;
  if (a.kind === 'rect' && b.kind === 'rect') return Math.min(a.w, b.w) * Math.min(a.d, b.d);
  if (a.kind === 'circle' && b.kind === 'circle') return Math.PI * Math.min(a.r, b.r) ** 2;
  const c = (a.kind === 'circle' ? a : b) as { r: number };
  const rc = (a.kind === 'rect' ? a : b) as { w: number; d: number };
  if (c.r <= rc.w / 2 && c.r <= rc.d / 2) return Math.PI * c.r * c.r;
  if (Math.hypot(rc.w / 2, rc.d / 2) <= c.r) return rc.w * rc.d;
  // Partial overlap: integrate the overlap height across x (Simpson's rule).
  const half = Math.min(c.r, rc.w / 2);
  const n = 2000;
  const h = (2 * half) / n;
  const f = (x: number) => 2 * Math.min(rc.d / 2, Math.sqrt(Math.max(0, c.r * c.r - x * x)));
  let sum = f(-half) + f(half);
  for (let i = 1; i < n; i++) sum += f(-half + i * h) * (i % 2 ? 4 : 2);
  return (sum * h) / 3;
}

function describeOverlap(a: Footprint, b: Footprint, area: number) {
  if (!a || !b) return '';
  if (a.kind === 'rect' && b.kind === 'rect') return `persegi panjang ${fmt(Math.min(a.w, b.w))} × ${fmt(Math.min(a.d, b.d))}`;
  if (a.kind === 'circle' && b.kind === 'circle') return `lingkaran r = ${fmt(Math.min(a.r, b.r))}`;
  const c = (a.kind === 'circle' ? a : b) as { r: number };
  if (Math.abs(area - Math.PI * c.r * c.r) < 1e-6) return `lingkaran r = ${fmt(c.r)}`;
  const rc = (a.kind === 'rect' ? a : b) as { w: number; d: number };
  if (Math.abs(area - rc.w * rc.d) < 1e-6) return `persegi panjang ${fmt(rc.w)} × ${fmt(rc.d)}`;
  return 'irisan lingkaran dan persegi panjang';
}

export interface CompoundResult {
  items: { part: Part; def: PartDef; V: Calc; L: Calc }[];
  joins: { lower: number; upper: number; area: number; desc: string }[];
  volume: number;
  sumLuas: number;
  luas: number;
}

export function computeCompound(parts: Part[]): CompoundResult {
  const items = parts.map((part) => {
    const def = partDef(part.type);
    return { part, def, V: def.volume(part.params), L: def.luas(part.params) };
  });
  const joins: CompoundResult['joins'] = [];
  for (let i = 0; i < parts.length - 1; i++) {
    const top = partFootprint(parts[i]).top;
    const bottom = partFootprint(parts[i + 1]).bottom;
    const area = overlapArea(top, bottom);
    if (area > 0) joins.push({ lower: i, upper: i + 1, area, desc: describeOverlap(top, bottom, area) });
  }
  const volume = items.reduce((s, it) => s + it.V.value, 0);
  const sumLuas = items.reduce((s, it) => s + it.L.value, 0);
  const luas = sumLuas - 2 * joins.reduce((s, j) => s + j.area, 0);
  return { items, joins, volume, sumLuas, luas };
}

let uidCounter = 1;
export const newPart = (type: string, params?: Params, flipped = false): Part => {
  const def = partDef(type);
  return {
    uid: uidCounter++,
    type,
    params: params ?? Object.fromEntries(def.params.map((p) => [p.key, p.def])),
    flipped,
  };
};

export const PRESETS: { name: string; parts: () => Part[] }[] = [
  { name: 'Rumah', parts: () => [newPart('balok', { p: 6, l: 4, t: 3 }), newPart('prismaAtap', { a: 4, b: 2, p: 6 })] },
  { name: 'Roket', parts: () => [newPart('tabung', { r: 2, t: 6 }), newPart('kerucut', { r: 2, t: 3 })] },
  { name: 'Es krim', parts: () => [newPart('kerucut', { r: 3, t: 7 }, true), newPart('setengahBola', { r: 3 })] },
  { name: 'Silo', parts: () => [newPart('tabung', { r: 3, t: 6 }), newPart('setengahBola', { r: 3 })] },
  { name: 'Tugu', parts: () => [newPart('kubus', { s: 4 }), newPart('limas', { s: 4, t: 3 })] },
  {
    name: 'Kue tingkat',
    parts: () => [newPart('tabung', { r: 4, t: 2 }), newPart('tabung', { r: 3, t: 2 }), newPart('tabung', { r: 2, t: 2 })],
  },
];

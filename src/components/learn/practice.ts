import { SHAPES, fmt, type FormulaResult, type Params } from './shapes';
import { computeCompound, newPart, partDef, type Part } from './compound';

// ---------------------------------------------------------------------------
// Latihan soal: randomly generated questions with answer key and working
// ---------------------------------------------------------------------------

export type Category = 'volume' | 'luas' | 'unsur' | 'gabungan';

export const CATEGORIES: { id: Category | 'semua'; label: string }[] = [
  { id: 'semua', label: 'Semua' },
  { id: 'volume', label: 'Volume' },
  { id: 'luas', label: 'Luas Permukaan' },
  { id: 'unsur', label: 'Unsur' },
  { id: 'gabungan', label: 'Gabungan' },
];

export type Explanation =
  | { kind: 'formula'; title: string; f: FormulaResult }
  | { kind: 'compound'; parts: Part[]; show: 'volume' | 'luas' }
  | { kind: 'text'; text: string };

export interface Question {
  id: number;
  category: Category;
  text: string;
  unit: string;
  answer: number;
  usesPi: boolean;
  display: { kind: 'single'; shapeId: string; params: Params } | { kind: 'compound'; parts: Part[] };
  explanation: Explanation;
}

const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];
const int = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));

/** Sizes chosen so slant heights and hypotenuses come out as whole numbers. */
const RIGHT_TRIANGLES: [number, number][] = [[3, 4], [4, 3], [6, 8], [8, 6]];
const CONES: [number, number][] = [[3, 4], [6, 8], [5, 12], [9, 12], [8, 6], [7, 24]];
const PYRAMIDS: [number, number][] = [[6, 4], [8, 3], [10, 12], [16, 6]];
const PI_RADII = [7, 14, 3, 5, 10, 21];

function randomParams(shapeId: string, category: Category): Params {
  switch (shapeId) {
    case 'kubus':
      return { s: int(2, 12) };
    case 'balok':
      return { p: int(4, 12), l: int(2, 8), t: int(2, 9) };
    case 'prisma': {
      const [a, b] = pick(RIGHT_TRIANGLES);
      return { a, b, t: int(4, 12) };
    }
    case 'limas': {
      if (category === 'volume') return { s: int(2, 6) * 2, t: int(3, 12) };
      const [s, t] = pick(PYRAMIDS);
      return { s, t };
    }
    case 'tabung':
      return { r: pick(PI_RADII), t: int(3, 15) };
    case 'kerucut': {
      if (category === 'volume') return { r: pick(PI_RADII), t: int(3, 15) };
      const [r, t] = pick(CONES);
      return { r, t };
    }
    case 'bola':
    default:
      return { r: pick(PI_RADII) };
  }
}

function describe(shapeId: string, p: Params): string {
  switch (shapeId) {
    case 'kubus':
      return `panjang rusuk ${fmt(p.s)} cm`;
    case 'balok':
      return `panjang ${fmt(p.p)} cm, lebar ${fmt(p.l)} cm, dan tinggi ${fmt(p.t)} cm`;
    case 'prisma':
      return `alas berbentuk segitiga siku-siku dengan sisi siku-siku ${fmt(p.a)} cm dan ${fmt(p.b)} cm, serta tinggi prisma ${fmt(p.t)} cm`;
    case 'limas':
      return `alas persegi dengan sisi ${fmt(p.s)} cm dan tinggi limas ${fmt(p.t)} cm`;
    case 'tabung':
      return `jari-jari alas ${fmt(p.r)} cm dan tinggi ${fmt(p.t)} cm`;
    case 'kerucut':
      return `jari-jari alas ${fmt(p.r)} cm dan tinggi ${fmt(p.t)} cm`;
    case 'bola':
      return `jari-jari ${fmt(p.r)} cm`;
    case 'setengahBola':
      return `jari-jari ${fmt(p.r)} cm`;
    case 'prismaAtap':
      return `alas segitiga ${fmt(p.a)} cm, tinggi segitiga ${fmt(p.b)} cm, dan panjang ${fmt(p.p)} cm`;
    default:
      return '';
  }
}

function singleValue(shapeId: string, kind: 'volume' | 'luas', p: Params): number {
  if (shapeId === 'prisma') {
    const c = Math.hypot(p.a, p.b);
    return kind === 'volume' ? 0.5 * p.a * p.b * p.t : p.a * p.b + (p.a + p.b + c) * p.t;
  }
  if (shapeId === 'bola') return kind === 'volume' ? (4 / 3) * Math.PI * p.r ** 3 : 4 * Math.PI * p.r * p.r;
  const def = partDef(shapeId);
  return kind === 'volume' ? def.volume(p).value : def.luas(p).value;
}

const PI_NOTE = ' Gunakan π = 22/7 atau 3,14.';

let qid = 1;

function singleQuestion(category: 'volume' | 'luas'): Question {
  const shape = pick(SHAPES);
  const params = randomParams(shape.id, category);
  const usesPi = ['tabung', 'kerucut', 'bola'].includes(shape.id);
  const what = category === 'volume' ? 'volumenya' : 'luas permukaannya';
  return {
    id: qid++,
    category,
    text: `Sebuah ${shape.name.toLowerCase()} memiliki ${describe(shape.id, params)}. Hitunglah ${what}!${usesPi ? PI_NOTE : ''}`,
    unit: category === 'volume' ? 'cm³' : 'cm²',
    answer: singleValue(shape.id, category, params),
    usesPi,
    display: { kind: 'single', shapeId: shape.id, params },
    explanation: {
      kind: 'formula',
      title: category === 'volume' ? 'Volume' : 'Luas Permukaan',
      f: category === 'volume' ? shape.volume(params) : shape.luas(params),
    },
  };
}

function unsurQuestion(): Question {
  const shape = pick(SHAPES);
  const which = pick(['sisi', 'rusuk', 'titik'] as const);
  const label = { sisi: 'sisi', rusuk: 'rusuk', titik: 'titik sudut' }[which];
  const { sisi, rusuk, titik } = shape.unsur;
  return {
    id: qid++,
    category: 'unsur',
    text: `Berapa banyak ${label} yang dimiliki ${shape.name.toLowerCase()}?`,
    unit: '',
    answer: shape.unsur[which],
    usesPi: false,
    display: { kind: 'single', shapeId: shape.id, params: Object.fromEntries(shape.params.map((p) => [p.key, p.def])) },
    explanation: {
      kind: 'text',
      text: `${shape.name} memiliki ${sisi} sisi, ${rusuk} rusuk, dan ${titik} titik sudut. Hitung pada gambar: putar bangunnya dengan gestur jepit, atau nyalakan "Titik sudut".`,
    },
  };
}

const COMPOUND_TEMPLATES: { name: string; build: () => Part[] }[] = [
  {
    name: 'rumah',
    build: () => {
      const [l, b] = pick([[6, 4], [8, 3], [6, 2]] as const);
      const p = int(5, 10);
      return [newPart('balok', { p, l, t: int(2, 5) }), newPart('prismaAtap', { a: l, b, p })];
    },
  },
  {
    name: 'roket',
    build: () => {
      const [r, t] = pick([[3, 4], [6, 8], [5, 12]] as const);
      return [newPart('tabung', { r, t: int(6, 14) }), newPart('kerucut', { r, t })];
    },
  },
  {
    name: 'es krim',
    build: () => {
      const [r, t] = pick([[3, 4], [6, 8], [5, 12], [7, 24]] as const);
      return [newPart('kerucut', { r, t }, true), newPart('setengahBola', { r })];
    },
  },
  {
    name: 'silo',
    build: () => {
      const r = pick([7, 3, 5, 14]);
      return [newPart('tabung', { r, t: int(5, 15) }), newPart('setengahBola', { r })];
    },
  },
  {
    name: 'tugu',
    build: () => {
      const [s, t] = pick([[6, 4], [8, 3]] as const);
      return [newPart('kubus', { s }), newPart('limas', { s, t })];
    },
  },
];

function compoundQuestion(): Question {
  const tpl = pick(COMPOUND_TEMPLATES);
  const parts = tpl.build();
  const kind = pick(['volume', 'luas'] as const);
  const result = computeCompound(parts);
  const usesPi = parts.some((p) => ['tabung', 'kerucut', 'setengahBola'].includes(p.type));
  const pieces = parts.map((p, i) => {
    const name = partDef(p.type).name.toLowerCase() + (p.flipped ? ' terbalik' : '');
    return `${i === 0 ? '' : 'di atasnya '}${name} dengan ${describe(p.type, p.params)}`;
  });
  const what = kind === 'volume' ? 'volume' : 'luas permukaan';
  return {
    id: qid++,
    category: 'gabungan',
    text: `Sebuah bangun berbentuk ${tpl.name} tersusun dari ${pieces.join('; ')}. Hitunglah ${what} bangun gabungan tersebut!${usesPi ? PI_NOTE : ''}`,
    unit: kind === 'volume' ? 'cm³' : 'cm²',
    answer: kind === 'volume' ? result.volume : result.luas,
    usesPi,
    display: { kind: 'compound', parts },
    explanation: { kind: 'compound', parts, show: kind },
  };
}

export function generateQuestion(category: Category | 'semua'): Question {
  const cat: Category = category === 'semua' ? pick(['volume', 'luas', 'unsur', 'gabungan', 'volume', 'luas'] as const) : category;
  if (cat === 'unsur') return unsurQuestion();
  if (cat === 'gabungan') return compoundQuestion();
  return singleQuestion(cat);
}

/** Parses "141,3", "141.3", "1.234,5" or "141 cm³"; returns null if it isn't a number. */
export function parseAnswer(input: string): number | null {
  let s = input.replace(/cm[²³23]?/gi, '').replace(/\s/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return parseFloat(s);
}

/** Answers within 1% count when π or roots are involved (π = 22/7 and 3,14 both pass); otherwise within rounding. */
export function isCorrect(q: Question, value: number): boolean {
  const tolerance = q.usesPi || !Number.isInteger(Math.round(q.answer * 100) / 100) ? 0.01 : 0.001;
  return Math.abs(value - q.answer) <= Math.max(tolerance * Math.abs(q.answer), 0.01);
}

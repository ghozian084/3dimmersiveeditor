import * as THREE from 'three';
import { fmt, type Params, type V3 } from './shapes';

/**
 * A net (jaring-jaring) is a set of pieces whose shape depends on the unfold
 * progress p: 0 = folded solid, 1 = flat net.
 */
export interface NetPiece {
  /** Non-indexed triangle positions at progress p. */
  positions: (p: number) => Float32Array;
  /** Outline as pairs of points (line segments) at progress p. */
  outline: (p: number) => V3[];
  label: string;
  /** Where the label sits when the net is fully flat. */
  labelPos: V3;
  /** Lightness offset so neighbouring faces are distinguishable. */
  shade: number;
}

export interface NetDef {
  pieces: NetPiece[];
  /** Outward normal of the flat net (p = 1); the view turns it towards the camera. */
  normal: THREE.Vector3;
}

const SHADES = [0, 0.07, -0.06, 0.12, -0.1, 0.04];

// ---------------------------------------------------------------------------
// Polyhedra: unfold each face about the edge it shares with its parent face
// ---------------------------------------------------------------------------

function polyhedronNet(verts: V3[], faces: number[][], parents: number[], names: string[]): NetDef {
  const vs = verts.map((v) => new THREE.Vector3(...v));
  const solidCenter = vs.reduce((acc, v) => acc.add(v), new THREE.Vector3()).multiplyScalar(1 / vs.length);

  const normals = faces.map((f) => {
    // Newell's method, then flip so it points away from the solid's centre.
    const n = new THREE.Vector3();
    for (let i = 0; i < f.length; i++) {
      const a = vs[f[i]];
      const b = vs[f[(i + 1) % f.length]];
      n.x += (a.y - b.y) * (a.z + b.z);
      n.y += (a.z - b.z) * (a.x + b.x);
      n.z += (a.x - b.x) * (a.y + b.y);
    }
    const centroid = f.reduce((acc, i) => acc.add(vs[i]), new THREE.Vector3()).multiplyScalar(1 / f.length);
    if (n.dot(centroid.sub(solidCenter)) < 0) n.negate();
    return n.normalize();
  });

  const areas = faces.map((f) => {
    let cross = new THREE.Vector3();
    for (let i = 1; i < f.length - 1; i++) {
      const e1 = vs[f[i]].clone().sub(vs[f[0]]);
      const e2 = vs[f[i + 1]].clone().sub(vs[f[0]]);
      cross = cross.add(e1.cross(e2));
    }
    return cross.length() / 2;
  });

  // Hinge for every non-root face: axis through the shared edge, and the angle that lays it flat.
  const hinges = faces.map((f, i) => {
    const parent = parents[i];
    if (parent < 0) return null;
    const shared = f.filter((idx) => faces[parent].includes(idx));
    const a = vs[shared[0]];
    const axis = vs[shared[1]].clone().sub(a).normalize();
    const nc = normals[i];
    const np = normals[parent];
    const angle = Math.atan2(nc.clone().cross(np).dot(axis), nc.dot(np));
    return { a, axis, angle };
  });

  let cachedP = NaN;
  let cached: THREE.Matrix4[] = [];
  const matrices = (p: number) => {
    if (p === cachedP) return cached;
    const out: THREE.Matrix4[] = [];
    // Parents always come before their children in the face list.
    faces.forEach((_, i) => {
      const h = hinges[i];
      if (!h) {
        out[i] = new THREE.Matrix4();
        return;
      }
      const local = new THREE.Matrix4()
        .makeTranslation(h.a.x, h.a.y, h.a.z)
        .multiply(new THREE.Matrix4().makeRotationAxis(h.axis, h.angle * p))
        .multiply(new THREE.Matrix4().makeTranslation(-h.a.x, -h.a.y, -h.a.z));
      out[i] = out[parents[i]].clone().multiply(local);
    });
    cachedP = p;
    cached = out;
    return out;
  };

  const transformed = (i: number, p: number) => {
    const m = matrices(p)[i];
    return faces[i].map((idx) => vs[idx].clone().applyMatrix4(m));
  };

  const pieces: NetPiece[] = faces.map((f, i) => {
    const centroid = transformed(i, 1).reduce((acc, v) => acc.add(v), new THREE.Vector3()).multiplyScalar(1 / f.length);
    return {
      positions: (p) => {
        const pts = transformed(i, p);
        const arr: number[] = [];
        for (let k = 1; k < pts.length - 1; k++) {
          for (const v of [pts[0], pts[k], pts[k + 1]]) arr.push(v.x, v.y, v.z);
        }
        return new Float32Array(arr);
      },
      outline: (p) => {
        const pts = transformed(i, p);
        return pts.flatMap((v, k) => {
          const w = pts[(k + 1) % pts.length];
          return [v.toArray() as V3, w.toArray() as V3];
        });
      },
      label: `${names[i]} · ${fmt(areas[i])} cm²`,
      labelPos: centroid.toArray() as V3,
      shade: SHADES[i % SHADES.length],
    };
  });

  return { pieces, normal: normals[0].clone() };
}

function boxNet(w: number, h: number, d: number): NetDef {
  const verts: V3[] = [];
  for (const x of [-w / 2, w / 2]) for (const y of [-h / 2, h / 2]) for (const z of [-d / 2, d / 2]) verts.push([x, y, z]);
  const idx = (x: number, y: number, z: number) => x * 4 + y * 2 + z;
  const faces = [
    [idx(0, 0, 0), idx(1, 0, 0), idx(1, 0, 1), idx(0, 0, 1)], // alas
    [idx(0, 0, 1), idx(1, 0, 1), idx(1, 1, 1), idx(0, 1, 1)], // depan
    [idx(0, 0, 0), idx(1, 0, 0), idx(1, 1, 0), idx(0, 1, 0)], // belakang
    [idx(0, 0, 0), idx(0, 0, 1), idx(0, 1, 1), idx(0, 1, 0)], // kiri
    [idx(1, 0, 0), idx(1, 0, 1), idx(1, 1, 1), idx(1, 1, 0)], // kanan
    [idx(0, 1, 0), idx(1, 1, 0), idx(1, 1, 1), idx(0, 1, 1)], // tutup
  ];
  return polyhedronNet(verts, faces, [-1, 0, 0, 0, 0, 1], ['Alas', 'Depan', 'Belakang', 'Kiri', 'Kanan', 'Tutup']);
}

function prismNet({ a, b, t }: Params): NetDef {
  const tri: [number, number][] = [[-a / 2, b / 2], [a / 2, b / 2], [-a / 2, -b / 2]];
  const verts: V3[] = [-t / 2, t / 2].flatMap((y) => tri.map(([x, z]) => [x, y, z] as V3));
  const faces = [
    [0, 1, 4, 3],
    [1, 2, 5, 4],
    [2, 0, 3, 5],
    [0, 1, 2],
    [3, 4, 5],
  ];
  return polyhedronNet(verts, faces, [-1, 0, 0, 0, 0], ['Sisi tegak', 'Sisi tegak', 'Sisi tegak', 'Alas', 'Tutup']);
}

function pyramidNet({ s, t }: Params): NetDef {
  const verts: V3[] = [
    [-s / 2, -t / 2, -s / 2], [s / 2, -t / 2, -s / 2], [s / 2, -t / 2, s / 2], [-s / 2, -t / 2, s / 2], [0, t / 2, 0],
  ];
  const faces = [[0, 1, 2, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]];
  return polyhedronNet(verts, faces, [-1, 0, 0, 0, 0], ['Alas', 'Sisi tegak', 'Sisi tegak', 'Sisi tegak', 'Sisi tegak']);
}

// ---------------------------------------------------------------------------
// Curved solids: the lateral surface unrolls, the circles swing out on a hinge
// ---------------------------------------------------------------------------

const SEG = 64;

/** Rotate (y, z) about the x axis by `angle`. */
function rotX(y: number, z: number, angle: number): [number, number] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [y * c - z * s, y * s + z * c];
}

/** A disk of radius r hinged at pivot(p); its centre is pivot + (0, 0, -r) rotated about x by angle(p). */
function hingedDisk(
  r: number,
  pivot: (p: number) => V3,
  angle: (p: number) => number,
  label: string,
  labelPos: V3,
  shade: number
): NetPiece {
  const point = (phi: number, p: number): V3 => {
    const [, py, pz] = pivot(p);
    const [dy, dz] = rotX(0, Math.sin(phi) * r - r, angle(p));
    return [Math.cos(phi) * r, py + dy, pz + dz];
  };
  const center = (p: number): V3 => {
    const [, py, pz] = pivot(p);
    const [dy, dz] = rotX(0, -r, angle(p));
    return [0, py + dy, pz + dz];
  };
  const ring = (p: number) => Array.from({ length: SEG + 1 }, (_, j) => point((j / SEG) * Math.PI * 2, p));
  return {
    positions: (p) => {
      const c = center(p);
      const pts = ring(p);
      const arr: number[] = [];
      for (let j = 0; j < SEG; j++) arr.push(...c, ...pts[j], ...pts[j + 1]);
      return new Float32Array(arr);
    },
    outline: (p) => {
      const pts = ring(p);
      const out: V3[] = [];
      for (let j = 0; j < SEG; j++) out.push(pts[j], pts[j + 1]);
      return out;
    },
    label,
    labelPos,
    shade,
  };
}

function cylinderNet({ r, t }: Params): NetDef {
  // Arc length s along the circumference; the line s = 0 stays fixed at z = r.
  const bend = (s: number, p: number): [number, number] => {
    const R = r / Math.max(1 - p, 1e-4);
    return [R * Math.sin(s / R), r - R + R * Math.cos(s / R)];
  };
  const C = Math.PI * r;
  const lateral: NetPiece = {
    positions: (p) => {
      const arr: number[] = [];
      for (let j = 0; j < SEG; j++) {
        const [x0, z0] = bend(-C + (2 * C * j) / SEG, p);
        const [x1, z1] = bend(-C + (2 * C * (j + 1)) / SEG, p);
        arr.push(x0, -t / 2, z0, x1, -t / 2, z1, x1, t / 2, z1);
        arr.push(x0, -t / 2, z0, x1, t / 2, z1, x0, t / 2, z0);
      }
      return new Float32Array(arr);
    },
    outline: (p) => {
      const out: V3[] = [];
      for (let j = 0; j < SEG; j++) {
        const [x0, z0] = bend(-C + (2 * C * j) / SEG, p);
        const [x1, z1] = bend(-C + (2 * C * (j + 1)) / SEG, p);
        out.push([x0, -t / 2, z0], [x1, -t / 2, z1], [x0, t / 2, z0], [x1, t / 2, z1]);
      }
      for (const s of [-C, C]) {
        const [x, z] = bend(s, p);
        out.push([x, -t / 2, z], [x, t / 2, z]);
      }
      return out;
    },
    label: `Selimut · 2πr × t = ${fmt(2 * r * t)}π ≈ ${fmt(2 * Math.PI * r * t)} cm²`,
    labelPos: [0, 0, r],
    shade: 0,
  };
  const disk = `πr² = ${fmt(r * r)}π ≈ ${fmt(Math.PI * r * r)} cm²`;
  return {
    pieces: [
      lateral,
      hingedDisk(r, () => [0, t / 2, r], (p) => (Math.PI / 2) * p, `Tutup · ${disk}`, [0, t / 2 + r, r], 0.08),
      hingedDisk(r, () => [0, -t / 2, r], (p) => (-Math.PI / 2) * p, `Alas · ${disk}`, [0, -t / 2 - r, r], -0.07),
    ],
    normal: new THREE.Vector3(0, 0, 1),
  };
}

function coneNet({ r, t }: Params): NetDef {
  const s = Math.hypot(r, t);
  const C = Math.PI * r;
  // Intermediate cone: same slant s, base radius growing from r to s (a flat disk).
  const radius = (p: number) => r + (s - r) * p;
  const base = (a: number, p: number): V3 => {
    const R = radius(p);
    return [R * Math.sin(a / R), -t / 2, R * Math.cos(a / R)];
  };
  const apex = (p: number): V3 => {
    const R = radius(p);
    return [0, -t / 2 + Math.sqrt(Math.max(0, s * s - R * R)), 0];
  };
  const lateral: NetPiece = {
    positions: (p) => {
      const top = apex(p);
      const arr: number[] = [];
      for (let j = 0; j < SEG; j++) {
        arr.push(...top, ...base(-C + (2 * C * j) / SEG, p), ...base(-C + (2 * C * (j + 1)) / SEG, p));
      }
      return new Float32Array(arr);
    },
    outline: (p) => {
      const out: V3[] = [];
      for (let j = 0; j < SEG; j++) out.push(base(-C + (2 * C * j) / SEG, p), base(-C + (2 * C * (j + 1)) / SEG, p));
      out.push(apex(p), base(-C, p), apex(p), base(C, p));
      return out;
    },
    label: `Selimut · πrs = ${fmt(r * s)}π ≈ ${fmt(Math.PI * r * s)} cm²`,
    labelPos: [0, -t / 2, s * 0.55],
    shade: 0,
  };
  // The base swings out and down, away from the cone, around the rim point touching the lateral edge.
  const disk = hingedDisk(
    r,
    (p) => [0, -t / 2, radius(p)],
    (p) => -Math.PI * p,
    `Alas · πr² = ${fmt(r * r)}π ≈ ${fmt(Math.PI * r * r)} cm²`,
    [0, -t / 2, s + r],
    0.1
  );
  return { pieces: [lateral, disk], normal: new THREE.Vector3(0, 1, 0) };
}

/** The net of a shape, or null when it has none (a sphere cannot be laid flat). */
export function netFor(shapeId: string, p: Params): NetDef | null {
  switch (shapeId) {
    case 'kubus':
      return boxNet(p.s, p.s, p.s);
    case 'balok':
      return boxNet(p.p, p.t, p.l);
    case 'prisma':
      return prismNet(p);
    case 'limas':
      return pyramidNet(p);
    case 'tabung':
      return cylinderNet(p);
    case 'kerucut':
      return coneNet(p);
    default:
      return null;
  }
}

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import { HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import { SHAPES, defaultParams, fmt, type ShapeDef, type Params, type V3, type FormulaResult } from './learn/shapes';
import { netFor } from './learn/nets';
import NetView from './learn/NetView';
import CompoundView from './learn/CompoundView';
import CompoundPanel from './learn/CompoundPanel';
import { PRESETS, type Part } from './learn/compound';
import PracticePanel from './learn/PracticePanel';
import { generateQuestion, type Category } from './learn/practice';
import { X, Hand, Loader2, Lock, Unlock, RotateCcw, ChevronDown, ChevronUp } from 'lucide-react';

const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const CAM_Z = 5;
const CAM_FOV = 50;
/** Largest side of a shape is drawn this many world units long. */
const FIT_SIZE = 1.7;

const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];


// ---------------------------------------------------------------------------
// 3D view
// ---------------------------------------------------------------------------

interface ViewOptions {
  labels: boolean;
  vertices: boolean;
  seeThrough: boolean;
}

function SolidShape({ def, params, options }: { def: ShapeDef; params: Params; options: ViewOptions }) {
  const geometry = useMemo(() => def.geometry(params), [def, params]);
  const edges = useMemo(() => new THREE.EdgesGeometry(geometry, def.flat ? 1 : 40), [geometry, def.flat]);
  useEffect(() => () => { geometry.dispose(); edges.dispose(); }, [geometry, edges]);

  const fit = useMemo(() => {
    geometry.computeBoundingBox();
    const size = geometry.boundingBox!.getSize(new THREE.Vector3());
    return FIT_SIZE / Math.max(size.x, size.y, size.z);
  }, [geometry]);

  const edgeColor = useMemo(() => '#' + new THREE.Color(def.color).multiplyScalar(0.35).getHexString(), [def.color]);
  const edgePoints = useMemo(() => {
    const arr = edges.attributes.position.array as ArrayLike<number>;
    const pts: V3[] = [];
    for (let i = 0; i < arr.length; i += 3) pts.push([arr[i], arr[i + 1], arr[i + 2]]);
    return pts;
  }, [edges]);
  const vertices = def.vertices(params);
  const helpers = def.helpers(params);
  const labels = def.labels(params);

  // Equator ring makes a sphere readable.
  const equator = useMemo(() => {
    if (def.id !== 'bola') return null;
    const r = params.r;
    return Array.from({ length: 65 }, (_, i) => {
      const a = (i / 64) * Math.PI * 2;
      return [Math.cos(a) * r, 0, Math.sin(a) * r] as V3;
    });
  }, [def.id, params]);

  return (
    <group scale={fit}>
      <mesh geometry={geometry} renderOrder={1}>
        <meshStandardMaterial
          color={def.color}
          roughness={0.55}
          metalness={0.05}
          flatShading={def.flat}
          transparent
          opacity={options.seeThrough ? 0.35 : 0.92}
          depthWrite={!options.seeThrough}
          side={THREE.DoubleSide}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
      </mesh>
      {edgePoints.length > 0 && <Line points={edgePoints} segments color={edgeColor} lineWidth={2.5} transparent renderOrder={2} />}

      {equator && <Line points={equator} color="#0f172a" lineWidth={1.5} dashed dashSize={0.25} gapSize={0.15} transparent renderOrder={2} />}

      {helpers.map(([a, b], i) => (
        <Line key={i} points={[a, b]} color="#0f172a" lineWidth={2} dashed dashSize={0.2} gapSize={0.12} transparent depthTest={false} renderOrder={3} />
      ))}

      {options.vertices &&
        vertices.map((v, i) => (
          <mesh key={i} position={v} renderOrder={3}>
            <sphereGeometry args={[0.07 / fit, 16, 12]} />
            <meshBasicMaterial color="#f97316" transparent depthTest={false} />
          </mesh>
        ))}

      {options.labels &&
        labels.map((l, i) => (
          <Html key={i} position={l.pos} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
            <div className="px-2 py-0.5 rounded-md bg-white/90 text-slate-900 text-xs font-semibold whitespace-nowrap shadow">
              {l.text}
            </div>
          </Html>
        ))}
    </group>
  );
}

interface EditorSceneObject {
  id: string;
  type: 'cuboid' | 'sphere' | 'prism' | 'pyramid';
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: string;
  opacity?: number;
}

interface EditorImportedModel {
  id: string;
  scene: THREE.Group;
}

/** The editor's own scene, scaled to fit the view. */
function EditorScene({ objects, importedModels }: { objects: EditorSceneObject[]; importedModels: EditorImportedModel[] }) {
  const innerRef = useRef<THREE.Group>(null);
  const fitRef = useRef<THREE.Group>(null);
  const clones = useMemo(() => importedModels.map((m) => ({ id: m.id, scene: m.scene.clone(true) })), [importedModels]);

  useLayoutEffect(() => {
    const inner = innerRef.current;
    const fit = fitRef.current;
    if (!inner || !fit) return;
    inner.position.set(0, 0, 0);
    fit.scale.setScalar(1);
    fit.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(inner);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    inner.position.copy(sphere.center).multiplyScalar(-1);
    fit.scale.setScalar(sphere.radius > 0 ? 1.3 / sphere.radius : 1);
  }, [objects, clones]);

  return (
    <group ref={fitRef}>
      <group ref={innerRef}>
        {objects.map((obj) => (
          <mesh key={obj.id} position={obj.position} rotation={obj.rotation} scale={obj.scale}>
            {obj.type === 'cuboid' && <boxGeometry args={[1, 1, 1]} />}
            {obj.type === 'sphere' && <sphereGeometry args={[0.6, 32, 32]} />}
            {obj.type === 'prism' && <cylinderGeometry args={[0.6, 0.6, 1, 3]} />}
            {obj.type === 'pyramid' && <cylinderGeometry args={[0, 0.7, 1, 4]} />}
            <meshStandardMaterial color={obj.color} roughness={0.4} transparent opacity={obj.opacity ?? 1} />
          </mesh>
        ))}
        {clones.map((m) => (
          <primitive key={m.id} object={m.scene} />
        ))}
      </group>
    </group>
  );
}

/** Where the shape should be; written by the hand-tracking loop, eased toward every frame. */
interface Target {
  position: THREE.Vector3;
  scale: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  grabbing: boolean;
  /** Accumulated auto-rotation, kept here so a reset can clear it. */
  autoSpin: number;
}

function ControlledGroup({
  targetRef,
  autoRotate,
  children,
}: {
  targetRef: React.MutableRefObject<Target>;
  autoRotate: boolean;
  children: React.ReactNode;
}) {
  const rootRef = useRef<THREE.Group>(null);
  const spinRef = useRef<THREE.Group>(null);

  useFrame((_, delta) => {
    const root = rootRef.current;
    const spin = spinRef.current;
    if (!root || !spin) return;
    const t = targetRef.current;
    const k = 1 - Math.pow(0.002, delta); // calm, frame-rate independent easing

    root.position.lerp(t.position, k);
    root.scale.setScalar(THREE.MathUtils.lerp(root.scale.x, t.scale, k));
    root.rotation.z = THREE.MathUtils.lerp(root.rotation.z, t.rotZ, k);

    if (autoRotate && !t.grabbing) t.autoSpin += delta * 0.25;
    spin.rotation.x = THREE.MathUtils.lerp(spin.rotation.x, t.rotX, k);
    spin.rotation.y = THREE.MathUtils.lerp(spin.rotation.y, t.rotY + t.autoSpin, k);
  });

  return (
    <group ref={rootRef}>
      <group ref={spinRef}>{children}</group>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Hand helpers
// ---------------------------------------------------------------------------

function dist(a: NormalizedLandmark, b: NormalizedLandmark) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}

function analyseHand(lm: NormalizedLandmark[]) {
  const handSize = dist(lm[0], lm[9]) || 1e-3;
  const pinch = dist(lm[4], lm[8]) / handSize < 0.35;
  const tips = [8, 12, 16, 20];
  const avgTip = tips.reduce((sum, i) => sum + dist(lm[i], lm[0]), 0) / tips.length;
  const fist = !pinch && avgTip / handSize < 1.15;
  const palmIdx = [0, 5, 9, 13, 17];
  const palm = {
    x: palmIdx.reduce((s, i) => s + lm[i].x, 0) / palmIdx.length,
    y: palmIdx.reduce((s, i) => s + lm[i].y, 0) / palmIdx.length,
  };
  const pinchPoint = { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
  return { pinch, fist, palm, pinchPoint };
}

type GestureMode = 'none' | 'follow' | 'pinch' | 'two' | 'pull' | 'fist';

const GESTURE_GUIDE: { mode: GestureMode; title: string; desc: string }[] = [
  { mode: 'follow', title: 'Telapak terbuka', desc: 'geser bangun ruang' },
  { mode: 'pinch', title: 'Jepit + geser', desc: 'putar untuk melihat sisi lain' },
  { mode: 'two', title: 'Dua tangan', desc: 'renggangkan untuk memperbesar' },
  { mode: 'pull', title: 'Jepit dua tangan + tarik', desc: 'pisahkan bangun / buka jaring-jaring' },
  { mode: 'fist', title: 'Kepal sebentar', desc: 'kembalikan ke tengah' },
];

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

interface LearnModeProps {
  objects: EditorSceneObject[];
  importedModels: EditorImportedModel[];
  onClose: () => void;
}

export default function LearnMode({ objects, importedModels, onClose }: LearnModeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);

  const hasScene = objects.length > 0 || importedModels.length > 0;
  const [shapeId, setShapeId] = useState<string>('kubus');
  const [paramsById, setParamsById] = useState<Record<string, Params>>(() =>
    Object.fromEntries(SHAPES.map((s) => [s.id, defaultParams(s)]))
  );
  const [options, setOptions] = useState<ViewOptions>({ labels: true, vertices: true, seeThrough: false });
  const [autoRotate, setAutoRotate] = useState(false);
  const [locked, setLocked] = useState(false);
  const [showHands, setShowHands] = useState(true);
  const [panelOpen, setPanelOpen] = useState(true);
  const [view, setView] = useState<'single' | 'compound' | 'practice'>('single');
  const [practiceCategory, setPracticeCategory] = useState<Category | 'semua'>('semua');
  const [question, setQuestion] = useState(() => generateQuestion('semua'));
  // How far the compound parts are pulled apart: 0 = stacked, 1 = separated.
  const [explode, setExplodeState] = useState(0);
  const explodeRef = useRef(0);
  explodeRef.current = explode;
  const explodeAnim = useRef(0);
  const [compoundParts, setCompoundParts] = useState<Part[]>(() => PRESETS[0].parts());
  // Net (jaring-jaring) unfold progress: 0 = solid, 1 = flat.
  const [netP, setNetP] = useState(0);
  const netPRef = useRef(0);
  netPRef.current = netP;
  const netAnim = useRef(0);

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [handCount, setHandCount] = useState(0);
  const [gesture, setGesture] = useState<GestureMode>('none');

  const practiceShape = view === 'practice' && question.display.kind === 'single' ? question.display : null;
  const def =
    view === 'single'
      ? SHAPES.find((s) => s.id === shapeId)
      : practiceShape
        ? SHAPES.find((s) => s.id === practiceShape.shapeId)
        : undefined;
  const params = practiceShape ? practiceShape.params : def ? paramsById[def.id] : null;
  const shownParts: Part[] | null =
    view === 'compound' ? compoundParts : view === 'practice' && question.display.kind === 'compound' ? question.display.parts : null;
  const net = useMemo(() => (def && params ? netFor(def.id, params) : null), [def, params]);

  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const showHandsRef = useRef(showHands);
  showHandsRef.current = showHands;

  const targetRef = useRef<Target>({
    position: new THREE.Vector3(-0.9, 0.15, 0),
    scale: 1,
    rotX: 0.45,
    rotY: -0.6,
    rotZ: 0,
    grabbing: false,
    autoSpin: 0,
  });

  const resetView = useCallback(() => {
    const t = targetRef.current;
    t.position.set(-0.9, 0.15, 0);
    t.scale = 1;
    t.rotX = 0.45;
    t.rotY = -0.6;
    t.rotZ = 0;
    t.autoSpin = 0;
  }, []);

  /** Face the camera straight on, so the net is easy to read. */
  const faceCamera = useCallback(() => {
    const t = targetRef.current;
    t.rotX = 0;
    t.rotY = 0;
    t.rotZ = 0;
    t.autoSpin = 0;
    setAutoRotate(false);
  }, []);

  const setNetDirect = useCallback(
    (value: number) => {
      cancelAnimationFrame(netAnim.current);
      if (netPRef.current === 0 && value > 0) faceCamera();
      setNetP(value);
    },
    [faceCamera]
  );

  const animateNet = useCallback(
    (to: number) => {
      cancelAnimationFrame(netAnim.current);
      const from = netPRef.current;
      if (from === 0 && to > 0) faceCamera();
      const duration = 1600 * Math.abs(to - from);
      const start = performance.now();
      const step = (now: number) => {
        const k = duration ? Math.min(1, (now - start) / duration) : 1;
        const eased = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
        setNetP(from + (to - from) * eased);
        if (k < 1) netAnim.current = requestAnimationFrame(step);
      };
      netAnim.current = requestAnimationFrame(step);
    },
    [faceCamera]
  );

  // A new shape (or mode) always starts folded.
  useEffect(() => {
    cancelAnimationFrame(netAnim.current);
    if (netPRef.current > 0) {
      // Leaving a flat net: go back to the angled 3D view.
      targetRef.current.rotX = 0.45;
      targetRef.current.rotY = -0.6;
    }
    setNetP(0);
  }, [shapeId, view, question.id]);

  useEffect(() => () => cancelAnimationFrame(netAnim.current), []);

  const setExplodeDirect = useCallback((v: number) => {
    cancelAnimationFrame(explodeAnim.current);
    setExplodeState(v);
  }, []);

  const animateExplode = useCallback((to: number) => {
    cancelAnimationFrame(explodeAnim.current);
    const from = explodeRef.current;
    const duration = 900 * Math.abs(to - from);
    const start = performance.now();
    const step = (now: number) => {
      const k = duration ? Math.min(1, (now - start) / duration) : 1;
      const eased = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      setExplodeState(from + (to - from) * eased);
      if (k < 1) explodeAnim.current = requestAnimationFrame(step);
    };
    explodeAnim.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => () => cancelAnimationFrame(explodeAnim.current), []);

  const nextQuestion = useCallback((category: Category | 'semua') => {
    setExplodeDirect(0);
    setQuestion(generateQuestion(category));
  }, [setExplodeDirect]);

  /**
   * What the "pinch with both hands and pull" gesture controls right now:
   * separating a compound solid, or unfolding the current shape's net.
   */
  const pullRef = useRef<{ get: () => number; set: (v: number) => void } | null>(null);
  pullRef.current = shownParts && shownParts.length > 1
    ? { get: () => explodeRef.current, set: setExplodeDirect }
    : net
      ? { get: () => netPRef.current, set: setNetDirect }
      : null;

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let landmarker: HandLandmarker | null = null;
    let rafId = 0;

    let lastVideoTime = -1;
    let prevMode: GestureMode = 'none';
    let prevHandCount = 0;
    let grabPrev: { x: number; y: number } | null = null;
    let fistSince = 0;
    let fistFired = false;
    let pullStart: { d: number; value: number } | null = null;
    // Smoothed palm positions cut down the jitter of raw landmarks.
    const smooth = new Map<number, THREE.Vector3>();

    const visibleHeight = 2 * CAM_Z * Math.tan(THREE.MathUtils.degToRad(CAM_FOV / 2));

    const toScreen = (nx: number, ny: number, W: number, H: number, vw: number, vh: number) => {
      const scale = Math.max(W / vw, H / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      return { x: (W - dw) / 2 + (1 - nx) * dw, y: (H - dh) / 2 + ny * dh };
    };

    const toWorld = (sx: number, sy: number, W: number, H: number) => {
      const visibleWidth = visibleHeight * (W / H);
      return new THREE.Vector3((sx / W - 0.5) * visibleWidth, -(sy / H - 0.5) * visibleHeight, 0);
    };

    const smoothed = (key: number, v: THREE.Vector3) => {
      const prev = smooth.get(key);
      if (!prev) {
        smooth.set(key, v.clone());
        return v;
      }
      prev.lerp(v, 0.35);
      return prev.clone();
    };

    const loop = () => {
      rafId = requestAnimationFrame(loop);
      const video = videoRef.current;
      const canvas = overlayRef.current;
      const container = containerRef.current;
      if (!video || !canvas || !container || !landmarker || video.readyState < 2) return;
      if (video.currentTime === lastVideoTime) return;
      lastVideoTime = video.currentTime;

      const W = container.clientWidth;
      const H = container.clientHeight;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }

      const result = landmarker.detectForVideo(video, performance.now());
      const hands = result.landmarks ?? [];

      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const analysed = hands.map((lm) => {
        const info = analyseHand(lm);
        if (showHandsRef.current) {
          const pts = lm.map((p) => toScreen(p.x, p.y, W, H, vw, vh));
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.beginPath();
          for (const [a, b] of HAND_CONNECTIONS) {
            ctx.moveTo(pts[a].x, pts[a].y);
            ctx.lineTo(pts[b].x, pts[b].y);
          }
          ctx.stroke();
          ctx.fillStyle = 'rgba(255,255,255,0.8)';
          for (const p of pts) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
            ctx.fill();
          }
          if (info.pinch) {
            const pp = toScreen(info.pinchPoint.x, info.pinchPoint.y, W, H, vw, vh);
            ctx.beginPath();
            ctx.arc(pp.x, pp.y, 10, 0, Math.PI * 2);
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }
        return {
          ...info,
          palmScreen: toScreen(info.palm.x, info.palm.y, W, H, vw, vh),
          pinchScreen: toScreen(info.pinchPoint.x, info.pinchPoint.y, W, H, vw, vh),
        };
      });

      const t = targetRef.current;
      let mode: GestureMode = 'none';

      if (lockedRef.current) {
        t.grabbing = false;
        grabPrev = null;
        fistSince = 0;
      } else if (
        analysed.length >= 2 &&
        pullRef.current &&
        // Start with both hands pinching; keep going while at least one still pinches.
        (analysed[0].pinch && analysed[1].pinch || (pullStart && (analysed[0].pinch || analysed[1].pinch)))
      ) {
        mode = 'pull';
        const [a, b] = [analysed[0], analysed[1]].map((h, i) => smoothed(20 + i, toWorld(h.pinchScreen.x, h.pinchScreen.y, W, H)));
        const d = a.distanceTo(b);
        if (!pullStart) pullStart = { d, value: pullRef.current.get() };
        pullRef.current.set(THREE.MathUtils.clamp(pullStart.value + (d - pullStart.d) * 0.45, 0, 1));
        t.grabbing = true;
        grabPrev = null;
        fistSince = 0;
      } else if (analysed.length >= 2) {
        mode = 'two';
        pullStart = null;
        const [a, b] = [...analysed]
          .sort((h1, h2) => h1.palmScreen.x - h2.palmScreen.x)
          .map((h, i) => smoothed(i, toWorld(h.palmScreen.x, h.palmScreen.y, W, H)));
        t.position.copy(a).add(b).multiplyScalar(0.5);
        t.scale = THREE.MathUtils.clamp(a.distanceTo(b) * 0.4, 0.4, 2.5);
        t.rotZ = Math.atan2(b.y - a.y, b.x - a.x) * 0.6;
        t.grabbing = true;
        grabPrev = null;
        fistSince = 0;
      } else if (analysed.length === 1) {
        const h = analysed[0];
        t.rotZ = 0;
        pullStart = null;
        if (h.pinch) {
          mode = 'pinch';
          const p = smoothed(9, toWorld(h.pinchScreen.x, h.pinchScreen.y, W, H));
          if (grabPrev) {
            t.rotY += (p.x - grabPrev.x) * 1.8;
            t.rotX = THREE.MathUtils.clamp(t.rotX - (p.y - grabPrev.y) * 1.8, -Math.PI / 2, Math.PI / 2);
          }
          grabPrev = { x: p.x, y: p.y };
          t.grabbing = true;
          fistSince = 0;
        } else if (h.fist) {
          mode = 'fist';
          grabPrev = null;
          t.grabbing = false;
          const now = performance.now();
          if (!fistSince) {
            fistSince = now;
            fistFired = false;
          } else if (!fistFired && now - fistSince > 800) {
            fistFired = true;
            resetView();
          }
        } else {
          mode = 'follow';
          const p = smoothed(0, toWorld(h.palmScreen.x, h.palmScreen.y, W, H));
          t.position.set(p.x, p.y + 0.3 * t.scale, 0);
          t.grabbing = false;
          grabPrev = null;
          fistSince = 0;
        }
      } else {
        t.grabbing = false;
        t.rotZ = 0;
        grabPrev = null;
        fistSince = 0;
        pullStart = null;
        smooth.clear();
      }

      if (analysed.length !== prevHandCount) {
        prevHandCount = analysed.length;
        setHandCount(analysed.length);
      }
      if (mode !== prevMode) {
        prevMode = mode;
        setGesture(mode);
      }
    };

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) return;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();

        const fileset = { wasmLoaderPath, wasmBinaryPath };
        const opts = (delegate: 'GPU' | 'CPU') => ({
          baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
          runningMode: 'VIDEO' as const,
          numHands: 2,
          minHandDetectionConfidence: 0.6,
          minHandPresenceConfidence: 0.6,
          minTrackingConfidence: 0.5,
        });
        try {
          landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
        } catch {
          landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
        }
        if (cancelled) {
          landmarker.close();
          return;
        }
        setStatus('ready');
        loop();
      } catch (err: any) {
        if (cancelled) return;
        const msg =
          err?.name === 'NotAllowedError'
            ? 'Izin kamera ditolak. Izinkan akses kamera agar bisa memakai mode belajar ini.'
            : err?.name === 'NotFoundError'
              ? 'Kamera tidak ditemukan di perangkat ini.'
              : `Tidak bisa memulai pelacakan tangan: ${err?.message ?? err}`;
        setErrorMsg(msg);
        setStatus('error');
      }
    };

    start();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((track) => track.stop());
      landmarker?.close();
    };
  }, [resetView]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const canvas = overlayRef.current;
    if (!showHands && canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
  }, [showHands]);

  const setParam = (key: string, value: number) => {
    if (!def) return;
    setParamsById((prev) => ({ ...prev, [def.id]: { ...prev[def.id], [key]: value } }));
  };

  const volume = def && params ? def.volume(params) : null;
  const luas = def && params ? def.luas(params) : null;

  const toggles: { label: string; on: boolean; toggle: () => void }[] = [
    { label: 'Label ukuran', on: options.labels, toggle: () => setOptions((o) => ({ ...o, labels: !o.labels })) },
    { label: 'Titik sudut', on: options.vertices, toggle: () => setOptions((o) => ({ ...o, vertices: !o.vertices })) },
    { label: 'Tembus pandang', on: options.seeThrough, toggle: () => setOptions((o) => ({ ...o, seeThrough: !o.seeThrough })) },
    { label: 'Putar otomatis', on: autoRotate, toggle: () => setAutoRotate((v) => !v) },
    { label: 'Tampilkan tangan', on: showHands, toggle: () => setShowHands((v) => !v) },
  ];

  return (
    <div ref={containerRef} className="fixed inset-0 z-[60] bg-slate-900 overflow-hidden select-none text-white">
      <video
        ref={videoRef}
        playsInline
        muted
        className="absolute inset-0 w-full h-full object-cover"
        style={{ transform: 'scaleX(-1)' }}
      />
      {/* Soft gradients keep panels readable without hiding the camera */}
      <div className="absolute inset-0 pointer-events-none bg-gradient-to-b from-black/40 via-transparent to-black/50" />

      <canvas ref={overlayRef} className="absolute inset-0 w-full h-full pointer-events-none" />

      <Canvas className="!absolute inset-0 pointer-events-none" camera={{ position: [0, 0, CAM_Z], fov: CAM_FOV }} gl={{ alpha: true, antialias: true }}>
        <ambientLight intensity={0.9} />
        <directionalLight position={[3, 5, 4]} intensity={1.6} />
        <directionalLight position={[-4, -2, 2]} intensity={0.4} />
        <ControlledGroup targetRef={targetRef} autoRotate={autoRotate}>
          {shownParts ? (
            <CompoundView parts={shownParts} fitSize={FIT_SIZE} showLabels={options.labels} explode={explode} />
          ) : def && params ? (
            net && netP > 0 ? (
              <NetView net={net} color={def.color} p={netP} showLabels={options.labels} fitSize={FIT_SIZE} />
            ) : (
              <SolidShape def={def} params={params} options={options} />
            )
          ) : (
            <EditorScene objects={objects} importedModels={importedModels} />
          )}
        </ControlledGroup>
      </Canvas>

      {/* Top bar */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 px-4 py-2 rounded-xl bg-slate-900/75 backdrop-blur border border-white/10">
          <span className="font-semibold text-sm">Belajar Bangun Ruang</span>
          <span className="hidden sm:flex items-center gap-1.5 text-xs text-slate-300">
            <Hand className="w-3.5 h-3.5" />
            {status === 'ready' ? (handCount ? `${handCount} tangan terdeteksi` : 'Angkat tanganmu ke kamera') : 'Menyiapkan kamera…'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setLocked((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition-colors ${
              locked ? 'bg-amber-400 text-slate-900 border-amber-300' : 'bg-slate-900/75 backdrop-blur border-white/10 hover:bg-slate-800'
            }`}
            title="Kunci posisi agar bangun ruang tidak ikut tangan (berguna saat menjelaskan)"
          >
            {locked ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            <span className="hidden sm:inline">{locked ? 'Terkunci' : 'Kunci'}</span>
          </button>
          <button
            onClick={resetView}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-900/75 backdrop-blur border border-white/10 hover:bg-slate-800"
            title="Kembalikan posisi"
          >
            <RotateCcw className="w-4 h-4" /> <span className="hidden sm:inline">Reset</span>
          </button>
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-900/75 backdrop-blur border border-white/10 hover:bg-red-500/30"
            title="Keluar (Esc)"
          >
            <X className="w-4 h-4" /> <span className="hidden sm:inline">Keluar</span>
          </button>
        </div>
      </div>

      {/* Right: info & formulas */}
      <div className="absolute right-3 top-16 w-[min(20rem,calc(100vw-1.5rem))] max-h-[calc(100vh-10rem)] overflow-y-auto custom-scrollbar rounded-2xl bg-slate-900/85 backdrop-blur border border-white/10 shadow-xl">
        <button
          onClick={() => setPanelOpen((v) => !v)}
          className="w-full flex items-center justify-between px-4 py-3 text-left"
        >
          <span className="flex items-center gap-2 font-semibold">
            <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: view !== 'single' ? '#facc15' : (def?.color ?? '#94a3b8') }} />
            {view === 'practice' ? 'Latihan Soal' : view === 'compound' ? 'Bangun Ruang Gabungan' : (def?.name ?? 'Objek dari Editor')}
          </span>
          {panelOpen ? <ChevronUp className="w-4 h-4 opacity-60" /> : <ChevronDown className="w-4 h-4 opacity-60" />}
        </button>

        {panelOpen && (
          <div className="px-4 pb-4 space-y-4 text-sm">
            {view === 'practice' ? (
              <PracticePanel
                question={question}
                category={practiceCategory}
                onCategory={(c) => {
                  setPracticeCategory(c);
                  nextQuestion(c);
                }}
                onNext={() => nextQuestion(practiceCategory)}
              />
            ) : view === 'compound' ? (
              <CompoundPanel
                parts={compoundParts}
                setParts={setCompoundParts}
                explode={explode}
                setExplode={(v) => (v === 0 || v === 1 ? animateExplode(v) : setExplodeDirect(v))}
              />
            ) : def && params && volume && luas ? (
              <>
                <div className="grid grid-cols-3 gap-2 text-center">
                  {[
                    ['Sisi', def.unsur.sisi],
                    ['Rusuk', def.unsur.rusuk],
                    ['Titik sudut', def.unsur.titik],
                  ].map(([label, n]) => (
                    <div key={label} className="rounded-lg bg-white/5 py-2">
                      <div className="text-lg font-bold">{n}</div>
                      <div className="text-[11px] text-slate-400">{label}</div>
                    </div>
                  ))}
                </div>

                <div className="space-y-3">
                  {def.params.map((p) => (
                    <label key={p.key} className="block">
                      <div className="flex justify-between text-xs text-slate-300 mb-1">
                        <span>{p.label}</span>
                        <span className="font-semibold text-white">{fmt(params[p.key])} cm</span>
                      </div>
                      <input
                        type="range"
                        min={p.min}
                        max={p.max}
                        step={0.5}
                        value={params[p.key]}
                        onChange={(e) => setParam(p.key, parseFloat(e.target.value))}
                        className="w-full"
                        style={{ accentColor: def.color }}
                      />
                    </label>
                  ))}
                </div>

                <div className="rounded-xl bg-white/5 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] uppercase tracking-wider text-slate-400">Jaring-jaring</span>
                    {net && (
                      <button
                        onClick={() => animateNet(netP > 0.5 ? 0 : 1)}
                        className="px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-900"
                        style={{ backgroundColor: def.color }}
                      >
                        {netP > 0.5 ? 'Tegakkan' : 'Rebahkan'}
                      </button>
                    )}
                  </div>
                  {net ? (
                    <>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={netP}
                        onChange={(e) => setNetDirect(parseFloat(e.target.value))}
                        className="w-full"
                        style={{ accentColor: def.color }}
                        aria-label="Buka jaring-jaring"
                      />
                      <div className="flex justify-between text-[11px] text-slate-400">
                        <span>Bangun ruang</span>
                        <span>{Math.round(netP * 100)}%</span>
                        <span>Jaring-jaring</span>
                      </div>
                      {netP > 0.97 && (
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Luas permukaan = jumlah luas semua bidang pada jaring-jaring. Coba jumlahkan label luas di gambar!
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Bola tidak punya jaring-jaring: permukaannya melengkung ke segala arah, jadi tidak bisa dibuka menjadi
                      bidang datar tanpa sobek atau berkerut.
                    </p>
                  )}
                </div>

                {[
                  ['Volume', volume],
                  ['Luas Permukaan', luas],
                ].map(([title, f]) => {
                  const r = f as FormulaResult;
                  return (
                    <div key={title as string} className="rounded-xl bg-white/5 p-3 space-y-1">
                      <div className="text-[11px] uppercase tracking-wider text-slate-400">{title as string}</div>
                      <div className="font-mono text-[13px]">{r.rumus}</div>
                      <div className="font-mono text-[13px] text-slate-300">= {r.substitusi}</div>
                      <div className="font-mono text-[13px] font-bold" style={{ color: def.color }}>
                        = {r.hasil}
                      </div>
                    </div>
                  );
                })}

                {(def.id === 'limas' || def.id === 'kerucut' || def.id === 'prisma') && (
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {def.id === 'limas' && 'tₛ = tinggi sisi tegak = √(t² + (s/2)²), garis putus-putus miring pada gambar.'}
                    {def.id === 'kerucut' && 's = garis pelukis = √(r² + t²).'}
                    {def.id === 'prisma' && 'Alas berupa segitiga siku-siku; c = sisi miring = √(a² + b²).'}
                  </p>
                )}
              </>
            ) : (
              <p className="text-slate-300 text-sm">Bangun yang kamu susun di editor, ditampilkan di depan kamera.</p>
            )}

            <div className="flex flex-wrap gap-1.5 pt-1">
              {toggles.map((t) => (
                <button
                  key={t.label}
                  onClick={t.toggle}
                  className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                    t.on ? 'bg-white text-slate-900 border-white' : 'border-white/20 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Bottom: shape picker */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 w-max max-w-[calc(100vw-1.5rem)] flex flex-wrap items-center justify-center gap-1 p-1.5 rounded-2xl bg-slate-900/80 backdrop-blur border border-white/10">
        <div className="flex rounded-xl bg-white/10 p-0.5 mr-1">
          {(
            [
              ['single', 'Bangun Ruang'],
              ['compound', 'Gabungan'],
              ['practice', 'Latihan'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => {
                setView(id);
                setPanelOpen(true);
                setExplodeDirect(0);
              }}
              className={`px-2.5 py-1 rounded-lg text-[13px] transition-colors ${
                view === id ? 'bg-amber-400 text-slate-900 font-semibold' : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {view === 'compound' &&
          PRESETS.map((preset) => (
            <button
              key={preset.name}
              onClick={() => {
                setExplodeDirect(0);
                setCompoundParts(preset.parts());
              }}
              className="px-2.5 py-1.5 rounded-xl text-[13px] hover:bg-white/10 text-slate-200"
            >
              {preset.name}
            </button>
          ))}
        {view === 'single' && SHAPES.map((s) => (
          <button
            key={s.id}
            onClick={() => setShapeId(s.id)}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[13px] transition-colors ${
              shapeId === s.id ? 'bg-white text-slate-900 font-semibold' : 'hover:bg-white/10 text-slate-200'
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.color }} />
            {s.name}
          </button>
        ))}
        {view === 'single' && hasScene && (
          <button
            onClick={() => setShapeId('editor')}
            className={`px-2.5 py-1.5 rounded-xl text-[13px] transition-colors ${
              shapeId === 'editor' ? 'bg-white text-slate-900 font-semibold' : 'hover:bg-white/10 text-slate-200'
            }`}
          >
            Dari Editor
          </button>
        )}
      </div>

      {/* Bottom-left: gesture guide, current gesture highlighted */}
      <div className="hidden md:block absolute bottom-20 left-3 w-60 rounded-2xl bg-slate-900/75 backdrop-blur border border-white/10 p-3 text-xs space-y-1.5">
        <div className="text-[11px] uppercase tracking-wider text-slate-400 mb-1">
          Cara pakai {locked && <span className="normal-case text-amber-300">· gestur dikunci</span>}
        </div>
        {GESTURE_GUIDE.map((g) => (
          <div
            key={g.mode}
            className={`rounded-lg px-2 py-1 transition-colors ${gesture === g.mode ? 'bg-white text-slate-900' : 'text-slate-300'}`}
          >
            <b>{g.title}</b> · {g.desc}
          </div>
        ))}
      </div>

      {status === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="flex items-center gap-3 px-5 py-3 rounded-2xl bg-slate-900/80 backdrop-blur border border-white/10">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-sm">Menyiapkan kamera &amp; pelacak tangan…</span>
          </div>
        </div>
      )}

      {status === 'error' && errorMsg && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70">
          <div className="max-w-sm text-center px-6 py-5 rounded-2xl bg-slate-900 border border-red-500/40 space-y-4">
            <p className="text-sm">{errorMsg}</p>
            <button onClick={onClose} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium">
              Kembali ke editor
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

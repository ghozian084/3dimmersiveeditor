import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import { X, Globe, Box, Cone, Donut, Layers, Hand, Loader2, Palette } from 'lucide-react';

const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

// Camera used by the hologram canvas. Hands are projected onto the z = 0 plane.
const CAM_Z = 5;
const CAM_FOV = 50;

const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const HOLO_COLORS = ['#22d3ee', '#a78bfa', '#34d399', '#fbbf24', '#f472b6'];

type HoloShape = 'globe' | 'cube' | 'pyramid' | 'torus' | 'scene';

// Structural copies of the editor's types, so this component stays independent of App.tsx.
interface HoloSceneObject {
  id: string;
  type: 'cuboid' | 'sphere' | 'prism' | 'pyramid';
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
}

interface HoloImportedModel {
  id: string;
  scene: THREE.Group;
}

interface HologramModeProps {
  objects: HoloSceneObject[];
  importedModels: HoloImportedModel[];
  onClose: () => void;
}

/** Where the hologram should go; written by the hand-tracking loop, read every frame by the scene. */
interface HoloTarget {
  position: THREE.Vector3;
  scale: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  grabbing: boolean;
}

interface LogEntry {
  id: number;
  time: string;
  msg: string;
}

// ---------------------------------------------------------------------------
// Hologram shader: fresnel rim + moving scanlines + flicker, additive blending
// ---------------------------------------------------------------------------

const holoVertex = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vWorldY;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vec4 mvPos = viewMatrix * worldPos;
    vNormal = normalize(normalMatrix * normal);
    vViewPos = mvPos.xyz;
    vWorldY = worldPos.y;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const holoFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uOpacity;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vWorldY;
  void main() {
    float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(-vViewPos))), 2.2);
    float scan = 0.65 + 0.35 * step(0.5, fract(vWorldY * 18.0 - uTime * 1.5));
    float flicker = 0.92 + 0.08 * sin(uTime * 37.0);
    float alpha = (0.08 + fresnel * 0.9) * scan * flicker * uOpacity;
    gl_FragColor = vec4(uColor * (0.6 + fresnel), alpha);
  }
`;

function createHoloMaterial(color: string) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uTime: { value: 0 },
      uOpacity: { value: 1 },
    },
    vertexShader: holoVertex,
    fragmentShader: holoFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

function createWireMaterial(color: string) {
  return new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

function geometryFor(type: HoloShape | HoloSceneObject['type']): THREE.BufferGeometry {
  switch (type) {
    case 'cube':
    case 'cuboid':
      return new THREE.BoxGeometry(1.4, 1.4, 1.4, 3, 3, 3);
    case 'pyramid':
      return new THREE.CylinderGeometry(0, 1.1, 1.6, 4, 3);
    case 'prism':
      return new THREE.CylinderGeometry(0.9, 0.9, 1.4, 3, 3);
    case 'torus':
      return new THREE.TorusGeometry(0.75, 0.28, 14, 36);
    case 'sphere':
    case 'globe':
    default:
      return new THREE.SphereGeometry(1, 18, 12);
  }
}

/** One shape drawn as a hologram: translucent shader shell plus glowing wireframe. */
function HoloMesh({
  type,
  holoMat,
  wireMat,
  ...props
}: {
  type: HoloShape | HoloSceneObject['type'];
  holoMat: THREE.ShaderMaterial;
  wireMat: THREE.LineBasicMaterial;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
}) {
  const geometry = useMemo(() => geometryFor(type), [type]);
  const wire = useMemo(() => new THREE.WireframeGeometry(geometry), [geometry]);
  useEffect(() => () => { geometry.dispose(); wire.dispose(); }, [geometry, wire]);

  return (
    <group {...props}>
      <mesh geometry={geometry} material={holoMat} />
      <lineSegments geometry={wire} material={wireMat} />
    </group>
  );
}

/** The editor's scene, re-skinned as a hologram and normalised to fit a radius-1 sphere. */
function HoloEditorScene({
  objects,
  importedModels,
  holoMat,
  wireMat,
}: {
  objects: HoloSceneObject[];
  importedModels: HoloImportedModel[];
  holoMat: THREE.ShaderMaterial;
  wireMat: THREE.LineBasicMaterial;
}) {
  const innerRef = useRef<THREE.Group>(null);
  const fitRef = useRef<THREE.Group>(null);

  const importedClones = useMemo(
    () =>
      importedModels.map((m) => {
        const clone = m.scene.clone(true);
        clone.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (mesh.isMesh) mesh.material = holoMat;
        });
        return { id: m.id, scene: clone };
      }),
    [importedModels, holoMat]
  );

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
    fit.scale.setScalar(sphere.radius > 0 ? 1.1 / sphere.radius : 1);
  }, [objects, importedClones]);

  return (
    <group ref={fitRef}>
      <group ref={innerRef}>
        {objects.map((obj) => (
          <HoloMesh
            key={obj.id}
            type={obj.type}
            holoMat={holoMat}
            wireMat={wireMat}
            position={obj.position}
            rotation={obj.rotation}
            scale={obj.scale}
          />
        ))}
        {importedClones.map((m) => (
          <primitive key={m.id} object={m.scene} />
        ))}
      </group>
    </group>
  );
}

function HologramObject({
  shape,
  color,
  targetRef,
  objects,
  importedModels,
}: {
  shape: HoloShape;
  color: string;
  targetRef: React.MutableRefObject<HoloTarget>;
  objects: HoloSceneObject[];
  importedModels: HoloImportedModel[];
}) {
  const rootRef = useRef<THREE.Group>(null);
  const spinRef = useRef<THREE.Group>(null);
  const ring1 = useRef<THREE.Mesh>(null);
  const ring2 = useRef<THREE.Mesh>(null);
  const holoMat = useMemo(() => createHoloMaterial(color), []); // eslint-disable-line react-hooks/exhaustive-deps
  const wireMat = useMemo(() => createWireMaterial(color), []); // eslint-disable-line react-hooks/exhaustive-deps
  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const idleSpin = useRef(0);

  useEffect(() => {
    holoMat.uniforms.uColor.value.set(color);
    wireMat.color.set(color);
    ringMat.color.set(color);
  }, [color, holoMat, wireMat, ringMat]);

  useEffect(() => () => { holoMat.dispose(); wireMat.dispose(); ringMat.dispose(); }, [holoMat, wireMat, ringMat]);

  useFrame((state, delta) => {
    const root = rootRef.current;
    const spin = spinRef.current;
    if (!root || !spin) return;
    const t = targetRef.current;
    const k = 1 - Math.pow(0.0001, delta); // frame-rate independent smoothing

    holoMat.uniforms.uTime.value = state.clock.elapsedTime;

    root.position.lerp(t.position, k);
    const s = THREE.MathUtils.lerp(root.scale.x, t.scale, k);
    root.scale.setScalar(s);
    root.rotation.z = THREE.MathUtils.lerp(root.rotation.z, t.rotZ, k);

    if (!t.grabbing) idleSpin.current += delta * 0.35;
    spin.rotation.x = THREE.MathUtils.lerp(spin.rotation.x, t.rotX, k);
    spin.rotation.y = THREE.MathUtils.lerp(spin.rotation.y, t.rotY + idleSpin.current, k);

    // Gentle floating bob
    spin.position.y = Math.sin(state.clock.elapsedTime * 1.4) * 0.05;

    if (ring1.current) ring1.current.rotation.z += delta * 0.8;
    if (ring2.current) ring2.current.rotation.z -= delta * 0.5;
    ringMat.opacity = t.grabbing ? 0.7 : 0.35;
  });

  return (
    <group ref={rootRef}>
      <group ref={spinRef}>
        {shape === 'scene' ? (
          <HoloEditorScene objects={objects} importedModels={importedModels} holoMat={holoMat} wireMat={wireMat} />
        ) : (
          <HoloMesh type={shape} holoMat={holoMat} wireMat={wireMat} />
        )}
      </group>
      <mesh ref={ring1} rotation={[Math.PI / 2.3, 0, 0]} material={ringMat}>
        <ringGeometry args={[1.35, 1.38, 64]} />
      </mesh>
      <mesh ref={ring2} rotation={[Math.PI / 1.8, 0.3, 0]} material={ringMat}>
        <ringGeometry args={[1.5, 1.52, 64, 1, 0, Math.PI * 1.4]} />
      </mesh>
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

function timestamp() {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function HologramMode({ objects, importedModels, onClose }: HologramModeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);

  const hasScene = objects.length > 0 || importedModels.length > 0;
  const [shape, setShape] = useState<HoloShape>(hasScene ? 'scene' : 'globe');
  const [color, setColor] = useState(HOLO_COLORS[0]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fps, setFps] = useState(0);
  const [handCount, setHandCount] = useState(0);
  const [logs, setLogs] = useState<LogEntry[]>([]);

  const colorRef = useRef(color);
  colorRef.current = color;

  const targetRef = useRef<HoloTarget>({
    position: new THREE.Vector3(0, 0, 0),
    scale: 1,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    grabbing: false,
  });

  const logIdRef = useRef(0);
  const log = useCallback((msg: string) => {
    setLogs((prev) => [...prev.slice(-7), { id: logIdRef.current++, time: timestamp(), msg }]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let landmarker: HandLandmarker | null = null;
    let rafId = 0;

    // Gesture state that persists between frames
    let lastVideoTime = -1;
    let prevMode = 'none';
    let prevHandCount = 0;
    let grabPrev: { x: number; y: number } | null = null;
    let fistSince = 0;
    let fistFired = false;
    let frames = 0;
    let fpsSince = performance.now();

    const visibleHeight = 2 * CAM_Z * Math.tan(THREE.MathUtils.degToRad(CAM_FOV / 2));

    /** Video-normalised landmark coords -> screen pixels, honouring object-cover and the mirror. */
    const toScreen = (nx: number, ny: number, W: number, H: number, vw: number, vh: number) => {
      const scale = Math.max(W / vw, H / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      return {
        x: (W - dw) / 2 + (1 - nx) * dw,
        y: (H - dh) / 2 + ny * dh,
      };
    };

    /** Screen pixels -> world coords on the z = 0 plane of the hologram camera. */
    const toWorld = (sx: number, sy: number, W: number, H: number) => {
      const visibleWidth = visibleHeight * (W / H);
      return new THREE.Vector3((sx / W - 0.5) * visibleWidth, -(sy / H - 0.5) * visibleHeight, 0);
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

      // ---- draw hand skeletons ------------------------------------------
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const c = colorRef.current;

      const analysed = hands.map((lm, i) => {
        const info = analyseHand(lm);
        const pts = lm.map((p) => toScreen(p.x, p.y, W, H, vw, vh));

        ctx.lineWidth = 2;
        ctx.strokeStyle = c;
        ctx.shadowColor = c;
        ctx.shadowBlur = 12;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        for (const [a, b] of HAND_CONNECTIONS) {
          ctx.moveTo(pts[a].x, pts[a].y);
          ctx.lineTo(pts[b].x, pts[b].y);
        }
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        for (const p of pts) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
          ctx.fill();
        }

        // Pinch indicator
        const pp = toScreen(info.pinchPoint.x, info.pinchPoint.y, W, H, vw, vh);
        ctx.beginPath();
        ctx.arc(pp.x, pp.y, info.pinch ? 14 : 8, 0, Math.PI * 2);
        ctx.strokeStyle = info.pinch ? '#ffffff' : c;
        ctx.stroke();

        // Label (MediaPipe assumes a mirrored image, our input isn't, so flip it)
        const raw = result.handedness?.[i]?.[0]?.categoryName;
        const label = raw === 'Left' ? 'RIGHT' : raw === 'Right' ? 'LEFT' : 'HAND';
        const gesture = info.pinch ? 'PINCH' : info.fist ? 'FIST' : 'OPEN';
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = c;
        ctx.fillText(`${label} · ${gesture}`, pts[0].x + 12, pts[0].y + 18);

        const palm = toScreen(info.palm.x, info.palm.y, W, H, vw, vh);
        const pinchScreen = pp;
        return { ...info, palmScreen: palm, pinchScreen };
      });
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;

      // ---- gestures -> hologram target ----------------------------------
      const t = targetRef.current;
      let mode = 'none';

      if (analysed.length >= 2) {
        mode = 'two-hands';
        const [a, b] = [...analysed]
          .sort((h1, h2) => h1.palmScreen.x - h2.palmScreen.x)
          .map((h) => toWorld(h.palmScreen.x, h.palmScreen.y, W, H));
        t.position.copy(a).add(b).multiplyScalar(0.5);
        const gap = a.distanceTo(b);
        t.scale = THREE.MathUtils.clamp(gap * 0.38, 0.25, 4);
        t.rotZ = Math.atan2(b.y - a.y, b.x - a.x);
        t.grabbing = true;
        grabPrev = null;
        fistSince = 0;
      } else if (analysed.length === 1) {
        const h = analysed[0];
        t.rotZ = 0;
        if (h.pinch) {
          mode = 'pinch-rotate';
          const p = toWorld(h.pinchScreen.x, h.pinchScreen.y, W, H);
          if (grabPrev) {
            t.rotY += (p.x - grabPrev.x) * 2.2;
            t.rotX -= (p.y - grabPrev.y) * 2.2;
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
            t.position.set(0, 0, 0);
            t.scale = 1;
            t.rotX = 0;
            t.rotY = 0;
            log('Fist held: hologram reset to centre');
          }
        } else {
          mode = 'follow';
          const p = toWorld(h.palmScreen.x, h.palmScreen.y, W, H);
          t.position.set(p.x, p.y + 0.25 * t.scale, 0);
          t.grabbing = false;
          grabPrev = null;
          fistSince = 0;
        }
      } else {
        t.grabbing = false;
        t.rotZ = 0;
        grabPrev = null;
        fistSince = 0;
      }

      if (analysed.length !== prevHandCount) {
        if (analysed.length > prevHandCount) log(`${analysed.length} hand${analysed.length > 1 ? 's' : ''} detected`);
        else if (analysed.length === 0) log('Hands lost: hologram holding position');
        prevHandCount = analysed.length;
        setHandCount(analysed.length);
      }
      if (mode !== prevMode) {
        const messages: Record<string, string> = {
          'two-hands': 'Two hands: move apart to scale, tilt to roll',
          'pinch-rotate': 'Pinch grab: drag to rotate hologram',
          follow: 'Open palm: hologram follows your hand',
          fist: 'Fist: hold to reset',
        };
        if (messages[mode]) log(messages[mode]);
        prevMode = mode;
      }

      frames++;
      const now = performance.now();
      if (now - fpsSince > 500) {
        setFps(Math.round((frames * 1000) / (now - fpsSince)));
        frames = 0;
        fpsSince = now;
      }
    };

    const start = async () => {
      setLogs([]);
      try {
        log('Requesting camera access…');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) return;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();
        log('Camera online');

        log('Loading MediaPipe hand model…');
        const fileset = { wasmLoaderPath, wasmBinaryPath };
        const options = (delegate: 'GPU' | 'CPU') => ({
          baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
          runningMode: 'VIDEO' as const,
          numHands: 2,
          minHandDetectionConfidence: 0.6,
          minHandPresenceConfidence: 0.6,
          minTrackingConfidence: 0.5,
        });
        try {
          landmarker = await HandLandmarker.createFromOptions(fileset, options('GPU'));
        } catch {
          landmarker = await HandLandmarker.createFromOptions(fileset, options('CPU'));
        }
        if (cancelled) {
          landmarker.close();
          return;
        }
        log('Hand tracking ready: raise your hands');
        setStatus('ready');
        loop();
      } catch (err: any) {
        if (cancelled) return;
        const msg =
          err?.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access to use hologram mode.'
            : err?.name === 'NotFoundError'
              ? 'No camera found on this device.'
              : `Could not start hand tracking: ${err?.message ?? err}`;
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
  }, [log]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const shapeButtons: { id: HoloShape; icon: typeof Globe; label: string; disabled?: boolean }[] = [
    { id: 'scene', icon: Layers, label: 'Scene', disabled: !hasScene },
    { id: 'globe', icon: Globe, label: 'Globe' },
    { id: 'cube', icon: Box, label: 'Cube' },
    { id: 'pyramid', icon: Cone, label: 'Pyramid' },
    { id: 'torus', icon: Donut, label: 'Torus' },
  ];

  return (
    <div ref={containerRef} className="fixed inset-0 z-[60] bg-black overflow-hidden select-none text-white">
      <video
        ref={videoRef}
        playsInline
        muted
        className="absolute inset-0 w-full h-full object-cover opacity-80"
        style={{ transform: 'scaleX(-1)' }}
      />
      {/* Subtle tint + scanline overlay for the "hologram room" look */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse at center, transparent 40%, rgba(0,0,0,0.55) 100%), repeating-linear-gradient(0deg, rgba(255,255,255,0.025) 0px, rgba(255,255,255,0.025) 1px, transparent 1px, transparent 3px)',
        }}
      />

      <canvas ref={overlayRef} className="absolute inset-0 w-full h-full pointer-events-none" />

      <Canvas
        className="!absolute inset-0 pointer-events-none"
        camera={{ position: [0, 0, CAM_Z], fov: CAM_FOV }}
        gl={{ alpha: true, antialias: true }}
        style={{ filter: `drop-shadow(0 0 6px ${color}) drop-shadow(0 0 18px ${color}88)` }}
      >
        <HologramObject
          shape={shape}
          color={color}
          targetRef={targetRef}
          objects={objects}
          importedModels={importedModels}
        />
      </Canvas>

      {/* Top-left: status */}
      <div className="absolute top-4 left-4 flex items-center gap-3 px-4 py-2 rounded-full bg-black/50 backdrop-blur-md border border-white/10">
        <span
          className={`w-2 h-2 rounded-full ${status === 'ready' ? 'animate-pulse' : status === 'error' ? 'bg-red-500' : 'bg-zinc-400'}`}
          style={status === 'ready' ? { backgroundColor: color } : undefined}
        />
        <span className="text-[11px] font-bold tracking-[0.2em] uppercase">Hologram 3D · Hand Tracking</span>
        {status === 'ready' && (
          <span className="text-[11px] font-mono opacity-60">
            {fps} fps · {handCount} hand{handCount === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {/* Right: tool rail */}
      <div className="absolute right-4 top-1/2 -translate-y-1/2 flex flex-col gap-1 p-1.5 rounded-2xl bg-black/50 backdrop-blur-md border border-white/10">
        {shapeButtons.map(({ id, icon: Icon, label, disabled }) => (
          <button
            key={id}
            disabled={disabled}
            onClick={() => {
              setShape(id);
              log(`Hologram switched to ${label}`);
            }}
            title={disabled ? 'Add objects in the editor first' : label}
            className={`flex flex-col items-center gap-1 w-14 py-2 rounded-xl text-[10px] font-medium transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
              shape === id ? 'bg-white/15' : 'hover:bg-white/10'
            }`}
            style={shape === id ? { color } : undefined}
          >
            <Icon className="w-5 h-5" />
            {label}
          </button>
        ))}
        <div className="h-px bg-white/10 my-1" />
        <div className="flex flex-col items-center gap-1.5 py-1" title="Hologram colour">
          <Palette className="w-4 h-4 opacity-60" />
          {HOLO_COLORS.map((c) => (
            <button
              key={c}
              onClick={() => setColor(c)}
              className={`w-5 h-5 rounded-full border-2 transition-transform hover:scale-110 ${color === c ? 'border-white' : 'border-transparent'}`}
              style={{ backgroundColor: c, boxShadow: `0 0 8px ${c}` }}
              aria-label={`Colour ${c}`}
            />
          ))}
        </div>
        <div className="h-px bg-white/10 my-1" />
        <button
          onClick={onClose}
          className="flex flex-col items-center gap-1 w-14 py-2 rounded-xl text-[10px] font-medium hover:bg-red-500/20 text-red-300 transition-colors"
          title="Exit hologram mode (Esc)"
        >
          <X className="w-5 h-5" />
          Exit
        </button>
      </div>

      {/* Bottom-left: event log */}
      <div className="absolute bottom-4 left-4 w-[min(22rem,calc(100vw-7rem))] rounded-xl bg-black/60 backdrop-blur-md border border-white/10 p-3 font-mono text-[11px] leading-relaxed">
        <div className="flex items-center gap-2 mb-1.5 text-[10px] uppercase tracking-widest opacity-50">
          <Hand className="w-3.5 h-3.5" /> Gesture log
        </div>
        {logs.map((l) => (
          <div key={l.id} className="flex gap-3">
            <span className="opacity-40 shrink-0">{l.time}</span>
            <span className="opacity-90">{l.msg}</span>
          </div>
        ))}
      </div>

      {/* Bottom-right: gesture guide */}
      <div className="hidden md:block absolute bottom-4 right-24 rounded-xl bg-black/50 backdrop-blur-md border border-white/10 p-3 text-[11px] space-y-1">
        <div className="text-[10px] uppercase tracking-widest opacity-50 mb-1">Gestures</div>
        <div><b style={{ color }}>Open palm</b> · move hologram</div>
        <div><b style={{ color }}>Pinch + drag</b> · rotate</div>
        <div><b style={{ color }}>Two hands</b> · scale &amp; roll</div>
        <div><b style={{ color }}>Hold fist</b> · reset</div>
      </div>

      {status === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="flex flex-col items-center gap-3 px-6 py-4 rounded-2xl bg-black/60 backdrop-blur-md border border-white/10">
            <Loader2 className="w-8 h-8 animate-spin" style={{ color }} />
            <span className="text-xs uppercase tracking-widest opacity-70">Starting camera &amp; hand tracking</span>
          </div>
        </div>
      )}

      {status === 'error' && errorMsg && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/70">
          <div className="max-w-sm text-center px-6 py-5 rounded-2xl bg-zinc-900 border border-red-500/40 space-y-4">
            <p className="text-sm">{errorMsg}</p>
            <button onClick={onClose} className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm font-medium">
              Back to editor
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

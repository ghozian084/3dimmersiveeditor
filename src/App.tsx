import React, { Component, Suspense, useState, useRef, useEffect } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, TransformControls, Environment, Grid, ContactShadows } from '@react-three/drei';
import { XR, createXRStore, useXR, useXRHitTest } from '@react-three/xr';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Box, Circle, Triangle, Cone, Move, RotateCcw, Maximize, Minimize, Download, Upload, Palette, Trash2, Glasses, Layers, SlidersHorizontal, Shapes, X } from 'lucide-react';
import { useStore } from 'zustand';

const store = createXRStore({
  domOverlay: document.getElementById('root') as HTMLElement
});

type ShapeType = 'cuboid' | 'sphere' | 'prism' | 'pyramid';
type TransformMode = 'translate' | 'rotate' | 'scale';

const SHAPES: { type: ShapeType; icon: typeof Box }[] = [
  { type: 'cuboid', icon: Box },
  { type: 'sphere', icon: Circle },
  { type: 'prism', icon: Triangle },
  { type: 'pyramid', icon: Cone },
];

interface SceneObject {
  id: string;
  type: ShapeType;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: string;
  opacity?: number;
}

interface ImportedModel {
  id: string;
  scene: THREE.Group;
}

// The HDR environment is fetched from a CDN; if that fails (offline, blocked
// network) keep the editor running with the scene lights only.
class OptionalAsset extends Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn('Optional scene asset failed to load:', error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

// Frees GPU memory held by a loaded model's geometries, materials and textures.
function disposeObject(root: THREE.Object3D) {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    materials.forEach((material) => {
      Object.values(material).forEach((value) => {
        if (value instanceof THREE.Texture) value.dispose();
      });
      material.dispose();
    });
  });
}

function Reticle({ onUpdatePosition }: { onUpdatePosition: (pos: THREE.Vector3) => void }) {
  const reticleRef = useRef<THREE.Group>(null);
  const isAR = useXR((state) => state.mode === 'immersive-ar');

  useXRHitTest(
    (results, getWorldMatrix) => {
      if (!reticleRef.current || !isAR) return;
      if (results.length > 0) {
        reticleRef.current.visible = true;
        const matrix = new THREE.Matrix4();
        getWorldMatrix(matrix, results[0]);
        matrix.decompose(
          reticleRef.current.position,
          reticleRef.current.quaternion,
          reticleRef.current.scale
        );
        onUpdatePosition(reticleRef.current.position);
      } else {
        reticleRef.current.visible = false;
      }
    },
    'viewer'
  );

  if (!isAR) return null;

  return (
    <group ref={reticleRef}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.1, 0.15, 32]} />
        <meshBasicMaterial color="#4285F4" transparent opacity={0.8} />
      </mesh>
    </group>
  );
}

function EnvironmentElements() {
  const isAR = useXR((state) => state.mode === 'immersive-ar');
  if (isAR) return null;
  return (
    <>
      <Grid infiniteGrid fadeDistance={50} sectionColor="#3f3f46" cellColor="#27272a" />
      <ContactShadows position={[0, -0.01, 0]} opacity={0.5} scale={20} blur={2} far={10} />
    </>
  );
}

function SceneBackground() {
  const isAR = useXR((state) => state.mode === 'immersive-ar');
  const { scene } = useThree();

  useEffect(() => {
    if (isAR) {
      scene.background = null;
    } else {
      scene.background = new THREE.Color('#18181b');
    }
  }, [isAR, scene]);

  return null;
}

// Touches that start on any element marked data-ui (toolbars, panels) never
// manipulate the scene.
const isUiTouch = (target: EventTarget | null) =>
  target instanceof Element && target.closest('[data-ui]') !== null;

function ARInteractionHandler({ selectedId, exportGroupRef, setObjects, isAR }: {
  selectedId: string | null;
  exportGroupRef: React.RefObject<THREE.Group | null>;
  setObjects: React.Dispatch<React.SetStateAction<SceneObject[]>>;
  isAR: boolean;
}) {
  const { camera } = useThree();

  useEffect(() => {
    if (!isAR || !selectedId) return;

    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const raycaster = new THREE.Raycaster();
    const hit = new THREE.Vector3();
    const dragOffset = new THREE.Vector3();
    let gestureOnUi = false;
    let isDragging = false;
    let pinchStartDistance: number | null = null;
    let pinchStartScale = 1;

    const getSelected = () => exportGroupRef.current?.getObjectByName(selectedId);
    const pinchDistance = (touches: TouchList) =>
      Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);

    // Intersects the finger ray with the horizontal plane at the object's height.
    const projectTouch = (touch: Touch, obj: THREE.Object3D) => {
      const ndc = new THREE.Vector2(
        (touch.clientX / window.innerWidth) * 2 - 1,
        -(touch.clientY / window.innerHeight) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      plane.setComponents(0, 1, 0, -obj.position.y);
      return raycaster.ray.intersectPlane(plane, hit);
    };

    const commitTransform = (obj: THREE.Object3D) => {
      setObjects(prev => prev.map(o => o.id === selectedId ? {
        ...o,
        position: [obj.position.x, obj.position.y, obj.position.z],
        scale: [obj.scale.x, obj.scale.y, obj.scale.z]
      } : o));
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) gestureOnUi = isUiTouch(e.target);
      if (gestureOnUi) return;
      const obj = getSelected();
      if (!obj) return;

      if (e.touches.length === 1) {
        // Keep the grab point under the finger instead of snapping the object to it.
        isDragging = projectTouch(e.touches[0], obj) !== null;
        if (isDragging) dragOffset.subVectors(obj.position, hit);
      } else if (e.touches.length === 2) {
        isDragging = false;
        pinchStartDistance = pinchDistance(e.touches);
        pinchStartScale = obj.scale.x;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (gestureOnUi) return;
      const obj = getSelected();
      if (!obj) return;

      if (e.touches.length === 1 && isDragging) {
        e.preventDefault();
        if (projectTouch(e.touches[0], obj)) {
          obj.position.set(hit.x + dragOffset.x, obj.position.y, hit.z + dragOffset.z);
        }
      } else if (e.touches.length === 2 && pinchStartDistance) {
        e.preventDefault();
        const scale = Math.max(0.1, pinchStartScale * (pinchDistance(e.touches) / pinchStartDistance));
        obj.scale.setScalar(scale);
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        // Pinch ended with one finger left: don't start dragging mid-gesture.
        if (pinchStartDistance !== null && e.touches.length < 2) {
          pinchStartDistance = null;
          const obj = getSelected();
          if (obj) commitTransform(obj);
        }
        return;
      }

      const obj = getSelected();
      if (!gestureOnUi && obj && (isDragging || pinchStartDistance !== null)) {
        commitTransform(obj);
      }
      isDragging = false;
      pinchStartDistance = null;
      gestureOnUi = false;
    };

    const domOverlay = document.getElementById('root');
    if (!domOverlay) return;
    domOverlay.addEventListener('touchstart', handleTouchStart, { passive: true });
    domOverlay.addEventListener('touchmove', handleTouchMove, { passive: false });
    domOverlay.addEventListener('touchend', handleTouchEnd);
    domOverlay.addEventListener('touchcancel', handleTouchEnd);
    return () => {
      domOverlay.removeEventListener('touchstart', handleTouchStart);
      domOverlay.removeEventListener('touchmove', handleTouchMove);
      domOverlay.removeEventListener('touchend', handleTouchEnd);
      domOverlay.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [isAR, selectedId, camera, setObjects, exportGroupRef]);

  return null;
}

// Resolves the selected Object3D after the scene has committed, so newly
// added or imported objects get a gizmo immediately.
function SelectionGizmo({ selectedId, groupRef, mode, sceneKey, onTransformEnd }: {
  selectedId: string | null;
  groupRef: React.RefObject<THREE.Group | null>;
  mode: TransformMode;
  sceneKey: string;
  onTransformEnd: (obj: THREE.Object3D) => void;
}) {
  const [target, setTarget] = useState<THREE.Object3D | null>(null);

  useEffect(() => {
    setTarget(selectedId ? groupRef.current?.getObjectByName(selectedId) ?? null : null);
  }, [selectedId, groupRef, sceneKey]);

  if (!target) return null;

  return (
    <TransformControls
      object={target}
      mode={mode}
      onMouseUp={() => onTransformEnd(target)}
    />
  );
}

export default function App() {
  const xrMode = useStore(store, (state) => state.mode);
  const isAR = xrMode === 'immersive-ar';

  const [objects, setObjects] = useState<SceneObject[]>([]);
  const [importedModels, setImportedModels] = useState<ImportedModel[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [transformMode, setTransformMode] = useState<TransformMode>('translate');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSceneGraphOpen, setIsSceneGraphOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(err => {
        console.error(`Error attempting to enable fullscreen: ${err.message}`);
      });
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen();
      }
    }
  };
  
  const exportGroupRef = useRef<THREE.Group>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reticlePosRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 0.5, 0));

  const addShape = (type: ShapeType) => {
    const position: [number, number, number] = isAR
      ? [reticlePosRef.current.x, reticlePosRef.current.y + 0.5, reticlePosRef.current.z]
      : [0, 0.5, 0];

    const newObj: SceneObject = {
      id: crypto.randomUUID(),
      type,
      position,
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      color: '#4285F4',
      opacity: 1
    };
    setObjects(prev => [...prev, newObj]);
    setSelectedId(newObj.id);
  };

  const updateSelectedType = (type: ShapeType) => {
    setObjects(prev => prev.map(o => o.id === selectedId ? { ...o, type } : o));
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    const imported = importedModels.find(m => m.id === selectedId);
    if (imported) disposeObject(imported.scene);
    setObjects(prev => prev.filter(o => o.id !== selectedId));
    setImportedModels(prev => prev.filter(m => m.id !== selectedId));
    setSelectedId(null);
  };

  const updateSelectedColor = (color: string) => {
    setObjects(prev => prev.map(o => o.id === selectedId ? { ...o, color } : o));
  };

  const updateSelectedOpacity = (opacity: number) => {
    setObjects(prev => prev.map(o => o.id === selectedId ? { ...o, opacity } : o));
  };

  const handleExport = () => {
    if (!exportGroupRef.current) return;
    const exporter = new GLTFExporter();
    exporter.parse(
      exportGroupRef.current,
      (gltf) => {
        const blob = new Blob([gltf as ArrayBuffer], { type: 'model/gltf-binary' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'scene.glb';
        link.click();
        // Revoking synchronously can cancel the download in Safari/Firefox.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      (error) => {
        console.error('Export failed:', error);
        setErrorMsg('Export failed. Please try again.');
      },
      { binary: true }
    );
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    try {
      const gltf = await new GLTFLoader().parseAsync(await file.arrayBuffer(), '');
      const newId = crypto.randomUUID();
      gltf.scene.name = newId;
      setImportedModels(prev => [...prev, { id: newId, scene: gltf.scene }]);
      setSelectedId(newId);
    } catch (err) {
      console.error('Import failed:', err);
      setErrorMsg(
        `Could not load "${file.name}". Use a valid .glb file, or a .gltf with embedded resources.`
      );
    }
  };

  const selectedObject = objects.find(o => o.id === selectedId);
  const isImportedSelected = importedModels.some(m => m.id === selectedId);

  return (
    <div className="w-screen h-screen text-white overflow-hidden flex flex-col font-sans bg-transparent touch-none">
      {/* Top Bar */}
      <header 
        data-ui
        className="h-14 sm:h-16 border-b border-white/10 bg-zinc-900/80 backdrop-blur-md flex items-center justify-between px-3 sm:px-6 z-20 relative"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="w-7 h-7 sm:w-8 sm:h-8 bg-emerald-500 rounded-lg flex items-center justify-center shadow-lg shadow-emerald-500/20 shrink-0">
            <Box className="w-4 h-4 sm:w-5 sm:h-5 text-zinc-950" />
          </div>
          <h1 className="font-bold text-sm sm:text-lg tracking-tight truncate">3D Editor</h1>
        </div>
        <div className="flex items-center gap-2 sm:gap-3">
          <input 
            type="file" 
            accept=".glb,.gltf" 
            ref={fileInputRef} 
            onChange={handleImport} 
            className="hidden" 
          />
          <button onClick={() => fileInputRef.current?.click()} className="p-2 sm:px-3 sm:py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm font-medium transition-colors" title="Import GLB">
            <Upload className="w-4 h-4 sm:w-4 sm:h-4" />
          </button>
          <button onClick={handleExport} className="p-2 sm:px-3 sm:py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm font-medium transition-colors" title="Export GLB">
            <Download className="w-4 h-4 sm:w-4 sm:h-4" />
          </button>
          <button onClick={toggleFullscreen} className="p-2 sm:px-3 sm:py-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg text-sm font-medium transition-colors" title="Toggle Fullscreen">
            {isFullscreen ? <Minimize className="w-4 h-4 sm:w-4 sm:h-4" /> : <Maximize className="w-4 h-4 sm:w-4 sm:h-4" />}
          </button>
          <button onClick={() => {
            if (isAR) {
              store.getState().session?.end();
            } else {
              store.enterAR().catch((err: Error) => {
                const reason = err?.name === 'NotSupportedError'
                  ? 'AR is not supported on this device or browser.'
                  : `Could not start AR: ${err?.message ?? 'unknown error'}`;
                setErrorMsg(reason);
              });
            }
          }} className="flex items-center gap-1.5 sm:gap-2 px-3 py-2 sm:px-4 sm:py-2 bg-emerald-600 hover:bg-emerald-500 rounded-lg text-xs sm:text-sm font-bold shadow-lg shadow-emerald-500/20 transition-colors">
            <Glasses className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> <span className="hidden sm:inline">{isAR ? 'Exit AR' : 'Enter AR'}</span><span className="sm:hidden">{isAR ? 'Exit' : 'AR'}</span>
          </button>
          <button onClick={() => setIsSceneGraphOpen(!isSceneGraphOpen)} className="md:hidden p-2 bg-zinc-800 hover:bg-zinc-700 rounded-lg transition-colors" title="Toggle Menu">
            <Layers className="w-4 h-4" />
          </button>
        </div>
      </header>

      {errorMsg && (
        <div data-ui className="absolute top-20 left-1/2 -translate-x-1/2 bg-red-500/90 text-white px-6 py-3 rounded-xl shadow-2xl z-50 flex items-center gap-3 backdrop-blur-md border border-red-400/50">
          <span className="text-sm font-medium">{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} className="p-1 hover:bg-white/20 rounded-lg transition-colors" aria-label="Dismiss error">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="flex-1 relative">
        {/* Left Toolbar - Transform Modes */}
        <div 
          data-ui
          className="absolute left-2 sm:left-6 top-1/2 -translate-y-1/2 flex flex-col gap-1 sm:gap-2 bg-zinc-900/80 backdrop-blur-md p-1.5 sm:p-2 rounded-2xl border border-white/10 z-10"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button onClick={() => setTransformMode('translate')} className={`p-2 sm:p-3 rounded-xl transition-colors ${transformMode === 'translate' ? 'bg-emerald-500 text-zinc-950' : 'hover:bg-white/10 text-zinc-400'}`} title="Translate">
            <Move className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
          <button onClick={() => setTransformMode('rotate')} className={`p-2 sm:p-3 rounded-xl transition-colors ${transformMode === 'rotate' ? 'bg-emerald-500 text-zinc-950' : 'hover:bg-white/10 text-zinc-400'}`} title="Rotate">
            <RotateCcw className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
          <button onClick={() => setTransformMode('scale')} className={`p-2 sm:p-3 rounded-xl transition-colors ${transformMode === 'scale' ? 'bg-emerald-500 text-zinc-950' : 'hover:bg-white/10 text-zinc-400'}`} title="Scale">
            <Maximize className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {/* Bottom Toolbar - Add Shapes */}
        <div 
          data-ui
          className="absolute bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-1 sm:gap-2 bg-zinc-900/80 backdrop-blur-md p-1.5 sm:p-2 rounded-2xl border border-white/10 z-10 w-[90%] sm:w-auto overflow-x-auto custom-scrollbar"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          <button onClick={() => addShape('cuboid')} className="flex items-center justify-center gap-2 p-2 sm:px-4 sm:py-2 hover:bg-white/10 rounded-xl transition-colors text-sm font-medium flex-1 sm:flex-none min-w-[3rem]">
            <Box className="w-5 h-5 sm:w-4 sm:h-4 text-blue-400" /> <span className="hidden sm:inline">Cuboid</span>
          </button>
          <button onClick={() => addShape('sphere')} className="flex items-center justify-center gap-2 p-2 sm:px-4 sm:py-2 hover:bg-white/10 rounded-xl transition-colors text-sm font-medium flex-1 sm:flex-none min-w-[3rem]">
            <Circle className="w-5 h-5 sm:w-4 sm:h-4 text-red-400" /> <span className="hidden sm:inline">Sphere</span>
          </button>
          <button onClick={() => addShape('prism')} className="flex items-center justify-center gap-2 p-2 sm:px-4 sm:py-2 hover:bg-white/10 rounded-xl transition-colors text-sm font-medium flex-1 sm:flex-none min-w-[3rem]">
            <Triangle className="w-5 h-5 sm:w-4 sm:h-4 text-green-400" /> <span className="hidden sm:inline">Prism</span>
          </button>
          <button onClick={() => addShape('pyramid')} className="flex items-center justify-center gap-2 p-2 sm:px-4 sm:py-2 hover:bg-white/10 rounded-xl transition-colors text-sm font-medium flex-1 sm:flex-none min-w-[3rem]">
            <Cone className="w-5 h-5 sm:w-4 sm:h-4 text-yellow-400" /> <span className="hidden sm:inline">Pyramid</span>
          </button>
        </div>

        {/* Right Panel - Scene Graph & Properties */}
        <div 
          data-ui
          className={`absolute right-2 sm:right-6 top-16 sm:top-6 w-56 sm:w-64 max-h-[calc(100vh-8rem)] flex flex-col bg-zinc-900/90 backdrop-blur-md border border-white/10 rounded-2xl p-4 sm:p-5 z-20 shadow-2xl overflow-y-auto custom-scrollbar transition-transform duration-300 ${isSceneGraphOpen ? 'translate-x-0' : 'translate-x-[150%] md:translate-x-0'}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          
          {/* Scene Graph */}
          <div className="mb-6">
            <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-500 mb-4 flex items-center gap-2">
              <Layers className="w-4 h-4" /> Scene Objects
            </h3>
            
            <div className="space-y-2">
              {objects.length === 0 && importedModels.length === 0 && (
                <p className="text-xs text-zinc-500 italic">Scene is empty</p>
              )}
              
              {objects.map((obj, index) => (
                <button
                  key={obj.id}
                  onClick={() => setSelectedId(obj.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors border ${selectedId === obj.id ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' : 'hover:bg-white/5 text-zinc-300 border-transparent'}`}
                >
                  {obj.type === 'cuboid' && <Box className="w-4 h-4" />}
                  {obj.type === 'sphere' && <Circle className="w-4 h-4" />}
                  {obj.type === 'prism' && <Triangle className="w-4 h-4" />}
                  {obj.type === 'pyramid' && <Cone className="w-4 h-4" />}
                  <span className="capitalize truncate">{obj.type} {index + 1}</span>
                </button>
              ))}

              {importedModels.map((model, index) => (
                <button
                  key={model.id}
                  onClick={() => setSelectedId(model.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors border ${selectedId === model.id ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' : 'hover:bg-white/5 text-zinc-300 border-transparent'}`}
                >
                  <Box className="w-4 h-4" />
                  <span className="truncate">Imported Model {index + 1}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Properties */}
          {selectedId && (
            <div className="pt-6 border-t border-white/10">
              <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-500 mb-4">Properties</h3>
              
              {selectedObject && (
                <div className="space-y-3 mb-6">
                  <label className="text-xs text-zinc-400 flex items-center gap-2">
                    <Shapes className="w-4 h-4" /> Shape
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    {SHAPES.map(({ type, icon: Icon }) => (
                      <button
                        key={type}
                        onClick={() => updateSelectedType(type)}
                        className={`flex items-center justify-center p-2 rounded-lg border transition-colors ${selectedObject.type === type ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' : 'hover:bg-white/5 text-zinc-300 border-white/10'}`}
                        title={type}
                        aria-label={`Change shape to ${type}`}
                      >
                        <Icon className="w-4 h-4" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedObject && (
                <div className="space-y-3 mb-6">
                  <label className="text-xs text-zinc-400 flex items-center gap-2">
                    <Palette className="w-4 h-4" /> Color
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {['#4285F4', '#EA4335', '#FBBC05', '#34A853', '#8E24AA', '#F4511E', '#3949AB', '#FFFFFF', '#9E9E9E', '#212121'].map(c => (
                      <button 
                        key={c}
                        onClick={() => updateSelectedColor(c)}
                        className={`w-8 h-8 rounded-full border-2 transition-transform hover:scale-110 ${selectedObject.color === c ? 'border-white' : 'border-transparent'}`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <input 
                    type="color" 
                    value={selectedObject.color}
                    onChange={(e) => updateSelectedColor(e.target.value)}
                    className="w-full h-10 rounded-lg cursor-pointer bg-transparent border border-white/10 mt-2"
                  />
                </div>
              )}

              {selectedObject && (
                <div className="space-y-3 mb-6">
                  <label className="text-xs text-zinc-400 flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4" /> Opacity
                  </label>
                  <div className="flex items-center gap-3">
                    <input 
                      type="range" 
                      min="0.1" max="1" step="0.05"
                      value={selectedObject.opacity ?? 1}
                      onChange={(e) => updateSelectedOpacity(parseFloat(e.target.value))}
                      className="w-full accent-emerald-500"
                    />
                    <span className="text-xs text-zinc-400 w-8 text-right">{Math.round((selectedObject.opacity ?? 1) * 100)}%</span>
                  </div>
                </div>
              )}

              {isAR && selectedId && (
                <button 
                  onClick={() => {
                    const obj = exportGroupRef.current?.getObjectByName(selectedId);
                    if (obj) {
                      obj.position.copy(reticlePosRef.current);
                      setObjects(prev => prev.map(o => o.id === selectedId ? { ...o, position: [reticlePosRef.current.x, reticlePosRef.current.y, reticlePosRef.current.z] } : o));
                    }
                  }}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-500 rounded-xl transition-colors text-sm font-bold mb-4"
                >
                  <Move className="w-4 h-4" /> Move to Reticle
                </button>
              )}

              {isImportedSelected && (
                <div className="mb-6 text-sm text-zinc-400 italic">
                  Imported 3D Model selected. Transform tools are available.
                </div>
              )}

              <button 
                onClick={deleteSelected}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-red-500/10 hover:bg-red-500/20 text-red-500 rounded-xl transition-colors text-sm font-bold"
              >
                <Trash2 className="w-4 h-4" /> Delete Object
              </button>
            </div>
          )}
        </div>

        {/* 3D Canvas */}
        <Canvas 
          shadows
          camera={{ position: [5, 5, 5], fov: 50 }} 
          onPointerMissed={() => setSelectedId(null)}
        >
          <XR store={store}>
            <ARInteractionHandler selectedId={selectedId} exportGroupRef={exportGroupRef} setObjects={setObjects} isAR={isAR} />
            <SceneBackground />
            <ambientLight intensity={0.5} />
            <directionalLight position={[10, 10, 5]} intensity={1} castShadow />
            <OptionalAsset>
              <Suspense fallback={null}>
                <Environment preset="city" />
              </Suspense>
            </OptionalAsset>
            
            <EnvironmentElements />

            <Reticle onUpdatePosition={(pos) => {
              reticlePosRef.current.copy(pos);
            }} />

            <group ref={exportGroupRef}>
              {objects.map((obj) => (
                <mesh
                  key={obj.id}
                  name={obj.id}
                  position={obj.position}
                  rotation={obj.rotation}
                  scale={obj.scale}
                  onClick={(e) => { e.stopPropagation(); setSelectedId(obj.id); }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedId(obj.id);
                  }}
                  castShadow
                  receiveShadow
                >
                  {obj.type === 'cuboid' && <boxGeometry args={[1, 1, 1]} />}
                  {obj.type === 'sphere' && <sphereGeometry args={[0.6, 32, 32]} />}
                  {obj.type === 'prism' && <cylinderGeometry args={[0.6, 0.6, 1, 3]} />}
                  {obj.type === 'pyramid' && <cylinderGeometry args={[0, 0.7, 1, 4]} />}
                  <meshStandardMaterial
                    color={obj.color}
                    roughness={0.2}
                    metalness={0.1}
                    transparent={(obj.opacity ?? 1) < 1}
                    depthWrite={(obj.opacity ?? 1) >= 1}
                    opacity={obj.opacity ?? 1}
                  />
                </mesh>
              ))}

              {importedModels.map((model) => (
                <primitive 
                  key={model.id} 
                  object={model.scene} 
                  name={model.id}
                  onClick={(e: any) => { e.stopPropagation(); setSelectedId(model.id); }}
                  onPointerDown={(e: any) => {
                    e.stopPropagation();
                    setSelectedId(model.id);
                  }}
                />
              ))}
            </group>

            {!isAR && (
              <SelectionGizmo
                selectedId={selectedId}
                groupRef={exportGroupRef}
                mode={transformMode}
                sceneKey={[...objects, ...importedModels].map(o => o.id).join(',')}
                onTransformEnd={(obj) => {
                  setObjects(prev => prev.map(o => o.id === obj.name ? {
                    ...o,
                    position: [obj.position.x, obj.position.y, obj.position.z],
                    rotation: [obj.rotation.x, obj.rotation.y, obj.rotation.z],
                    scale: [obj.scale.x, obj.scale.y, obj.scale.z]
                  } : o));
                }}
              />
            )}

            <OrbitControls makeDefault enabled={!isAR} />
          </XR>
        </Canvas>
      </div>
    </div>
  );
}

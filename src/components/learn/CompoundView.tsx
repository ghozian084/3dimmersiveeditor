import React, { useEffect, useMemo } from 'react';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import { partDef, partFootprint, overlapArea, footprintArea, type Footprint, type Part } from './compound';
import type { V3 } from './shapes';

function footprintWidth(f: Footprint) {
  if (!f) return 0;
  return f.kind === 'rect' ? Math.max(f.w, f.d) : 2 * f.r;
}

function footprintOutline(f: Footprint, y: number): V3[] {
  if (!f) return [];
  if (f.kind === 'rect') {
    const x = f.w / 2;
    const z = f.d / 2;
    return [[-x, y, -z], [x, y, -z], [x, y, z], [-x, y, z], [-x, y, -z]];
  }
  return Array.from({ length: 65 }, (_, i) => {
    const a = (i / 64) * Math.PI * 2;
    return [Math.cos(a) * f.r, y, Math.sin(a) * f.r] as V3;
  });
}

function PartMesh({ part, y }: { part: Part; y: number }) {
  const def = partDef(part.type);
  const h = def.height(part.params);
  const geometries = useMemo(() => {
    return def.geometries(part.params).map((g) => (part.flipped ? g.rotateX(Math.PI).translate(0, h, 0) : g));
  }, [def, part.params, part.flipped, h]);
  const edgePoints = useMemo(() => {
    const pts: V3[] = [];
    for (const g of geometries) {
      const edges = new THREE.EdgesGeometry(g, def.flat ? 1 : 40);
      const arr = edges.attributes.position.array as ArrayLike<number>;
      for (let i = 0; i < arr.length; i += 3) pts.push([arr[i], arr[i + 1], arr[i + 2]]);
      edges.dispose();
    }
    return pts;
  }, [geometries, def.flat]);
  useEffect(() => () => geometries.forEach((g) => g.dispose()), [geometries]);

  const edgeColor = '#' + new THREE.Color(def.color).multiplyScalar(0.35).getHexString();

  return (
    <group position={[0, y, 0]}>
      {geometries.map((g, i) => (
        <mesh key={i} geometry={g} renderOrder={1}>
          <meshStandardMaterial
            color={def.color}
            roughness={0.55}
            flatShading={def.flat}
            transparent
            opacity={0.9}
            side={THREE.DoubleSide}
            polygonOffset
            polygonOffsetFactor={1}
            polygonOffsetUnits={1}
          />
        </mesh>
      ))}
      {edgePoints.length > 0 && <Line points={edgePoints} segments color={edgeColor} lineWidth={2} transparent renderOrder={2} />}
    </group>
  );
}

/** A filled, flat copy of a footprint, used to show the touching faces once the parts are pulled apart. */
function FootprintFill({ f, y }: { f: Footprint; y: number }) {
  if (!f) return null;
  return (
    <mesh position={[0, y, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}>
      {f.kind === 'rect' ? <planeGeometry args={[f.w, f.d]} /> : <circleGeometry args={[f.r, 64]} />}
      <meshBasicMaterial color="#facc15" transparent opacity={0.45} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  );
}

/**
 * Parts stacked bottom to top, centred, scaled to fit; touching faces are outlined.
 * `explode` (0..1) pulls the parts apart so the touching faces become visible on both parts.
 */
export default function CompoundView({
  parts,
  fitSize,
  showLabels,
  explode = 0,
}: {
  parts: Part[];
  fitSize: number;
  showLabels: boolean;
  explode?: number;
}) {
  const layout = useMemo(() => {
    let y = 0;
    let width = 0;
    const placed = parts.map((part, i) => {
      const def = partDef(part.type);
      const h = def.height(part.params);
      const fp = partFootprint(part);
      const w = Math.max(footprintWidth(fp.bottom), footprintWidth(fp.top), def.id === 'prismaAtap' ? Math.max(part.params.a, part.params.p) : 0);
      width = Math.max(width, w);
      const item = { part, y, h, w, index: i };
      y += h;
      return item;
    });
    const joins = placed.slice(1).flatMap((item, i) => {
      const top = partFootprint(parts[i]).top;
      const bottom = partFootprint(item.part).bottom;
      if (overlapArea(top, bottom) <= 0) return [];
      // Outline the smaller of the two touching faces.
      const smaller = footprintArea(top) <= footprintArea(bottom) ? top : bottom;
      return [{ upper: i + 1, y: item.y, face: smaller }];
    });
    return { placed, joins, height: y, width };
  }, [parts]);

  if (parts.length === 0) return null;
  const gap = explode * Math.max(layout.height, layout.width) * 0.3;
  const totalHeight = layout.height + gap * (parts.length - 1);
  const scale = fitSize / Math.max(totalHeight, layout.width, 1);
  const separated = explode > 0.05;

  return (
    <group scale={scale}>
      <group position={[0, -totalHeight / 2, 0]}>
        {layout.placed.map((item) => (
          <PartMesh key={item.part.uid} part={item.part} y={item.y + item.index * gap} />
        ))}
        {layout.joins.map((j) => {
          // Before separating: one outline at the join. After: the face on top of the lower part and under the upper part.
          const ys = separated ? [j.y + (j.upper - 1) * gap, j.y + j.upper * gap] : [j.y];
          return ys.map((y, k) => (
            <group key={`${j.upper}-${k}`}>
              <Line
                points={footprintOutline(j.face, y)}
                color="#facc15"
                lineWidth={3}
                dashed={!separated}
                dashSize={0.3}
                gapSize={0.15}
                transparent
                depthTest={false}
                renderOrder={3}
              />
              {separated && <FootprintFill f={j.face} y={y} />}
            </group>
          ));
        })}
        {showLabels &&
          layout.placed.map((item) => (
            <Html
              key={item.part.uid}
              position={[item.w / 2 + 0.4 / scale, item.y + item.index * gap + item.h / 2, 0]}
              center
              zIndexRange={[20, 0]}
              style={{ pointerEvents: 'none' }}
            >
              <div
                className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-slate-900 shadow"
                style={{ backgroundColor: partDef(item.part.type).color }}
              >
                {item.index + 1}
              </div>
            </Html>
          ))}
      </group>
    </group>
  );
}

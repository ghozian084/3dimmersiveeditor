import React, { useEffect, useLayoutEffect, useMemo } from 'react';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { NetDef } from './nets';
import type { V3 } from './shapes';

function boundsAt(net: NetDef, p: number) {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const piece of net.pieces) {
    const arr = piece.positions(p);
    for (let i = 0; i < arr.length; i += 3) box.expandByPoint(v.set(arr[i], arr[i + 1], arr[i + 2]));
  }
  const size = box.getSize(new THREE.Vector3());
  return { center: box.getCenter(new THREE.Vector3()), maxDim: Math.max(size.x, size.y, size.z) || 1 };
}

/**
 * Draws a shape part-way between solid (p = 0) and flat net (p = 1).
 * As it opens, the net turns to face the camera and is re-centred and re-scaled to fit.
 */
export default function NetView({
  net,
  color,
  p,
  showLabels,
  fitSize,
}: {
  net: NetDef;
  color: string;
  p: number;
  showLabels: boolean;
  fitSize: number;
}) {
  const geometries = useMemo(() => net.pieces.map(() => new THREE.BufferGeometry()), [net]);
  useEffect(() => () => geometries.forEach((g) => g.dispose()), [geometries]);

  const { start, end, turn } = useMemo(() => {
    const turnTo = new THREE.Quaternion().setFromUnitVectors(net.normal.clone().normalize(), new THREE.Vector3(0, 0, 1));
    return { start: boundsAt(net, 0), end: boundsAt(net, 1), turn: turnTo };
  }, [net]);

  useLayoutEffect(() => {
    geometries.forEach((g, i) => {
      g.setAttribute('position', new THREE.BufferAttribute(net.pieces[i].positions(p), 3));
      g.computeVertexNormals();
      g.computeBoundingSphere();
    });
  }, [geometries, net, p]);

  const outline = useMemo(() => net.pieces.flatMap((piece) => piece.outline(p)), [net, p]);
  const colors = useMemo(
    () => net.pieces.map((piece) => '#' + new THREE.Color(color).offsetHSL(0, 0, piece.shade).getHexString()),
    [net, color]
  );
  const edgeColor = useMemo(() => '#' + new THREE.Color(color).multiplyScalar(0.35).getHexString(), [color]);

  const quaternion = useMemo(() => new THREE.Quaternion().slerp(turn, p), [turn, p]);
  const scale = THREE.MathUtils.lerp(fitSize / start.maxDim, (fitSize * 1.4) / end.maxDim, p);
  const center = start.center.clone().lerp(end.center, p);

  return (
    <group quaternion={quaternion}>
      <group scale={scale}>
        <group position={center.clone().negate()}>
          {geometries.map((g, i) => (
            <mesh key={i} geometry={g} renderOrder={1}>
              <meshStandardMaterial
                color={colors[i]}
                roughness={0.6}
                side={THREE.DoubleSide}
                transparent
                opacity={0.95}
                polygonOffset
                polygonOffsetFactor={1}
                polygonOffsetUnits={1}
              />
            </mesh>
          ))}
          {outline.length > 0 && (
            <Line points={outline as V3[]} segments color={edgeColor} lineWidth={2} transparent renderOrder={2} />
          )}
          {showLabels &&
            p > 0.97 &&
            net.pieces.map((piece, i) => (
              <Html key={i} position={piece.labelPos} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
                <div className="px-1.5 py-0.5 rounded bg-white/90 text-slate-900 text-[11px] font-semibold whitespace-nowrap shadow">
                  {piece.label}
                </div>
              </Html>
            ))}
        </group>
      </group>
    </group>
  );
}

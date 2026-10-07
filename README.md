# Alhazed 3D Immersive Lab

A browser-based 3D editor with WebXR AR support, built with React, React Three Fiber and `@react-three/xr`.

View the app in AI Studio: https://ai.studio/apps/3c13c706-78ee-4689-a104-3532c4cae0a4

## Features

- Add primitive shapes (cuboid, sphere, prism, pyramid) and edit their shape, color and opacity
- Move, rotate and scale objects with a transform gizmo
- Import `.glb` models (or `.gltf` with embedded resources) and export the scene as `scene.glb`
- AR mode (WebXR `immersive-ar`) with hit-test reticle placement, one-finger drag and pinch-to-scale

## Run locally

**Prerequisites:** Node.js

1. Install dependencies: `npm install`
2. Start the dev server: `npm run dev` (http://localhost:3000)
3. Typecheck: `npm run lint` · Production build: `npm run build`

AR requires a WebXR-capable browser (e.g. Chrome on Android with ARCore) and a secure context (HTTPS or `localhost`).

## Firestore

`firestore.rules` holds the security rules for the Firebase project. Admin access comes from an `admin` custom claim,
the verified bootstrap email, or a `role: 'admin'` field on `/users/{uid}` that only existing admins can set.

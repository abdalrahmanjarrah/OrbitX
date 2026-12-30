import { Suspense, useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";

const MODEL_URL = `${import.meta.env.BASE_URL}models/treasure-chest.glb`;
// The lid is a separate mesh with no pivot transform; hinge it along its
// back-top edge so rotation.x opens it backwards like a real chest.
const HINGE_Y = 0.5;
const HINGE_Z = -0.4;
// The source mesh is authored slightly ajar (front rim raised ~0.34 rad), so
// "closed" means rotating the lid down by that much from its baked pose.
const LID_CLOSED_ANGLE = 0.34;
const LID_OPEN_ANGLE = LID_CLOSED_ANGLE - 1.9;

function ChestModel({ ready, opening }: { ready: boolean; opening: boolean }) {
  const { scene } = useGLTF(MODEL_URL);
  const groupRef = useRef<THREE.Group>(null!);
  const lidRef = useRef<THREE.Group>(null!);

  const { body, lid } = useMemo(() => {
    const clone = scene.clone(true);
    let foundBody: THREE.Object3D | undefined;
    let foundLid: THREE.Object3D | undefined;
    clone.traverse((obj) => {
      if (obj.name === "tripo_part_2") foundBody = obj;
      if (obj.name === "tripo_part_0") foundLid = obj;
    });
    return { body: foundBody, lid: foundLid };
  }, [scene]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const group = groupRef.current;
    if (!group) return;
    const step = 1 / 60;

    if (lidRef.current) {
      const target = opening
        ? LID_OPEN_ANGLE
        : ready
          ? LID_CLOSED_ANGLE - 0.05 + Math.sin(t * 34) * 0.035
          : LID_CLOSED_ANGLE;
      lidRef.current.rotation.x = THREE.MathUtils.damp(
        lidRef.current.rotation.x,
        target,
        opening ? 5 : 18,
        step,
      );
    }

    if (opening) {
      group.rotation.z = THREE.MathUtils.damp(group.rotation.z, 0, 10, step);
      group.rotation.y = THREE.MathUtils.damp(group.rotation.y, 0, 10, step);
      group.position.x = THREE.MathUtils.damp(group.position.x, 0, 10, step);
      group.position.y = THREE.MathUtils.damp(group.position.y, -0.5, 10, step);
    } else if (ready) {
      // Shake until the user opens it: jitter + tilt rattling.
      group.rotation.z = Math.sin(t * 26) * 0.055;
      group.rotation.y = THREE.MathUtils.damp(group.rotation.y, 0.18, 6, step);
      group.position.x = Math.sin(t * 31) * 0.018;
      group.position.y = -0.5 + Math.abs(Math.sin(t * 17)) * 0.015;
    } else {
      group.rotation.z = THREE.MathUtils.damp(group.rotation.z, 0, 6, step);
      group.rotation.y = Math.sin(t * 0.6) * 0.14;
      group.position.x = THREE.MathUtils.damp(group.position.x, 0, 6, step);
      group.position.y = -0.5 + Math.sin(t * 1.5) * 0.02;
    }
  });

  if (!body || !lid) return null;

  return (
    <group ref={groupRef} position={[0, -0.5, 0]}>
      <primitive object={body} />
      <group ref={lidRef} position={[0, HINGE_Y, HINGE_Z]}>
        <primitive object={lid} position={[0, -HINGE_Y, -HINGE_Z]} />
      </group>
    </group>
  );
}

export function TreasureChest3D({ ready, opening }: { ready: boolean; opening: boolean }) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ position: [0, 0.55, 2.7], fov: 34 }}
      gl={{ antialias: true, alpha: true }}
      style={{ background: "transparent" }}
    >
      <ambientLight intensity={0.35} />
      <directionalLight position={[2.5, 3.5, 2.5]} intensity={0.95} />
      <pointLight position={[-2.2, 1.2, 1.6]} intensity={3} color="#f59e0b" />
      <Suspense fallback={null}>
        <ChestModel ready={ready} opening={opening} />
      </Suspense>
    </Canvas>
  );
}

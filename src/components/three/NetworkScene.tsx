import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { MotionValue } from 'motion/react';
import * as THREE from 'three';

const TEAL = new THREE.Color('#05a7c2');
const RED = new THREE.Color('#c0392b');
const WHITE = new THREE.Color('#e6fbff');

const NODE_COUNT = 150;
const RADIUS = 3.2;
const MAX_LINKS = 3;
const LINK_DISTANCE = 1.35;
const PACKET_COUNT = 36;

// Shared glowing-point shader used by nodes and travelling data packets.
const pointVertex = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uPulse;
  varying vec3 vColor;
  varying float vDepth;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float pulse = 1.0 - uPulse + uPulse * (0.5 + 0.5 * sin(uTime * 1.6 + aPhase));
    gl_PointSize = aSize * pulse * uPixelRatio * (22.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
    vColor = aColor;
    // Nodes on the far side of the sphere fade back.
    vDepth = 1.0 - clamp((-mv.z - 6.0) / 7.0, 0.0, 0.8);
  }
`;

const pointFragment = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vDepth;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float glow = smoothstep(0.5, 0.0, d);
    float core = smoothstep(0.18, 0.0, d);
    float a = (glow * glow * 0.85 + core) * vDepth * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

function createPointMaterial(pixelRatio: number, pulse: number) {
  return new THREE.ShaderMaterial({
    vertexShader: pointVertex,
    fragmentShader: pointFragment,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uPulse: { value: pulse },
      uOpacity: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Deterministic pseudo-random so the layout is identical on every load. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildNetwork() {
  const rand = mulberry32(42);
  const nodes: THREE.Vector3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));

  // Fibonacci sphere with jitter: an even "globe" that still feels organic.
  for (let i = 0; i < NODE_COUNT; i++) {
    const y = 1 - (i / (NODE_COUNT - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const theta = golden * i;
    const jitter = 0.86 + rand() * 0.22;
    nodes.push(
      new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r)
        .multiplyScalar(RADIUS * jitter)
        .add(new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(0.25)),
    );
  }

  // Connect each node to its nearest neighbours.
  const edgeSet = new Set<string>();
  const edges: [number, number][] = [];
  nodes.forEach((a, i) => {
    nodes
      .map((b, j) => ({ j, d: a.distanceTo(b) }))
      .filter(({ j, d }) => j !== i && d < LINK_DISTANCE)
      .sort((x, y) => x.d - y.d)
      .slice(0, MAX_LINKS)
      .forEach(({ j }) => {
        const key = i < j ? `${i}-${j}` : `${j}-${i}`;
        if (!edgeSet.has(key)) {
          edgeSet.add(key);
          edges.push([i, j]);
        }
      });
  });

  // Node attributes.
  const positions = new Float32Array(NODE_COUNT * 3);
  const colors = new Float32Array(NODE_COUNT * 3);
  const sizes = new Float32Array(NODE_COUNT);
  const phases = new Float32Array(NODE_COUNT);
  nodes.forEach((n, i) => {
    n.toArray(positions, i * 3);
    const hub = rand() < 0.08;
    const accent = !hub && rand() < 0.07;
    (accent ? RED : hub ? WHITE : TEAL).toArray(colors, i * 3);
    sizes[i] = hub ? 7 + rand() * 3 : 3 + rand() * 2.5;
    phases[i] = rand() * Math.PI * 2;
  });

  // Line attributes: shorter links glow brighter (additive blending).
  const linePositions = new Float32Array(edges.length * 6);
  const lineColors = new Float32Array(edges.length * 6);
  edges.forEach(([a, b], k) => {
    nodes[a].toArray(linePositions, k * 6);
    nodes[b].toArray(linePositions, k * 6 + 3);
    const strength = 0.12 + 0.28 * (1 - nodes[a].distanceTo(nodes[b]) / LINK_DISTANCE);
    const c = TEAL.clone().multiplyScalar(strength);
    c.toArray(lineColors, k * 6);
    c.toArray(lineColors, k * 6 + 3);
  });

  const neighbours: number[][] = nodes.map(() => []);
  edges.forEach(([a, b]) => {
    neighbours[a].push(b);
    neighbours[b].push(a);
  });

  return { nodes, edges, neighbours, positions, colors, sizes, phases, linePositions, lineColors, rand };
}

function ring(radius: number, segments = 160) {
  const pts = new Float32Array(segments * 3);
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2;
    pts[i * 3] = Math.cos(t) * radius;
    pts[i * 3 + 2] = Math.sin(t) * radius;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
  return geo;
}

interface NetworkProps {
  progress?: MotionValue<number>;
  reducedMotion: boolean;
  pointer: React.RefObject<{ x: number; y: number }>;
}

function Network({ progress, reducedMotion, pointer }: NetworkProps) {
  const outer = useRef<THREE.Group>(null);
  const spin = useRef<THREE.Group>(null);
  const { size, viewport, gl, camera } = useThree();

  const data = useMemo(buildNetwork, []);

  const nodeMaterial = useMemo(
    () => createPointMaterial(gl.getPixelRatio(), reducedMotion ? 0 : 0.45),
    [gl, reducedMotion],
  );
  const packetMaterial = useMemo(() => createPointMaterial(gl.getPixelRatio(), 0), [gl]);
  const lineMaterial = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );
  const ringMaterial = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        color: TEAL,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );
  const rings = useMemo(() => [ring(RADIUS * 1.32), ring(RADIUS * 1.12)], []);

  // Data packets travelling along random links.
  const packets = useMemo(() => {
    const { rand, edges } = data;
    const state = Array.from({ length: PACKET_COUNT }, () => {
      const [from, to] = edges[Math.floor(rand() * edges.length)];
      return { from, to, t: rand(), speed: 0.25 + rand() * 0.45 };
    });
    const positions = new Float32Array(PACKET_COUNT * 3);
    const colors = new Float32Array(PACKET_COUNT * 3);
    const sizes = new Float32Array(PACKET_COUNT).fill(5.5);
    const phases = new Float32Array(PACKET_COUNT);
    for (let i = 0; i < PACKET_COUNT; i++) WHITE.toArray(colors, i * 3);
    return { state, positions, colors, sizes, phases };
  }, [data]);
  const packetPositions = useRef<THREE.BufferAttribute>(null);

  useEffect(
    () => () => {
      nodeMaterial.dispose();
      packetMaterial.dispose();
      lineMaterial.dispose();
      ringMaterial.dispose();
      rings.forEach((r) => r.dispose());
    },
    [nodeMaterial, packetMaterial, lineMaterial, ringMaterial, rings],
  );

  const tmp = useMemo(() => new THREE.Vector3(), []);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const p = progress?.get() ?? 0;

    // Sit to the right of the headline on wide screens, centred behind it on mobile.
    const wide = size.width >= 1024;
    const targetX = wide ? viewport.width * 0.2 : 0;
    const targetY = wide ? 0 : viewport.height * 0.12;
    const scale = wide ? 1 : Math.min(1, viewport.width / 7.5);

    if (outer.current) {
      const g = outer.current;
      g.position.x = targetX;
      g.position.y = THREE.MathUtils.lerp(g.position.y, targetY + p * 1.2, 0.1);
      g.scale.setScalar(scale);

      if (!reducedMotion) {
        const px = pointer.current?.x ?? 0;
        const py = pointer.current?.y ?? 0;
        g.rotation.x = THREE.MathUtils.damp(g.rotation.x, 0.25 + py * 0.35, 3, dt);
        g.rotation.y = THREE.MathUtils.damp(g.rotation.y, px * 0.55, 3, dt);
      } else {
        g.rotation.set(0.25, 0, 0);
      }
    }

    if (spin.current && !reducedMotion) spin.current.rotation.y += dt * 0.07;

    // Scroll: camera pulls back as the hero leaves the viewport.
    camera.position.z = 9 + p * 4;

    const opacity = 1 - p * 0.85;
    nodeMaterial.uniforms.uTime.value = t;
    nodeMaterial.uniforms.uOpacity.value = opacity;
    packetMaterial.uniforms.uOpacity.value = opacity;
    lineMaterial.opacity = opacity;
    ringMaterial.opacity = 0.14 * opacity;

    if (!reducedMotion && packetPositions.current) {
      const { nodes, neighbours, rand } = data;
      packets.state.forEach((pk, i) => {
        pk.t += dt * pk.speed;
        if (pk.t >= 1) {
          // Hop onto another link from the node just reached (avoid bouncing straight back).
          const options = neighbours[pk.to].filter((n) => n !== pk.from);
          const choices = options.length ? options : neighbours[pk.to];
          pk.from = pk.to;
          pk.to = choices[Math.floor(rand() * choices.length)];
          pk.t = 0;
        }
        tmp.lerpVectors(nodes[pk.from], nodes[pk.to], pk.t).toArray(packets.positions, i * 3);
      });
      packetPositions.current.needsUpdate = true;
    }
  });

  return (
    <group ref={outer}>
      <group rotation={[0.35, 0, 0.2]}>
        {rings.map((geo, i) => (
          <lineLoop key={i} geometry={geo} material={ringMaterial} rotation={[i * 0.9, 0, i * 0.5]} />
        ))}
      </group>
      <group ref={spin}>
        <lineSegments material={lineMaterial}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[data.linePositions, 3]} />
            <bufferAttribute attach="attributes-color" args={[data.lineColors, 3]} />
          </bufferGeometry>
        </lineSegments>
        <points material={nodeMaterial}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[data.positions, 3]} />
            <bufferAttribute attach="attributes-aColor" args={[data.colors, 3]} />
            <bufferAttribute attach="attributes-aSize" args={[data.sizes, 1]} />
            <bufferAttribute attach="attributes-aPhase" args={[data.phases, 1]} />
          </bufferGeometry>
        </points>
        {!reducedMotion && (
          <points material={packetMaterial} frustumCulled={false}>
            <bufferGeometry>
              <bufferAttribute
                ref={packetPositions}
                attach="attributes-position"
                args={[packets.positions, 3]}
                usage={THREE.DynamicDrawUsage}
              />
              <bufferAttribute attach="attributes-aColor" args={[packets.colors, 3]} />
              <bufferAttribute attach="attributes-aSize" args={[packets.sizes, 1]} />
              <bufferAttribute attach="attributes-aPhase" args={[packets.phases, 1]} />
            </bufferGeometry>
          </points>
        )}
      </group>
    </group>
  );
}

interface NetworkSceneProps {
  progress?: MotionValue<number>;
  reducedMotion: boolean;
  active: boolean;
  onReady?: () => void;
}

export default function NetworkScene({ progress, reducedMotion, active, onReady }: NetworkSceneProps) {
  // Pointer position in -1..1, tracked on window because the canvas sits behind the content.
  const pointer = useRef({ x: 0, y: 0 });
  useEffect(() => {
    if (reducedMotion) return;
    const onMove = (e: PointerEvent) => {
      pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [reducedMotion]);

  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ position: [0, 0, 9], fov: 50 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      frameloop={!active ? 'never' : reducedMotion ? 'demand' : 'always'}
      onCreated={() => onReady?.()}
      aria-hidden
    >
      <Network progress={progress} reducedMotion={reducedMotion} pointer={pointer} />
    </Canvas>
  );
}

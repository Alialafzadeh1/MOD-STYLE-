import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ChevronDown, ChevronUp, Maximize2, Minimize2, RotateCcw } from 'lucide-react';

type CameraPreset = 'hero' | 'chair' | 'crown' | 'tools';
type GoldFinish = 'classic' | 'champagne' | 'bronze';

interface BarberScene3DProps {
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onBookChair?: () => void;
}

const CAMERA_PRESETS: Record<
  CameraPreset,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  hero: { label: 'نمای سالن', pos: [0, 2.35, 5.4], target: [0, 1.05, 0] },
  chair: { label: 'صندلی VIP', pos: [-1.85, 1.75, 2.75], target: [-0.95, 0.95, 0] },
  crown: { label: 'تاج مد استایل', pos: [1.15, 2.0, 2.4], target: [1.25, 1.45, -0.3] },
  tools: { label: 'ابزار طلایی', pos: [2.25, 1.55, 2.35], target: [1.45, 0.72, 0.6] },
};

const FINISH_CONFIG: Record<
  GoldFinish,
  { label: string; color: number; roughness: number; swatch: string }
> = {
  classic: { label: 'طلای کلاسیک', color: 0xd6a53b, roughness: 0.2, swatch: '#D6A53B' },
  champagne: { label: 'شامپاینی مات', color: 0xebd18e, roughness: 0.34, swatch: '#EBD18E' },
  bronze: { label: 'برنز تیره', color: 0x9c6e26, roughness: 0.26, swatch: '#9C6E26' },
};

// Pre-allocated reusable scratch math objects (zero GC inside tick loop)
const _mat4 = new THREE.Matrix4();
const _vec3 = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _camGoal = new THREE.Vector3();
const _targetGoal = new THREE.Vector3();

function createMarbleFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#090909';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle dark tile grid
  ctx.strokeStyle = 'rgba(214, 165, 59, 0.14)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= 512; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Organic delicate gold-vein marble streaks
  for (let v = 0; v < 14; v++) {
    ctx.beginPath();
    let x = (v * 73) % 512;
    let y = (v * 131) % 512;
    ctx.moveTo(x, y);
    ctx.strokeStyle =
      v % 3 === 0 ? 'rgba(214, 165, 59, 0.11)' : 'rgba(245, 241, 232, 0.04)';
    ctx.lineWidth = v % 3 === 0 ? 1.1 : 0.8;
    for (let s = 0; s < 10; s++) {
      x += Math.sin(v * 1.7 + s * 0.9) * 34 + 14;
      y += Math.cos(v * 1.3 + s * 0.6) * 28 + 10;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

function createBarberPoleTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(0, 0, 256, 512);

  // Diagonal luxury black, ivory, and metallic gold helix stripes
  ctx.save();
  for (let i = -512; i < 1024; i += 96) {
    ctx.fillStyle = '#D6A53B';
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 34, 0);
    ctx.lineTo(i + 34 + 256, 512);
    ctx.lineTo(i + 256, 512);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#F5F1E8';
    ctx.beginPath();
    ctx.moveTo(i + 48, 0);
    ctx.lineTo(i + 62, 0);
    ctx.lineTo(i + 62 + 256, 512);
    ctx.lineTo(i + 48 + 256, 512);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 122);
  grad.addColorStop(0, 'rgba(0,0,0,0.72)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.32)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}

/**
 * Composite 11-part procedural luxury barber chair pivoted flush at y = 0.
 */
function buildBarberChair(
  goldMat: THREE.MeshPhysicalMaterial,
  leatherMat: THREE.MeshStandardMaterial,
  chromeMat: THREE.MeshStandardMaterial,
): THREE.Group {
  const group = new THREE.Group();

  // 1. Stepped heavy hydraulic base disc (LatheGeometry)
  const basePts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.56, 0.0),
    new THREE.Vector2(0.56, 0.045),
    new THREE.Vector2(0.46, 0.085),
    new THREE.Vector2(0.22, 0.11),
    new THREE.Vector2(0.14, 0.14),
    new THREE.Vector2(0.0, 0.14),
  ];
  const baseMesh = new THREE.Mesh(new THREE.LatheGeometry(basePts, 48), goldMat);
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  group.add(baseMesh);

  // 2. Hydraulic telescoping column
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.42, 32), chromeMat);
  col.position.y = 0.34;
  col.castShadow = true;
  group.add(col);

  // 3. Hydraulic foot pump lever (TubeGeometry)
  const pedalCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.24, -0.1),
    new THREE.Vector3(0, 0.2, -0.45),
    new THREE.Vector3(0.26, 0.2, -0.52),
  ]);
  const pedal = new THREE.Mesh(new THREE.TubeGeometry(pedalCurve, 20, 0.018, 12, false), goldMat);
  group.add(pedal);

  // Upper swivel carriage
  const upper = new THREE.Group();
  upper.position.y = 0.56;
  group.add(upper);

  // 4. Gold under-seat chassis frame
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.07, 0.76), goldMat);
  chassis.castShadow = true;
  upper.add(chassis);

  // 5. Quilted black leather seat cushion (beveled)
  const seatShape = new THREE.Shape();
  seatShape.moveTo(-0.36, -0.32);
  seatShape.lineTo(0.36, -0.32);
  seatShape.quadraticCurveTo(0.4, -0.32, 0.4, -0.26);
  seatShape.lineTo(0.4, 0.28);
  seatShape.quadraticCurveTo(0.4, 0.34, 0.32, 0.34);
  seatShape.lineTo(-0.32, 0.34);
  seatShape.quadraticCurveTo(-0.4, 0.34, -0.4, 0.28);
  seatShape.lineTo(-0.4, -0.26);
  seatShape.quadraticCurveTo(-0.4, -0.32, -0.36, -0.32);
  const seatGeo = new THREE.ExtrudeGeometry(seatShape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.025,
    bevelSegments: 4,
  });
  seatGeo.rotateX(Math.PI / 2);
  const seat = new THREE.Mesh(seatGeo, leatherMat);
  seat.position.y = 0.19;
  seat.castShadow = true;
  seat.receiveShadow = true;
  upper.add(seat);

  // 6. Sculpted reclining backrest leather + gold rear trim
  const backGroup = new THREE.Group();
  backGroup.position.set(0, 0.16, -0.33);
  backGroup.rotation.x = -0.18;
  upper.add(backGroup);

  const backFrame = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.72, 0.06), goldMat);
  backFrame.position.set(0, 0.36, -0.05);
  backFrame.castShadow = true;
  backGroup.add(backFrame);

  const backCushion = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.66, 0.13), leatherMat);
  backCushion.position.set(0, 0.36, 0.03);
  backCushion.castShadow = true;
  backGroup.add(backCushion);

  // 7. Adjustable headrest rod & rounded bolster
  const headRod = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.22, 16), chromeMat);
  headRod.position.set(0, 0.78, -0.02);
  backGroup.add(headRod);

  const headrest = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.26, 8, 20), leatherMat);
  headrest.rotation.z = Math.PI / 2;
  headrest.position.set(0, 0.92, 0.01);
  headrest.castShadow = true;
  backGroup.add(headrest);

  // 8 & 9. Sculpted brushed-gold armrests with leather top pads
  for (const side of [-1, 1]) {
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.43, 0.04, 0.26),
      new THREE.Vector3(side * 0.46, 0.32, 0.28),
      new THREE.Vector3(side * 0.46, 0.34, -0.28),
      new THREE.Vector3(side * 0.42, 0.08, -0.32),
    ]);
    const armFrame = new THREE.Mesh(
      new THREE.TubeGeometry(armCurve, 24, 0.028, 12, false),
      goldMat,
    );
    armFrame.castShadow = true;
    upper.add(armFrame);

    const armPad = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.055, 0.56), leatherMat);
    armPad.position.set(side * 0.46, 0.37, 0.0);
    armPad.castShadow = true;
    upper.add(armPad);
  }

  // 10. Calf rest cushion
  const calf = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.22, 0.08), leatherMat);
  calf.position.set(0, -0.1, 0.41);
  calf.rotation.x = 0.28;
  upper.add(calf);

  // 11. Extended embossed gold footrest with twin support bars
  for (const side of [-1, 1]) {
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.46, 12), goldMat);
    strut.position.set(side * 0.24, -0.24, 0.47);
    strut.rotation.x = 0.6;
    upper.add(strut);
  }
  const footPlate = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.032, 0.24), goldMat);
  footPlate.position.set(0, -0.39, 0.62);
  footPlate.castShadow = true;
  upper.add(footPlate);

  return group;
}

/**
 * Composite 10-part procedural Royal MOD STYLE Crown on an obsidian pedestal.
 */
function buildCrownPedestal(
  goldMat: THREE.MeshPhysicalMaterial,
  velvetMat: THREE.MeshStandardMaterial,
  obsidianMat: THREE.MeshStandardMaterial,
): { group: THREE.Group; crown: THREE.Group } {
  const group = new THREE.Group();

  // Stepped obsidian display pedestal (flush at y = 0)
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.14, 32), obsidianMat);
  plinth.position.y = 0.07;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  const collarBottom = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.018, 12, 48), goldMat);
  collarBottom.rotation.x = Math.PI / 2;
  collarBottom.position.y = 0.14;
  group.add(collarBottom);

  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.92, 24), obsidianMat);
  pillar.position.y = 0.6;
  pillar.castShadow = true;
  pillar.receiveShadow = true;
  group.add(pillar);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.33, 0.09, 32), obsidianMat);
  cap.position.y = 1.1;
  cap.castShadow = true;
  group.add(cap);

  const capRing = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.016, 12, 48), goldMat);
  capRing.rotation.x = Math.PI / 2;
  capRing.position.y = 1.14;
  group.add(capRing);

  // Floating/rotating Royal Crown assembly
  const crown = new THREE.Group();
  crown.position.y = 1.38;
  group.add(crown);

  // Lower crown band (LatheGeometry)
  const bandPts = [
    new THREE.Vector2(0.26, 0.0),
    new THREE.Vector2(0.29, 0.015),
    new THREE.Vector2(0.29, 0.095),
    new THREE.Vector2(0.31, 0.12),
    new THREE.Vector2(0.26, 0.12),
    new THREE.Vector2(0.24, 0.0),
  ];
  const band = new THREE.Mesh(new THREE.LatheGeometry(bandPts, 48), goldMat);
  band.castShadow = true;
  crown.add(band);

  // Dark velvet inner cushion dome
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(0.245, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.52),
    velvetMat,
  );
  dome.position.y = 0.07;
  crown.add(dome);

  // 8 royal spires + finial jewel orbs
  const spireGeo = new THREE.ConeGeometry(0.068, 0.24, 4);
  const orbGeo = new THREE.SphereGeometry(0.026, 14, 14);
  const studGeo = new THREE.OctahedronGeometry(0.02, 0);
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const tall = i % 2 === 0;
    const r = 0.275;

    const spire = new THREE.Mesh(spireGeo, goldMat);
    spire.position.set(Math.cos(angle) * r, tall ? 0.22 : 0.18, Math.sin(angle) * r);
    spire.scale.set(tall ? 1.05 : 0.78, tall ? 1.12 : 0.72, 0.55);
    spire.rotation.y = -angle + Math.PI / 2;
    spire.castShadow = true;
    crown.add(spire);

    const orb = new THREE.Mesh(orbGeo, goldMat);
    orb.position.set(Math.cos(angle) * (r + 0.01), tall ? 0.36 : 0.275, Math.sin(angle) * (r + 0.01));
    orb.scale.setScalar(tall ? 1.0 : 0.76);
    crown.add(orb);

    const stud = new THREE.Mesh(studGeo, goldMat);
    stud.position.set(Math.cos(angle) * 0.298, 0.055, Math.sin(angle) * 0.298);
    crown.add(stud);
  }

  // 4 crossed royal arches + top finial
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI;
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(angle) * 0.26, 0.14, Math.sin(angle) * 0.26),
      new THREE.Vector3(Math.cos(angle) * 0.18, 0.37, Math.sin(angle) * 0.18),
      new THREE.Vector3(0, 0.42, 0),
      new THREE.Vector3(-Math.cos(angle) * 0.18, 0.37, -Math.sin(angle) * 0.18),
      new THREE.Vector3(-Math.cos(angle) * 0.26, 0.14, -Math.sin(angle) * 0.26),
    ]);
    const arch = new THREE.Mesh(new THREE.TubeGeometry(archCurve, 24, 0.013, 8, false), goldMat);
    crown.add(arch);
  }

  const topGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.05, 0), goldMat);
  topGem.position.y = 0.47;
  crown.add(topGem);

  return { group, crown };
}

/**
 * Composite luxury black-and-gold Barber Pole + Grooming Tray & Straight Razor.
 */
function buildBarberPoleAndTools(
  goldMat: THREE.MeshPhysicalMaterial,
  obsidianMat: THREE.MeshStandardMaterial,
  chromeMat: THREE.MeshStandardMaterial,
  poleTex: THREE.CanvasTexture,
  isSoftwareGl: boolean,
): { group: THREE.Group; innerCylinder: THREE.Mesh } {
  const group = new THREE.Group();

  // Floor base for the classic barber pole
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.1, 32), obsidianMat);
  base.position.set(0.35, 0.05, -0.55);
  base.castShadow = true;
  group.add(base);

  const lowerCap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.12, 32), goldMat);
  lowerCap.position.set(0.35, 0.16, -0.55);
  group.add(lowerCap);

  const poleMat = new THREE.MeshStandardMaterial({
    map: poleTex,
    roughness: 0.32,
    metalness: 0.25,
  });
  const innerCylinder = new THREE.Mesh(
    new THREE.CylinderGeometry(0.125, 0.125, 1.38, 36),
    poleMat,
  );
  innerCylinder.position.set(0.35, 0.9, -0.55);
  group.add(innerCylinder);

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.08,
    metalness: 0,
    transmission: isSoftwareGl ? 0 : 0.88,
    transparent: true,
    opacity: isSoftwareGl ? 0.28 : 1,
    ior: 1.52,
    thickness: 0.15,
    depthWrite: false,
  });
  const outerGlass = new THREE.Mesh(
    new THREE.CylinderGeometry(0.155, 0.155, 1.4, 36),
    glassMat,
  );
  outerGlass.position.set(0.35, 0.9, -0.55);
  outerGlass.renderOrder = 2;
  group.add(outerGlass);

  const upperCap = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.12, 32), goldMat);
  upperCap.position.set(0.35, 1.65, -0.55);
  group.add(upperCap);

  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 24, 24),
    new THREE.MeshStandardMaterial({
      color: 0xffdf99,
      emissive: 0xd6a53b,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    }),
  );
  globe.position.set(0.35, 1.82, -0.55);
  group.add(globe);

  // Sleek side stand holding an open gold straight razor
  const tableBase = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.04, 32), goldMat);
  tableBase.position.set(0.2, 0.02, 0.55);
  group.add(tableBase);

  const tableStem = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.66, 16), goldMat);
  tableStem.position.set(0.2, 0.35, 0.55);
  group.add(tableStem);

  const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.045, 36), obsidianMat);
  tableTop.position.set(0.2, 0.68, 0.55);
  tableTop.castShadow = true;
  tableTop.receiveShadow = true;
  group.add(tableTop);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.012, 10, 48), goldMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.set(0.2, 0.705, 0.55);
  group.add(rim);

  // Open Straight Razor (handle + pivot + chrome blade)
  const razor = new THREE.Group();
  razor.position.set(0.18, 0.725, 0.56);
  razor.rotation.y = 0.45;
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.018, 0.045), goldMat);
  handle.position.set(-0.14, 0, 0);
  razor.add(handle);

  const pivot = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.032, 12), chromeMat);
  razor.add(pivot);

  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.008, 0.042), chromeMat);
  blade.position.set(0.12, 0.004, 0.045);
  blade.rotation.y = -0.35;
  razor.add(blade);
  group.add(razor);

  // Shaving bowl & brush
  const bowlPts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.075, 0),
    new THREE.Vector2(0.105, 0.06),
    new THREE.Vector2(0.095, 0.085),
    new THREE.Vector2(0.08, 0.085),
    new THREE.Vector2(0.07, 0.02),
    new THREE.Vector2(0, 0.02),
  ];
  const bowl = new THREE.Mesh(new THREE.LatheGeometry(bowlPts, 28), goldMat);
  bowl.position.set(0.3, 0.705, 0.4);
  group.add(bowl);

  return { group, innerCylinder };
}

export function BarberScene3D({
  fullscreen = false,
  onToggleFullscreen,
  onBookChair,
}: BarberScene3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [preset, setPreset] = useState<CameraPreset>('hero');
  const [finish, setFinish] = useState<GoldFinish>('classic');
  const [dockOpen, setDockOpen] = useState(true);
  const [chairAngle, setChairAngle] = useState(0.35);

  const presetRef = useRef<CameraPreset>('hero');
  const transitionActiveRef = useRef(false);
  const finishRef = useRef<GoldFinish>('classic');
  const chairAngleRef = useRef(0.35);
  const goldMatRef = useRef<THREE.MeshPhysicalMaterial | null>(null);

  useEffect(() => {
    presetRef.current = preset;
    transitionActiveRef.current = true;
  }, [preset]);

  useEffect(() => {
    finishRef.current = finish;
    const mat = goldMatRef.current;
    if (mat) {
      const cfg = FINISH_CONFIG[finish];
      mat.color.setHex(cfg.color);
      mat.roughness = cfg.roughness;
      mat.needsUpdate = true;
    }
  }, [finish]);

  useEffect(() => {
    chairAngleRef.current = chairAngle;
  }, [chairAngle]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // Detect software WebGL via renderer string (never userAgent)
    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = container.clientWidth || 960;
    const height = container.clientHeight || 540;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060605);
    scene.fog = new THREE.FogExp2(0x060605, 0.08);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 60);
    camera.position.set(...CAMERA_PRESETS.hero.pos);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Mandatory studio environment map for PBR reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.72;
    pmrem.dispose();

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.hero.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 1.9;
    controls.maxDistance = 9.5;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minPolarAngle = 0.25;
    controls.addEventListener('start', () => {
      transitionActiveRef.current = false;
    });

    // Balanced 3-point warm/cool studio lighting rig
    const hemi = new THREE.HemisphereLight(0xcfd8f0, 0x1a140c, 0.55);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffdfb0, 2.7);
    keyLight.position.set(4.5, 7.2, 4.2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 18;
    const d = 4.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xffc451, 1.45);
    rimLight.position.set(-4.2, 3.6, -4.5);
    scene.add(rimLight);

    // Shared PBR materials
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const floorTex = createMarbleFloorTexture();
    floorTex.anisotropy = maxAniso;
    const poleTex = createBarberPoleTexture();
    poleTex.anisotropy = maxAniso;
    const shadowTex = createContactShadowTexture();

    const goldMat = new THREE.MeshPhysicalMaterial({
      color: FINISH_CONFIG[finishRef.current].color,
      metalness: 0.94,
      roughness: FINISH_CONFIG[finishRef.current].roughness,
      clearcoat: 0.25,
      clearcoatRoughness: 0.2,
      anisotropy: 0.7,
    });
    goldMatRef.current = goldMat;

    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x141312,
      metalness: 0.05,
      roughness: 0.62,
    });

    const velvetMat = new THREE.MeshStandardMaterial({
      color: 0x1d0f0d,
      metalness: 0.0,
      roughness: 0.92,
    });

    const obsidianMat = new THREE.MeshStandardMaterial({
      color: 0x0d0d0d,
      metalness: 0.18,
      roughness: 0.28,
    });

    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xd9dde2,
      metalness: 0.96,
      roughness: 0.14,
    });

    // Grounded marble floor & subtle circular gold stage inlay
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(14, 64),
      new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: 0.34,
        metalness: 0.18,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const stageRing = new THREE.Mesh(
      new THREE.RingGeometry(2.65, 2.71, 72),
      new THREE.MeshStandardMaterial({
        color: 0xd6a53b,
        metalness: 0.9,
        roughness: 0.25,
        emissive: 0x5c3e08,
        emissiveIntensity: 0.35,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    stageRing.rotation.x = -Math.PI / 2;
    stageRing.position.y = 0.008;
    scene.add(stageRing);

    // Architectural dark gold-framed mirror backdrop arch
    const backdropGroup = new THREE.Group();
    backdropGroup.position.set(0, 0, -2.05);
    const mirrorFrame = new THREE.Mesh(
      new THREE.TorusGeometry(1.55, 0.045, 14, 64, Math.PI),
      goldMat,
    );
    mirrorFrame.position.y = 1.25;
    backdropGroup.add(mirrorFrame);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.25, 16), goldMat);
      post.position.set(side * 1.55, 0.625, 0);
      backdropGroup.add(post);
    }
    scene.add(backdropGroup);

    // Assemble hero 3D models (two-chair signature capacity represented + crown & tools)
    const chair1 = buildBarberChair(goldMat, leatherMat, chromeMat);
    chair1.position.set(-0.95, 0, 0.15);
    chair1.rotation.y = chairAngleRef.current;
    scene.add(chair1);

    const chair2 = buildBarberChair(goldMat, leatherMat, chromeMat);
    chair2.position.set(-2.3, 0, -0.85);
    chair2.rotation.y = 0.65;
    chair2.scale.setScalar(0.92);
    scene.add(chair2);

    const { group: crownPedestal, crown } = buildCrownPedestal(
      goldMat,
      velvetMat,
      obsidianMat,
    );
    crownPedestal.position.set(1.25, 0, -0.35);
    scene.add(crownPedestal);

    const { group: poleTools, innerCylinder } = buildBarberPoleAndTools(
      goldMat,
      obsidianMat,
      chromeMat,
      poleTex,
      isSoftwareGl,
    );
    poleTools.position.set(1.3, 0, 0.05);
    scene.add(poleTools);

    // Soft radial contact shadows beneath each grounded subject
    const addContactShadow = (x: number, z: number, radius: number) => {
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(radius * 2, radius * 2),
        new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          opacity: 0.6,
          depthWrite: false,
        }),
      );
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(x, 0.014, z);
      scene.add(plane);
    };
    addContactShadow(-0.95, 0.15, 0.95);
    addContactShadow(-2.3, -0.85, 0.85);
    addContactShadow(1.25, -0.35, 0.72);
    addContactShadow(1.65, -0.5, 0.5);
    addContactShadow(1.5, 0.6, 0.48);

    // Instanced golden ambient dust particles (single draw call)
    const particleCount = 48;
    const pGeo = new THREE.OctahedronGeometry(0.015, 0);
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffc451,
      transparent: true,
      opacity: 0.48,
    });
    const particles = new THREE.InstancedMesh(pGeo, pMat, particleCount);
    particles.frustumCulled = false;
    const pSeeds = Array.from({ length: particleCount }, (_, i) => ({
      x: Math.sin(i * 12.7) * 3.6,
      y: ((i * 0.37) % 3.1) + 0.25,
      z: Math.cos(i * 9.3) * 3.1,
      speed: 0.12 + (i % 7) * 0.025,
      phase: i * 1.1,
      s: 0.55 + (i % 5) * 0.22,
    }));
    scene.add(particles);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 960;
      const h = container.clientHeight || 540;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'h' || e.key === 'H') {
        setDockOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let elapsed = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;
      elapsed += dt;

      // Smooth crown levitation & rotation
      crown.rotation.y = elapsed * 0.45;
      crown.position.y = 1.38 + Math.sin(elapsed * 1.6) * 0.045;

      // Classic rotating barber pole helix
      innerCylinder.rotation.y = elapsed * 0.9;

      // Exponential damping on interactive chair swivel
      chair1.rotation.y = THREE.MathUtils.damp(
        chair1.rotation.y,
        chairAngleRef.current,
        6,
        dt,
      );

      // Update instanced gold dust motes
      for (let i = 0; i < particleCount; i++) {
        const p = pSeeds[i];
        const y = ((p.y + elapsed * p.speed) % 3.2) + 0.2;
        const x = p.x + Math.sin(elapsed * 0.5 + p.phase) * 0.12;
        _vec3.set(x, y, p.z);
        _scale.setScalar(p.s);
        _mat4.compose(_vec3, _quat, _scale);
        particles.setMatrixAt(i, _mat4);
      }
      particles.instanceMatrix.needsUpdate = true;

      // Smooth camera preset transition
      if (transitionActiveRef.current) {
        const targetPreset = CAMERA_PRESETS[presetRef.current];
        _camGoal.set(...targetPreset.pos);
        _targetGoal.set(...targetPreset.target);
        const alpha = 1 - Math.exp(-5.5 * dt);
        camera.position.lerp(_camGoal, alpha);
        controls.target.lerp(_targetGoal, alpha);
        if (
          camera.position.distanceTo(_camGoal) < 0.02 &&
          controls.target.distanceTo(_targetGoal) < 0.02
        ) {
          transitionActiveRef.current = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKey);
      controls.dispose();
      envTex.dispose();
      floorTex.dispose();
      poleTex.dispose();
      shadowTex.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
      renderer.dispose();
    };
  }, []);

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 bg-[#060605]'
          : 'relative w-full h-[520px] md:h-[600px] rounded-xl overflow-hidden border border-[#D6A53B]/25 bg-[#060605]'
      }
    >
      {/* Isolated WebGL mount node — never re-rendered by HUD state */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {/* Minimal top bar overlay (solid rgba — no backdrop-filter over WebGL) */}
      <div className="pointer-events-none absolute top-4 inset-x-4 flex items-center justify-between gap-4">
        <div
          className="pointer-events-auto px-3.5 py-2 rounded-lg border border-[#D6A53B]/25 text-xs text-[#F5F1E8]"
          style={{ backgroundColor: 'rgba(10, 9, 8, 0.88)' }}
        >
          <span className="font-en-serif text-[#FFC451] tracking-widest">MOD STYLE 3D</span>
          <span className="mx-2 text-[#D6A53B]/50">·</span>
          <span className="text-[#F5F1E8]/80">سالن ۲ صندلی VIP</span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          {onBookChair && (
            <button
              type="button"
              onClick={onBookChair}
              className="btn-gold-primary px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              رزرو صندلی
            </button>
          )}
          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className="p-2 rounded-lg border border-[#D6A53B]/30 text-[#F5F1E8] hover:border-[#FFC451] transition-colors cursor-pointer"
              style={{ backgroundColor: 'rgba(10, 9, 8, 0.88)' }}
              aria-label={fullscreen ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحه'}
            >
              {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          )}
        </div>
      </div>

      {/* Collapsible compact bottom control dock (solid rgba, <= 15% height) */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(860px,94%)] flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="mb-1.5 flex items-center gap-1.5 px-3 py-1 rounded-md border border-[#D6A53B]/30 text-[11px] text-[#F5F1E8]/85 hover:text-[#FFC451] cursor-pointer"
          style={{ backgroundColor: 'rgba(12, 11, 9, 0.92)' }}
        >
          {dockOpen ? (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>بستن کنترل‌ها</span>
            </>
          ) : (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>نمایش کنترل‌ها</span>
            </>
          )}
        </button>

        {dockOpen && (
          <div
            className="w-full rounded-xl border border-[#D6A53B]/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3"
            style={{ backgroundColor: 'rgba(12, 11, 9, 0.93)' }}
          >
            {/* Camera views */}
            <div className="flex items-center gap-1 flex-wrap">
              {(Object.keys(CAMERA_PRESETS) as CameraPreset[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPreset(key)}
                  className={`px-2.5 py-1.5 rounded-md text-xs whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    preset === key
                      ? 'bg-[#D6A53B] text-[#050505] font-semibold'
                      : 'text-[#F5F1E8]/75 hover:text-[#F5F1E8] hover:bg-white/5'
                  }`}
                >
                  {CAMERA_PRESETS[key].label}
                </button>
              ))}
            </div>

            {/* Chair swivel slider */}
            <div className="flex items-center gap-2 text-xs text-[#F5F1E8]/75">
              <span className="whitespace-nowrap">چرخش صندلی</span>
              <input
                type="range"
                min={-3.14}
                max={3.14}
                step={0.05}
                value={chairAngle}
                onChange={(e) => setChairAngle(Number(e.target.value))}
                className="w-24 accent-[#D6A53B] cursor-pointer"
                aria-label="چرخش صندلی آرایشگاه"
              />
            </div>

            {/* Gold finish swatches */}
            <div className="flex items-center gap-2">
              {(Object.keys(FINISH_CONFIG) as GoldFinish[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFinish(f)}
                  title={FINISH_CONFIG[f].label}
                  className={`w-5 h-5 rounded-full border transition-transform cursor-pointer ${
                    finish === f
                      ? 'border-white scale-110'
                      : 'border-white/25 opacity-75 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: FINISH_CONFIG[f].swatch }}
                  aria-label={FINISH_CONFIG[f].label}
                />
              ))}
              <button
                type="button"
                onClick={() => {
                  setPreset('hero');
                  setChairAngle(0.35);
                  setFinish('classic');
                  transitionActiveRef.current = true;
                }}
                className="p-1.5 rounded-md text-[#F5F1E8]/70 hover:text-[#FFC451] cursor-pointer"
                title="بازنشانی نما"
                aria-label="بازنشانی نما"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import * as THREE from 'three';
import type { ArenaPaletteSpec, ArenaThemeCombo } from './arenaThemes';

export const ARENA_RADIUS = 14;
export const ARENA_WALL_RADIUS = ARENA_RADIUS + 0.45;
export const ARENA_WALL_ANGLE = 0.97;

const FORWARD = new THREE.Vector3(0, 0, 1);
const { lerp } = THREE.MathUtils;

export interface ArenaUpdateContext {
  dt: number;
  seconds: number;
  pulse: number;
  energy: number;
  comboTier: 0 | 1 | 2 | 3;
}

export interface ArenaHandle {
  readonly combo: ArenaThemeCombo;
  readonly root: THREE.Group;
  update: (ctx: ArenaUpdateContext) => void;
  dispose: () => void;
}

type ReactiveEntry = {
  material: THREE.MeshBasicMaterial | THREE.LineBasicMaterial | THREE.PointsMaterial;
  side: 0 | 1;
  baseOpacity: number;
  pulseBoost: number;
  targetObject?: THREE.Object3D;
  pulseScaleX?: number;
  pulseScaleAll?: number;
};

type CustomUpdater = (ctx: ArenaUpdateContext, coolA: THREE.Color, coolB: THREE.Color, warmA: THREE.Color, warmB: THREE.Color, intensity: number) => void;

export function arcPosition(yaw: number, pitch: number, radius: number, out = new THREE.Vector3()): THREE.Vector3 {
  const horizontal = radius * Math.cos(pitch);
  return out.set(horizontal * Math.sin(yaw), radius * Math.sin(pitch), -horizontal * Math.cos(yaw));
}

function placeOnWall(object: THREE.Object3D, position: THREE.Vector3): void {
  object.position.copy(position);
  object.quaternion.setFromUnitVectors(FORWARD, position.clone().normalize().negate());
}

function disposeTree(object: THREE.Object3D): void {
  object.removeFromParent();
  object.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points) {
      child.geometry.dispose();
      const materials: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((mat) => mat.dispose());
    }
  });
}

function fxBlend(palette: ArenaPaletteSpec): THREE.Blending {
  return palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
}

function makeGlowMat(
  color: number,
  opacity: number,
  palette: ArenaPaletteSpec,
  side: THREE.Side = THREE.FrontSide,
): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    opacity,
    transparent: true,
    depthWrite: false,
    side,
    blending: fxBlend(palette),
    toneMapped: false,
  });
}

function addBaseLighting(root: THREE.Group, palette: ArenaPaletteSpec): void {
  root.add(new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, palette.hemiIntensity));
  const key = new THREE.DirectionalLight(palette.dirColor, palette.dirIntensity);
  key.position.set(-5, 10, 4);
  root.add(key);

  const rim = new THREE.DirectionalLight(palette.stageCool[0], palette.isLight ? 0.45 : 0.7);
  rim.position.set(7, 4, -8);
  root.add(rim);
}

function addElevationGuides(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  rows: number,
  includeVerticalTicks: boolean,
): void {
  const guides: number[] = [];
  for (let row = 0; row <= rows; row++) {
    const pitch = lerp(-0.22, 0.26, row / rows);
    for (let i = 0; i < 72; i++) {
      const start = arcPosition(lerp(-ARENA_WALL_ANGLE, ARENA_WALL_ANGLE, i / 72), pitch, ARENA_RADIUS + 0.28);
      const end = arcPosition(lerp(-ARENA_WALL_ANGLE, ARENA_WALL_ANGLE, (i + 1) / 72), pitch, ARENA_RADIUS + 0.28);
      guides.push(start.x, start.y, start.z, end.x, end.y, end.z);
    }
  }
  if (includeVerticalTicks) {
    for (let col = -8; col <= 8; col++) {
      const yaw = (col / 8) * ARENA_WALL_ANGLE * 0.92;
      const bottom = arcPosition(yaw, -0.24, ARENA_RADIUS + 0.27);
      const top = arcPosition(yaw, 0.28, ARENA_RADIUS + 0.27);
      guides.push(bottom.x, bottom.y, bottom.z, top.x, top.y, top.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(guides, 3));
  root.add(
    new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({
        color: palette.guideLine,
        transparent: true,
        opacity: palette.guideOpacity,
        depthWrite: false,
      }),
    ),
  );
}

function addCurvedWall(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  opacity: number,
  height = 10,
  yOffset = 0.8,
): void {
  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(
      ARENA_WALL_RADIUS,
      ARENA_WALL_RADIUS,
      height,
      96,
      1,
      true,
      Math.PI - ARENA_WALL_ANGLE,
      ARENA_WALL_ANGLE * 2,
    ),
    new THREE.MeshBasicMaterial({
      color: palette.wall,
      side: THREE.BackSide,
      transparent: opacity < 0.99,
      opacity,
      depthWrite: opacity >= 0.9,
    }),
  );
  wall.position.y = yOffset;
  root.add(wall);
}

function addStandardFloor(root: THREE.Group, palette: ArenaPaletteSpec, divisions = 56): void {
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(96, 96),
    new THREE.MeshBasicMaterial({ color: palette.floor }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -4.2;
  root.add(floor);

  const grid = new THREE.GridHelper(74, divisions, palette.gridPrimary, palette.gridSecondary);
  grid.material.transparent = true;
  grid.material.opacity = palette.gridOpacity;
  grid.material.blending = fxBlend(palette);
  grid.material.depthWrite = false;
  grid.position.y = -4.195;
  root.add(grid);
}

/* =========================
   ARCHITECTURES (6 distinct)
   ========================= */

function buildCyberBay(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
): void {
  addStandardFloor(root, palette, 56);
  addCurvedWall(root, palette, palette.wallOpacity);
  addElevationGuides(root, palette, 11, false);

  const pillarOpacities = palette.isLight ? [0.85, 0.36, 0.16] : [1, 0.32, 0.11];
  for (const sideIdx of [0, 1] as const) {
    const sign = sideIdx === 0 ? -1 : 1;
    const pillarPos = arcPosition(sign * 0.57, 0, 13.65);
    [0.047, 0.19, 0.38].forEach((width, layer) => {
      const mat = makeGlowMat(palette.stageCool[sideIdx], pillarOpacities[layer], palette);
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(width, width, 7.8, 20), mat);
      pillar.position.copy(pillarPos);
      pillar.position.y = -0.3;
      root.add(pillar);
      reactive.push({
        material: mat,
        side: sideIdx,
        baseOpacity: pillarOpacities[layer],
        pulseBoost: 0.9,
        targetObject: pillar,
        pulseScaleX: 0.24,
      });
    });

    const frame = new THREE.Group();
    placeOnWall(frame, arcPosition(sign * 0.55, 0.14, 13.52));
    [0.72, 1.07, 1.46].forEach((radius, index) => {
      const mat = makeGlowMat(palette.stageCool[sideIdx], 0.5, palette, THREE.DoubleSide);
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.026, radius, 64), mat);
      frame.add(ring);
      reactive.push({
        material: mat,
        side: sideIdx,
        baseOpacity: 1 - index * 0.2,
        pulseBoost: 0.85,
        targetObject: index === 0 ? frame : undefined,
        pulseScaleAll: index === 0 ? 0.11 : undefined,
      });
    });
    root.add(frame);
  }

  // Floor approach lane chevrons pointing toward the firing arc
  for (let i = 0; i < 4; i++) {
    const z = -4.2 - i * 2.2;
    const mat = makeGlowMat(palette.stageCool[i % 2], palette.isLight ? 0.45 : 0.38, palette, THREE.DoubleSide);
    const chevron = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.48, 3, 1, Math.PI / 6, Math.PI * 0.68), mat);
    chevron.rotation.x = -Math.PI / 2;
    chevron.rotation.z = Math.PI;
    chevron.position.set(0, -4.18, z);
    root.add(chevron);
    reactive.push({ material: mat, side: (i % 2) as 0 | 1, baseOpacity: 0.55, pulseBoost: 0.7 });
  }
}

function buildSynthHighway(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
  updaters: CustomUpdater[],
): void {
  addStandardFloor(root, palette, 46);
  // Translucent backdrop so the retro sun & wireframe mountains shine behind the firing arc
  addCurvedWall(root, palette, palette.isLight ? 0.55 : 0.34, 9.2, 0.6);
  addElevationGuides(root, palette, 8, false);

  // Striped retro sun disc centered behind the horizon
  const sunGroup = new THREE.Group();
  sunGroup.position.set(0, 2.5, -24.5);
  const sunRadius = 6.2;
  const sunBands = 9;
  for (let i = 0; i < sunBands; i++) {
    const t0 = i / sunBands;
    const t1 = (i + 1) / sunBands;
    const gap = i < 4 ? 0.032 * (4 - i) : 0.008;
    const y0 = -sunRadius + (t0 + gap) * sunRadius * 2;
    const y1 = -sunRadius + t1 * sunRadius * 2;
    if (y1 <= y0) continue;
    const ym = (y0 + y1) / 2;
    const halfWidth = Math.sqrt(Math.max(0.01, sunRadius * sunRadius - ym * ym));
    const mat = makeGlowMat(palette.stageWarm[i % 2], palette.isLight ? 0.62 : 0.76, palette, THREE.DoubleSide);
    const band = new THREE.Mesh(new THREE.PlaneGeometry(halfWidth * 2, y1 - y0), mat);
    band.position.y = ym;
    sunGroup.add(band);
    reactive.push({ material: mat, side: (i % 2) as 0 | 1, baseOpacity: 0.85, pulseBoost: 0.35 });
  }
  root.add(sunGroup);

  // Twin low-poly wireframe mountain ridges framing the horizon
  const peakDefs = [
    [-16, -22, 6.2, 7.5],
    [-10.5, -21, 5.2, 6.2],
    [-5.8, -23, 4.1, 4.5],
    [6.2, -23, 4.4, 4.8],
    [11.2, -21, 5.5, 6.6],
    [16.5, -22, 6.5, 7.8],
  ];
  const mountainSolidMat = new THREE.MeshStandardMaterial({
    color: palette.structurePrimary,
    roughness: 0.85,
    metalness: 0.15,
    flatShading: true,
  });
  peakDefs.forEach(([x, z, r, h], idx) => {
    const geom = new THREE.ConeGeometry(r, h, 4);
    const mesh = new THREE.Mesh(geom, mountainSolidMat.clone());
    mesh.position.set(x, -4.2 + h / 2, z);
    mesh.rotation.y = idx * 0.55;
    root.add(mesh);

    const wireMat = new THREE.LineBasicMaterial({
      color: palette.stageCool[idx % 2],
      transparent: true,
      opacity: palette.isLight ? 0.55 : 0.65,
      blending: fxBlend(palette),
      depthWrite: false,
    });
    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(geom), wireMat);
    wire.position.copy(mesh.position);
    wire.rotation.copy(mesh.rotation);
    root.add(wire);
    reactive.push({ material: wireMat, side: (idx % 2) as 0 | 1, baseOpacity: 0.72, pulseBoost: 0.65 });
  });
  mountainSolidMat.dispose();

  // Glowing highway speed rails & overhead neon arches
  for (const sideIdx of [0, 1] as const) {
    const sign = sideIdx === 0 ? -1 : 1;
    const railMat = makeGlowMat(palette.stageCool[sideIdx], 0.85, palette);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 28), railMat);
    rail.position.set(sign * 4.4, -4.15, -10);
    root.add(rail);
    reactive.push({ material: railMat, side: sideIdx, baseOpacity: 0.9, pulseBoost: 0.6 });
  }

  const arches: THREE.Group[] = [];
  for (let i = 0; i < 4; i++) {
    const archGroup = new THREE.Group();
    const z = -5.5 - i * 3.1;
    const mat = makeGlowMat(palette.stageCool[i % 2], 0.55, palette, THREE.DoubleSide);
    const arch = new THREE.Mesh(new THREE.TorusGeometry(6.8 + i * 0.7, 0.055, 8, 48, Math.PI), mat);
    arch.position.set(0, -1.2, z);
    archGroup.add(arch);
    root.add(archGroup);
    arches.push(archGroup);
    reactive.push({ material: mat, side: (i % 2) as 0 | 1, baseOpacity: 0.65, pulseBoost: 0.8 });
  }

  updaters.push((ctx) => {
    sunGroup.scale.setScalar(1 + ctx.pulse * 0.045 + ctx.energy * 0.04);
    arches.forEach((arch, idx) => {
      arch.scale.setScalar(1 + ctx.pulse * (0.025 + idx * 0.008));
    });
  });
}

function buildArcticSpire(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
  updaters: CustomUpdater[],
): void {
  addStandardFloor(root, palette, 40);
  addCurvedWall(root, palette, palette.isLight ? 0.72 : 0.48, 10, 0.8);
  addElevationGuides(root, palette, 9, false);

  // Faceted translucent ice crystal spires framing both flanks
  const crystalPositions: Array<[number, number, number, number, 0 | 1]> = [
    [-0.64, 13.3, 1.05, 6.2, 0],
    [-0.78, 12.6, 1.35, 8.1, 0],
    [-0.90, 14.0, 0.85, 5.0, 0],
    [-0.56, 14.9, 0.72, 4.4, 0],
    [0.64, 13.3, 1.05, 6.2, 1],
    [0.78, 12.6, 1.35, 8.1, 1],
    [0.90, 14.0, 0.85, 5.0, 1],
    [0.56, 14.9, 0.72, 4.4, 1],
  ];

  crystalPositions.forEach(([yaw, radius, width, height, sideIdx], idx) => {
    const geom = new THREE.CylinderGeometry(width * 0.14, width, height, 6);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: palette.structurePrimary,
      emissive: palette.stageCool[sideIdx],
      emissiveIntensity: palette.isLight ? 0.12 : 0.22,
      roughness: 0.18,
      metalness: 0.35,
      flatShading: true,
      transparent: true,
      opacity: palette.isLight ? 0.82 : 0.72,
    });
    const spire = new THREE.Mesh(geom, bodyMat);
    const pos = arcPosition(yaw, 0, radius);
    spire.position.set(pos.x, -4.2 + height * 0.46, pos.z);
    spire.rotation.set((idx % 2 === 0 ? 1 : -1) * 0.06, idx * 0.7, (sideIdx === 0 ? 1 : -1) * 0.08);
    root.add(spire);

    const edgeMat = new THREE.LineBasicMaterial({
      color: palette.stageCool[sideIdx],
      transparent: true,
      opacity: 0.75,
      blending: fxBlend(palette),
      depthWrite: false,
    });
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geom), edgeMat);
    edges.position.copy(spire.position);
    edges.rotation.copy(spire.rotation);
    root.add(edges);
    reactive.push({ material: edgeMat, side: sideIdx, baseOpacity: 0.85, pulseBoost: 0.85 });
  });

  // Floating hexagonal crystal halos overhead
  const haloGroup = new THREE.Group();
  haloGroup.position.set(0, 5.1, -11.5);
  [3.4, 5.1, 6.8].forEach((r, idx) => {
    const mat = makeGlowMat(palette.stageCool[idx % 2], 0.55, palette, THREE.DoubleSide);
    const hex = new THREE.Mesh(new THREE.RingGeometry(r - 0.07, r, 6), mat);
    hex.rotation.x = Math.PI / 2;
    hex.position.y = idx * 0.55;
    haloGroup.add(hex);
    reactive.push({ material: mat, side: (idx % 2) as 0 | 1, baseOpacity: 0.75 - idx * 0.15, pulseBoost: 0.8 });
  });
  root.add(haloGroup);

  updaters.push((ctx) => {
    haloGroup.rotation.y = ctx.seconds * 0.14;
    haloGroup.position.y = 5.1 + Math.sin(ctx.seconds * 0.9) * 0.18 + ctx.pulse * 0.16;
  });
}

function buildOrbitalDeck(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
  updaters: CustomUpdater[],
): void {
  // Floor + concentric radar range arcs
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(96, 96),
    new THREE.MeshBasicMaterial({ color: palette.floor }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -4.2;
  root.add(floor);

  for (let r = 3; r <= 18; r += 2.5) {
    const mat = makeGlowMat(palette.gridPrimary, palette.gridOpacity * 0.9, palette, THREE.DoubleSide);
    const arc = new THREE.Mesh(new THREE.RingGeometry(r - 0.035, r, 72, 1, Math.PI * 0.08, Math.PI * 0.84), mat);
    arc.rotation.x = -Math.PI / 2;
    arc.position.y = -4.19;
    root.add(arc);
    reactive.push({ material: mat, side: (r % 5 === 0 ? 1 : 0) as 0 | 1, baseOpacity: 0.45, pulseBoost: 0.45 });
  }

  // Translucent energy viewport glass
  addCurvedWall(root, palette, palette.isLight ? 0.42 : 0.2, 10, 0.8);
  addElevationGuides(root, palette, 9, false);

  // Curved spacecraft bulkhead structural ribs flanking and arching overhead
  const ribMat = new THREE.MeshStandardMaterial({
    color: palette.structurePrimary,
    roughness: 0.45,
    metalness: 0.65,
  });
  [-0.94, -0.66, 0.66, 0.94].forEach((yaw, idx) => {
    const pos = arcPosition(yaw, 0, 13.7);
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.42, 10.6, 0.55), ribMat.clone());
    placeOnWall(rib, new THREE.Vector3(pos.x, 0.8, pos.z));
    root.add(rib);

    const stripMat = makeGlowMat(palette.stageCool[idx < 2 ? 0 : 1], 0.78, palette);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 9.6, 0.08), stripMat);
    const stripPos = arcPosition(yaw, 0, 13.38);
    placeOnWall(strip, new THREE.Vector3(stripPos.x, 0.8, stripPos.z));
    root.add(strip);
    reactive.push({ material: stripMat, side: (idx < 2 ? 0 : 1) as 0 | 1, baseOpacity: 0.9, pulseBoost: 0.8 });
  });
  ribMat.dispose();

  // Lower deck parapet beam + upper canopy arc
  const canopyMat = makeGlowMat(palette.stageCool[0], 0.6, palette);
  const topArc = new THREE.Mesh(
    new THREE.TorusGeometry(ARENA_WALL_RADIUS - 0.55, 0.09, 10, 64, ARENA_WALL_ANGLE * 2),
    canopyMat,
  );
  topArc.rotation.x = Math.PI / 2;
  topArc.rotation.z = Math.PI / 2 - ARENA_WALL_ANGLE;
  topArc.position.y = 5.4;
  root.add(topArc);
  reactive.push({ material: canopyMat, side: 0, baseOpacity: 0.7, pulseBoost: 0.7 });

  // Distant ringed planet & orbital megastructure beyond the viewport
  const planetGroup = new THREE.Group();
  planetGroup.position.set(6.4, 3.3, -27);
  const planetMesh = new THREE.Mesh(
    new THREE.SphereGeometry(4.2, 32, 24),
    new THREE.MeshStandardMaterial({
      color: palette.structureSecondary,
      emissive: palette.stageCool[1],
      emissiveIntensity: 0.24,
      roughness: 0.7,
      metalness: 0.2,
    }),
  );
  planetGroup.add(planetMesh);

  const ringMatA = makeGlowMat(palette.stageCool[0], 0.58, palette, THREE.DoubleSide);
  const planetRing = new THREE.Mesh(new THREE.RingGeometry(5.3, 7.6, 64), ringMatA);
  planetRing.rotation.set(1.22, 0.25, -0.3);
  planetGroup.add(planetRing);
  reactive.push({ material: ringMatA, side: 0, baseOpacity: 0.62, pulseBoost: 0.45 });

  const ringMatB = makeGlowMat(palette.stageCool[1], 0.35, palette, THREE.DoubleSide);
  const outerRing = new THREE.Mesh(new THREE.RingGeometry(8.1, 8.5, 64), ringMatB);
  outerRing.rotation.copy(planetRing.rotation);
  planetGroup.add(outerRing);
  reactive.push({ material: ringMatB, side: 1, baseOpacity: 0.42, pulseBoost: 0.55 });

  root.add(planetGroup);

  updaters.push((ctx) => {
    planetGroup.rotation.y = ctx.seconds * 0.05;
    planetRing.rotation.z = -0.3 + Math.sin(ctx.seconds * 0.2) * 0.08;
    outerRing.rotation.z = -0.3 - ctx.seconds * 0.06;
  });
}

function buildVolcanicForge(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
  updaters: CustomUpdater[],
): void {
  addStandardFloor(root, palette, 44);
  addCurvedWall(root, palette, palette.wallOpacity * 0.9, 10, 0.8);
  addElevationGuides(root, palette, 10, false);

  // Glowing floor magma channels radiating outward from beneath the firing lane
  for (let i = -3; i <= 3; i++) {
    const angle = i * 0.24;
    const mat = makeGlowMat(palette.stageWarm[Math.abs(i) % 2], 0.48, palette);
    const channel = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 16), mat);
    channel.rotation.x = -Math.PI / 2;
    channel.rotation.z = -angle;
    channel.position.set(Math.sin(angle) * 8, -4.185, -Math.cos(angle) * 8);
    root.add(channel);
    reactive.push({ material: mat, side: (Math.abs(i) % 2) as 0 | 1, baseOpacity: 0.62, pulseBoost: 0.9 });
  }

  // Obsidian hexagonal monolith columns with glowing vertical lava seams
  const colMat = new THREE.MeshStandardMaterial({
    color: palette.structurePrimary,
    roughness: 0.78,
    metalness: 0.32,
    flatShading: true,
  });
  [-0.86, -0.62, 0.62, 0.86].forEach((yaw, idx) => {
    const sideIdx: 0 | 1 = idx < 2 ? 0 : 1;
    const pos = arcPosition(yaw, 0, 13.45);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.88, 9.6, 6), colMat.clone());
    col.position.set(pos.x, 0.4, pos.z);
    col.rotation.y = idx * 0.4;
    root.add(col);

    const veinMat = makeGlowMat(palette.stageWarm[sideIdx], 0.92, palette);
    const vein = new THREE.Mesh(new THREE.BoxGeometry(0.11, 8.8, 0.14), veinMat);
    const veinPos = arcPosition(yaw, 0, 12.82);
    placeOnWall(vein, new THREE.Vector3(veinPos.x, 0.4, veinPos.z));
    root.add(vein);
    reactive.push({
      material: veinMat,
      side: sideIdx,
      baseOpacity: 0.95,
      pulseBoost: 0.95,
      targetObject: vein,
      pulseScaleX: 0.45,
    });
  });
  colMat.dispose();

  // Suspended forge ring crown overhead
  const forgeCrown = new THREE.Group();
  forgeCrown.position.set(0, 5.2, -10.5);
  const crownOuter = new THREE.Mesh(
    new THREE.TorusGeometry(5.6, 0.16, 6, 8),
    new THREE.MeshStandardMaterial({ color: palette.structureSecondary, roughness: 0.5, metalness: 0.7 }),
  );
  crownOuter.rotation.x = Math.PI / 2;
  forgeCrown.add(crownOuter);

  const glowMat = makeGlowMat(palette.stageWarm[0], 0.75, palette, THREE.DoubleSide);
  const crownGlow = new THREE.Mesh(new THREE.RingGeometry(5.15, 5.38, 8), glowMat);
  crownGlow.rotation.x = Math.PI / 2;
  crownGlow.position.y = -0.18;
  forgeCrown.add(crownGlow);
  reactive.push({ material: glowMat, side: 0, baseOpacity: 0.85, pulseBoost: 0.95 });
  root.add(forgeCrown);

  updaters.push((ctx) => {
    forgeCrown.rotation.y = -ctx.seconds * 0.16;
    forgeCrown.scale.setScalar(1 + ctx.pulse * 0.05);
  });
}

function buildMinimalLab(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
): void {
  addStandardFloor(root, palette, 48);
  addCurvedWall(root, palette, palette.wallOpacity, 10.4, 0.9);
  addElevationGuides(root, palette, 10, true);

  // Crisp studio softbox light strips overhead
  for (let i = -2; i <= 2; i++) {
    const mat = makeGlowMat(palette.isLight ? 0xffffff : palette.stageCool[Math.abs(i) % 2], palette.isLight ? 0.92 : 0.65, palette);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.09, 13.5), mat);
    box.position.set(i * 3.1, 5.35, -7.8);
    root.add(box);
    if (!palette.isLight) {
      reactive.push({ material: mat, side: (Math.abs(i) % 2) as 0 | 1, baseOpacity: 0.68, pulseBoost: 0.55 });
    }
  }

  // Precision vertical side light fins flanking the playfield
  const finFrameMat = new THREE.MeshStandardMaterial({
    color: palette.structurePrimary,
    roughness: 0.42,
    metalness: 0.25,
  });
  [-0.84, -0.68, -0.58, 0.58, 0.68, 0.84].forEach((yaw, idx) => {
    const sideIdx: 0 | 1 = idx < 3 ? 0 : 1;
    const height = 7.4 - (idx % 3) * 0.8;
    const pos = arcPosition(yaw, 0, 13.75);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.26, height, 0.36), finFrameMat.clone());
    placeOnWall(fin, new THREE.Vector3(pos.x, -0.35, pos.z));
    root.add(fin);

    const accentMat = makeGlowMat(palette.stageCool[sideIdx], palette.isLight ? 0.78 : 0.85, palette);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, height - 0.5, 0.06), accentMat);
    const stripPos = arcPosition(yaw, 0, 13.52);
    placeOnWall(strip, new THREE.Vector3(stripPos.x, -0.35, stripPos.z));
    root.add(strip);
    reactive.push({
      material: accentMat,
      side: sideIdx,
      baseOpacity: 0.85,
      pulseBoost: 0.75,
      targetObject: strip,
      pulseScaleX: 0.35,
    });
  });
  finFrameMat.dispose();

  // Subtle horizontal horizon divider bar at eye-level baseline
  const barMat = makeGlowMat(palette.stageCool[0], palette.isLight ? 0.55 : 0.48, palette);
  const lowerRim = new THREE.Mesh(
    new THREE.TorusGeometry(ARENA_WALL_RADIUS - 0.22, 0.032, 8, 64, ARENA_WALL_ANGLE * 2),
    barMat,
  );
  lowerRim.rotation.x = Math.PI / 2;
  lowerRim.rotation.z = Math.PI / 2 - ARENA_WALL_ANGLE;
  lowerRim.position.y = -4.05;
  root.add(lowerRim);
  reactive.push({ material: barMat, side: 0, baseOpacity: 0.65, pulseBoost: 0.65 });
}

function buildNeonTorii(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
  updaters: CustomUpdater[],
): void {
  addStandardFloor(root, palette, 44);
  addCurvedWall(root, palette, palette.isLight ? 0.72 : 0.46, 10, 0.8);
  addElevationGuides(root, palette, 9, false);

  const pillarMat = new THREE.MeshStandardMaterial({
    color: palette.structurePrimary,
    roughness: 0.48,
    metalness: 0.28,
  });

  // Layered glowing torii gates stepping back along the approach path
  const gates: THREE.Group[] = [];
  for (let g = 0; g < 3; g++) {
    const gate = new THREE.Group();
    const z = -6.8 - g * 3.4;
    const halfSpan = 4.6 + g * 1.15;
    const height = 7.4 + g * 0.9;
    const sideIdx = (g % 2) as 0 | 1;

    for (const sign of [-1, 1]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, height, 12), pillarMat.clone());
      col.position.set(sign * halfSpan, -4.2 + height / 2, z);
      gate.add(col);
    }

    const topBeamMat = makeGlowMat(palette.stageCool[sideIdx], palette.isLight ? 0.8 : 0.88, palette);
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 2.4, 0.28, 0.36), topBeamMat);
    kasagi.position.set(0, -4.2 + height + 0.14, z);
    gate.add(kasagi);
    reactive.push({ material: topBeamMat, side: sideIdx, baseOpacity: 0.92, pulseBoost: 0.75 });

    const nukiMat = makeGlowMat(palette.stageWarm[sideIdx], palette.isLight ? 0.65 : 0.72, palette);
    const nuki = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2 + 1.2, 0.16, 0.24), nukiMat);
    nuki.position.set(0, -4.2 + height - 0.88, z);
    gate.add(nuki);
    reactive.push({ material: nukiMat, side: sideIdx, baseOpacity: 0.8, pulseBoost: 0.85 });

    root.add(gate);
    gates.push(gate);
  }
  pillarMat.dispose();

  // Floating shrine lanterns flanking the arena
  const lanterns: Array<{ group: THREE.Group; baseY: number; phase: number }> = [];
  [-0.78, -0.58, 0.58, 0.78].forEach((yaw, idx) => {
    const sideIdx: 0 | 1 = idx < 2 ? 0 : 1;
    const lantern = new THREE.Group();
    const pos = arcPosition(yaw, 0, 12.6);
    const baseY = idx % 2 === 0 ? 1.8 : -0.6;
    lantern.position.set(pos.x, baseY, pos.z);

    const coreMat = makeGlowMat(palette.stageWarm[sideIdx], 0.85, palette);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), coreMat);
    lantern.add(core);
    reactive.push({ material: coreMat, side: sideIdx, baseOpacity: 0.9, pulseBoost: 0.9, targetObject: core, pulseScaleAll: 0.18 });

    const frameMat = new THREE.LineBasicMaterial({
      color: palette.stageCool[sideIdx],
      transparent: true,
      opacity: 0.75,
      blending: fxBlend(palette),
      depthWrite: false,
    });
    const frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(0.76, 1.05, 0.76)), frameMat);
    lantern.add(frame);
    reactive.push({ material: frameMat, side: sideIdx, baseOpacity: 0.78, pulseBoost: 0.65 });

    root.add(lantern);
    lanterns.push({ group: lantern, baseY, phase: idx * 1.4 });
  });

  // Central approach stepping-stone light path
  for (let i = 0; i < 5; i++) {
    const mat = makeGlowMat(palette.stageCool[i % 2], palette.isLight ? 0.45 : 0.4, palette, THREE.DoubleSide);
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.35), mat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(0, -4.185, -3.5 - i * 2.1);
    root.add(pad);
    reactive.push({ material: mat, side: (i % 2) as 0 | 1, baseOpacity: 0.52, pulseBoost: 0.7 });
  }

  updaters.push((ctx) => {
    lanterns.forEach((item) => {
      item.group.position.y = item.baseY + Math.sin(ctx.seconds * 1.1 + item.phase) * 0.22 + ctx.pulse * 0.1;
      item.group.rotation.y = ctx.seconds * 0.45 + item.phase;
    });
    gates.forEach((gate, idx) => {
      gate.scale.set(1 + ctx.pulse * (0.014 + idx * 0.005), 1, 1);
    });
  });
}

function buildCathedralVault(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
  updaters: CustomUpdater[],
): void {
  addStandardFloor(root, palette, 48);
  addCurvedWall(root, palette, palette.wallOpacity * 0.92, 11.2, 1.1);
  addElevationGuides(root, palette, 10, false);

  const stoneMat = new THREE.MeshStandardMaterial({
    color: palette.structurePrimary,
    roughness: 0.65,
    metalness: 0.22,
  });

  // Tall Gothic flank columns with glowing lancet stained-glass panels
  [-0.92, -0.74, -0.58, 0.58, 0.74, 0.92].forEach((yaw, idx) => {
    const sideIdx: 0 | 1 = idx < 3 ? 0 : 1;
    const pos = arcPosition(yaw, 0, 13.55);
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 10.6, 8), stoneMat.clone());
    col.position.set(pos.x, 0.9, pos.z);
    root.add(col);

    const glassMat = makeGlowMat(palette.stageCool[sideIdx], palette.isLight ? 0.42 : 0.36, palette, THREE.DoubleSide);
    const lancet = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 7.6), glassMat);
    const glassPos = arcPosition(yaw + (sideIdx === 0 ? 0.06 : -0.06), 0, 13.75);
    placeOnWall(lancet, new THREE.Vector3(glassPos.x, 0.7, glassPos.z));
    root.add(lancet);
    reactive.push({ material: glassMat, side: sideIdx, baseOpacity: 0.48, pulseBoost: 0.85 });
  });
  stoneMat.dispose();

  // Vaulted pointed light ribs arching overhead
  const vaults: THREE.Group[] = [];
  for (let i = 0; i < 4; i++) {
    const vault = new THREE.Group();
    const z = -5.2 - i * 2.8;
    const mat = makeGlowMat(palette.stageCool[i % 2], 0.58, palette);
    const leftRib = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.06, 8, 32, Math.PI * 0.46), mat);
    leftRib.position.set(1.2, -0.8, z);
    leftRib.rotation.z = Math.PI * 0.52;
    vault.add(leftRib);

    const rightRib = new THREE.Mesh(new THREE.TorusGeometry(6.8, 0.06, 8, 32, Math.PI * 0.46), mat);
    rightRib.position.set(-1.2, -0.8, z);
    rightRib.rotation.z = Math.PI * 0.02;
    vault.add(rightRib);

    root.add(vault);
    vaults.push(vault);
    reactive.push({ material: mat, side: (i % 2) as 0 | 1, baseOpacity: 0.68, pulseBoost: 0.75 });
  }

  // Radiant rose window mandala suspended high in the far apse
  const roseGroup = new THREE.Group();
  roseGroup.position.set(0, 4.6, -15.2);
  [1.2, 2.0, 2.8].forEach((r, idx) => {
    const mat = makeGlowMat(palette.stageCool[idx % 2], 0.52, palette, THREE.DoubleSide);
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.055, r, idx === 0 ? 8 : 12), mat);
    roseGroup.add(ring);
    reactive.push({ material: mat, side: (idx % 2) as 0 | 1, baseOpacity: 0.65 - idx * 0.1, pulseBoost: 0.8 });
  });
  root.add(roseGroup);

  updaters.push((ctx) => {
    roseGroup.rotation.z = ctx.seconds * 0.12;
    roseGroup.scale.setScalar(1 + ctx.pulse * 0.065);
    vaults.forEach((v, idx) => {
      v.position.y = Math.sin(ctx.seconds * 0.6 + idx * 0.5) * 0.08;
    });
  });
}

function buildAbyssalDome(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
  updaters: CustomUpdater[],
): void {
  addStandardFloor(root, palette, 42);
  addCurvedWall(root, palette, palette.isLight ? 0.55 : 0.36, 10.6, 0.9);
  addElevationGuides(root, palette, 9, false);

  // Curved pressure-dome structural ribs spanning overhead
  const hullMat = new THREE.MeshStandardMaterial({
    color: palette.structurePrimary,
    roughness: 0.35,
    metalness: 0.55,
  });
  for (let i = 0; i < 4; i++) {
    const z = -5.8 - i * 3.0;
    const rib = new THREE.Mesh(new THREE.TorusGeometry(7.8 + i * 0.65, 0.15, 8, 48, Math.PI), hullMat.clone());
    rib.position.set(0, -2.4, z);
    root.add(rib);

    const sealMat = makeGlowMat(palette.stageCool[i % 2], 0.62, palette);
    const seal = new THREE.Mesh(new THREE.TorusGeometry(7.55 + i * 0.65, 0.045, 8, 48, Math.PI), sealMat);
    seal.position.set(0, -2.4, z);
    root.add(seal);
    reactive.push({ material: sealMat, side: (i % 2) as 0 | 1, baseOpacity: 0.72, pulseBoost: 0.75 });
  }
  hullMat.dispose();

  // Bioluminescent coral/kelp monolith spires along the flanks
  const fronds: Array<{ mesh: THREE.Mesh; baseRotZ: number; phase: number }> = [];
  [-0.86, -0.7, -0.58, 0.58, 0.7, 0.86].forEach((yaw, idx) => {
    const sideIdx: 0 | 1 = idx < 3 ? 0 : 1;
    const h = 4.6 + (idx % 3) * 1.5;
    const pos = arcPosition(yaw, 0, 12.9 + (idx % 2) * 0.8);
    const mat = makeGlowMat(palette.stageCool[sideIdx], 0.52, palette);
    const frond = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.36, h, 7), mat);
    frond.position.set(pos.x, -4.2 + h * 0.48, pos.z);
    const baseRotZ = (sideIdx === 0 ? -1 : 1) * 0.08;
    frond.rotation.z = baseRotZ;
    root.add(frond);
    fronds.push({ mesh: frond, baseRotZ, phase: idx * 1.1 });
    reactive.push({ material: mat, side: sideIdx, baseOpacity: 0.65, pulseBoost: 0.85 });
  });

  // Descending underwater caustic light shafts
  const shafts: Array<{ mesh: THREE.Mesh; phase: number }> = [];
  for (let i = -2; i <= 2; i++) {
    const shaftMat = makeGlowMat(palette.stageCool[Math.abs(i) % 2], palette.isLight ? 0.16 : 0.14, palette, THREE.DoubleSide);
    const shaft = new THREE.Mesh(new THREE.ConeGeometry(1.5, 11.5, 12, 1, true), shaftMat);
    shaft.position.set(i * 3.4, 2.2, -13.2 - Math.abs(i) * 1.2);
    shaft.rotation.z = i * 0.06;
    root.add(shaft);
    shafts.push({ mesh: shaft, phase: i * 0.9 });
    reactive.push({ material: shaftMat, side: (Math.abs(i) % 2) as 0 | 1, baseOpacity: 0.22, pulseBoost: 0.6 });
  }

  updaters.push((ctx) => {
    fronds.forEach((f) => {
      f.mesh.rotation.z = f.baseRotZ + Math.sin(ctx.seconds * 1.15 + f.phase) * 0.07;
    });
    shafts.forEach((s) => {
      s.mesh.rotation.y = ctx.seconds * 0.2 + s.phase;
      s.mesh.scale.set(1 + Math.sin(ctx.seconds * 0.9 + s.phase) * 0.1 + ctx.pulse * 0.08, 1, 1);
    });
  });
}

function buildDesertMonolith(
  root: THREE.Group,
  palette: ArenaPaletteSpec,
  reactive: ReactiveEntry[],
  updaters: CustomUpdater[],
): void {
  addStandardFloor(root, palette, 38);
  addCurvedWall(root, palette, palette.isLight ? 0.68 : 0.4, 10, 0.8);
  addElevationGuides(root, palette, 9, false);

  const stoneMat = new THREE.MeshStandardMaterial({
    color: palette.structurePrimary,
    roughness: 0.78,
    metalness: 0.18,
    flatShading: true,
  });

  // Flanking obelisk monoliths & distant stepped pyramids
  const pyramids: Array<[number, number, number, number, 0 | 1]> = [
    [-11.5, -18.5, 4.6, 7.2, 0],
    [11.5, -18.5, 4.6, 7.2, 1],
    [-16.2, -23.0, 6.0, 9.4, 0],
    [16.2, -23.0, 6.0, 9.4, 1],
  ];
  pyramids.forEach(([x, z, r, h, sideIdx]) => {
    const geom = new THREE.ConeGeometry(r, h, 4);
    const pyr = new THREE.Mesh(geom, stoneMat.clone());
    pyr.position.set(x, -4.2 + h / 2, z);
    pyr.rotation.y = Math.PI / 4;
    root.add(pyr);

    const edgeMat = new THREE.LineBasicMaterial({
      color: palette.stageCool[sideIdx],
      transparent: true,
      opacity: palette.isLight ? 0.55 : 0.72,
      blending: fxBlend(palette),
      depthWrite: false,
    });
    const wire = new THREE.LineSegments(new THREE.EdgesGeometry(geom), edgeMat);
    wire.position.copy(pyr.position);
    wire.rotation.copy(pyr.rotation);
    root.add(wire);
    reactive.push({ material: edgeMat, side: sideIdx, baseOpacity: 0.78, pulseBoost: 0.75 });
  });

  // Twin foreground obelisks with glowing glyph bands
  [-0.68, 0.68].forEach((yaw, idx) => {
    const sideIdx = idx as 0 | 1;
    const pos = arcPosition(yaw, 0, 13.3);
    const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.58, 8.2, 4), stoneMat.clone());
    obelisk.position.set(pos.x, -0.1, pos.z);
    obelisk.rotation.y = Math.PI / 4;
    root.add(obelisk);

    const bandMat = makeGlowMat(palette.stageWarm[sideIdx], 0.85, palette);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.12, 6.6, 0.12), bandMat);
    const bandPos = arcPosition(yaw, 0, 12.85);
    placeOnWall(band, new THREE.Vector3(bandPos.x, -0.1, bandPos.z));
    root.add(band);
    reactive.push({ material: bandMat, side: sideIdx, baseOpacity: 0.88, pulseBoost: 0.9, targetObject: band, pulseScaleX: 0.35 });
  });
  stoneMat.dispose();

  // Levitating stargate ring portal beyond the firing arc
  const gateGroup = new THREE.Group();
  gateGroup.position.set(0, 2.2, -21.5);
  const outerRingMat = makeGlowMat(palette.stageCool[0], 0.72, palette, THREE.DoubleSide);
  const outerRing = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.14, 10, 64), outerRingMat);
  gateGroup.add(outerRing);
  reactive.push({ material: outerRingMat, side: 0, baseOpacity: 0.8, pulseBoost: 0.7 });

  const innerRingMat = makeGlowMat(palette.stageWarm[1], 0.55, palette, THREE.DoubleSide);
  const innerRing = new THREE.Mesh(new THREE.RingGeometry(4.65, 4.95, 12), innerRingMat);
  gateGroup.add(innerRing);
  reactive.push({ material: innerRingMat, side: 1, baseOpacity: 0.68, pulseBoost: 0.85 });
  root.add(gateGroup);

  updaters.push((ctx) => {
    innerRing.rotation.z = ctx.seconds * 0.22;
    gateGroup.position.y = 2.2 + Math.sin(ctx.seconds * 0.7) * 0.25;
    gateGroup.scale.setScalar(1 + ctx.pulse * 0.045);
  });
}

/* =========================
   ATMOSPHERES (6 distinct)
   ========================= */

function buildAtmosphere(
  root: THREE.Group,
  combo: ArenaThemeCombo,
  updaters: CustomUpdater[],
): void {
  const { palette, atmosphere } = combo;
  const blending = fxBlend(palette);

  if (atmosphere.id === 'floating_motes') {
    const count = 76;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const p = arcPosition(Math.sin(i * 8.9) * 0.94, Math.cos(i * 4.6) * 0.31, 10.6 + (i % 8) * 0.35);
      positions[i * 3] = p.x;
      positions[i * 3 + 1] = p.y;
      positions[i * 3 + 2] = p.z;
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: palette.stageCool[0],
      size: 0.065,
      opacity: 0.38,
      transparent: true,
      depthWrite: false,
      blending,
    });
    const motes = new THREE.Points(geom, mat);
    root.add(motes);
    updaters.push((ctx, coolA, _coolB, _warmA, warmB, intensity) => {
      motes.position.y = Math.sin(ctx.seconds * 0.58) * 0.16 + ctx.pulse * (0.1 + ctx.energy * 0.16);
      mat.color.copy(coolA).lerp(warmB, ctx.energy);
      mat.opacity = Math.min(0.9, intensity * (palette.isLight ? 0.95 : 0.85));
      mat.size = 0.05 + ctx.pulse * 0.028 + ctx.comboTier * 0.009;
    });
    return;
  }

  if (atmosphere.id === 'starfield_warp') {
    const starCount = 180;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const yaw = (((i * 0.6180339) % 1) - 0.5) * 2.4;
      const pitch = -0.15 + (((i * 0.381966) % 1)) * 0.72;
      const r = 16.5 + (i % 11) * 1.15;
      const p = arcPosition(yaw, pitch, r);
      starPos[i * 3] = p.x;
      starPos[i * 3 + 1] = p.y;
      starPos[i * 3 + 2] = p.z;
    }
    const starGeom = new THREE.BufferGeometry();
    starGeom.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: palette.stageCool[0],
      size: 0.08,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      blending,
    });
    const stars = new THREE.Points(starGeom, starMat);
    root.add(stars);

    // Subtle radial warp streaks in the upper/outer field
    const streakCount = 30;
    const streakData = Array.from({ length: streakCount }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const yaw = side * (0.48 + ((i * 0.29) % 0.58));
      const pitch = -0.18 + ((i * 0.43) % 0.62);
      const depth = 6 + (i % 10) * 1.9;
      return { yaw, pitch, depth, speed: 3.4 + (i % 5) * 1.1 };
    });
    const streakCoords = new Float32Array(streakCount * 6);
    const streakGeom = new THREE.BufferGeometry();
    streakGeom.setAttribute('position', new THREE.BufferAttribute(streakCoords, 3));
    const streakMat = new THREE.LineBasicMaterial({
      color: palette.stageCool[1],
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      blending,
    });
    const streaks = new THREE.LineSegments(streakGeom, streakMat);
    root.add(streaks);

    const tmpA = new THREE.Vector3();
    const tmpB = new THREE.Vector3();
    updaters.push((ctx, coolA, coolB, warmA, warmB, intensity) => {
      stars.rotation.y = Math.sin(ctx.seconds * 0.08) * 0.06;
      starMat.color.copy(coolA).lerp(warmA, ctx.energy * 0.65);
      starMat.opacity = Math.min(0.92, 0.35 + intensity * 0.75);
      starMat.size = 0.065 + ctx.pulse * 0.032;

      const attr = streakGeom.getAttribute('position') as THREE.BufferAttribute;
      const speedMul = 1 + ctx.energy * 1.4 + ctx.comboTier * 0.35;
      streakData.forEach((s, i) => {
        s.depth -= ctx.dt * s.speed * speedMul;
        if (s.depth < 3.5) s.depth = 23;
        const len = 0.65 + ctx.energy * 0.9 + ctx.pulse * 0.4;
        arcPosition(s.yaw, s.pitch, s.depth, tmpA);
        arcPosition(s.yaw, s.pitch, s.depth + len, tmpB);
        attr.setXYZ(i * 2, tmpA.x, tmpA.y, tmpA.z);
        attr.setXYZ(i * 2 + 1, tmpB.x, tmpB.y, tmpB.z);
      });
      attr.needsUpdate = true;
      streakMat.color.copy(coolB).lerp(warmB, ctx.energy);
      streakMat.opacity = Math.min(0.75, 0.16 + intensity * 0.65);
    });
    return;
  }

  if (atmosphere.id === 'aurora_ribbons') {
    const ribbons: Array<{
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      baseY: number;
      radius: number;
      phase: number;
      side: 0 | 1;
    }> = [];
    for (let r = 0; r < 3; r++) {
      const segs = 44;
      const geom = new THREE.PlaneGeometry(1, 1.35, segs, 1);
      const mat = makeGlowMat(palette.stageCool[r % 2], palette.isLight ? 0.24 : 0.28, palette, THREE.DoubleSide);
      const mesh = new THREE.Mesh(geom, mat);
      root.add(mesh);
      ribbons.push({
        mesh,
        mat,
        baseY: 4.5 + r * 1.05,
        radius: 15.5 + r * 2.0,
        phase: r * 2.1,
        side: (r % 2) as 0 | 1,
      });
    }

    updaters.push((ctx, coolA, coolB, warmA, warmB, intensity) => {
      ribbons.forEach((rib, rIdx) => {
        const pos = rib.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        const cols = 45;
        for (let row = 0; row < 2; row++) {
          const yOff = row === 0 ? 0.72 : -0.72;
          for (let col = 0; col < cols; col++) {
            const u = col / (cols - 1);
            const yaw = lerp(-1.12, 1.12, u);
            const wave = Math.sin(u * 5.2 + ctx.seconds * (0.7 + rIdx * 0.15) + rib.phase) * 0.55;
            const sway = Math.cos(u * 3.1 - ctx.seconds * 0.5 + rib.phase) * 0.6;
            const r = rib.radius + sway;
            const x = r * Math.sin(yaw);
            const z = -r * Math.cos(yaw);
            const y = rib.baseY + wave + yOff * (1 + ctx.pulse * 0.28);
            pos.setXYZ(row * cols + col, x, y, z);
          }
        }
        pos.needsUpdate = true;
        const cool = rib.side === 0 ? coolA : coolB;
        const warm = rib.side === 0 ? warmA : warmB;
        rib.mat.color.copy(cool).lerp(warm, ctx.energy);
        rib.mat.opacity = Math.min(0.55, (palette.isLight ? 0.18 : 0.16) + intensity * 0.42);
      });
    });
    return;
  }

  if (atmosphere.id === 'rising_embers') {
    const count = 92;
    const seeds = Array.from({ length: count }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const yaw = side * (0.44 + ((i * 0.19) % 0.62));
      const radius = 10.5 + (i % 9) * 0.55;
      return {
        yaw,
        radius,
        y: -4.1 + ((i * 0.73) % 10.4),
        speed: 0.75 + (i % 6) * 0.28,
        drift: 0.6 + (i % 4) * 0.35,
        phase: i * 1.37,
      };
    });
    const positions = new Float32Array(count * 3);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: palette.stageWarm[0],
      size: 0.085,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      blending,
    });
    const points = new THREE.Points(geom, mat);
    root.add(points);

    updaters.push((ctx, coolA, _coolB, warmA, warmB, intensity) => {
      const attr = geom.getAttribute('position') as THREE.BufferAttribute;
      const surge = 1 + ctx.pulse * 1.4 + ctx.energy * 0.85;
      seeds.forEach((e, i) => {
        e.y += ctx.dt * e.speed * surge;
        if (e.y > 6.4) e.y = -4.1;
        const yaw = e.yaw + Math.sin(ctx.seconds * e.drift + e.phase) * 0.045;
        attr.setXYZ(i, e.radius * Math.sin(yaw), e.y, -e.radius * Math.cos(yaw));
      });
      attr.needsUpdate = true;
      mat.color.copy(warmA).lerp(coolA, 0.25 * (1 - ctx.energy)).lerp(warmB, ctx.pulse * 0.35);
      mat.opacity = Math.min(0.95, 0.38 + intensity * 0.75);
      mat.size = 0.068 + ctx.pulse * 0.036 + ctx.comboTier * 0.008;
    });
    return;
  }

  if (atmosphere.id === 'digital_rain') {
    const count = 44;
    const drops = Array.from({ length: count }, (_, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const yaw = side * (0.56 + ((i * 0.13) % 0.48));
      const radius = 11.4 + (i % 6) * 0.55;
      return {
        yaw,
        radius,
        y: -4 + ((i * 1.13) % 10.6),
        length: 0.65 + (i % 4) * 0.35,
        speed: 2.1 + (i % 5) * 0.7,
      };
    });
    const coords = new Float32Array(count * 6);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(coords, 3));
    const mat = new THREE.LineBasicMaterial({
      color: palette.stageCool[0],
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending,
    });
    const lines = new THREE.LineSegments(geom, mat);
    root.add(lines);

    updaters.push((ctx, coolA, _coolB, warmA, _warmB, intensity) => {
      const attr = geom.getAttribute('position') as THREE.BufferAttribute;
      const speedMul = 1 + ctx.energy * 0.75 + ctx.comboTier * 0.2;
      drops.forEach((d, i) => {
        d.y -= ctx.dt * d.speed * speedMul;
        if (d.y < -4.2) d.y = 6.6;
        const x = d.radius * Math.sin(d.yaw);
        const z = -d.radius * Math.cos(d.yaw);
        attr.setXYZ(i * 2, x, d.y, z);
        attr.setXYZ(i * 2 + 1, x, d.y + d.length * (1 + ctx.pulse * 0.4), z);
      });
      attr.needsUpdate = true;
      mat.color.copy(coolA).lerp(warmA, ctx.energy);
      mat.opacity = Math.min(0.82, 0.22 + intensity * 0.72);
    });
    return;
  }

  if (atmosphere.id === 'drifting_petals') {
    const count = 42;
    const petalGeom = new THREE.PlaneGeometry(0.24, 0.13);
    const petalGroup = new THREE.Group();
    const petals: Array<{
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      yaw: number;
      radius: number;
      y: number;
      fallSpeed: number;
      swayFreq: number;
      phase: number;
      side: 0 | 1;
    }> = [];
    for (let i = 0; i < count; i++) {
      const side = (i % 2) as 0 | 1;
      const yaw = (side === 0 ? -1 : 1) * (0.32 + ((i * 0.23) % 0.76));
      const radius = 9.8 + (i % 7) * 0.7;
      const y = -3.8 + ((i * 0.83) % 10.6);
      const mat = makeGlowMat(palette.stageWarm[side], palette.isLight ? 0.58 : 0.65, palette, THREE.DoubleSide);
      const mesh = new THREE.Mesh(petalGeom.clone(), mat);
      petalGroup.add(mesh);
      petals.push({
        mesh,
        mat,
        yaw,
        radius,
        y,
        fallSpeed: 0.48 + (i % 5) * 0.14,
        swayFreq: 0.9 + (i % 4) * 0.28,
        phase: i * 1.17,
        side,
      });
    }
    petalGeom.dispose();
    root.add(petalGroup);

    updaters.push((ctx, coolA, coolB, warmA, warmB, intensity) => {
      const wind = 1 + ctx.energy * 0.7;
      petals.forEach((p) => {
        p.y -= ctx.dt * p.fallSpeed * wind;
        if (p.y < -4.2) p.y = 6.6;
        const yaw = p.yaw + Math.sin(ctx.seconds * p.swayFreq + p.phase) * 0.085;
        p.mesh.position.set(p.radius * Math.sin(yaw), p.y, -p.radius * Math.cos(yaw));
        p.mesh.rotation.set(
          ctx.seconds * 1.1 + p.phase,
          ctx.seconds * 0.85 + p.phase * 0.7,
          Math.sin(ctx.seconds * 1.4 + p.phase) * 0.8,
        );
        p.mesh.scale.setScalar(0.9 + ctx.pulse * 0.28);
        const cool = p.side === 0 ? coolA : coolB;
        const warm = p.side === 0 ? warmA : warmB;
        p.mat.color.copy(warm).lerp(cool, 0.3 * (1 - ctx.energy));
        p.mat.opacity = Math.min(0.88, (palette.isLight ? 0.42 : 0.34) + intensity * 0.62);
      });
    });
    return;
  }

  if (atmosphere.id === 'plasma_arcs') {
    const arcCount = 10;
    const segs = 10;
    const arcs: Array<{
      line: THREE.Line;
      mat: THREE.LineBasicMaterial;
      side: 0 | 1;
      yawA: number;
      yawB: number;
      yA: number;
      yB: number;
      radius: number;
      phase: number;
    }> = [];
    for (let i = 0; i < arcCount; i++) {
      const side = (i % 2) as 0 | 1;
      const sign = side === 0 ? -1 : 1;
      const yawA = sign * (0.58 + (i % 3) * 0.12);
      const yawB = yawA + sign * 0.14;
      const yA = -2.2 + (i % 5) * 1.65;
      const yB = yA + 1.1 + (i % 2) * 0.7;
      const radius = 12.2 + (i % 3) * 0.55;
      const coords = new Float32Array((segs + 1) * 3);
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(coords, 3));
      const mat = new THREE.LineBasicMaterial({
        color: palette.stageCool[side],
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        blending,
      });
      const line = new THREE.Line(geom, mat);
      root.add(line);
      arcs.push({ line, mat, side, yawA, yawB, yA, yB, radius, phase: i * 2.3 });
    }

    updaters.push((ctx, coolA, coolB, warmA, warmB, intensity) => {
      const stepTime = Math.floor(ctx.seconds * 14);
      arcs.forEach((a, idx) => {
        const attr = a.line.geometry.getAttribute('position') as THREE.BufferAttribute;
        const jitterAmp = 0.24 + ctx.pulse * 0.36 + ctx.energy * 0.2;
        for (let s = 0; s <= segs; s++) {
          const t = s / segs;
          const endMask = Math.sin(t * Math.PI);
          const yaw = lerp(a.yawA, a.yawB, t);
          const hash = Math.sin(stepTime * 12.9898 + idx * 78.233 + s * 37.719 + a.phase);
          const hash2 = Math.cos(stepTime * 9.31 + idx * 41.1 + s * 19.7);
          const x = a.radius * Math.sin(yaw) + hash * jitterAmp * endMask;
          const y = lerp(a.yA, a.yB, t) + hash2 * jitterAmp * 0.85 * endMask;
          const z = -a.radius * Math.cos(yaw) + hash * jitterAmp * 0.5 * endMask;
          attr.setXYZ(s, x, y, z);
        }
        attr.needsUpdate = true;
        const cool = a.side === 0 ? coolA : coolB;
        const warm = a.side === 0 ? warmA : warmB;
        a.mat.color.copy(cool).lerp(warm, ctx.energy * 0.75 + ctx.pulse * 0.25);
        a.mat.opacity = Math.min(0.95, 0.22 + ctx.pulse * 0.65 + intensity * 0.35);
      });
    });
    return;
  }

  if (atmosphere.id === 'sonic_waves') {
    const waveCount = 5;
    const waves: Array<{
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      offset: number;
      side: 0 | 1;
    }> = [];
    for (let i = 0; i < waveCount; i++) {
      const side = (i % 2) as 0 | 1;
      const mat = makeGlowMat(palette.stageCool[side], 0.45, palette, THREE.DoubleSide);
      const mesh = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.0, 64), mat);
      mesh.position.set(0, 0.9, -15.6);
      root.add(mesh);
      waves.push({ mesh, mat, offset: i / waveCount, side });
    }

    updaters.push((ctx, coolA, coolB, warmA, warmB, intensity) => {
      const speed = 0.28 + ctx.energy * 0.16;
      waves.forEach((w) => {
        const phase = (ctx.seconds * speed + w.offset) % 1;
        const radius = 1.6 + phase * 11.5;
        w.mesh.scale.setScalar(radius + ctx.pulse * 0.45);
        w.mesh.position.z = -15.8 + phase * 3.2;
        const envelope = Math.sin(phase * Math.PI);
        const cool = w.side === 0 ? coolA : coolB;
        const warm = w.side === 0 ? warmA : warmB;
        w.mat.color.copy(cool).lerp(warm, ctx.energy);
        w.mat.opacity = Math.min(0.75, envelope * ((palette.isLight ? 0.35 : 0.25) + intensity * 0.58));
      });
    });
    return;
  }

  // orbit_rings: elevated celestial pulse rings + rotating crystal shards along the flanks
  const skyRings = new THREE.Group();
  skyRings.position.set(0, 5.6, -12.2);
  const ringMats: THREE.MeshBasicMaterial[] = [];
  [2.8, 4.4, 6.1].forEach((r, idx) => {
    const mat = makeGlowMat(palette.stageCool[idx % 2], 0.45, palette, THREE.DoubleSide);
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.045, r, 64), mat);
    ring.rotation.x = Math.PI / 2 + (idx - 1) * 0.14;
    skyRings.add(ring);
    ringMats.push(mat);
  });
  root.add(skyRings);

  const shardGroup = new THREE.Group();
  const shardGeom = new THREE.OctahedronGeometry(0.16, 0);
  const shardMats: THREE.MeshBasicMaterial[] = [];
  const shardMeta: Array<{ mesh: THREE.Mesh; yaw: number; baseY: number; radius: number; phase: number }> = [];
  for (let i = 0; i < 20; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const yaw = side * (0.54 + ((i * 0.17) % 0.45));
    const radius = 11.2 + (i % 5) * 0.65;
    const baseY = -1.8 + ((i * 0.71) % 6.2);
    const mat = makeGlowMat(palette.stageCool[i % 2], 0.6, palette);
    const mesh = new THREE.Mesh(shardGeom.clone(), mat);
    shardGroup.add(mesh);
    shardMats.push(mat);
    shardMeta.push({ mesh, yaw, baseY, radius, phase: i * 0.9 });
  }
  shardGeom.dispose();
  root.add(shardGroup);

  updaters.push((ctx, coolA, coolB, warmA, warmB, intensity) => {
    skyRings.rotation.y = ctx.seconds * 0.18;
    skyRings.scale.setScalar(1 + ctx.pulse * 0.075);
    ringMats.forEach((mat, idx) => {
      mat.color.copy(idx % 2 === 0 ? coolA : coolB).lerp(idx % 2 === 0 ? warmA : warmB, ctx.energy);
      mat.opacity = Math.min(0.85, (0.3 + intensity * 0.65) * (1 - idx * 0.14));
    });
    shardMeta.forEach((item, idx) => {
      const y = item.baseY + Math.sin(ctx.seconds * 1.1 + item.phase) * 0.35 + ctx.pulse * 0.14;
      item.mesh.position.set(item.radius * Math.sin(item.yaw), y, -item.radius * Math.cos(item.yaw));
      item.mesh.rotation.set(ctx.seconds * 0.8 + item.phase, ctx.seconds * 1.1, 0);
      item.mesh.scale.setScalar(0.85 + ctx.pulse * 0.35);
      const mat = shardMats[idx];
      mat.color.copy(idx % 2 === 0 ? coolA : coolB).lerp(idx % 2 === 0 ? warmA : warmB, ctx.energy);
      mat.opacity = Math.min(0.85, 0.25 + intensity * 0.65);
    });
  });
}

export function buildArena(scene: THREE.Scene, combo: ArenaThemeCombo): ArenaHandle {
  const { palette, architecture } = combo;
  scene.background = new THREE.Color(palette.sky);
  scene.fog = new THREE.Fog(palette.fogColor, palette.fogNear, palette.fogFar);

  const root = new THREE.Group();
  const reactive: ReactiveEntry[] = [];
  const updaters: CustomUpdater[] = [];

  addBaseLighting(root, palette);

  switch (architecture.id) {
    case 'cyber_bay':
      buildCyberBay(root, palette, reactive);
      break;
    case 'synth_highway':
      buildSynthHighway(root, palette, reactive, updaters);
      break;
    case 'arctic_spire':
      buildArcticSpire(root, palette, reactive, updaters);
      break;
    case 'orbital_deck':
      buildOrbitalDeck(root, palette, reactive, updaters);
      break;
    case 'volcanic_forge':
      buildVolcanicForge(root, palette, reactive, updaters);
      break;
    case 'minimal_lab':
      buildMinimalLab(root, palette, reactive);
      break;
    case 'neon_torii':
      buildNeonTorii(root, palette, reactive, updaters);
      break;
    case 'cathedral_vault':
      buildCathedralVault(root, palette, reactive, updaters);
      break;
    case 'abyssal_dome':
      buildAbyssalDome(root, palette, reactive, updaters);
      break;
    case 'desert_monolith':
      buildDesertMonolith(root, palette, reactive, updaters);
      break;
  }

  buildAtmosphere(root, combo, updaters);
  scene.add(root);

  const coolA = new THREE.Color(palette.stageCool[0]);
  const coolB = new THREE.Color(palette.stageCool[1]);
  const warmA = new THREE.Color(palette.stageWarm[0]);
  const warmB = new THREE.Color(palette.stageWarm[1]);
  const scratch = new THREE.Color();

  return {
    combo,
    root,
    update(ctx: ArenaUpdateContext) {
      const intensity = 0.22 + ctx.pulse * 0.3 + ctx.energy * 0.2 + ctx.comboTier * 0.07;
      for (const entry of reactive) {
        const cool = entry.side === 0 ? coolA : coolB;
        const warm = entry.side === 0 ? warmA : warmB;
        scratch.copy(cool).lerp(warm, ctx.energy);
        entry.material.color.copy(scratch);
        entry.material.opacity = Math.min(
          1,
          entry.baseOpacity * (0.36 + intensity * entry.pulseBoost),
        );
        if (entry.targetObject) {
          if (entry.pulseScaleX) {
            const sx = 1 + ctx.pulse * entry.pulseScaleX;
            entry.targetObject.scale.set(sx, 1, sx);
          } else if (entry.pulseScaleAll) {
            entry.targetObject.scale.setScalar(1 + ctx.pulse * (entry.pulseScaleAll + ctx.comboTier * 0.02));
          }
        }
      }
      for (const updater of updaters) {
        updater(ctx, coolA, coolB, warmA, warmB, intensity);
      }
    },
    dispose() {
      disposeTree(root);
    },
  };
}

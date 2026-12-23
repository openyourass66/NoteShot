import * as THREE from 'three';
import type {
  GameScreen, GameSettings, HudSnapshot, JudgmentKind, LevelTarget, LoadedSongBundle, ResultsSummary, TimingCategory,
} from '../types';
import { BULLSEYE_RATIO, GOOD_WINDOW_S, ScoringEngine } from './scoring';
import { SoundEngine } from './soundEngine';
import { FirstPersonViewmodel } from './viewmodel';

export interface GameEngineCallbacks {
  onHudUpdate: (hud: HudSnapshot) => void;
  onHitFeedback(info: {
    kind: JudgmentKind;
    text?: string;
    timing?: TimingCategory;
    deltaMs?: number;
    isBullseye?: boolean;
  }): void;
  onPointerLockChange: (locked: boolean) => void;
  onSongComplete: (results: ResultsSummary) => void;
}

const RADIUS = 14;
const WALL_RADIUS = RADIUS + 0.45;
const WALL_ANGLE = 0.97;
const TARGET_COLORS = { melody: 0x00e5ff, drum: 0xff3d71 } as const;
const LONG_NOTE_S = 0.38;
const TRACER_LIFETIME_S = 0.065;
const SHIELD_FLASH_S = 0.19;
const STAGE_COOL = [new THREE.Color(0x1cc5ff), new THREE.Color(0x9e61ff)];
const STAGE_WARM = [new THREE.Color(0xff5278), new THREE.Color(0xffb24c)];
const PILLAR_OPACITIES = [1, 0.32, 0.11];
const FORWARD = new THREE.Vector3(0, 0, 1);
const { clamp, lerp } = THREE.MathUtils;

type TargetBall = THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
type TargetRing = THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
type CoreDisc = THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
type HitJudgment = Exclude<JudgmentKind, 'early_shield' | 'miss'>;

interface ActiveTarget {
  target: LevelTarget;
  group: THREE.Group;
  ball: TargetBall;
  ring: TargetRing;
  core: CoreDisc;
  accent?: TargetRing;
  harmonic?: TargetRing;
  radius: number;
  shieldAt: number;
}

interface ShotTracer {
  group: THREE.Group;
  beam: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  baseOpacity: number;
  startedAt: number;
}

interface ResonanceRipple {
  group: THREE.Group;
  rings: TargetRing[];
  duration: number;
  startedAt: number;
}

interface HitBurst {
  group: THREE.Group;
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  ring?: TargetRing;
  velocities: THREE.Vector3[];
  age: number;
}

interface TargetGuide {
  group: THREE.Group;
  path: THREE.Vector3[];
  pulse: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
}

function arcPosition(yaw: number, pitch: number, radius: number, out = new THREE.Vector3()): THREE.Vector3 {
  const horizontal = radius * Math.cos(pitch);
  return out.set(horizontal * Math.sin(yaw), radius * Math.sin(pitch), -horizontal * Math.cos(yaw));
}

function moveOnWall(object: THREE.Object3D, position: THREE.Vector3): void {
  object.position.copy(position);
  object.quaternion.setFromUnitVectors(FORWARD, position.clone().normalize().negate());
}

function clearObject(object: THREE.Object3D): void {
  object.removeFromParent();
  object.traverse(child => {
    if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points) {
      child.geometry.dispose();
      const materials: THREE.Material[] = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach(material => material.dispose());
    }
  });
}

function makeRing(inner: number, outer: number, color: number, opacity: number): TargetRing {
  return new THREE.Mesh(new THREE.RingGeometry(inner, outer, 64), new THREE.MeshBasicMaterial({
    color, opacity, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, toneMapped: false,
  }));
}

function makeArena(scene: THREE.Scene): {
  rings: THREE.Group;
  pillars: THREE.Group;
  motes: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
} {
  const sky = 0x060b18;
  scene.background = new THREE.Color(sky);
  scene.fog = new THREE.Fog(sky, 14.5, 33);
  scene.add(new THREE.HemisphereLight(0xadcbff, 0x272447, 1.15));
  const key = new THREE.DirectionalLight(0xfcf4ff, 1.9);
  key.position.set(-5, 10, 4);
  scene.add(key);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.MeshBasicMaterial({
    color: 0x070e20,
  }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -4.2;
  scene.add(floor);
  const grid = new THREE.GridHelper(70, 56, 0x00e5ff, 0x2454a3);
  grid.material.transparent = true;
  grid.material.opacity = 0.44;
  grid.material.blending = THREE.AdditiveBlending;
  grid.material.depthWrite = false;
  grid.position.y = -4.195;
  scene.add(grid);

  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(WALL_RADIUS, WALL_RADIUS, 10, 112, 1, true, Math.PI - WALL_ANGLE, WALL_ANGLE * 2),
    new THREE.MeshBasicMaterial({ color: 0x0c152a, side: THREE.BackSide }),
  );
  wall.position.y = 0.8;
  scene.add(wall);

  const guides: number[] = [];
  for (let row = 0; row <= 11; row++) {
    const pitch = -0.20 + row * 0.04;
    for (let i = 0; i < 72; i++) {
      const start = arcPosition(lerp(-WALL_ANGLE, WALL_ANGLE, i / 72), pitch, RADIUS + 0.28);
      const end = arcPosition(lerp(-WALL_ANGLE, WALL_ANGLE, (i + 1) / 72), pitch, RADIUS + 0.28);
      guides.push(start.x, start.y, start.z, end.x, end.y, end.z);
    }
  }
  const guideGeometry = new THREE.BufferGeometry();
  guideGeometry.setAttribute('position', new THREE.Float32BufferAttribute(guides, 3));
  scene.add(new THREE.LineSegments(guideGeometry, new THREE.LineBasicMaterial({
    color: 0x5176ba, transparent: true, opacity: 0.23, depthWrite: false,
  })));

  const rings = new THREE.Group();
  const pillars = new THREE.Group();
  for (const side of [-1, 1]) {
    const pillarPosition = arcPosition(side * 0.55, 0, 13.65);
    for (const width of [0.047, 0.19, 0.38]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(width, width, 7.6, 20),
        new THREE.MeshBasicMaterial({
          transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
        }));
      pillar.position.copy(pillarPosition);
      pillar.position.y = -0.35;
      pillars.add(pillar);
    }
    const frame = new THREE.Group();
    moveOnWall(frame, arcPosition(side * 0.53, 0.14, 13.5));
    for (const radius of [0.72, 1.07, 1.46]) {
      frame.add(new THREE.Mesh(new THREE.RingGeometry(radius - 0.024, radius, 64),
        new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
    }
    rings.add(frame);
  }
  scene.add(rings, pillars);

  const points: number[] = [];
  for (let i = 0; i < 58; i++) {
    const p = arcPosition(Math.sin(i * 8.9) * 0.93, Math.cos(i * 4.6) * 0.29, 11.3 + (i % 7) * 0.27);
    points.push(p.x, p.y, p.z);
  }
  const moteGeometry = new THREE.BufferGeometry();
  moteGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const motes = new THREE.Points(moteGeometry, new THREE.PointsMaterial({
    color: 0x77c5f2, size: 0.055, opacity: 0.24, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  scene.add(motes);
  return { rings, pillars, motes };
}

export class GameEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(60, 1, 0.05, 60);
  private readonly viewmodel = new FirstPersonViewmodel();
  private readonly arena = makeArena(this.scene);
  private readonly sound: SoundEngine;
  private readonly active = new Map<string, ActiveTarget>();
  private readonly guides = new Map<string, TargetGuide>();
  private readonly bursts: HitBurst[] = [];
  private readonly tracers: ShotTracer[] = [];
  private readonly ripples: ResonanceRipple[] = [];
  private readonly fading: { target: ActiveTarget; age: number }[] = [];
  private readonly aim = new THREE.Vector3(0, 0, -1);
  private readonly document: Document;
  private readonly view: Window;
  private bundle: LoadedSongBundle | null = null;
  private scoring: ScoringEngine | null = null;
  private targets: LevelTarget[] = [];
  private nextTarget = 0;
  private screen: GameScreen = 'menu';
  private settings: GameSettings;
  private frame = 0;
  private lastFrame: number | null = null;
  private lastRawTime = 0;
  private lastAudioTime = 0;
  private audioOverrun = 0;
  private songTime = 0;
  private yaw = 0;
  private pitch = 0;
  private shake = 0;
  private energy = 0;
  private locked = false;
  private wantsLock = false;
  private lockAttempt = 0;
  private legacyRawRequest = false;
  private disposed = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly audioCtx: AudioContext,
    settings: GameSettings,
    private readonly callbacks: GameEngineCallbacks,
  ) {
    this.settings = { ...settings };
    this.document = container.ownerDocument;
    this.view = this.document.defaultView ?? window;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%';
    container.appendChild(this.renderer.domElement);
    this.camera.add(this.viewmodel.root);
    this.scene.add(this.camera);
    this.sound = new SoundEngine(audioCtx, settings);

    this.document.addEventListener('pointerlockchange', this.onLockChange);
    this.document.addEventListener('pointerlockerror', this.onLockError);
    this.document.addEventListener('mousemove', this.onMouseMove);
    this.renderer.domElement.addEventListener('mousedown', this.onMouseDown);
    this.view.addEventListener('blur', this.onBlur);
    this.view.addEventListener('resize', this.resize);
    this.resize();
    this.frame = this.view.requestAnimationFrame(this.render);
  }

  loadSong(bundle: LoadedSongBundle): void {
    if (this.disposed) return;
    this.resetRun();
    this.screen = 'menu';
    this.releaseLock();
    this.bundle = bundle;
    this.scoring = new ScoringEngine(bundle.level);
    this.targets = [...bundle.level.targets].sort((a, b) => a.spawnTime - b.spawnTime);
    this.sound.loadMusic(bundle.audioBuffer);
    this.publishHud();
  }

  start(): void {
    if (this.disposed || !this.bundle || this.screen === 'playing') return;
    this.restart();
  }

  pause(): void {
    if (this.screen !== 'playing') return;
    this.advance();
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.sound.pauseMusic();
    this.releaseLock();
    this.publishHud();
  }

  resume(): void {
    if (this.screen !== 'paused') return;
    this.sound.resumeMusic();
    this.lastRawTime = this.sound.getRawMusicTime();
    this.lastAudioTime = this.audioCtx.currentTime;
    this.screen = 'playing';
    this.publishHud();
  }

  restart(): void {
    if (this.disposed || !this.bundle) return;
    this.resetRun();
    this.screen = 'playing';
    this.sound.startMusic();
    this.lastAudioTime = this.audioCtx.currentTime;
    this.advance();
    this.publishHud();
  }

  stop(): void {
    if (this.disposed) return;
    this.screen = 'menu';
    this.resetRun();
    this.releaseLock();
    this.publishHud();
  }

  requestLock(): void {
    const canvas = this.renderer.domElement;
    if (this.disposed || this.document.pointerLockElement === canvas || !canvas.requestPointerLock) return;
    this.wantsLock = true;
    this.legacyRawRequest = false;
    const attempt = ++this.lockAttempt;
    try {
      const result = canvas.requestPointerLock({ unadjustedMovement: true });
      if (result) void result.catch(() => this.requestStandardLock(attempt));
      else this.legacyRawRequest = true;
    } catch {
      this.requestStandardLock(attempt);
    }
  }

  updateSettings(settings: GameSettings): void {
    if (this.disposed) return;
    this.settings = { ...settings };
    this.sound.updateSettings(settings);
  }

  resize = (): void => {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setPixelRatio(Math.min(2, this.view.devicePixelRatio || 1));
    this.renderer.setSize(width, height, false);
    // Retain the horizontal playfield when the container becomes narrow.
    this.camera.aspect = width / height;
    this.camera.fov = Math.max(54, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(0.59) / this.camera.aspect)));
    this.camera.updateProjectionMatrix();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.view.cancelAnimationFrame(this.frame);
    this.document.removeEventListener('pointerlockchange', this.onLockChange);
    this.document.removeEventListener('pointerlockerror', this.onLockError);
    this.document.removeEventListener('mousemove', this.onMouseMove);
    this.renderer.domElement.removeEventListener('mousedown', this.onMouseDown);
    this.view.removeEventListener('blur', this.onBlur);
    this.view.removeEventListener('resize', this.resize);
    this.releaseLock();
    this.sound.dispose();
    this.clearTargets();
    this.bundle = null;
    this.scoring = null;
    this.targets = [];
    clearObject(this.scene);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private requestStandardLock(attempt: number): void {
    if (this.disposed || !this.wantsLock || attempt !== this.lockAttempt || this.locked) return;
    this.legacyRawRequest = false;
    try {
      const result = this.renderer.domElement.requestPointerLock();
      if (result) void result.catch(() => {});
    } catch {
      // The caller can retry on the next user gesture.
    }
  }

  private releaseLock(): void {
    this.wantsLock = false;
    this.legacyRawRequest = false;
    this.lockAttempt++;
    if (this.document.pointerLockElement === this.renderer.domElement) this.document.exitPointerLock();
  }

  private onLockError = (): void => {
    if (this.legacyRawRequest) this.requestStandardLock(this.lockAttempt);
  };

  private onLockChange = (): void => {
    const locked = this.document.pointerLockElement === this.renderer.domElement;
    if (locked && !this.wantsLock) {
      this.releaseLock();
      return;
    }
    if (this.locked === locked) return;
    this.locked = locked;
    this.legacyRawRequest = false;
    if (!locked && this.screen === 'playing') this.pause();
    this.callbacks.onPointerLockChange(locked);
  };

  private onMouseMove = (event: MouseEvent): void => {
    if (!this.locked || this.screen !== 'playing') return;
    const dx = clamp(event.movementX, -120, 120);
    const dy = clamp(event.movementY, -120, 120);
    const sensitivity = 0.0021 * this.settings.sensitivity;
    this.yaw = clamp(this.yaw + dx * sensitivity, -1.05, 1.05);
    this.pitch = clamp(this.pitch - dy * sensitivity, -0.52, 0.55);
    this.viewmodel.addLookDelta(dx, dy);
    arcPosition(this.yaw, this.pitch, 1, this.aim);
  };

  private onMouseDown = (event: MouseEvent): void => {
    if (event.button !== 0 || !this.locked || this.screen !== 'playing') return;
    this.advance();
    const scoring = this.scoring;
    if (!scoring || this.screen !== 'playing') return;

    const time = this.songTime;
    let hit: { active: ActiveTarget; depth: number; isBullseye: boolean } | undefined;
    let shield: { active: ActiveTarget; depth: number } | undefined;
    for (const active of this.active.values()) {
      if (!active.group.visible) continue;
      const { target, radius } = active;
      const center = active.group.position;
      const projection = this.aim.dot(center);
      if (projection <= 0) continue;
      const perpendicularSq = Math.max(0, center.lengthSq() - projection * projection);
      const perpendicularDist = Math.sqrt(perpendicularSq);
      const hitRadius = radius * 1.15;
      if (perpendicularDist > hitRadius) continue;
      const depth = projection - Math.sqrt(Math.max(0, radius * radius - perpendicularSq));

      if (time >= target.beatTime - GOOD_WINDOW_S) {
        if (!hit || target.beatTime < hit.active.target.beatTime) {
          hit = { active, depth, isBullseye: perpendicularDist <= hitRadius * BULLSEYE_RATIO };
        }
      } else if (!shield || target.beatTime < shield.active.target.beatTime) {
        shield = { active, depth };
      }
    }

    if (hit) {
      const { active, depth, isBullseye } = hit;
      const { target } = active;
      const { judgment, timing, deltaMs } = scoring.registerHit(target, time, isBullseye);
      const color = TARGET_COLORS[target.source];
      const critical = judgment === 'crit_perfect';
      this.viewmodel.triggerShot(color, critical ? 'crit' : target.isAccent ? 'accent' : 'normal');
      this.traceShot(depth, critical ? 0xfff3b0 : color, critical, critical ? 0.96 : 0.78);
      this.burstAt(active.group.position, color, judgment);
      if (target.noteDuration >= LONG_NOTE_S) this.addResonance(active.group.position, target.noteDuration);
      if (target.source === 'drum') this.sound.playDrumHit(judgment, target.velocity, target.isAccent);
      else this.sound.playMelodyHit(target.midiPitch, judgment, target.velocity, target.noteDuration, target.isAccent);
      this.removeTarget(active);
      this.callbacks.onHitFeedback({
        kind: judgment, text: critical ? 'CRIT PERFECT' : judgment.toUpperCase(),
        timing, deltaMs, isBullseye,
      });
    } else if (shield) {
      shield.active.shieldAt = time;
      this.viewmodel.triggerShot(0xffb703, 'normal');
      this.traceShot(shield.depth, 0xffd166, false, 0.52);
      scoring.registerEarlyShield();
      this.sound.playEarlyShield();
      this.callbacks.onHitFeedback({
        kind: 'early_shield', text: 'TOO EARLY', timing: 'early',
        deltaMs: (time - shield.active.target.beatTime) * 1000,
      });
    } else {
      const horizontal = Math.hypot(this.aim.x, this.aim.z);
      this.viewmodel.triggerShot(0xc8dcf8, 'miss');
      this.traceShot(WALL_RADIUS / horizontal, 0xe2efff, false, 0.28);
      scoring.registerEmptyShot();
      this.sound.playMissMuted();
      this.callbacks.onHitFeedback({ kind: 'miss' });
    }
  };

  private onBlur = (): void => this.pause();

  private resetRun(): void {
    this.sound.stopMusic();
    this.scoring?.reset();
    this.clearTargets();
    this.nextTarget = 0;
    this.lastRawTime = 0;
    this.audioOverrun = 0;
    this.songTime = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.shake = 0;
    this.aim.set(0, 0, -1);
    this.viewmodel.reset();
  }

  private clearTargets(): void {
    this.active.forEach(active => clearObject(active.group));
    this.active.clear();
    this.guides.forEach(guide => clearObject(guide.group));
    this.guides.clear();
    this.bursts.forEach(burst => clearObject(burst.group));
    this.bursts.length = 0;
    this.tracers.forEach(tracer => clearObject(tracer.group));
    this.tracers.length = 0;
    this.ripples.forEach(ripple => clearObject(ripple.group));
    this.ripples.length = 0;
    this.fading.forEach(fade => clearObject(fade.target.group));
    this.fading.length = 0;
  }

  private sectionAt(songTime: number) {
    return this.bundle?.level.sections.find(section => songTime >= section.start && songTime < section.end);
  }

  private spawn(target: LevelTarget): void {
    const color = TARGET_COLORS[target.source];
    const radius = target.isAccent ? 0.52 : 0.46;
    const group = new THREE.Group();
    const ball = new THREE.Mesh(new THREE.SphereGeometry(radius, 28, 20), new THREE.MeshStandardMaterial({
      color, emissive: color, emissiveIntensity: 0.32, roughness: 0.3,
      transparent: true, opacity: 0.36, depthWrite: false,
    }));
    const core = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.40, 40), new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.48, depthWrite: false, toneMapped: false,
    }));
    const ring = makeRing(1, 1.055, color, 0.54);
    ring.position.z = 0.085;
    group.add(ball, ring, core);
    let accent: TargetRing | undefined;
    if (target.isAccent) {
      const color = target.source === 'drum' ? 0xffc66c : 0xff4d83;
      accent = makeRing(radius * 1.18, radius * 1.30, color, 0.62);
      accent.position.z = 0.1;
      group.add(accent);
    }
    let harmonic: TargetRing | undefined;
    if (target.noteDuration >= LONG_NOTE_S) {
      harmonic = makeRing(radius * 1.41, radius * 1.45, 0xa8ffff, 0.32);
      harmonic.position.z = 0.07;
      group.add(harmonic);
    }
    moveOnWall(group, arcPosition(target.yaw, target.pitch, RADIUS));
    this.scene.add(group);
    this.active.set(target.id, { target, group, ball, ring, core, accent, harmonic, radius, shieldAt: -Infinity });
  }

  private advance(): void {
    const scoring = this.scoring;
    const bundle = this.bundle;
    if (!scoring || !bundle) return;
    const rawTime = this.sound.getRawMusicTime();
    const audioTime = this.audioCtx.currentTime;
    const duration = bundle.audioBuffer.duration;
    if (rawTime >= duration) {
      // The audible playhead can still be inside the last judgment window when the source ends.
      this.audioOverrun += Math.max(0, audioTime - this.lastAudioTime - (duration - this.lastRawTime));
    }
    this.lastRawTime = rawTime;
    this.lastAudioTime = audioTime;
    const time = this.songTime = this.sound.getSongTime() + this.audioOverrun;

    while (this.nextTarget < this.targets.length && this.targets[this.nextTarget].spawnTime <= time) {
      const target = this.targets[this.nextTarget++];
      if (time > target.beatTime + GOOD_WINDOW_S) this.miss(target);
      else this.spawn(target);
    }

    for (const active of this.active.values()) {
      const { target } = active;
      active.group.visible = time >= target.spawnTime;
      if (time > target.beatTime + GOOD_WINDOW_S) {
        this.removeTarget(active, true);
        this.miss(target);
      } else {
        this.updateHead(active, time);
      }
    }
    this.updateGuides(time);

    if (rawTime >= duration && time >= duration && !this.active.size && this.nextTarget === this.targets.length) {
      this.screen = 'results';
      this.releaseLock();
      this.publishHud();
      this.callbacks.onSongComplete(scoring.buildResults());
    }
  }

  private updateHead(active: ActiveTarget, time: number): void {
    const { target, ball, ring, core, accent, harmonic, radius } = active;
    const color = TARGET_COLORS[target.source];
    const armed = time >= target.beatTime - GOOD_WINDOW_S;
    const lead = Math.max(0.001, target.beatTime - target.spawnTime);
    const approach = clamp((target.beatTime - time) / lead, 0, 1);
    const flash = 1 - clamp((time - active.shieldAt) / SHIELD_FLASH_S, 0, 1);
    const ignition = 1 - clamp((time - (target.beatTime - GOOD_WINDOW_S)) / 0.12, 0, 1);

    ball.material.opacity = armed ? 1 : 0.36 + flash * 0.24;
    ball.material.transparent = !armed;
    ball.material.depthWrite = armed;
    ball.material.emissive.setHex(flash > 0.55 ? 0xafceff : color);
    ball.material.emissiveIntensity = (armed ? 0.98 + ignition * 0.45 : 0.32) + flash * 0.72;
    ball.position.z = -Math.sin(flash * Math.PI) * 0.22;

    core.position.z = ball.position.z + radius + 0.012;
    core.material.color.setHex(armed || flash > 0.45 ? 0xf6ffff : color);
    core.material.opacity = armed ? 1 : 0.48 + flash * 0.46;
    core.scale.setScalar(1 + (armed ? ignition * 0.13 : flash * 0.08));

    ring.material.color.setHex(armed || flash > 0 ? 0xeefdff : color);
    ring.material.opacity = armed ? 0.92 : 0.48 + flash * 0.47;
    ring.scale.setScalar(radius * (1.05 + approach * 1.6 + flash * 0.48));
    if (accent) {
      accent.material.opacity = (armed ? 0.82 : 0.52) + 0.1 * Math.cos(time * 12);
      accent.scale.setScalar(1 + (armed ? ignition * 0.14 : flash * 0.16));
    }
    if (harmonic) {
      const shimmer = Math.sin(time * 8);
      harmonic.material.opacity = (armed ? 0.58 : 0.32) + shimmer * 0.09;
      harmonic.scale.setScalar(1 + shimmer * 0.03);
    }
  }

  private miss(target: LevelTarget): void {
    this.scoring?.registerMiss(target);
    this.sound.playMissMuted();
    this.callbacks.onHitFeedback({ kind: 'miss' });
  }

  private removeTarget(active: ActiveTarget, fade = false): void {
    const { id } = active.target;
    this.active.delete(id);
    for (const [from, guide] of this.guides) {
      if (from !== id && this.active.get(from)?.target.nextTargetId !== id) continue;
      clearObject(guide.group);
      this.guides.delete(from);
    }
    if (fade) this.fading.push({ target: active, age: 0 });
    else clearObject(active.group);
  }

  private updateGuides(time: number): void {
    for (const active of this.active.values()) {
      const { target } = active;
      const next = target.nextTargetId === undefined ? undefined : this.active.get(target.nextTargetId);
      if (!next) continue;
      let guide = this.guides.get(target.id);
      if (!guide) {
        const color = TARGET_COLORS[target.source];
        const run = target.isRun || next.target.isRun;
        const path = Array.from({ length: 19 }, (_, index) => new THREE.Vector3()
          .lerpVectors(active.group.position, next.group.position, index / 18).normalize().multiplyScalar(RADIUS - 0.08));
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(path), new THREE.LineBasicMaterial({
          color, opacity: run ? 0.76 : 0.31, transparent: true, depthWrite: false,
          blending: THREE.AdditiveBlending, toneMapped: false,
        }));
        const pulse = new THREE.Mesh(new THREE.SphereGeometry(run ? 0.084 : 0.05, 10, 8),
          new THREE.MeshBasicMaterial({
            color: run ? 0xdbffff : color, transparent: true, opacity: run ? 0.98 : 0.64,
            depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
          }));
        const group = new THREE.Group();
        group.add(line, pulse);
        this.scene.add(group);
        guide = { group, path, pulse };
        this.guides.set(target.id, guide);
      }
      guide.group.visible = active.group.visible && next.group.visible;
      const speed = target.isRun || next.target.isRun ? 2.8 : 1.8;
      const phase = ((time - target.spawnTime) * speed % 1 + 1) % 1;
      const step = phase * (guide.path.length - 1);
      const index = Math.min(Math.floor(step), guide.path.length - 2);
      guide.pulse.position.lerpVectors(guide.path[index], guide.path[index + 1], step - index);
      guide.pulse.scale.setScalar(0.35 + Math.sin(Math.PI * phase) * 0.65);
    }
  }

  private traceShot(depth: number, color: number, critical = false, baseOpacity = 0.75): void {
    this.camera.rotation.set(this.pitch, -this.yaw, this.camera.rotation.z, 'YXZ');
    this.camera.updateMatrixWorld(true);
    const muzzle = this.viewmodel.getMuzzleWorldPosition();
    const end = this.aim.clone().multiplyScalar(depth);
    const fullDir = end.clone().sub(muzzle);
    const fullLen = fullDir.length();
    if (fullLen <= 0.12) return;
    const dir = fullDir.normalize();
    const start = muzzle.addScaledVector(dir, 0.04);
    const length = fullLen - 0.04;
    const nearRadius = critical ? 0.0028 : 0.0017;
    const farRadius = critical ? 0.011 : 0.0055;
    const group = new THREE.Group();
    group.position.copy(start);
    group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(farRadius, nearRadius, length, 6, 1, true),
      new THREE.MeshBasicMaterial({
        color: critical ? 0xffffff : color,
        opacity: baseOpacity,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );
    beam.position.y = length / 2;
    group.add(beam);
    this.scene.add(group);
    this.tracers.push({ group, beam, baseOpacity, startedAt: this.view.performance.now() });
  }

  private addResonance(position: THREE.Vector3, noteDuration: number): void {
    const duration = clamp(noteDuration, LONG_NOTE_S, 2.2);
    const group = new THREE.Group();
    const horizontal = new THREE.Vector3(position.x, 0, position.z);
    group.position.copy(position).multiplyScalar((WALL_RADIUS - 0.35) / horizontal.length());
    group.quaternion.setFromUnitVectors(FORWARD, horizontal.normalize().negate());
    const rings = [0xcfffff, 0x7df4ff, 0x47cfff].map((color, index) => {
      const ring = makeRing(0.973, 1, color, index === 0 ? 0.66 : 0);
      ring.position.z = 0.05 + index * 0.015;
      ring.scale.setScalar(0.45);
      group.add(ring);
      return ring;
    });
    this.scene.add(group);
    this.ripples.push({ group, rings, duration, startedAt: this.view.performance.now() });
  }

  private burstAt(position: THREE.Vector3, color: number, judgment: HitJudgment): void {
    const critical = judgment === 'crit_perfect';
    const perfect = critical || judgment === 'perfect';
    const count = critical ? 44 : perfect ? 34 : judgment === 'great' ? 22 : 14;
    const group = new THREE.Group();
    moveOnWall(group, position);
    const velocities = Array.from({ length: count }, () => new THREE.Vector3(
      (Math.random() - 0.5) * 7, (Math.random() - 0.35) * 7, Math.random() * 4,
    ));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({
      color, size: perfect ? 0.15 : 0.1, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    points.frustumCulled = false;
    group.add(points);
    const ring = perfect ? new THREE.Mesh(new THREE.RingGeometry(0.88, 1, 56), new THREE.MeshBasicMaterial({
      color: 0xeefdff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    })) : undefined;
    if (ring) {
      ring.position.z = 0.16;
      ring.scale.setScalar(0.45);
      group.add(ring);
    }
    this.scene.add(group);
    this.bursts.push({ group, points, ring, velocities, age: 0 });
    this.shake = Math.max(this.shake, critical ? 0.014 : perfect ? 0.006 : 0.0028);
  }

  private animateEffects(dt: number, timestamp: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tracer = this.tracers[i];
      const age = Math.max(0, (timestamp - tracer.startedAt) / 1000);
      if (age >= TRACER_LIFETIME_S) {
        clearObject(tracer.group);
        this.tracers.splice(i, 1);
        continue;
      }
      const fade = 1 - age / TRACER_LIFETIME_S;
      tracer.beam.material.opacity = tracer.baseOpacity * fade ** 1.6;
    }
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const ripple = this.ripples[i];
      const age = Math.max(0, (timestamp - ripple.startedAt) / 1000);
      if (age >= ripple.duration) {
        clearObject(ripple.group);
        this.ripples.splice(i, 1);
        continue;
      }
      const progress = age / ripple.duration;
      ripple.rings.forEach((ring, index) => {
        const delay = index * 0.16;
        const phase = clamp((progress - delay) / (1 - delay), 0, 1);
        ring.visible = progress >= delay;
        ring.scale.setScalar(0.45 + 2.35 * (1 - (1 - phase) ** 2));
        ring.material.opacity = (0.66 - index * 0.11) * (1 - phase) ** 1.65;
      });
    }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const burst = this.bursts[i];
      burst.age += dt;
      if (burst.age >= 0.36) {
        clearObject(burst.group);
        this.bursts.splice(i, 1);
        continue;
      }
      const positions = burst.points.geometry.getAttribute('position');
      burst.velocities.forEach((velocity, index) => positions.setXYZ(index,
        velocity.x * burst.age, velocity.y * burst.age - 4 * burst.age ** 2, velocity.z * burst.age,
      ));
      positions.needsUpdate = true;
      const fade = 1 - burst.age / 0.36;
      burst.points.material.opacity = fade;
      if (burst.ring) {
        burst.ring.scale.setScalar(0.45 + 5 * burst.age);
        burst.ring.material.opacity = fade ** 2;
      }
    }
    for (let i = this.fading.length - 1; i >= 0; i--) {
      const fade = this.fading[i];
      const duration = 0.2;
      const remaining = duration - fade.age;
      fade.age += dt;
      if (fade.age >= duration) {
        clearObject(fade.target.group);
        this.fading.splice(i, 1);
        continue;
      }
      const ratio = (duration - fade.age) / remaining;
      fade.target.group.traverse(object => {
        if (object instanceof THREE.Mesh) {
          object.material.transparent = true;
          object.material.depthWrite = false;
          object.material.opacity *= ratio;
        }
      });
    }
  }

  private publishHud(): void {
    const stats = this.scoring?.getStats();
    const time = this.songTime;
    const section = this.sectionAt(time);
    let closest: ActiveTarget | undefined;
    let priority = Infinity;
    for (const active of this.active.values()) {
      if (!active.group.visible) continue;
      const distance = Math.abs(active.target.beatTime - time);
      if (distance < priority) {
        closest = active;
        priority = distance;
      }
    }
    this.callbacks.onHudUpdate({
      songTime: this.sound.getRawMusicTime(),
      duration: this.bundle?.audioBuffer.duration ?? 0,
      score: stats?.score ?? 0,
      combo: stats?.combo ?? 0,
      maxCombo: stats?.maxCombo ?? 0,
      comboTier: this.scoring?.getComboTier() ?? 0,
      activeSource: closest?.target.source ?? this.targets[this.nextTarget]?.source ?? 'melody',
      energyLevel: section?.energyLevel ?? 'low',
    });
  }

  private render = (timestamp: number): void => {
    if (this.disposed) return;
    this.frame = this.view.requestAnimationFrame(this.render);
    const dt = this.lastFrame === null ? 0 : Math.min(0.05, (timestamp - this.lastFrame) / 1000);
    this.lastFrame = timestamp;
    if (this.screen === 'playing') {
      this.advance();
      if (this.screen === 'playing') this.publishHud();
    }
    if (this.disposed) return;
    const seconds = timestamp / 1000;
    const energyLevel = this.screen === 'playing' ? this.sectionAt(this.songTime)?.energyLevel : undefined;
    const energy = energyLevel === 'high' ? 1 : energyLevel === 'mid' ? 0.4 : 0;
    this.energy = lerp(this.energy, energy, 1 - Math.exp(-dt * 3.4));
    const beatSeconds = 60 / (this.bundle?.level.bpm || 120);
    const beatTime = this.screen === 'menu' ? seconds * 0.26 : this.songTime;
    const beat = beatTime / beatSeconds;
    const pulse = (1 - beat % 1) ** 3 * (Math.floor(beat) % 4 === 0 ? 1 : 0.55);
    const tier = this.scoring?.getComboTier() ?? 0;
    const intensity = 0.18 + pulse * 0.28 + this.energy * 0.18 + tier * 0.07;
    this.arena.rings.children.forEach((frame, side) => {
      frame.scale.setScalar(1 + pulse * (0.1 + tier * 0.025));
      frame.children.forEach((ring, index) => {
        if (!(ring instanceof THREE.Mesh)) return;
        ring.material.color.copy(STAGE_COOL[side]).lerp(STAGE_WARM[side], this.energy);
        ring.material.opacity = intensity * (1 - index * 0.18);
      });
    });
    this.arena.pillars.children.forEach((pillar, index) => {
      if (!(pillar instanceof THREE.Mesh)) return;
      const side = Math.floor(index / 3);
      const layer = index % 3;
      pillar.material.color.copy(STAGE_COOL[side]).lerp(STAGE_WARM[side], this.energy);
      pillar.material.opacity = intensity * PILLAR_OPACITIES[layer];
      pillar.scale.set(1 + pulse * 0.23, 1, 1 + pulse * 0.23);
    });
    this.arena.motes.position.y = Math.sin(seconds * 0.55) * 0.14 + pulse * (0.1 + this.energy * 0.16);
    this.arena.motes.material.color.copy(STAGE_COOL[0]).lerp(STAGE_WARM[1], this.energy);
    this.arena.motes.material.opacity = intensity * 0.81;
    this.arena.motes.material.size = 0.045 + pulse * 0.026 + tier * 0.009;
    this.animateEffects(dt, timestamp);
    this.viewmodel.update(dt, seconds, tier, pulse);
    this.shake *= Math.exp(-dt * 24);
    this.camera.rotation.set(this.pitch, -this.yaw, this.shake * Math.sin(seconds * 87), 'YXZ');
    this.renderer.render(this.scene, this.camera);
  };
}

import * as THREE from 'three';
import { sampleTrackPosition } from '../audio/randomPractice';
import type {
  GameScreen, GameSettings, HudSnapshot, JudgmentKind, LevelTarget, LoadedSongBundle, PlayMode, ResultsSummary, TimingCategory,
} from '../types';
import { ARENA_RADIUS, ARENA_WALL_RADIUS, arcPosition, buildArena, type ArenaHandle } from './arenaBuilder';
import { pickRandomThemeCombo, resolveTargetColor, type ArenaThemeCombo } from './arenaThemes';
import {
  computeAutoAimPose,
  partitionTargetsForSeek,
  selectAutoAimTarget,
  type AutoAimAnchor,
} from './autoPreview';
import { BULLSEYE_RATIO, GOOD_WINDOW_S, GREAT_WINDOW_S, ScoringEngine } from './scoring';
import { horizontalToVerticalFov, radiansPerMouseCount } from './sensitivity';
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
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

const RADIUS = ARENA_RADIUS;
const WALL_RADIUS = ARENA_WALL_RADIUS;
const LONG_NOTE_S = 0.38;
const AUTO_HIT_LOOKAHEAD_S = 0.05;
const TRACER_LIFETIME_S = 0.065;
const SHIELD_FLASH_S = 0.19;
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
  nextTrackTick?: number;
  trackLocked?: boolean;
  trackTickCount?: number;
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
  line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  path: THREE.Vector3[];
  pulse: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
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

function makeRing(
  inner: number,
  outer: number,
  color: number,
  opacity: number,
  blending: THREE.Blending = THREE.AdditiveBlending,
): TargetRing {
  return new THREE.Mesh(new THREE.RingGeometry(inner, outer, 64), new THREE.MeshBasicMaterial({
    color, opacity, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending, toneMapped: false,
  }));
}

export class GameEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(60, 1, 0.05, 65);
  private readonly viewmodel = new FirstPersonViewmodel();
  private theme: ArenaThemeCombo;
  private arena: ArenaHandle;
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
  private autoTapTargets: LevelTarget[] = [];
  private nextAutoTap = 0;
  private screen: GameScreen = 'menu';
  private playMode: PlayMode = 'manual';
  private autoAnchor: AutoAimAnchor = { yaw: 0, pitch: 0, time: 0 };
  private settings: GameSettings;
  private frame = 0;
  private lastFrame: number | null = null;
  private lastRawTime = 0;
  private lastAudioTime = 0;
  private audioOverrun = 0;
  private songTime = 0;
  private yaw = 0;
  private pitch = 0;
  private showcaseYaw = 0;
  private showcasePitch = 0;
  private lobbyMouseX = 0;
  private lobbyMouseY = 0;
  private lobbyPulseProvider: (() => { active: boolean; pulse: number; energy: number; bpm: number }) | null = null;
  private shake = 0;
  private energy = 0;
  private locked = false;
  private wantsLock = false;
  private isMouseDown = false;
  private lockAttempt = 0;
  private legacyRawRequest = false;
  private contextLost = false;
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
    this.theme = pickRandomThemeCombo();
    this.arena = buildArena(this.scene, this.theme);
    this.renderer.toneMappingExposure = this.theme.palette.exposure;
    this.viewmodel.setWeapon(this.settings.weaponModel);
    this.viewmodel.applyTheme(this.theme.palette.viewmodel);
    this.viewmodel.root.visible = this.settings.showViewmodel;
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%';
    container.appendChild(this.renderer.domElement);
    this.camera.add(this.viewmodel.root);
    this.scene.add(this.camera);
    this.sound = new SoundEngine(audioCtx, settings);

    this.document.addEventListener('pointerlockchange', this.onLockChange);
    this.document.addEventListener('pointerlockerror', this.onLockError);
    this.document.addEventListener('mousemove', this.onMouseMove);
    this.renderer.domElement.addEventListener('mousedown', this.onMouseDown);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onWebglContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onWebglContextRestored);
    this.view.addEventListener('mouseup', this.onMouseUp);
    this.view.addEventListener('blur', this.onBlur);
    this.view.addEventListener('resize', this.resize);
    this.resize();
    this.frame = this.view.requestAnimationFrame(this.render);
  }

  getTheme(): ArenaThemeCombo {
    return this.theme;
  }

  setLobbyMouse(normX: number, normY: number): void {
    this.lobbyMouseX = clamp(normX, -1, 1);
    this.lobbyMouseY = clamp(normY, -1, 1);
  }

  setLobbyPulseProvider(
    provider: (() => { active: boolean; pulse: number; energy: number; bpm: number }) | null,
  ): void {
    this.lobbyPulseProvider = provider;
  }

  setTheme(combo: ArenaThemeCombo): ArenaThemeCombo {
    if (this.disposed) return this.theme;
    this.arena.dispose();
    this.theme = combo;
    this.arena = buildArena(this.scene, combo);
    this.renderer.toneMappingExposure = combo.palette.exposure;
    this.viewmodel.applyTheme(combo.palette.viewmodel);
    this.refreshActiveTargetColors();
    return this.theme;
  }

  randomizeTheme(avoidCurrent = true): ArenaThemeCombo {
    const next = pickRandomThemeCombo(
      avoidCurrent
        ? {
            avoidKey: this.theme.key,
            avoidArchitecture: this.theme.architecture.id,
            avoidPalette: this.theme.palette.id,
          }
        : {},
    );
    return this.setTheme(next);
  }

  isLocked(): boolean {
    return this.locked;
  }

  getPlayMode(): PlayMode {
    return this.playMode;
  }

  loadSong(bundle: LoadedSongBundle, preserveLock = false): void {
    if (this.disposed) return;
    this.resetRun();
    this.screen = 'menu';
    if (!preserveLock) this.releaseLock();
    this.bundle = bundle;
    this.scoring = new ScoringEngine(bundle.level);
    this.targets = [...bundle.level.targets].sort((a, b) => a.spawnTime - b.spawnTime);
    this.autoTapTargets = this.targets.filter(target => target.type === 'tap').sort((a, b) => a.beatTime - b.beatTime);
    this.sound.loadMusic(bundle.audioBuffer);
    this.publishHud();
  }

  start(mode: PlayMode = 'manual'): void {
    if (this.disposed || !this.bundle || this.screen === 'playing') return;
    this.restart(mode);
  }

  pause(): void {
    if (this.screen !== 'playing') return;
    this.advance();
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.sound.pauseMusic();
    const playhead = this.sound.getRawMusicTime();
    while (this.nextAutoTap > 0 && this.autoTapTargets[this.nextAutoTap - 1].beatTime >= playhead) {
      this.nextAutoTap--;
    }
    this.releaseLock();
    this.publishHud();
  }

  resume(): void {
    if (this.screen !== 'paused') return;
    this.sound.resumeMusic();
    this.lastRawTime = this.sound.getRawMusicTime();
    this.lastAudioTime = this.audioCtx.currentTime;
    this.screen = 'playing';
    if (this.playMode === 'auto_preview') this.scheduleAutoTapAudio(this.lastRawTime);
    this.publishHud();
  }

  restart(mode?: PlayMode): void {
    if (this.disposed || !this.bundle) return;
    if (mode !== undefined) this.playMode = mode;
    if (this.playMode === 'auto_preview') this.releaseLock();
    this.resetRun();
    this.screen = 'playing';
    this.sound.startMusic();
    this.lastAudioTime = this.audioCtx.currentTime;
    this.advance();
    this.publishHud();
  }

  seek(targetSeconds: number): void {
    if (this.disposed || !this.bundle || (this.screen !== 'playing' && this.screen !== 'paused')) return;
    const duration = this.bundle.audioBuffer.duration;
    const clampedTime = clamp(targetSeconds, 0, Math.max(0, duration - 0.05));
    const wasPlaying = this.screen === 'playing';

    this.isMouseDown = false;
    this.scoring?.reset();
    this.clearTargets();
    this.audioOverrun = 0;
    this.songTime = clampedTime;
    this.lastRawTime = clampedTime;
    this.lastAudioTime = this.audioCtx.currentTime;
    this.shake = 0;
    this.viewmodel.reset();

    const { spawnNow, nextTargetIndex, anchor } = partitionTargetsForSeek(this.targets, clampedTime);
    this.nextTarget = nextTargetIndex;
    const nextAutoTap = this.autoTapTargets.findIndex(target => target.beatTime >= clampedTime);
    this.nextAutoTap = nextAutoTap < 0 ? this.autoTapTargets.length : nextAutoTap;
    this.autoAnchor = anchor;

    for (const target of spawnNow) {
      this.spawn(target);
      const active = this.active.get(target.id);
      if (active && target.type === 'track' && clampedTime > target.beatTime) {
        const step = target.trackTickInterval && target.trackTickInterval > 0 ? target.trackTickInterval : 0.25;
        const skippedTicks = Math.floor((clampedTime - target.beatTime) / step) + 1;
        active.nextTrackTick = target.beatTime + skippedTicks * step;
        active.trackTickCount = skippedTicks;
      }
    }

    this.sound.seekMusic(clampedTime, wasPlaying);

    if (this.playMode === 'auto_preview') {
      if (wasPlaying) this.scheduleAutoTapAudio(clampedTime);
      this.updateAutoAim(clampedTime, false);
    }

    for (const active of this.active.values()) {
      active.group.visible = clampedTime >= active.target.spawnTime;
      if (active.target.type === 'track') {
        const pos = sampleTrackPosition(active.target, clampedTime);
        moveOnWall(active.group, arcPosition(pos.yaw, pos.pitch, RADIUS));
      }
      this.updateHead(active, clampedTime);
    }
    this.updateGuides(clampedTime);
    this.publishHud();
  }

  stop(): void {
    if (this.disposed) return;
    this.screen = 'menu';
    this.playMode = 'manual';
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
    const prevFov = this.settings.fov;
    const prevColorMode = this.settings.targetColorMode;
    this.settings = { ...settings, crosshair: { ...settings.crosshair } };
    this.sound.updateSettings(settings);
    this.viewmodel.setWeapon(this.settings.weaponModel);
    this.viewmodel.root.visible = this.settings.showViewmodel;
    if (prevFov !== this.settings.fov) {
      this.camera.fov = horizontalToVerticalFov(this.settings.fov, this.camera.aspect);
      this.camera.updateProjectionMatrix();
    }
    if (prevColorMode !== this.settings.targetColorMode) {
      this.refreshActiveTargetColors();
    }
  }

  resize = (): void => {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setPixelRatio(Math.min(2, this.view.devicePixelRatio || 1));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.fov = horizontalToVerticalFov(this.settings.fov, this.camera.aspect);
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
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onWebglContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onWebglContextRestored);
    this.view.removeEventListener('mouseup', this.onMouseUp);
    this.view.removeEventListener('blur', this.onBlur);
    this.view.removeEventListener('resize', this.resize);
    this.releaseLock();
    this.sound.dispose();
    this.clearTargets();
    this.arena.dispose();
    this.bundle = null;
    this.scoring = null;
    this.targets = [];
    this.autoTapTargets = [];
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
    if (!locked) {
      this.isMouseDown = false;
      if (this.screen === 'playing' && this.playMode === 'manual') this.pause();
    }
    this.callbacks.onPointerLockChange(locked);
  };

  private onMouseMove = (event: MouseEvent): void => {
    if (this.playMode === 'auto_preview' || !this.locked || this.screen !== 'playing') return;
    const dx = clamp(event.movementX, -120, 120);
    const dy = clamp(event.movementY, -120, 120);
    const sensitivity = radiansPerMouseCount(this.settings.sensitivityProfile, this.settings.sensitivity);
    this.yaw = clamp(this.yaw + dx * sensitivity, -1.05, 1.05);
    this.pitch = clamp(this.pitch - dy * sensitivity, -0.52, 0.55);
    this.viewmodel.addLookDelta(dx, dy);
    arcPosition(this.yaw, this.pitch, 1, this.aim);
  };

  private onMouseUp = (event: MouseEvent): void => {
    if (event.button === 0) this.isMouseDown = false;
  };

  private onMouseDown = (event: MouseEvent): void => {
    if (this.playMode === 'auto_preview' || event.button !== 0 || this.screen !== 'playing') return;
    if (!this.locked) {
      this.requestLock();
      return;
    }
    this.isMouseDown = true;
    this.advance();
    const scoring = this.scoring;
    if (!scoring || this.screen !== 'playing') return;

    // If any tracking target is currently active, holding LMB drives continuous tracking (not tap shots)
    for (const active of this.active.values()) {
      if (active.target.type === 'track') return;
    }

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
      this.executeTargetHit(hit.active, hit.depth, time, hit.isBullseye);
    } else if (shield) {
      const targetPalette = this.theme.palette.targets;
      shield.active.shieldAt = time;
      this.viewmodel.triggerShot(targetPalette.shieldFlash, 'normal');
      this.traceShot(shield.depth, targetPalette.shieldFlash, false, 0.52);
      scoring.registerEarlyShield();
      this.sound.playEarlyShield();
      this.callbacks.onHitFeedback({
        kind: 'early_shield', text: 'TOO EARLY', timing: 'early',
        deltaMs: (time - shield.active.target.beatTime) * 1000,
      });
    } else {
      const targetPalette = this.theme.palette.targets;
      const horizontal = Math.hypot(this.aim.x, this.aim.z);
      this.viewmodel.triggerShot(targetPalette.missTracer, 'miss');
      this.traceShot(WALL_RADIUS / horizontal, targetPalette.missTracer, false, 0.28);
      scoring.registerEmptyShot();
      this.sound.playMissMuted();
      this.callbacks.onHitFeedback({ kind: 'miss' });
    }
  };

  private executeTargetHit(active: ActiveTarget, depth: number, hitTime: number, isBullseye: boolean): void {
    const scoring = this.scoring;
    if (!scoring) return;
    const { target } = active;
    const { judgment, timing, deltaMs } = scoring.registerHit(target, hitTime, isBullseye);
    const targetPalette = this.theme.palette.targets;
    const color = this.targetColor(target);
    const critical = judgment === 'crit_perfect';
    this.viewmodel.triggerShot(color, critical ? 'crit' : target.isAccent ? 'accent' : 'normal');
    this.traceShot(depth, critical ? targetPalette.critFlash : color, critical, critical ? 0.96 : 0.78);
    this.burstAt(active.group.position, color, judgment);
    if (target.noteDuration >= LONG_NOTE_S) this.addResonance(active.group.position, target.noteDuration);
    if (this.playMode !== 'auto_preview') this.playTapAudio(target, judgment);
    this.removeTarget(active);
    this.callbacks.onHitFeedback({
      kind: judgment, text: critical ? 'CRIT PERFECT' : judgment.toUpperCase(),
      timing, deltaMs, isBullseye,
    });
  }

  private playTapAudio(target: LevelTarget, judgment: HitJudgment, startAtTime?: number): void {
    if (this.bundle?.sourceMode === 'random_practice' || target.source === 'drum') {
      this.sound.playDrumHit(judgment, target.velocity, target.isAccent, startAtTime);
    } else {
      this.sound.playMelodyHit(target.midiPitch, judgment, target.velocity, target.noteDuration, target.isAccent, startAtTime);
    }
  }

  private scheduleAutoTapAudio(rawTime: number): void {
    // Audio follows the music clock even when visual calibration advances or delays a hit.
    while (this.nextAutoTap < this.autoTapTargets.length) {
      const target = this.autoTapTargets[this.nextAutoTap];
      if (target.beatTime > rawTime + AUTO_HIT_LOOKAHEAD_S) break;
      const audioTime = this.sound.getAudioTimeForMusicTime(target.beatTime);
      if (audioTime === null) break;
      this.playTapAudio(target, 'crit_perfect', audioTime);
      this.nextAutoTap++;
    }
  }

  private updateAutoAim(time: number, emitLookSway: boolean): void {
    const candidates: LevelTarget[] = [];
    for (const active of this.active.values()) {
      candidates.push(active.target);
    }
    if (this.nextTarget < this.targets.length) {
      // Include a small lookahead of not-yet-spawned targets so the gun smoothly prepares for the next phrase
      const limit = Math.min(this.targets.length, this.nextTarget + 4);
      for (let i = this.nextTarget; i < limit; i++) {
        candidates.push(this.targets[i]);
      }
    }
    const focus = selectAutoAimTarget(candidates, time);
    const pose = computeAutoAimPose(this.autoAnchor, focus, time);
    const nextYaw = clamp(pose.yaw, -1.05, 1.05);
    const nextPitch = clamp(pose.pitch, -0.52, 0.55);
    if (emitLookSway) {
      const dyaw = nextYaw - this.yaw;
      const dpitch = nextPitch - this.pitch;
      this.viewmodel.addLookDelta(clamp(dyaw * 260, -45, 45), clamp(-dpitch * 260, -45, 45));
    }
    this.yaw = nextYaw;
    this.pitch = nextPitch;
    arcPosition(this.yaw, this.pitch, 1, this.aim);
  }

  private onBlur = (): void => {
    this.isMouseDown = false;
    if (this.playMode === 'manual') this.pause();
  };

  private resetRun(): void {
    this.isMouseDown = false;
    this.sound.stopMusic();
    this.scoring?.reset();
    this.clearTargets();
    this.nextTarget = 0;
    this.nextAutoTap = 0;
    this.lastRawTime = 0;
    this.audioOverrun = 0;
    this.songTime = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.autoAnchor = { yaw: 0, pitch: 0, time: 0 };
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

  private fxBlending(): THREE.Blending {
    return this.theme.palette.isLight ? THREE.NormalBlending : THREE.AdditiveBlending;
  }

  private targetColor(target: LevelTarget): number {
    return resolveTargetColor(target, this.theme.palette, this.settings.targetColorMode);
  }

  private targetAccentColor(target: LevelTarget): number {
    if (this.settings.targetColorMode === 'pitch_rainbow' && target.source === 'melody') {
      return this.targetColor(target);
    }
    const targetPalette = this.theme.palette.targets;
    return target.source === 'drum' ? targetPalette.accentDrum : targetPalette.accentMelody;
  }

  private refreshActiveTargetColors(): void {
    const targetPalette = this.theme.palette.targets;
    for (const active of this.active.values()) {
      const color = this.targetColor(active.target);
      active.ball.material.color.setHex(color);
      if (active.accent) {
        active.accent.material.color.setHex(this.targetAccentColor(active.target));
      }
      this.updateHead(active, this.songTime);
    }
    for (const [id, guide] of this.guides) {
      const active = this.active.get(id);
      if (!active) continue;
      const next = active.target.nextTargetId === undefined ? undefined : this.active.get(active.target.nextTargetId);
      const color = this.targetColor(active.target);
      const run = active.target.isRun || next?.target.isRun;
      guide.line.material.color.setHex(color);
      guide.pulse.material.color.setHex(run ? targetPalette.coreArmed : color);
    }
  }

  private spawn(target: LevelTarget): void {
    const targetPalette = this.theme.palette.targets;
    const isLight = this.theme.palette.isLight;
    const blending = this.fxBlending();
    const color = this.targetColor(target);
    const radiusScale = target.radiusScale ?? 1;
    const radius = (target.isAccent ? 0.52 : 0.46) * radiusScale;
    const group = new THREE.Group();
    const ball = new THREE.Mesh(new THREE.SphereGeometry(radius, 28, 20), new THREE.MeshStandardMaterial({
      color, emissive: color, emissiveIntensity: isLight ? 0.22 : 0.32, roughness: isLight ? 0.45 : 0.3,
      transparent: true, opacity: isLight ? 0.62 : 0.36, depthWrite: false,
    }));
    const core = new THREE.Mesh(new THREE.CircleGeometry(radius * 0.40, 40), new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.48, depthWrite: false, toneMapped: false,
    }));
    const ring = makeRing(1, 1.055, color, isLight ? 0.72 : 0.54, blending);
    ring.position.z = 0.085;
    group.add(ball, ring, core);
    let accent: TargetRing | undefined;
    if (target.isAccent) {
      const accentColor = this.targetAccentColor(target);
      accent = makeRing(radius * 1.18, radius * 1.30, accentColor, isLight ? 0.78 : 0.62, blending);
      accent.position.z = 0.1;
      group.add(accent);
    }
    let harmonic: TargetRing | undefined;
    if (target.noteDuration >= LONG_NOTE_S) {
      harmonic = makeRing(radius * 1.41, radius * 1.45, targetPalette.harmonic, isLight ? 0.5 : 0.32, blending);
      harmonic.position.z = 0.07;
      group.add(harmonic);
    }
    moveOnWall(group, arcPosition(target.yaw, target.pitch, RADIUS));
    this.scene.add(group);
    this.active.set(target.id, {
      target,
      group,
      ball,
      ring,
      core,
      accent,
      harmonic,
      radius,
      shieldAt: -Infinity,
      ...(target.type === 'track'
        ? { nextTrackTick: target.beatTime, trackLocked: false, trackTickCount: 0 }
        : {}),
    });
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

    const isAuto = this.playMode === 'auto_preview';

    while (this.nextTarget < this.targets.length && this.targets[this.nextTarget].spawnTime <= time) {
      const target = this.targets[this.nextTarget++];
      if (target.type === 'track') {
        if (time <= target.endTime) this.spawn(target);
      } else if (!isAuto && time > target.beatTime + GOOD_WINDOW_S) {
        this.miss(target);
      } else {
        this.spawn(target);
      }
    }

    if (isAuto) {
      this.scheduleAutoTapAudio(rawTime);
      this.updateAutoAim(time, true);
      // Fire any tap targets whose beatTime has arrived, in chronological order
      const dueTaps = Array.from(this.active.values())
        .filter((active) => active.target.type === 'tap' && time >= active.target.beatTime)
        .sort((a, b) => a.target.beatTime - b.target.beatTime);
      for (const active of dueTaps) {
        const { target, radius } = active;
        this.yaw = clamp(target.yaw, -1.05, 1.05);
        this.pitch = clamp(target.pitch, -0.52, 0.55);
        arcPosition(this.yaw, this.pitch, 1, this.aim);
        this.autoAnchor = { yaw: this.yaw, pitch: this.pitch, time: target.beatTime };
        const depth = Math.max(0.5, active.group.position.length() - radius);
        this.executeTargetHit(active, depth, target.beatTime, true);
      }
    }

    for (const active of this.active.values()) {
      const { target } = active;
      active.group.visible = time >= target.spawnTime;
      if (target.type === 'track') {
        const pos = sampleTrackPosition(target, time);
        moveOnWall(active.group, arcPosition(pos.yaw, pos.pitch, RADIUS));

        const center = active.group.position;
        const isActiveWindow = time >= target.beatTime && time <= target.endTime;
        let aimHits = false;
        let isBullseye = false;
        let depth = Math.max(0.5, center.length() - active.radius);

        if (isAuto && isActiveWindow) {
          this.yaw = clamp(pos.yaw, -1.05, 1.05);
          this.pitch = clamp(pos.pitch, -0.52, 0.55);
          arcPosition(this.yaw, this.pitch, 1, this.aim);
          this.autoAnchor = { yaw: this.yaw, pitch: this.pitch, time };
          aimHits = true;
          isBullseye = true;
        } else {
          const projection = this.aim.dot(center);
          if (projection > 0) {
            const perpSq = Math.max(0, center.lengthSq() - projection * projection);
            const perpDist = Math.sqrt(perpSq);
            const hitRadius = active.radius * 1.2;
            if (perpDist <= hitRadius) {
              aimHits = true;
              isBullseye = perpDist <= hitRadius * BULLSEYE_RATIO;
              depth = projection - Math.sqrt(Math.max(0, active.radius * active.radius - perpSq));
            }
          }
        }

        const isLocked = isActiveWindow && (isAuto || (this.isMouseDown && aimHits));
        active.trackLocked = isLocked;

        const tickStep = target.trackTickInterval && target.trackTickInterval > 0 ? target.trackTickInterval : 0.25;
        while (
          active.nextTrackTick !== undefined &&
          time >= active.nextTrackTick &&
          active.nextTrackTick <= target.endTime + 1e-4
        ) {
          const tickRes = scoring.registerTrackingTick(isLocked, isBullseye);
          const tickIdx = active.trackTickCount ?? 0;
          active.trackTickCount = tickIdx + 1;
          if (tickRes.judgment !== 'miss') {
            const targetPalette = this.theme.palette.targets;
            const color = this.targetColor(target);
            const critical = tickRes.judgment === 'crit_perfect';
            this.viewmodel.triggerShot(color, critical ? 'crit' : 'normal');
            this.traceShot(depth, critical ? targetPalette.critFlash : color, critical, critical ? 0.92 : 0.72);
            this.burstAt(center, color, tickRes.judgment);
            const scaleOffsets = [0, 3, 5, 7, 10, 12, 10, 7];
            const midi = this.bundle?.sourceMode === 'random_practice'
              ? target.midiPitch + scaleOffsets[tickIdx % scaleOffsets.length]
              : target.midiPitch;
            this.sound.playMelodyHit(midi, tickRes.judgment, 0.75, Math.min(0.24, tickStep * 0.9), critical);
            this.callbacks.onHitFeedback({
              kind: tickRes.judgment,
              text: critical ? 'CORE LOCK' : 'TRACKING',
              timing: 'perfect',
              isBullseye,
            });
          }
          active.nextTrackTick += tickStep;
        }

        if (time > target.endTime) {
          this.removeTarget(active, true);
        } else {
          this.updateHead(active, time);
        }
        continue;
      }

      if (time > target.beatTime + GOOD_WINDOW_S) {
        this.removeTarget(active, false);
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
    const targetPalette = this.theme.palette.targets;
    const isLight = this.theme.palette.isLight;
    const color = this.targetColor(target);

    if (target.type === 'track') {
      const armed = time >= target.beatTime;
      const locked = !!active.trackLocked;
      const lead = Math.max(0.001, target.beatTime - target.spawnTime);
      const approach = clamp((target.beatTime - time) / lead, 0, 1);
      const pulse = Math.sin(time * 16) * 0.5 + 0.5;

      ball.material.opacity = armed ? 1 : (isLight ? 0.65 : 0.42);
      ball.material.transparent = !armed;
      ball.material.depthWrite = armed;
      ball.material.emissive.setHex(locked ? targetPalette.critFlash : color);
      ball.material.emissiveIntensity = locked ? (isLight ? 0.9 : 1.55 + pulse * 0.4) : (armed ? (isLight ? 0.45 : 0.85) : 0.28);
      ball.position.z = 0;

      core.position.z = radius + 0.012;
      core.material.color.setHex(locked ? targetPalette.critFlash : (armed ? targetPalette.coreArmed : color));
      core.material.opacity = armed ? 1 : 0.52;
      core.scale.setScalar(locked ? 1.18 + pulse * 0.14 : 1);

      ring.material.color.setHex(locked ? targetPalette.critFlash : (armed ? targetPalette.ringArmed : color));
      ring.material.opacity = locked ? 0.98 : (armed ? 0.78 : 0.5);
      ring.scale.setScalar(radius * (armed ? (locked ? 1.18 + pulse * 0.12 : 1.12) : 1.1 + approach * 1.4));
      if (accent) {
        accent.material.opacity = locked ? 0.95 : 0.55;
        accent.scale.setScalar(locked ? 1.12 + pulse * 0.08 : 1);
      }
      if (harmonic) {
        harmonic.material.opacity = locked ? 0.72 : 0.34;
        harmonic.scale.setScalar(1 + pulse * 0.05);
      }
      return;
    }

    const armed = time >= target.beatTime - GOOD_WINDOW_S;
    const lead = Math.max(0.001, target.beatTime - target.spawnTime);
    const approach = clamp((target.beatTime - time) / lead, 0, 1);
    const flash = 1 - clamp((time - active.shieldAt) / SHIELD_FLASH_S, 0, 1);
    const ignition = 1 - clamp((time - (target.beatTime - GOOD_WINDOW_S)) / 0.12, 0, 1);
    const expireWindow = Math.max(0.05, GOOD_WINDOW_S - GREAT_WINDOW_S);
    const expireProgress = clamp((time - (target.beatTime + GREAT_WINDOW_S)) / expireWindow, 0, 1);
    const expireAlpha = 1 - expireProgress * 0.82;
    const expireScale = 1 - expireProgress * 0.28;

    active.group.scale.setScalar(expireScale);

    ball.material.opacity = (armed ? 1 : (isLight ? 0.62 : 0.36) + flash * 0.24) * expireAlpha;
    ball.material.transparent = !armed || expireProgress > 0;
    ball.material.depthWrite = armed && expireProgress === 0;
    ball.material.emissive.setHex(flash > 0.55 ? targetPalette.shieldFlash : color);
    const armedEmissive = isLight ? 0.48 + ignition * 0.22 : 0.98 + ignition * 0.45;
    const shieldedEmissive = isLight ? 0.22 : 0.32;
    ball.material.emissiveIntensity = ((armed ? armedEmissive : shieldedEmissive) + flash * 0.65) * expireAlpha;
    ball.position.z = -Math.sin(flash * Math.PI) * 0.22;

    core.position.z = ball.position.z + radius + 0.012;
    core.material.color.setHex(armed || flash > 0.45 ? targetPalette.coreArmed : color);
    core.material.opacity = (armed ? 1 : 0.48 + flash * 0.46) * expireAlpha;
    core.scale.setScalar(1 + (armed ? ignition * 0.13 : flash * 0.08));

    ring.material.color.setHex(armed || flash > 0 ? targetPalette.ringArmed : color);
    ring.material.opacity = (armed ? 0.92 : (isLight ? 0.64 : 0.48) + flash * 0.34) * expireAlpha;
    ring.scale.setScalar(radius * (1.05 + approach * 1.6 + flash * 0.48));
    if (accent) {
      accent.material.opacity = ((armed ? 0.85 : 0.55) + 0.1 * Math.cos(time * 12)) * expireAlpha;
      accent.scale.setScalar(1 + (armed ? ignition * 0.14 : flash * 0.16));
    }
    if (harmonic) {
      const shimmer = Math.sin(time * 8);
      harmonic.material.opacity = ((armed ? 0.62 : 0.35) + shimmer * 0.09) * expireAlpha;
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
        const targetPalette = this.theme.palette.targets;
        const blending = this.fxBlending();
        const color = this.targetColor(target);
        const run = target.isRun || next.target.isRun;
        const path = Array.from({ length: 19 }, (_, index) => new THREE.Vector3()
          .lerpVectors(active.group.position, next.group.position, index / 18).normalize().multiplyScalar(RADIUS - 0.08));
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(path), new THREE.LineBasicMaterial({
          color, opacity: run ? 0.76 : 0.34, transparent: true, depthWrite: false,
          blending, toneMapped: false,
        }));
        const pulse = new THREE.Mesh(new THREE.SphereGeometry(run ? 0.084 : 0.05, 10, 8),
          new THREE.MeshBasicMaterial({
            color: run ? targetPalette.coreArmed : color, transparent: true, opacity: run ? 0.98 : 0.68,
            depthWrite: false, blending, toneMapped: false,
          }));
        const group = new THREE.Group();
        group.add(line, pulse);
        this.scene.add(group);
        guide = { group, line, path, pulse };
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
        color: critical ? this.theme.palette.targets.critFlash : color,
        opacity: baseOpacity,
        transparent: true,
        depthWrite: false,
        blending: this.fxBlending(),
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
    const blending = this.fxBlending();
    const rings = this.theme.palette.targets.ripples.map((color, index) => {
      const ring = makeRing(0.973, 1, color, index === 0 ? 0.66 : 0, blending);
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
    const blending = this.fxBlending();
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({
      color, size: perfect ? 0.15 : 0.1, transparent: true, depthWrite: false,
      blending, toneMapped: false,
    }));
    points.frustumCulled = false;
    group.add(points);
    const ring = perfect ? new THREE.Mesh(new THREE.RingGeometry(0.88, 1, 56), new THREE.MeshBasicMaterial({
      color: this.theme.palette.targets.ringArmed, transparent: true, depthWrite: false, blending, toneMapped: false,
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
      playMode: this.playMode,
    });
  }

  private onWebglContextLost = (event: Event): void => {
    event.preventDefault();
    if (this.disposed) return;
    this.contextLost = true;
    if (this.screen === 'playing') {
      this.pause();
    }
    this.callbacks.onContextLost?.();
  };

  private onWebglContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.arena.dispose();
    this.arena = buildArena(this.scene, this.theme);
    this.renderer.toneMappingExposure = this.theme.palette.exposure;
    this.viewmodel.applyTheme(this.theme.palette.viewmodel);
    this.resize();
    this.callbacks.onContextRestored?.();
  };

  private render = (timestamp: number): void => {
    if (this.disposed) return;
    this.frame = this.view.requestAnimationFrame(this.render);
    if (this.contextLost) return;
    const dt = this.lastFrame === null ? 0 : Math.min(0.05, (timestamp - this.lastFrame) / 1000);
    this.lastFrame = timestamp;
    if (this.screen === 'playing') {
      this.advance();
      if (this.screen === 'playing') this.publishHud();
    }
    if (this.disposed) return;
    const seconds = timestamp / 1000;
    const lobbyTelemetry = this.screen === 'menu' ? this.lobbyPulseProvider?.() : undefined;
    const energyLevel = this.screen === 'playing' ? this.sectionAt(this.songTime)?.energyLevel : undefined;
    const targetEnergy = this.screen === 'menu'
      ? (lobbyTelemetry?.active ? lobbyTelemetry.energy : 0.18 + (Math.sin(seconds * 0.45) * 0.5 + 0.5) * 0.14)
      : (energyLevel === 'high' ? 1 : energyLevel === 'mid' ? 0.4 : 0);
    this.energy = lerp(this.energy, targetEnergy, 1 - Math.exp(-dt * 3.8));
    const beatSeconds = 60 / (this.screen === 'menu' ? (lobbyTelemetry?.bpm || 108) : (this.bundle?.level.bpm || 120));
    const beatTime = this.screen === 'menu' ? seconds * 0.52 : this.songTime;
    const beat = beatTime / beatSeconds;
    const fallbackPulse = (1 - beat % 1) ** 3 * (Math.floor(beat) % 4 === 0 ? 1 : 0.55);
    const pulse = this.screen === 'menu' && lobbyTelemetry?.active ? lobbyTelemetry.pulse : fallbackPulse;
    const tier = this.scoring?.getComboTier() ?? 0;
    this.arena.update({ dt, seconds, pulse, energy: this.energy, comboTier: tier });
    this.animateEffects(dt, timestamp);
    this.viewmodel.update(dt, seconds, tier, pulse);
    this.shake *= Math.exp(-dt * 24);
    if (this.screen === 'menu') {
      const targetYaw = Math.sin(seconds * 0.24) * 0.15 + this.lobbyMouseX * 0.15;
      const targetPitch = Math.sin(seconds * 0.18 + 0.8) * 0.045 + 0.015 - this.lobbyMouseY * 0.085;
      const smooth = 1 - Math.exp(-dt * 3.5);
      this.showcaseYaw = lerp(this.showcaseYaw, targetYaw, smooth);
      this.showcasePitch = lerp(this.showcasePitch, targetPitch, smooth);
      const roll = Math.sin(seconds * 0.21) * 0.012 - this.lobbyMouseX * 0.014;
      this.camera.rotation.set(this.showcasePitch, -this.showcaseYaw, roll, 'YXZ');
    } else {
      this.camera.rotation.set(this.pitch, -this.yaw, this.shake * Math.sin(seconds * 87), 'YXZ');
    }
    this.renderer.render(this.scene, this.camera);
  };
}

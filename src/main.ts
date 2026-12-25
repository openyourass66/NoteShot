import './style.css';
import { analyzeAudioBuffer } from './audio/analyzer';
import { BUILTIN_TRACKS, generateBuiltinTrack } from './audio/builtinTracks';
import { DEFAULT_LOBBY_BGM_VOLUME, LobbyBgmEngine } from './audio/lobbyBgm';
import { buildMidiSongBundle, isMidiTrackPolyphonic, parseMidiFile } from './audio/midiImport';
import {
  getNoteFlowChartOptions,
  isNoteFlowPolyphonic,
  parseNoteFlowArchive,
  parseNoteFlowJson,
  resolveNoteFlowSelection,
} from './audio/noteflowImport';
import {
  DEFAULT_PRACTICE_CONFIG,
  PRACTICE_BPMS,
  PRACTICE_DURATIONS,
  PRACTICE_PRESETS,
  generateRandomPracticeTrack,
  getPracticePresetMeta,
} from './audio/randomPractice';
import type { ArenaThemeCombo } from './game/arenaThemes';
import { GameEngine } from './game/engine';
import {
  getBuiltinTrackRecordKey,
  getBundleRecordKey,
  getPracticeRecordKey,
  loadAllRecords,
  saveRunRecord,
  type PersonalBestRecord,
} from './game/records';
import {
  copyImageBlobToClipboard,
  downloadBlob,
  renderShareCardBlob,
} from './game/shareCard';
import {
  SENSITIVITY_PROFILES,
  clampSensitivity,
  computeCmPer360,
  convertSensitivity,
  getSensitivityProfile,
} from './game/sensitivity';
import { DEFAULT_WEAPON_MODEL, WEAPON_MODELS, isWeaponModelId } from './game/viewmodel';
import { generateLevel } from './level/generator';
import type {
  CrosshairSettings,
  CrosshairStyle,
  GameScreen,
  GameSettings,
  HudSnapshot,
  JudgmentKind,
  LoadedSongBundle,
  MidiImportResult,
  NoteFlowEngine,
  NoteFlowImportResult,
  PlayMode,
  PolyphonicChartMode,
  PracticeBpm,
  PracticeDurationSec,
  PracticePresetId,
  RandomPracticeConfig,
  ResultsSummary,
  SensitivityProfileId,
  TargetSource,
  TimingCategory,
  TrackDifficulty,
  WeaponModelId,
} from './types';

const SETTINGS_STORAGE_KEY = 'noteshot_settings_v1';
const PRACTICE_STORAGE_KEY = 'noteshot_practice_v1';
const LOBBY_BGM_MUTED_KEY = 'noteshot_lobby_bgm_muted_v1';

function loadLobbyBgmMuted(): boolean {
  try {
    return localStorage.getItem(LOBBY_BGM_MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveLobbyBgmMuted(muted: boolean): void {
  try {
    localStorage.setItem(LOBBY_BGM_MUTED_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

const DEFAULT_CROSSHAIR: CrosshairSettings = {
  style: 'cross_dot',
  size: 10,
  thickness: 2,
  gap: 3,
  color: '#00e5ff',
  outline: true,
};

const DEFAULT_SETTINGS: GameSettings = {
  sensitivityProfile: 'noteshot',
  sensitivity: 1.0,
  dpi: 800,
  fov: 103,
  showViewmodel: true,
  weaponModel: DEFAULT_WEAPON_MODEL,
  crosshair: { ...DEFAULT_CROSSHAIR },
  musicVolume: 0.72,
  sfxVolume: 0.9,
  lobbyBgmVolume: DEFAULT_LOBBY_BGM_VOLUME,
  audioOffsetMs: 0,
};

const CROSSHAIR_STYLES: ReadonlyArray<{ id: CrosshairStyle; label: string }> = [
  { id: 'cross_dot', label: '十字 + 中心点' },
  { id: 'cross', label: '纯十字' },
  { id: 'dot', label: '纯中心点' },
  { id: 'ring', label: '战术圆环' },
];

const CROSSHAIR_COLOR_PRESETS: readonly string[] = [
  '#00e5ff',
  '#22ff88',
  '#ffffff',
  '#ffe600',
  '#ff3d71',
  '#d946ef',
];

const DIFFICULTY_META: Record<TrackDifficulty, { label: string; cls: string }> = {
  warmup: { label: '热手', cls: 'diff-warmup' },
  standard: { label: '标准', cls: 'diff-standard' },
  advanced: { label: '进阶', cls: 'diff-advanced' },
  speed: { label: '高速', cls: 'diff-speed' },
};

function createDefaultSettings(): GameSettings {
  return {
    ...DEFAULT_SETTINGS,
    crosshair: { ...DEFAULT_CROSSHAIR },
  };
}

function isValidHexColor(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val);
}

function renderCrosshairSvg(ch: CrosshairSettings): string {
  const size = clampNum(ch.size, 4, 24, DEFAULT_CROSSHAIR.size);
  const thick = clampNum(ch.thickness, 1, 6, DEFAULT_CROSSHAIR.thickness);
  const gap = clampNum(ch.gap, 0, 14, DEFAULT_CROSSHAIR.gap);
  const color = isValidHexColor(ch.color) ? ch.color : DEFAULT_CROSSHAIR.color;
  const outlineAttr = ch.outline
    ? 'stroke="rgba(4,8,18,0.9)" stroke-width="1.5" paint-order="stroke"'
    : '';
  const halfT = thick / 2;
  const parts: string[] = [];

  if (ch.style === 'cross' || ch.style === 'cross_dot') {
    const start = gap + halfT;
    parts.push(
      `<rect x="${-halfT}" y="${-(start + size)}" width="${thick}" height="${size}" rx="${Math.min(1, halfT)}" fill="${color}" ${outlineAttr} />`,
      `<rect x="${-halfT}" y="${start}" width="${thick}" height="${size}" rx="${Math.min(1, halfT)}" fill="${color}" ${outlineAttr} />`,
      `<rect x="${-(start + size)}" y="${-halfT}" width="${size}" height="${thick}" rx="${Math.min(1, halfT)}" fill="${color}" ${outlineAttr} />`,
      `<rect x="${start}" y="${-halfT}" width="${size}" height="${thick}" rx="${Math.min(1, halfT)}" fill="${color}" ${outlineAttr} />`,
    );
  }
  if (ch.style === 'dot' || ch.style === 'cross_dot') {
    const dotR = ch.style === 'dot' ? Math.max(1.8, thick * 1.15) : Math.max(1.3, thick * 0.72);
    parts.push(`<circle cx="0" cy="0" r="${dotR.toFixed(2)}" fill="${color}" ${outlineAttr} />`);
  }
  if (ch.style === 'ring') {
    const radius = Math.max(3, size + gap * 0.45);
    if (ch.outline) {
      parts.push(
        `<circle cx="0" cy="0" r="${radius.toFixed(2)}" fill="none" stroke="rgba(4,8,18,0.85)" stroke-width="${(thick + 2.4).toFixed(2)}" />`,
      );
    }
    parts.push(
      `<circle cx="0" cy="0" r="${radius.toFixed(2)}" fill="none" stroke="${color}" stroke-width="${thick.toFixed(2)}" />`,
      `<circle cx="0" cy="0" r="${Math.max(1.3, thick * 0.7).toFixed(2)}" fill="${color}" ${outlineAttr} />`,
    );
  }

  return `<svg class="crosshair-svg" viewBox="-42 -42 84 84" width="84" height="84" aria-hidden="true">${parts.join('')}</svg>`;
}

function loadPracticeConfig(): RandomPracticeConfig {
  try {
    const raw = localStorage.getItem(PRACTICE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PRACTICE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<RandomPracticeConfig>;
    const preset = PRACTICE_PRESETS.some((p) => p.id === parsed.preset)
      ? (parsed.preset as PracticePresetId)
      : DEFAULT_PRACTICE_CONFIG.preset;
    const bpm = PRACTICE_BPMS.includes(parsed.bpm as PracticeBpm)
      ? (parsed.bpm as PracticeBpm)
      : DEFAULT_PRACTICE_CONFIG.bpm;
    const durationSec = PRACTICE_DURATIONS.includes(parsed.durationSec as PracticeDurationSec)
      ? (parsed.durationSec as PracticeDurationSec)
      : DEFAULT_PRACTICE_CONFIG.durationSec;
    return { preset, bpm, durationSec };
  } catch {
    return { ...DEFAULT_PRACTICE_CONFIG };
  }
}

function savePracticeConfig(config: RandomPracticeConfig): void {
  try {
    localStorage.setItem(PRACTICE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return createDefaultSettings();
    const parsed = JSON.parse(raw) as Partial<GameSettings> & { crosshair?: Partial<CrosshairSettings> };
    const profile: SensitivityProfileId = SENSITIVITY_PROFILES.some((p) => p.id === parsed.sensitivityProfile)
      ? (parsed.sensitivityProfile as SensitivityProfileId)
      : DEFAULT_SETTINGS.sensitivityProfile;
    const ch: Partial<CrosshairSettings> = parsed.crosshair ?? {};
    const style: CrosshairStyle = CROSSHAIR_STYLES.some((s) => s.id === ch.style)
      ? (ch.style as CrosshairStyle)
      : DEFAULT_CROSSHAIR.style;
    return {
      sensitivityProfile: profile,
      sensitivity: clampSensitivity(profile, typeof parsed.sensitivity === 'number' ? parsed.sensitivity : DEFAULT_SETTINGS.sensitivity),
      dpi: Math.round(clampNum(parsed.dpi, 200, 6400, DEFAULT_SETTINGS.dpi)),
      fov: Math.round(clampNum(parsed.fov, 70, 120, DEFAULT_SETTINGS.fov)),
      showViewmodel: typeof parsed.showViewmodel === 'boolean' ? parsed.showViewmodel : DEFAULT_SETTINGS.showViewmodel,
      weaponModel: isWeaponModelId(parsed.weaponModel) ? parsed.weaponModel : DEFAULT_SETTINGS.weaponModel,
      crosshair: {
        style,
        size: Math.round(clampNum(ch.size, 4, 24, DEFAULT_CROSSHAIR.size)),
        thickness: Math.round(clampNum(ch.thickness, 1, 6, DEFAULT_CROSSHAIR.thickness)),
        gap: Math.round(clampNum(ch.gap, 0, 14, DEFAULT_CROSSHAIR.gap)),
        color: isValidHexColor(ch.color) ? ch.color : DEFAULT_CROSSHAIR.color,
        outline: typeof ch.outline === 'boolean' ? ch.outline : DEFAULT_CROSSHAIR.outline,
      },
      musicVolume: clampNum(parsed.musicVolume, 0, 1, DEFAULT_SETTINGS.musicVolume),
      sfxVolume: clampNum(parsed.sfxVolume, 0, 1, DEFAULT_SETTINGS.sfxVolume),
      lobbyBgmVolume: clampNum(parsed.lobbyBgmVolume, 0, 1, DEFAULT_SETTINGS.lobbyBgmVolume),
      audioOffsetMs: clampNum(parsed.audioOffsetMs, -150, 150, DEFAULT_SETTINGS.audioOffsetMs),
    };
  } catch {
    return createDefaultSettings();
  }
}

function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

const BASE_DOC_TITLE = 'NoteShot · 3D 音律射击靶场';

type AppScreen = 'title' | 'practice' | 'preview_done' | GameScreen;

const SOURCE_BADGE_LABELS: Record<TargetSource, string> = {
  melody: '主旋律 · Melody',
  drum: '间奏鼓点 · Drum',
};

const SOURCE_LABELS: Record<LoadedSongBundle['sourceMode'], string> = {
  builtin: '内置测试曲',
  auto: '前端自动分析',
  noteflow_hybrid: 'NoteFlow 混合谱面',
  midi: 'MIDI 曲谱',
  random_practice: '随机节奏练枪',
};

const NOTEFLOW_ENGINE_LABELS: Record<NoteFlowEngine, string> = {
  auto: '自动匹配',
  piano: '钢琴专用',
  vocal: '歌声专用',
  multi: '多乐器',
  basic: '轻量通用',
};

function renderAppShell(): HTMLElement {
  const root = document.getElementById('app');
  if (!root) throw new Error('找不到应用根节点 #app');

  root.innerHTML = `
    <div id="stage-viewport" class="stage-viewport"></div>

    <!-- Playing HUD -->
    <div id="hud-layer" class="hud-layer hidden">
      <div id="hud-preview-badge" class="hud-preview-badge hidden">
        <span class="hud-preview-dot" aria-hidden="true"></span>
        <span>AUTO PREVIEW · 自动开枪预览</span>
      </div>

      <div class="hud-top-center">
        <div id="hud-progress-bar" class="hud-progress-bar" role="slider" aria-label="曲目进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div id="hud-progress-fill" class="hud-progress-fill"></div>
          <div id="hud-progress-thumb" class="hud-progress-thumb"></div>
        </div>
        <div id="hud-preview-time-row" class="hud-preview-time-row hidden">
          <span id="hud-preview-time" class="hud-preview-time">0:00 / 0:00</span>
          <span class="hud-preview-seek-hint">拖动或点击进度条跳段 · ←/→ ±5s · 空格暂停</span>
        </div>
        <div class="hud-metrics-row">
          <div id="hud-score" class="hud-score">0</div>
          <div id="hud-mode-badge" class="hud-mode-badge melody">主旋律 · Melody</div>
          <div id="hud-combo" class="hud-combo">0x</div>
        </div>
      </div>

      <div id="hud-esc-hint" class="hud-top-right">Esc 暂停</div>
      <div id="hud-preview-controls" class="hud-preview-controls hidden">
        <button id="hud-preview-toggle-btn" type="button" class="hud-preview-btn">暂停</button>
        <button id="hud-preview-play-btn" type="button" class="hud-preview-btn primary">亲自挑战</button>
        <button id="hud-preview-exit-btn" type="button" class="hud-preview-btn">退出预览</button>
      </div>
      <div id="crosshair" class="crosshair"></div>
      <div id="hit-callout" class="hit-callout"></div>
      <div id="hud-lock-prompt" class="hud-lock-prompt hidden">点击画面锁定鼠标开始瞄准</div>
    </div>

    <div id="hud-theme-toast" class="hud-theme-toast" aria-live="polite">
      <span id="hud-theme-toast-swatch" class="theme-swatch"></span>
      <span id="hud-theme-toast-text"></span>
    </div>

    <!-- Title / Start Screen Overlay -->
    <div id="title-overlay" class="title-screen" aria-label="NoteShot 开始界面">
      <div class="title-scrim" aria-hidden="true"></div>
      <div class="title-aurora-glow" aria-hidden="true"></div>
      <div class="title-mouse-glow" aria-hidden="true"></div>
      <div class="title-scanline" aria-hidden="true"></div>
      <div class="title-particles" aria-hidden="true">
        <span></span><span></span><span></span><span></span>
        <span></span><span></span><span></span><span></span>
      </div>

      <div class="title-content">
        <div class="title-eyebrow">
          <svg class="title-emblem" viewBox="0 0 64 64" width="34" height="34" aria-hidden="true">
            <defs>
              <linearGradient id="ns-ring" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stop-color="#00e5ff" />
                <stop offset="55%" stop-color="#6366f1" />
                <stop offset="100%" stop-color="#ff3d71" />
              </linearGradient>
            </defs>
            <rect x="2" y="2" width="60" height="60" rx="16" fill="#081024" stroke="url(#ns-ring)" stroke-width="2.5" />
            <circle cx="32" cy="32" r="20" fill="none" stroke="url(#ns-ring)" stroke-width="2.2" />
            <path d="M32 7v6M32 51v6M7 32h6M51 32h6" stroke="#00e5ff" stroke-width="2.4" stroke-linecap="round" />
            <path d="M34 40V19l12-3v6l-8 2.2V40" fill="none" stroke="#e2f8ff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" />
            <circle cx="29.5" cy="40" r="6.4" fill="#00e5ff" />
            <circle cx="29.5" cy="40" r="2.8" fill="#ffffff" />
          </svg>
          <span class="title-tag">3D RHYTHM FPS · PRECISION RANGE</span>
          <span class="eq-bars" aria-hidden="true">
            <span></span><span></span><span></span><span></span>
          </span>
        </div>

        <h1 class="title-wordmark">
          NOTE<span class="title-wordmark-accent">SHOT</span>
        </h1>
        <div class="title-accent-line" aria-hidden="true"></div>

        <p class="title-lead">
          踩准每一拍，一枪锁定发光靶心。支持&nbsp;NoteFlow&nbsp;精修曲谱与本地音频，打开即进第一人称霓虹音律靶场。
        </p>

        <div class="title-features">
          <div class="title-feature-pill">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M9 18V5l12-2v13" stroke-linecap="round" stroke-linejoin="round" />
              <circle cx="6" cy="18" r="3" />
              <circle cx="18" cy="16" r="3" />
            </svg>
            <span>NoteFlow 1:1 节奏同步</span>
          </div>
          <div class="title-feature-pill">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke-linecap="round" />
            </svg>
            <span>靶心 CRIT 暴击判定</span>
          </div>
          <div class="title-feature-pill">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <circle cx="12" cy="12" r="2.5" />
              <circle cx="12" cy="12" r="6.5" opacity="0.7" />
              <circle cx="12" cy="12" r="10" opacity="0.4" />
            </svg>
            <span>长音一枪延音共鸣</span>
          </div>
        </div>

        <div class="title-actions">
          <button id="title-quickplay-btn" type="button" class="btn-hero-primary">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
              <path d="M7 5.5v13l11-6.5-11-6.5z" />
            </svg>
            <span>快速练枪</span>
          </button>
          <button id="title-enter-btn" type="button" class="btn-hero-secondary">
            <span>选曲大厅</span>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <button id="title-settings-btn" type="button" class="btn-hero-ghost">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <circle cx="12" cy="12" r="3.2" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span>设置</span>
          </button>
        </div>

        <div class="title-footer-hint">
          <span>快速练枪支持 6 种随机节奏模式</span>
          <span class="hint-sep" aria-hidden="true">·</span>
          <span>选曲大厅支持 MP3 / WAV / .noteflow / .mid</span>
        </div>
      </div>

      <!-- Right-side Beat-Reactive Target Reticle Showcase -->
      <div class="title-stage-reticle" aria-hidden="true">
        <div class="reticle-ring outer"></div>
        <div class="reticle-ring mid"></div>
        <div class="reticle-ring inner"></div>
        <div class="reticle-crosshair"></div>
        <div class="reticle-core"></div>
        <div class="reticle-spectrum">
          <span></span><span></span><span></span><span></span>
          <span></span><span></span><span></span><span></span>
        </div>
      </div>
    </div>

    <!-- Floating Lobby BGM & Theme Dock (visible on Title & Menu screens) -->
    <div id="lobby-bgm-dock" class="lobby-bgm-dock" aria-label="主页背景音乐与场景控制">
      <button id="bgm-toggle-btn" type="button" class="bgm-dock-main" aria-label="开启或静音背景音乐">
        <span id="bgm-eq-icon" class="bgm-eq-mini" aria-hidden="true">
          <span></span><span></span><span></span><span></span>
        </span>
        <span class="bgm-dock-text">
          <span id="bgm-track-title" class="bgm-track-title">霓虹脉冲</span>
          <span id="bgm-track-sub" class="bgm-track-sub">点击任意处开启 BGM</span>
        </span>
        <span id="bgm-toggle-tooltip" class="dock-tooltip dock-tooltip-left" role="tooltip">开启或静音背景音乐</span>
      </button>
      <button id="bgm-next-btn" type="button" class="bgm-dock-icon-btn" aria-label="切换下一首 BGM">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <path d="M5 4l10 8-10 8V4zM19 5v14" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span class="dock-tooltip dock-tooltip-right" role="tooltip">切换下一首 BGM</span>
      </button>
      <button id="title-reroll-theme-btn" type="button" class="bgm-dock-icon-btn" aria-label="随机切换背景靶场风格">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span class="dock-tooltip dock-tooltip-right dock-tooltip-theme" role="tooltip">
          <span class="dock-tooltip-head">
            <span id="dock-theme-swatch" class="theme-swatch dock-tooltip-swatch"></span>
            <span class="dock-tooltip-title">切换靶场主题</span>
            <span class="dock-tooltip-tag">开局自动随机</span>
          </span>
          <span id="dock-theme-name" class="dock-tooltip-sub">—</span>
        </span>
      </button>
    </div>

    <!-- Quick Play / Random Practice Setup Overlay -->
    <div id="practice-setup-overlay" class="overlay-layer hidden">
      <div class="panel-card practice-setup-card">
        <div class="brand-header">
          <div>
            <div class="brand-title-row">
              <button id="practice-back-title-btn" type="button" class="btn-back-title" aria-label="返回开始界面">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.3" aria-hidden="true">
                  <path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
                <span>标题</span>
              </button>
              <div class="brand-title">
                随机节奏练枪
                <span class="brand-badge">快速开打</span>
              </div>
            </div>
            <p class="brand-subtitle">选择练枪模式、节拍速度与时长，开局自带 4 拍倒数与纯电子鼓点律动</p>
          </div>
          <button id="practice-settings-btn" type="button" class="btn-open-settings" aria-label="打开操作、准星与音频设置">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true">
              <circle cx="12" cy="12" r="3.2" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span>设置</span>
          </button>
        </div>

        <div id="setup-practice-panel" class="practice-setup-body">
          <div class="section-box">
            <div class="section-title">
              <span>选择练枪模式</span>
              <span id="practice-record-badge" class="optional-tag practice-record-tag">配置自动保存</span>
            </div>
            <div class="practice-mode-grid" data-practice-group="setup-preset">
              ${PRACTICE_PRESETS.map(
                (item) => `
                <button type="button" class="practice-mode-card pill-btn" data-preset="${item.id}">
                  <div class="practice-mode-name">${item.label}</div>
                  <div class="practice-mode-desc">${item.description}</div>
                </button>`,
              ).join('')}
            </div>
          </div>

          <div class="practice-setup-split">
            <div class="section-box">
              <div class="section-title">
                <span>节拍速度</span>
                <span class="optional-tag">BPM</span>
              </div>
              <div class="pill-group" data-practice-group="setup-bpm">
                ${PRACTICE_BPMS.map(
                  (bpm) => `<button type="button" class="pill-btn" data-bpm="${bpm}">${bpm} BPM</button>`,
                ).join('')}
              </div>
            </div>

            <div class="section-box">
              <div class="section-title">
                <span>单局时长</span>
                <span class="optional-tag">秒</span>
              </div>
              <div class="pill-group" data-practice-group="setup-duration">
                ${PRACTICE_DURATIONS.map(
                  (sec) => `<button type="button" class="pill-btn" data-duration="${sec}">${sec} 秒</button>`,
                ).join('')}
              </div>
            </div>
          </div>
        </div>

        <div class="action-footer">
          <div class="pc-tip">左键踩拍点射 · Esc 暂停可随时返回切换模式 · Enter 立即开打</div>
          <div class="action-footer-buttons">
            <button id="practice-preview-btn" type="button" class="btn-secondary btn-preview">自动预览</button>
            <button id="practice-start-btn" type="button" class="btn-primary">开始练枪</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Start / Ready Overlay -->
    <div id="menu-overlay" class="overlay-layer hidden">
      <div class="panel-card">
        <div class="brand-header">
          <div>
            <div class="brand-title-row">
              <button id="menu-back-title-btn" type="button" class="btn-back-title" aria-label="返回开始界面">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.3" aria-hidden="true">
                  <path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
                <span>标题</span>
              </button>
              <div class="brand-title">
                NoteShot
                <span class="brand-badge">选曲大厅</span>
              </div>
            </div>
            <p class="brand-subtitle">纯净节奏点射 · 靶心弱点暴击 · 长音延音共鸣 · PC 键鼠 3D 霓虹靶场</p>
          </div>
          <div class="brand-header-right">
            <div class="mode-legend">
              <span class="legend-pill"><span class="legend-dot melody"></span>主旋律点射</span>
              <span class="legend-pill"><span class="legend-dot drum"></span>间奏重拍</span>
              <span class="legend-pill"><span class="legend-dot crit"></span>靶心暴击 CRIT</span>
            </div>
            <button id="menu-settings-btn" type="button" class="btn-open-settings" aria-label="打开操作、准星与音频设置">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true">
                <circle cx="12" cy="12" r="3.2" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span>设置</span>
            </button>
          </div>
        </div>

        <div class="section-box lobby-tracks-box">
          <div class="section-title">
            <span>选择内置曲目（${BUILTIN_TRACKS.length} 首）</span>
            <span class="optional-tag">96 BPM 热手 → 152 BPM 疾速挑战 · 或导入本地音频</span>
          </div>

          <div id="builtin-track-list" class="track-list-grid">
            ${BUILTIN_TRACKS.map((track, idx) => {
              const diff = DIFFICULTY_META[track.difficulty];
              return `
              <button type="button" class="track-option ${idx === 0 ? 'selected' : ''}" data-track-id="${track.id}">
                <div class="track-option-top">
                  <span class="track-option-title">${track.title}</span>
                  <span class="track-diff-badge ${diff.cls}">${diff.label}</span>
                </div>
                <div class="track-option-meta">${track.subtitle} · ${Math.round(track.duration)}s</div>
                <div class="track-option-record hidden" data-record-track-id="${track.id}"></div>
              </button>`;
            }).join('')}
          </div>

          <label id="audio-dropzone" class="dropzone compact-dropzone">
            <input id="audio-file-input" type="file" multiple accept=".mp3,.wav,audio/mpeg,audio/wav,.noteflow,.mid,.midi,audio/midi,audio/x-midi,.json,application/json" />
            <div class="dropzone-main">拖入或点击导入本地音频 / .noteflow / .mid</div>
            <div class="dropzone-sub">支持 MP3 / WAV、.noteflow 项目包、.mid 曲谱（纯本地解析）</div>
          </label>

          <div id="local-audio-chip" class="file-chip-row hidden">
            <span id="local-audio-name"></span>
            <button id="clear-audio-btn" type="button" class="chip-clear-btn">清除</button>
          </div>

          <div id="noteflow-chip" class="file-chip-row noteflow hidden">
            <span id="noteflow-name"></span>
            <button id="clear-nf-btn" type="button" class="chip-clear-btn">移除</button>
          </div>

          <div id="noteflow-track-picker" class="noteflow-track-picker hidden">
            <label for="noteflow-track-select" class="noteflow-track-label">靶位声部</label>
            <select id="noteflow-track-select" class="noteflow-track-select" aria-label="选择 NoteFlow 靶位声部与出靶模式"></select>
          </div>

          <div id="midi-chip" class="file-chip-row midi hidden">
            <span id="midi-name"></span>
            <button id="clear-midi-btn" type="button" class="chip-clear-btn">移除</button>
          </div>

          <div id="midi-track-picker" class="midi-track-picker hidden">
            <label for="midi-track-select" class="midi-track-label">靶位轨道</label>
            <select id="midi-track-select" class="midi-track-select" aria-label="选择 MIDI 靶位轨道"></select>
            <select id="midi-mode-select" class="midi-track-select midi-mode-select hidden" aria-label="选择 MIDI 复调出靶模式">
              <option value="melody">主旋律（推荐）</option>
              <option value="full">完整复调</option>
            </select>
          </div>
        </div>

        <div id="menu-status" class="status-banner hidden">
          <span id="menu-status-text"></span>
          <div id="menu-progress-wrap" class="progress-track-inline hidden">
            <div id="menu-progress-fill" class="progress-fill-inline"></div>
          </div>
        </div>

        <div class="action-footer">
          <div class="pc-tip">缩圈进窗后左键点射 · 瞄准发光靶心触发 CRIT PERFECT · Esc 暂停解锁鼠标</div>
          <div class="action-footer-buttons">
            <button id="preview-game-btn" type="button" class="btn-secondary btn-preview">自动预览</button>
            <button id="start-game-btn" type="button" class="btn-primary">开始游戏</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Pause Overlay -->
    <div id="pause-overlay" class="overlay-layer pause-overlay hidden">
      <div class="panel-card pause-card">
        <div class="pause-accent-bar" aria-hidden="true"></div>
        <div class="pause-header">
          <div class="pause-eyebrow">
            <span class="pause-dot" aria-hidden="true"></span>
            <span>PAUSED · 游戏已暂停</span>
          </div>
          <div id="pause-track-title" class="pause-track-title">—</div>
          <div id="pause-subtitle" class="pause-subtitle">准备好了再继续，节奏不会丢失</div>
        </div>

        <div class="pause-status-card">
          <div class="pause-stats-row">
            <div class="pause-stat">
              <span class="pause-stat-label">当前得分</span>
              <span id="pause-score-val" class="pause-stat-val">0</span>
            </div>
            <div class="pause-stat">
              <span class="pause-stat-label">当前连击</span>
              <span id="pause-combo-val" class="pause-stat-val accent">0x</span>
            </div>
            <div class="pause-stat">
              <span class="pause-stat-label">曲目进度</span>
              <span id="pause-time-val" class="pause-stat-val">0:00 / 0:00</span>
            </div>
          </div>
          <div class="pause-progress-track">
            <div id="pause-progress-fill" class="pause-progress-fill"></div>
          </div>
        </div>

        <div class="pause-action-stack">
          <button id="pause-resume-btn" type="button" class="btn-pause-resume">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
              <path d="M7 5.5v13l11-6.5-11-6.5z" />
            </svg>
            <span>继续游戏</span>
          </button>

          <div class="pause-action-row">
            <button id="pause-restart-btn" type="button" class="btn-pause-tile">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M3 3v5h5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span id="pause-restart-label" class="pause-tile-main">重新开始</span>
            </button>

            <button id="pause-settings-btn" type="button" class="btn-pause-tile">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true">
                <circle cx="12" cy="12" r="3.2" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span class="pause-tile-text">
                <span class="pause-tile-main">设置中心</span>
                <span id="pause-settings-readout" class="pause-tile-sub">原生 1.00 · 103°</span>
              </span>
            </button>
          </div>

          <button id="pause-menu-btn" type="button" class="btn-pause-exit">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span id="pause-menu-label">返回选曲大厅</span>
          </button>
        </div>

        <div class="pause-footer-hint" id="pause-footer-hint">点击「继续游戏」重新锁定鼠标</div>
      </div>
    </div>

    <!-- Auto Preview Complete Overlay -->
    <div id="preview-complete-overlay" class="overlay-layer pause-overlay hidden">
      <div class="panel-card pause-card preview-done-card">
        <div class="pause-accent-bar" aria-hidden="true"></div>
        <div class="pause-header">
          <div class="pause-eyebrow preview-eyebrow">
            <span class="pause-dot preview-dot" aria-hidden="true"></span>
            <span>AUTO PREVIEW · 自动预览结束</span>
          </div>
          <div id="preview-done-title" class="pause-track-title">—</div>
          <div id="preview-done-subtitle" class="pause-subtitle">节奏演示已完成，可亲自上场挑战</div>
        </div>

        <div class="pause-action-stack">
          <button id="preview-done-play-btn" type="button" class="btn-pause-resume">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
              <path d="M7 5.5v13l11-6.5-11-6.5z" />
            </svg>
            <span>亲自挑战</span>
          </button>

          <div class="pause-action-row">
            <button id="preview-done-replay-btn" type="button" class="btn-pause-tile">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" stroke-linecap="round" stroke-linejoin="round" />
                <path d="M3 3v5h5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span class="pause-tile-main">再看一遍</span>
            </button>

            <button id="preview-done-menu-btn" type="button" class="btn-pause-tile">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span id="preview-done-menu-label" class="pause-tile-main">返回选曲大厅</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Standalone Tabbed Settings Modal (Aimlabs-style Controls, Crosshair, Audio) -->
    <div id="settings-overlay" class="overlay-layer settings-overlay hidden" role="dialog" aria-modal="true" aria-label="游戏设置">
      <div class="panel-card settings-card">
        <div class="settings-header">
          <div>
            <div class="modal-title">设置中心</div>
            <div class="modal-sub">参考 Aimlabs 瞄准参数体系 · 修改实时生效并自动保存</div>
          </div>
          <button id="settings-close-x-btn" type="button" class="btn-icon-close" aria-label="关闭设置">✕</button>
        </div>

        <div class="settings-tabs" role="tablist">
          <button type="button" class="settings-tab active" data-settings-tab="aim" role="tab" aria-selected="true">瞄准与操作</button>
          <button type="button" class="settings-tab" data-settings-tab="crosshair" role="tab" aria-selected="false">准星外观</button>
          <button type="button" class="settings-tab" data-settings-tab="audio" role="tab" aria-selected="false">音频与校准</button>
        </div>

        <!-- Tab 1: Aim & Controls -->
        <div id="settings-pane-aim" class="settings-pane">
          <div class="settings-block">
            <div class="settings-block-header">
              <span>FPS 灵敏度预设</span>
              <span class="optional-tag">切换游戏自动保持相同 cm/360°</span>
            </div>
            <div id="sens-profile-group" class="pill-group">
              ${SENSITIVITY_PROFILES.map(
                (p) => `<button type="button" class="pill-btn" data-sens-profile="${p.id}">${p.label}</button>`,
              ).join('')}
            </div>
          </div>

          <div class="settings-block">
            <div class="slider-item">
              <div class="slider-header">
                <span id="set-sens-label">鼠标灵敏度</span>
                <div class="num-input-wrap">
                  <input id="set-sens-number" type="number" class="num-input" step="0.01" />
                </div>
              </div>
              <input id="set-sens-slider" type="range" min="0.1" max="3.0" step="0.02" />
            </div>

            <div class="dpi-cm-row">
              <div class="dpi-control">
                <span class="dpi-label">鼠标 DPI</span>
                <input id="set-dpi-input" type="number" class="num-input" min="200" max="6400" step="50" value="800" />
                <div class="dpi-presets">
                  <button type="button" class="mini-chip-btn" data-dpi="400">400</button>
                  <button type="button" class="mini-chip-btn" data-dpi="800">800</button>
                  <button type="button" class="mini-chip-btn" data-dpi="1600">1600</button>
                </div>
              </div>
              <div class="cm360-card">
                <span class="cm360-label">转身距离</span>
                <span id="set-cm360-val" class="cm360-val">37.4 cm/360°</span>
              </div>
            </div>
          </div>

          <div class="settings-block">
            <div class="slider-item">
              <div class="slider-header">
                <span>水平视野（FOV）</span>
                <span id="set-fov-val" class="slider-val">103°</span>
              </div>
              <input id="set-fov-slider" type="range" min="70" max="120" step="1" />
              <div class="fov-presets">
                <button type="button" class="mini-chip-btn" data-fov="90">90° 紧凑</button>
                <button type="button" class="mini-chip-btn" data-fov="103">103° Valorant / OW2</button>
                <button type="button" class="mini-chip-btn" data-fov="106">106° CS2 16:9</button>
                <button type="button" class="mini-chip-btn" data-fov="110">110° Apex</button>
              </div>
            </div>

            <label class="toggle-row">
              <div class="toggle-text">
                <span class="toggle-title">显示第一人称持枪模型</span>
                <span class="toggle-desc">关闭后隐藏枪械与手臂，进入 Aimlabs 纯准星练枪视野</span>
              </div>
              <input id="set-viewmodel-toggle" type="checkbox" class="toggle-switch" checked />
            </label>

            <div id="weapon-model-section" class="weapon-model-section">
              <div class="settings-block-header">
                <span>武器模型</span>
                <span class="optional-tag">经典 CS 武器外观与后坐力手感</span>
              </div>
              <div id="weapon-model-group" class="weapon-model-grid">
                ${WEAPON_MODELS.map(
                  (w) =>
                    `<button type="button" class="pill-btn weapon-pill-btn" data-weapon-model="${w.id}">
                      <span class="weapon-pill-name">${w.label}</span>
                      <span class="weapon-pill-cat">${w.category}</span>
                    </button>`,
                ).join('')}
              </div>
            </div>
          </div>
        </div>

        <!-- Tab 2: Crosshair -->
        <div id="settings-pane-crosshair" class="settings-pane hidden">
          <div id="crosshair-preview-box" class="crosshair-preview-box">
            <div id="crosshair-preview" class="crosshair-preview-stage"></div>
            <button id="crosshair-preview-bg-btn" type="button" class="mini-chip-btn preview-bg-toggle">切换浅色背景</button>
          </div>

          <div class="settings-block">
            <div class="settings-block-header">
              <span>准星样式</span>
            </div>
            <div id="crosshair-style-group" class="pill-group">
              ${CROSSHAIR_STYLES.map(
                (s) => `<button type="button" class="pill-btn" data-ch-style="${s.id}">${s.label}</button>`,
              ).join('')}
            </div>
          </div>

          <div class="settings-block slider-group">
            <div class="slider-item">
              <div class="slider-header">
                <span>准星大小</span>
                <span id="set-ch-size-val" class="slider-val">10 px</span>
              </div>
              <input id="set-ch-size-slider" type="range" min="4" max="24" step="1" />
            </div>

            <div class="slider-item">
              <div class="slider-header">
                <span>线条粗细</span>
                <span id="set-ch-thick-val" class="slider-val">2 px</span>
              </div>
              <input id="set-ch-thick-slider" type="range" min="1" max="6" step="1" />
            </div>

            <div class="slider-item">
              <div class="slider-header">
                <span>中心间隙</span>
                <span id="set-ch-gap-val" class="slider-val">3 px</span>
              </div>
              <input id="set-ch-gap-slider" type="range" min="0" max="14" step="1" />
            </div>

            <div class="color-picker-row">
              <span>准星颜色</span>
              <div class="color-swatches">
                ${CROSSHAIR_COLOR_PRESETS.map(
                  (hex) => `<button type="button" class="color-swatch-btn" data-ch-color="${hex}" style="background:${hex}" aria-label="选择颜色 ${hex}"></button>`,
                ).join('')}
                <input id="set-ch-color-input" type="color" class="color-native-input" value="#00e5ff" title="自定义颜色" />
              </div>
            </div>

            <label class="toggle-row">
              <div class="toggle-text">
                <span class="toggle-title">外描边增强</span>
                <span class="toggle-desc">为准星添加暗色锐利描边，在极简光室与暖阳沙丘等浅色靶场更清晰</span>
              </div>
              <input id="set-ch-outline-toggle" type="checkbox" class="toggle-switch" checked />
            </label>
          </div>
        </div>

        <!-- Tab 3: Audio & Calibration -->
        <div id="settings-pane-audio" class="settings-pane hidden">
          <div class="settings-block slider-group">
            <div class="slider-item">
              <div class="slider-header">
                <span>原曲伴奏音量</span>
                <span id="set-music-val" class="slider-val">72%</span>
              </div>
              <input id="set-music-slider" type="range" min="0" max="1" step="0.02" />
            </div>

            <div class="slider-item">
              <div class="slider-header">
                <span>击中音效音量</span>
                <span id="set-sfx-val" class="slider-val">90%</span>
              </div>
              <input id="set-sfx-slider" type="range" min="0" max="1" step="0.02" />
            </div>

            <div class="slider-item">
              <div class="slider-header">
                <span>音频偏移校准 (Offset)</span>
                <span id="set-offset-val" class="slider-val">0 ms</span>
              </div>
              <input id="set-offset-slider" type="range" min="-150" max="150" step="5" />
            </div>

            <label class="toggle-row">
              <div class="toggle-text">
                <span class="toggle-title">主页与大厅背景音乐</span>
                <span class="toggle-desc">开启后在标题页与选曲大厅播放氛围 BGM，对局开始自动淡出</span>
              </div>
              <input id="set-lobby-bgm-toggle" type="checkbox" class="toggle-switch" checked />
            </label>

            <div id="set-lobby-bgm-vol-row" class="slider-item">
              <div class="slider-header">
                <span>背景音乐音量</span>
                <span id="set-lobby-bgm-vol-val" class="slider-val">72%</span>
              </div>
              <input id="set-lobby-bgm-vol-slider" type="range" min="0" max="1" step="0.02" />
            </div>
          </div>
        </div>

        <div class="settings-footer">
          <button id="settings-reset-btn" type="button" class="btn-secondary">恢复默认</button>
          <button id="settings-done-btn" type="button" class="btn-primary">完成</button>
        </div>
      </div>
    </div>

    <!-- Results Overlay -->
    <div id="results-overlay" class="overlay-layer hidden">
      <div class="panel-card results-card">
        <div class="modal-title" id="results-title">本局结算</div>
        <div class="modal-sub" id="results-subtitle">曲目完成</div>

        <div class="results-hero">
          <div class="results-hero-left">
            <div class="metric-label">总分</div>
            <div class="results-score-row">
              <div id="res-score" class="results-score-num">0</div>
              <span id="res-new-best-badge" class="results-new-best hidden">NEW BEST</span>
            </div>
            <div id="res-record-meta" class="results-record-meta hidden"></div>
          </div>
          <div id="res-grade" class="grade-badge S">S</div>
        </div>

        <div class="results-grid">
          <div class="metric-card">
            <div class="metric-label">命中率</div>
            <div id="res-accuracy" class="metric-value">0%</div>
          </div>
          <div class="metric-card">
            <div class="metric-label">靶心精准率</div>
            <div id="res-bullseye" class="metric-value">0%</div>
          </div>
          <div class="metric-card">
            <div class="metric-label">最大连击</div>
            <div id="res-max-combo" class="metric-value">0</div>
          </div>
          <div class="metric-card">
            <div class="metric-label">平均反应耗时</div>
            <div id="res-reaction" class="metric-value">0 ms</div>
          </div>
        </div>

        <div class="timing-card">
          <div class="metric-label">节奏偏差分布（Early / Perfect / Late）</div>
          <div class="timing-bar">
            <div id="res-bar-early" class="timing-seg early" style="width: 33%"></div>
            <div id="res-bar-perfect" class="timing-seg perfect" style="width: 34%"></div>
            <div id="res-bar-late" class="timing-seg late" style="width: 33%"></div>
          </div>
          <div class="timing-labels">
            <span id="res-early-pct">Early 0%</span>
            <span id="res-perfect-pct">Perfect 0%</span>
            <span id="res-late-pct">Late 0%</span>
          </div>
        </div>

        <div class="modal-actions results-actions">
          <button id="results-share-btn" type="button" class="btn-secondary btn-share-results">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true">
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span id="results-share-label">分享战绩</span>
          </button>
          <div class="results-actions-primary">
            <button id="results-menu-btn" type="button" class="btn-secondary">换一首歌</button>
            <button id="results-retry-btn" type="button" class="btn-primary">再打一次</button>
          </div>
        </div>
      </div>
    </div>

    <!-- Share Card Preview Modal -->
    <div id="share-card-overlay" class="overlay-layer share-modal-layer hidden" role="dialog" aria-modal="true" aria-labelledby="share-modal-title">
      <div class="panel-card share-modal-card">
        <div class="share-modal-header">
          <div id="share-modal-title" class="share-modal-title">战绩分享卡片</div>
          <button id="share-close-btn" type="button" class="btn-icon-close" aria-label="关闭分享窗口">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        </div>

        <div class="share-preview-frame">
          <img id="share-preview-img" class="share-preview-img" alt="NoteShot 战绩卡片预览" />
        </div>

        <div class="share-modal-actions">
          <button id="share-copy-img-btn" type="button" class="btn-primary">复制图片</button>
        </div>
      </div>
    </div>
  `;

  return root;
}

function bootstrap(): void {
  renderAppShell();

  const settings = loadSettings();
  const practiceConfig = loadPracticeConfig();
  let screen: AppScreen = 'title';
  let selectedBuiltinId: string = BUILTIN_TRACKS[0].id;
  let uploadedAudioFile: File | null = null;
  let importedNoteFlow: NoteFlowImportResult | null = null;
  let importedNoteFlowLabel = '';
  let selectedNoteFlowOptionId = '';
  let importedMidi: MidiImportResult | null = null;
  let importedMidiLabel = '';
  let selectedMidiTrackId = '';
  let selectedMidiChartMode: PolyphonicChartMode = 'melody';
  let currentBundle: LoadedSongBundle | null = null;
  let activePlayMode: PlayMode = 'manual';
  let lastResults: ResultsSummary | null = null;
  let lastResultsIsNewBest = false;
  let lastResultsIsFirstClear = false;
  let lastResultsScoreDelta = 0;
  let shareModalOpen = false;
  let currentShareBlob: Blob | null = null;
  let currentShareUrl: string | null = null;
  let shareResetTimer: number | null = null;
  let previewInlinePaused = false;
  let lastHudSongTime = 0;
  let lastHudDuration = 0;
  let isBusy = false;

  let audioCtx: AudioContext | null = null;
  let engine: GameEngine | null = null;
  let lobbyBgm: LobbyBgmEngine | null = null;
  let bgmManuallySwitched = false;

  const el = {
    stage: document.getElementById('stage-viewport') as HTMLElement,
    hudLayer: document.getElementById('hud-layer') as HTMLElement,
    hudPreviewBadge: document.getElementById('hud-preview-badge') as HTMLElement,
    hudProgressBar: document.getElementById('hud-progress-bar') as HTMLElement,
    hudProgressFill: document.getElementById('hud-progress-fill') as HTMLElement,
    hudProgressThumb: document.getElementById('hud-progress-thumb') as HTMLElement,
    hudPreviewTimeRow: document.getElementById('hud-preview-time-row') as HTMLElement,
    hudPreviewTime: document.getElementById('hud-preview-time') as HTMLElement,
    hudEscHint: document.getElementById('hud-esc-hint') as HTMLElement,
    hudPreviewControls: document.getElementById('hud-preview-controls') as HTMLElement,
    hudPreviewToggleBtn: document.getElementById('hud-preview-toggle-btn') as HTMLButtonElement,
    hudPreviewPlayBtn: document.getElementById('hud-preview-play-btn') as HTMLButtonElement,
    hudPreviewExitBtn: document.getElementById('hud-preview-exit-btn') as HTMLButtonElement,
    hudScore: document.getElementById('hud-score') as HTMLElement,
    hudModeBadge: document.getElementById('hud-mode-badge') as HTMLElement,
    hudCombo: document.getElementById('hud-combo') as HTMLElement,
    hudThemeToast: document.getElementById('hud-theme-toast') as HTMLElement,
    hudThemeToastSwatch: document.getElementById('hud-theme-toast-swatch') as HTMLElement,
    hudThemeToastText: document.getElementById('hud-theme-toast-text') as HTMLElement,
    crosshair: document.getElementById('crosshair') as HTMLElement,
    hitCallout: document.getElementById('hit-callout') as HTMLElement,
    hudLockPrompt: document.getElementById('hud-lock-prompt') as HTMLElement,

    titleOverlay: document.getElementById('title-overlay') as HTMLElement,
    titleEnterBtn: document.getElementById('title-enter-btn') as HTMLButtonElement,
    titleQuickplayBtn: document.getElementById('title-quickplay-btn') as HTMLButtonElement,
    titleSettingsBtn: document.getElementById('title-settings-btn') as HTMLButtonElement,
    menuBackTitleBtn: document.getElementById('menu-back-title-btn') as HTMLButtonElement,
    menuSettingsBtn: document.getElementById('menu-settings-btn') as HTMLButtonElement,

    lobbyBgmDock: document.getElementById('lobby-bgm-dock') as HTMLElement,
    bgmToggleBtn: document.getElementById('bgm-toggle-btn') as HTMLButtonElement,
    bgmToggleTooltip: document.getElementById('bgm-toggle-tooltip') as HTMLElement,
    bgmEqIcon: document.getElementById('bgm-eq-icon') as HTMLElement,
    bgmTrackTitle: document.getElementById('bgm-track-title') as HTMLElement,
    bgmTrackSub: document.getElementById('bgm-track-sub') as HTMLElement,
    bgmNextBtn: document.getElementById('bgm-next-btn') as HTMLButtonElement,
    titleRerollThemeBtn: document.getElementById('title-reroll-theme-btn') as HTMLButtonElement,
    dockThemeSwatch: document.getElementById('dock-theme-swatch') as HTMLElement,
    dockThemeName: document.getElementById('dock-theme-name') as HTMLElement,

    menuOverlay: document.getElementById('menu-overlay') as HTMLElement,
    practiceSetupOverlay: document.getElementById('practice-setup-overlay') as HTMLElement,
    setupPracticePanel: document.getElementById('setup-practice-panel') as HTMLElement,
    practiceBackTitleBtn: document.getElementById('practice-back-title-btn') as HTMLButtonElement,
    practiceSettingsBtn: document.getElementById('practice-settings-btn') as HTMLButtonElement,
    practicePreviewBtn: document.getElementById('practice-preview-btn') as HTMLButtonElement,
    practiceStartBtn: document.getElementById('practice-start-btn') as HTMLButtonElement,
    pauseOverlay: document.getElementById('pause-overlay') as HTMLElement,
    pauseFooterHint: document.getElementById('pause-footer-hint') as HTMLElement,
    pauseSettingsBtn: document.getElementById('pause-settings-btn') as HTMLButtonElement,
    pauseSettingsReadout: document.getElementById('pause-settings-readout') as HTMLElement,
    previewCompleteOverlay: document.getElementById('preview-complete-overlay') as HTMLElement,
    previewDoneTitle: document.getElementById('preview-done-title') as HTMLElement,
    previewDoneSubtitle: document.getElementById('preview-done-subtitle') as HTMLElement,
    previewDonePlayBtn: document.getElementById('preview-done-play-btn') as HTMLButtonElement,
    previewDoneReplayBtn: document.getElementById('preview-done-replay-btn') as HTMLButtonElement,
    previewDoneMenuBtn: document.getElementById('preview-done-menu-btn') as HTMLButtonElement,
    previewDoneMenuLabel: document.getElementById('preview-done-menu-label') as HTMLElement,
    resultsOverlay: document.getElementById('results-overlay') as HTMLElement,

    settingsOverlay: document.getElementById('settings-overlay') as HTMLElement,
    settingsCloseXBtn: document.getElementById('settings-close-x-btn') as HTMLButtonElement,
    settingsDoneBtn: document.getElementById('settings-done-btn') as HTMLButtonElement,
    settingsResetBtn: document.getElementById('settings-reset-btn') as HTMLButtonElement,
    sensProfileGroup: document.getElementById('sens-profile-group') as HTMLElement,
    setSensLabel: document.getElementById('set-sens-label') as HTMLElement,
    setSensSlider: document.getElementById('set-sens-slider') as HTMLInputElement,
    setSensNumber: document.getElementById('set-sens-number') as HTMLInputElement,
    setDpiInput: document.getElementById('set-dpi-input') as HTMLInputElement,
    setCm360Val: document.getElementById('set-cm360-val') as HTMLElement,
    setFovSlider: document.getElementById('set-fov-slider') as HTMLInputElement,
    setFovVal: document.getElementById('set-fov-val') as HTMLElement,
    setViewmodelToggle: document.getElementById('set-viewmodel-toggle') as HTMLInputElement,
    weaponModelSection: document.getElementById('weapon-model-section') as HTMLElement,
    weaponModelGroup: document.getElementById('weapon-model-group') as HTMLElement,
    crosshairPreviewBox: document.getElementById('crosshair-preview-box') as HTMLElement,
    crosshairPreview: document.getElementById('crosshair-preview') as HTMLElement,
    crosshairPreviewBgBtn: document.getElementById('crosshair-preview-bg-btn') as HTMLButtonElement,
    crosshairStyleGroup: document.getElementById('crosshair-style-group') as HTMLElement,
    setChSizeSlider: document.getElementById('set-ch-size-slider') as HTMLInputElement,
    setChSizeVal: document.getElementById('set-ch-size-val') as HTMLElement,
    setChThickSlider: document.getElementById('set-ch-thick-slider') as HTMLInputElement,
    setChThickVal: document.getElementById('set-ch-thick-val') as HTMLElement,
    setChGapSlider: document.getElementById('set-ch-gap-slider') as HTMLInputElement,
    setChGapVal: document.getElementById('set-ch-gap-val') as HTMLElement,
    setChColorInput: document.getElementById('set-ch-color-input') as HTMLInputElement,
    setChOutlineToggle: document.getElementById('set-ch-outline-toggle') as HTMLInputElement,
    setMusicSlider: document.getElementById('set-music-slider') as HTMLInputElement,
    setMusicVal: document.getElementById('set-music-val') as HTMLElement,
    setSfxSlider: document.getElementById('set-sfx-slider') as HTMLInputElement,
    setSfxVal: document.getElementById('set-sfx-val') as HTMLElement,
    setOffsetSlider: document.getElementById('set-offset-slider') as HTMLInputElement,
    setOffsetVal: document.getElementById('set-offset-val') as HTMLElement,
    setLobbyBgmToggle: document.getElementById('set-lobby-bgm-toggle') as HTMLInputElement,
    setLobbyBgmVolRow: document.getElementById('set-lobby-bgm-vol-row') as HTMLElement,
    setLobbyBgmVolSlider: document.getElementById('set-lobby-bgm-vol-slider') as HTMLInputElement,
    setLobbyBgmVolVal: document.getElementById('set-lobby-bgm-vol-val') as HTMLElement,

    trackList: document.getElementById('builtin-track-list') as HTMLElement,
    audioDropzone: document.getElementById('audio-dropzone') as HTMLElement,
    audioFileInput: document.getElementById('audio-file-input') as HTMLInputElement,
    localAudioChip: document.getElementById('local-audio-chip') as HTMLElement,
    localAudioName: document.getElementById('local-audio-name') as HTMLElement,
    clearAudioBtn: document.getElementById('clear-audio-btn') as HTMLButtonElement,

    noteflowChip: document.getElementById('noteflow-chip') as HTMLElement,
    noteflowName: document.getElementById('noteflow-name') as HTMLElement,
    clearNfBtn: document.getElementById('clear-nf-btn') as HTMLButtonElement,
    noteflowTrackPicker: document.getElementById('noteflow-track-picker') as HTMLElement,
    noteflowTrackSelect: document.getElementById('noteflow-track-select') as HTMLSelectElement,

    midiChip: document.getElementById('midi-chip') as HTMLElement,
    midiName: document.getElementById('midi-name') as HTMLElement,
    clearMidiBtn: document.getElementById('clear-midi-btn') as HTMLButtonElement,
    midiTrackPicker: document.getElementById('midi-track-picker') as HTMLElement,
    midiTrackSelect: document.getElementById('midi-track-select') as HTMLSelectElement,
    midiModeSelect: document.getElementById('midi-mode-select') as HTMLSelectElement,

    menuStatus: document.getElementById('menu-status') as HTMLElement,
    menuStatusText: document.getElementById('menu-status-text') as HTMLElement,
    menuProgressWrap: document.getElementById('menu-progress-wrap') as HTMLElement,
    menuProgressFill: document.getElementById('menu-progress-fill') as HTMLElement,
    previewGameBtn: document.getElementById('preview-game-btn') as HTMLButtonElement,
    startGameBtn: document.getElementById('start-game-btn') as HTMLButtonElement,

    pauseTrackTitle: document.getElementById('pause-track-title') as HTMLElement,
    pauseSubtitle: document.getElementById('pause-subtitle') as HTMLElement,
    pauseScoreVal: document.getElementById('pause-score-val') as HTMLElement,
    pauseComboVal: document.getElementById('pause-combo-val') as HTMLElement,
    pauseTimeVal: document.getElementById('pause-time-val') as HTMLElement,
    pauseProgressFill: document.getElementById('pause-progress-fill') as HTMLElement,
    pauseResumeBtn: document.getElementById('pause-resume-btn') as HTMLButtonElement,
    pauseRestartBtn: document.getElementById('pause-restart-btn') as HTMLButtonElement,
    pauseRestartLabel: document.getElementById('pause-restart-label') as HTMLElement,
    pauseMenuBtn: document.getElementById('pause-menu-btn') as HTMLButtonElement,
    pauseMenuLabel: document.getElementById('pause-menu-label') as HTMLElement,

    resultsTitle: document.getElementById('results-title') as HTMLElement,
    resultsSubtitle: document.getElementById('results-subtitle') as HTMLElement,
    resScore: document.getElementById('res-score') as HTMLElement,
    resNewBestBadge: document.getElementById('res-new-best-badge') as HTMLElement,
    resRecordMeta: document.getElementById('res-record-meta') as HTMLElement,
    resGrade: document.getElementById('res-grade') as HTMLElement,
    resAccuracy: document.getElementById('res-accuracy') as HTMLElement,
    resBullseye: document.getElementById('res-bullseye') as HTMLElement,
    resMaxCombo: document.getElementById('res-max-combo') as HTMLElement,
    resReaction: document.getElementById('res-reaction') as HTMLElement,
    resBarEarly: document.getElementById('res-bar-early') as HTMLElement,
    resBarPerfect: document.getElementById('res-bar-perfect') as HTMLElement,
    resBarLate: document.getElementById('res-bar-late') as HTMLElement,
    resEarlyPct: document.getElementById('res-early-pct') as HTMLElement,
    resPerfectPct: document.getElementById('res-perfect-pct') as HTMLElement,
    resLatePct: document.getElementById('res-late-pct') as HTMLElement,
    resultsShareBtn: document.getElementById('results-share-btn') as HTMLButtonElement,
    resultsShareLabel: document.getElementById('results-share-label') as HTMLElement,
    shareCardOverlay: document.getElementById('share-card-overlay') as HTMLElement,
    shareCloseBtn: document.getElementById('share-close-btn') as HTMLButtonElement,
    sharePreviewImg: document.getElementById('share-preview-img') as HTMLImageElement,
    shareCopyImgBtn: document.getElementById('share-copy-img-btn') as HTMLButtonElement,
    resultsRetryBtn: document.getElementById('results-retry-btn') as HTMLButtonElement,
    resultsMenuBtn: document.getElementById('results-menu-btn') as HTMLButtonElement,
    practiceRecordBadge: document.getElementById('practice-record-badge') as HTMLElement,
  };

  let calloutTimer: number | null = null;
  let pulseTimer: number | null = null;
  let themeToastTimer: number | null = null;
  let themeManuallyRolled = false;

  function toHexCss(color: number): string {
    return `#${color.toString(16).padStart(6, '0')}`;
  }

  function applyThemeUI(theme: ArenaThemeCombo): void {
    const rootStyle = document.documentElement.style;
    const { ui, targets, isLight } = theme.palette;
    rootStyle.setProperty('--theme-accent', ui.accentPrimary);
    rootStyle.setProperty('--theme-accent-2', ui.accentSecondary);
    rootStyle.setProperty('--theme-glow', ui.accentGlow);
    rootStyle.setProperty('--bg-canvas', ui.bgCanvas);
    rootStyle.setProperty('--target-melody', toHexCss(targets.melody));
    rootStyle.setProperty('--target-drum', toHexCss(targets.drum));
    document.documentElement.dataset.arenaTone = isLight ? 'light' : 'dark';

    const swatchBg = `linear-gradient(135deg, ${ui.swatch[0]} 0%, ${ui.swatch[1]} 55%, ${ui.swatch[2]} 100%)`;
    el.hudThemeToastSwatch.style.background = swatchBg;
    el.dockThemeSwatch.style.background = swatchBg;
    el.dockThemeName.textContent = theme.label;

    const rerollLabel = `切换靶场主题（当前：${theme.label} · 开局自动随机）`;
    el.titleRerollThemeBtn.setAttribute('aria-label', rerollLabel);
  }

  function showThemeToast(theme: ArenaThemeCombo): void {
    el.hudThemeToastText.textContent = `靶场 · ${theme.label}`;
    el.hudThemeToast.classList.toggle('in-lobby', isLobbyScreen(screen));
    el.hudThemeToast.classList.add('visible');
    if (themeToastTimer !== null) window.clearTimeout(themeToastTimer);
    themeToastTimer = window.setTimeout(() => {
      el.hudThemeToast.classList.remove('visible');
    }, 2300);
  }

  function prepareMatchTheme(eng: GameEngine, allowReroll: boolean): ArenaThemeCombo {
    let active = eng.getTheme();
    if (allowReroll) {
      if (themeManuallyRolled) {
        themeManuallyRolled = false;
      } else {
        active = eng.randomizeTheme(true);
      }
      applyThemeUI(active);
      showThemeToast(active);
    } else {
      applyThemeUI(active);
    }
    return active;
  }

  function syncBgmDockUI(): void {
    if (!lobbyBgm) return;
    const track = lobbyBgm.getCurrentTrack();
    const muted = lobbyBgm.isMuted();
    const playing = lobbyBgm.isPlaying();
    const waiting = lobbyBgm.isWaitingForGesture();

    el.bgmTrackTitle.textContent = `${track.name} · ${track.genre}`;
    if (muted) {
      el.bgmTrackSub.textContent = 'BGM 已静音 · 点击开启';
      el.bgmToggleTooltip.textContent = '点击开启背景音乐';
    } else if (settings.lobbyBgmVolume <= 0.001) {
      el.bgmTrackSub.textContent = `${track.bpm} BPM · 音量 0%`;
      el.bgmToggleTooltip.textContent = '点击静音背景音乐';
    } else if (waiting) {
      el.bgmTrackSub.textContent = `${track.bpm} BPM · 点击任意处渐入`;
      el.bgmToggleTooltip.textContent = '点击开启背景音乐';
    } else if (playing) {
      el.bgmTrackSub.textContent = `${track.bpm} BPM · 播放中`;
      el.bgmToggleTooltip.textContent = '点击静音背景音乐';
    } else {
      el.bgmTrackSub.textContent = `${track.bpm} BPM`;
      el.bgmToggleTooltip.textContent = '点击静音背景音乐';
    }
    el.lobbyBgmDock.classList.toggle('is-muted', muted);
    el.lobbyBgmDock.classList.toggle('is-playing', playing);
    el.lobbyBgmDock.classList.toggle('is-waiting', waiting);
  }

  function ensureAudioAndEngine(): { ctx: AudioContext; eng: GameEngine } {
    if (!audioCtx) {
      audioCtx = new AudioContext();
      audioCtx.addEventListener('statechange', () => {
        if (audioCtx?.state === 'running' && isLobbyScreen(screen)) {
          lobbyBgm?.activate();
        }
        syncBgmDockUI();
      });
    }
    if (!lobbyBgm) {
      lobbyBgm = new LobbyBgmEngine(audioCtx, settings.lobbyBgmVolume, loadLobbyBgmMuted());
    }
    if (!engine) {
      engine = new GameEngine(el.stage, audioCtx, { ...settings }, {
        onHudUpdate: handleHudUpdate,
        onHitFeedback: handleHitFeedback,
        onPointerLockChange: handlePointerLockChange,
        onSongComplete: handleSongComplete,
        onContextLost: handleWebglContextLost,
        onContextRestored: handleWebglContextRestored,
      });
      engine.setLobbyPulseProvider(() => lobbyBgm!.getTelemetry());
      const initialTheme = engine.getTheme();
      applyThemeUI(initialTheme);
      lobbyBgm.matchPalette(initialTheme.palette.id);
      syncBgmDockUI();
    }
    return { ctx: audioCtx, eng: engine };
  }

  // Initialize preview 3D stage immediately (AudioContext starts suspended until user gesture, which is safe)
  ensureAudioAndEngine();

  function isLobbyScreen(s: AppScreen): boolean {
    return s === 'title' || s === 'menu' || s === 'practice';
  }

  // Unlock & start lobby BGM gracefully on first user gesture
  function handleFirstGestureUnlock(event: Event): void {
    if (!isLobbyScreen(screen)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('#lobby-bgm-dock')) return;
    void lobbyBgm?.unlockAndActivate().then(() => syncBgmDockUI());
  }
  window.addEventListener('pointerdown', handleFirstGestureUnlock, { passive: true });
  window.addEventListener('click', handleFirstGestureUnlock, { passive: true });
  window.addEventListener('keydown', handleFirstGestureUnlock, { passive: true });

  // Live title-screen mouse parallax & BGM-reactive CSS pulse loop
  let targetMouseX = 0;
  let targetMouseY = 0;
  let smoothMouseX = 0;
  let smoothMouseY = 0;
  window.addEventListener('pointermove', (event) => {
    if (!isLobbyScreen(screen)) return;
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    targetMouseX = (event.clientX / w) * 2 - 1;
    targetMouseY = (event.clientY / h) * 2 - 1;
    el.titleOverlay.style.setProperty('--mouse-x', `${(event.clientX / w) * 100}%`);
    el.titleOverlay.style.setProperty('--mouse-y', `${(event.clientY / h) * 100}%`);
  }, { passive: true });

  function tickLobbyVisuals(): void {
    if (isLobbyScreen(screen)) {
      smoothMouseX += (targetMouseX - smoothMouseX) * 0.08;
      smoothMouseY += (targetMouseY - smoothMouseY) * 0.08;
      engine?.setLobbyMouse(smoothMouseX, smoothMouseY);

      if (lobbyBgm) {
        const t = lobbyBgm.getTelemetry();
        const rootStyle = document.documentElement.style;
        rootStyle.setProperty('--bgm-pulse', t.pulse.toFixed(3));
        rootStyle.setProperty('--bgm-energy', t.energy.toFixed(3));
        rootStyle.setProperty('--eq-0', t.bars[0].toFixed(3));
        rootStyle.setProperty('--eq-1', t.bars[1].toFixed(3));
        rootStyle.setProperty('--eq-2', t.bars[2].toFixed(3));
        rootStyle.setProperty('--eq-3', t.bars[3].toFixed(3));
        if (screen === 'title') {
          el.titleOverlay.style.setProperty('--parallax-x', `${(-smoothMouseX * 14).toFixed(2)}px`);
          el.titleOverlay.style.setProperty('--parallax-y', `${(-smoothMouseY * 10).toFixed(2)}px`);
        }
      }
    }
    window.requestAnimationFrame(tickLobbyVisuals);
  }
  window.requestAnimationFrame(tickLobbyVisuals);

  function syncPracticeUI(): void {
    const isPractice = currentBundle?.sourceMode === 'random_practice';
    const isPreview = activePlayMode === 'auto_preview';

    el.pauseTrackTitle.textContent = currentBundle?.title ?? '对局已暂停';
    el.pauseSubtitle.textContent = isPreview
      ? '自动预览已暂停，可调整音量/偏移后继续观看'
      : isPractice
        ? '节奏已定格，可打开设置中心或返回切换练枪模式'
        : '节奏已定格，可调整设置或直接继续';

    el.pauseResumeBtn.querySelector('span')!.textContent = isPreview ? '继续预览' : '继续游戏';
    el.pauseFooterHint.textContent = isPreview
      ? '自动预览模式无需锁定鼠标，可直接拖动顶部进度条跳段'
      : '点击「继续游戏」重新锁定鼠标';

    el.pauseRestartLabel.textContent = isPreview ? '重看预览' : '重新开始';
    el.pauseRestartBtn.classList.remove('btn-accent-outline');
    el.pauseMenuLabel.textContent = isPractice ? '返回练枪配置' : '返回选曲大厅';
    el.previewDoneMenuLabel.textContent = isPractice ? '返回练枪配置' : '返回选曲大厅';
    el.resultsMenuBtn.textContent = isPractice ? '返回练枪配置' : '换一首歌';
    el.resultsRetryBtn.textContent = isPractice ? '再来一局' : '再打一次';

    document
      .querySelectorAll<HTMLButtonElement>('[data-practice-group="setup-preset"] .pill-btn')
      .forEach((btn) => btn.classList.toggle('active', btn.dataset.preset === practiceConfig.preset));
    document
      .querySelectorAll<HTMLButtonElement>('[data-practice-group="setup-bpm"] .pill-btn')
      .forEach((btn) => btn.classList.toggle('active', Number(btn.dataset.bpm) === practiceConfig.bpm));
    document
      .querySelectorAll<HTMLButtonElement>('[data-practice-group="setup-duration"] .pill-btn')
      .forEach((btn) => btn.classList.toggle('active', Number(btn.dataset.duration) === practiceConfig.durationSec));

    savePracticeConfig(practiceConfig);
    refreshRecordBadges();
  }

  function formatCompactRecord(record: PersonalBestRecord): string {
    return `${Math.round(record.bestScore).toLocaleString('zh-CN')} · ${record.bestAccuracyPct.toFixed(1)}%`;
  }

  function refreshRecordBadges(): void {
    const records = loadAllRecords();

    el.trackList.querySelectorAll<HTMLElement>('[data-record-track-id]').forEach((node) => {
      const trackId = node.dataset.recordTrackId;
      if (!trackId) return;
      const rec = records[getBuiltinTrackRecordKey(trackId)];
      if (!rec) {
        node.classList.add('hidden');
        node.innerHTML = '';
        return;
      }
      node.classList.remove('hidden');
      node.innerHTML = `<span class="record-grade-pill ${rec.bestGrade}">${rec.bestGrade}</span><span>最佳 ${formatCompactRecord(rec)}</span>`;
    });

    const practiceRec = records[getPracticeRecordKey(practiceConfig)];
    if (practiceRec) {
      el.practiceRecordBadge.classList.add('has-record');
      el.practiceRecordBadge.innerHTML = `<span class="record-grade-pill ${practiceRec.bestGrade}">${practiceRec.bestGrade}</span><span>最佳 ${formatCompactRecord(practiceRec)} · ${practiceRec.plays} 局</span>`;
    } else {
      el.practiceRecordBadge.classList.remove('has-record');
      el.practiceRecordBadge.textContent = '暂无纪录 · 配置自动保存';
    }
  }

  el.setupPracticePanel.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('.pill-btn');
    if (!btn) return;
    if (btn.dataset.preset) {
      practiceConfig.preset = btn.dataset.preset as PracticePresetId;
    } else if (btn.dataset.bpm) {
      practiceConfig.bpm = Number(btn.dataset.bpm) as PracticeBpm;
    } else if (btn.dataset.duration) {
      practiceConfig.durationSec = Number(btn.dataset.duration) as PracticeDurationSec;
    }
    syncPracticeUI();
  });

  syncPracticeUI();

  function syncDocumentTitle(): void {
    if (screen === 'playing' && currentBundle) {
      if (activePlayMode === 'auto_preview') {
        document.title = `${previewInlinePaused ? '⏸' : '▶'} [自动预览] ${currentBundle.title} · NoteShot`;
      } else {
        document.title = `▶ ${currentBundle.title} · NoteShot`;
      }
    } else if (screen === 'paused') {
      document.title = '❚❚ 已暂停 · NoteShot';
    } else if (screen === 'preview_done') {
      document.title = '预览结束 · NoteShot';
    } else if (screen === 'results') {
      document.title = '结算 · NoteShot';
    } else {
      document.title = BASE_DOC_TITLE;
    }
  }

  function syncPreviewHudUI(): void {
    const isPreview = activePlayMode === 'auto_preview';
    el.hudLayer.classList.toggle('is-auto-preview', isPreview);
    el.hudPreviewBadge.classList.toggle('hidden', !isPreview);
    el.hudPreviewTimeRow.classList.toggle('hidden', !isPreview);
    el.hudPreviewControls.classList.toggle('hidden', !isPreview);
    el.hudEscHint.classList.toggle('hidden', isPreview);
    el.hudPreviewToggleBtn.textContent = previewInlinePaused ? '继续' : '暂停';
    syncDocumentTitle();
  }

  function setScreen(next: AppScreen): void {
    screen = next;
    el.titleOverlay.classList.toggle('hidden', next !== 'title');
    el.practiceSetupOverlay.classList.toggle('hidden', next !== 'practice');
    el.menuOverlay.classList.toggle('hidden', next !== 'menu');
    el.pauseOverlay.classList.toggle('hidden', next !== 'paused');
    el.previewCompleteOverlay.classList.toggle('hidden', next !== 'preview_done');
    el.resultsOverlay.classList.toggle('hidden', next !== 'results');
    el.hudLayer.classList.toggle('hidden', next !== 'playing');

    const inLobby = isLobbyScreen(next);
    el.lobbyBgmDock.classList.toggle('hidden', !inLobby);

    if (inLobby) {
      activePlayMode = 'manual';
      previewInlinePaused = false;
      syncPreviewHudUI();
      refreshRecordBadges();
      lobbyBgm?.activate();
      syncBgmDockUI();
    } else {
      lobbyBgm?.fadeOut(0.25);
    }

    if (next === 'practice' || next === 'paused' || next === 'results' || next === 'preview_done') {
      syncPracticeUI();
    }

    if (next === 'playing' && currentBundle) {
      syncPreviewHudUI();
    }
    syncDocumentTitle();
  }

  setScreen('title');

  function showStatus(kind: 'info' | 'error' | 'hidden', text = '', progressPct?: number): void {
    if (kind === 'hidden') {
      el.menuStatus.className = 'status-banner hidden';
      el.menuProgressWrap.classList.add('hidden');
      return;
    }
    el.menuStatus.className = `status-banner ${kind}`;
    el.menuStatusText.textContent = text;
    if (typeof progressPct === 'number') {
      el.menuProgressWrap.classList.remove('hidden');
      el.menuProgressFill.style.width = `${Math.round(Math.min(100, Math.max(0, progressPct)))}%`;
    } else {
      el.menuProgressWrap.classList.add('hidden');
    }
  }

  let settingsOpen = false;
  let activeSettingsTab: 'aim' | 'crosshair' | 'audio' = 'aim';

  function setSettingsTab(tab: 'aim' | 'crosshair' | 'audio'): void {
    activeSettingsTab = tab;
    el.settingsOverlay.querySelectorAll<HTMLButtonElement>('.settings-tab').forEach((btn) => {
      const active = btn.dataset.settingsTab === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    for (const id of ['aim', 'crosshair', 'audio'] as const) {
      document.getElementById(`settings-pane-${id}`)?.classList.toggle('hidden', id !== tab);
    }
  }

  function openSettingsModal(tab?: 'aim' | 'crosshair' | 'audio'): void {
    settingsOpen = true;
    if (tab) setSettingsTab(tab);
    syncSettingsUI();
    el.settingsOverlay.classList.remove('hidden');
  }

  function closeSettingsModal(): void {
    settingsOpen = false;
    el.settingsOverlay.classList.add('hidden');
  }

  function syncSettingsUI(): void {
    const profile = getSensitivityProfile(settings.sensitivityProfile);
    settings.sensitivity = clampSensitivity(profile.id, settings.sensitivity);
    const cm360 = computeCmPer360(profile.id, settings.sensitivity, settings.dpi);

    // Aim tab
    el.sensProfileGroup.querySelectorAll<HTMLButtonElement>('[data-sens-profile]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.sensProfile === profile.id);
    });
    el.setSensLabel.textContent = `${profile.label} 灵敏度`;
    el.setSensSlider.min = String(profile.minSens);
    el.setSensSlider.max = String(profile.maxSens);
    el.setSensSlider.step = String(profile.step);
    el.setSensSlider.value = String(settings.sensitivity);
    el.setSensNumber.min = String(profile.minSens);
    el.setSensNumber.max = String(profile.maxSens);
    el.setSensNumber.step = String(profile.step);
    el.setSensNumber.value = settings.sensitivity.toFixed(profile.decimals);
    el.setDpiInput.value = String(settings.dpi);
    el.setCm360Val.textContent = `${cm360.toFixed(1)} cm/360°`;

    el.setFovSlider.value = String(settings.fov);
    el.setFovVal.textContent = `${settings.fov}°`;
    el.settingsOverlay.querySelectorAll<HTMLButtonElement>('[data-fov]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.fov) === settings.fov);
    });
    el.settingsOverlay.querySelectorAll<HTMLButtonElement>('[data-dpi]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.dpi) === settings.dpi);
    });
    el.setViewmodelToggle.checked = settings.showViewmodel;
    el.weaponModelSection.classList.toggle('is-muted', !settings.showViewmodel);
    el.weaponModelGroup.querySelectorAll<HTMLButtonElement>('[data-weapon-model]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.weaponModel === settings.weaponModel);
    });

    // Crosshair tab & live HUD crosshair
    el.crosshairStyleGroup.querySelectorAll<HTMLButtonElement>('[data-ch-style]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.chStyle === settings.crosshair.style);
    });
    el.setChSizeSlider.value = String(settings.crosshair.size);
    el.setChSizeVal.textContent = `${settings.crosshair.size} px`;
    el.setChThickSlider.value = String(settings.crosshair.thickness);
    el.setChThickVal.textContent = `${settings.crosshair.thickness} px`;
    el.setChGapSlider.value = String(settings.crosshair.gap);
    el.setChGapVal.textContent = `${settings.crosshair.gap} px`;
    el.setChColorInput.value = settings.crosshair.color;
    el.setChOutlineToggle.checked = settings.crosshair.outline;
    el.settingsOverlay.querySelectorAll<HTMLButtonElement>('[data-ch-color]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.chColor?.toLowerCase() === settings.crosshair.color.toLowerCase());
    });
    const svgHtml = renderCrosshairSvg(settings.crosshair);
    el.crosshair.innerHTML = svgHtml;
    el.crosshairPreview.innerHTML = svgHtml;

    // Audio tab
    el.setMusicSlider.value = String(settings.musicVolume);
    el.setMusicVal.textContent = `${Math.round(settings.musicVolume * 100)}%`;
    el.setSfxSlider.value = String(settings.sfxVolume);
    el.setSfxVal.textContent = `${Math.round(settings.sfxVolume * 100)}%`;
    el.setOffsetSlider.value = String(settings.audioOffsetMs);
    el.setOffsetVal.textContent = `${settings.audioOffsetMs > 0 ? '+' : ''}${Math.round(settings.audioOffsetMs)} ms`;
    const lobbyBgmMuted = lobbyBgm?.isMuted() ?? loadLobbyBgmMuted();
    el.setLobbyBgmToggle.checked = !lobbyBgmMuted;
    el.setLobbyBgmVolRow.classList.toggle('is-muted', lobbyBgmMuted);
    el.setLobbyBgmVolSlider.value = String(settings.lobbyBgmVolume);
    el.setLobbyBgmVolVal.textContent = `${Math.round(settings.lobbyBgmVolume * 100)}%`;

    // Pause readout
    el.pauseSettingsReadout.textContent = `${profile.shortLabel} ${settings.sensitivity.toFixed(profile.decimals)} · ${settings.fov}°`;

    engine?.updateSettings({ ...settings, crosshair: { ...settings.crosshair } });
    lobbyBgm?.setVolume(settings.lobbyBgmVolume);
    saveSettings(settings);
  }

  // Settings Modal wiring
  el.settingsOverlay.querySelectorAll<HTMLButtonElement>('.settings-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.settingsTab as 'aim' | 'crosshair' | 'audio' | undefined;
      if (tab) setSettingsTab(tab);
    });
  });

  el.titleSettingsBtn.addEventListener('click', () => openSettingsModal());
  el.menuSettingsBtn.addEventListener('click', () => openSettingsModal());
  el.practiceSettingsBtn.addEventListener('click', () => openSettingsModal());
  el.pauseSettingsBtn.addEventListener('click', () => openSettingsModal());
  el.settingsCloseXBtn.addEventListener('click', () => closeSettingsModal());
  el.settingsDoneBtn.addEventListener('click', () => closeSettingsModal());
  el.settingsOverlay.addEventListener('click', (event) => {
    if (event.target === el.settingsOverlay) closeSettingsModal();
  });

  el.settingsResetBtn.addEventListener('click', () => {
    const fresh = createDefaultSettings();
    Object.assign(settings, fresh);
    settings.crosshair = { ...fresh.crosshair };
    if (lobbyBgm) {
      lobbyBgm.setMuted(false);
      saveLobbyBgmMuted(false);
      if (isLobbyScreen(screen)) void lobbyBgm.unlockAndActivate().then(() => syncBgmDockUI());
      syncBgmDockUI();
    }
    syncSettingsUI();
  });

  el.sensProfileGroup.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-sens-profile]');
    const nextProfile = btn?.dataset.sensProfile as SensitivityProfileId | undefined;
    if (!nextProfile || nextProfile === settings.sensitivityProfile) return;
    settings.sensitivity = convertSensitivity(settings.sensitivityProfile, settings.sensitivity, nextProfile);
    settings.sensitivityProfile = nextProfile;
    syncSettingsUI();
  });

  el.setSensSlider.addEventListener('input', () => {
    settings.sensitivity = clampSensitivity(settings.sensitivityProfile, Number(el.setSensSlider.value));
    syncSettingsUI();
  });
  el.setSensNumber.addEventListener('change', () => {
    settings.sensitivity = clampSensitivity(settings.sensitivityProfile, Number(el.setSensNumber.value));
    syncSettingsUI();
  });
  el.setDpiInput.addEventListener('change', () => {
    settings.dpi = Math.round(clampNum(Number(el.setDpiInput.value), 200, 6400, 800));
    syncSettingsUI();
  });
  el.settingsOverlay.querySelectorAll<HTMLButtonElement>('[data-dpi]').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.dpi = Number(btn.dataset.dpi) || 800;
      syncSettingsUI();
    });
  });

  el.setFovSlider.addEventListener('input', () => {
    settings.fov = Math.round(clampNum(Number(el.setFovSlider.value), 70, 120, 103));
    syncSettingsUI();
  });
  el.settingsOverlay.querySelectorAll<HTMLButtonElement>('[data-fov]').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.fov = Math.round(clampNum(Number(btn.dataset.fov), 70, 120, 103));
      syncSettingsUI();
    });
  });

  el.setViewmodelToggle.addEventListener('change', () => {
    settings.showViewmodel = el.setViewmodelToggle.checked;
    syncSettingsUI();
  });

  el.weaponModelGroup.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-weapon-model]');
    const nextWeapon = btn?.dataset.weaponModel as WeaponModelId | undefined;
    if (!nextWeapon || !isWeaponModelId(nextWeapon) || nextWeapon === settings.weaponModel) return;
    settings.weaponModel = nextWeapon;
    if (!settings.showViewmodel) {
      settings.showViewmodel = true;
    }
    syncSettingsUI();
  });

  el.crosshairPreviewBgBtn.addEventListener('click', () => {
    const isLight = el.crosshairPreviewBox.classList.toggle('light-bg');
    el.crosshairPreviewBgBtn.textContent = isLight ? '切换深色背景' : '切换浅色背景';
  });

  el.crosshairStyleGroup.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-ch-style]');
    const nextStyle = btn?.dataset.chStyle as CrosshairStyle | undefined;
    if (!nextStyle) return;
    settings.crosshair.style = nextStyle;
    syncSettingsUI();
  });
  el.setChSizeSlider.addEventListener('input', () => {
    settings.crosshair.size = Math.round(clampNum(Number(el.setChSizeSlider.value), 4, 24, 10));
    syncSettingsUI();
  });
  el.setChThickSlider.addEventListener('input', () => {
    settings.crosshair.thickness = Math.round(clampNum(Number(el.setChThickSlider.value), 1, 6, 2));
    syncSettingsUI();
  });
  el.setChGapSlider.addEventListener('input', () => {
    settings.crosshair.gap = Math.round(clampNum(Number(el.setChGapSlider.value), 0, 14, 3));
    syncSettingsUI();
  });
  el.settingsOverlay.querySelectorAll<HTMLButtonElement>('[data-ch-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.chColor && isValidHexColor(btn.dataset.chColor)) {
        settings.crosshair.color = btn.dataset.chColor;
        syncSettingsUI();
      }
    });
  });
  el.setChColorInput.addEventListener('input', () => {
    if (isValidHexColor(el.setChColorInput.value)) {
      settings.crosshair.color = el.setChColorInput.value;
      syncSettingsUI();
    }
  });
  el.setChOutlineToggle.addEventListener('change', () => {
    settings.crosshair.outline = el.setChOutlineToggle.checked;
    syncSettingsUI();
  });

  el.setMusicSlider.addEventListener('input', () => {
    settings.musicVolume = clampNum(Number(el.setMusicSlider.value), 0, 1, 0.72);
    syncSettingsUI();
  });
  el.setSfxSlider.addEventListener('input', () => {
    settings.sfxVolume = clampNum(Number(el.setSfxSlider.value), 0, 1, 0.9);
    syncSettingsUI();
  });
  el.setOffsetSlider.addEventListener('input', () => {
    settings.audioOffsetMs = clampNum(Number(el.setOffsetSlider.value), -150, 150, 0);
    syncSettingsUI();
  });
  el.setLobbyBgmToggle.addEventListener('change', () => {
    ensureAudioAndEngine();
    if (!lobbyBgm) return;
    const muted = !el.setLobbyBgmToggle.checked;
    lobbyBgm.setMuted(muted);
    saveLobbyBgmMuted(muted);
    el.setLobbyBgmVolRow.classList.toggle('is-muted', muted);
    if (!muted && isLobbyScreen(screen)) {
      void lobbyBgm.unlockAndActivate().then(() => syncBgmDockUI());
    }
    window.setTimeout(syncBgmDockUI, 60);
  });
  el.setLobbyBgmVolSlider.addEventListener('input', () => {
    settings.lobbyBgmVolume = clampNum(Number(el.setLobbyBgmVolSlider.value), 0, 1, DEFAULT_LOBBY_BGM_VOLUME);
    syncSettingsUI();
    syncBgmDockUI();
  });

  setSettingsTab(activeSettingsTab);
  syncSettingsUI();

  function clearImportedNoteFlow(): void {
    importedNoteFlow = null;
    importedNoteFlowLabel = '';
    selectedNoteFlowOptionId = '';
    el.noteflowTrackSelect.innerHTML = '';
  }

  function clearImportedMidi(): void {
    importedMidi = null;
    importedMidiLabel = '';
    selectedMidiTrackId = '';
    selectedMidiChartMode = 'melody';
    el.midiTrackSelect.innerHTML = '';
    el.midiModeSelect.value = 'melody';
  }

  function getNoteFlowMetaTags(noteflow: NoteFlowImportResult): string[] {
    const tags: string[] = [];
    if (isNoteFlowPolyphonic(noteflow)) tags.push('完整复调');
    const engine = noteflow.analysisOptions?.engine;
    if (engine && engine !== 'auto') tags.push(NOTEFLOW_ENGINE_LABELS[engine]);
    const programs = new Set(noteflow.notes.map((note) => note.program).filter((p): p is number => p !== undefined));
    if (programs.size >= 2) tags.push(`${programs.size} 种乐器`);
    if (noteflow.audioSourceTrack) tags.push(`原生音轨 ${noteflow.audioSourceTrack}`);
    if (noteflow.drumsAudioBytes) tags.push('含纯鼓轨');
    return tags;
  }

  function renderNoteFlowChartOptions(): void {
    el.noteflowTrackSelect.innerHTML = '';
    if (!importedNoteFlow) {
      selectedNoteFlowOptionId = '';
      return;
    }
    const options = getNoteFlowChartOptions(importedNoteFlow);
    if (!options.length) {
      selectedNoteFlowOptionId = '';
      return;
    }
    for (const opt of options) {
      const optionEl = document.createElement('option');
      optionEl.value = opt.id;
      optionEl.textContent = opt.kind === 'program'
        ? `${opt.label}（${opt.noteCount} 音符）`
        : `${opt.label} · ${opt.noteCount} 音符`;
      el.noteflowTrackSelect.appendChild(optionEl);
    }
    if (!options.some((opt) => opt.id === selectedNoteFlowOptionId)) {
      selectedNoteFlowOptionId = options[0].id;
    }
    el.noteflowTrackSelect.value = selectedNoteFlowOptionId;
  }

  function syncMidiModeSelect(): void {
    if (!importedMidi) {
      el.midiModeSelect.classList.add('hidden');
      return;
    }
    const activeTrack = importedMidi.tracks.find((item) => item.id === (selectedMidiTrackId || importedMidi!.defaultTrackId));
    const poly = activeTrack ? isMidiTrackPolyphonic(activeTrack) : false;
    el.midiModeSelect.classList.toggle('hidden', !poly);
    el.midiModeSelect.value = selectedMidiChartMode;
  }

  function renderMidiTrackOptions(): void {
    el.midiTrackSelect.innerHTML = '';
    if (!importedMidi) return;
    for (const track of importedMidi.tracks) {
      const option = document.createElement('option');
      option.value = track.id;
      const tags: string[] = [];
      if (track.id === importedMidi.defaultTrackId) tags.push('自动主旋律');
      if (track.isPercussion) tags.push('打击乐');
      else if (track.instrumentName && !track.name.includes(track.instrumentName)) tags.push(track.instrumentName);
      const tagSuffix = tags.length ? ` · ${tags.join(' / ')}` : '';
      option.textContent = `${track.name}${tagSuffix}（${track.noteCount} 音符）`;
      el.midiTrackSelect.appendChild(option);
    }
    el.midiTrackSelect.value = selectedMidiTrackId || importedMidi.defaultTrackId;
    syncMidiModeSelect();
  }

  function refreshTrackSelectionUI(): void {
    const cards = el.trackList.querySelectorAll<HTMLButtonElement>('.track-option');
    const usingBuiltin = !uploadedAudioFile && !importedNoteFlow?.originalAudioBytes && !importedMidi;
    cards.forEach((btn) => {
      btn.classList.toggle('selected', usingBuiltin && btn.dataset.trackId === selectedBuiltinId);
    });

    if (uploadedAudioFile) {
      el.localAudioChip.classList.remove('hidden');
      el.localAudioName.textContent = `本地音频：${uploadedAudioFile.name}`;
    } else {
      el.localAudioChip.classList.add('hidden');
    }

    if (importedNoteFlow) {
      const tags = getNoteFlowMetaTags(importedNoteFlow);
      const suffix = tags.length ? ` · ${tags.join(' · ')}` : '';
      el.noteflowChip.classList.remove('hidden');
      el.noteflowName.textContent = `NoteFlow：${importedNoteFlowLabel}（${importedNoteFlow.notes.length} 音符${suffix}）`;
      const options = getNoteFlowChartOptions(importedNoteFlow);
      if (options.length > 0) {
        el.noteflowTrackPicker.classList.remove('hidden');
        if (el.noteflowTrackSelect.value !== selectedNoteFlowOptionId) {
          el.noteflowTrackSelect.value = selectedNoteFlowOptionId || options[0].id;
        }
      } else {
        el.noteflowTrackPicker.classList.add('hidden');
      }
    } else {
      el.noteflowChip.classList.add('hidden');
      el.noteflowTrackPicker.classList.add('hidden');
    }

    if (importedMidi) {
      el.midiChip.classList.remove('hidden');
      el.midiName.textContent = `MIDI：${importedMidiLabel}（${Math.round(importedMidi.bpm)} BPM · ${importedMidi.tracks.length} 轨）`;
      el.midiTrackPicker.classList.remove('hidden');
      if (el.midiTrackSelect.value !== selectedMidiTrackId) {
        el.midiTrackSelect.value = selectedMidiTrackId || importedMidi.defaultTrackId;
      }
      syncMidiModeSelect();
    } else {
      el.midiChip.classList.add('hidden');
      el.midiTrackPicker.classList.add('hidden');
      el.midiModeSelect.classList.add('hidden');
    }
  }

  el.trackList.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('.track-option');
    if (!btn?.dataset.trackId) return;
    selectedBuiltinId = btn.dataset.trackId;
    uploadedAudioFile = null;
    clearImportedMidi();
    if (importedNoteFlow?.originalAudioBytes) {
      clearImportedNoteFlow();
    }
    showStatus('hidden');
    refreshTrackSelectionUI();
  });

  async function handleMidiFile(file: File): Promise<boolean> {
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseMidiFile(buffer, file.name);
      importedMidi = parsed;
      importedMidiLabel = file.name;
      selectedMidiTrackId = parsed.defaultTrackId;
      selectedMidiChartMode = 'melody';
      uploadedAudioFile = null;
      clearImportedNoteFlow();
      renderMidiTrackOptions();
      const activeTrack = parsed.tracks.find((track) => track.id === selectedMidiTrackId) ?? parsed.tracks[0];
      const polyHint = activeTrack && isMidiTrackPolyphonic(activeTrack) ? '，复调轨道默认提取主旋律' : '';
      showStatus(
        'info',
        `已导入 MIDI（${Math.round(parsed.bpm)} BPM，共 ${parsed.tracks.length} 轨，当前主轨：${activeTrack?.name ?? '默认轨道'}${polyHint}），可直接开始游戏。`,
      );
      refreshTrackSelectionUI();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'MIDI 文件解析失败';
      showStatus('error', `MIDI 导入失败：${message}`);
      return false;
    }
  }

  async function handleNoteFlowJsonFile(file: File): Promise<boolean> {
    try {
      const text = await file.text();
      importedNoteFlow = parseNoteFlowJson(text, file.name.replace(/\.json$/i, ''));
      importedNoteFlowLabel = file.name;
      selectedNoteFlowOptionId = '';
      clearImportedMidi();
      renderNoteFlowChartOptions();
      refreshTrackSelectionUI();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'NoteFlow JSON 解析失败';
      showStatus('error', `JSON 导入失败：${message}`);
      return false;
    }
  }

  async function handleNoteFlowArchiveFile(file: File): Promise<boolean> {
    try {
      const buffer = await file.arrayBuffer();
      importedNoteFlow = parseNoteFlowArchive(buffer, file.name);
      importedNoteFlowLabel = file.name;
      selectedNoteFlowOptionId = '';
      uploadedAudioFile = null;
      clearImportedMidi();
      renderNoteFlowChartOptions();
      const tags = getNoteFlowMetaTags(importedNoteFlow);
      if (!importedNoteFlow.drumsAudioBytes && !importedNoteFlow.audioSourceTrack) {
        tags.push('含原曲音频');
      }
      const modeHint = isNoteFlowPolyphonic(importedNoteFlow) ? '，已默认智能主旋律，可下方切换声部或完整复调' : '';
      showStatus(
        'info',
        `已导入 .noteflow 项目（${importedNoteFlow.notes.length} 个音符${tags.length ? `，${tags.join(' / ')}` : ''}${modeHint}），可直接开始游戏。`,
      );
      refreshTrackSelectionUI();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : '.noteflow 项目解析失败';
      showStatus('error', `.noteflow 导入失败：${message}`);
      return false;
    }
  }

  async function handleIncomingFiles(files: FileList | File[]): Promise<void> {
    const list = Array.from(files);
    if (!list.length) return;

    const archive = list.find((file) => file.name.toLowerCase().endsWith('.noteflow'));
    if (archive) {
      await handleNoteFlowArchiveFile(archive);
      return;
    }

    const midiFile = list.find((file) => /\.(mid|midi)$/i.test(file.name));
    if (midiFile) {
      await handleMidiFile(midiFile);
      return;
    }

    let audioLoaded = false;
    let jsonLoaded = false;
    const unsupported: string[] = [];

    for (const file of list) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.mp3') || lower.endsWith('.wav')) {
        uploadedAudioFile = file;
        clearImportedMidi();
        if (importedNoteFlow?.originalAudioBytes) {
          clearImportedNoteFlow();
        }
        audioLoaded = true;
      } else if (lower.endsWith('.json')) {
        const ok = await handleNoteFlowJsonFile(file);
        if (!ok) return;
        jsonLoaded = true;
      } else {
        unsupported.push(file.name);
      }
    }

    refreshTrackSelectionUI();
    if (!audioLoaded && !jsonLoaded) {
      showStatus('error', `仅支持 MP3 / WAV、.noteflow、.mid 或 NoteFlow JSON 文件（无法识别：${unsupported.join('、')}）。`);
      return;
    }

    if (uploadedAudioFile && importedNoteFlow && !importedNoteFlow.originalAudioBytes) {
      showStatus('info', `已配对本地音频与 NoteFlow 曲谱（${importedNoteFlow.notes.length} 个音符），可直接开始游戏。`);
    } else if (audioLoaded && uploadedAudioFile) {
      showStatus('info', `已选择本地音频：${uploadedAudioFile.name}`);
    } else if (jsonLoaded && importedNoteFlow) {
      showStatus('info', `已加载 NoteFlow JSON（${importedNoteFlow.notes.length} 个音符），请再拖入或选择对应 MP3 / WAV 音频。`);
    }
  }

  el.audioFileInput.addEventListener('change', () => {
    if (el.audioFileInput.files?.length) {
      void handleIncomingFiles(el.audioFileInput.files);
    }
    el.audioFileInput.value = '';
  });

  el.audioDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.audioDropzone.classList.add('drag-over');
  });
  el.audioDropzone.addEventListener('dragleave', () => {
    el.audioDropzone.classList.remove('drag-over');
  });
  el.audioDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    el.audioDropzone.classList.remove('drag-over');
    if (e.dataTransfer?.files?.length) {
      void handleIncomingFiles(e.dataTransfer.files);
    }
  });

  el.clearAudioBtn.addEventListener('click', () => {
    uploadedAudioFile = null;
    showStatus('hidden');
    refreshTrackSelectionUI();
  });

  el.clearNfBtn.addEventListener('click', () => {
    clearImportedNoteFlow();
    showStatus('hidden');
    refreshTrackSelectionUI();
  });

  el.noteflowTrackSelect.addEventListener('change', () => {
    if (!importedNoteFlow) return;
    selectedNoteFlowOptionId = el.noteflowTrackSelect.value;
    const selection = resolveNoteFlowSelection(importedNoteFlow, selectedNoteFlowOptionId);
    if (selection.activeOption) {
      const modeLabel = selection.chartMode === 'full' ? '完整复调节拍' : '智能主旋律';
      showStatus('info', `已切换 NoteFlow 靶位声部：${selection.activeOption.label}（${selection.notes.length} 音符 · ${modeLabel}）。`);
    }
  });

  el.clearMidiBtn.addEventListener('click', () => {
    clearImportedMidi();
    showStatus('hidden');
    refreshTrackSelectionUI();
  });

  el.midiTrackSelect.addEventListener('change', () => {
    if (!importedMidi) return;
    selectedMidiTrackId = el.midiTrackSelect.value || importedMidi.defaultTrackId;
    selectedMidiChartMode = 'melody';
    syncMidiModeSelect();
    const track = importedMidi.tracks.find((item) => item.id === selectedMidiTrackId);
    if (track) {
      const polyHint = isMidiTrackPolyphonic(track) ? ' · 默认主旋律' : '';
      showStatus('info', `已切换 MIDI 靶位轨道：${track.name}（${track.noteCount} 音符${polyHint}）。`);
    }
  });

  el.midiModeSelect.addEventListener('change', () => {
    if (!importedMidi) return;
    selectedMidiChartMode = el.midiModeSelect.value === 'full' ? 'full' : 'melody';
    const track = importedMidi.tracks.find((item) => item.id === (selectedMidiTrackId || importedMidi!.defaultTrackId));
    const modeLabel = selectedMidiChartMode === 'full' ? '完整复调节拍' : '智能主旋律';
    showStatus('info', `已切换 MIDI 出靶模式：${track?.name ?? '当前轨道'} · ${modeLabel}。`);
  });

  function formatMinSec(sec: number): string {
    const clamped = Math.max(0, Math.floor(sec));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function handleHudUpdate(hud: HudSnapshot): void {
    lastHudSongTime = hud.songTime;
    lastHudDuration = hud.duration;
    const pct = hud.duration > 0 ? Math.min(100, Math.max(0, (hud.songTime / hud.duration) * 100)) : 0;
    el.hudProgressFill.style.width = `${pct.toFixed(2)}%`;
    el.hudProgressThumb.style.left = `${pct.toFixed(2)}%`;
    el.hudProgressBar.setAttribute('aria-valuenow', String(Math.round(pct)));
    el.hudPreviewTime.textContent = `${formatMinSec(hud.songTime)} / ${formatMinSec(hud.duration)}`;
    el.hudScore.textContent = Math.round(hud.score).toLocaleString('zh-CN');
    el.hudCombo.textContent = `${hud.combo}x`;
    el.hudCombo.className = `hud-combo tier-${hud.comboTier}`;

    // Keep Pause overlay live stats in sync
    el.pauseScoreVal.textContent = Math.round(hud.score).toLocaleString('zh-CN');
    el.pauseComboVal.textContent = `${hud.combo}x`;
    el.pauseTimeVal.textContent = `${formatMinSec(hud.songTime)} / ${formatMinSec(hud.duration)}`;
    el.pauseProgressFill.style.width = `${pct.toFixed(2)}%`;

    if (currentBundle?.sourceMode === 'random_practice' && currentBundle.practiceConfig) {
      const meta = getPracticePresetMeta(currentBundle.practiceConfig.preset);
      const remainingSec = Math.max(0, Math.ceil(hud.duration - hud.songTime));
      el.hudModeBadge.className = 'hud-mode-badge practice';
      el.hudModeBadge.textContent = `${meta.shortLabel} · ${currentBundle.practiceConfig.bpm} BPM · ${remainingSec}s`;
    } else {
      el.hudModeBadge.className = `hud-mode-badge ${hud.activeSource}`;
      el.hudModeBadge.textContent = SOURCE_BADGE_LABELS[hud.activeSource];
    }
  }

  function handleHitFeedback(info: {
    kind: JudgmentKind;
    text?: string;
    timing?: TimingCategory;
    deltaMs?: number;
    isBullseye?: boolean;
  }): void {
    if (info.kind !== 'miss') {
      el.crosshair.classList.remove('pulse-hit', 'pulse-perfect', 'pulse-crit', 'pulse-shield');
      void el.crosshair.offsetWidth;
      const pulseClass = info.kind === 'crit_perfect'
        ? 'pulse-crit'
        : info.kind === 'perfect'
          ? 'pulse-perfect'
          : info.kind === 'early_shield'
            ? 'pulse-shield'
            : 'pulse-hit';
      el.crosshair.classList.add(pulseClass);
      if (pulseTimer !== null) window.clearTimeout(pulseTimer);
      pulseTimer = window.setTimeout(() => {
        el.crosshair.classList.remove('pulse-hit', 'pulse-perfect', 'pulse-crit', 'pulse-shield');
      }, 120);
    }

    let label = info.text;
    if (!label) {
      if (info.kind === 'crit_perfect') label = 'CRIT PERFECT';
      else if (info.kind === 'perfect') label = 'PERFECT';
      else if (info.kind === 'great') label = 'GREAT';
      else if (info.kind === 'good') label = 'GOOD';
      else if (info.kind === 'early_shield') label = 'TOO EARLY';
      else label = 'MISS';
    }
    if ((info.kind === 'great' || info.kind === 'good') && typeof info.deltaMs === 'number' && Number.isFinite(info.deltaMs)) {
      const rounded = Math.round(info.deltaMs);
      const sign = rounded > 0 ? '+' : '';
      label = `${label}${info.isBullseye ? ' · CORE' : ''} ${sign}${rounded}ms`;
    }

    el.hitCallout.textContent = label;
    el.hitCallout.className = `hit-callout visible ${info.kind}`;
    if (calloutTimer !== null) window.clearTimeout(calloutTimer);
    calloutTimer = window.setTimeout(() => {
      el.hitCallout.classList.remove('visible');
    }, 340);
  }

  function syncLockPrompt(): void {
    const needsLock = screen === 'playing' && activePlayMode === 'manual' && !(engine?.isLocked() ?? false);
    el.hudLockPrompt.classList.toggle('hidden', !needsLock);
  }

  function handleWebglContextLost(): void {
    if (screen === 'playing') {
      previewInlinePaused = false;
      setScreen('paused');
      el.pauseSubtitle.textContent = '图形上下文暂时中断，正在等待显卡自动恢复…';
    } else {
      showStatus('info', '图形上下文已重置，正在自动恢复 3D 靶场…');
    }
  }

  function handleWebglContextRestored(): void {
    if (engine) {
      applyThemeUI(engine.getTheme());
    }
    if (screen === 'paused') {
      syncPracticeUI();
    } else {
      showStatus('hidden');
    }
  }

  function handlePointerLockChange(locked: boolean): void {
    if (!locked && screen === 'playing' && activePlayMode === 'manual') {
      engine?.pause();
      setScreen('paused');
    }
    syncLockPrompt();
  }

  function handleSongComplete(results: ResultsSummary): void {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    if (activePlayMode === 'auto_preview') {
      previewInlinePaused = false;
      el.previewDoneTitle.textContent = results.title;
      const targetCount = currentBundle?.level.targets.length ?? results.hits;
      const bpm = Math.round(currentBundle?.level.bpm ?? 0);
      const bpmLabel = bpm > 0 ? ` · ${bpm} BPM` : '';
      el.previewDoneSubtitle.textContent = `${SOURCE_LABELS[results.sourceMode]}${bpmLabel} · 共 ${targetCount} 个靶点 · 节奏演示完成`;
      setScreen('preview_done');
      return;
    }
    lastResults = results;
    lastResultsIsNewBest = false;
    lastResultsIsFirstClear = false;
    lastResultsScoreDelta = 0;

    const recordOutcome = currentBundle
      ? saveRunRecord(
          getBundleRecordKey(currentBundle, currentBundle.sourceMode === 'builtin' ? selectedBuiltinId : null),
          results,
        )
      : null;

    if (recordOutcome) {
      const showNewBest = recordOutcome.isNewBestScore && !recordOutcome.isFirstClear;
      lastResultsIsNewBest = recordOutcome.isNewBestScore;
      lastResultsIsFirstClear = recordOutcome.isFirstClear;
      lastResultsScoreDelta = recordOutcome.scoreDelta;
      el.resNewBestBadge.classList.toggle('hidden', !recordOutcome.isNewBestScore);
      el.resNewBestBadge.textContent = recordOutcome.isFirstClear ? '首次纪录' : 'NEW BEST';

      if (showNewBest && recordOutcome.previousBestScore !== null) {
        const deltaStr = Math.round(recordOutcome.scoreDelta).toLocaleString('zh-CN');
        const prevStr = Math.round(recordOutcome.previousBestScore).toLocaleString('zh-CN');
        el.resRecordMeta.textContent = `刷新个人最佳 +${deltaStr}（原纪录 ${prevStr}）`;
        el.resRecordMeta.className = 'results-record-meta is-new-best';
      } else if (recordOutcome.isFirstClear) {
        el.resRecordMeta.textContent = '已自动保存为该曲目的首个本地个人纪录';
        el.resRecordMeta.className = 'results-record-meta';
      } else {
        const bestStr = Math.round(recordOutcome.record.bestScore).toLocaleString('zh-CN');
        const highlights: string[] = [];
        if (recordOutcome.isNewBestGrade) highlights.push('刷新最高评级');
        if (recordOutcome.isNewMaxCombo) highlights.push('刷新最大连击');
        const suffix = highlights.length > 0 ? ` · ${highlights.join(' / ')}` : '';
        el.resRecordMeta.textContent = `历史最佳 ${bestStr}（评级 ${recordOutcome.record.bestGrade}）${suffix}`;
        el.resRecordMeta.className = highlights.length > 0 ? 'results-record-meta is-new-best' : 'results-record-meta';
      }
      refreshRecordBadges();
    } else {
      el.resNewBestBadge.classList.add('hidden');
      el.resRecordMeta.className = 'results-record-meta hidden';
    }

    if (shareResetTimer !== null) {
      window.clearTimeout(shareResetTimer);
      shareResetTimer = null;
    }
    el.resultsShareBtn.classList.remove('copied');
    el.resultsShareLabel.textContent = '分享战绩';

    el.resultsTitle.textContent = results.title;
    el.resultsSubtitle.textContent = `${SOURCE_LABELS[results.sourceMode]} · CRIT ${results.critPerfects} · PERFECT ${results.perfects} · GREAT ${results.greats} · GOOD ${results.goods} · MISS ${results.misses}`;
    el.resScore.textContent = Math.round(results.score).toLocaleString('zh-CN');
    el.resGrade.textContent = results.grade;
    el.resGrade.className = `grade-badge ${results.grade}`;
    el.resAccuracy.textContent = `${results.accuracyPct.toFixed(1)}%`;
    el.resBullseye.textContent = `${results.bullseyePct.toFixed(1)}%`;
    el.resMaxCombo.textContent = `${results.maxCombo}x`;
    el.resReaction.textContent =
      results.hits > 0 && results.avgReactionMs > 0
        ? `${Math.round(results.avgReactionMs)} ms`
        : '--';

    el.resBarEarly.style.width = `${results.earlyPct}%`;
    el.resBarPerfect.style.width = `${results.perfectPct}%`;
    el.resBarLate.style.width = `${results.latePct}%`;
    el.resEarlyPct.textContent = `Early ${results.earlyPct.toFixed(1)}%`;
    el.resPerfectPct.textContent = `Perfect ${results.perfectPct.toFixed(1)}%`;
    el.resLatePct.textContent = `Late ${results.latePct.toFixed(1)}%`;

    setScreen('results');
  }

  async function prepareSelectedSong(ctx: AudioContext): Promise<LoadedSongBundle> {
    if (importedMidi) {
      showStatus('info', '正在合成 MIDI 多轨音频并生成关卡...', 12);
      const activeTrack = importedMidi.tracks.find((item) => item.id === (selectedMidiTrackId || importedMidi!.defaultTrackId));
      const chartMode = activeTrack && isMidiTrackPolyphonic(activeTrack) ? selectedMidiChartMode : undefined;
      return buildMidiSongBundle(
        importedMidi,
        selectedMidiTrackId || importedMidi.defaultTrackId,
        ctx,
        (pct) => showStatus('info', '正在合成 MIDI 多轨音频...', 12 + pct * 0.84),
        chartMode,
      );
    }

    if (importedNoteFlow?.originalAudioBytes) {
      showStatus('info', '正在解码 .noteflow 音频与分轨...', 12);
      const audioBuffer = await ctx.decodeAudioData(importedNoteFlow.originalAudioBytes.slice(0));
      let drumBuffer: AudioBuffer | undefined;
      if (importedNoteFlow.drumsAudioBytes) {
        try {
          drumBuffer = await ctx.decodeAudioData(importedNoteFlow.drumsAudioBytes.slice(0));
        } catch {
          drumBuffer = undefined;
        }
      }
      const analysis = await analyzeAudioBuffer(
        audioBuffer,
        (pct) => showStatus('info', '正在分析鼓点与能量段落...', 20 + pct * 0.7),
        drumBuffer,
      );
      showStatus('info', '正在生成 NoteFlow 混合关卡...', 95);
      const selection = resolveNoteFlowSelection(importedNoteFlow, selectedNoteFlowOptionId);
      const level = generateLevel({
        title: importedNoteFlow.title,
        sourceMode: 'noteflow_hybrid',
        analysis,
        noteflow: { ...importedNoteFlow, notes: selection.notes },
        chartMode: selection.activeOption ? selection.chartMode : undefined,
      });
      return {
        title: level.title,
        sourceMode: 'noteflow_hybrid',
        audioBuffer,
        level,
      };
    }

    if (uploadedAudioFile) {
      showStatus('info', '正在解码本地音频...', 10);
      const arrayBuf = await uploadedAudioFile.arrayBuffer();
      const audioBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
      const analysis = await analyzeAudioBuffer(audioBuffer, (pct) => {
        showStatus('info', '正在分析鼓点、旋律与副歌段落...', 18 + pct * 0.74);
      });
      const sourceMode = importedNoteFlow ? 'noteflow_hybrid' : 'auto';
      const title = uploadedAudioFile.name.replace(/\.(mp3|wav)$/i, '');
      showStatus('info', '正在生成关卡时间轴...', 95);
      const selection = importedNoteFlow
        ? resolveNoteFlowSelection(importedNoteFlow, selectedNoteFlowOptionId)
        : undefined;
      const level = generateLevel({
        title,
        sourceMode,
        analysis,
        noteflow: importedNoteFlow && selection ? { ...importedNoteFlow, notes: selection.notes } : undefined,
        chartMode: selection?.activeOption ? selection.chartMode : undefined,
      });
      return {
        title: level.title,
        sourceMode,
        audioBuffer,
        level,
      };
    }

    showStatus('info', '正在合成内置测试曲...', 45);
    return generateBuiltinTrack(selectedBuiltinId, ctx);
  }

  async function launchRandomPractice(rerollTheme = true, mode: PlayMode = 'manual'): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    el.startGameBtn.disabled = true;
    el.previewGameBtn.disabled = true;
    el.titleQuickplayBtn.disabled = true;
    el.practiceStartBtn.disabled = true;
    el.practicePreviewBtn.disabled = true;
    el.pauseRestartBtn.disabled = true;
    el.resultsRetryBtn.disabled = true;

    try {
      const { ctx, eng } = ensureAudioAndEngine();
      // Request pointer lock synchronously inside the user click gesture before async audio synthesis
      if (mode === 'manual') eng.requestLock();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const bundle = await generateRandomPracticeTrack({ ...practiceConfig }, ctx);
      currentBundle = bundle;
      activePlayMode = mode;
      previewInlinePaused = false;
      prepareMatchTheme(eng, rerollTheme);
      eng.loadSong(bundle, mode === 'manual');
      showStatus('hidden');
      syncPracticeUI();
      setScreen('playing');
      eng.start(mode);
      if (mode === 'manual' && !eng.isLocked()) eng.requestLock();
      syncLockPrompt();
    } catch (err) {
      const message = err instanceof Error ? err.message : '随机练枪关卡生成失败，请重试。';
      setScreen('menu');
      showStatus('error', message);
    } finally {
      isBusy = false;
      el.startGameBtn.disabled = false;
      el.previewGameBtn.disabled = false;
      el.titleQuickplayBtn.disabled = false;
      el.practiceStartBtn.disabled = false;
      el.practicePreviewBtn.disabled = false;
      el.pauseRestartBtn.disabled = false;
      el.resultsRetryBtn.disabled = false;
    }
  }

  async function launchSelectedSong(mode: PlayMode = 'manual'): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    el.startGameBtn.disabled = true;
    el.previewGameBtn.disabled = true;
    el.titleQuickplayBtn.disabled = true;

    try {
      const { ctx, eng } = ensureAudioAndEngine();
      if (mode === 'manual') eng.requestLock();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const bundle = await prepareSelectedSong(ctx);
      currentBundle = bundle;
      activePlayMode = mode;
      previewInlinePaused = false;
      prepareMatchTheme(eng, true);
      eng.loadSong(bundle, mode === 'manual');
      showStatus('hidden');
      syncPracticeUI();
      setScreen('playing');
      eng.start(mode);
      if (mode === 'manual' && !eng.isLocked()) eng.requestLock();
      syncLockPrompt();
    } catch (err) {
      const message = err instanceof Error ? err.message : '音频加载或解析失败，请更换文件重试。';
      setScreen('menu');
      showStatus('error', message);
    } finally {
      isBusy = false;
      el.startGameBtn.disabled = false;
      el.previewGameBtn.disabled = false;
      el.titleQuickplayBtn.disabled = false;
    }
  }

  async function startLoadedBundle(mode: PlayMode, rerollTheme: boolean): Promise<void> {
    if (!currentBundle) {
      setScreen('menu');
      return;
    }
    const { ctx, eng } = ensureAudioAndEngine();
    if (mode === 'manual') eng.requestLock();
    if (ctx.state === 'suspended') await ctx.resume();
    activePlayMode = mode;
    previewInlinePaused = false;
    prepareMatchTheme(eng, rerollTheme);
    eng.loadSong(currentBundle, mode === 'manual');
    syncPracticeUI();
    setScreen('playing');
    eng.start(mode);
    if (mode === 'manual' && !eng.isLocked()) eng.requestLock();
    syncLockPrompt();
  }

  function seekPreviewByClientX(clientX: number): void {
    if (activePlayMode !== 'auto_preview' || !engine || lastHudDuration <= 0) return;
    const rect = el.hudProgressBar.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    engine.seek(ratio * lastHudDuration);
  }

  let isScrubbingProgress = false;
  el.hudProgressBar.addEventListener('pointerdown', (event) => {
    if (activePlayMode !== 'auto_preview' || screen !== 'playing') return;
    event.preventDefault();
    isScrubbingProgress = true;
    el.hudProgressBar.setPointerCapture(event.pointerId);
    el.hudProgressBar.classList.add('scrubbing');
    seekPreviewByClientX(event.clientX);
  });
  el.hudProgressBar.addEventListener('pointermove', (event) => {
    if (!isScrubbingProgress) return;
    seekPreviewByClientX(event.clientX);
  });
  const endProgressScrub = (event: PointerEvent): void => {
    if (!isScrubbingProgress) return;
    isScrubbingProgress = false;
    el.hudProgressBar.classList.remove('scrubbing');
    if (el.hudProgressBar.hasPointerCapture(event.pointerId)) {
      el.hudProgressBar.releasePointerCapture(event.pointerId);
    }
  };
  el.hudProgressBar.addEventListener('pointerup', endProgressScrub);
  el.hudProgressBar.addEventListener('pointercancel', endProgressScrub);

  function toggleInlinePreviewPause(): void {
    if (activePlayMode !== 'auto_preview' || screen !== 'playing' || !engine) return;
    if (previewInlinePaused) {
      previewInlinePaused = false;
      engine.resume();
    } else {
      previewInlinePaused = true;
      engine.pause();
    }
    syncPreviewHudUI();
  }

  el.hudPreviewToggleBtn.addEventListener('click', () => {
    toggleInlinePreviewPause();
  });

  el.hudPreviewPlayBtn.addEventListener('click', () => {
    void startLoadedBundle('manual', false);
  });

  el.hudPreviewExitBtn.addEventListener('click', () => {
    const isPractice = currentBundle?.sourceMode === 'random_practice';
    engine?.stop();
    setScreen(isPractice ? 'practice' : 'menu');
  });

  el.previewDonePlayBtn.addEventListener('click', () => {
    void startLoadedBundle('manual', false);
  });

  el.previewDoneReplayBtn.addEventListener('click', () => {
    void startLoadedBundle('auto_preview', false);
  });

  el.previewDoneMenuBtn.addEventListener('click', () => {
    const isPractice = currentBundle?.sourceMode === 'random_practice';
    engine?.stop();
    setScreen(isPractice ? 'practice' : 'menu');
  });

  el.titleEnterBtn.addEventListener('click', () => {
    setScreen('menu');
  });

  el.titleQuickplayBtn.addEventListener('click', () => {
    setScreen('practice');
  });

  el.practiceBackTitleBtn.addEventListener('click', () => {
    setScreen('title');
  });

  el.practiceStartBtn.addEventListener('click', () => {
    void launchRandomPractice(true, 'manual');
  });

  el.practicePreviewBtn.addEventListener('click', () => {
    void launchRandomPractice(true, 'auto_preview');
  });

  el.menuBackTitleBtn.addEventListener('click', () => {
    setScreen('title');
  });

  function rerollLobbyTheme(): void {
    const { eng } = ensureAudioAndEngine();
    const next = eng.randomizeTheme(true);
    themeManuallyRolled = true;
    applyThemeUI(next);
    showThemeToast(next);
    if (lobbyBgm && !bgmManuallySwitched) {
      lobbyBgm.matchPalette(next.palette.id);
      syncBgmDockUI();
    }
  }

  el.titleRerollThemeBtn.addEventListener('click', () => {
    rerollLobbyTheme();
  });

  el.bgmToggleBtn.addEventListener('click', () => {
    const { ctx } = ensureAudioAndEngine();
    if (!lobbyBgm) return;
    if (lobbyBgm.isWaitingForGesture()) {
      void ctx.resume().then(() => {
        lobbyBgm?.activate();
        syncBgmDockUI();
      });
      return;
    }
    const nextMuted = lobbyBgm.toggleMuted();
    saveLobbyBgmMuted(nextMuted);
    if (!nextMuted) {
      void lobbyBgm.unlockAndActivate().then(() => syncBgmDockUI());
    }
    syncBgmDockUI();
  });

  el.bgmNextBtn.addEventListener('click', () => {
    ensureAudioAndEngine();
    if (!lobbyBgm) return;
    bgmManuallySwitched = true;
    lobbyBgm.nextTrack();
    if (lobbyBgm.isMuted()) {
      lobbyBgm.setMuted(false);
      saveLobbyBgmMuted(false);
    }
    void lobbyBgm.unlockAndActivate().then(() => syncBgmDockUI());
    syncBgmDockUI();
  });

  el.startGameBtn.addEventListener('click', () => {
    void launchSelectedSong('manual');
  });

  el.previewGameBtn.addEventListener('click', () => {
    void launchSelectedSong('auto_preview');
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && shareModalOpen) {
      event.preventDefault();
      closeShareModal();
      return;
    }
    if (event.key === 'Escape' && settingsOpen) {
      event.preventDefault();
      closeSettingsModal();
      return;
    }
    if (settingsOpen || shareModalOpen) return;
    if (screen === 'playing' && activePlayMode === 'auto_preview') {
      if (event.code === 'Space') {
        event.preventDefault();
        toggleInlinePreviewPause();
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        engine?.seek(lastHudSongTime - 5);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        engine?.seek(lastHudSongTime + 5);
        return;
      }
    }
    if (event.key === 'Enter' && screen === 'practice' && !isBusy) {
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (activeTag !== 'BUTTON') {
        event.preventDefault();
        void launchRandomPractice(true, 'manual');
      }
    } else if (event.key === 'Escape' && screen === 'playing') {
      previewInlinePaused = false;
      engine?.pause();
      setScreen('paused');
    } else if (event.key === 'Escape' && (screen === 'menu' || screen === 'practice')) {
      setScreen('title');
    }
  });

  el.pauseResumeBtn.addEventListener('click', async () => {
    const { ctx, eng } = ensureAudioAndEngine();
    const isPreview = activePlayMode === 'auto_preview';
    if (!isPreview) eng.requestLock();
    if (ctx.state === 'suspended') await ctx.resume();
    previewInlinePaused = false;
    setScreen('playing');
    eng.resume();
    if (!isPreview && !eng.isLocked()) eng.requestLock();
    syncLockPrompt();
  });

  el.pauseRestartBtn.addEventListener('click', async () => {
    const isPreview = activePlayMode === 'auto_preview';
    if (currentBundle?.sourceMode === 'random_practice' && !isPreview) {
      await launchRandomPractice(false, 'manual');
      return;
    }
    const { ctx, eng } = ensureAudioAndEngine();
    if (!isPreview) eng.requestLock();
    if (ctx.state === 'suspended') await ctx.resume();
    previewInlinePaused = false;
    setScreen('playing');
    eng.restart(activePlayMode);
    if (!isPreview && !eng.isLocked()) eng.requestLock();
    syncLockPrompt();
  });

  el.pauseMenuBtn.addEventListener('click', () => {
    const isPractice = currentBundle?.sourceMode === 'random_practice';
    engine?.stop();
    setScreen(isPractice ? 'practice' : 'menu');
  });

  el.resultsRetryBtn.addEventListener('click', async () => {
    if (currentBundle?.sourceMode === 'random_practice') {
      await launchRandomPractice(true);
      return;
    }
    if (!currentBundle) {
      setScreen('menu');
      return;
    }
    const { ctx, eng } = ensureAudioAndEngine();
    eng.requestLock();
    if (ctx.state === 'suspended') await ctx.resume();
    prepareMatchTheme(eng, true);
    eng.loadSong(currentBundle, true);
    setScreen('playing');
    eng.start();
    if (!eng.isLocked()) eng.requestLock();
    syncLockPrompt();
  });

  function closeShareModal(): void {
    shareModalOpen = false;
    el.shareCardOverlay.classList.add('hidden');
  }

  function flashShareButton(btn: HTMLButtonElement, successText: string, defaultText: string): void {
    if (shareResetTimer !== null) window.clearTimeout(shareResetTimer);
    btn.textContent = successText;
    shareResetTimer = window.setTimeout(() => {
      btn.textContent = defaultText;
      shareResetTimer = null;
    }, 2000);
  }

  el.resultsShareBtn.addEventListener('click', async () => {
    if (!lastResults) return;
    el.resultsShareLabel.textContent = '生成卡片中…';
    try {
      const bpm = currentBundle?.level.bpm ? Math.round(currentBundle.level.bpm) : undefined;
      const blob = await renderShareCardBlob({
        results: lastResults,
        sourceLabel: SOURCE_LABELS[lastResults.sourceMode],
        bpm,
        isNewBest: lastResultsIsNewBest,
        isFirstClear: lastResultsIsFirstClear,
        scoreDelta: lastResultsScoreDelta,
        theme: engine?.getTheme(),
      });
      if (currentShareUrl) URL.revokeObjectURL(currentShareUrl);
      currentShareBlob = blob;
      currentShareUrl = URL.createObjectURL(blob);
      el.sharePreviewImg.src = currentShareUrl;
      el.shareCopyImgBtn.textContent = '复制图片';
      shareModalOpen = true;
      el.shareCardOverlay.classList.remove('hidden');
    } catch {
      el.resultsShareLabel.textContent = '生成失败';
      window.setTimeout(() => {
        el.resultsShareLabel.textContent = '分享战绩';
      }, 1800);
      return;
    }
    el.resultsShareLabel.textContent = '分享战绩';
  });

  el.shareCloseBtn.addEventListener('click', () => {
    closeShareModal();
  });

  el.shareCardOverlay.addEventListener('click', (event) => {
    if (event.target === el.shareCardOverlay) {
      closeShareModal();
    }
  });

  el.shareCopyImgBtn.addEventListener('click', async () => {
    if (!currentShareBlob || !lastResults) return;
    const ok = await copyImageBlobToClipboard(currentShareBlob);
    if (ok) {
      flashShareButton(el.shareCopyImgBtn, '已复制图片 ✓', '复制图片');
    } else {
      const safeTitle = lastResults.title.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 40) || 'result';
      downloadBlob(currentShareBlob, `NoteShot-${safeTitle}-${lastResults.grade}.png`);
      flashShareButton(el.shareCopyImgBtn, '已保存 PNG ✓', '复制图片');
    }
  });

  el.resultsMenuBtn.addEventListener('click', () => {
    const isPractice = currentBundle?.sourceMode === 'random_practice';
    engine?.stop();
    setScreen(isPractice ? 'practice' : 'menu');
  });

  window.addEventListener('resize', () => {
    engine?.resize();
  });
}

bootstrap();

import './style.css';
import { analyzeAudioBuffer } from './audio/analyzer';
import { BUILTIN_TRACKS, generateBuiltinTrack } from './audio/builtinTracks';
import { LobbyBgmEngine } from './audio/lobbyBgm';
import { parseNoteFlowArchive, parseNoteFlowJson } from './audio/noteflowImport';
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
import { generateLevel } from './level/generator';
import type {
  GameScreen,
  GameSettings,
  HudSnapshot,
  JudgmentKind,
  LoadedSongBundle,
  NoteFlowImportResult,
  PracticeBpm,
  PracticeDurationSec,
  PracticePresetId,
  RandomPracticeConfig,
  ResultsSummary,
  TargetSource,
  TimingCategory,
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

const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 1.0,
  musicVolume: 0.72,
  sfxVolume: 0.9,
  audioOffsetMs: 0,
};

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

function practiceConfigEquals(a?: RandomPracticeConfig, b?: RandomPracticeConfig): boolean {
  if (!a || !b) return false;
  return a.preset === b.preset && a.bpm === b.bpm && a.durationSec === b.durationSec;
}

function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      sensitivity: clampNum(parsed.sensitivity, 0.2, 2.5, DEFAULT_SETTINGS.sensitivity),
      musicVolume: clampNum(parsed.musicVolume, 0, 1, DEFAULT_SETTINGS.musicVolume),
      sfxVolume: clampNum(parsed.sfxVolume, 0, 1, DEFAULT_SETTINGS.sfxVolume),
      audioOffsetMs: clampNum(parsed.audioOffsetMs, -150, 150, DEFAULT_SETTINGS.audioOffsetMs),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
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

type AppScreen = 'title' | GameScreen;

const SOURCE_BADGE_LABELS: Record<TargetSource, string> = {
  melody: '主旋律 · Melody',
  drum: '间奏鼓点 · Drum',
};

const SOURCE_LABELS: Record<LoadedSongBundle['sourceMode'], string> = {
  builtin: '内置测试曲',
  auto: '前端自动分析',
  noteflow_hybrid: 'NoteFlow 混合谱面',
  random_practice: '随机节奏练枪',
};

function renderPracticeControlsHtml(prefix: 'pause' | 'results'): string {
  return `
    <div id="${prefix}-practice-panel" class="practice-panel hidden">
      <div class="practice-panel-header">
        <span class="practice-panel-title">随机练枪参数</span>
        <span id="${prefix}-practice-desc" class="practice-panel-desc"></span>
      </div>
      <div class="practice-control-row">
        <span class="practice-control-label">模式</span>
        <div class="pill-group" data-practice-group="${prefix}-preset">
          ${PRACTICE_PRESETS.map(
            (item) => `<button type="button" class="pill-btn" data-preset="${item.id}">${item.label}</button>`,
          ).join('')}
        </div>
      </div>
      <div class="practice-control-split">
        <div class="practice-control-row">
          <span class="practice-control-label">节拍</span>
          <div class="pill-group" data-practice-group="${prefix}-bpm">
            ${PRACTICE_BPMS.map(
              (bpm) => `<button type="button" class="pill-btn" data-bpm="${bpm}">${bpm} BPM</button>`,
            ).join('')}
          </div>
        </div>
        <div class="practice-control-row">
          <span class="practice-control-label">时长</span>
          <div class="pill-group" data-practice-group="${prefix}-duration">
            ${PRACTICE_DURATIONS.map(
              (sec) => `<button type="button" class="pill-btn" data-duration="${sec}">${sec}s</button>`,
            ).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderAppShell(): HTMLElement {
  const root = document.getElementById('app');
  if (!root) throw new Error('找不到应用根节点 #app');

  root.innerHTML = `
    <div id="stage-viewport" class="stage-viewport"></div>

    <!-- Playing HUD -->
    <div id="hud-layer" class="hud-layer hidden">
      <div class="hud-top-center">
        <div class="hud-progress-bar">
          <div id="hud-progress-fill" class="hud-progress-fill"></div>
        </div>
        <div class="hud-metrics-row">
          <div id="hud-score" class="hud-score">0</div>
          <div id="hud-mode-badge" class="hud-mode-badge melody">主旋律 · Melody</div>
          <div id="hud-combo" class="hud-combo">0x</div>
        </div>
      </div>

      <div class="hud-top-right">Esc 暂停</div>
      <div id="hud-theme-toast" class="hud-theme-toast" aria-live="polite">
        <span id="hud-theme-toast-swatch" class="theme-swatch"></span>
        <span id="hud-theme-toast-text"></span>
      </div>

      <div class="hud-bottom-left">
        <span id="hud-track-name">—</span>
        <span id="hud-theme-text" class="hud-theme-text">—</span>
        <span id="hud-offset-text">偏移 0ms</span>
        <span id="hud-sens-text">灵敏度 1.00</span>
      </div>

      <div id="crosshair" class="crosshair">
        <div class="crosshair-dot"></div>
      </div>
      <div id="hit-callout" class="hit-callout"></div>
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
          踩准每一拍，一枪锁定发光靶心。支持 NoteFlow 精修曲谱与本地音频，打开即进第一人称霓虹音律靶场。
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
          <button id="title-enter-btn" type="button" class="btn-hero-primary">
            <span>进入选曲大厅</span>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <button id="title-quickplay-btn" type="button" class="btn-hero-secondary" title="无需导入，直接进入随机节奏练枪靶场">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
              <path d="M7 5.5v13l11-6.5-11-6.5z" />
            </svg>
            <span>快速开打</span>
          </button>
        </div>

        <div class="title-footer-hint">
          <span class="keycap">Enter</span> 进入大厅
          <span class="hint-sep" aria-hidden="true">·</span>
          <span>快速开打直进随机节奏练枪</span>
          <span class="hint-sep" aria-hidden="true">·</span>
          <span>支持 .noteflow / MP3 / WAV</span>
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
      <button id="bgm-toggle-btn" type="button" class="bgm-dock-main" title="开启或静音背景音乐">
        <span id="bgm-eq-icon" class="bgm-eq-mini" aria-hidden="true">
          <span></span><span></span><span></span><span></span>
        </span>
        <span class="bgm-dock-text">
          <span id="bgm-track-title" class="bgm-track-title">霓虹脉冲</span>
          <span id="bgm-track-sub" class="bgm-track-sub">点击任意处开启 BGM</span>
        </span>
      </button>
      <button id="bgm-next-btn" type="button" class="bgm-dock-icon-btn" title="切换下一首 BGM" aria-label="切换下一首 BGM">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <path d="M5 4l10 8-10 8V4zM19 5v14" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
      <button id="title-reroll-theme-btn" type="button" class="bgm-dock-icon-btn" title="随机切换背景靶场风格" aria-label="随机切换背景靶场风格">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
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
            <p class="brand-subtitle">纯净节奏点射 · 靶心弱点暴击 · 长音一枪延音共鸣 · PC 鼠标锁定 3D 霓虹靶场</p>
          </div>
          <div class="mode-legend">
            <span class="legend-pill"><span class="legend-dot melody"></span>主旋律点射</span>
            <span class="legend-pill"><span class="legend-dot drum"></span>间奏重拍</span>
            <span class="legend-pill"><span class="legend-dot crit"></span>靶心暴击 CRIT</span>
          </div>
        </div>

        <div class="menu-grid">
          <!-- Left: Audio & Optional NoteFlow -->
          <div class="section-box">
            <div class="section-title">
              <span>选择曲目</span>
              <span class="optional-tag">打开即玩或上传本地音频</span>
            </div>

            <div id="builtin-track-list" class="track-list">
              ${BUILTIN_TRACKS.map(
                (track, idx) => `
                <button type="button" class="track-option ${idx === 0 ? 'selected' : ''}" data-track-id="${track.id}">
                  <div class="track-option-title">${track.title}</div>
                  <div class="track-option-meta">${track.subtitle} · ${Math.round(track.duration)}s</div>
                </button>`,
              ).join('')}
            </div>

            <label id="audio-dropzone" class="dropzone">
              <input id="audio-file-input" type="file" multiple accept=".mp3,.wav,audio/mpeg,audio/wav,.noteflow,.json,application/json" />
              <div class="dropzone-main">拖入或点击导入音频 / NoteFlow 曲谱</div>
              <div class="dropzone-sub">支持 .noteflow 项目包、MP3 / WAV，或同时选择音频 + NoteFlow JSON（纯本地解析）</div>
            </label>

            <div id="local-audio-chip" class="file-chip-row hidden">
              <span id="local-audio-name"></span>
              <button id="clear-audio-btn" type="button" class="chip-clear-btn">清除</button>
            </div>

            <div id="noteflow-chip" class="file-chip-row noteflow hidden">
              <span id="noteflow-name"></span>
              <button id="clear-nf-btn" type="button" class="chip-clear-btn">移除</button>
            </div>
          </div>

          <!-- Right: Settings -->
          <div class="section-box">
            <div class="section-title">
              <span>手感与音频设置</span>
              <span class="optional-tag">实时生效</span>
            </div>

            <div class="slider-group">
              <div class="slider-item">
                <div class="slider-header">
                  <span>鼠标灵敏度</span>
                  <span id="menu-sens-val" class="slider-val">1.00</span>
                </div>
                <input id="menu-sens-slider" type="range" min="0.2" max="2.5" step="0.05" />
              </div>

              <div class="slider-item">
                <div class="slider-header">
                  <span>原曲伴奏音量</span>
                  <span id="menu-music-val" class="slider-val">72%</span>
                </div>
                <input id="menu-music-slider" type="range" min="0" max="1" step="0.02" />
              </div>

              <div class="slider-item">
                <div class="slider-header">
                  <span>击中音效音量</span>
                  <span id="menu-sfx-val" class="slider-val">90%</span>
                </div>
                <input id="menu-sfx-slider" type="range" min="0" max="1" step="0.02" />
              </div>

              <div class="slider-item">
                <div class="slider-header">
                  <span>音频偏移校准 (Offset)</span>
                  <span id="menu-offset-val" class="slider-val">0 ms</span>
                </div>
                <input id="menu-offset-slider" type="range" min="-150" max="150" step="5" />
              </div>
            </div>
          </div>
        </div>

        <div class="theme-bar">
          <div class="theme-bar-info">
            <span id="menu-theme-swatch" class="theme-swatch"></span>
            <span class="theme-bar-kicker">靶场主题</span>
            <span id="menu-theme-name" class="theme-bar-name">—</span>
            <span class="theme-bar-auto">开局自动随机</span>
          </div>
          <button id="menu-reroll-theme-btn" type="button" class="btn-theme-reroll">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
              <path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span>换一套</span>
          </button>
        </div>

        <div id="menu-status" class="status-banner hidden">
          <span id="menu-status-text"></span>
          <div id="menu-progress-wrap" class="progress-track-inline hidden">
            <div id="menu-progress-fill" class="progress-fill-inline"></div>
          </div>
        </div>

        <div class="action-footer">
          <div class="pc-tip">缩圈进窗后左键点射 · 瞄准发光靶心触发 CRIT PERFECT · Esc 暂停解锁鼠标</div>
          <button id="start-game-btn" type="button" class="btn-primary">开始游戏</button>
        </div>
      </div>
    </div>

    <!-- Pause Overlay -->
    <div id="pause-overlay" class="overlay-layer hidden">
      <div class="panel-card compact">
        <div class="modal-title">已暂停</div>
        <div id="pause-subtitle" class="modal-sub">可即时微调灵敏度、音量与音频偏移，点击「继续」重新锁定鼠标</div>

        ${renderPracticeControlsHtml('pause')}

        <div class="slider-group">
          <div class="slider-item">
            <div class="slider-header">
              <span>鼠标灵敏度</span>
              <span id="pause-sens-val" class="slider-val">1.00</span>
            </div>
            <input id="pause-sens-slider" type="range" min="0.2" max="2.5" step="0.05" />
          </div>

          <div class="slider-item">
            <div class="slider-header">
              <span>原曲伴奏音量</span>
              <span id="pause-music-val" class="slider-val">72%</span>
            </div>
            <input id="pause-music-slider" type="range" min="0" max="1" step="0.02" />
          </div>

          <div class="slider-item">
            <div class="slider-header">
              <span>击中音效音量</span>
              <span id="pause-sfx-val" class="slider-val">90%</span>
            </div>
            <input id="pause-sfx-slider" type="range" min="0" max="1" step="0.02" />
          </div>

          <div class="slider-item">
            <div class="slider-header">
              <span>音频偏移校准 (Offset)</span>
              <span id="pause-offset-val" class="slider-val">0 ms</span>
            </div>
            <input id="pause-offset-slider" type="range" min="-150" max="150" step="5" />
          </div>
        </div>

        <div class="modal-actions">
          <button id="pause-menu-btn" type="button" class="btn-secondary">返回主菜单</button>
          <button id="pause-restart-btn" type="button" class="btn-secondary">重新开始</button>
          <button id="pause-resume-btn" type="button" class="btn-primary">继续游戏</button>
        </div>
      </div>
    </div>

    <!-- Results Overlay -->
    <div id="results-overlay" class="overlay-layer hidden">
      <div class="panel-card results-card">
        <div class="modal-title" id="results-title">本局结算</div>
        <div class="modal-sub" id="results-subtitle">曲目完成</div>

        <div class="results-hero">
          <div>
            <div class="metric-label">总分</div>
            <div id="res-score" class="results-score-num">0</div>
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

        ${renderPracticeControlsHtml('results')}

        <div class="modal-actions">
          <button id="results-menu-btn" type="button" class="btn-secondary">换一首歌</button>
          <button id="results-retry-btn" type="button" class="btn-primary">再打一次</button>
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
  let currentBundle: LoadedSongBundle | null = null;
  let isBusy = false;

  let audioCtx: AudioContext | null = null;
  let engine: GameEngine | null = null;
  let lobbyBgm: LobbyBgmEngine | null = null;
  let bgmManuallySwitched = false;

  const el = {
    stage: document.getElementById('stage-viewport') as HTMLElement,
    hudLayer: document.getElementById('hud-layer') as HTMLElement,
    hudProgressFill: document.getElementById('hud-progress-fill') as HTMLElement,
    hudScore: document.getElementById('hud-score') as HTMLElement,
    hudModeBadge: document.getElementById('hud-mode-badge') as HTMLElement,
    hudCombo: document.getElementById('hud-combo') as HTMLElement,
    hudTrackName: document.getElementById('hud-track-name') as HTMLElement,
    hudThemeText: document.getElementById('hud-theme-text') as HTMLElement,
    hudThemeToast: document.getElementById('hud-theme-toast') as HTMLElement,
    hudThemeToastSwatch: document.getElementById('hud-theme-toast-swatch') as HTMLElement,
    hudThemeToastText: document.getElementById('hud-theme-toast-text') as HTMLElement,
    hudOffsetText: document.getElementById('hud-offset-text') as HTMLElement,
    hudSensText: document.getElementById('hud-sens-text') as HTMLElement,
    crosshair: document.getElementById('crosshair') as HTMLElement,
    hitCallout: document.getElementById('hit-callout') as HTMLElement,

    titleOverlay: document.getElementById('title-overlay') as HTMLElement,
    titleEnterBtn: document.getElementById('title-enter-btn') as HTMLButtonElement,
    titleQuickplayBtn: document.getElementById('title-quickplay-btn') as HTMLButtonElement,
    menuBackTitleBtn: document.getElementById('menu-back-title-btn') as HTMLButtonElement,

    lobbyBgmDock: document.getElementById('lobby-bgm-dock') as HTMLElement,
    bgmToggleBtn: document.getElementById('bgm-toggle-btn') as HTMLButtonElement,
    bgmEqIcon: document.getElementById('bgm-eq-icon') as HTMLElement,
    bgmTrackTitle: document.getElementById('bgm-track-title') as HTMLElement,
    bgmTrackSub: document.getElementById('bgm-track-sub') as HTMLElement,
    bgmNextBtn: document.getElementById('bgm-next-btn') as HTMLButtonElement,
    titleRerollThemeBtn: document.getElementById('title-reroll-theme-btn') as HTMLButtonElement,

    menuOverlay: document.getElementById('menu-overlay') as HTMLElement,
    menuThemeSwatch: document.getElementById('menu-theme-swatch') as HTMLElement,
    menuThemeName: document.getElementById('menu-theme-name') as HTMLElement,
    menuRerollThemeBtn: document.getElementById('menu-reroll-theme-btn') as HTMLButtonElement,
    pauseOverlay: document.getElementById('pause-overlay') as HTMLElement,
    resultsOverlay: document.getElementById('results-overlay') as HTMLElement,

    trackList: document.getElementById('builtin-track-list') as HTMLElement,
    audioDropzone: document.getElementById('audio-dropzone') as HTMLElement,
    audioFileInput: document.getElementById('audio-file-input') as HTMLInputElement,
    localAudioChip: document.getElementById('local-audio-chip') as HTMLElement,
    localAudioName: document.getElementById('local-audio-name') as HTMLElement,
    clearAudioBtn: document.getElementById('clear-audio-btn') as HTMLButtonElement,

    noteflowChip: document.getElementById('noteflow-chip') as HTMLElement,
    noteflowName: document.getElementById('noteflow-name') as HTMLElement,
    clearNfBtn: document.getElementById('clear-nf-btn') as HTMLButtonElement,

    menuStatus: document.getElementById('menu-status') as HTMLElement,
    menuStatusText: document.getElementById('menu-status-text') as HTMLElement,
    menuProgressWrap: document.getElementById('menu-progress-wrap') as HTMLElement,
    menuProgressFill: document.getElementById('menu-progress-fill') as HTMLElement,
    startGameBtn: document.getElementById('start-game-btn') as HTMLButtonElement,

    pauseSubtitle: document.getElementById('pause-subtitle') as HTMLElement,
    pausePracticePanel: document.getElementById('pause-practice-panel') as HTMLElement,
    pausePracticeDesc: document.getElementById('pause-practice-desc') as HTMLElement,
    pauseResumeBtn: document.getElementById('pause-resume-btn') as HTMLButtonElement,
    pauseRestartBtn: document.getElementById('pause-restart-btn') as HTMLButtonElement,
    pauseMenuBtn: document.getElementById('pause-menu-btn') as HTMLButtonElement,

    resultsPracticePanel: document.getElementById('results-practice-panel') as HTMLElement,
    resultsPracticeDesc: document.getElementById('results-practice-desc') as HTMLElement,
    resultsTitle: document.getElementById('results-title') as HTMLElement,
    resultsSubtitle: document.getElementById('results-subtitle') as HTMLElement,
    resScore: document.getElementById('res-score') as HTMLElement,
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
    resultsRetryBtn: document.getElementById('results-retry-btn') as HTMLButtonElement,
    resultsMenuBtn: document.getElementById('results-menu-btn') as HTMLButtonElement,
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
    el.menuThemeSwatch.style.background = swatchBg;
    el.hudThemeToastSwatch.style.background = swatchBg;

    el.menuThemeName.textContent = theme.label;
    el.hudThemeText.textContent = theme.shortLabel;
  }

  function showThemeToast(theme: ArenaThemeCombo): void {
    el.hudThemeToastText.textContent = `靶场 · ${theme.label}`;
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
    } else if (waiting) {
      el.bgmTrackSub.textContent = `${track.bpm} BPM · 点击任意处渐入`;
    } else if (playing) {
      el.bgmTrackSub.textContent = `${track.bpm} BPM · 播放中`;
    } else {
      el.bgmTrackSub.textContent = `${track.bpm} BPM`;
    }
    el.lobbyBgmDock.classList.toggle('is-muted', muted);
    el.lobbyBgmDock.classList.toggle('is-playing', playing);
    el.lobbyBgmDock.classList.toggle('is-waiting', waiting);
  }

  function ensureAudioAndEngine(): { ctx: AudioContext; eng: GameEngine } {
    if (!audioCtx) {
      audioCtx = new AudioContext();
    }
    if (!lobbyBgm) {
      lobbyBgm = new LobbyBgmEngine(audioCtx, settings.musicVolume, loadLobbyBgmMuted());
    }
    if (!engine) {
      engine = new GameEngine(el.stage, audioCtx, { ...settings }, {
        onHudUpdate: handleHudUpdate,
        onHitFeedback: handleHitFeedback,
        onPointerLockChange: handlePointerLockChange,
        onSongComplete: handleSongComplete,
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

  // Unlock & start lobby BGM gracefully on first user gesture
  function handleFirstGestureUnlock(): void {
    if (screen !== 'title' && screen !== 'menu') return;
    lobbyBgm?.unlockAndActivate();
    window.setTimeout(syncBgmDockUI, 80);
  }
  window.addEventListener('pointerdown', handleFirstGestureUnlock, { passive: true });
  window.addEventListener('keydown', handleFirstGestureUnlock, { passive: true });

  // Live title-screen mouse parallax & BGM-reactive CSS pulse loop
  let targetMouseX = 0;
  let targetMouseY = 0;
  let smoothMouseX = 0;
  let smoothMouseY = 0;
  window.addEventListener('pointermove', (event) => {
    if (screen !== 'title' && screen !== 'menu') return;
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    targetMouseX = (event.clientX / w) * 2 - 1;
    targetMouseY = (event.clientY / h) * 2 - 1;
    el.titleOverlay.style.setProperty('--mouse-x', `${(event.clientX / w) * 100}%`);
    el.titleOverlay.style.setProperty('--mouse-y', `${(event.clientY / h) * 100}%`);
  }, { passive: true });

  function tickLobbyVisuals(): void {
    if (screen === 'title' || screen === 'menu') {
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
    const meta = getPracticePresetMeta(practiceConfig.preset);

    el.pausePracticePanel.classList.toggle('hidden', !isPractice);
    el.resultsPracticePanel.classList.toggle('hidden', !isPractice);
    el.pausePracticeDesc.textContent = meta.description;
    el.resultsPracticeDesc.textContent = meta.description;

    el.pauseSubtitle.textContent = isPractice
      ? '可切换练枪预设、BPM 与时长，或即时微调灵敏度与音频偏移'
      : '可即时微调灵敏度、音量与音频偏移，点击「继续」重新锁定鼠标';

    const configChanged = isPractice && !practiceConfigEquals(practiceConfig, currentBundle?.practiceConfig);
    el.pauseRestartBtn.textContent = configChanged ? '应用并重开' : '重新开始';
    el.pauseRestartBtn.classList.toggle('btn-accent-outline', configChanged);
    el.pauseMenuBtn.textContent = isPractice ? '返回主页' : '返回主菜单';
    el.resultsMenuBtn.textContent = isPractice ? '返回主页' : '换一首歌';
    el.resultsRetryBtn.textContent = isPractice ? '再来一局' : '再打一次';

    for (const prefix of ['pause', 'results'] as const) {
      document
        .querySelectorAll<HTMLButtonElement>(`[data-practice-group="${prefix}-preset"] .pill-btn`)
        .forEach((btn) => btn.classList.toggle('active', btn.dataset.preset === practiceConfig.preset));
      document
        .querySelectorAll<HTMLButtonElement>(`[data-practice-group="${prefix}-bpm"] .pill-btn`)
        .forEach((btn) => btn.classList.toggle('active', Number(btn.dataset.bpm) === practiceConfig.bpm));
      document
        .querySelectorAll<HTMLButtonElement>(`[data-practice-group="${prefix}-duration"] .pill-btn`)
        .forEach((btn) => btn.classList.toggle('active', Number(btn.dataset.duration) === practiceConfig.durationSec));
    }

    savePracticeConfig(practiceConfig);
  }

  for (const prefix of ['pause', 'results'] as const) {
    const panel = prefix === 'pause' ? el.pausePracticePanel : el.resultsPracticePanel;
    panel.addEventListener('click', (event) => {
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
  }

  syncPracticeUI();

  function setScreen(next: AppScreen): void {
    screen = next;
    el.titleOverlay.classList.toggle('hidden', next !== 'title');
    el.menuOverlay.classList.toggle('hidden', next !== 'menu');
    el.pauseOverlay.classList.toggle('hidden', next !== 'paused');
    el.resultsOverlay.classList.toggle('hidden', next !== 'results');
    el.hudLayer.classList.toggle('hidden', next !== 'playing');

    const inLobby = next === 'title' || next === 'menu';
    el.lobbyBgmDock.classList.toggle('hidden', !inLobby);
    el.titleRerollThemeBtn.classList.toggle('hidden', next !== 'title');

    if (inLobby) {
      lobbyBgm?.activate();
      syncBgmDockUI();
    } else {
      lobbyBgm?.fadeOut(0.25);
    }

    if (next === 'paused' || next === 'results') {
      syncPracticeUI();
    }

    if (next === 'playing' && currentBundle) {
      document.title = `▶ ${currentBundle.title} · NoteShot`;
    } else if (next === 'paused') {
      document.title = '❚❚ 已暂停 · NoteShot';
    } else if (next === 'results') {
      document.title = '结算 · NoteShot';
    } else {
      document.title = BASE_DOC_TITLE;
    }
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

  function syncSettingsUI(): void {
    const pairs: Array<[string, string, number, (v: number) => string]> = [
      ['menu-sens', 'pause-sens', settings.sensitivity, (v) => v.toFixed(2)],
      ['menu-music', 'pause-music', settings.musicVolume, (v) => `${Math.round(v * 100)}%`],
      ['menu-sfx', 'pause-sfx', settings.sfxVolume, (v) => `${Math.round(v * 100)}%`],
      ['menu-offset', 'pause-offset', settings.audioOffsetMs, (v) => `${v > 0 ? '+' : ''}${Math.round(v)} ms`],
    ];

    for (const [mPrefix, pPrefix, val, fmt] of pairs) {
      for (const prefix of [mPrefix, pPrefix]) {
        const slider = document.getElementById(`${prefix}-slider`) as HTMLInputElement | null;
        const label = document.getElementById(`${prefix}-val`);
        if (slider) slider.value = String(val);
        if (label) label.textContent = fmt(val);
      }
    }

    el.hudOffsetText.textContent = `偏移 ${settings.audioOffsetMs > 0 ? '+' : ''}${Math.round(settings.audioOffsetMs)}ms`;
    el.hudSensText.textContent = `灵敏度 ${settings.sensitivity.toFixed(2)}`;
    engine?.updateSettings({ ...settings });
    lobbyBgm?.setVolume(settings.musicVolume);
    saveSettings(settings);
  }

  function bindSliderPair(
    menuId: string,
    pauseId: string,
    onChange: (value: number) => void,
  ): void {
    for (const id of [menuId, pauseId]) {
      const input = document.getElementById(id) as HTMLInputElement | null;
      input?.addEventListener('input', () => {
        onChange(Number(input.value));
        syncSettingsUI();
      });
    }
  }

  bindSliderPair('menu-sens-slider', 'pause-sens-slider', (v) => {
    settings.sensitivity = clampNum(v, 0.2, 2.5, 1.0);
  });
  bindSliderPair('menu-music-slider', 'pause-music-slider', (v) => {
    settings.musicVolume = clampNum(v, 0, 1, 0.72);
  });
  bindSliderPair('menu-sfx-slider', 'pause-sfx-slider', (v) => {
    settings.sfxVolume = clampNum(v, 0, 1, 0.9);
  });
  bindSliderPair('menu-offset-slider', 'pause-offset-slider', (v) => {
    settings.audioOffsetMs = clampNum(v, -150, 150, 0);
  });
  syncSettingsUI();

  function refreshTrackSelectionUI(): void {
    const cards = el.trackList.querySelectorAll<HTMLButtonElement>('.track-option');
    const usingBuiltin = !uploadedAudioFile && !importedNoteFlow?.originalAudioBytes;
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
      el.noteflowChip.classList.remove('hidden');
      el.noteflowName.textContent = `NoteFlow：${importedNoteFlowLabel}（${importedNoteFlow.notes.length} 音符）`;
    } else {
      el.noteflowChip.classList.add('hidden');
    }
  }

  el.trackList.addEventListener('click', (event) => {
    const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('.track-option');
    if (!btn?.dataset.trackId) return;
    selectedBuiltinId = btn.dataset.trackId;
    uploadedAudioFile = null;
    if (importedNoteFlow?.originalAudioBytes) {
      importedNoteFlow = null;
      importedNoteFlowLabel = '';
    }
    showStatus('hidden');
    refreshTrackSelectionUI();
  });

  async function handleNoteFlowJsonFile(file: File): Promise<boolean> {
    try {
      const text = await file.text();
      importedNoteFlow = parseNoteFlowJson(text, file.name.replace(/\.json$/i, ''));
      importedNoteFlowLabel = file.name;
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
      uploadedAudioFile = null;
      const stemHint = importedNoteFlow.drumsAudioBytes ? '含纯鼓轨' : '含原曲音频';
      showStatus('info', `已导入 .noteflow 项目（${importedNoteFlow.notes.length} 个音符，${stemHint}），可直接开始游戏。`);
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

    let audioLoaded = false;
    let jsonLoaded = false;
    const unsupported: string[] = [];

    for (const file of list) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.mp3') || lower.endsWith('.wav')) {
        uploadedAudioFile = file;
        if (importedNoteFlow?.originalAudioBytes) {
          importedNoteFlow = null;
          importedNoteFlowLabel = '';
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
      showStatus('error', `仅支持 .noteflow、MP3、WAV 或 NoteFlow JSON 文件（无法识别：${unsupported.join('、')}）。`);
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
    importedNoteFlow = null;
    importedNoteFlowLabel = '';
    showStatus('hidden');
    refreshTrackSelectionUI();
  });

  function handleHudUpdate(hud: HudSnapshot): void {
    const pct = hud.duration > 0 ? Math.min(100, Math.max(0, (hud.songTime / hud.duration) * 100)) : 0;
    el.hudProgressFill.style.width = `${pct.toFixed(2)}%`;
    el.hudScore.textContent = Math.round(hud.score).toLocaleString('zh-CN');
    el.hudCombo.textContent = `${hud.combo}x`;
    el.hudCombo.className = `hud-combo tier-${hud.comboTier}`;

    if (currentBundle?.sourceMode === 'random_practice' && currentBundle.practiceConfig) {
      const meta = getPracticePresetMeta(currentBundle.practiceConfig.preset);
      const remainingSec = Math.max(0, Math.ceil(hud.duration - hud.songTime));
      el.hudModeBadge.className = 'hud-mode-badge practice';
      el.hudModeBadge.textContent = `${meta.shortLabel} · ${currentBundle.practiceConfig.bpm} BPM`;
      el.hudTrackName.textContent = `随机练枪 · 剩余 ${remainingSec}s`;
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

  function handlePointerLockChange(locked: boolean): void {
    if (!locked && screen === 'playing') {
      engine?.pause();
      setScreen('paused');
    }
  }

  function handleSongComplete(results: ResultsSummary): void {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    el.resultsTitle.textContent = results.title;
    el.resultsSubtitle.textContent = `${SOURCE_LABELS[results.sourceMode]} · CRIT ${results.critPerfects} · PERFECT ${results.perfects} · GREAT ${results.greats} · GOOD ${results.goods} · MISS ${results.misses}`;
    el.resScore.textContent = Math.round(results.score).toLocaleString('zh-CN');
    el.resGrade.textContent = results.grade;
    el.resGrade.className = `grade-badge ${results.grade}`;
    el.resAccuracy.textContent = `${results.accuracyPct.toFixed(1)}%`;
    el.resBullseye.textContent = `${results.bullseyePct.toFixed(1)}%`;
    el.resMaxCombo.textContent = `${results.maxCombo}x`;
    el.resReaction.textContent = `${Math.round(results.avgReactionMs)} ms`;

    el.resBarEarly.style.width = `${results.earlyPct}%`;
    el.resBarPerfect.style.width = `${results.perfectPct}%`;
    el.resBarLate.style.width = `${results.latePct}%`;
    el.resEarlyPct.textContent = `Early ${results.earlyPct.toFixed(1)}%`;
    el.resPerfectPct.textContent = `Perfect ${results.perfectPct.toFixed(1)}%`;
    el.resLatePct.textContent = `Late ${results.latePct.toFixed(1)}%`;

    setScreen('results');
  }

  async function prepareSelectedSong(ctx: AudioContext): Promise<LoadedSongBundle> {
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
      const level = generateLevel({
        title: importedNoteFlow.title,
        sourceMode: 'noteflow_hybrid',
        analysis,
        noteflow: importedNoteFlow,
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
      const level = generateLevel({
        title,
        sourceMode,
        analysis,
        noteflow: importedNoteFlow ?? undefined,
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

  async function launchRandomPractice(rerollTheme = true): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    el.startGameBtn.disabled = true;
    el.titleQuickplayBtn.disabled = true;
    el.pauseRestartBtn.disabled = true;
    el.resultsRetryBtn.disabled = true;

    try {
      const { ctx, eng } = ensureAudioAndEngine();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const bundle = await generateRandomPracticeTrack({ ...practiceConfig }, ctx);
      currentBundle = bundle;
      el.hudTrackName.textContent = `随机练枪 · 剩余 ${practiceConfig.durationSec}s`;
      prepareMatchTheme(eng, rerollTheme);
      eng.loadSong(bundle);
      showStatus('hidden');
      syncPracticeUI();
      setScreen('playing');
      eng.start();
      eng.requestLock();
    } catch (err) {
      const message = err instanceof Error ? err.message : '随机练枪关卡生成失败，请重试。';
      setScreen('menu');
      showStatus('error', message);
    } finally {
      isBusy = false;
      el.startGameBtn.disabled = false;
      el.titleQuickplayBtn.disabled = false;
      el.pauseRestartBtn.disabled = false;
      el.resultsRetryBtn.disabled = false;
    }
  }

  async function launchSelectedSong(): Promise<void> {
    if (isBusy) return;
    isBusy = true;
    el.startGameBtn.disabled = true;
    el.titleQuickplayBtn.disabled = true;

    try {
      const { ctx, eng } = ensureAudioAndEngine();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const bundle = await prepareSelectedSong(ctx);
      currentBundle = bundle;
      el.hudTrackName.textContent = bundle.title;
      prepareMatchTheme(eng, true);
      eng.loadSong(bundle);
      showStatus('hidden');
      syncPracticeUI();
      setScreen('playing');
      eng.start();
      eng.requestLock();
    } catch (err) {
      const message = err instanceof Error ? err.message : '音频加载或解析失败，请更换文件重试。';
      setScreen('menu');
      showStatus('error', message);
    } finally {
      isBusy = false;
      el.startGameBtn.disabled = false;
      el.titleQuickplayBtn.disabled = false;
    }
  }

  el.titleEnterBtn.addEventListener('click', () => {
    setScreen('menu');
  });

  el.titleQuickplayBtn.addEventListener('click', () => {
    void launchRandomPractice(true);
  });

  el.menuBackTitleBtn.addEventListener('click', () => {
    setScreen('title');
  });

  function rerollLobbyTheme(): void {
    const { eng } = ensureAudioAndEngine();
    const next = eng.randomizeTheme(true);
    themeManuallyRolled = true;
    applyThemeUI(next);
    if (lobbyBgm && !bgmManuallySwitched) {
      lobbyBgm.matchPalette(next.palette.id);
      syncBgmDockUI();
    }
  }

  el.menuRerollThemeBtn.addEventListener('click', () => {
    rerollLobbyTheme();
  });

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
      lobbyBgm.unlockAndActivate();
    }
    window.setTimeout(syncBgmDockUI, 60);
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
    lobbyBgm.unlockAndActivate();
    window.setTimeout(syncBgmDockUI, 60);
  });

  el.startGameBtn.addEventListener('click', () => {
    void launchSelectedSong();
  });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && screen === 'title' && !isBusy) {
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (activeTag !== 'BUTTON') {
        event.preventDefault();
        setScreen('menu');
      }
    } else if (event.key === 'Escape' && screen === 'playing') {
      engine?.pause();
      setScreen('paused');
    } else if (event.key === 'Escape' && screen === 'menu') {
      setScreen('title');
    }
  });

  el.pauseResumeBtn.addEventListener('click', async () => {
    const { ctx, eng } = ensureAudioAndEngine();
    if (ctx.state === 'suspended') await ctx.resume();
    setScreen('playing');
    eng.resume();
    eng.requestLock();
  });

  el.pauseRestartBtn.addEventListener('click', async () => {
    if (currentBundle?.sourceMode === 'random_practice') {
      await launchRandomPractice(false);
      return;
    }
    const { ctx, eng } = ensureAudioAndEngine();
    if (ctx.state === 'suspended') await ctx.resume();
    setScreen('playing');
    eng.restart();
    eng.requestLock();
  });

  el.pauseMenuBtn.addEventListener('click', () => {
    const returnToTitle = currentBundle?.sourceMode === 'random_practice';
    engine?.stop();
    setScreen(returnToTitle ? 'title' : 'menu');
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
    if (ctx.state === 'suspended') await ctx.resume();
    prepareMatchTheme(eng, true);
    eng.loadSong(currentBundle);
    setScreen('playing');
    eng.start();
    eng.requestLock();
  });

  el.resultsMenuBtn.addEventListener('click', () => {
    const returnToTitle = currentBundle?.sourceMode === 'random_practice';
    engine?.stop();
    setScreen(returnToTitle ? 'title' : 'menu');
  });

  window.addEventListener('resize', () => {
    engine?.resize();
  });
}

bootstrap();

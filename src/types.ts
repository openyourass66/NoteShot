export type SourceMode = 'builtin' | 'auto' | 'noteflow_hybrid' | 'random_practice';
export type TargetMode = 'tap';
export type TargetSource = 'melody' | 'drum';
export type JudgmentKind = 'crit_perfect' | 'perfect' | 'great' | 'good' | 'early_shield' | 'miss';
export type EnergyLevel = 'low' | 'mid' | 'high';

export type PracticePresetId = 'flick' | 'precision' | 'speed';
export type PracticeBpm = 100 | 120 | 140;
export type PracticeDurationSec = 30 | 60 | 90;

export interface RandomPracticeConfig {
  preset: PracticePresetId;
  bpm: PracticeBpm;
  durationSec: PracticeDurationSec;
}

export interface PracticePresetMeta {
  id: PracticePresetId;
  label: string;
  shortLabel: string;
  description: string;
  radiusScale: number;
}

export interface Section {
  start: number;
  end: number;
  energyLevel: EnergyLevel;
}

export interface LevelTarget {
  id: string;
  type: TargetMode;
  source: TargetSource;
  spawnTime: number;
  beatTime: number;
  endTime: number;
  noteDuration: number; // seconds
  isAccent: boolean;
  isRun?: boolean;
  yaw: number;
  pitch: number;
  midiPitch: number;
  velocity: number; // normalized 0..1
  radiusScale?: number; // optional multiplier for practice target sizing (default 1.0)
  nextTargetId?: string;
}

export interface LevelData {
  title: string;
  duration: number;
  sourceMode: SourceMode;
  bpm: number;
  sections: Section[];
  targets: LevelTarget[];
}

export interface NoteFlowNote {
  id: string;
  start_s: number;
  end_s: number;
  midi: number;
  strength: number | null;
  velocity: number; // 0..127 from NoteFlow
}

export interface NoteFlowBeat {
  bpm: number;
  first_beat_s: number;
  reliable: boolean;
}

export interface NoteFlowUncertainRegion {
  start_s: number;
  end_s: number;
  reason?: string;
}

export interface NoteFlowImportResult {
  title: string;
  duration_s?: number;
  notes: NoteFlowNote[];
  beat?: NoteFlowBeat;
  uncertain: NoteFlowUncertainRegion[];
  /** Extracted audio buffers when importing a .noteflow project archive */
  originalAudioBytes?: ArrayBuffer;
  drumsAudioBytes?: ArrayBuffer;
}

export interface GameSettings {
  sensitivity: number; // 0.2 .. 2.5, default 1.0
  musicVolume: number; // 0 .. 1, default 0.7
  sfxVolume: number; // 0 .. 1, default 0.9
  audioOffsetMs: number; // -150 .. 150, default 0
}

export type TimingCategory = 'early' | 'perfect' | 'late';

export interface GameStats {
  score: number;
  combo: number;
  maxCombo: number;
  hits: number;
  critPerfects: number;
  perfects: number;
  greats: number;
  goods: number;
  bullseyes: number;
  misses: number;
  emptyShots: number;
  consecutiveEmptyShots: number;
  totalShots: number;
  earlyShields: number;
  reactionTimesMs: number[];
  earlyCount: number;
  perfectTimingCount: number;
  lateCount: number;
}

export interface ResultsSummary {
  title: string;
  sourceMode: SourceMode;
  score: number;
  grade: 'S' | 'A' | 'B' | 'C';
  accuracyPct: number;
  bullseyePct: number;
  maxCombo: number;
  avgReactionMs: number;
  earlyPct: number;
  perfectPct: number;
  latePct: number;
  hits: number;
  critPerfects: number;
  perfects: number;
  greats: number;
  goods: number;
  bullseyes: number;
  misses: number;
}

export interface HudSnapshot {
  songTime: number;
  duration: number;
  score: number;
  combo: number;
  maxCombo: number;
  comboTier: 0 | 1 | 2 | 3;
  energyLevel: EnergyLevel;
  activeSource: TargetSource;
}

export type GameScreen = 'menu' | 'playing' | 'paused' | 'results';

export interface BuiltinTrackMeta {
  id: string;
  title: string;
  subtitle: string;
  bpm: number;
  duration: number;
}

export interface LoadedSongBundle {
  title: string;
  sourceMode: SourceMode;
  audioBuffer: AudioBuffer;
  level: LevelData;
  practiceConfig?: RandomPracticeConfig;
}

export type SourceMode = 'builtin' | 'auto' | 'noteflow_hybrid' | 'midi' | 'random_practice';
export type PlayMode = 'manual' | 'auto_preview';
export type TargetMode = 'tap' | 'track';
export type TargetSource = 'melody' | 'drum';
export type JudgmentKind = 'crit_perfect' | 'perfect' | 'great' | 'good' | 'early_shield' | 'miss';
export type EnergyLevel = 'low' | 'mid' | 'high';

export type PracticePresetId = 'flick' | 'precision' | 'speed' | 'tracking' | 'spidershot' | 'microshot';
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

export interface TrackWaypoint {
  time: number;
  yaw: number;
  pitch: number;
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
  trackPath?: TrackWaypoint[];
  trackTickInterval?: number; // seconds between tracking score ticks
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
  program?: number;
}

export type NoteFlowOutputMode = 'melody' | 'polyphonic';
export type NoteFlowEngine = 'auto' | 'piano' | 'vocal' | 'multi' | 'basic';
export type PolyphonicChartMode = 'melody' | 'full';

export interface NoteFlowAnalysisOptions {
  target?: 'instrument' | 'vocal';
  source?: string;
  mode?: NoteFlowOutputMode;
  engine?: NoteFlowEngine;
  pitch_min?: number;
  pitch_max?: number;
}

export interface NoteFlowTrackOption {
  id: string;
  label: string;
  kind: 'melody' | 'full' | 'program';
  mode: PolyphonicChartMode;
  program?: number;
  noteCount: number;
  minMidi: number;
  maxMidi: number;
}

export interface MidiTrackInfo {
  id: string;
  index: number;
  name: string;
  instrumentName?: string;
  program?: number;
  isPercussion: boolean;
  noteCount: number;
  minMidi: number;
  maxMidi: number;
  notes: NoteFlowNote[];
}

export interface MidiImportResult {
  title: string;
  bpm: number;
  duration_s: number;
  firstBeat_s: number;
  tracks: MidiTrackInfo[];
  defaultTrackId: string;
  drumNotes: NoteFlowNote[];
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
  analysisOptions?: NoteFlowAnalysisOptions;
  selectedTrack?: string;
  instrument?: string;
  audioSourceTrack?: string;
  /** Extracted audio buffers when importing a .noteflow project archive */
  originalAudioBytes?: ArrayBuffer;
  drumsAudioBytes?: ArrayBuffer;
}

export type SensitivityProfileId = 'noteshot' | 'valorant' | 'cs2' | 'apex' | 'ow2';
export type CrosshairStyle = 'cross' | 'dot' | 'cross_dot' | 'ring';
export type WeaponModelId = 'usps' | 'ak47' | 'm4a1s' | 'deagle';
export type TrackDifficulty = 'warmup' | 'standard' | 'advanced' | 'speed';

export interface WeaponModelMeta {
  id: WeaponModelId;
  label: string;
  shortLabel: string;
  category: string;
}

export interface CrosshairSettings {
  style: CrosshairStyle;
  size: number; // 4..24 px
  thickness: number; // 1..6 px
  gap: number; // 0..14 px
  color: string; // hex color
  outline: boolean;
}

export interface GameSettings {
  sensitivityProfile: SensitivityProfileId;
  sensitivity: number; // profile-specific value
  dpi: number; // 200..6400, used for cm/360 display
  fov: number; // horizontal FOV in degrees, 70..120
  showViewmodel: boolean;
  weaponModel: WeaponModelId;
  crosshair: CrosshairSettings;
  musicVolume: number; // 0 .. 1, default 0.72
  sfxVolume: number; // 0 .. 1, default 0.9
  lobbyBgmVolume: number; // 0 .. 1, default 0.72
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
  playMode: PlayMode;
}

export type GameScreen = 'menu' | 'playing' | 'paused' | 'results';

export interface BuiltinTrackMeta {
  id: string;
  title: string;
  subtitle: string;
  bpm: number;
  duration: number;
  difficulty: TrackDifficulty;
}

export interface LoadedSongBundle {
  title: string;
  sourceMode: SourceMode;
  audioBuffer: AudioBuffer;
  level: LevelData;
  practiceConfig?: RandomPracticeConfig;
}

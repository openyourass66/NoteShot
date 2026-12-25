import type { LoadedSongBundle, RandomPracticeConfig, ResultsSummary, SourceMode } from '../types';

export const STORAGE_KEY = 'noteshot_records_v1';

export type GradeRank = ResultsSummary['grade'];
export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export interface PersonalBestRecord {
  key: string;
  title: string;
  sourceMode: SourceMode;
  bestScore: number;
  bestGrade: GradeRank;
  bestAccuracyPct: number;
  bestMaxCombo: number;
  plays: number;
  updatedAt: number;
}

export interface RecordUpdateOutcome {
  record: PersonalBestRecord;
  isFirstClear: boolean;
  isNewBestScore: boolean;
  isNewBestGrade: boolean;
  isNewMaxCombo: boolean;
  previousBestScore: number | null;
  scoreDelta: number;
}

const GRADES: GradeRank[] = ['C', 'B', 'A', 'S'];
const SOURCE_MODES: SourceMode[] = ['builtin', 'auto', 'noteflow_hybrid', 'midi', 'random_practice'];

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isRecord(value: unknown): value is PersonalBestRecord {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<PersonalBestRecord>;
  return typeof item.key === 'string'
    && typeof item.title === 'string'
    && SOURCE_MODES.includes(item.sourceMode as SourceMode)
    && isFiniteNumber(item.bestScore) && item.bestScore >= 0
    && GRADES.includes(item.bestGrade as GradeRank)
    && isFiniteNumber(item.bestAccuracyPct) && item.bestAccuracyPct >= 0 && item.bestAccuracyPct <= 100
    && isFiniteNumber(item.bestMaxCombo) && item.bestMaxCombo >= 0
    && Number.isInteger(item.plays) && (item.plays ?? 0) > 0
    && isFiniteNumber(item.updatedAt) && item.updatedAt >= 0;
}

export function getBuiltinTrackRecordKey(trackId: string): string {
  return `builtin:${trackId}`;
}

export function getPracticeRecordKey(config: RandomPracticeConfig): string {
  return `practice:${config.preset}:${config.bpm}:${config.durationSec}`;
}

export function getCustomTrackRecordKey(sourceMode: 'auto' | 'noteflow_hybrid' | 'midi', title: string, durationSec: number): string {
  const normalizedTitle = title.trim().replace(/\s+/g, ' ').toLowerCase();
  return `${sourceMode}:${normalizedTitle}:${Math.round(Math.max(0, durationSec))}`;
}

export function getBundleRecordKey(
  bundle: Pick<LoadedSongBundle, 'title' | 'sourceMode' | 'practiceConfig' | 'level'>,
  builtinTrackId?: string | null,
): string {
  if (bundle.sourceMode === 'random_practice' && bundle.practiceConfig) {
    return getPracticeRecordKey(bundle.practiceConfig);
  }
  if (bundle.sourceMode === 'builtin') {
    return getBuiltinTrackRecordKey(builtinTrackId ?? bundle.title);
  }
  if (bundle.sourceMode === 'auto' || bundle.sourceMode === 'noteflow_hybrid' || bundle.sourceMode === 'midi') {
    return getCustomTrackRecordKey(bundle.sourceMode, bundle.title, bundle.level.duration);
  }
  return getBuiltinTrackRecordKey(bundle.title);
}

export function compareGrades(a: GradeRank, b: GradeRank): number {
  return GRADES.indexOf(a) - GRADES.indexOf(b);
}

export function loadAllRecords(storage?: StorageLike | null): Record<string, PersonalBestRecord> {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return {};
  try {
    const raw = target.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const records: Record<string, PersonalBestRecord> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (isRecord(value) && value.key === key) records[key] = value;
    }
    return records;
  } catch {
    return {};
  }
}

export function getRecord(key: string, storage?: StorageLike | null): PersonalBestRecord | null {
  return loadAllRecords(storage)[key] ?? null;
}

export function saveRunRecord(
  key: string,
  results: ResultsSummary,
  storage?: StorageLike | null,
  now = Date.now(),
): RecordUpdateOutcome {
  const target = storage === undefined ? defaultStorage() : storage;
  const records = loadAllRecords(target);
  const previous = records[key];
  const isFirstClear = !previous;
  const previousBestScore = previous?.bestScore ?? null;
  const isNewBestScore = isFirstClear || results.score > previous.bestScore;
  const isNewBestGrade = isFirstClear || compareGrades(results.grade, previous.bestGrade) > 0;
  const isNewMaxCombo = isFirstClear || results.maxCombo > previous.bestMaxCombo;
  const record: PersonalBestRecord = {
    key,
    title: results.title,
    sourceMode: results.sourceMode,
    bestScore: isNewBestScore ? results.score : previous.bestScore,
    bestGrade: isNewBestGrade ? results.grade : previous.bestGrade,
    bestAccuracyPct: isFirstClear || results.accuracyPct > previous.bestAccuracyPct ? results.accuracyPct : previous.bestAccuracyPct,
    bestMaxCombo: isNewMaxCombo ? results.maxCombo : previous.bestMaxCombo,
    plays: (previous?.plays ?? 0) + 1,
    updatedAt: Number.isFinite(now) ? Math.max(0, now) : Date.now(),
  };
  records[key] = record;
  try {
    target?.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // The computed result remains available when browser storage is unavailable.
  }
  return {
    record,
    isFirstClear,
    isNewBestScore,
    isNewBestGrade,
    isNewMaxCombo,
    previousBestScore,
    scoreDelta: previousBestScore === null ? 0 : Math.max(0, results.score - previousBestScore),
  };
}

export function formatShareResultsText(
  results: ResultsSummary,
  options: { bpm?: number; isNewBest?: boolean; url?: string } = {},
): string {
  const hasBpmInTitle = /\bbpm\b/i.test(results.title);
  const bpmSuffix =
    options.bpm === undefined || hasBpmInTitle ? '' : ` · ${Math.round(options.bpm)} BPM`;
  const reactionText =
    results.hits > 0 && results.avgReactionMs > 0
      ? `${Math.round(results.avgReactionMs)} ms`
      : '--';
  const lines = [
    `🎯 NoteShot 战绩 | ${results.title}${bpmSuffix}`,
    `🏆 评级 ${results.grade}  ·  得分 ${Math.round(results.score).toLocaleString('en-US')}${options.isNewBest ? '  ✨ 新纪录' : ''}`,
    `⚡ 命中率 ${results.accuracyPct.toFixed(1)}%  ·  靶心率 ${results.bullseyePct.toFixed(1)}%  ·  最大连击 ${results.maxCombo}x`,
    `🎵 节拍精准 ${results.perfectPct.toFixed(1)}%  ·  平均反应 ${reactionText}`,
  ];
  const url = options.url === undefined ? 'https://noteshot.zxssssbfl.top' : options.url;
  if (url) lines.push(`🔗 ${url}`);
  return lines.join('\n');
}

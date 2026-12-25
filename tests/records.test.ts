import { describe, expect, it } from 'vitest';
import {
  compareGrades,
  formatShareResultsText,
  getBuiltinTrackRecordKey,
  getBundleRecordKey,
  getCustomTrackRecordKey,
  getPracticeRecordKey,
  getRecord,
  loadAllRecords,
  saveRunRecord,
  STORAGE_KEY,
  type StorageLike,
} from '../src/game/records';
import type { ResultsSummary } from '../src/types';

class MemoryStorage implements StorageLike {
  value: string | null = null;
  getItem(key: string): string | null {
    return key === STORAGE_KEY ? this.value : null;
  }
  setItem(key: string, value: string): void {
    if (key === STORAGE_KEY) this.value = value;
  }
}

function results(overrides: Partial<ResultsSummary> = {}): ResultsSummary {
  return {
    title: '测试曲目', sourceMode: 'auto', score: 12500, grade: 'B', accuracyPct: 82.5,
    bullseyePct: 40, maxCombo: 12, avgReactionMs: 210.4, earlyPct: 10, perfectPct: 75,
    latePct: 15, hits: 20, critPerfects: 4, perfects: 10, greats: 4, goods: 2,
    bullseyes: 8, misses: 3, ...overrides,
  };
}

describe('personal best records', () => {
  it('generates builtin, practice, custom, and bundle keys', () => {
    expect(getBuiltinTrackRecordKey('track-1')).toBe('builtin:track-1');
    expect(getPracticeRecordKey({ preset: 'precision', bpm: 140, durationSec: 90 })).toBe('practice:precision:140:90');
    expect(getCustomTrackRecordKey('auto', '  My   SONG ', 61.6)).toBe('auto:my song:62');
    expect(getBundleRecordKey({ title: 'Track', sourceMode: 'builtin', level: { duration: 20 } as never }, 'id-1')).toBe('builtin:id-1');
    expect(getBundleRecordKey({ title: 'Practice', sourceMode: 'random_practice', level: { duration: 30 } as never, practiceConfig: { preset: 'flick', bpm: 120, durationSec: 30 } })).toBe('practice:flick:120:30');
    expect(getBundleRecordKey({ title: ' Song ', sourceMode: 'noteflow_hybrid', level: { duration: 10.4 } as never })).toBe('noteflow_hybrid:song:10');
  });

  it('compares grades from C through S', () => {
    expect(compareGrades('S', 'A')).toBeGreaterThan(0);
    expect(compareGrades('B', 'B')).toBe(0);
    expect(compareGrades('C', 'A')).toBeLessThan(0);
  });

  it('stores a first clear, then refreshes each improved best', () => {
    const storage = new MemoryStorage();
    const first = saveRunRecord('song', results(), storage, 100);
    expect(first.isFirstClear).toBe(true);
    expect(first.isNewBestScore).toBe(true);
    expect(first.scoreDelta).toBe(0);
    const next = saveRunRecord('song', results({ score: 15000, grade: 'A', accuracyPct: 90, maxCombo: 20 }), storage, 200);
    expect(next).toMatchObject({ isFirstClear: false, isNewBestScore: true, isNewBestGrade: true, isNewMaxCombo: true, previousBestScore: 12500, scoreDelta: 2500 });
    expect(getRecord('song', storage)).toMatchObject({ bestScore: 15000, bestGrade: 'A', bestAccuracyPct: 90, bestMaxCombo: 20, plays: 2, updatedAt: 200 });
  });

  it('keeps higher bests on a lower score and increments plays', () => {
    const storage = new MemoryStorage();
    saveRunRecord('song', results({ score: 20000, grade: 'A', maxCombo: 22 }), storage, 1);
    const outcome = saveRunRecord('song', results({ score: 10000, grade: 'B', maxCombo: 8 }), storage, 2);
    expect(outcome.scoreDelta).toBe(0);
    expect(outcome.record).toMatchObject({ bestScore: 20000, bestGrade: 'A', bestMaxCombo: 22, plays: 2 });
  });

  it('tracks a higher grade at lower score and a higher score at the same grade independently', () => {
    const storage = new MemoryStorage();
    saveRunRecord('song', results({ score: 20000, grade: 'B' }), storage, 1);
    const grade = saveRunRecord('song', results({ score: 15000, grade: 'A' }), storage, 2);
    expect(grade.isNewBestGrade).toBe(true);
    expect(grade.isNewBestScore).toBe(false);
    const score = saveRunRecord('song', results({ score: 22000, grade: 'A' }), storage, 3);
    expect(score.isNewBestScore).toBe(true);
    expect(score.isNewBestGrade).toBe(false);
    expect(score.record).toMatchObject({ bestScore: 22000, bestGrade: 'A', plays: 3 });
  });

  it('ignores malformed JSON and malformed records, and tolerates storage errors', () => {
    const broken = new MemoryStorage();
    broken.value = '{';
    expect(loadAllRecords(broken)).toEqual({});
    const malformed = new MemoryStorage();
    malformed.value = JSON.stringify({ bad: { key: 'bad', title: 'x' }, good: saveRunRecord('good', results(), new MemoryStorage()).record });
    expect(Object.keys(loadAllRecords(malformed))).toEqual(['good']);
    const throwing: StorageLike = { getItem: () => { throw new Error('read'); }, setItem: () => { throw new Error('write'); } };
    expect(loadAllRecords(throwing)).toEqual({});
    expect(saveRunRecord('song', results(), throwing).record.plays).toBe(1);
  });

  it('formats a concise share text with optional BPM, new record, and URL', () => {
    const text = formatShareResultsText(results({ score: 1234567 }), { bpm: 140, isNewBest: true });
    expect(text).toContain('测试曲目 · 140 BPM');
    expect(text).toContain('得分 1,234,567');
    expect(text).toContain('新纪录');
    expect(text).toContain('命中率 82.5%');
    expect(text).toContain('靶心率 40.0%');
    expect(text).toContain('最大连击 12');
    expect(text).toContain('节拍精准 75.0%');
    expect(text).toContain('平均反应 210 ms');
    expect(text).toContain('https://noteshot.zxssssbfl.top');
    expect(formatShareResultsText(results(), { url: 'https://example.test' })).toContain('https://example.test');
    expect(formatShareResultsText(results(), { url: '' })).not.toContain('https://');
    const practiceText = formatShareResultsText(results({ title: '随机练枪 · 微调点射 (120 BPM / 30s)' }), { bpm: 120 });
    expect(practiceText.match(/120 BPM/g)?.length).toBe(1);
  });
});

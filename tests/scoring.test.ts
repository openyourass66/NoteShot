import { describe, expect, it } from 'vitest';
import { BULLSEYE_RATIO, GOOD_WINDOW_S, GREAT_WINDOW_S, PERFECT_WINDOW_S, ScoringEngine } from '../src/game/scoring';
import type { LevelData, LevelTarget } from '../src/types';

function makeTarget(id: string, beatTime = 10): LevelTarget {
  return {
    id, type: 'tap', source: 'melody', beatTime, spawnTime: beatTime - 0.5, endTime: beatTime + GOOD_WINDOW_S,
    noteDuration: 0.2, isAccent: false, yaw: 0, pitch: 0, midiPitch: 69, velocity: 0.8,
  };
}

function makeTargets(count: number): LevelTarget[] {
  return Array.from({ length: count }, (_, index) => makeTarget(String(index), index + 1));
}

function makeScoring(targets: LevelTarget[]): ScoringEngine {
  const level: LevelData = {
    title: 'Timing practice', duration: 60, sourceMode: 'builtin', bpm: 120, sections: [], targets,
  };
  return new ScoringEngine(level);
}

describe('ScoringEngine', () => {
  it('exports the contracted windows and bullseye ratio', () => {
    expect(PERFECT_WINDOW_S).toBe(0.070);
    expect(GREAT_WINDOW_S).toBe(0.145);
    expect(GOOD_WINDOW_S).toBe(0.340);
    expect(BULLSEYE_RATIO).toBe(0.44);
  });

  it.each([
    [0, 'perfect', 150, 'crit_perfect', 200],
    [0.070, 'perfect', 150, 'crit_perfect', 200],
    [-0.070, 'perfect', 150, 'crit_perfect', 200],
    [0.071, 'great', 100, 'great', 120],
    [-0.071, 'great', 100, 'great', 120],
    [0.145, 'great', 100, 'great', 120],
    [-0.145, 'great', 100, 'great', 120],
    [0.146, 'good', 50, 'good', 60],
    [-0.146, 'good', 50, 'good', 60],
    [0.340, 'good', 50, 'good', 60],
    [-0.340, 'good', 50, 'good', 60],
  ] as const)('scores a %s second offset as %s (%i) or %s (%i) on the core',
    (delta, judgment, points, coreJudgment, corePoints) => {
      const [first, second] = makeTargets(2);
      const scoring = makeScoring([first, second]);
      const isPerfect = judgment === 'perfect';
      const timing = isPerfect ? 'perfect' : delta < 0 ? 'early' : 'late';
      const hit = scoring.registerHit(first, first.beatTime + delta);
      const coreHit = scoring.registerHit(second, second.beatTime + delta, true);
      expect(hit).toMatchObject({ judgment, points, isPerfect, isBullseye: false, timing });
      expect(coreHit).toMatchObject({ judgment: coreJudgment, points: corePoints, isPerfect, isBullseye: true, timing });
      for (const result of [hit, coreHit]) {
        expect(result.deltaMs).toBeCloseTo(delta * 1000);
        expect(result.reactionMs).toBeCloseTo(500 + delta * 1000);
      }
      expect(scoring.getStats()).toMatchObject({
        score: points + corePoints, combo: 2, maxCombo: 2, hits: 2, totalShots: 2, bullseyes: 1,
        critPerfects: isPerfect ? 1 : 0, perfects: isPerfect ? 1 : 0,
        greats: judgment === 'great' ? 2 : 0, goods: judgment === 'good' ? 2 : 0,
        earlyCount: timing === 'early' ? 2 : 0,
        perfectTimingCount: timing === 'perfect' ? 2 : 0,
        lateCount: timing === 'late' ? 2 : 0,
      });
      expect(scoring.getStats().reactionTimesMs).toEqual([hit.reactionMs, coreHit.reactionMs]);
    },
  );

  it.each([-0.341, 0.341])('rejects a %s second offset without changing stats', delta => {
    const target = makeTarget('outside');
    const scoring = makeScoring([target]);
    const before = scoring.getStats();
    expect(() => scoring.registerHit(target, target.beatTime + delta, true)).toThrow(RangeError);
    expect(scoring.getStats()).toEqual(before);
  });

  it('preserves combo and shot statistics on shield contacts and allows the later hit', () => {
    const [first, shielded] = makeTargets(2);
    const scoring = makeScoring([first, shielded]);
    scoring.registerHit(first, first.beatTime);
    scoring.registerEmptyShot();
    const before = scoring.getStats();
    const resultsBefore = scoring.buildResults();

    scoring.registerEarlyShield();
    scoring.registerEarlyShield();
    expect(scoring.getStats()).toEqual({ ...before, earlyShields: 2 });
    expect(scoring.buildResults()).toEqual(resultsBefore);
    expect(scoring.registerHit(shielded, shielded.beatTime, true).judgment).toBe('crit_perfect');
    expect(scoring.getStats()).toMatchObject({ combo: 2, hits: 2, misses: 0, earlyShields: 2, totalShots: 3 });
  });

  it('breaks combo on the third consecutive empty shot and clears the streak on a hit', () => {
    const [first, second] = makeTargets(2);
    const scoring = makeScoring([first, second]);
    scoring.registerHit(first, first.beatTime);
    expect(scoring.registerEmptyShot()).toEqual({ comboBroken: false });
    expect(scoring.getStats()).toMatchObject({ combo: 1, consecutiveEmptyShots: 1 });
    scoring.registerHit(second, second.beatTime);
    expect(scoring.getStats().consecutiveEmptyShots).toBe(0);

    expect(scoring.registerEmptyShot()).toEqual({ comboBroken: false });
    expect(scoring.registerEmptyShot()).toEqual({ comboBroken: false });
    expect(scoring.getStats().combo).toBe(2);
    expect(scoring.registerEmptyShot()).toEqual({ comboBroken: true });
    expect(scoring.registerEmptyShot()).toEqual({ comboBroken: false });
    expect(scoring.getStats()).toMatchObject({ combo: 0, maxCombo: 2, emptyShots: 5, totalShots: 7 });
  });

  it('changes combo tier at 10, 25 and 50 and drops it after a miss', () => {
    const targets = makeTargets(51);
    const scoring = makeScoring(targets);
    expect(scoring.getComboTier()).toBe(0);
    targets.slice(0, 50).forEach((target, index) => {
      scoring.registerHit(target, target.beatTime);
      const combo = index + 1;
      expect(scoring.getComboTier()).toBe(combo >= 50 ? 3 : combo >= 25 ? 2 : combo >= 10 ? 1 : 0);
    });
    scoring.registerMiss(targets[50]);
    expect(scoring.getComboTier()).toBe(0);
    expect(scoring.getStats()).toMatchObject({ combo: 0, maxCombo: 50, misses: 1, totalShots: 50 });
  });

  it('reports every results field using hits, empty shots and missed targets', () => {
    const targets = makeTargets(5);
    const scoring = makeScoring(targets);
    scoring.registerHit(targets[0], targets[0].beatTime, true);
    scoring.registerHit(targets[1], targets[1].beatTime);
    scoring.registerEmptyShot();
    scoring.registerHit(targets[2], targets[2].beatTime - 0.1, true);
    scoring.registerHit(targets[3], targets[3].beatTime + 0.2);
    scoring.registerEarlyShield();
    scoring.registerMiss(targets[4]);

    const { accuracyPct, avgReactionMs, ...results } = scoring.buildResults();
    expect(results).toEqual({
      title: 'Timing practice', sourceMode: 'builtin', score: 520, grade: 'B',
      bullseyePct: 50, maxCombo: 4, earlyPct: 25, perfectPct: 50, latePct: 25,
      hits: 4, critPerfects: 1, perfects: 1, greats: 1, goods: 1, bullseyes: 2, misses: 1,
    });
    expect(accuracyPct).toBeCloseTo(400 / 6);
    expect(avgReactionMs).toBeCloseTo((500 + 500 + 400 + 700) / 4);
  });

  it.each([[20, 'S'], [18, 'S'], [17, 'A'], [15, 'A'], [14, 'B'], [12, 'B'], [11, 'C']] as const)(
    'grades %i of 20 perfect hits as %s', (hitCount, grade) => {
      const targets = makeTargets(20);
      const scoring = makeScoring(targets);
      targets.forEach((target, index) => {
        if (index < hitCount) scoring.registerHit(target, target.beatTime);
        else scoring.registerMiss(target);
      });
      expect(scoring.buildResults()).toMatchObject({ grade, score: hitCount * 150, accuracyPct: hitCount * 5 });
    },
  );

  it('uses the lower of shot accuracy and score percentage for grading', () => {
    const [target] = makeTargets(1);
    const accurate = makeScoring([target]);
    accurate.registerHit(target, target.beatTime + 0.18);
    expect(accurate.buildResults()).toMatchObject({ grade: 'C', accuracyPct: 100, score: 50 });

    const critical = makeScoring([target]);
    critical.registerHit(target, target.beatTime, true);
    expect(critical.buildResults()).toMatchObject({ grade: 'S', accuracyPct: 100, score: 200, bullseyePct: 100 });
    critical.registerEmptyShot();
    expect(critical.buildResults()).toMatchObject({ grade: 'C', accuracyPct: 50, score: 200 });
  });

  it('resets every stat and reports zero percentages with no hits or targets', () => {
    const empty = makeScoring([]);
    const targets = makeTargets(5);
    const scoring = makeScoring(targets);
    scoring.registerHit(targets[0], targets[0].beatTime, true);
    scoring.registerHit(targets[1], targets[1].beatTime);
    scoring.registerHit(targets[2], targets[2].beatTime - 0.1);
    scoring.registerHit(targets[3], targets[3].beatTime + 0.2);
    scoring.registerMiss(targets[4]);
    scoring.registerEarlyShield();
    scoring.registerEmptyShot();
    scoring.reset();

    expect(scoring.getStats()).toEqual({
      score: 0, combo: 0, maxCombo: 0, hits: 0, critPerfects: 0, perfects: 0, greats: 0, goods: 0,
      bullseyes: 0, misses: 0, emptyShots: 0, consecutiveEmptyShots: 0, totalShots: 0, earlyShields: 0,
      reactionTimesMs: [], earlyCount: 0, perfectTimingCount: 0, lateCount: 0,
    });
    expect(empty.buildResults()).toEqual(scoring.buildResults());
    expect(empty.buildResults()).toMatchObject({
      grade: 'C', accuracyPct: 0, bullseyePct: 0, avgReactionMs: 0, earlyPct: 0, perfectPct: 0, latePct: 0,
    });
  });
});

import type { GameStats, LevelData, LevelTarget, ResultsSummary, TimingCategory } from '../types';

export const PERFECT_WINDOW_S = 0.070;
export const GREAT_WINDOW_S = 0.145;
export const GOOD_WINDOW_S = 0.340;
export const BULLSEYE_RATIO = 0.44;

const JUDGMENT_POINTS = {
  crit_perfect: 200,
  perfect: 150,
  great: 100,
  good: 50,
} as const;

type HitJudgment = keyof typeof JUDGMENT_POINTS;

interface TimedHit {
  points: number;
  isPerfect: boolean;
  isBullseye: boolean;
  judgment: HitJudgment;
  timing: TimingCategory;
  deltaMs: number;
  reactionMs: number;
}

function emptyStats(): GameStats {
  return {
    score: 0, combo: 0, maxCombo: 0, hits: 0, critPerfects: 0, perfects: 0, greats: 0, goods: 0,
    bullseyes: 0, misses: 0, emptyShots: 0, consecutiveEmptyShots: 0, totalShots: 0, earlyShields: 0,
    reactionTimesMs: [], earlyCount: 0, perfectTimingCount: 0, lateCount: 0,
  };
}

export class ScoringEngine {
  private stats = emptyStats();

  constructor(private readonly level: LevelData) {}

  reset(): void {
    this.stats = emptyStats();
  }

  registerHit(target: LevelTarget, songTime: number, isBullseye = false): TimedHit {
    const delta = songTime - target.beatTime;
    const distance = Math.abs(delta);
    // Subtracting two song timestamps can round an exact boundary outward.
    const tolerance = Number.EPSILON * Math.max(1, Math.abs(songTime), Math.abs(target.beatTime));
    if (!Number.isFinite(distance) || distance > GOOD_WINDOW_S + tolerance) {
      throw new RangeError('Timed hits must be within the GOOD window');
    }
    const isPerfect = distance <= PERFECT_WINDOW_S + tolerance;
    const isGreat = !isPerfect && distance <= GREAT_WINDOW_S + tolerance;
    const timing = isPerfect ? 'perfect' : delta < 0 ? 'early' : 'late';
    const stats = this.stats;
    let judgment: HitJudgment;
    if (isPerfect) {
      judgment = isBullseye ? 'crit_perfect' : 'perfect';
      if (isBullseye) stats.critPerfects++;
      else stats.perfects++;
      stats.perfectTimingCount++;
    } else {
      judgment = isGreat ? 'great' : 'good';
      if (isGreat) stats.greats++;
      else stats.goods++;
      if (timing === 'early') stats.earlyCount++;
      else stats.lateCount++;
    }

    const points = JUDGMENT_POINTS[judgment] + (isBullseye && !isPerfect ? (isGreat ? 20 : 10) : 0);
    const reactionMs = (songTime - target.spawnTime) * 1000;
    stats.score += points;
    stats.hits++;
    if (isBullseye) stats.bullseyes++;
    stats.totalShots++;
    stats.consecutiveEmptyShots = 0;
    stats.combo++;
    stats.maxCombo = Math.max(stats.maxCombo, stats.combo);
    stats.reactionTimesMs.push(reactionMs);
    return { points, isPerfect, isBullseye, judgment, timing, deltaMs: delta * 1000, reactionMs };
  }

  registerEarlyShield(): void {
    this.stats.earlyShields++;
  }

  registerEmptyShot(): { comboBroken: boolean } {
    const stats = this.stats;
    stats.totalShots++;
    stats.emptyShots++;
    stats.consecutiveEmptyShots++;
    const comboBroken = stats.consecutiveEmptyShots >= 3 && stats.combo > 0;
    if (comboBroken) stats.combo = 0;
    return { comboBroken };
  }

  registerMiss(_target: LevelTarget): void {
    this.stats.misses++;
    this.stats.combo = 0;
  }

  registerTrackingTick(isHit: boolean, isBullseye = false): {
    points: number;
    judgment: 'crit_perfect' | 'perfect' | 'miss';
    isBullseye: boolean;
  } {
    const stats = this.stats;
    if (!isHit) {
      stats.misses++;
      stats.combo = 0;
      return { points: 0, judgment: 'miss', isBullseye: false };
    }
    const judgment = isBullseye ? 'crit_perfect' : 'perfect';
    const points = isBullseye ? 80 : 55;
    stats.score += points;
    stats.hits++;
    stats.totalShots++;
    stats.consecutiveEmptyShots = 0;
    stats.perfectTimingCount++;
    if (isBullseye) {
      stats.critPerfects++;
      stats.bullseyes++;
    } else {
      stats.perfects++;
    }
    stats.combo++;
    stats.maxCombo = Math.max(stats.maxCombo, stats.combo);
    return { points, judgment, isBullseye };
  }

  getComboTier(): 0 | 1 | 2 | 3 {
    const { combo } = this.stats;
    return combo >= 50 ? 3 : combo >= 25 ? 2 : combo >= 10 ? 1 : 0;
  }

  getStats(): GameStats {
    return { ...this.stats, reactionTimesMs: [...this.stats.reactionTimesMs] };
  }

  buildResults(): ResultsSummary {
    const { score, hits, critPerfects, perfects, greats, goods, bullseyes, misses, maxCombo, totalShots,
      reactionTimesMs, earlyCount, perfectTimingCount, lateCount } = this.stats;
    const accuracyPct = this.percent(hits, totalShots + misses);
    const baseMaxScore = this.level.targets.reduce((sum, t) => {
      if (t.type === 'track') {
        const tick = t.trackTickInterval && t.trackTickInterval > 0 ? t.trackTickInterval : 0.25;
        const ticks = Math.max(1, Math.floor((t.endTime - t.beatTime) / tick) + 1);
        return sum + ticks * 55;
      }
      return sum + JUDGMENT_POINTS.perfect;
    }, 0);
    const scorePct = Math.min(100, this.percent(score, baseMaxScore));
    const performance = Math.min(accuracyPct, scorePct);
    return {
      title: this.level.title,
      sourceMode: this.level.sourceMode,
      score,
      grade: performance >= 90 ? 'S' : performance >= 75 ? 'A' : performance >= 60 ? 'B' : 'C',
      accuracyPct,
      bullseyePct: this.percent(bullseyes, hits),
      maxCombo,
      avgReactionMs: hits ? reactionTimesMs.reduce((sum, reaction) => sum + reaction, 0) / hits : 0,
      earlyPct: this.percent(earlyCount, hits),
      perfectPct: this.percent(perfectTimingCount, hits),
      latePct: this.percent(lateCount, hits),
      hits, critPerfects, perfects, greats, goods, bullseyes, misses,
    };
  }

  private percent(part: number, total: number): number {
    return total > 0 ? part * 100 / total : 0;
  }
}

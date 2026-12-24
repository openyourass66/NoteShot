import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRACTICE_CONFIG,
  PRACTICE_BPMS,
  PRACTICE_DURATIONS,
  PRACTICE_PRESETS,
  buildRandomPracticeLevel,
  generateRandomPracticeTrack,
  sampleTrackPosition,
} from '../src/audio/randomPractice';
import { GOOD_WINDOW_S, ScoringEngine } from '../src/game/scoring';
import type { RandomPracticeConfig } from '../src/types';

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function fakeAudioBuffer(channels: Float32Array[], sampleRate: number): AudioBuffer {
  const length = channels[0].length;
  return {
    numberOfChannels: channels.length,
    length,
    duration: length / sampleRate,
    sampleRate,
    getChannelData: (index: number) => channels[index],
  } as AudioBuffer;
}

describe('随机节奏练枪关卡生成', () => {
  it('默认配置为 宽幅拉枪 / 120 BPM / 60s', () => {
    expect(DEFAULT_PRACTICE_CONFIG).toEqual({
      preset: 'flick',
      bpm: 120,
      durationSec: 60,
    });
    expect(PRACTICE_PRESETS.map((p) => p.id)).toEqual([
      'flick',
      'precision',
      'speed',
      'tracking',
      'spidershot',
      'microshot',
    ]);
    expect(PRACTICE_BPMS).toEqual([100, 120, 140]);
    expect(PRACTICE_DURATIONS).toEqual([30, 60, 90]);
  });

  it.each<RandomPracticeConfig>([
    { preset: 'flick', bpm: 100, durationSec: 30 },
    { preset: 'flick', bpm: 120, durationSec: 60 },
    { preset: 'precision', bpm: 120, durationSec: 60 },
    { preset: 'precision', bpm: 140, durationSec: 90 },
    { preset: 'speed', bpm: 100, durationSec: 30 },
    { preset: 'speed', bpm: 140, durationSec: 60 },
  ])('预设 $preset @ $bpm BPM ($durationSec s) 满足视野、角速度、防重叠与节拍约束', (config) => {
    const { level } = buildRandomPracticeLevel(config, makeSeededRng(42));
    const beatSec = 60 / config.bpm;
    const expectedLead = Math.min(1.25, Math.max(0.90, beatSec * 2.1));

    expect(level.sourceMode).toBe('random_practice');
    expect(level.bpm).toBe(config.bpm);
    expect(level.duration).toBe(config.durationSec);
    expect(level.targets.length).toBeGreaterThan(20);

    // Sections continuously cover [0, duration]
    expect(level.sections[0].start).toBe(0);
    expect(level.sections.at(-1)?.end).toBe(config.durationSec);
    for (let i = 1; i < level.sections.length; i++) {
      expect(level.sections[i].start).toBeCloseTo(level.sections[i - 1].end, 9);
      expect(level.sections[i].end).toBeGreaterThan(level.sections[i].start);
    }

    // 4-beat count-in before first target
    expect(level.targets[0].beatTime).toBeCloseTo(4 * beatSec, 6);

    for (let i = 0; i < level.targets.length; i++) {
      const target = level.targets[i];
      expect(target.type).toBe('tap');
      expect(target.yaw).toBeGreaterThanOrEqual(-0.50);
      expect(target.yaw).toBeLessThanOrEqual(0.50);
      expect(target.pitch).toBeGreaterThanOrEqual(-0.22);
      expect(target.pitch).toBeLessThanOrEqual(0.26);
      expect(target.spawnTime).toBeCloseTo(Math.max(0, target.beatTime - expectedLead), 6);
      expect(target.endTime).toBeCloseTo(Math.min(config.durationSec, target.beatTime + GOOD_WINDOW_S), 6);
      expect(target.beatTime).toBeLessThan(config.durationSec - 0.4);

      if (i > 0) {
        const prev = level.targets[i - 1];
        const dt = target.beatTime - prev.beatTime;
        const jump = Math.hypot(target.yaw - prev.yaw, target.pitch - prev.pitch);
        expect(dt).toBeGreaterThanOrEqual(0.11 - 1e-9);
        expect(jump).toBeLessThanOrEqual(2.2 * dt + 1e-6);
      }
    }
  });

  it('不同预设具有明显差异：精准小靶缩小靶径、高速连点含八分连拍且宽幅拉枪跨度更大', () => {
    const flick = buildRandomPracticeLevel({ preset: 'flick', bpm: 120, durationSec: 60 }, makeSeededRng(7)).level;
    const precision = buildRandomPracticeLevel({ preset: 'precision', bpm: 120, durationSec: 60 }, makeSeededRng(7)).level;
    const speed = buildRandomPracticeLevel({ preset: 'speed', bpm: 120, durationSec: 60 }, makeSeededRng(7)).level;

    expect(flick.targets.every((t) => t.radiusScale === 1.0)).toBe(true);
    expect(precision.targets.every((t) => t.radiusScale === 0.72)).toBe(true);
    expect(speed.targets.every((t) => t.radiusScale === 0.90)).toBe(true);

    // Speed mode includes more targets and rhythmic half-beat bursts linked via nextTargetId
    expect(speed.targets.length).toBeGreaterThan(flick.targets.length);
    const speedRuns = speed.targets.filter((t) => t.isRun);
    expect(speedRuns.length).toBeGreaterThan(10);
    expect(speedRuns.some((t) => t.nextTargetId !== undefined)).toBe(true);

    // Standard flick targets stay clean without guide lines
    expect(flick.targets.every((t) => t.nextTargetId === undefined)).toBe(true);

    // Flick average angular jump is wider than Speed average jump
    const avgJump = (targets: typeof flick.targets) => {
      let sum = 0;
      for (let i = 1; i < targets.length; i++) {
        sum += Math.hypot(targets[i].yaw - targets[i - 1].yaw, targets[i].pitch - targets[i - 1].pitch);
      }
      return sum / (targets.length - 1);
    };
    expect(avgJump(flick.targets)).toBeGreaterThan(avgJump(speed.targets));
  });

  it('每次随机生成的靶点序列不同，不走固定正弦轨迹', () => {
    const runA = buildRandomPracticeLevel(DEFAULT_PRACTICE_CONFIG, makeSeededRng(101)).level;
    const runB = buildRandomPracticeLevel(DEFAULT_PRACTICE_CONFIG, makeSeededRng(202)).level;

    expect(runA.targets.length).toBe(runB.targets.length);
    const diffs = runA.targets.filter(
      (target, idx) =>
        Math.abs(target.yaw - runB.targets[idx].yaw) > 0.02 ||
        Math.abs(target.pitch - runB.targets[idx].pitch) > 0.02,
    );
    expect(diffs.length).toBeGreaterThan(runA.targets.length * 0.8);
  });

  it('合成纯节奏电子鼓点与低音律动立体声音频，节拍点有清晰瞬态能量且不削波', async () => {
    const sampleRate = 8000;
    const context = {
      sampleRate,
      createBuffer: (channels: number, length: number, rate: number) =>
        fakeAudioBuffer(Array.from({ length: channels }, () => new Float32Array(length)), rate),
    } as AudioContext;

    const config: RandomPracticeConfig = { preset: 'speed', bpm: 120, durationSec: 30 };
    const bundle = await generateRandomPracticeTrack(config, context, makeSeededRng(55));

    expect(bundle.sourceMode).toBe('random_practice');
    expect(bundle.practiceConfig).toEqual(config);
    expect(bundle.audioBuffer.numberOfChannels).toBe(2);
    expect(bundle.audioBuffer.duration).toBeCloseTo(30, 3);

    const left = bundle.audioBuffer.getChannelData(0);
    const right = bundle.audioBuffer.getChannelData(1);

    // Stereo panning present and all samples cleanly soft-clipped in [-1, 1]
    let maxAbs = 0;
    let hasStereoDiff = false;
    for (let i = 0; i < left.length; i++) {
      maxAbs = Math.max(maxAbs, Math.abs(left[i]), Math.abs(right[i]));
      if (Math.abs(left[i] - right[i]) > 0.01) hasStereoDiff = true;
    }
    expect(maxAbs).toBeGreaterThan(0.2);
    expect(maxAbs).toBeLessThanOrEqual(1.0);
    expect(hasStereoDiff).toBe(true);

    // Every scheduled target beat has audible percussion energy
    const energyAt = (startSec: number, lenSec: number) => {
      const startIdx = Math.round(startSec * sampleRate);
      const count = Math.min(Math.round(lenSec * sampleRate), left.length - startIdx);
      let power = 0;
      for (let i = 0; i < count; i++) {
        power += left[startIdx + i] ** 2 + right[startIdx + i] ** 2;
      }
      return power / Math.max(1, count * 2);
    };

    // Count-in beat 0 has audible cue
    expect(energyAt(0, 0.06)).toBeGreaterThan(0.001);

    for (const target of bundle.level.targets) {
      expect(energyAt(target.beatTime, 0.06)).toBeGreaterThan(0.0002);
    }
  });

  it('新增平滑跟枪、回中拉枪与微调点射三种练枪模式，且各自具备鲜明玩法特征', () => {
    expect(PRACTICE_PRESETS.length).toBe(6);

    // 1. Tracking: continuous moving orbs with smooth waypoint interpolation & tracking scoring
    const { level: trackLevel } = buildRandomPracticeLevel(
      { preset: 'tracking', bpm: 120, durationSec: 30 },
      makeSeededRng(101),
    );
    expect(trackLevel.targets.length).toBeGreaterThanOrEqual(4);
    for (const target of trackLevel.targets) {
      expect(target.type).toBe('track');
      expect(target.trackPath?.length).toBeGreaterThanOrEqual(3);
      expect(target.trackTickInterval).toBeCloseTo(0.25, 6);
      const midTime = (target.beatTime + target.endTime) / 2;
      const midPos = sampleTrackPosition(target, midTime);
      expect(Math.abs(midPos.yaw)).toBeLessThanOrEqual(0.5);
      expect(midPos.pitch).toBeGreaterThanOrEqual(-0.22);
      expect(midPos.pitch).toBeLessThanOrEqual(0.26);
    }

    const trackScoring = new ScoringEngine(trackLevel);
    trackScoring.registerTrackingTick(true, true);
    trackScoring.registerTrackingTick(true, false);
    trackScoring.registerTrackingTick(false, false);
    const stats = trackScoring.getStats();
    expect(stats.hits).toBe(2);
    expect(stats.misses).toBe(1);
    expect(stats.bullseyes).toBe(1);
    expect(stats.score).toBe(135);

    // 2. Spidershot: alternates exact center (yaw=0, pitch=0.02) and outer targets
    const { level: spiderLevel } = buildRandomPracticeLevel(
      { preset: 'spidershot', bpm: 120, durationSec: 30 },
      makeSeededRng(102),
    );
    expect(spiderLevel.targets.length).toBeGreaterThan(20);
    for (let i = 0; i < spiderLevel.targets.length; i += 2) {
      expect(spiderLevel.targets[i].yaw).toBe(0);
      expect(spiderLevel.targets[i].pitch).toBeCloseTo(0.02, 6);
    }

    // 3. Microshot: compact central zone & smaller target radius
    const { level: microLevel } = buildRandomPracticeLevel(
      { preset: 'microshot', bpm: 120, durationSec: 30 },
      makeSeededRng(103),
    );
    expect(microLevel.targets.length).toBeGreaterThan(20);
    for (const target of microLevel.targets) {
      expect(target.radiusScale).toBeCloseTo(0.68, 2);
      expect(Math.abs(target.yaw)).toBeLessThanOrEqual(0.23);
    }
  });
});

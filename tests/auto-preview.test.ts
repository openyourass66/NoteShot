import { describe, expect, it } from 'vitest';
import {
  computeAutoAimPose,
  partitionTargetsForSeek,
  selectAutoAimTarget,
} from '../src/game/autoPreview';
import type { LevelTarget } from '../src/types';

function makeTapTarget(id: string, spawnTime: number, beatTime: number, yaw: number, pitch: number): LevelTarget {
  return {
    id,
    type: 'tap',
    source: 'melody',
    spawnTime,
    beatTime,
    endTime: beatTime,
    noteDuration: 0.25,
    isAccent: false,
    yaw,
    pitch,
    midiPitch: 64,
    velocity: 0.8,
  };
}

function makeTrackTarget(id: string, spawnTime: number, beatTime: number, endTime: number): LevelTarget {
  return {
    id,
    type: 'track',
    source: 'melody',
    spawnTime,
    beatTime,
    endTime,
    noteDuration: endTime - beatTime,
    isAccent: false,
    yaw: -0.4,
    pitch: 0.1,
    midiPitch: 60,
    velocity: 0.8,
    trackTickInterval: 0.25,
    trackPath: [
      { time: beatTime, yaw: -0.4, pitch: 0.1 },
      { time: endTime, yaw: 0.4, pitch: -0.1 },
    ],
  };
}

describe('自动开枪预览（Auto-Preview）', () => {
  it('点射靶之间平滑拉枪并在 beatTime 精准落到靶心', () => {
    const anchor = { yaw: -0.5, pitch: -0.2, time: 1.0 };
    const next = makeTapTarget('t2', 1.8, 3.0, 0.5, 0.25);

    // Long gap: shortly after previous shot, aim stays anchored instead of drifting too early
    const earlyPose = computeAutoAimPose(anchor, next, 1.5);
    expect(earlyPose.yaw).toBeCloseTo(-0.5, 5);
    expect(earlyPose.pitch).toBeCloseTo(-0.2, 5);

    // Mid-flick: smoothly moving between anchor and destination
    const midPose = computeAutoAimPose(anchor, next, 2.86);
    expect(midPose.yaw).toBeGreaterThan(-0.5);
    expect(midPose.yaw).toBeLessThan(0.5);
    expect(midPose.pitch).toBeGreaterThan(-0.2);
    expect(midPose.pitch).toBeLessThan(0.25);

    // At beatTime: dead-center on target
    const beatPose = computeAutoAimPose(anchor, next, 3.0);
    expect(beatPose.yaw).toBeCloseTo(0.5, 5);
    expect(beatPose.pitch).toBeCloseTo(0.25, 5);
  });

  it('追踪靶激活期间优先锁定并沿轨迹平滑跟枪', () => {
    const track = makeTrackTarget('tr1', 0.4, 1.0, 3.0);
    const laterTap = makeTapTarget('t2', 2.5, 3.5, 0.6, 0.2);

    const selected = selectAutoAimTarget([laterTap, track], 2.0);
    expect(selected?.id).toBe('tr1');

    const pose = computeAutoAimPose({ yaw: 0, pitch: 0, time: 0 }, selected, 2.0);
    // Midpoint between (-0.4, 0.1) and (0.4, -0.1)
    expect(pose.yaw).toBeCloseTo(0, 4);
    expect(pose.pitch).toBeCloseTo(0, 4);
  });

  it('进度条跳段（Seek）准确过滤已过期靶点并恢复当前存活靶与初始瞄准锚点', () => {
    const targets: LevelTarget[] = [
      makeTapTarget('past1', 0.2, 1.0, -0.3, 0.1),
      makeTapTarget('past2', 1.2, 2.0, 0.35, -0.05),
      makeTrackTarget('live_track', 2.0, 2.6, 5.0),
      makeTapTarget('live_tap', 2.4, 3.4, -0.2, 0.2),
      makeTapTarget('future1', 4.2, 5.2, 0.4, 0.0),
    ];

    const result = partitionTargetsForSeek(targets, 3.0);

    expect(result.spawnNow.map((t) => t.id)).toEqual(['live_track', 'live_tap']);
    expect(result.nextTargetIndex).toBe(4);
    expect(result.anchor.time).toBe(3.0);
    expect(result.anchor.yaw).toBeCloseTo(0.35, 5);
    expect(result.anchor.pitch).toBeCloseTo(-0.05, 5);
  });
});

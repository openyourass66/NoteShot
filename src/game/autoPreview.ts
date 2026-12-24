import { sampleTrackPosition } from '../audio/randomPractice';
import type { LevelTarget } from '../types';

export interface AimPose {
  yaw: number;
  pitch: number;
}

export interface AutoAimAnchor extends AimPose {
  time: number;
}

const MAX_FLICK_DURATION_S = 0.28;
const MIN_FLICK_DURATION_S = 0.04;
const ARRIVE_LEAD_MAX_S = 0.014;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * Returns the aim pose for a target at a specific timestamp.
 */
export function getTargetAimPose(target: LevelTarget, time: number): AimPose {
  if (target.type === 'track') {
    return sampleTrackPosition(target, time);
  }
  return { yaw: target.yaw, pitch: target.pitch };
}

/**
 * Picks the highest-priority target for the auto-preview gun to aim at for the given songTime.
 * - Any active tracking target currently inside [beatTime, endTime] takes top priority.
 * - Otherwise picks the earliest upcoming target (by beatTime) that has not finished yet.
 */
export function selectAutoAimTarget(
  candidates: Iterable<LevelTarget>,
  songTime: number,
): LevelTarget | null {
  let activeTrack: LevelTarget | null = null;
  let earliestUpcoming: LevelTarget | null = null;

  for (const target of candidates) {
    if (target.type === 'track') {
      if (songTime >= target.beatTime && songTime <= target.endTime) {
        if (!activeTrack || target.beatTime < activeTrack.beatTime) {
          activeTrack = target;
        }
        continue;
      }
      if (songTime > target.endTime) continue;
    }

    if (!earliestUpcoming || target.beatTime < earliestUpcoming.beatTime) {
      earliestUpcoming = target;
    }
  }

  return activeTrack ?? earliestUpcoming;
}

/**
 * Computes the smooth yaw/pitch pose for auto-preview at `songTime`.
 * - During an active tracking window, locks directly onto the sampled track curve.
 * - Between tap targets, holds briefly on long gaps and then flicks smoothly onto the
 *   next target's bullseye right as its beat arrives.
 */
export function computeAutoAimPose(
  anchor: AutoAimAnchor,
  target: LevelTarget | null,
  songTime: number,
): AimPose {
  if (!target) {
    return { yaw: anchor.yaw, pitch: anchor.pitch };
  }

  if (target.type === 'track' && songTime >= target.beatTime && songTime <= target.endTime) {
    return sampleTrackPosition(target, songTime);
  }

  const dest = getTargetAimPose(target, target.beatTime);
  const gap = target.beatTime - anchor.time;
  if (gap <= 0.001 || songTime >= target.beatTime) {
    return dest;
  }

  const arriveLead = Math.min(ARRIVE_LEAD_MAX_S, gap * 0.12);
  const arriveTime = Math.max(anchor.time + 0.001, target.beatTime - arriveLead);
  const moveDuration = clamp(gap * 0.72, MIN_FLICK_DURATION_S, MAX_FLICK_DURATION_S);
  const startTime = Math.max(anchor.time, arriveTime - moveDuration);

  if (songTime <= startTime) {
    return { yaw: anchor.yaw, pitch: anchor.pitch };
  }
  if (songTime >= arriveTime) {
    return dest;
  }

  const u = smoothstep((songTime - startTime) / Math.max(0.001, arriveTime - startTime));
  return {
    yaw: anchor.yaw + (dest.yaw - anchor.yaw) * u,
    pitch: anchor.pitch + (dest.pitch - anchor.pitch) * u,
  };
}

/**
 * Partitions targets sorted by `spawnTime` when seeking to `seekTime`.
 * Returns targets that should already be alive on screen at `seekTime`,
 * the next spawn index, and the initial auto-aim anchor pose.
 */
export function partitionTargetsForSeek(
  targetsSortedBySpawn: readonly LevelTarget[],
  seekTime: number,
): {
  spawnNow: LevelTarget[];
  nextTargetIndex: number;
  anchor: AutoAimAnchor;
} {
  const spawnNow: LevelTarget[] = [];
  let nextTargetIndex = targetsSortedBySpawn.length;
  let lastPastTarget: LevelTarget | null = null;

  for (let i = 0; i < targetsSortedBySpawn.length; i++) {
    const target = targetsSortedBySpawn[i];
    if (target.spawnTime > seekTime) {
      nextTargetIndex = i;
      break;
    }
    const isFinished =
      target.type === 'track' ? target.endTime < seekTime : target.beatTime < seekTime;
    if (isFinished) {
      if (!lastPastTarget || target.beatTime > lastPastTarget.beatTime) {
        lastPastTarget = target;
      }
    } else {
      spawnNow.push(target);
    }
  }

  const anchor: AutoAimAnchor = lastPastTarget
    ? {
        ...getTargetAimPose(lastPastTarget, lastPastTarget.endTime),
        time: seekTime,
      }
    : { yaw: 0, pitch: 0, time: seekTime };

  return { spawnNow, nextTargetIndex, anchor };
}

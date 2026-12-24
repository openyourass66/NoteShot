import { GOOD_WINDOW_S } from '../game/scoring';
import type {
  EnergyLevel,
  LevelData,
  LevelTarget,
  LoadedSongBundle,
  PracticeBpm,
  PracticeDurationSec,
  PracticePresetId,
  PracticePresetMeta,
  RandomPracticeConfig,
  Section,
} from '../types';

export const PRACTICE_PRESETS: readonly PracticePresetMeta[] = [
  {
    id: 'flick',
    label: '宽幅拉枪',
    shortLabel: '宽幅拉枪',
    description: '大跨度随机定位 · 标准靶径 · 练长距离拉枪与急停',
    radiusScale: 1.0,
  },
  {
    id: 'precision',
    label: '精准小靶',
    shortLabel: '精准小靶',
    description: '靶径缩小 28% · 缩小靶心判定 · 强化微调爆头',
    radiusScale: 0.72,
  },
  {
    id: 'speed',
    label: '高速连点',
    shortLabel: '高速连点',
    description: '紧凑靶区 + 八分连拍突刺 · 练高频切靶反应',
    radiusScale: 0.90,
  },
  {
    id: 'tracking',
    label: '平滑跟枪',
    shortLabel: '平滑跟枪',
    description: '按住左键锁定移动靶球 · 随节拍平滑变向持续输出',
    radiusScale: 1.06,
  },
  {
    id: 'spidershot',
    label: '回中拉枪',
    shortLabel: '回中拉枪',
    description: '视野中心 ↔ 四周远靶交替弹出 · 强化回中甩枪记忆',
    radiusScale: 0.94,
  },
  {
    id: 'microshot',
    label: '微调点射',
    shortLabel: '微调点射',
    description: '中心小区域微距高频小靶 · 专练手腕细微定位',
    radiusScale: 0.68,
  },
] as const;

export const PRACTICE_BPMS: readonly PracticeBpm[] = [100, 120, 140] as const;
export const PRACTICE_DURATIONS: readonly PracticeDurationSec[] = [30, 60, 90] as const;

export const DEFAULT_PRACTICE_CONFIG: RandomPracticeConfig = {
  preset: 'flick',
  bpm: 120,
  durationSec: 60,
};

interface PresetProfile {
  yawRange: number;
  pitchMin: number;
  pitchMax: number;
  radiusScale: number;
  minJump: number;
  maxJump: number;
  runMinJump: number;
  runMaxJump: number;
  overlapMinDist: number;
}

const PRESET_PROFILES: Record<PracticePresetId, PresetProfile> = {
  flick: {
    yawRange: 0.49,
    pitchMin: -0.20,
    pitchMax: 0.24,
    radiusScale: 1.0,
    minJump: 0.28,
    maxJump: 0.72,
    runMinJump: 0.16,
    runMaxJump: 0.32,
    overlapMinDist: 0.145,
  },
  precision: {
    yawRange: 0.45,
    pitchMin: -0.19,
    pitchMax: 0.23,
    radiusScale: 0.72,
    minJump: 0.20,
    maxJump: 0.56,
    runMinJump: 0.13,
    runMaxJump: 0.28,
    overlapMinDist: 0.115,
  },
  speed: {
    yawRange: 0.40,
    pitchMin: -0.17,
    pitchMax: 0.21,
    radiusScale: 0.90,
    minJump: 0.16,
    maxJump: 0.44,
    runMinJump: 0.12,
    runMaxJump: 0.25,
    overlapMinDist: 0.13,
  },
  tracking: {
    yawRange: 0.46,
    pitchMin: -0.17,
    pitchMax: 0.21,
    radiusScale: 1.06,
    minJump: 0.22,
    maxJump: 0.56,
    runMinJump: 0.14,
    runMaxJump: 0.28,
    overlapMinDist: 0.14,
  },
  spidershot: {
    yawRange: 0.48,
    pitchMin: -0.19,
    pitchMax: 0.23,
    radiusScale: 0.94,
    minJump: 0.24,
    maxJump: 0.50,
    runMinJump: 0.18,
    runMaxJump: 0.34,
    overlapMinDist: 0.13,
  },
  microshot: {
    yawRange: 0.22,
    pitchMin: -0.09,
    pitchMax: 0.13,
    radiusScale: 0.68,
    minJump: 0.07,
    maxJump: 0.20,
    runMinJump: 0.06,
    runMaxJump: 0.15,
    overlapMinDist: 0.095,
  },
};

export function sampleTrackPosition(
  target: Pick<LevelTarget, 'yaw' | 'pitch' | 'trackPath'>,
  time: number,
): { yaw: number; pitch: number } {
  const path = target.trackPath;
  if (!path || path.length === 0) return { yaw: target.yaw, pitch: target.pitch };
  if (time <= path[0].time) return { yaw: path[0].yaw, pitch: path[0].pitch };
  const last = path[path.length - 1];
  if (time >= last.time) return { yaw: last.yaw, pitch: last.pitch };

  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    if (time >= a.time && time <= b.time) {
      const span = Math.max(1e-6, b.time - a.time);
      const u = clamp((time - a.time) / span, 0, 1);
      // Smooth cosine ease-in-out for fluid Aimlabs-like strafing
      const ease = 0.5 - 0.5 * Math.cos(u * Math.PI);
      return {
        yaw: a.yaw + (b.yaw - a.yaw) * ease,
        pitch: a.pitch + (b.pitch - a.pitch) * ease,
      };
    }
  }
  return { yaw: last.yaw, pitch: last.pitch };
}

const MAX_ANGULAR_SPEED = 2.2;
const COUNT_IN_BEATS = 4;
const BEATS_PER_BAR = 4;
const TAIL_MARGIN_S = 0.45;
const TAU = Math.PI * 2;
const BASS_PROGRESSION = [36, 32, 29, 31]; // C2, Ab1, F1, G1
const SCALE_MIDIS = [60, 63, 65, 67, 70, 72]; // C minor pentatonic
const EPSILON = 1e-9;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function frequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function getPracticePresetMeta(preset: PracticePresetId): PracticePresetMeta {
  return PRACTICE_PRESETS.find((item) => item.id === preset) ?? PRACTICE_PRESETS[0];
}

export function formatPracticeTitle(config: RandomPracticeConfig): string {
  const meta = getPracticePresetMeta(config.preset);
  return `随机练枪 · ${meta.shortLabel} (${config.bpm} BPM / ${config.durationSec}s)`;
}

interface ScheduledBeat {
  time: number;
  beatInBar: number;
  isAccent: boolean;
  isOffbeat: boolean;
}

function scheduleDrillBeats(config: RandomPracticeConfig): ScheduledBeat[] {
  const beatSec = 60 / config.bpm;
  const maxBeatTime = config.durationSec - TAIL_MARGIN_S;
  const scheduled: ScheduledBeat[] = [];

  const totalBars = Math.ceil(config.durationSec / (beatSec * BEATS_PER_BAR)) + 1;
  for (let bar = 1; bar < totalBars; bar++) {
    const barStart = bar * BEATS_PER_BAR * beatSec;
    if (barStart > maxBeatTime + EPSILON) break;

    let beatPositions: number[];
    if (config.preset === 'speed') {
      beatPositions = bar % 2 === 1 ? [0, 1, 2, 3, 3.5] : [0, 1, 2, 2.5, 3];
    } else {
      beatPositions = [0, 1, 2, 3];
    }

    for (const pos of beatPositions) {
      const time = barStart + pos * beatSec;
      if (time > maxBeatTime + EPSILON) break;
      const isOffbeat = Math.abs(pos - Math.round(pos)) > 0.01;
      scheduled.push({
        time,
        beatInBar: pos,
        isAccent: pos === 0,
        isOffbeat,
      });
    }
  }

  return scheduled;
}

function buildSections(duration: number, bpm: number): Section[] {
  const barSec = (60 / bpm) * BEATS_PER_BAR;
  const sections: Section[] = [];

  const firstEnd = Math.min(duration, barSec);
  sections.push({ start: 0, end: firstEnd, energyLevel: 'low' });

  let cursor = firstEnd;
  let blockIndex = 0;
  const blockBars = 4;
  const blockSpan = barSec * blockBars;

  while (cursor < duration - EPSILON) {
    const nextEnd = Math.min(duration, cursor + blockSpan);
    const remainingAfter = duration - nextEnd;
    const energyLevel: EnergyLevel =
      remainingAfter < blockSpan * 0.5 || blockIndex % 2 === 1 ? 'high' : 'mid';
    sections.push({ start: cursor, end: nextEnd, energyLevel });
    cursor = nextEnd;
    blockIndex++;
  }

  if (sections.length) {
    sections[sections.length - 1].end = duration;
  }
  return sections;
}

function sampleRandomAim(
  profile: PresetProfile,
  beatTime: number,
  spawnTime: number,
  previous: LevelTarget | undefined,
  visibleNeighbors: LevelTarget[],
  isRunStep: boolean,
  rng: () => number,
): { yaw: number; pitch: number } {
  const randomPoint = () => ({
    yaw: (rng() * 2 - 1) * profile.yawRange,
    pitch: profile.pitchMin + rng() * (profile.pitchMax - profile.pitchMin),
  });

  if (!previous) {
    // First target appears slightly off-center so the opening shot is an immediate clean acquisition.
    const yaw = (rng() * 2 - 1) * Math.min(0.28, profile.yawRange);
    const pitch = clamp((rng() * 2 - 1) * 0.12, profile.pitchMin, profile.pitchMax);
    return { yaw, pitch };
  }

  const dt = Math.max(0.05, beatTime - previous.beatTime);
  const speedCap = MAX_ANGULAR_SPEED * dt;
  const minJump = Math.min(isRunStep ? profile.runMinJump : profile.minJump, speedCap * 0.65);
  const maxJump = Math.min(isRunStep ? profile.runMaxJump : profile.maxJump, speedCap - 1e-4);

  let bestFallback = { yaw: previous.yaw, pitch: previous.pitch };
  let bestScore = -Infinity;

  for (let attempt = 0; attempt < 48; attempt++) {
    const candidate = randomPoint();
    const distFromPrev = Math.hypot(candidate.yaw - previous.yaw, candidate.pitch - previous.pitch);
    const minNeighborDist = visibleNeighbors.reduce(
      (minDist, item) => Math.min(minDist, Math.hypot(candidate.yaw - item.yaw, candidate.pitch - item.pitch)),
      Infinity,
    );

    const withinSpeed = distFromPrev <= maxJump + EPSILON;
    const farEnoughFromPrev = distFromPrev >= minJump - EPSILON;
    const nonOverlapping = minNeighborDist >= profile.overlapMinDist;

    if (withinSpeed && farEnoughFromPrev && nonOverlapping) {
      return candidate;
    }

    // Pull candidate inside speed budget to evaluate as a clean fallback
    let adjusted = candidate;
    if (distFromPrev > maxJump && distFromPrev > EPSILON) {
      const ratio = (maxJump * 0.96) / distFromPrev;
      adjusted = {
        yaw: clamp(previous.yaw + (candidate.yaw - previous.yaw) * ratio, -profile.yawRange, profile.yawRange),
        pitch: clamp(previous.pitch + (candidate.pitch - previous.pitch) * ratio, profile.pitchMin, profile.pitchMax),
      };
    }

    const adjPrevDist = Math.hypot(adjusted.yaw - previous.yaw, adjusted.pitch - previous.pitch);
    const adjNeighborDist = visibleNeighbors.reduce(
      (minDist, item) => Math.min(minDist, Math.hypot(adjusted.yaw - item.yaw, adjusted.pitch - item.pitch)),
      Infinity,
    );
    const neighborPenalty = adjNeighborDist < profile.overlapMinDist ? -5 : 0;
    const jumpScore = Math.min(adjPrevDist, maxJump) - Math.abs(adjPrevDist - (minJump + maxJump) * 0.5) * 0.35;
    const score = neighborPenalty + jumpScore + Math.min(adjNeighborDist, 0.35);

    if (score > bestScore && adjPrevDist <= speedCap + EPSILON) {
      bestScore = score;
      bestFallback = adjusted;
    }
  }

  // Last-resort guarantee: keep strictly within bounds and angular speed cap
  void spawnTime;
  return bestFallback;
}

export function buildRandomPracticeLevel(
  config: RandomPracticeConfig,
  rng: () => number = Math.random,
): { level: LevelData; scheduledBeats: ScheduledBeat[] } {
  const profile = PRESET_PROFILES[config.preset];
  const beatSec = 60 / config.bpm;
  const leadTime = clamp(beatSec * 2.1, 0.90, 1.25);
  const scheduledBeats = scheduleDrillBeats(config);

  // Special smooth-tracking generator: continuous moving orbs with smooth rhythmic direction changes
  if (config.preset === 'tracking') {
    const targets: LevelTarget[] = [];
    const maxEnd = config.durationSec - TAIL_MARGIN_S;
    const segmentBeats = 8; // 2 bars per smooth tracking orb
    const gapBeats = 1; // 1-beat breath between orbs
    let cursorBeat = COUNT_IN_BEATS;
    let segIdx = 0;
    let strafeDir = rng() < 0.5 ? 1 : -1;

    while (cursorBeat * beatSec < maxEnd - beatSec * 2) {
      const startTime = cursorBeat * beatSec;
      const endTime = Math.min(maxEnd, (cursorBeat + segmentBeats) * beatSec);
      const spawnTime = Math.max(0, startTime - Math.min(leadTime, beatSec * 1.5));
      const trackPath: Array<{ time: number; yaw: number; pitch: number }> = [];

      let curYaw = clamp((rng() * 2 - 1) * 0.24, -profile.yawRange, profile.yawRange);
      let curPitch = clamp(profile.pitchMin + rng() * (profile.pitchMax - profile.pitchMin), profile.pitchMin, profile.pitchMax);
      trackPath.push({ time: startTime, yaw: curYaw, pitch: curPitch });

      let t = startTime;
      while (t < endTime - 0.05) {
        const stepBeats = rng() < 0.55 ? 2 : 1.5;
        const nextT = Math.min(endTime, t + stepBeats * beatSec);
        const dt = nextT - t;
        // Alternate strafing direction with occasional feint reversals
        strafeDir = rng() < 0.78 ? -strafeDir : strafeDir;
        const yawDelta = strafeDir * (0.22 + rng() * 0.34) * Math.min(1.2, dt / beatSec);
        let nextYaw = curYaw + yawDelta;
        if (nextYaw > profile.yawRange || nextYaw < -profile.yawRange) {
          strafeDir = -strafeDir;
          nextYaw = clamp(curYaw - yawDelta * 0.85, -profile.yawRange, profile.yawRange);
        }
        const pitchDelta = (rng() * 2 - 1) * 0.14;
        const nextPitch = clamp(curPitch + pitchDelta, profile.pitchMin, profile.pitchMax);
        trackPath.push({ time: nextT, yaw: nextYaw, pitch: nextPitch });
        curYaw = nextYaw;
        curPitch = nextPitch;
        t = nextT;
      }

      const firstWp = trackPath[0];
      targets.push({
        id: `practice-track-${segIdx + 1}`,
        type: 'track',
        source: 'melody',
        spawnTime,
        beatTime: startTime,
        endTime,
        noteDuration: endTime - startTime,
        isAccent: segIdx % 2 === 0,
        yaw: firstWp.yaw,
        pitch: firstWp.pitch,
        midiPitch: SCALE_MIDIS[segIdx % SCALE_MIDIS.length],
        velocity: 0.92,
        radiusScale: profile.radiusScale,
        trackPath,
        trackTickInterval: beatSec / 2,
      });

      cursorBeat += segmentBeats + gapBeats;
      segIdx++;
    }

    const level: LevelData = {
      title: formatPracticeTitle(config),
      duration: config.durationSec,
      sourceMode: 'random_practice',
      bpm: config.bpm,
      sections: buildSections(config.durationSec, config.bpm),
      targets,
    };
    return { level, scheduledBeats };
  }

  // Identify fast rhythmic bursts (3+ consecutive targets with half-beat spacing)
  const isRunIndex = new Array<boolean>(scheduledBeats.length).fill(false);
  const runThreshold = beatSec * 0.62;
  let idx = 0;
  while (idx < scheduledBeats.length) {
    let end = idx + 1;
    while (end < scheduledBeats.length && scheduledBeats[end].time - scheduledBeats[end - 1].time <= runThreshold) {
      end++;
    }
    if (end - idx >= 3) {
      for (let k = idx; k < end; k++) {
        isRunIndex[k] = true;
      }
    }
    idx = end;
  }

  const targets: LevelTarget[] = [];
  for (let i = 0; i < scheduledBeats.length; i++) {
    const item = scheduledBeats[i];
    const beatTime = item.time;
    const spawnTime = Math.max(0, beatTime - leadTime);
    const previous = targets.at(-1);
    const isRunStep =
      isRunIndex[i] && previous !== undefined && beatTime - previous.beatTime <= runThreshold;

    // Targets that will still be alive on screen when this target spawns
    const visibleNeighbors = targets.filter((t) => t.beatTime + GOOD_WINDOW_S >= spawnTime);
    let aim: { yaw: number; pitch: number };
    if (config.preset === 'spidershot' && i % 2 === 0) {
      // Spidershot alternates exact center <-> wide outer flick
      aim = { yaw: 0, pitch: 0.02 };
    } else {
      aim = sampleRandomAim(profile, beatTime, spawnTime, previous, visibleNeighbors, isRunStep, rng);
    }

    const target: LevelTarget = {
      id: `practice-${i + 1}`,
      type: 'tap',
      source: 'melody',
      spawnTime,
      beatTime,
      endTime: Math.min(config.durationSec, beatTime + GOOD_WINDOW_S),
      noteDuration: 0.14,
      isAccent: item.isAccent,
      ...(isRunIndex[i] ? { isRun: true } : {}),
      yaw: aim.yaw,
      pitch: aim.pitch,
      midiPitch: SCALE_MIDIS[i % SCALE_MIDIS.length],
      velocity: item.isAccent ? 0.96 : item.isOffbeat ? 0.82 : 0.78,
      radiusScale: profile.radiusScale,
    };

    // Only draw guide lines inside fast half-beat runs; keep standard random flicks clean like Aimlab
    if (previous && isRunIndex[i - 1] && isRunIndex[i] && beatTime - previous.beatTime <= runThreshold) {
      previous.nextTargetId = target.id;
    }

    targets.push(target);
  }

  const level: LevelData = {
    title: formatPracticeTitle(config),
    duration: config.durationSec,
    sourceMode: 'random_practice',
    bpm: config.bpm,
    sections: buildSections(config.durationSec, config.bpm),
    targets,
  };

  return { level, scheduledBeats };
}

function renderVoice(
  buffer: AudioBuffer,
  channels: Float32Array[],
  start: number,
  duration: number,
  gain: number,
  pan: number,
  voice: (time: number) => number,
): void {
  const rate = buffer.sampleRate;
  const first = Math.round(start * rate);
  if (first >= buffer.length) return;
  const length = Math.min(Math.ceil(duration * rate), buffer.length - first);
  if (length <= 0) return;
  const left = gain * Math.sqrt(0.5 - pan * 0.5);
  const right = gain * Math.sqrt(0.5 + pan * 0.5);
  for (let i = 0; i < length; i++) {
    const time = i / rate;
    const edge = Math.max(0, Math.min(1, time / 0.0025, (duration - time) / 0.018));
    const sample = voice(time) * edge;
    channels[0][first + i] += sample * left;
    channels[1][first + i] += sample * right;
  }
}

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function generateRandomPracticeTrack(
  config: RandomPracticeConfig,
  audioCtx: AudioContext,
  rng: () => number = Math.random,
): Promise<LoadedSongBundle> {
  const { level, scheduledBeats } = buildRandomPracticeLevel(config, rng);
  const sampleRate = audioCtx.sampleRate;
  const frameCount = Math.round(config.durationSec * sampleRate);
  const audioBuffer = audioCtx.createBuffer(2, frameCount, sampleRate);
  const channels = [audioBuffer.getChannelData(0), audioBuffer.getChannelData(1)];

  let noiseSeed = (config.bpm * 7919 + config.durationSec * 104729 + (config.preset.charCodeAt(0) * 31)) >>> 0;
  const noise = () => {
    noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0;
    return noiseSeed / 0x8000_0000 - 1;
  };

  const voice = (time: number, length: number, gain: number, pan: number, signal: (t: number) => number) =>
    renderVoice(audioBuffer, channels, time, length, gain, pan, signal);

  const beatSec = 60 / config.bpm;
  const barSec = beatSec * BEATS_PER_BAR;
  const totalBars = Math.ceil(config.durationSec / barSec);

  await yieldToBrowser();

  // Bar 0: clean 4-beat rhythmic count-in so player immediately locks onto BPM
  for (let b = 0; b < COUNT_IN_BEATS; b++) {
    const t = b * beatSec;
    if (t >= config.durationSec) break;
    const pitch = b === 0 ? 1180 : 880;
    voice(t, 0.06, b === 0 ? 0.28 : 0.20, 0, (time) =>
      Math.sin(TAU * pitch * time) * Math.exp(-time * 62),
    );
    if (b === 0 || b === 2) {
      voice(t, 0.19, 0.34, 0, (time) =>
        Math.sin(TAU * (46 * time + 2.0 * (1 - Math.exp(-time * 36)))) * Math.exp(-time * 22),
      );
    }
  }

  // Main electronic drum groove + subtle bass pulse
  for (let bar = 1; bar < totalBars; bar++) {
    const barStart = bar * barSec;
    if (barStart >= config.durationSec) break;

    const section = level.sections.find((s) => barStart >= s.start - EPSILON && barStart < s.end);
    const highEnergy = section?.energyLevel === 'high';
    const gain = highEnergy ? 0.96 : 0.78;

    // Four-on-the-floor electronic kick on every quarter beat for razor-sharp beat tracking
    for (let b = 0; b < BEATS_PER_BAR; b++) {
      const t = barStart + b * beatSec;
      if (t >= config.durationSec) break;
      const accent = b === 0 ? 1.1 : b === 2 ? 1.0 : 0.84;
      voice(t, 0.22, 0.46 * gain * accent, 0, (time) =>
        Math.sin(TAU * (46 * time + 2.35 * (1 - Math.exp(-time * 42)))) * Math.exp(-time * 20),
      );
    }

    // Crisp snare/clap on beats 1 and 3
    for (const b of [1, 3]) {
      const t = barStart + b * beatSec;
      if (t >= config.durationSec) break;
      voice(t, 0.14, 0.23 * gain, 0.08, (time) =>
        (0.76 * noise() + 0.24 * Math.sin(TAU * 185 * time)) * Math.exp(-time * 32),
      );
    }

    // Driving 8th-note hi-hats
    for (let step = 0; step < 8; step++) {
      const t = barStart + step * (beatSec / 2);
      if (t >= config.durationSec) break;
      const isOffbeat = step % 2 === 1;
      const openLift = step === 7 && bar % 4 === 0;
      const dur = openLift ? 0.14 : 0.045;
      const decay = openLift ? 24 : 90;
      const hatGain = (isOffbeat ? 0.075 : 0.036) * gain;
      voice(t, dur, hatGain, isOffbeat ? -0.35 : 0.35, (time) => noise() * Math.exp(-time * decay));
    }

    // Subtle tight synth bass pulse (no distracting lead melody)
    const rootMidi = BASS_PROGRESSION[(bar - 1) % BASS_PROGRESSION.length];
    const bassBeats = highEnergy ? [0, 1.5, 2, 3] : [0, 2];
    for (const b of bassBeats) {
      const t = barStart + b * beatSec;
      if (t >= config.durationSec) break;
      const hz = frequency(rootMidi + (b === 1.5 ? 12 : 0));
      const noteLen = Math.min(beatSec * 0.46, config.durationSec - t);
      voice(t, noteLen, 0.18 * gain, -0.05, (time) =>
        (Math.sin(TAU * hz * time) + 0.25 * Math.sin(TAU * hz * time * 2)) * Math.exp(-time * 7.5),
      );
    }

    if (bar % 4 === 0) await yieldToBrowser();
  }

  // Reinforce half-beat speed-mode offbeat targets with a crisp rim/percussion click so every burst is audible
  for (const item of scheduledBeats) {
    if (!item.isOffbeat) continue;
    voice(item.time, 0.055, 0.16, 0.12, (time) =>
      (0.55 * Math.sin(TAU * 1420 * time) + 0.45 * noise()) * Math.exp(-time * 75),
    );
  }

  // Soft-clip stereo mix in chunks to keep waveform cleanly in [-1, 1]
  const [left, right] = channels;
  const chunkSize = sampleRate * 4;
  for (let start = 0; start < frameCount; start += chunkSize) {
    const end = Math.min(frameCount, start + chunkSize);
    for (let i = start; i < end; i++) {
      left[i] = Math.tanh(left[i]);
      right[i] = Math.tanh(right[i]);
    }
    if (end < frameCount) await yieldToBrowser();
  }

  return {
    title: level.title,
    sourceMode: 'random_practice',
    audioBuffer,
    level,
    practiceConfig: { ...config },
  };
}

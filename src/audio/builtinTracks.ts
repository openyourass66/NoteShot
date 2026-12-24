import { generateLevel } from '../level/generator';
import type { BuiltinTrackMeta, LoadedSongBundle, NoteFlowNote } from '../types';
import type { AudioAnalysisData } from './analyzer';

const BAR_COUNT = 24;
const BEATS_PER_BAR = 4;

const trackDuration = (bpm: number) => (BAR_COUNT * BEATS_PER_BAR * 60) / bpm;

export const BUILTIN_TRACKS: BuiltinTrackMeta[] = [
  {
    id: 'velvet-drift',
    title: '丝绒漫步 · Velvet Drift',
    subtitle: '96 BPM · 柔和 Lo-fi 热手',
    bpm: 96,
    duration: trackDuration(96),
    difficulty: 'warmup',
  },
  {
    id: 'neon-boulevard',
    title: '霓虹大道 · Neon Boulevard',
    subtitle: '108 BPM · 复古 Synthwave',
    bpm: 108,
    duration: trackDuration(108),
    difficulty: 'warmup',
  },
  {
    id: 'clear-pulse',
    title: '晴空脉冲 · Clear Pulse',
    subtitle: '116 BPM · 明亮电钢琴',
    bpm: 116,
    duration: trackDuration(116),
    difficulty: 'standard',
  },
  {
    id: 'prism-bloom',
    title: '棱镜绽放 · Prism Bloom',
    subtitle: '124 BPM · Future Bass 弹拨',
    bpm: 124,
    duration: trackDuration(124),
    difficulty: 'standard',
  },
  {
    id: 'breeze-rush',
    title: '疾风旋律 · Breeze Rush',
    subtitle: '128 BPM · 切分律动',
    bpm: 128,
    duration: trackDuration(128),
    difficulty: 'advanced',
  },
  {
    id: 'cyber-overdrive',
    title: '赛博超频 · Cyber Overdrive',
    subtitle: '136 BPM · 暗黑电子主奏',
    bpm: 136,
    duration: trackDuration(136),
    difficulty: 'advanced',
  },
  {
    id: 'starlight-sprint',
    title: '星轨冲刺 · Starlight Sprint',
    subtitle: '144 BPM · 霓虹快拍连击',
    bpm: 144,
    duration: trackDuration(144),
    difficulty: 'speed',
  },
  {
    id: 'hyper-break',
    title: '超频碎拍 · Hyper Break',
    subtitle: '152 BPM · 疾速 DnB 碎拍',
    bpm: 152,
    duration: trackDuration(152),
    difficulty: 'speed',
  },
];

type LeadTimbre = 'piano' | 'lofi' | 'synth' | 'pluck' | 'lead';
type PhrasePattern = ReadonlyArray<ReadonlyArray<readonly [number, number]>>;

interface Arrangement {
  bass: number[];
  melody: number[];
  kickBeats: number[];
  chorusKicks: number[];
  snareBeats: number[];
  brightness: number;
  timbre: LeadTimbre;
  phrase: PhrasePattern;
  seed: number;
}

const PHRASE_STANDARD: PhrasePattern = [
  [[0, 0.34], [1.5, 1.35], [3.5, 0.34]],
  [[0.5, 0.30], [1, 0.30], [1.5, 0.30], [2, 0.30], [2.5, 0.30], [3.5, 0.34]],
  [],
  [[0, 1.45], [2.5, 0.34], [3.5, 0.34]],
];

const PHRASE_WARMUP: PhrasePattern = [
  [[0, 1.4], [2, 0.45], [3, 0.5]],
  [[0, 0.5], [1, 0.5], [2, 1.35]],
  [],
  [[0, 0.45], [1.5, 1.2], [3, 0.45]],
];

const PHRASE_SYNTHWAVE: PhrasePattern = [
  [[0, 0.4], [1, 0.4], [2, 1.25], [3.5, 0.35]],
  [[0, 0.38], [0.5, 0.38], [1.5, 0.4], [2.5, 0.4], [3, 0.4]],
  [],
  [[0, 1.2], [1.5, 0.4], [2.5, 0.4], [3.5, 0.38]],
];

const PHRASE_FUTURE: PhrasePattern = [
  [[0, 0.32], [0.75, 0.32], [1.5, 1.15], [3, 0.35]],
  [[0, 0.3], [1, 0.3], [1.5, 0.3], [2.25, 0.3], [3, 0.3], [3.5, 0.3]],
  [],
  [[0, 0.32], [0.5, 0.32], [1.5, 1.3], [3.25, 0.35]],
];

const PHRASE_FAST: PhrasePattern = [
  [[0, 0.28], [0.5, 0.28], [1, 0.28], [1.5, 0.95], [3, 0.28], [3.5, 0.28]],
  [[0, 0.26], [0.5, 0.26], [1, 0.26], [1.5, 0.26], [2, 0.26], [2.5, 0.26], [3, 0.26], [3.5, 0.26]],
  [],
  [[0, 0.95], [1.5, 0.28], [2, 0.28], [2.5, 0.28], [3, 0.28], [3.5, 0.28]],
];

const ARRANGEMENTS: Record<string, Arrangement> = {
  'velvet-drift': {
    bass: [38, 43, 36, 45],
    melody: [62, 65, 69, 72, 69, 65, 64, 60],
    kickBeats: [0, 2.5],
    chorusKicks: [0, 1.5, 2.5],
    snareBeats: [1, 3],
    brightness: 0.16,
    timbre: 'lofi',
    phrase: PHRASE_WARMUP,
    seed: 53,
  },
  'neon-boulevard': {
    bass: [45, 41, 36, 43],
    melody: [69, 72, 76, 72, 74, 71, 67, 71],
    kickBeats: [0, 2],
    chorusKicks: [0, 1, 2, 3],
    snareBeats: [1, 3],
    brightness: 0.3,
    timbre: 'synth',
    phrase: PHRASE_SYNTHWAVE,
    seed: 71,
  },
  'clear-pulse': {
    bass: [36, 33, 41, 43],
    melody: [64, 67, 69, 72, 69, 67, 64, 62],
    kickBeats: [0, 2],
    chorusKicks: [0, 1.5, 2, 3.5],
    snareBeats: [1, 3],
    brightness: 0.23,
    timbre: 'piano',
    phrase: PHRASE_STANDARD,
    seed: 97,
  },
  'prism-bloom': {
    bass: [41, 43, 45, 40],
    melody: [65, 69, 72, 76, 74, 72, 69, 67],
    kickBeats: [0, 1.5, 2.5],
    chorusKicks: [0, 0.75, 1.5, 2.5, 3.5],
    snareBeats: [1, 3],
    brightness: 0.34,
    timbre: 'pluck',
    phrase: PHRASE_FUTURE,
    seed: 113,
  },
  'breeze-rush': {
    bass: [33, 43, 41, 36],
    melody: [69, 72, 76, 74, 72, 67, 64, 67],
    kickBeats: [0, 1.5, 2.5],
    chorusKicks: [0, 0.5, 1.5, 2.5, 3.5],
    snareBeats: [1, 3],
    brightness: 0.36,
    timbre: 'piano',
    phrase: PHRASE_STANDARD,
    seed: 129,
  },
  'cyber-overdrive': {
    bass: [42, 38, 45, 40],
    melody: [66, 69, 73, 76, 73, 71, 69, 66],
    kickBeats: [0, 1, 2, 3],
    chorusKicks: [0, 1, 2, 2.5, 3, 3.5],
    snareBeats: [1, 3],
    brightness: 0.42,
    timbre: 'lead',
    phrase: PHRASE_FUTURE,
    seed: 167,
  },
  'starlight-sprint': {
    bass: [40, 36, 43, 38],
    melody: [71, 74, 76, 79, 76, 74, 71, 67],
    kickBeats: [0, 1, 2, 3],
    chorusKicks: [0, 0.5, 1, 2, 2.5, 3],
    snareBeats: [1, 3],
    brightness: 0.38,
    timbre: 'pluck',
    phrase: PHRASE_FAST,
    seed: 199,
  },
  'hyper-break': {
    bass: [38, 41, 45, 43],
    melody: [74, 77, 81, 79, 77, 74, 72, 69],
    kickBeats: [0, 2.5],
    chorusKicks: [0, 1.5, 2.5, 3.5],
    snareBeats: [1, 3],
    brightness: 0.44,
    timbre: 'lead',
    phrase: PHRASE_FAST,
    seed: 233,
  },
};

const TAU = Math.PI * 2;
const frequency = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

function renderVoice(
  buffer: AudioBuffer,
  channels: Float32Array[],
  start: number,
  duration: number,
  gain: number,
  pan: number,
  voice: (time: number) => number,
) {
  const rate = buffer.sampleRate;
  const first = Math.round(start * rate);
  const length = Math.min(Math.ceil(duration * rate), buffer.length - first);
  const left = gain * Math.sqrt(0.5 - pan * 0.5);
  const right = gain * Math.sqrt(0.5 + pan * 0.5);
  for (let i = 0; i < length; i++) {
    const time = i / rate;
    const edge = Math.max(0, Math.min(1, time / 0.003, (duration - time) / 0.025));
    const sample = voice(time) * edge;
    channels[0][first + i] += sample * left;
    channels[1][first + i] += sample * right;
  }
}

function makeLeadVoice(timbre: LeadTimbre, hz: number, brightness: number, sustain: number) {
  if (timbre === 'lofi') {
    return (time: number) => {
      const phase = TAU * hz * time;
      const body = Math.sin(phase) + 0.14 * Math.sin(phase * 2) + 0.06 * Math.sin(phase * 3);
      return body * Math.exp(-time / Math.max(0.22, sustain * 1.15));
    };
  }
  if (timbre === 'synth') {
    return (time: number) => {
      const p1 = TAU * hz * time;
      const p2 = TAU * hz * 1.004 * time;
      const sawApprox =
        (Math.sin(p1) + 0.42 * Math.sin(p1 * 2) + 0.2 * Math.sin(p1 * 3) + 0.5 * Math.sin(p2)) * 0.62;
      return sawApprox * Math.exp(-time / Math.max(0.18, sustain));
    };
  }
  if (timbre === 'pluck') {
    return (time: number) => {
      const phase = TAU * hz * time;
      const snap = brightness * Math.exp(-time * 22) * (Math.sin(phase * 2) + 0.6 * Math.sin(phase * 4));
      const body = Math.sin(phase) + 0.28 * Math.sin(phase * 2) * Math.exp(-time * 7);
      return (body + snap) * Math.exp(-time / Math.max(0.15, sustain * 0.85));
    };
  }
  if (timbre === 'lead') {
    return (time: number) => {
      const p1 = TAU * hz * time;
      const p2 = TAU * hz * 0.996 * time;
      const edge = brightness * Math.exp(-time * 9) * Math.sin(p1 * 3);
      const core = 0.65 * Math.sin(p1) + 0.35 * Math.sin(p2 * 2);
      return (core + edge) * Math.exp(-time / Math.max(0.16, sustain * 0.95));
    };
  }
  // default: bright electric piano
  return (time: number) => {
    const phase = TAU * hz * time;
    const tine = brightness * Math.exp(-time * 11) * Math.sin(phase * 2.998);
    const body = Math.sin(phase) + 0.19 * Math.sin(phase * 2);
    return (body + tine) * Math.exp(-time / sustain);
  };
}

const yieldToBrowser = () => new Promise<void>(resolve => setTimeout(resolve, 0));

export async function generateBuiltinTrack(trackId: string, audioCtx: AudioContext): Promise<LoadedSongBundle> {
  const meta = BUILTIN_TRACKS.find(track => track.id === trackId);
  const arrangement = ARRANGEMENTS[trackId];
  if (!meta || !arrangement) throw new Error(`未知的内置测试曲：${trackId}`);

  const beat = 60 / meta.bpm;
  const audioBuffer = audioCtx.createBuffer(2, Math.round(meta.duration * audioCtx.sampleRate), audioCtx.sampleRate);
  const channels = [audioBuffer.getChannelData(0), audioBuffer.getChannelData(1)];
  const notes: NoteFlowNote[] = [];
  const analysis: AudioAnalysisData = {
    duration: audioBuffer.duration,
    bpm: meta.bpm,
    drumOnsets: [],
    rmsTimeline: [],
    melodyContour: [],
  };

  let seed = arrangement.seed;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x8000_0000 - 1;
  };
  const voice = (time: number, length: number, gain: number, pan: number, signal: (t: number) => number) =>
    renderVoice(audioBuffer, channels, time, length, gain, pan, signal);

  await yieldToBrowser();

  for (let bar = 0; bar < BAR_COUNT; bar++) {
    const start = bar * BEATS_PER_BAR * beat;
    const bridge = bar >= 8 && bar < 16;
    const chorus = bar >= 16;
    const gain = chorus ? 1 : bridge ? 0.74 : 0.63;
    const kicks = chorus ? arrangement.chorusKicks : arrangement.kickBeats;
    const percussion = new Map<number, number>();

    for (const beatIndex of kicks) {
      const time = start + beatIndex * beat;
      percussion.set(beatIndex, chorus ? 0.88 : 0.72);
      voice(time, 0.23, 0.49 * gain, 0, t =>
        Math.sin(TAU * (48 * t + 2.1 * (1 - Math.exp(-t * 35)))) * Math.exp(-t * 19));
    }
    for (const beatIndex of arrangement.snareBeats) {
      const time = start + beatIndex * beat;
      percussion.set(beatIndex, chorus ? 0.72 : 0.57);
      voice(time, 0.16, 0.24 * gain, 0.16, t =>
        (0.74 * noise() + 0.26 * Math.sin(TAU * 175 * t)) * Math.exp(-t * 28));
    }
    for (const [beatIndex, strength] of percussion) {
      analysis.drumOnsets.push({ time: start + beatIndex * beat, strength });
    }
    for (let step = 0; step < 8; step++) {
      const t = start + (step * beat) / 2;
      if (chorus || step % 2 === 1) {
        voice(t, 0.055, 0.045 * gain, step % 2 ? -0.45 : 0.45, time =>
          noise() * Math.exp(-time * 80));
      }
    }

    const root = arrangement.bass[bar % arrangement.bass.length];
    const bassBeats = chorus ? [0, 1.5, 2, 3.5] : [0, 2];
    for (const beatIndex of bassBeats) {
      const hz = frequency(root + (beatIndex === 3.5 ? 12 : 0));
      voice(start + beatIndex * beat, beat * (chorus ? 0.48 : 1.55), 0.2 * gain, -0.1, t =>
        (Math.sin(TAU * hz * t) + 0.22 * Math.sin(TAU * hz * t * 2)) * Math.exp(-t * 3.5));
    }

    const melody = arrangement.phrase[bar % arrangement.phrase.length];
    for (const [index, [beatIndex, lengthInBeats]] of melody.entries()) {
      const start_s = start + beatIndex * beat;
      const duration = beat * lengthInBeats;
      const held = lengthInBeats > 1;
      const midi = arrangement.melody[(bar * 3 + index) % arrangement.melody.length];
      const velocity = beatIndex === 0 ? 118 : beatIndex === 1.5 ? 110 : chorus ? 91 : 80;
      notes.push({ id: `note-${notes.length + 1}`, start_s, end_s: start_s + duration, midi, strength: null, velocity });
      analysis.melodyContour.push({ time: start_s, midiPitch: midi, energy: held ? 0.19 : 0.09 });
      voice(
        start_s,
        duration,
        0.34 * (velocity / 127) * gain,
        index % 2 ? -0.24 : 0.24,
        makeLeadVoice(arrangement.timbre, frequency(midi), arrangement.brightness, duration * 1.25),
      );
    }
    if (bar % 4 === 3) await yieldToBrowser();
  }

  const halfBeat = beat / 2;
  const [left, right] = channels;
  const stepsPerBar = BEATS_PER_BAR * 2;
  const steps = BAR_COUNT * stepsPerBar;
  for (let step = 0, first = 0; step < steps; step++) {
    const end = step === steps - 1 ? audioBuffer.length : Math.round((step + 1) * halfBeat * audioBuffer.sampleRate);
    let power = 0;
    for (let i = first; i < end; i++) {
      left[i] = Math.tanh(left[i]);
      right[i] = Math.tanh(right[i]);
      power += (left[i] ** 2 + right[i] ** 2) / 2;
    }
    if (end > first) {
      analysis.rmsTimeline.push({ time: (first + end) / (2 * audioBuffer.sampleRate), rms: Math.sqrt(power / (end - first)) });
    }
    first = end;
    if ((step + 1) % (stepsPerBar * 4) === 0) await yieldToBrowser();
  }

  const level = generateLevel({
    title: meta.title,
    sourceMode: 'builtin',
    analysis,
    noteflow: {
      title: meta.title,
      notes,
      uncertain: [],
      beat: { bpm: meta.bpm, first_beat_s: 0, reliable: true },
    },
  });
  return { title: meta.title, sourceMode: 'builtin', audioBuffer, level };
}

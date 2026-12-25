import type { ArenaPaletteId } from '../game/arenaThemes';

export type LobbyBgmTrackId = 'neon_pulse' | 'midnight_sakura' | 'arctic_drift' | 'void_protocol';

export interface LobbyBgmTrackMeta {
  id: LobbyBgmTrackId;
  name: string;
  genre: string;
  bpm: number;
}

export interface LobbyBgmTelemetry {
  active: boolean;
  pulse: number;
  energy: number;
  bpm: number;
  bars: readonly [number, number, number, number];
}

interface TrackSequence {
  meta: LobbyBgmTrackMeta;
  chords: readonly (readonly number[])[];
  bass: readonly number[];
  arp: readonly (number | null)[];
  kickSteps: readonly number[];
  hatSteps: readonly number[];
  padFilterHz: number;
  arpWave: OscillatorType;
  bassWave: OscillatorType;
  padWave: OscillatorType;
  swing: number;
}

const TRACK_SEQUENCES: readonly TrackSequence[] = [
  {
    meta: {
      id: 'neon_pulse',
      name: '霓虹脉冲',
      genre: 'Synthwave',
      bpm: 108,
    },
    // Am7 -> Fmaj7 -> Cmaj7 -> G6
    chords: [
      [57, 60, 64, 67],
      [53, 57, 60, 64],
      [48, 52, 55, 59],
      [55, 59, 62, 64],
    ],
    bass: [45, 41, 36, 43],
    arp: [72, 76, 79, 76, 72, 69, 72, 76, 74, 76, 79, 81, 79, 76, 74, 72],
    kickSteps: [0, 4, 8, 12],
    hatSteps: [2, 6, 10, 14],
    padFilterHz: 1150,
    arpWave: 'triangle',
    bassWave: 'sawtooth',
    padWave: 'sawtooth',
    swing: 0.0,
  },
  {
    meta: {
      id: 'midnight_sakura',
      name: '绯樱微醺',
      genre: 'Cyber Lo-fi',
      bpm: 92,
    },
    // Dm9 -> G13 -> Cmaj9 -> Am9
    chords: [
      [50, 53, 57, 60, 64],
      [55, 59, 62, 64, 69],
      [48, 52, 55, 59, 62],
      [45, 48, 52, 55, 59],
    ],
    bass: [38, 43, 36, 45],
    arp: [74, null, 76, 79, null, 76, 74, null, 72, null, 76, 79, 81, null, 76, null],
    kickSteps: [0, 6, 10],
    hatSteps: [2, 4, 8, 12, 14],
    padFilterHz: 880,
    arpWave: 'sine',
    bassWave: 'triangle',
    padWave: 'triangle',
    swing: 0.06,
  },
  {
    meta: {
      id: 'arctic_drift',
      name: '极光漂流',
      genre: 'Ambient Chill',
      bpm: 98,
    },
    // Em9 -> Cmaj7 -> Gmaj7 -> Dadd9
    chords: [
      [52, 55, 59, 62, 66],
      [48, 52, 55, 59],
      [55, 59, 62, 66],
      [50, 54, 57, 64],
    ],
    bass: [40, 36, 43, 38],
    arp: [76, 79, 83, null, 79, 76, 74, null, 71, 74, 79, 83, null, 79, 76, 74],
    kickSteps: [0, 8],
    hatSteps: [4, 12, 15],
    padFilterHz: 1350,
    arpWave: 'sine',
    bassWave: 'sine',
    padWave: 'triangle',
    swing: 0.02,
  },
  {
    meta: {
      id: 'void_protocol',
      name: '深渊协议',
      genre: 'Dark Electro',
      bpm: 116,
    },
    // F#m -> Dmaj7 -> A -> E
    chords: [
      [54, 57, 61, 64],
      [50, 54, 57, 61],
      [57, 61, 64, 69],
      [52, 56, 59, 64],
    ],
    bass: [42, 38, 45, 40],
    arp: [73, 76, 73, 81, 78, 76, 73, 71, 73, 76, 80, 81, 78, 76, 73, 69],
    kickSteps: [0, 4, 8, 10, 12],
    hatSteps: [2, 6, 9, 14, 15],
    padFilterHz: 1050,
    arpWave: 'sawtooth',
    bassWave: 'sawtooth',
    padWave: 'sawtooth',
    swing: 0.0,
  },
] as const;

export const LOBBY_BGM_TRACKS: readonly LobbyBgmTrackMeta[] = TRACK_SEQUENCES.map((t) => t.meta);

const PALETTE_TO_TRACK: Record<ArenaPaletteId, LobbyBgmTrackId> = {
  neon_cyber: 'neon_pulse',
  sunset_vapor: 'neon_pulse',
  acid_lime: 'neon_pulse',
  sakura_night: 'midnight_sakura',
  royal_gilded: 'midnight_sakura',
  solar_sand: 'midnight_sakura',
  studio_white: 'midnight_sakura',
  glacier_aurora: 'arctic_drift',
  abyssal_tide: 'arctic_drift',
  emerald_matrix: 'arctic_drift',
  molten_obsidian: 'void_protocol',
  amethyst_void: 'void_protocol',
};

export function getTrackForPalette(paletteId: ArenaPaletteId): LobbyBgmTrackId {
  return PALETTE_TO_TRACK[paletteId] ?? 'neon_pulse';
}

function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export const DEFAULT_LOBBY_BGM_VOLUME = 0.72;
const LOBBY_VOLUME_SCALE = 0.78;
const SCHEDULE_INTERVAL_MS = 50;
const LOOKAHEAD_SEC = 0.16;

export class LobbyBgmEngine {
  private readonly masterGain: GainNode;
  private readonly filter: BiquadFilterNode;
  private readonly delay: DelayNode;
  private readonly delayFeedback: GainNode;
  private readonly delayWet: GainNode;
  private readonly compressor: DynamicsCompressorNode;
  private readonly noiseBuffer: AudioBuffer;

  private trackIndex = 0;
  private bgmVolume = DEFAULT_LOBBY_BGM_VOLUME;
  private muted = false;
  private desiredActive = false;
  private running = false;
  private timerId: number | null = null;
  private nextStepTime = 0;
  private stepCount = 0;
  private lastKickTime = -10;
  private lastArpTime = -10;
  private lastChordTime = -10;
  private disposed = false;

  constructor(
    private readonly audioCtx: AudioContext,
    initialVolume = DEFAULT_LOBBY_BGM_VOLUME,
    initialMuted = false,
  ) {
    this.bgmVolume = Math.min(1, Math.max(0, initialVolume));
    this.muted = initialMuted;

    this.masterGain = audioCtx.createGain();
    this.masterGain.gain.value = 0.0001;

    this.filter = audioCtx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 2600;
    this.filter.Q.value = 0.7;

    this.delay = audioCtx.createDelay(0.6);
    this.delay.delayTime.value = 0.28;
    this.delayFeedback = audioCtx.createGain();
    this.delayFeedback.gain.value = 0.28;
    this.delayWet = audioCtx.createGain();
    this.delayWet.gain.value = 0.22;

    this.compressor = audioCtx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.ratio.value = 4;

    this.filter.connect(this.masterGain);
    this.filter.connect(this.delay);
    this.delay.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delay);
    this.delay.connect(this.delayWet);
    this.delayWet.connect(this.masterGain);
    this.masterGain.connect(this.compressor);
    this.compressor.connect(audioCtx.destination);

    // Pre-generate short white noise buffer for brushed hi-hats
    const sampleRate = audioCtx.sampleRate;
    const len = Math.max(1, Math.floor(sampleRate * 0.08));
    this.noiseBuffer = audioCtx.createBuffer(1, len, sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.35));
    }
  }

  getCurrentTrack(): LobbyBgmTrackMeta {
    return TRACK_SEQUENCES[this.trackIndex].meta;
  }

  isMuted(): boolean {
    return this.muted;
  }

  isPlaying(): boolean {
    return this.running && !this.muted && this.bgmVolume > 0.001 && this.audioCtx.state === 'running';
  }

  isWaitingForGesture(): boolean {
    return this.desiredActive && !this.muted && this.audioCtx.state !== 'running';
  }

  setVolume(bgmVolume: number): void {
    this.bgmVolume = Math.min(1, Math.max(0, bgmVolume));
    this.applyGainRamp(0.08);
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    if (muted) {
      this.applyGainRamp(0.12);
    } else if (this.desiredActive) {
      void this.unlockAndActivate();
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setTrack(id: LobbyBgmTrackId): LobbyBgmTrackMeta {
    const idx = TRACK_SEQUENCES.findIndex((t) => t.meta.id === id);
    if (idx >= 0) {
      this.trackIndex = idx;
      const bpm = TRACK_SEQUENCES[idx].meta.bpm;
      this.delay.delayTime.setTargetAtTime((60 / bpm) * 0.75, this.audioCtx.currentTime, 0.05);
    }
    return this.getCurrentTrack();
  }

  nextTrack(): LobbyBgmTrackMeta {
    this.trackIndex = (this.trackIndex + 1) % TRACK_SEQUENCES.length;
    const bpm = TRACK_SEQUENCES[this.trackIndex].meta.bpm;
    this.delay.delayTime.setTargetAtTime((60 / bpm) * 0.75, this.audioCtx.currentTime, 0.05);
    return this.getCurrentTrack();
  }

  matchPalette(paletteId: ArenaPaletteId): LobbyBgmTrackMeta {
    return this.setTrack(getTrackForPalette(paletteId));
  }

  activate(): void {
    if (this.disposed) return;
    this.desiredActive = true;
    if (this.muted) return;
    if (this.audioCtx.state === 'running') {
      this.tryStartScheduler();
      this.applyGainRamp(0.45);
    }
  }

  unlockAndActivate(): Promise<boolean> {
    if (this.disposed || !this.desiredActive || this.muted) {
      return Promise.resolve(false);
    }
    if (this.audioCtx.state !== 'running') {
      return this.audioCtx.resume().then(() => {
        if (!this.disposed && this.desiredActive && !this.muted && this.audioCtx.state === 'running') {
          this.tryStartScheduler();
          this.applyGainRamp(0.35);
          return true;
        }
        return false;
      }).catch(() => false);
    }
    this.tryStartScheduler();
    this.applyGainRamp(0.3);
    return Promise.resolve(true);
  }

  fadeOut(durationSec = 0.28): void {
    if (this.disposed) return;
    this.desiredActive = false;
    const now = this.audioCtx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(0.0001, now, Math.max(0.03, durationSec / 3));
    this.stopScheduler();
  }

  getTelemetry(): LobbyBgmTelemetry {
    const seq = TRACK_SEQUENCES[this.trackIndex];
    const active = this.isPlaying();
    if (!active) {
      return { active: false, pulse: 0, energy: 0, bpm: seq.meta.bpm, bars: [0.22, 0.34, 0.28, 0.18] };
    }
    const now = this.audioCtx.currentTime;
    const beatSec = 60 / seq.meta.bpm;
    const kickAge = Math.max(0, now - this.lastKickTime);
    const arpAge = Math.max(0, now - this.lastArpTime);
    const chordAge = Math.max(0, now - this.lastChordTime);

    const kickEnv = Math.exp(-kickAge / (beatSec * 0.42));
    const arpEnv = Math.exp(-arpAge / (beatSec * 0.32));
    const chordEnv = Math.exp(-chordAge / (beatSec * 1.4));

    const pulse = Math.min(1, kickEnv * 0.85 + arpEnv * 0.28);
    const energy = Math.min(1, 0.24 + chordEnv * 0.38 + kickEnv * 0.28 + arpEnv * 0.2);

    const b0 = Math.min(1, 0.2 + kickEnv * 0.8);
    const b1 = Math.min(1, 0.22 + chordEnv * 0.52 + kickEnv * 0.28);
    const b2 = Math.min(1, 0.2 + arpEnv * 0.72 + chordEnv * 0.15);
    const b3 = Math.min(1, 0.16 + arpEnv * 0.58 + (Math.sin(now * 5.2) * 0.5 + 0.5) * 0.22);

    return {
      active: true,
      pulse,
      energy,
      bpm: seq.meta.bpm,
      bars: [b0, b1, b2, b3],
    };
  }

  dispose(): void {
    this.disposed = true;
    this.stopScheduler();
    this.masterGain.disconnect();
    this.filter.disconnect();
    this.delay.disconnect();
    this.delayFeedback.disconnect();
    this.delayWet.disconnect();
    this.compressor.disconnect();
  }

  private targetGain(): number {
    if (!this.desiredActive || this.muted || this.bgmVolume <= 0.001) return 0.0001;
    return Math.max(0.0001, this.bgmVolume * LOBBY_VOLUME_SCALE);
  }

  private applyGainRamp(timeConstant: number): void {
    if (this.disposed) return;
    const now = this.audioCtx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(this.targetGain(), now, timeConstant);
  }

  private tryStartScheduler(): void {
    if (this.running || this.disposed) return;
    this.running = true;
    this.nextStepTime = this.audioCtx.currentTime + 0.04;
    this.stepCount = 0;
    const bpm = TRACK_SEQUENCES[this.trackIndex].meta.bpm;
    this.delay.delayTime.setValueAtTime((60 / bpm) * 0.75, this.audioCtx.currentTime);
    this.timerId = window.setInterval(() => this.schedulerTick(), SCHEDULE_INTERVAL_MS);
    this.schedulerTick();
  }

  private stopScheduler(): void {
    this.running = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private schedulerTick(): void {
    if (!this.running || this.disposed || this.audioCtx.state !== 'running') return;
    const now = this.audioCtx.currentTime;
    // Prevent runaway catch-up if tab was backgrounded
    if (this.nextStepTime < now - 0.25) {
      this.nextStepTime = now + 0.04;
    }
    while (this.nextStepTime < now + LOOKAHEAD_SEC) {
      this.scheduleStep(this.stepCount, this.nextStepTime);
      const seq = TRACK_SEQUENCES[this.trackIndex];
      const sixteenth = 60 / seq.meta.bpm / 4;
      const swingOffset = this.stepCount % 2 === 0 ? seq.swing * sixteenth : -seq.swing * sixteenth;
      this.nextStepTime += sixteenth + swingOffset;
      this.stepCount = (this.stepCount + 1) % 64;
    }
  }

  private scheduleStep(step: number, time: number): void {
    const seq = TRACK_SEQUENCES[this.trackIndex];
    const barIndex = Math.floor(step / 16) % seq.chords.length;
    const stepInBar = step % 16;
    const sixteenth = 60 / seq.meta.bpm / 4;

    // Warm pad chord on bar downbeat
    if (stepInBar === 0) {
      this.lastChordTime = time;
      const chord = seq.chords[barIndex];
      this.playPadChord(chord, time, sixteenth * 16.5, seq.padWave, seq.padFilterHz);
    }

    // Pulsing synth bass on eighth-note grid
    if (stepInBar % 2 === 0) {
      const rootMidi = seq.bass[barIndex];
      const octaveBoost = stepInBar % 4 === 2 ? 12 : 0;
      const vel = stepInBar % 4 === 0 ? 0.14 : 0.085;
      this.playBassNote(midiToHz(rootMidi + octaveBoost), time, sixteenth * 1.75, vel, seq.bassWave);
    }

    // Melodic arpeggio / pluck
    const arpNote = seq.arp[stepInBar];
    if (arpNote !== null) {
      this.lastArpTime = time;
      const accent = stepInBar % 4 === 0 ? 0.095 : 0.062;
      this.playArpNote(midiToHz(arpNote), time, sixteenth * 2.2, accent, seq.arpWave);
    }

    // Soft kick
    if (seq.kickSteps.includes(stepInBar)) {
      this.lastKickTime = time;
      this.playKick(time);
    }

    // Brushed hi-hat
    if (seq.hatSteps.includes(stepInBar)) {
      this.playHat(time, stepInBar % 4 === 2 ? 0.042 : 0.025);
    }
  }

  private playPadChord(
    notes: readonly number[],
    time: number,
    duration: number,
    wave: OscillatorType,
    cutoffHz: number,
  ): void {
    const padFilter = this.audioCtx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.setValueAtTime(cutoffHz * 0.7, time);
    padFilter.frequency.linearRampToValueAtTime(cutoffHz, time + duration * 0.35);
    padFilter.frequency.linearRampToValueAtTime(cutoffHz * 0.65, time + duration);

    const env = this.audioCtx.createGain();
    const peak = 0.075 / Math.max(1, notes.length * 0.65);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peak, time + 0.35);
    env.gain.setValueAtTime(peak * 0.85, time + duration - 0.45);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    padFilter.connect(env);
    env.connect(this.filter);

    for (let i = 0; i < notes.length; i++) {
      const osc = this.audioCtx.createOscillator();
      osc.type = wave;
      osc.frequency.setValueAtTime(midiToHz(notes[i]), time);
      osc.detune.setValueAtTime((i % 2 === 0 ? -1 : 1) * 5.5, time);
      osc.connect(padFilter);
      osc.start(time);
      osc.stop(time + duration + 0.05);
    }
  }

  private playBassNote(
    freq: number,
    time: number,
    duration: number,
    amplitude: number,
    wave: OscillatorType,
  ): void {
    const osc = this.audioCtx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, time);

    const lp = this.audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, time);
    lp.frequency.exponentialRampToValueAtTime(160, time + duration);

    const env = this.audioCtx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(amplitude, time + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(lp);
    lp.connect(env);
    env.connect(this.filter);
    osc.start(time);
    osc.stop(time + duration + 0.03);
  }

  private playArpNote(
    freq: number,
    time: number,
    duration: number,
    amplitude: number,
    wave: OscillatorType,
  ): void {
    const osc = this.audioCtx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, time);

    const lp = this.audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, time);
    lp.frequency.exponentialRampToValueAtTime(620, time + duration);

    const env = this.audioCtx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(amplitude, time + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(lp);
    lp.connect(env);
    env.connect(this.filter);
    osc.start(time);
    osc.stop(time + duration + 0.03);
  }

  private playKick(time: number): void {
    const osc = this.audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(128, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);

    const env = this.audioCtx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(0.22, time + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.18);

    osc.connect(env);
    env.connect(this.filter);
    osc.start(time);
    osc.stop(time + 0.2);
  }

  private playHat(time: number, amplitude: number): void {
    const src = this.audioCtx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hp = this.audioCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(6200, time);

    const env = this.audioCtx.createGain();
    env.gain.setValueAtTime(amplitude, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);

    src.connect(hp);
    hp.connect(env);
    env.connect(this.filter);
    src.start(time);
    src.stop(time + 0.07);
  }
}

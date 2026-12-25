import type { GameSettings, JudgmentKind } from '../types';

const SILENCE = 0.0001;
type HitJudgment = Exclude<JudgmentKind, 'early_shield' | 'miss'>;

interface Voice {
  type: OscillatorType;
  frequency: number;
  endFrequency?: number;
  amplitude: number;
  attack: number;
  decay: number;
  sustain: number;
  hold: number;
  release: number;
}

function midiFrequency(midiPitch: number): number {
  return 440 * 2 ** ((midiPitch - 69) / 12);
}

function strikeStrength(velocity: number): number {
  return 0.35 + 0.65 * Math.min(1, Math.max(0, velocity));
}

export class SoundEngine {
  private readonly musicGain: GainNode;
  private readonly sfxGain: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private readonly masterGain: GainNode;
  private readonly scheduledVoices = new Set<OscillatorNode>();
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private musicVolume = 0.72;
  private bgmVolume = 0.72;
  private useBgmVolume = false;
  private audioOffset = 0;
  private playhead = 0;
  private startedAt = 0;
  private paused = false;

  constructor(private readonly audioCtx: AudioContext, settings: GameSettings) {
    this.musicGain = audioCtx.createGain();
    this.sfxGain = audioCtx.createGain();
    this.limiter = audioCtx.createDynamicsCompressor();
    this.masterGain = audioCtx.createGain();
    this.limiter.threshold.value = -8;
    this.limiter.ratio.value = 6;
    if (this.limiter.knee) this.limiter.knee.value = 12;
    if (this.limiter.attack) this.limiter.attack.value = 0.006;
    if (this.limiter.release) this.limiter.release.value = 0.18;
    this.masterGain.gain.value = 0.78;
    // Route both music and SFX through the same smooth master limiter and headroom stage.
    this.musicGain.connect(this.limiter);
    this.sfxGain.connect(this.limiter);
    this.limiter.connect(this.masterGain).connect(audioCtx.destination);
    this.musicVolume = settings.musicVolume;
    this.bgmVolume = settings.lobbyBgmVolume;
    this.musicGain.gain.value = this.activeMusicVolume();
    this.sfxGain.gain.value = settings.sfxVolume;
    this.updateSettings(settings);
  }

  updateSettings(settings: GameSettings): void {
    const now = this.audioCtx.currentTime;
    this.musicVolume = settings.musicVolume;
    this.bgmVolume = settings.lobbyBgmVolume;
    this.musicGain.gain.setTargetAtTime(this.activeMusicVolume(), now, 0.015);
    this.sfxGain.gain.setTargetAtTime(settings.sfxVolume, now, 0.015);
    this.audioOffset = settings.audioOffsetMs / 1000;
  }

  loadMusic(buffer: AudioBuffer, useBgmVolume = false): void {
    this.stopMusic();
    this.buffer = buffer;
    this.useBgmVolume = useBgmVolume;
    this.musicGain.gain.setTargetAtTime(this.activeMusicVolume(), this.audioCtx.currentTime, 0.015);
  }

  private activeMusicVolume(): number {
    return this.useBgmVolume ? this.bgmVolume : this.musicVolume;
  }

  startMusic(offsetSeconds = 0): void {
    this.stopMusic();
    if (!this.buffer) return;
    this.playhead = Math.min(this.buffer.duration, Math.max(0, offsetSeconds));
    this.beginPlayback();
  }

  seekMusic(offsetSeconds: number, autoPlay: boolean): void {
    this.detachSource();
    if (!this.buffer) {
      this.playhead = 0;
      this.paused = !autoPlay;
      return;
    }
    this.playhead = Math.min(this.buffer.duration, Math.max(0, offsetSeconds));
    if (autoPlay) {
      this.paused = false;
      this.beginPlayback();
    } else {
      this.paused = true;
    }
  }

  pauseMusic(): void {
    this.playhead = this.getRawMusicTime();
    this.detachSource();
    this.paused = true;
  }

  resumeMusic(): void {
    if (!this.paused) return;
    this.paused = false;
    this.beginPlayback();
  }

  stopMusic(): void {
    this.detachSource();
    this.playhead = 0;
    this.paused = false;
  }

  getSongTime(): number {
    const latency = Math.min(0.12, Math.max(0, this.audioCtx.outputLatency || this.audioCtx.baseLatency || 0));
    return Math.max(0, this.getRawMusicTime() - latency + this.audioOffset);
  }

  getRawMusicTime(): number {
    if (!this.source || !this.buffer) return this.playhead;
    return Math.min(this.buffer.duration, this.playhead + (this.audioCtx.currentTime - this.startedAt));
  }

  isPlaying(): boolean {
    return this.source !== null && this.getRawMusicTime() < (this.buffer?.duration ?? 0);
  }

  getAudioTimeForMusicTime(musicTime: number): number | null {
    return this.isPlaying() ? this.startedAt + (musicTime - this.playhead) : null;
  }

  playMelodyHit(
    midiPitch: number, judgment: HitJudgment, velocity = 1, noteDuration = 0.2, isAccent = false, startAtTime?: number,
  ): void {
    const strength = strikeStrength(velocity);
    const frequency = midiFrequency(midiPitch);
    const duration = Math.min(1.9, Math.max(0.08, noteDuration));
    const sustained = noteDuration >= 0.38;
    const attack = isAccent ? 0.003 : 0.006;
    const decay = 0.035;
    const release = sustained ? Math.min(0.42, duration * 0.32) : duration * 0.4;
    const hold = duration - attack - decay - release;
    this.playVoice({
      type: 'sine', frequency, amplitude: (isAccent ? 0.17 : 0.14) * strength,
      attack, decay, sustain: sustained ? 0.42 : 0.26, hold, release,
    }, startAtTime);
    if (judgment === 'perfect' || judgment === 'crit_perfect') {
      this.playVoice({
        type: 'sine', frequency: frequency * 2, amplitude: (judgment === 'crit_perfect' ? 0.032 : 0.025) * strength,
        attack: 0.003, decay: 0.017, sustain: 0.12, hold: 0, release: 0.055,
      }, startAtTime);
    }
  }

  playDrumHit(judgment: HitJudgment, velocity = 1, isAccent = false, startAtTime?: number): void {
    const strength = strikeStrength(velocity);
    this.strike(215, isAccent ? 40 : 49, (isAccent ? 0.34 : 0.25) * strength, isAccent ? 0.15 : 0.1, startAtTime);
    this.strike(1680, 520, 0.063 * strength, 0.023, startAtTime);
    if (judgment === 'perfect' || judgment === 'crit_perfect') {
      this.strike(3120, 2200, 0.034 * strength, 0.053, startAtTime);
    }
    if (judgment === 'crit_perfect') this.strike(5300, 3600, 0.064 * strength, 0.027, startAtTime);
  }

  playEarlyShield(): void {
    this.strike(580, 820, 0.039, 0.045);
    this.tone(1160, 0.014, 0.055);
  }

  playMissMuted(): void {
    this.strike(115, 65, 0.035, 0.058);
  }

  dispose(): void {
    this.stopMusic();
    this.buffer = null;
    this.musicGain.disconnect();
    this.sfxGain.disconnect();
    this.limiter.disconnect();
    this.masterGain.disconnect();
  }

  private beginPlayback(): void {
    const buffer = this.buffer;
    if (!buffer || this.playhead >= buffer.duration || this.audioCtx.state === 'closed') return;
    if (this.audioCtx.state !== 'running') void this.audioCtx.resume().catch(() => {});
    const source = this.audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.musicGain);
    this.startedAt = this.audioCtx.currentTime;
    source.start(this.startedAt, this.playhead);
    this.source = source;
    source.onended = () => {
      if (this.source !== source) return;
      this.playhead = buffer.duration;
      this.source = null;
      source.disconnect();
    };
  }

  private detachSource(): void {
    for (const oscillator of this.scheduledVoices) oscillator.stop();
    this.scheduledVoices.clear();
    const source = this.source;
    if (!source) return;
    this.source = null;
    source.onended = null;
    source.stop();
    source.disconnect();
  }

  private strike(frequency: number, endFrequency: number, amplitude: number, release: number, startAtTime?: number): void {
    this.playVoice({
      type: 'triangle', frequency, endFrequency, amplitude,
      attack: 0.002, decay: 0.008, sustain: 0.44, hold: 0, release,
    }, startAtTime);
  }

  private tone(frequency: number, amplitude: number, release: number): void {
    this.playVoice({
      type: 'sine', frequency, amplitude,
      attack: 0.004, decay: 0.035, sustain: 0.42, hold: 0.012, release,
    });
  }

  private playVoice(voice: Voice, startAtTime?: number): void {
    const now = this.audioCtx.currentTime;
    const start = Math.max(now, startAtTime ?? now);
    const peak = start + voice.attack;
    const decayEnd = peak + voice.decay;
    const releaseStart = decayEnd + voice.hold;
    const end = releaseStart + voice.release;
    const oscillator = this.audioCtx.createOscillator();
    const envelope = this.audioCtx.createGain();
    oscillator.type = voice.type;
    oscillator.frequency.setValueAtTime(voice.frequency, start);
    if (voice.endFrequency !== undefined) {
      oscillator.frequency.exponentialRampToValueAtTime(voice.endFrequency, end);
    }
    envelope.gain.setValueAtTime(0, now);
    if (start > now) envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(voice.amplitude, peak);
    envelope.gain.exponentialRampToValueAtTime(voice.amplitude * voice.sustain, decayEnd);
    envelope.gain.setValueAtTime(voice.amplitude * voice.sustain, releaseStart);
    envelope.gain.exponentialRampToValueAtTime(SILENCE, end);
    const scheduled = startAtTime !== undefined;
    oscillator.connect(envelope).connect(this.sfxGain);
    if (scheduled) this.scheduledVoices.add(oscillator);
    oscillator.onended = () => {
      if (scheduled) this.scheduledVoices.delete(oscillator);
      oscillator.disconnect();
      envelope.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(end);
  }
}

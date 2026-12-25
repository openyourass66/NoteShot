import type { AudioAnalysisData } from './analyzer';
import { getGmInstrumentName } from './gmInstruments';
import { isPolyphonicNotes } from './noteflowImport';
import { generateLevel } from '../level/generator';
import type { LoadedSongBundle, MidiImportResult, MidiTrackInfo, NoteFlowNote, PolyphonicChartMode } from '../types';

const DEFAULT_TEMPO = 500_000;
const DRUM_CHANNEL = 9;
const TAU = Math.PI * 2;
const yieldToBrowser = () => new Promise<void>(resolve => setTimeout(resolve, 0));

interface TickNote {
  start: number;
  end: number;
  pitch: number;
  velocity: number;
  channel: number;
  program: number;
  gain: number;
  bendIndex: number;
}

type ChannelEvent =
  | { tick: number; type: 'note'; note: TickNote }
  | { tick: number; type: 'control'; controller: number; value: number }
  | { tick: number; type: 'bend'; value: number };

interface PitchBend {
  time: number;
  ratio: number;
}

interface TempoEvent {
  tick: number;
  tempo: number;
}

interface MeterEvent {
  tick: number;
  beats: number;
  beatInQuarters: number;
}

interface TimingSegment extends TempoEvent {
  seconds: number;
  quarters: number;
  secondsPerTick: number;
}

interface ParsedTrack {
  name?: string;
  instrumentName?: string;
  notes: TickNote[];
  endTick: number;
}

const notePlayback = new WeakMap<NoteFlowNote, Pick<TickNote, 'program' | 'gain' | 'bendIndex'> & {
  bends: PitchBend[];
}>();
// Keep the full timing map available for rendering without changing the import result schema.
const timingMetadata = new WeakMap<MidiImportResult, {
  segments: TimingSegment[];
  meters: MeterEvent[];
}>();

class MidiReader {
  private offset = 0;

  constructor(private readonly bytes: Uint8Array) {}

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  take(length: number): Uint8Array {
    if (length > this.remaining) throw new Error('MIDI 数据损坏：文件或事件被截断');
    const start = this.offset;
    this.offset += length;
    return this.bytes.subarray(start, this.offset);
  }

  read(length: number): number {
    let value = 0;
    for (const byte of this.take(length)) value = value * 256 + byte;
    return value;
  }

  byte(): number {
    if (this.remaining === 0) throw new Error('MIDI 数据损坏：文件或事件被截断');
    return this.bytes[this.offset++];
  }

  dataByte(): number {
    const value = this.byte();
    if (value >= 0x80) throw new Error('MIDI 数据损坏：无效的通道事件数据');
    return value;
  }

  vlq(): number {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = this.byte();
      value = value * 128 + (byte & 0x7f);
      if (byte < 0x80) return value;
    }
    throw new Error('MIDI 数据损坏：可变长度数值超过四个字节');
  }
}

function parseTrack(
  reader: MidiReader, tempos: TempoEvent[], meters: MeterEvent[], channels: ChannelEvent[][],
): ParsedTrack {
  const track: ParsedTrack = { notes: [], endTick: 0 };
  const programs = new Uint8Array(16);
  const active = new Map<number, TickNote[]>();
  const decoder = new TextDecoder();
  let tick = 0;
  let runningStatus = 0;

  const finishNote = (note: TickNote) => {
    if (note.start >= tick) return;
    note.end = tick;
    track.notes.push(note);
  };

  while (reader.remaining) {
    tick += reader.vlq();
    const event = reader.byte();
    const status = event < 0x80 ? runningStatus : event;
    if (status === 0) throw new Error('MIDI 数据损坏：缺少运行状态字节');
    runningStatus = status < 0xf0 ? status : 0;

    if (status === 0xff) {
      const type = reader.byte();
      const data = reader.take(reader.vlq());
      switch (type) {
        case 0x03:
        case 0x04: {
          const value = decoder.decode(data).replace(/\0+$/u, '').trim();
          if (value && type === 0x03) track.name ??= value;
          if (value && type === 0x04) track.instrumentName ??= value;
          break;
        }
        case 0x51: {
          if (data.length !== 3) throw new Error('MIDI 数据损坏：速度事件长度无效');
          const tempo = data[0] * 65_536 + data[1] * 256 + data[2];
          if (tempo === 0) throw new Error('MIDI 数据损坏：速度值为零');
          tempos.push({ tick, tempo });
          break;
        }
        case 0x58:
          if (data.length !== 4 || data[0] === 0) throw new Error('MIDI 数据损坏：拍号事件无效');
          meters.push({ tick, beats: data[0], beatInQuarters: 4 / 2 ** data[1] });
          break;
        case 0x2f:
          if (data.length || reader.remaining) throw new Error('MIDI 数据损坏：音轨结束事件无效');
          for (const notes of active.values()) {
            for (const note of notes) finishNote(note);
          }
          track.endTick = tick;
          return track;
      }
      continue;
    }

    if (status === 0xf0 || status === 0xf7) {
      reader.take(reader.vlq());
      continue;
    }
    if (status >= 0xf0) throw new Error('MIDI 数据损坏：不支持的系统事件');

    const type = status & 0xf0;
    const channel = status & 0x0f;
    const data = event < 0x80 ? event : reader.dataByte();
    if (type === 0xc0) {
      programs[channel] = data;
      continue;
    }
    if (type === 0xd0) continue;
    const value = reader.dataByte();
    if (type === 0xe0) {
      channels[channel].push({ tick, type: 'bend', value: data | (value << 7) });
      continue;
    }
    if (type === 0xb0) {
      channels[channel].push({ tick, type: 'control', controller: data, value });
      continue;
    }
    if (type !== 0x80 && type !== 0x90) continue;

    const key = channel * 128 + data;
    const notes = active.get(key);
    if (type === 0x90 && value > 0) {
      const note: TickNote = {
        start: tick, end: tick, pitch: data, velocity: value, channel, program: programs[channel], gain: 1, bendIndex: 0,
      };
      channels[channel].push({ tick, type: 'note', note });
      if (notes) notes.push(note);
      else active.set(key, [note]);
    } else if (notes) {
      finishNote(notes.shift()!);
      if (notes.length === 0) active.delete(key);
    }
  }

  throw new Error('MIDI 数据损坏：缺少音轨结束事件');
}

function applyChannelEvents(events: ChannelEvent[], secondsAt: (tick: number) => number): PitchBend[] {
  const bends: PitchBend[] = [];
  let volume = 127;
  let expression = 127;
  let rpnMsb = 127;
  let rpnLsb = 127;
  let bendRange = 2;
  let bend = 8192;

  // Stable sorting preserves controller and note-on order within each track at the same tick.
  for (const event of events.sort((a, b) => a.tick - b.tick)) {
    if (event.type === 'note') {
      event.note.gain = (volume / 127) * (expression / 127);
      event.note.bendIndex = bends.length;
      continue;
    }
    if (event.type === 'control') {
      switch (event.controller) {
        case 7: volume = event.value; continue;
        case 11: expression = event.value; continue;
        case 101: rpnMsb = event.value; continue;
        case 100: rpnLsb = event.value; continue;
        case 98:
        case 99: rpnMsb = rpnLsb = 127; continue;
        case 6:
          if (rpnMsb !== 0 || rpnLsb !== 0) continue;
          bendRange = event.value;
          break;
        default: continue;
      }
    } else {
      bend = event.value;
    }
    const ratio = 2 ** (((bend - 8192) / 8192) * bendRange / 12);
    if (ratio !== (bends.at(-1)?.ratio ?? 1)) bends.push({ time: secondsAt(event.tick), ratio });
  }
  return bends;
}

function makeTiming(tempos: TempoEvent[], division: number): TimingSegment[] {
  const smpte = (division & 0x8000) !== 0;
  let fixedSecondsPerTick = 0;
  if (smpte) {
    const framesPerSecond = 256 - (division >> 8);
    const ticksPerFrame = division & 0xff;
    if (![24, 25, 29, 30].includes(framesPerSecond) || !ticksPerFrame) {
      throw new Error('MIDI 文件头无效：SMPTE 时间分辨率无效');
    }
    fixedSecondsPerTick = 1 / ((framesPerSecond === 29 ? 30_000 / 1001 : framesPerSecond) * ticksPerFrame);
  } else if (!division) {
    throw new Error('MIDI 文件头无效：每拍刻度数为零');
  }

  const segments: TimingSegment[] = [];
  for (const event of [{ tick: 0, tempo: DEFAULT_TEMPO }, ...tempos.sort((a, b) => a.tick - b.tick)]) {
    const previous = segments.at(-1);
    const elapsed = previous ? (event.tick - previous.tick) * previous.secondsPerTick : 0;
    const seconds = previous ? previous.seconds + elapsed : 0;
    const quarters = previous ? previous.quarters + elapsed * 1_000_000 / previous.tempo : 0;
    const segment = {
      ...event, seconds, quarters,
      secondsPerTick: fixedSecondsPerTick || event.tempo / (division * 1_000_000),
    };
    if (previous?.tick === event.tick) segments[segments.length - 1] = segment;
    else segments.push(segment);
  }
  return segments;
}

function timingAt(segments: TimingSegment[], tick: number): TimingSegment {
  let first = 0;
  let last = segments.length;
  while (first + 1 < last) {
    const middle = Math.floor((first + last) / 2);
    if (segments[middle].tick <= tick) first = middle;
    else last = middle;
  }
  return segments[first];
}

function makeTrack(
  raw: ParsedTrack, index: number, group: string, notes: TickNote[], split: boolean,
  secondsAt: (tick: number) => number, channelBends: PitchBend[][],
): MidiTrackInfo {
  const id = 'track-' + index + '-' + group;
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const isPercussion = notes[0].channel === DRUM_CHANNEL;
  const gmName = isPercussion ? undefined : getGmInstrumentName(notes[0].program);
  const label = isPercussion ? '打击乐' : group === 'melody' ? '旋律' : '通道 ' + (notes[0].channel + 1);
  const unnamedLabel = gmName && split && group !== 'melody' ? `${gmName} · ${label}` : label;
  const name = raw.name
    ? (split ? raw.name + ' · ' + label : raw.name)
    : (isPercussion || split ? unnamedLabel : '音轨 ' + (index + 1));
  let minMidi = 127;
  let maxMidi = 0;
  const trackNotes = notes.map((note, i): NoteFlowNote => {
    minMidi = Math.min(minMidi, note.pitch);
    maxMidi = Math.max(maxMidi, note.pitch);
    const result: NoteFlowNote = {
      id: id + '-note-' + (i + 1), start_s: secondsAt(note.start), end_s: secondsAt(note.end),
      midi: note.pitch, strength: null, velocity: note.velocity,
      ...(!isPercussion ? { program: note.program } : {}),
    };
    notePlayback.set(result, {
      program: note.program, gain: note.gain, bendIndex: note.bendIndex, bends: channelBends[note.channel],
    });
    return result;
  });
  return {
    id, index, name, instrumentName: raw.instrumentName ?? gmName,
    program: isPercussion ? undefined : notes[0].program,
    isPercussion, noteCount: trackNotes.length, minMidi, maxMidi, notes: trackNotes,
  };
}

export function isMidiTrackPolyphonic(track: MidiTrackInfo): boolean {
  return isPolyphonicNotes(track.notes);
}

function melodyScore(track: MidiTrackInfo): number {
  if (track.isPercussion) return -Infinity;
  let pitchSum = 0;
  let overlaps = 0;
  let covered = 0;
  let end = track.notes[0].start_s;
  for (const note of track.notes) {
    if (note.start_s < end - 0.02) overlaps++;
    covered += Math.max(0, note.end_s - Math.max(end, note.start_s));
    end = Math.max(end, note.end_s);
    pitchSum += note.midi;
  }
  const mean = pitchSum / track.noteCount;
  const span = end - track.notes[0].start_s;
  const name = track.name + ' ' + (track.instrumentName ?? '');
  let score = 3 - Math.max(55 - mean, mean - 84, 0) * 0.18;
  score += 2 * (1 - overlaps / track.noteCount) + covered / span;
  score -= Math.max(0, track.noteCount / Math.max(1, span) - 8) * 0.12;
  if (/melody|lead|vocal|right|主旋律|人声|右手/i.test(name)) score += 3;
  if (/piano|钢琴/i.test(name)) score += 0.8;
  if (/bass|贝斯|低音|左手/i.test(name) || (track.program !== undefined && track.program >= 32 && track.program <= 39)) score -= 4;
  if (track.program !== undefined && track.program >= 112 && track.program <= 127) score -= 4;
  return score + Math.min(1, track.noteCount / 8);
}

export function parseMidiFile(buffer: ArrayBuffer, fallbackTitle?: string): MidiImportResult {
  const reader = new MidiReader(new Uint8Array(buffer));
  if (reader.remaining < 14 || reader.read(4) !== 0x4d546864) {
    throw new Error('MIDI 文件头无效：缺少 MThd 标记');
  }
  const headerLength = reader.read(4);
  if (headerLength < 6 || headerLength > reader.remaining) throw new Error('MIDI 文件头无效：头部长度错误');
  const header = new MidiReader(reader.take(headerLength));
  const format = header.read(2);
  const trackCount = header.read(2);
  const division = header.read(2);
  if (format !== 0 && format !== 1) throw new Error('MIDI 文件头无效：仅支持格式 0 和格式 1');
  if (trackCount === 0 || (format === 0 && trackCount !== 1)) throw new Error('MIDI 文件头无效：音轨数量错误');

  const rawTracks: ParsedTrack[] = [];
  const tempos: TempoEvent[] = [];
  const meters: MeterEvent[] = [];
  const channels: ChannelEvent[][] = Array.from({ length: 16 }, () => []);
  while (reader.remaining) {
    const chunkType = reader.read(4);
    const data = reader.take(reader.read(4));
    if (chunkType !== 0x4d54726b) continue;
    if (rawTracks.length === trackCount) throw new Error('MIDI 数据损坏：音轨数量与文件头不符');
    rawTracks.push(parseTrack(new MidiReader(data), tempos, meters, channels));
  }
  if (rawTracks.length !== trackCount) throw new Error('MIDI 数据损坏：音轨数量与文件头不符');

  const segments = makeTiming(tempos, division);
  const secondsAt = (tick: number) => {
    const segment = timingAt(segments, tick);
    return segment.seconds + (tick - segment.tick) * segment.secondsPerTick;
  };
  const channelBends = channels.map(events => applyChannelEvents(events, secondsAt));
  const tracks: MidiTrackInfo[] = [];
  let endTick = 0;
  for (const [index, raw] of rawTracks.entries()) {
    endTick = Math.max(endTick, raw.endTick);
    const groups = new Map<number, TickNote[]>();
    for (const note of raw.notes) {
      const channel = format === 0 || note.channel === DRUM_CHANNEL ? note.channel : -1;
      const groupNotes = groups.get(channel);
      if (groupNotes) groupNotes.push(note);
      else groups.set(channel, [note]);
    }
    for (const [channel, notes] of [...groups].sort(([a], [b]) => a - b)) {
      const group = format === 0 ? String(channel) : channel === DRUM_CHANNEL ? 'drums' : 'melody';
      tracks.push(makeTrack(raw, index, group, notes, groups.size > 1, secondsAt, channelBends));
    }
  }
  if (!tracks.length) throw new Error('MIDI 文件中没有有效音符');

  let defaultTrack = tracks[0];
  let bestScore = -Infinity;
  const drumNotes: NoteFlowNote[] = [];
  for (const track of tracks) {
    const score = melodyScore(track);
    if (score > bestScore) {
      bestScore = score;
      defaultTrack = track;
    }
    if (track.isPercussion) {
      for (const note of track.notes) drumNotes.push(note);
    }
  }
  drumNotes.sort((a, b) => a.start_s - b.start_s);
  const fallback = fallbackTitle?.trim().replace(/\.midi?$/i, '').trim();
  const result: MidiImportResult = {
    title: rawTracks[0].name ?? (fallback || 'MIDI 曲目'),
    bpm: 60_000_000 / segments[0].tempo,
    duration_s: secondsAt(endTick),
    firstBeat_s: 0,
    tracks,
    defaultTrackId: defaultTrack.id,
    drumNotes,
  };
  timingMetadata.set(result, { segments, meters: meters.sort((a, b) => a.tick - b.tick) });
  return result;
}

function beatAccents(midi: MidiImportResult): AudioAnalysisData['drumOnsets'] {
  const { segments, meters } = timingMetadata.get(midi) ?? {
    segments: [{ tick: 0, seconds: midi.firstBeat_s, quarters: 0, tempo: 60_000_000 / midi.bpm, secondsPerTick: 0 }],
    meters: [],
  };
  const onsets: AudioAnalysisData['drumOnsets'] = [];
  const changes = [{ seconds: midi.firstBeat_s, quarter: 0, beats: 4, beatInQuarters: 1 }];
  for (const meter of meters) {
    const segment = timingAt(segments, meter.tick);
    const elapsed = (meter.tick - segment.tick) * segment.secondsPerTick;
    changes.push({
      ...meter, seconds: segment.seconds + elapsed,
      quarter: segment.quarters + elapsed * 1_000_000 / segment.tempo,
    });
  }
  let tempoIndex = 0;
  let meterIndex = 0;
  // Anchor the grid in quarter notes so a tempo change does not reset the measure.
  while (tempoIndex < segments.length && meterIndex < changes.length) {
    const tempo = segments[tempoIndex];
    const meter = changes[meterIndex];
    const start = Math.max(tempo.seconds, meter.seconds, 0);
    const nextTempo = segments[tempoIndex + 1]?.seconds ?? Infinity;
    const nextMeter = changes[meterIndex + 1]?.seconds ?? Infinity;
    const end = Math.min(nextTempo, nextMeter, midi.duration_s);
    const step = meter.beatInQuarters * tempo.tempo / 1_000_000;
    const origin = tempo.seconds + (meter.quarter - tempo.quarters) * tempo.tempo / 1_000_000;
    const stride = Math.max(1, Math.ceil(0.15 / step));
    let beat = Math.max(0, Math.ceil(((start - origin) / step - 1e-7) / stride) * stride);
    for (let time = origin + beat * step; time < end - 1e-8; time = origin + beat * step) {
      if (time >= 0 && time >= start - 1e-8) onsets.push({ time, strength: beat % meter.beats === 0 ? 0.85 : 0.5 });
      beat += stride;
    }
    if (end === midi.duration_s) break;
    if (nextTempo <= nextMeter) tempoIndex++;
    if (nextMeter <= nextTempo) meterIndex++;
  }
  return onsets;
}

function pitchedVoice(program: number): (time: number, phase: number) => number {
  if (program >= 112) {
    return (time, phase) => (0.65 * Math.sin(phase) + 0.35 * Math.sin(phase * 1.58)) * Math.exp(-time * 36);
  }
  if (program >= 32 && program <= 39) {
    return (time, phase) => (Math.sin(phase) + 0.22 * Math.sin(2 * phase)) * Math.exp(-time * 0.8);
  }
  if ((program >= 24 && program <= 31) || (program >= 104 && program <= 111)) {
    return (time, phase) => (Math.sin(phase) + 0.35 * Math.sin(3 * phase) * Math.exp(-time * 14)) * Math.exp(-time * 5);
  }
  if (program >= 80 && program <= 103) {
    return (_time, phase) => 0.63 * Math.sin(phase) + 0.22 * Math.sin(2 * phase) + 0.15 * Math.sin(phase * 1.006);
  }
  return (time, phase) => (Math.sin(phase) + 0.21 * Math.sin(2 * phase)
    + 0.24 * Math.sin(phase * 2.998) * Math.exp(-time * 12)) * Math.exp(-time * 1.4);
}

function drumVoice(pitch: number, seed: number): { length: number; signal: (time: number) => number } {
  if (pitch === 35 || pitch === 36) {
    return {
      length: 0.23,
      signal: time => Math.sin(TAU * (48 * time + 2.1 * (1 - Math.exp(-time * 35)))) * Math.exp(-time * 19),
    };
  }
  if (pitch >= 41 && pitch <= 50 && pitch !== 42 && pitch !== 44 && pitch !== 46 && pitch !== 49) {
    return { length: 0.19, signal: time => Math.sin(TAU * (85 + (pitch - 41) * 8) * time) * Math.exp(-time * 21) };
  }
  const snare = pitch < 41;
  const open = pitch === 46 || pitch === 49 || pitch === 51 || pitch === 57;
  let previousNoise = 0;
  let smoothNoise = 0;
  return {
    length: snare ? 0.16 : open ? 0.24 : 0.065,
    signal: time => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 0x8000_0000 - 1;
      smoothNoise += 0.35 * (noise - smoothNoise);
      const hp = smoothNoise - previousNoise;
      previousNoise = smoothNoise;
      const tone = snare ? 0.48 * smoothNoise + 0.32 * Math.sin(TAU * 175 * time) : hp * 0.28;
      return tone * Math.exp(-time * (snare ? 28 : open ? 22 : 68));
    },
  };
}

export async function buildMidiSongBundle(
  midi: MidiImportResult, selectedTrackId: string, audioCtx: AudioContext, onProgress?: (pct: number) => void,
  chartMode?: PolyphonicChartMode,
): Promise<LoadedSongBundle> {
  const selectedTrack = midi.tracks.find(track => track.id === selectedTrackId)
    ?? midi.tracks.find(track => track.id === midi.defaultTrackId)
    ?? midi.tracks[0];
  if (!selectedTrack) throw new Error('MIDI 文件中没有可播放的音轨');

  const rate = audioCtx.sampleRate;
  const audioBuffer = audioCtx.createBuffer(2, Math.ceil((midi.duration_s + 0.3) * rate), rate);
  const [left, right] = [audioBuffer.getChannelData(0), audioBuffer.getChannelData(1)];
  const totalNotes = midi.tracks.reduce((total, track) => total + track.notes.length, 0);
  let finishedNotes = 0;
  let work = 0;
  onProgress?.(0);
  await yieldToBrowser();

  for (const [index, track] of midi.tracks.entries()) {
    const pan = track === selectedTrack || track.isPercussion ? 0 : index % 2 === 0 ? -0.26 : 0.26;
    const level = track === selectedTrack ? 0.34 : track.isPercussion ? 0.29 : 0.21;
    for (const note of track.notes) {
      const playback = notePlayback.get(note);
      const program = playback?.program ?? track.program ?? 0;
      const isEffect = !track.isPercussion && program >= 120;
      const noteGain = level * (note.velocity / 127) * (playback?.gain ?? 1) * (isEffect ? 0.045 : 1);
      const leftGain = noteGain * Math.sqrt((1 - pan) / 2);
      const rightGain = noteGain * Math.sqrt((1 + pan) / 2);
      const first = Math.round(note.start_s * rate);
      const isPitched = !track.isPercussion && !isEffect;
      const voice = isPitched
        ? { length: Math.min(note.end_s - note.start_s + 0.025, program >= 112 ? 0.16 : Infinity), signal: pitchedVoice(program) }
        : drumVoice(isEffect ? 42 : note.midi, first + note.midi);
      const length = Math.min(left.length - first, Math.ceil(voice.length * rate));
      const bends = isPitched ? playback?.bends : undefined;
      let bendIndex = playback?.bendIndex ?? 0;
      let nextBend = bends?.[bendIndex];
      let nextBendSample = nextBend ? Math.round(nextBend.time * rate) : Infinity;
      const baseStep = isPitched ? TAU * 440 * 2 ** ((note.midi - 69) / 12) / rate : 0;
      let phaseStep = baseStep * (bends?.[bendIndex - 1]?.ratio ?? 1);
      let phase = 0;
      for (let i = 0; i < length; i++) {
        while (nextBend && first + i >= nextBendSample) {
          phaseStep = baseStep * nextBend.ratio;
          nextBend = bends?.[++bendIndex];
          nextBendSample = nextBend ? Math.round(nextBend.time * rate) : Infinity;
        }
        const time = i / rate;
        const envelope = Math.min(1, (time + 1 / rate) / 0.003, (voice.length - time) / 0.025);
        const sample = voice.signal(time, phase) * envelope;
        phase += phaseStep;
        left[first + i] += sample * leftGain;
        right[first + i] += sample * rightGain;
        if (++work >= 65_536) {
          onProgress?.(75 * finishedNotes / totalNotes);
          await yieldToBrowser();
          work = 0;
        }
      }
      finishedNotes++;
    }
  }

  const analysis: AudioAnalysisData = {
    duration: audioBuffer.duration, bpm: midi.bpm, firstBeat: midi.firstBeat_s, beatReliable: true,
    drumOnsets: midi.drumNotes.length
      ? midi.drumNotes.map(note => ({ time: note.start_s, strength: note.velocity / 127 }))
      : beatAccents(midi),
    rmsTimeline: [],
    melodyContour: selectedTrack.notes.map(note => ({
      time: note.start_s, midiPitch: note.midi, energy: note.velocity / 127,
    })),
  };
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    const absLeft = Math.abs(left[i]);
    const absRight = Math.abs(right[i]);
    if (absLeft > peak) peak = absLeft;
    if (absRight > peak) peak = absRight;
  }
  const headroomScale = peak > 0.78 ? 0.78 / peak : 1;

  const frameLength = Math.max(1, Math.round(rate * 0.125));
  let frames = 0;
  for (let first = 0; first < left.length; first += frameLength) {
    const end = Math.min(first + frameLength, left.length);
    let power = 0;
    for (let i = first; i < end; i++) {
      left[i] = Math.tanh(left[i] * headroomScale);
      right[i] = Math.tanh(right[i] * headroomScale);
      power += (left[i] ** 2 + right[i] ** 2) / 2;
    }
    analysis.rmsTimeline.push({ time: (first + end) / (2 * rate), rms: Math.sqrt(power / (end - first)) });
    if (++frames % 8 === 0) {
      onProgress?.(75 + 20 * end / left.length);
      await yieldToBrowser();
    }
  }
  const level = generateLevel({
    title: midi.title,
    sourceMode: 'midi',
    analysis,
    chartMode,
    noteflow: {
      title: midi.title, notes: selectedTrack.notes, uncertain: [],
      beat: { bpm: midi.bpm, first_beat_s: midi.firstBeat_s, reliable: true },
    },
  });
  onProgress?.(100);
  return { title: level.title, sourceMode: 'midi', audioBuffer, level };
}

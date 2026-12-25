import type { AudioAnalysisData } from './analyzer';
import { generateLevel } from '../level/generator';
import type { LoadedSongBundle, MidiImportResult, MidiTrackInfo, NoteFlowNote } from '../types';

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

const notePrograms = new WeakMap<NoteFlowNote, number>();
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

function parseTrack(reader: MidiReader, tempos: TempoEvent[], meters: MeterEvent[]): ParsedTrack {
  const track: ParsedTrack = { notes: [], endTick: 0 };
  const programs = new Uint8Array(16);
  const active = new Map<number, Omit<TickNote, 'end'>[]>();
  const decoder = new TextDecoder();
  let tick = 0;
  let runningStatus = 0;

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
            for (const note of notes) {
              if (note.start < tick) track.notes.push({ ...note, end: tick });
            }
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
    if (type !== 0x80 && type !== 0x90) continue;

    const key = channel * 128 + data;
    const notes = active.get(key);
    if (type === 0x90 && value > 0) {
      const note = { start: tick, pitch: data, velocity: value, channel, program: programs[channel] };
      if (notes) notes.push(note);
      else active.set(key, [note]);
    } else if (notes) {
      const note = notes.shift()!;
      if (note.start < tick) track.notes.push({ ...note, end: tick });
      if (notes.length === 0) active.delete(key);
    }
  }

  throw new Error('MIDI 数据损坏：缺少音轨结束事件');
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
  secondsAt: (tick: number) => number,
): MidiTrackInfo {
  const id = 'track-' + index + '-' + group;
  const isPercussion = notes[0].channel === DRUM_CHANNEL;
  const label = isPercussion ? '打击乐' : group === 'melody' ? '旋律' : '通道 ' + (notes[0].channel + 1);
  const name = raw.name
    ? (split ? raw.name + ' · ' + label : raw.name)
    : (isPercussion || split ? label : '音轨 ' + (index + 1));
  let minMidi = 127;
  let maxMidi = 0;
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  const trackNotes = notes.map((note, i): NoteFlowNote => {
    minMidi = Math.min(minMidi, note.pitch);
    maxMidi = Math.max(maxMidi, note.pitch);
    const result: NoteFlowNote = {
      id: id + '-note-' + (i + 1), start_s: secondsAt(note.start), end_s: secondsAt(note.end),
      midi: note.pitch, strength: null, velocity: note.velocity,
    };
    notePrograms.set(result, note.program);
    return result;
  });
  return {
    id, index, name, instrumentName: raw.instrumentName,
    program: isPercussion ? undefined : notes[0].program,
    isPercussion, noteCount: trackNotes.length, minMidi, maxMidi, notes: trackNotes,
  };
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
  while (reader.remaining) {
    const chunkType = reader.read(4);
    const data = reader.take(reader.read(4));
    if (chunkType !== 0x4d54726b) continue;
    if (rawTracks.length === trackCount) throw new Error('MIDI 数据损坏：音轨数量与文件头不符');
    rawTracks.push(parseTrack(new MidiReader(data), tempos, meters));
  }
  if (rawTracks.length !== trackCount) throw new Error('MIDI 数据损坏：音轨数量与文件头不符');

  const segments = makeTiming(tempos, division);
  const secondsAt = (tick: number) => {
    const segment = timingAt(segments, tick);
    return segment.seconds + (tick - segment.tick) * segment.secondsPerTick;
  };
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
      tracks.push(makeTrack(raw, index, group, notes, groups.size > 1, secondsAt));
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

function pitchedVoice(pitch: number, program: number): (time: number) => number {
  const omega = TAU * 440 * 2 ** ((pitch - 69) / 12);
  if (program >= 32 && program <= 39) {
    return time => (Math.sin(omega * time) + 0.22 * Math.sin(2 * omega * time)) * Math.exp(-time * 0.8);
  }
  if ((program >= 24 && program <= 31) || (program >= 104 && program <= 111)) {
    return time => (Math.sin(omega * time) + 0.35 * Math.sin(3 * omega * time) * Math.exp(-time * 14)) * Math.exp(-time * 5);
  }
  if (program >= 80 && program <= 103) {
    return time => 0.63 * Math.sin(omega * time) + 0.22 * Math.sin(2 * omega * time) + 0.15 * Math.sin(omega * 1.006 * time);
  }
  return time => (Math.sin(omega * time) + 0.21 * Math.sin(2 * omega * time)
    + 0.24 * Math.sin(omega * 2.998 * time) * Math.exp(-time * 12)) * Math.exp(-time * 1.4);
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
  return {
    length: snare ? 0.16 : open ? 0.28 : 0.075,
    signal: time => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 0x8000_0000 - 1;
      const tone = snare ? 0.74 * noise + 0.26 * Math.sin(TAU * 175 * time) : (noise - previousNoise) * 0.55;
      previousNoise = noise;
      return tone * Math.exp(-time * (snare ? 28 : open ? 19 : 62));
    },
  };
}

export async function buildMidiSongBundle(
  midi: MidiImportResult, selectedTrackId: string, audioCtx: AudioContext, onProgress?: (pct: number) => void,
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
      const noteGain = level * note.velocity / 127;
      const leftGain = noteGain * Math.sqrt((1 - pan) / 2);
      const rightGain = noteGain * Math.sqrt((1 + pan) / 2);
      const voice = track.isPercussion
        ? drumVoice(note.midi, Math.round(note.start_s * rate) + note.midi)
        : { length: note.end_s - note.start_s + 0.025, signal: pitchedVoice(note.midi, notePrograms.get(note) ?? track.program ?? 0) };
      const first = Math.round(note.start_s * rate);
      const length = Math.min(left.length - first, Math.ceil(voice.length * rate));
      for (let i = 0; i < length; i++) {
        const time = i / rate;
        const envelope = Math.min(1, (time + 1 / rate) / 0.003, (voice.length - time) / 0.025);
        const sample = voice.signal(time) * envelope;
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
  const frameLength = Math.max(1, Math.round(rate * 0.125));
  let frames = 0;
  for (let first = 0; first < left.length; first += frameLength) {
    const end = Math.min(first + frameLength, left.length);
    let power = 0;
    for (let i = first; i < end; i++) {
      left[i] = Math.tanh(left[i]);
      right[i] = Math.tanh(right[i]);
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
    noteflow: {
      title: midi.title, notes: selectedTrack.notes, uncertain: [],
      beat: { bpm: midi.bpm, first_beat_s: midi.firstBeat_s, reliable: true },
    },
  });
  onProgress?.(100);
  return { title: level.title, sourceMode: 'midi', audioBuffer, level };
}

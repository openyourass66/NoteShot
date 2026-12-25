import { describe, expect, it } from 'vitest';
import { buildMidiSongBundle, parseMidiFile } from '../src/audio/midiImport';
import { getBundleRecordKey } from '../src/game/records';

type Event = number[];

const endOfTrack = [0, 0xff, 0x2f, 0];

function vlq(value: number): number[] {
  const bytes = [value & 0x7f];
  for (let rest = value >>> 7; rest; rest >>>= 7) bytes.unshift((rest & 0x7f) | 0x80);
  return bytes;
}

function event(delta: number, ...data: number[]): Event {
  return [...vlq(delta), ...data];
}

function textMeta(type: number, text: string): Event {
  const bytes = new TextEncoder().encode(text);
  return event(0, 0xff, type, ...vlq(bytes.length), ...bytes);
}

function tempo(delta: number, microsecondsPerBeat: number): Event {
  return event(delta, 0xff, 0x51, 3, microsecondsPerBeat >>> 16, (microsecondsPerBeat >>> 8) & 0xff, microsecondsPerBeat & 0xff);
}

function smf(format: number, tracks: Event[][], division = 480): ArrayBuffer {
  const bytes = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, format, tracks.length >>> 8, tracks.length & 0xff, division >>> 8, division & 0xff];
  for (const track of tracks) {
    const data = track.flat();
    const length = data.length;
    bytes.push(0x4d, 0x54, 0x72, 0x6b, length >>> 24, (length >>> 16) & 0xff, (length >>> 8) & 0xff, length & 0xff, ...data);
  }
  return new Uint8Array(bytes).buffer;
}

function multiTrackFile(): ArrayBuffer {
  return smf(1, [
    [textMeta(0x03, '   测试曲   '), tempo(0, 500_000), event(0, 0xff, 0x58, 4, 3, 2, 24, 8),
      tempo(480, 1_000_000), tempo(480, 250_000), endOfTrack],
    [textMeta(0x03, 'Bass'), event(0, 0xc1, 33), event(0, 0x91, 40, 90), event(720, 0x81, 40, 0), endOfTrack],
    [textMeta(0x03, '右手'), textMeta(0x04, 'Electric Piano'), event(0, 0xc0, 4),
      event(0, 0x90, 67, 106), event(240, 0x99, 36, 110), event(60, 0x89, 36, 0),
      event(420, 0x80, 67, 0), event(0, 0x90, 71, 100), event(480, 71, 0), endOfTrack],
  ]);
}

function mockAudioContext(): AudioContext {
  return {
    sampleRate: 8_000,
    createBuffer(count: number, length: number, sampleRate: number) {
      const channels = Array.from({ length: count }, () => new Float32Array(length));
      return { length, sampleRate, duration: length / sampleRate, numberOfChannels: count, getChannelData: (i: number) => channels[i] };
    },
  } as AudioContext;
}

describe('Standard MIDI File import', () => {
  it('splits format 0 by channel and handles running status, SysEx, and zero-velocity note-offs', () => {
    const midi = parseMidiFile(smf(0, [[
      event(0, 0xf0, 3, 0x7d, 0, 0xf7), event(0, 0xf7, 2, 0, 0xf7),
      event(0, 0xc0, 26), event(0, 0x90, 60, 100), event(120, 60, 0),
      event(0, 0x91, 65, 90), event(120, 0x81, 65, 0),
      event(0, 0x99, 38, 112), event(120, 38, 0), endOfTrack,
    ]]), '  Channel Split.MIDI  ');
    expect(midi.title).toBe('Channel Split');
    expect(midi.bpm).toBe(120);
    expect(midi.firstBeat_s).toBe(0);
    expect(midi.duration_s).toBeCloseTo(0.375);
    expect(midi.tracks).toHaveLength(3);
    expect(midi.tracks[0]).toMatchObject({ index: 0, program: 26, minMidi: 60, maxMidi: 60, noteCount: 1 });
    expect(midi.tracks[1].notes[0]).toMatchObject({ midi: 65, velocity: 90, start_s: 0.125, end_s: 0.25 });
    expect(midi.drumNotes).toEqual(midi.tracks[2].notes);
    expect(midi.drumNotes[0]).toMatchObject({ midi: 38, velocity: 112 });
  });

  it('merges format 1 tempo changes, separates mixed percussion, and favors the melody', () => {
    const midi = parseMidiFile(multiTrackFile(), 'filename.mid');
    expect(midi.title).toBe('测试曲');
    expect(midi.duration_s).toBeCloseTo(1.625);
    expect(midi.tracks).toHaveLength(3);
    const lead = midi.tracks.find(track => track.id === midi.defaultTrackId);
    expect(lead).toMatchObject({
      index: 2, instrumentName: 'Electric Piano', program: 4, isPercussion: false, minMidi: 67, maxMidi: 71, noteCount: 2,
    });
    expect(lead?.notes).toMatchObject([
      { start_s: 0, end_s: 1, midi: 67 },
      { start_s: 1, end_s: 1.625, midi: 71 },
    ]);
    expect(midi.tracks.find(track => track.isPercussion)?.index).toBe(2);
    expect(midi.drumNotes[0]).toMatchObject({ midi: 36, start_s: 0.25, end_s: 0.3125 });
  });

  it('falls back to the first percussion track and respects SMPTE timing', () => {
    const midi = parseMidiFile(smf(1, [
      [event(0, 0x99, 36, 100), event(500, 36, 0), endOfTrack],
      [event(0, 0x99, 42, 90), event(250, 42, 0), endOfTrack],
    ], 0xe728));
    expect(midi.title).toBe('MIDI 曲目');
    expect(midi.defaultTrackId).toBe(midi.tracks[0].id);
    expect(midi.duration_s).toBeCloseTo(0.5);
    expect(midi.tracks[1].notes[0].end_s).toBeCloseTo(0.25);
  });

  it('reports invalid headers, truncated chunks and events, and tracks without usable notes', () => {
    expect(() => parseMidiFile(new ArrayBuffer(0))).toThrow(/MIDI 文件头/);
    expect(() => parseMidiFile(multiTrackFile().slice(0, -1))).toThrow(/数据损坏.*截断/);
    expect(() => parseMidiFile(smf(0, [[event(0, 0x90, 60), endOfTrack]]))).toThrow(/数据损坏/);
    expect(() => parseMidiFile(smf(0, [[event(0, 60, 90), endOfTrack]]))).toThrow(/运行状态/);
    expect(() => parseMidiFile(smf(0, [[endOfTrack]]))).toThrow(/没有有效音符/);
  });
});

describe('MIDI song bundle', () => {
  it('renders stereo accompaniment and drums, uses default melody targets, and creates a MIDI record key', async () => {
    const midi = parseMidiFile(multiTrackFile());
    const progress: number[] = [];
    const bundle = await buildMidiSongBundle(midi, 'missing-track', mockAudioContext(), value => progress.push(value));
    const { audioBuffer, level } = bundle;
    expect(bundle).toMatchObject({ title: '测试曲', sourceMode: 'midi' });
    expect(audioBuffer.numberOfChannels).toBe(2);
    expect(level.duration).toBe(audioBuffer.duration);
    expect(level.duration).toBeGreaterThan(midi.duration_s);
    expect(level).toMatchObject({ sourceMode: 'midi', bpm: 120 });
    expect(level.targets.filter(target => target.source === 'melody')).toMatchObject([
      { midiPitch: 67, beatTime: 0 }, { midiPitch: 71, beatTime: 1 },
    ]);
    expect(level.targets.every(target => target.spawnTime <= target.beatTime && target.endTime >= target.beatTime)).toBe(true);

    const left = audioBuffer.getChannelData(0);
    const right = audioBuffer.getChannelData(1);
    expect(left.some((sample, i) => sample !== right[i])).toBe(true);
    expect(left.every(sample => Number.isFinite(sample) && Math.abs(sample) < 1)).toBe(true);
    const withoutDrums = { ...midi, tracks: midi.tracks.filter(track => !track.isPercussion), drumNotes: [] };
    const drumsMuted = await buildMidiSongBundle(withoutDrums, midi.defaultTrackId, mockAudioContext());
    const dry = drumsMuted.audioBuffer.getChannelData(0);
    expect(left.slice(0, 2_000)).toEqual(dry.slice(0, 2_000));
    expect(left.slice(2_000, 2_800).some((sample, i) => sample !== dry[2_000 + i])).toBe(true);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(100);
    expect(progress.every((value, i) => i === 0 || value >= progress[i - 1])).toBe(true);
    expect(getBundleRecordKey(bundle)).toBe('midi:测试曲:2');
  });

  it('uses the requested track for level targets when it exists', async () => {
    const midi = parseMidiFile(multiTrackFile());
    const bass = midi.tracks.find(track => track.name === 'Bass')!;
    const bundle = await buildMidiSongBundle(midi, bass.id, mockAudioContext());
    expect(bundle.level.targets.filter(target => target.source === 'melody')).toMatchObject([{ midiPitch: 40 }]);
  });

  it('uses tempo-aware beat accents without a percussion track', async () => {
    const midi = parseMidiFile(smf(1, [
      [event(0, 0xff, 0x58, 4, 3, 2, 24, 8), tempo(480, 1_000_000), endOfTrack],
      [event(0, 0x90, 67, 110), event(120, 67, 0), event(2_760, 0x90, 71, 110),
        event(240, 71, 0), endOfTrack],
    ]));
    const bundle = await buildMidiSongBundle(midi, midi.defaultTrackId, mockAudioContext());
    expect(bundle.level.targets.filter(target => target.source === 'drum')).toContainEqual(
      expect.objectContaining({ beatTime: 2.5, isAccent: true }),
    );
  });
});

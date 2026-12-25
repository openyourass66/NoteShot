import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { analyzeAudioBuffer, analyzePcmData, type AudioAnalysisData } from '../src/audio/analyzer';
import { BUILTIN_TRACKS, generateBuiltinTrack } from '../src/audio/builtinTracks';
import { getGmInstrumentName } from '../src/audio/gmInstruments';
import {
  getNoteFlowChartOptions, isNoteFlowPolyphonic, isPolyphonicNotes, parseNoteFlowArchive,
  parseNoteFlowJson, resolveNoteFlowSelection,
} from '../src/audio/noteflowImport';
import { SoundEngine } from '../src/game/soundEngine';
import { generateLevel } from '../src/level/generator';
import type { GameSettings, LevelData, LevelTarget, NoteFlowImportResult, NoteFlowNote } from '../src/types';

const beat = { bpm: 124, first_beat_s: 0.32, reliable: true };
const earlyNote = { id: 7, start_s: 0.5, end_s: 0.8, midi: 64, strength: null };
const laterNote = { id: 'later', start_s: 1, end_s: 1.4, midi: 69, strength: 0.8, velocity: 143 };
const uncertain = [{ start_s: 0.6, end_s: 0.74, reason: '弱起音' }];

function zipProject(
  project: object,
  audio: Record<string, Uint8Array> = { 'audio/original.wav': Uint8Array.of(4, 5, 6) },
): ArrayBuffer {
  return zipSync({ 'project.json': strToU8(JSON.stringify(project)), ...audio }).slice().buffer;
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

function addKick(samples: Float32Array, rate: number, onset: number, gain = 0.75) {
  const first = Math.round(onset * rate);
  for (let index = 0; index < rate * 0.09; index++) {
    const time = index / rate;
    samples[first + index] += Math.sin(2 * Math.PI * 85 * time) * Math.exp(-time * 39) * gain;
  }
}

function addSnare(samples: Float32Array, rate: number, onset: number) {
  const first = Math.round(onset * rate);
  let state = 42;
  for (let index = 0; index < rate * 0.05; index++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const noise = state / 2 ** 31 - 1;
    samples[first + index] += 0.27 * noise * Math.exp(-65 * index / rate);
  }
}

it.each([8000, 44100, 48000])('在 %i Hz 检出交替底鼓和军鼓并恢复节拍相位', rate => {
  const samples = new Float32Array(rate * 8);
  const firstBeat = 0.18;
  for (let index = 0; index < 16; index++) {
    const time = firstBeat + index * 0.5;
    if (index % 2 === 0) addKick(samples, rate, time);
    else addSnare(samples, rate, time);
  }
  const analysis = analyzePcmData(samples, rate);
  expect(analysis.drumOnsets).toHaveLength(16);
  for (const [index, hit] of analysis.drumOnsets.entries()) {
    expect(Math.abs(hit.time - (firstBeat + index * 0.5))).toBeLessThan(0.02);
    expect(index % 2 === 0 ? ['low'] : ['mid', 'high']).toContain(hit.band);
  }
  expect(analysis.bpm).toBeCloseTo(120, 0);
  expect(Math.abs(analysis.firstBeat! - firstBeat)).toBeLessThan(0.02);
  expect(analysis.beatReliable).toBe(true);
});

it('识别 166⅔ BPM 快拍并保留一位小数', () => {
  const rate = 8000;
  const samples = new Float32Array(rate * 12);
  for (let index = 0; index < 33; index++) addKick(samples, rate, 0.12 + index * 0.36);
  const analysis = analyzePcmData(samples, rate);
  expect(analysis.bpm).toBe(166.7);
  expect(Math.abs(analysis.firstBeat! - 0.12)).toBeLessThan(0.015);
  expect(analysis.beatReliable).toBe(true);
});

it('相邻鼓点替换不会延长合并窗口', () => {
  const rate = 8000;
  const samples = new Float32Array(rate);
  for (let index = 0; index < 3; index++) addKick(samples, rate, 0.2 + index * 0.09, (index + 1) * 0.25);
  const { drumOnsets } = analyzePcmData(samples, rate);
  expect(drumOnsets).toHaveLength(2);
  expect(Math.abs(drumOnsets[1].time - 0.38)).toBeLessThan(0.009);
});

it.each([false, true])('NSDF 接受最小 lag 的峰并在无可靠音高后重新锁定 (%s)', withNoise => {
  const rate = 8000;
  const samples = new Float32Array(rate / 2);
  for (let index = 0; index < samples.length; index++) {
    const frequency = index < rate / 8 ? 220 : index >= rate * 3 / 8 ? 1850 : 0;
    samples[index] = 0.2 * Math.sin(2 * Math.PI * frequency * index / rate);
  }
  if (withNoise) addSnare(samples, rate, 0.29);
  const { melodyContour } = analyzePcmData(samples, rate);
  expect(melodyContour[0].midiPitch).toBe(57);
  expect(melodyContour[2].clarity).toBeLessThan(0.35);
  if (withNoise) expect(melodyContour[2].energy).toBeGreaterThan(0.001);
  expect(melodyContour.at(-1)?.midiPitch).toBe(94);
  expect(melodyContour.at(-1)?.clarity).toBeGreaterThan(0.42);
});

it('NSDF 在相邻清晰帧直接识别八度跳进', () => {
  const rate = 8000;
  const frameSize = rate / 8;
  const frequencies = [220, 440, 220, 880];
  const samples = Float32Array.from({ length: frameSize * frequencies.length }, (_, i) => {
    const frequency = frequencies[Math.floor(i / frameSize)];
    return 0.2 * Math.sin(2 * Math.PI * frequency * i / rate);
  });
  const { melodyContour } = analyzePcmData(samples, rate);
  expect(melodyContour.map(frame => frame.midiPitch)).toEqual([57, 69, 57, 81]);
  expect(melodyContour.every(frame => (frame.clarity ?? 0) >= 0.42)).toBe(true);
});

it('自动预览按伴奏时钟调度基频并在暂停时取消排队的击中音', () => {
  const makeNode = () => ({
    connect: vi.fn((destination: unknown) => destination),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
  });
  const makeOscillator = () => ({
    ...makeNode(), frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
  });
  const oscillators: ReturnType<typeof makeOscillator>[] = [];
  let currentTime = 5;
  const audioCtx = {
    get currentTime() { return currentTime; },
    state: 'running',
    outputLatency: 0.08,
    destination: makeNode(),
    createGain: () => ({
      ...makeNode(),
      gain: {
        value: 0, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(),
      },
    }),
    createDynamicsCompressor: () => ({ ...makeNode(), threshold: { value: 0 }, ratio: { value: 0 } }),
    createBufferSource: makeNode,
    createOscillator() {
      const oscillator = makeOscillator();
      oscillators.push(oscillator);
      return oscillator;
    },
  } as unknown as AudioContext;
  const sound = new SoundEngine(audioCtx, { audioOffsetMs: 0, musicVolume: 0.7, sfxVolume: 0.9 } as GameSettings);
  sound.loadMusic(fakeAudioBuffer([new Float32Array(24_000)], 8000));
  expect(sound.getAudioTimeForMusicTime(1)).toBeNull();
  sound.startMusic(1);
  expect(sound.getSongTime()).toBeCloseTo(0.92);
  const hitTime = sound.getAudioTimeForMusicTime(1.04);
  expect(hitTime).toBeCloseTo(5.04);
  sound.playMelodyHit(69, 'crit_perfect', 0.8, 0.2, true, hitTime!);
  expect(oscillators.map(node => node.frequency.setValueAtTime.mock.calls)).toEqual([[[440, hitTime]], [[880, hitTime]]]);
  for (const oscillator of oscillators) expect(oscillator.start).toHaveBeenCalledWith(hitTime);

  currentTime = 5.02;
  sound.pauseMusic();
  expect(sound.getAudioTimeForMusicTime(1.04)).toBeNull();
  for (const oscillator of oscillators) expect(oscillator.stop).toHaveBeenLastCalledWith();
  currentTime = 8;
  sound.resumeMusic();
  expect(sound.getAudioTimeForMusicTime(1.04)).toBeCloseTo(8.02);
  sound.playDrumHit('good', 0.8, false, 7);
  for (const oscillator of oscillators.slice(2)) expect(oscillator.start).toHaveBeenCalledWith(8);
  sound.seekMusic(2, true);
  for (const oscillator of oscillators.slice(2)) expect(oscillator.stop).toHaveBeenLastCalledWith();
  expect(sound.getAudioTimeForMusicTime(2.03)).toBeCloseTo(8.03);
  sound.dispose();
});

function makeAnalysis(duration: number, drumTimes: number[] = [], bpm = 120): AudioAnalysisData {
  return {
    duration, bpm, rmsTimeline: [], melodyContour: [],
    drumOnsets: drumTimes.map(time => ({ time, strength: 0.75 })),
  };
}

function note(start_s: number, end_s: number, midi: number, velocity = 90): NoteFlowNote {
  return { id: `note-${start_s}-${midi}`, start_s, end_s, midi, velocity, strength: null };
}

function imported(analysis: AudioAnalysisData, notes: NoteFlowNote[],
  metadata: Partial<Pick<NoteFlowImportResult, 'beat' | 'uncertain'>> = {}) {
  return generateLevel({
    title: '旋律', sourceMode: 'noteflow_hybrid', analysis,
    noteflow: { title: '旋律', notes, uncertain: [], ...metadata },
  });
}

type Aim = Pick<LevelTarget, 'yaw' | 'pitch'>;

it.each([undefined, { ...beat, reliable: false }])('NoteFlow 回退到可靠的音频节拍 (%j)', importedBeat => {
  const analysis = { ...makeAnalysis(10, [2.37, 3.12], 120), firstBeat: 0.10, beatReliable: true };
  const notes = [note(0.5, 0.8, 64), note(4.5, 4.8, 72)];
  const level = imported(analysis, notes, { beat: importedBeat });
  expectPlayable(level);
  expect(level.bpm).toBe(120);
  expect(level.sections.map(section => section.start)).toEqual([0, 0.10, 4.10, 8.10]);
  expect(level.targets.filter(target => target.source === 'drum').map(target => target.beatTime))
    .toEqual([2.35, 3.10]);
  expect(level.targets.filter(target => target.source === 'melody').map(target => [target.beatTime, target.midiPitch]))
    .toEqual(notes.map(({ start_s, midi }) => [start_s, midi]));
});

it('auto 过滤低清晰度轮廓并保留与旋律同起的鼓点', () => {
  const analysis = makeAnalysis(3, [1.02]);
  analysis.melodyContour = [
    { time: 0.5625, midiPitch: 60, energy: 0.2, clarity: 0.41 },
    { time: 1.0625, midiPitch: 64, energy: 0.2, clarity: 0.9 },
    { time: 1.5625, midiPitch: 67, energy: 0.2, clarity: 0.9 },
  ];
  const level = generateLevel({ title: '鼓点优先', sourceMode: 'auto', analysis });
  expectPlayable(level);
  expect(level.targets.map(target => [target.beatTime, target.source])).toEqual([[1.02, 'drum'], [1.5, 'melody']]);
});

it.each([
  [[68, 68, 69, 69, 68], [0.44, 0.51, 0.94, 0.96, 0.50]],
  [[68, 69, 69, 69, 68], []],
])('auto 根据音符内有效帧的中位音高生成旋律靶', (pitches, clarity) => {
  const analysis = makeAnalysis(1);
  analysis.melodyContour = pitches.map((midiPitch, i) => ({
    time: 0.0625 + i * 0.125, midiPitch, energy: 0.2, clarity: clarity[i],
  }));
  const level = generateLevel({ title: '旋律轮廓', sourceMode: 'auto', analysis });
  expect(level.targets.filter(target => target.source === 'melody'))
    .toMatchObject([{ beatTime: 0, midiPitch: 69, noteDuration: 0.625 }]);
});

function expectInView(point: Aim) {
  expect(point.yaw).toBeGreaterThanOrEqual(-0.50);
  expect(point.yaw).toBeLessThanOrEqual(0.50);
  expect(point.pitch).toBeGreaterThanOrEqual(-0.22);
  expect(point.pitch).toBeLessThanOrEqual(0.26);
}

function distance(a: Aim, b: Aim) {
  return Math.hypot(a.yaw - b.yaw, a.pitch - b.pitch);
}

function expectPlayable(level: LevelData) {
  expect(level.sections[0].start).toBe(0);
  expect(level.sections.at(-1)?.end).toBe(level.duration);
  for (const [index, section] of level.sections.entries()) {
    if (index > 0) expect(section.start).toBe(level.sections[index - 1].end);
    expect(section.end).toBeGreaterThan(section.start);
  }

  const lead = Math.min(1.25, Math.max(0.90, 60 / level.bpm * 2.1));
  for (const [index, target] of level.targets.entries()) {
    expect(target.type).toBe('tap');
    expect(['melody', 'drum']).toContain(target.source);
    expect(target).not.toHaveProperty('path');
    expect(target).not.toHaveProperty('clusterGroup');
    expect(target.beatTime).toBeGreaterThanOrEqual(0);
    expect(target.beatTime).toBeLessThan(level.duration);
    expect(target.endTime).toBe(Math.min(level.duration, target.beatTime + 0.34));
    expect(target.spawnTime).toBe(Math.max(0, target.beatTime - lead));
    expect(target.noteDuration).toBeGreaterThanOrEqual(0.08);
    if (target.source === 'drum') expect(target.noteDuration).toBe(0.12);
    expect(typeof target.isAccent).toBe('boolean');
    expect(target.velocity).toBeGreaterThanOrEqual(0);
    expect(target.velocity).toBeLessThanOrEqual(1);
    expectInView(target);

    const next = level.targets[index + 1];
    if (!next) {
      expect(target.nextTargetId).toBeUndefined();
      continue;
    }
    const elapsed = next.beatTime - target.beatTime;
    expect(elapsed).toBeGreaterThanOrEqual(0.11 - 1e-9);
    expect(distance(target, next)).toBeLessThanOrEqual(2.2 * elapsed + 1e-9);
    expect(target.nextTargetId).toBe(elapsed <= 1.1 + 1e-9 ? next.id : undefined);
    if (target.isRun && next.isRun && elapsed <= 0.30 + 1e-9) {
      expect(distance(target, next)).toBeGreaterThanOrEqual(0.085);
      expect(distance(target, next)).toBeLessThanOrEqual(0.145);
    }
  }
}

describe('NoteFlow JSON', () => {
  it('保留 v3 乐器和分析字段，并优先使用手动校准的节拍', () => {
    const analysis_options = {
      target: 'instrument', source: 'native-10', mode: 'polyphonic', engine: 'multi', pitch_min: 0, pitch_max: 100,
    };
    const settings = { bpm: 132, first_beat_s: 0.16 };
    const project = {
      name: '多轨演奏.M4A', notes: [{ ...earlyNote, program: 0 }, { ...laterNote, program: 127 }],
      analysis_options, settings, beat, selected_track: 'native-10', instrument: '钢琴',
    };
    const result = parseNoteFlowJson(JSON.stringify(project), '备用标题');
    expect(result).toMatchObject({
      title: '多轨演奏', analysisOptions: analysis_options, selectedTrack: 'native-10', instrument: '钢琴',
      beat: { ...settings, reliable: true }, notes: [{ program: 0 }, { program: 127 }],
    });
    expect(parseNoteFlowJson(JSON.stringify({ ...project, beat: null })).beat).toEqual(result.beat);
    const detected = { ...settings, reliable: false };
    expect(parseNoteFlowJson(JSON.stringify({ ...project, beat: detected })).beat).toEqual(detected);
    expect(parseNoteFlowJson(JSON.stringify({ ...project, media: { name: '媒体.wav' } })).title).toBe('媒体.wav');
    expect(parseNoteFlowArchive(zipProject(project), '重命名.noteflow').title).toBe('重命名');
    expect(parseNoteFlowArchive(zipProject(project), '.noteflow').title).toBe('多轨演奏');
  });

  it('省略为空或无效的可选字段', () => {
    const result = parseNoteFlowJson(JSON.stringify({
      notes: [{ ...earlyNote, program: null }],
      analysis_options: { target: false, mode: 'mixed', engine: '', source: ' ', pitch_min: -1, pitch_max: 128 },
      selected_track: null, instrument: ' ', beat, settings: { bpm: 0, first_beat_s: '0' },
    }));
    expect(result).toEqual({
      title: 'NoteFlow 曲目', notes: [{ ...earlyNote, id: '7', velocity: 90 }], beat, uncertain: [],
    });
  });

  it.each([-1, 128, 4.5, '40'])('拒绝无效的乐器编号 %j', program => {
    expect(() => parseNoteFlowJson(JSON.stringify({ notes: [{ ...earlyNote, program }] })))
      .toThrow(/第 1 个音符的乐器编号/);
  });

  it('接受 UTF-8 文本和 BOM，按起音排序并规范化字段', () => {
    const text = JSON.stringify({
      media: { name: '旋律.wav', duration_s: 7 },
      notes: [laterNote, earlyNote],
      beat,
      uncertain,
    });
    expect(parseNoteFlowJson(`\uFEFF${text}`)).toEqual({
      title: '旋律.wav',
      duration_s: 7,
      notes: [{ ...earlyNote, id: '7', velocity: 90 }, { ...laterNote, velocity: 127 }],
      beat,
      uncertain,
    });
    const minimal = parseNoteFlowJson(JSON.stringify({ notes: [{ start_s: 0, end_s: 1, midi: 60 }] }), '备用标题');
    expect(minimal.title).toBe('备用标题');
    expect(minimal.notes[0]).toMatchObject({ strength: null, velocity: 90 });
    expect(minimal.uncertain).toEqual([]);
  });

  it('与压缩包一致，优先采用非空 edited_notes', () => {
    const project = { notes: [earlyNote], edited_notes: [laterNote] };
    const parsed = parseNoteFlowJson(JSON.stringify(project));
    expect(parsed.notes).toEqual(parseNoteFlowArchive(zipProject(project), '??.noteflow').notes);
    expect(parsed.notes).toEqual([{ ...laterNote, velocity: 127 }]);
    expect(parseNoteFlowJson(JSON.stringify({ edited_notes: [laterNote] })).notes).toEqual(parsed.notes);
    for (const edited_notes of [[], null, {}]) {
      expect(parseNoteFlowJson(JSON.stringify({ ...project, edited_notes })).notes[0].midi).toBe(earlyNote.midi);
    }
  });

  it.each([
    ['{', /格式无效/],
    ['null', /项目对象/],
    ['{}', /缺少有效音符/],
    ['{"notes":[]}', /缺少有效音符/],
    ['{"notes":[{"end_s":1,"midi":60}]}', /第 1 个音符/],
    ['{"notes":[{"start_s":1,"end_s":1,"midi":60}]}', /第 1 个音符/],
    ['{"notes":[{"start_s":0,"end_s":1,"midi":128}]}', /第 1 个音符/],
    ['{"notes":[{"start_s":0,"end_s":1,"midi":60,"strength":"强"}]}', /第 1 个音符/],
  ])('为非法输入 %s 报中文错误', (input, error) => {
    expect(() => parseNoteFlowJson(input)).toThrow(error);
  });
});

describe('NoteFlow 压缩包', () => {
  it.each(['native-2', 'native-10'])('从 %s 读取原生音轨并检查 CRC', source => {
    const path = `audio/${source}.wav`;
    const native = Uint8Array.of(218, 219, 220);
    const original = Uint8Array.of(1, 2);
    const drums = Uint8Array.of(3, 4);
    const project = { notes: [earlyNote], analysis_options: { source } };
    const archive = zipSync({
      'project.json': strToU8(JSON.stringify(project)),
      'audio/original.wav': original, [path]: native, 'audio/drums.wav': drums,
    }, { level: 0 }).slice();
    const result = parseNoteFlowArchive(archive.buffer, '原生音轨.noteflow');
    expect(result.audioSourceTrack).toBe(source);
    expect(new Uint8Array(result.originalAudioBytes!)).toEqual(native);
    expect(new Uint8Array(result.drumsAudioBytes!)).toEqual(drums);
    const nativeOffset = archive.findIndex((_, i) => native.every((byte, j) => byte === archive[i + j]));
    expect(nativeOffset).toBeGreaterThan(0);
    archive[nativeOffset] ^= 1;
    expect(() => parseNoteFlowArchive(archive.buffer, '坏音轨.noteflow')).toThrow(/压缩包损坏/);
    const fallback = parseNoteFlowArchive(zipProject(project, { 'audio/original.wav': original }), '回退.noteflow');
    expect(fallback).not.toHaveProperty('audioSourceTrack');
    expect(new Uint8Array(fallback.originalAudioBytes!)).toEqual(original);
    expect(parseNoteFlowArchive(zipProject(project, { [path]: native }), '仅原生音轨.noteflow').audioSourceTrack)
      .toBe(source);
  });

  it('读取项目内容前校验 project.json 和 ZIP 目录', () => {
    const archive = zipProject({ notes: [earlyNote], analysis_options: { source: 'native-2' } });
    const view = new DataView(archive);
    const end = archive.byteLength - 22;
    const directory = view.getUint32(end + 16, true);
    const projectCrc = view.getUint32(directory + 16, true);
    view.setUint32(directory + 16, projectCrc ^ 1, true);
    expect(() => parseNoteFlowArchive(archive, '项目损坏.noteflow')).toThrow(/压缩包损坏/);
    view.setUint32(directory + 16, projectCrc, true);
    view.setUint16(end + 10, view.getUint16(end + 10, true) - 1, true);
    expect(() => parseNoteFlowArchive(archive, '目录损坏.noteflow')).toThrow(/压缩包损坏/);
  });

  it('优先采用编辑后的音符，提取独立的双音频缓冲区', () => {
    const original = Uint8Array.of(11, 22, 33, 44);
    const drums = Uint8Array.of(42, 43, 44);
    const archive = zipProject(
      { notes: [laterNote], edited_notes: [earlyNote], beat, uncertain },
      { 'audio/original.wav': original, 'audio/drums.wav': drums },
    );
    const parsed = parseNoteFlowArchive(archive, '编辑项目.noteflow');
    expect(parsed.title).toBe('编辑项目');
    expect(parsed.beat).toEqual(beat);
    expect(parsed.uncertain).toEqual(uncertain);
    expect(parsed.notes).toEqual([{ ...earlyNote, id: '7', velocity: 90 }]);
    expect(parsed.originalAudioBytes).not.toBe(parsed.drumsAudioBytes);
    expect(parsed.originalAudioBytes).not.toBe(archive);
    expect(parsed.originalAudioBytes?.byteLength).toBe(original.length);
    expect(parsed.drumsAudioBytes?.byteLength).toBe(drums.length);
    expect(new Uint8Array(parsed.originalAudioBytes!)).toEqual(original);
    expect(new Uint8Array(parsed.drumsAudioBytes!)).toEqual(drums);
  });

  it('编辑音符为空时采用原始音符，允许缺少鼓轨', () => {
    const parsed = parseNoteFlowArchive(zipProject({ notes: [earlyNote], edited_notes: [] }), '原版.noteflow');
    expect(parsed.notes[0].midi).toBe(64);
    expect(parsed.drumsAudioBytes).toBeUndefined();
  });

  it('为损坏压缩包、缺少成员和空音符报中文错误', () => {
    expect(() => parseNoteFlowArchive(new ArrayBuffer(6), '坏包.noteflow')).toThrow(/压缩包损坏/);
    const noProject = zipSync({ 'audio/original.wav': Uint8Array.of(1) }).slice().buffer;
    expect(() => parseNoteFlowArchive(noProject, '无项目.noteflow')).toThrow(/缺少 project\.json/);
    expect(() => parseNoteFlowArchive(zipProject({ notes: [earlyNote] }, {}), '无音频.noteflow'))
      .toThrow(/缺少 audio\/original\.wav/);
    expect(() => parseNoteFlowArchive(zipProject({ notes: [] }), '无音符.noteflow')).toThrow(/缺少有效音符/);
  });

  it('检测仍可解压的音频字节损坏', () => {
    const original = Uint8Array.of(211, 212, 213, 214);
    const archive = zipSync({
      'project.json': strToU8(JSON.stringify({ notes: [earlyNote] })),
      'audio/original.wav': original,
    }, { level: 0 }).slice();
    const audioOffset = archive.findIndex((_, index) =>
      original.every((value, offset) => archive[index + offset] === value));
    expect(audioOffset).toBeGreaterThan(0);
    archive[audioOffset] ^= 1;
    expect(() => parseNoteFlowArchive(archive.buffer, '损坏音频.noteflow')).toThrow(/压缩包损坏/);
  });
});

describe('NoteFlow 复调谱面', () => {
  const project = (notes: NoteFlowNote[]): NoteFlowImportResult => ({ title: '复调', notes, uncertain: [] });

  it('单声部无需选择，同乐器持续重叠时提供两种自动谱面', () => {
    const single = project([note(0, 0.2, 70), note(0.2, 0.4, 72)]);
    expect(getNoteFlowChartOptions(single)).toEqual([]);
    expect(resolveNoteFlowSelection(single)).toEqual({ notes: single.notes, chartMode: 'melody' });
    const notes = [note(0.75, 0.95, 76), note(0, 1, 52), ...single.notes].map(n => ({ ...n, program: 0 }));
    expect(isPolyphonicNotes(notes)).toBe(true);
    const sparse = [...notes, ...Array.from({ length: 9 }, (_, i) => note(2 + i, 2.2 + i, 65))];
    expect(isPolyphonicNotes(sparse)).toBe(false);
    expect(isNoteFlowPolyphonic({ ...single, analysisOptions: { mode: 'polyphonic' } })).toBe(true);
    expect(getNoteFlowChartOptions(project(notes))).toEqual([
      { id: 'auto:melody', label: '智能主旋律（推荐）', kind: 'melody', mode: 'melody', noteCount: 4, minMidi: 52, maxMidi: 76 },
      { id: 'auto:full', label: '完整复调节拍（高密度）', kind: 'full', mode: 'full', noteCount: 4, minMidi: 52, maxMidi: 76 },
    ]);
  });

  it('优先列出旋律音区内的乐器，并可切换到独立声部或完整节拍', () => {
    const flute = { ...note(1, 1.2, 76), program: 73 };
    const bass = { ...note(0, 0.2, 43), program: 33 };
    const violin = { ...note(0.5, 0.7, 98), program: 40 };
    const effect = { ...note(0.75, 0.95, 72), program: 122 };
    const multi = project([bass, violin, effect, flute, note(1.25, 1.45, 75)]);
    const options = getNoteFlowChartOptions(multi);
    expect(options.slice(2).map(option => option.id)).toEqual(['program:73', 'program:40', 'program:122', 'program:33']);
    expect(options[2]).toEqual({
      id: 'program:73', label: '长笛（GM 73）', kind: 'program', mode: 'melody', program: 73,
      noteCount: 1, minMidi: 76, maxMidi: 76,
    });
    expect(resolveNoteFlowSelection(multi, 'program:73'))
      .toEqual({ notes: [flute], chartMode: 'melody', activeOption: options[2] });
    expect(resolveNoteFlowSelection(multi, 'auto:full'))
      .toEqual({ notes: multi.notes, chartMode: 'full', activeOption: options[1] });
    for (const id of [undefined, 'unknown']) {
      expect(resolveNoteFlowSelection(multi, id))
        .toEqual({ notes: multi.notes, chartMode: 'melody', activeOption: options[0] });
    }
  });

  it('为完整 GM 编号提供乐器名，并处理越界和小数', () => {
    expect(Array.from({ length: 128 }, (_, program) => getGmInstrumentName(program))
      .every(name => /[\u4e00-\u9fff]/.test(name))).toBe(true);
    expect([-1, 4.9, 107, 999].map(getGmInstrumentName)).toEqual(['钢琴', '电钢琴', '古筝', '枪声']);
  });

  it.each([0.03, 0.04, 0.05])('合并错拍 %s 秒的和弦并保留重音与代表音时长', delay => {
    const notes = [note(0.4, 0.7, 50, 82), note(0.4 + delay, 0.6 + delay, 72, 82)];
    const level = generateLevel({
      title: '错拍和弦', sourceMode: 'noteflow_hybrid', analysis: makeAnalysis(2),
      noteflow: { ...project(notes), analysisOptions: { mode: 'polyphonic' } },
    });
    expectPlayable(level);
    expect(level.targets).toMatchObject([{ beatTime: 0.4, midiPitch: 72, isAccent: true }]);
    expect(level.targets[0].noteDuration).toBeCloseTo(0.2);
  });

  it('精简持续高声部下方的低音与孤立跳进，完整模式保留更多节拍', () => {
    const notes = [
      note(0.3, 1.1, 76), note(0.56, 0.68, 60), note(0.8, 0.98, 64),
      note(1.2, 1.35, 74), note(1.48, 1.61, 61), note(1.76, 1.98, 77),
      { ...note(2.4, 2.58, 38), program: 33 }, { ...note(2.7, 2.9, 73), program: 0 },
    ];
    const params = {
      title: '左右手与贝斯', sourceMode: 'noteflow_hybrid' as const, analysis: makeAnalysis(4), noteflow: project(notes),
    };
    const melody = generateLevel(params);
    const full = generateLevel({ ...params, chartMode: 'full' });
    expectPlayable(melody);
    expectPlayable(full);
    expect(melody.targets.map(target => target.midiPitch)).toEqual([76, 74, 77, 73]);
    expect(full.targets.map(target => target.midiPitch)).toEqual(notes.map(({ midi }) => midi));
    expect(full.targets.length).toBeGreaterThan(melody.targets.length);
  });

  it.each(['melody', 'full'] as const)('%s 密集事件去重后保留被合并的和弦重音', chartMode => {
    const level = generateLevel({
      title: '密集和弦', sourceMode: 'noteflow_hybrid', analysis: makeAnalysis(2), chartMode,
      noteflow: project([note(0.4, 0.49, 60, 65), note(0.4, 0.49, 64, 66), note(0.5, 0.7, 74, 90)]),
    });
    expectPlayable(level);
    expect(level.targets).toMatchObject([{ beatTime: 0.5, midiPitch: 74, isAccent: true }]);
  });
});

describe('PCM 音频分析', () => {
  it('从合成底鼓提取节拍并区分高低能量', () => {
    const rate = 8000;
    const samples = new Float32Array(rate * 6);
    for (let i = 0; i < samples.length; i++) {
      const time = i / rate;
      samples[i] = (time < 3 ? 0.035 : 0.28) * Math.sin(2 * Math.PI * 440 * time);
    }
    for (let time = 0.5; time < 6; time += 0.5) addKick(samples, rate, time);
    const progress: number[] = [];
    const analysis = analyzePcmData(samples, rate, pct => progress.push(pct));
    expect(analysis.duration).toBe(6);
    expect(analysis.bpm).toBeCloseTo(120, -1);
    expect(analysis.drumOnsets.length).toBeGreaterThanOrEqual(10);
    for (let time = 0.5; time < 6; time += 0.5) {
      expect(analysis.drumOnsets.some(hit => Math.abs(time - hit.time) < 0.04)).toBe(true);
    }
    expect(analysis.rmsTimeline).toHaveLength(24);
    expect(analysis.rmsTimeline[17].rms).toBeGreaterThan(4 * analysis.rmsTimeline[5].rms);
    expect(analysis.melodyContour.at(-1)?.midiPitch).toBeCloseTo(69, 0);
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(100);
    expect(progress.every((pct, index) => index === 0 || pct >= progress[index - 1])).toBe(true);
  });

  it.each([8000, 44100])('补偿不同帧相位的底鼓瞬态，并在起点钳制时间 (%i Hz)', rate => {
    const samples = new Float32Array(rate * 2);
    const attacks = [0, 0.413, 0.827, 1.241, 1.658];
    for (const time of attacks) addKick(samples, rate, time);
    const { drumOnsets } = analyzePcmData(samples, rate);
    expect(drumOnsets).toHaveLength(attacks.length);
    expect(drumOnsets[0].time).toBe(0);
    for (const [index, time] of attacks.entries()) {
      expect(Math.abs(drumOnsets[index].time - time)).toBeLessThan(0.009);
    }
  });

  it.each([48, 88])('本地轮廓保留音域两端的 MIDI %i', midi => {
    const rate = 16000;
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    const samples = Float32Array.from({ length: rate }, (_, i) =>
      0.2 * Math.sin(2 * Math.PI * frequency * i / rate));
    expect(analyzePcmData(samples, rate).melodyContour.at(-1)?.midiPitch).toBe(midi);
  });

  it('优先检测独立鼓轨，并保留主轨的 RMS', async () => {
    const rate = 8000;
    const main = new Float32Array(rate * 2);
    addKick(main, rate, 0.23);
    const stem = new Float32Array(rate);
    addKick(stem, rate / 2, 0.78);
    addKick(stem, rate / 2, 1.28);

    const mixed = analyzePcmData(main, rate, undefined, stem);
    expect(mixed.drumOnsets[0].time).toBeCloseTo(0.39, 1);
    expect(mixed.rmsTimeline.some(point => point.rms > 0.01)).toBe(true);

    const progress: number[] = [];
    const result = analyzeAudioBuffer(fakeAudioBuffer([main, main], rate), pct => progress.push(pct),
      fakeAudioBuffer([stem], rate / 2));
    expect(progress).toEqual([0]);
    const analysis = await result;
    expect(analysis.duration).toBe(2);
    expect(analysis.drumOnsets).toHaveLength(2);
    expect(analysis.drumOnsets[0].time).toBeCloseTo(0.78, 1);
    expect(analysis.drumOnsets[1].time).toBeCloseTo(1.28, 1);
    expect(analysis.rmsTimeline).toEqual(mixed.rmsTimeline);
    expect(progress.at(-1)).toBe(100);
  });

  it('静音使用默认速度且没有鼓点', () => {
    const analysis = analyzePcmData(new Float32Array(800), 8000);
    expect(analysis.bpm).toBe(120);
    expect(analysis.drumOnsets).toEqual([]);
  });
});

describe('关卡生成', () => {
  it('逐音符保留原始起音、音高和延音，并按节拍网格计算分段能量', () => {
    const notes = [
      note(0.50, 0.68, 55, 103),
      note(1.10, 1.85, 78),
      note(2.10, 2.24, 68), note(2.31, 2.45, 73), note(2.53, 2.69, 85),
      note(3.00, 3.19, 58), note(3.22, 3.41, 63), note(3.44, 3.64, 69),
      note(3.80, 4.48, 76), note(9.90, 10.55, 70),
    ];
    const analysis = makeAnalysis(10);
    analysis.rmsTimeline = [{ time: 1, rms: 0.05 }, { time: 5, rms: 0.22 }, { time: 9, rms: 0.40 }];
    const level = imported(analysis, notes, { beat: { bpm: 120, first_beat_s: 0, reliable: true } });
    expectPlayable(level);
    expect(level.sections).toEqual([
      { start: 0, end: 4, energyLevel: 'low' },
      { start: 4, end: 8, energyLevel: 'mid' },
      { start: 8, end: 10, energyLevel: 'high' },
    ]);
    expect(level.targets.map(target => [target.beatTime, target.midiPitch])).toEqual(
      notes.map(({ start_s, midi }) => [start_s, midi]),
    );
    for (const [index, target] of level.targets.entries()) {
      expect(target.source).toBe('melody');
      expect(target.noteDuration).toBeCloseTo(notes[index].end_s - notes[index].start_s, 9);
      expect(target.velocity).toBeCloseTo(notes[index].velocity / 127, 9);
    }
    expect(level.targets.at(-1)?.endTime).toBe(10);
  });

  it('长曲按第一拍相位每四小节划分，并覆盖开头和尾段', () => {
    const level = imported(makeAnalysis(20), [note(1, 1.2, 60)], {
      beat: { bpm: 120, first_beat_s: 0.25, reliable: true },
    });
    expectPlayable(level);
    expect(level.sections.map(({ start, end }) => [start, end])).toEqual([
      [0, 0.25], [0.25, 8.25], [8.25, 16.25], [16.25, 20],
    ]);
  });

  it('排序、剔除孤立碎音、合并颤音，并保留重叠起音中力度更高者', () => {
    const notes = [
      note(2.10, 2.152, 102, 42), note(1.17, 1.24, 85, 115),
      note(0.50, 0.56, 52), note(0.59, 0.94, 53), note(1.11, 1.29, 60, 80),
      note(0.12, 0.15, 102, 100),
    ];
    const level = imported(makeAnalysis(4), notes);
    expectPlayable(level);
    expect(level.targets.map(target => [target.beatTime, target.midiPitch])).toEqual([[0.50, 52], [1.17, 85]]);
    expect(level.targets[0].noteDuration).toBeCloseTo(0.44, 9);
    expect(level.targets[1].noteDuration).toBe(0.08);
    expect(notes[2].end_s).toBe(0.56);
  });

  it('连音识别包含 0.11s 和 0.30s 边界，长音也可参与同一条连线', () => {
    const runStarts = [1.0, 1.11, 1.41, 1.62, 1.83, 2.04, 2.25, 2.46, 2.67, 2.88, 3.09, 3.30];
    const notes = [
      note(0.2, 0.32, 54), note(0.4, 0.52, 59),
      ...runStarts.map((time, i) => note(time, time + (i === 0 ? 0.62 : 0.14), i % 2 ? 94 : 48)),
      note(3.61, 3.75, 66),
    ];
    const level = imported(makeAnalysis(5), notes);
    expectPlayable(level);
    expect(level.targets.filter(target => target.isRun).map(target => target.beatTime)).toEqual(runStarts);
    expect(level.targets.find(target => target.beatTime === 1)?.noteDuration).toBeCloseTo(0.62, 9);
  });

  it.each([
    [0, 90, 90, 72],
    [0.025, 90, 90, 72],
    [0.025, 90, 75, 72],
    [0.025, 90, 74, 60],
  ])('和弦和双音优先保留高声部，力度差达到阈值时保留强音（%s 秒，%i / %i）',
    (offset, lowVelocity, highVelocity, expectedMidi) => {
      const level = imported(makeAnalysis(3), [
        note(0.5, 0.7, 60, lowVelocity), note(0.5 + offset, 0.7, 72, highVelocity), note(1, 1.2, 72),
      ]);
      expectPlayable(level);
      expect(level.targets.filter(target => target.source === 'melody').map(target => target.midiPitch))
        .toEqual([expectedMidi, 72]);
    });

  it.each([
    [53, 68, 90, 68],
    [62, 72, 90, 72],
    [68, 81, 91, 81],
  ])('密集连音先比较力度，再比较与旋律线的距离和音高（%i / %i，后音力度 %i）',
    (first, second, secondVelocity, expectedMidi) => {
      const level = imported(makeAnalysis(3), [
        note(0.5, 0.7, 67), note(1, 1.2, first), note(1.08, 1.25, second, secondVelocity),
      ]);
      expectPlayable(level);
      expect(level.targets.filter(target => target.source === 'melody').map(target => target.midiPitch))
        .toEqual([67, expectedMidi]);
    });

  it('标记第一拍两侧 60ms 内的音符及显著强于两侧的音符', () => {
    const level = imported(makeAnalysis(8), [
      note(0.14, 0.25, 60, 72), note(0.4, 0.55, 63, 80), note(0.75, 0.9, 70, 101),
      note(1.1, 1.24, 68, 72), note(2.26, 2.4, 65, 75), note(2.4, 2.54, 63, 75),
      note(2.9, 3.04, 70, 110), note(3.35, 3.49, 72, 108), note(3.8, 3.94, 74, 75),
    ], { beat: { bpm: 120, first_beat_s: 0.20, reliable: true } });
    expect(level.targets.filter(target => target.isAccent).map(target => target.beatTime)).toEqual([0.14, 0.75, 2.26]);
  });

  it('用全曲分位数连续映射低于 60 和高于 79 的音符', () => {
    const midis = [42, 50, 56, 63, 75, 81, 89, 99];
    const level = imported(makeAnalysis(8), midis.map((midi, i) => note(0.5 + i, 0.65 + i, midi)));
    expect(level.targets.map(target => target.midiPitch)).toEqual(midis);
    const pitches = level.targets.map(target => target.pitch);
    expect(pitches[0]).toBeCloseTo(-0.20);
    expect(pitches.at(-1)).toBeCloseTo(0.24);
    expect(pitches.every((pitch, index) => index === 0 || pitch > pitches[index - 1])).toBe(true);

    const narrow = imported(makeAnalysis(2), [note(0.4, 0.5, 83), note(1, 1.1, 84)]);
    expect(narrow.targets[1].pitch - narrow.targets[0].pitch).toBeLessThan(0.04);
  });

  it('只在长间奏内补鼓，按可靠节拍吸附邻近鼓点并保留强弱', () => {
    const analysis = makeAnalysis(4.9, [0.55, 1.28, 1.505, 1.775, 2.071, 2.555, 3.49, 3.85]);
    analysis.drumOnsets[3].strength = 0.51;
    analysis.drumOnsets[4].strength = 0.65;
    const notes = [note(0.9, 1.0, 62), note(3.8, 3.98, 77)];
    const beat = { bpm: 120, first_beat_s: 0.03, reliable: true };
    const level = imported(analysis, notes, { beat });
    expectPlayable(level);
    expect(level.sections.map(section => section.start)).toEqual([0, 0.03, 4.03]);
    const drums = level.targets.filter(target => target.source === 'drum');
    expect(drums.map(target => target.beatTime)).toEqual([1.53, 2.071, 2.53]);
    expect(drums.map(target => target.isAccent)).toEqual([true, true, true]);
    expect(drums[1].beatTime - drums[0].beatTime).toBeGreaterThanOrEqual(0.26);
    const unsnapped = imported(analysis, notes, { beat: { ...beat, reliable: false } });
    expect(unsnapped.targets.filter(target => target.source === 'drum').map(target => [target.beatTime, target.isAccent]))
      .toEqual([[1.505, true], [1.775, false], [2.071, false], [2.555, true]]);
    const shortGap = imported(makeAnalysis(3, [1.3]), [note(0.2, 0.5, 60), note(1.9, 2.1, 65)]);
    expect(shortGap.targets.every(target => target.source === 'melody')).toBe(true);
  });

  it('按相邻起音链接，长音的延音范围不会延长连线距离', () => {
    const level = imported(makeAnalysis(8, [], 70), [
      note(0.6, 0.75, 55), note(1.7, 3.02, 62), note(4.10, 4.29, 69), note(5.20, 5.39, 77),
    ]);
    const [first, held, near, far] = level.targets;
    expect(first.nextTargetId).toBe(held.id);
    expect(held.nextTargetId).toBeUndefined();
    expect(near.nextTargetId).toBe(far.id);
    expect(far.nextTargetId).toBeUndefined();
    expect(far.spawnTime).toBe(far.beatTime - 1.25);
  });

  it('本地分析合成鼓点和旋律起伏，持续同音只生成一次并忽略低能量轮廓', () => {
    const analysis = makeAnalysis(6, [0.2, 0.95, 1.15, 1.35, 2.4, 3.02, 4.55, 5.8], 150);
    analysis.drumOnsets[2].strength = 0.5;
    analysis.melodyContour = Array.from({ length: 48 }, (_, i) => ({
      time: (i + 0.5) * 0.125,
      midiPitch: i < 28 ? 60 : i < 30 ? 64 : i < 32 ? 67 : 70,
      energy: i >= 24 && i < 36 ? 0.2 : 0.002,
    }));
    analysis.rmsTimeline = [
      { time: 0.2, rms: 0.12 }, { time: 3.5, rms: 0.18 }, { time: 4.4, rms: 0.18 }, { time: 4.7, rms: 0.001 },
    ];
    const level = generateLevel({ title: '本地音频', sourceMode: 'auto', analysis });
    expectPlayable(level);
    const melody = level.targets.filter(target => target.source === 'melody');
    expect(melody.map(target => [target.beatTime, target.noteDuration, target.midiPitch])).toEqual([
      [3.5, 0.25, 64], [3.75, 0.25, 67], [4, 0.5, 70],
    ]);
    expect(melody.filter(target => target.isRun).map(target => target.beatTime)).toEqual([3.5, 3.75, 4]);
    const drums = level.targets.filter(target => target.source === 'drum');
    expect(drums.map(target => target.beatTime)).toEqual([0.2, 0.95, 1.15, 1.35, 2.4, 3.02, 4.55, 5.8]);
    expect(drums.filter(target => target.isRun).map(target => [target.beatTime, target.isAccent]))
      .toEqual([[0.95, true], [1.15, false], [1.35, true]]);
    expect(drums.at(-1)?.spawnTime).toBe(5.8 - 0.90);
  });

  it.each([8, 8000])('给 %i 个静音采样生成一个保底靶', length => {
    const analysis = analyzePcmData(new Float32Array(length), 8000);
    const level = generateLevel({ title: '静音音频', sourceMode: 'auto', analysis });
    expect(level.targets).toHaveLength(1);
    expect(level.targets[0]).toMatchObject({ type: 'tap', source: 'drum', beatTime: analysis.duration / 2, spawnTime: 0 });
    expectPlayable(level);
  });

  it('空音频保留零长度分段', () => {
    const level = generateLevel({ title: '空音频', sourceMode: 'auto', analysis: makeAnalysis(0) });
    expect(level.targets).toEqual([]);
    expect(level.sections).toEqual([{ start: 0, end: 0, energyLevel: 'low' }]);
  });
});

describe('内置测试曲', () => {
  const sampleRate = 8000;
  const context = {
    sampleRate,
    createBuffer: (channels: number, length: number, rate: number) =>
      fakeAudioBuffer(Array.from({ length: channels }, () => new Float32Array(length)), rate),
  } as AudioContext;

  it.each(BUILTIN_TRACKS)('$id 的立体声音频与单点谱面共享同一乐谱', async meta => {
    expect(BUILTIN_TRACKS.map(track => track.id)).toEqual([
      'velvet-drift',
      'neon-boulevard',
      'clear-pulse',
      'prism-bloom',
      'breeze-rush',
      'cyber-overdrive',
      'starlight-sprint',
      'hyper-break',
    ]);
    const bundle = await generateBuiltinTrack(meta.id, context);
    expect(bundle.sourceMode).toBe('builtin');
    expect(bundle.audioBuffer.numberOfChannels).toBe(2);
    expect(bundle.audioBuffer.duration).toBeCloseTo(meta.duration, 3);
    expect(bundle.level.duration).toBe(bundle.audioBuffer.duration);
    expect(bundle.level.bpm).toBe(meta.bpm);
    expectPlayable(bundle.level);

    const melody = bundle.level.targets.filter(target => target.source === 'melody');
    const drums = bundle.level.targets.filter(target => target.source === 'drum');
    const beat = 60 / meta.bpm;
    expect(melody.length).toBeGreaterThanOrEqual(48);
    expect(drums.length).toBeGreaterThanOrEqual(6);

    if (meta.id === 'clear-pulse' || meta.id === 'breeze-rush') {
      const expectedPhrase = [0, 1.5, 3.5, 4.5, 5, 5.5, 6, 6.5, 7.5, 12, 14.5, 15.5];
      expect(melody).toHaveLength(72);
      for (let phrase = 0; phrase < 6; phrase++) {
        const notes = melody.slice(phrase * 12, (phrase + 1) * 12);
        for (const [index, onset] of expectedPhrase.entries()) {
          expect(notes[index].beatTime).toBeCloseTo((phrase * 16 + onset) * beat, 9);
        }
        expect(notes[1].noteDuration).toBeCloseTo(1.35 * beat, 9);
        expect(notes[9].noteDuration).toBeCloseTo(1.45 * beat, 9);
        expect(notes[1].noteDuration).toBeGreaterThanOrEqual(0.55);
        expect(notes[0].noteDuration).toBeLessThan(0.20);
        expect(notes[0].isAccent).toBe(true);
        expect(notes[5].isAccent).toBe(true);
        expect(notes.slice(3, 8).every(target => target.isRun)).toBe(true);
        expect(drums.some(target => target.beatTime > (phrase * 16 + 8) * beat &&
          target.beatTime < (phrase * 16 + 12) * beat && target.isAccent)).toBe(true);
      }
    }

    const left = bundle.audioBuffer.getChannelData(0);
    const right = bundle.audioBuffer.getChannelData(1);
    expect(left.some((sample, index) => Math.abs(sample - right[index]) > 0.02)).toBe(true);
    const measureEnergy = (start: number, length: number) => {
      const first = Math.round(start * sampleRate);
      const window = left.subarray(first, first + Math.round(length * sampleRate));
      return window.reduce((sum, sample) => sum + sample ** 2, 0) / window.length;
    };
    expect(measureEnergy(meta.duration * 0.75, 4)).toBeGreaterThan(measureEnergy(0, 4));
    for (const target of bundle.level.targets) {
      const quarterBeats = (4 * target.beatTime) / beat;
      expect(quarterBeats).toBeCloseTo(Math.round(quarterBeats), 7);
      expect(measureEnergy(target.beatTime, 0.06)).toBeGreaterThan(0.0001);
    }
  });

  it('拒绝未知曲目', async () => {
    await expect(generateBuiltinTrack('missing', context)).rejects.toThrow(/未知的内置测试曲/);
  });
});

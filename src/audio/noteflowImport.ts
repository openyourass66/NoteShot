import { unzipSync } from 'fflate';
import type {
  NoteFlowAnalysisOptions,
  NoteFlowBeat,
  NoteFlowImportResult,
  NoteFlowNote,
  NoteFlowTrackOption,
  NoteFlowUncertainRegion,
  PolyphonicChartMode,
} from '../types';
import { getGmInstrumentName, isBassProgram, isPercussiveOrFxProgram } from './gmInstruments';

const PROJECT_FILE = 'project.json';
const ORIGINAL_AUDIO = 'audio/original.wav';
const DRUM_AUDIO = 'audio/drums.wav';
const decoder = new TextDecoder('utf-8', { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  for (let bit = 0; bit < 8; bit++) {
    index = (index >>> 1) ^ ((index & 1) ? 0xedb88320 : 0);
  }
  return index;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function verifyMembers(buffer: ArrayBuffer, files: ReturnType<typeof unzipSync>) {
  const view = new DataView(buffer);
  let end = view.byteLength - 22;
  const lower = Math.max(0, end - 0xffff);
  while (end >= lower && (
    view.getUint32(end, true) !== 0x06054b50 ||
    end + 22 + view.getUint16(end + 20, true) !== view.byteLength
  )) end--;
  if (end < lower) throw new Error('缺少 ZIP 目录');

  let entryCount = view.getUint16(end + 10, true);
  let diskEntryCount = view.getUint16(end + 8, true);
  let directorySize = view.getUint32(end + 12, true);
  let offset = view.getUint32(end + 16, true);
  let directoryEnd = end;
  if (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
    const zip64 = Number(view.getBigUint64(end - 12, true));
    if (zip64 + 56 > end - 20 || view.getUint32(zip64, true) !== 0x06064b50) {
      throw new Error('ZIP64 目录无效');
    }
    diskEntryCount = Number(view.getBigUint64(zip64 + 24, true));
    entryCount = Number(view.getBigUint64(zip64 + 32, true));
    directorySize = Number(view.getBigUint64(zip64 + 40, true));
    offset = Number(view.getBigUint64(zip64 + 48, true));
    directoryEnd = zip64;
  }
  if (diskEntryCount !== entryCount || offset + directorySize !== directoryEnd) {
    throw new Error('ZIP 目录无效');
  }
  const names = Object.keys(files);
  const maxNameLength = names.reduce((max, name) => Math.max(max, name.length), 0);
  const verified = new Set<string>();
  for (let entry = 0; entry < entryCount; entry++) {
    if (offset + 46 > directoryEnd || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error('ZIP 目录条目无效');
    }
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const nameStart = offset + 46;
    const next = nameStart + nameLength + extraLength + commentLength;
    if (next > directoryEnd) throw new Error('ZIP 目录条目无效');
    // Selected project paths are ASCII regardless of the ZIP filename encoding.
    if (nameLength <= maxNameLength) {
      const name = String.fromCharCode(...new Uint8Array(buffer, nameStart, nameLength));
      const bytes = files[name];
      if (bytes) {
        if (verified.has(name) || crc32(bytes) !== view.getUint32(offset + 16, true)) {
          throw new Error('ZIP 成员校验失败');
        }
        verified.add(name);
      }
    }
    offset = next;
  }
  if (offset !== directoryEnd || verified.size !== names.length) throw new Error('ZIP 成员与目录不一致');
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function midiValue(value: unknown): value is number {
  return finite(value) && Number.isInteger(value) && value >= 0 && value <= 127;
}

function nonemptyText(value: unknown): string | undefined {
  return (typeof value === 'string' && value.trim()) || undefined;
}

function readJson(text: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('NoteFlow JSON 格式无效');
  }
  const project = record(data);
  if (!project) throw new Error('NoteFlow JSON 必须包含项目对象');
  return project;
}

function readNotes(value: unknown): NoteFlowNote[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('NoteFlow 缺少有效音符，notes 必须是非空数组');
  }

  return value.map((entry, index): NoteFlowNote => {
    const { id, start_s, end_s, midi, strength = null, velocity = 90, program } = record(entry) ?? {};
    if (
      !finite(start_s) || start_s < 0 || !finite(end_s) || end_s <= start_s ||
      !midiValue(midi) ||
      (strength !== null && !finite(strength)) || !finite(velocity)
    ) {
      throw new Error(`NoteFlow 第 ${index + 1} 个音符的时间、音高或力度无效`);
    }
    if (program != null && !midiValue(program)) {
      throw new Error(`NoteFlow 第 ${index + 1} 个音符的乐器编号（program）无效`);
    }
    return {
      id: (typeof id === 'string' && id.trim()) || (finite(id) ? String(id) : `note-${index + 1}`),
      start_s,
      end_s,
      midi,
      strength,
      velocity: Math.round(Math.min(127, Math.max(0, velocity))),
      ...(program != null ? { program } : {}),
    };
  }).sort((a, b) => a.start_s - b.start_s);
}

function readBeat(value: unknown): NoteFlowBeat | undefined {
  const { bpm, first_beat_s, reliable } = record(value) ?? {};
  if (finite(bpm) && bpm > 0 && finite(first_beat_s)) {
    return { bpm, first_beat_s, reliable: reliable === true };
  }
}

function readAnalysisOptions(value: unknown): NoteFlowAnalysisOptions | undefined {
  const { target, source, mode, engine, pitch_min, pitch_max } = record(value) ?? {};
  const options: NoteFlowAnalysisOptions = {};
  if (target === 'instrument' || target === 'vocal') options.target = target;
  const sourceName = nonemptyText(source);
  if (sourceName) options.source = sourceName;
  if (mode === 'melody' || mode === 'polyphonic') options.mode = mode;
  if (engine === 'auto' || engine === 'piano' || engine === 'vocal' || engine === 'multi' || engine === 'basic') {
    options.engine = engine;
  }
  if (midiValue(pitch_min)) options.pitch_min = pitch_min;
  if (midiValue(pitch_max)) options.pitch_max = pitch_max;
  if (Object.keys(options).length) return options;
}

function readUncertain(value: unknown): NoteFlowUncertainRegion[] {
  if (!Array.isArray(value)) return [];
  const regions: NoteFlowUncertainRegion[] = [];
  for (const entry of value) {
    const { start_s, end_s, reason } = record(entry) ?? {};
    if (!finite(start_s) || start_s < 0 || !finite(end_s) || end_s <= start_s) continue;
    regions.push({ start_s, end_s, ...(typeof reason === 'string' ? { reason } : {}) });
  }
  return regions;
}

function readProject(
  project: Record<string, unknown>, analysisOptions: NoteFlowAnalysisOptions | undefined,
  fallbackTitle?: string, preferFallback = false,
): NoteFlowImportResult {
  const edited = project.edited_notes;
  const notes = Array.isArray(edited) && edited.length > 0 ? edited : project.notes;
  const { name, duration_s } = record(project.media) ?? {};
  const projectName = nonemptyText(project.name)
    ?.replace(/\.(?:wav|wave|mp3|mp4|m4a|m4v|flac|aac|ogg|opus|oga|ogv|webm|aiff?|wma|wmv|mov|avi|mkv|mpeg|mpg|caf|aifc|3gp)$/i, '')
    .trim();
  const fallback = nonemptyText(fallbackTitle);
  const title = nonemptyText(name) || (preferFallback ? fallback || projectName : projectName || fallback)
    || 'NoteFlow 曲目';
  const result: NoteFlowImportResult = {
    title,
    notes: readNotes(notes),
    uncertain: readUncertain(project.uncertain),
  };
  if (finite(duration_s) && duration_s >= 0) result.duration_s = duration_s;
  const beat = readBeat(project.beat);
  const { bpm, first_beat_s } = record(project.settings) ?? {};
  const calibratedBeat = readBeat({
    bpm: finite(bpm) && bpm > 0 ? bpm : beat?.bpm,
    first_beat_s: finite(first_beat_s) ? first_beat_s : beat?.first_beat_s,
    reliable: true,
  });
  if (calibratedBeat && (calibratedBeat.bpm !== beat?.bpm || calibratedBeat.first_beat_s !== beat?.first_beat_s)) {
    result.beat = calibratedBeat;
  } else if (beat) result.beat = beat;
  if (analysisOptions) result.analysisOptions = analysisOptions;
  const selectedTrack = nonemptyText(project.selected_track);
  if (selectedTrack) result.selectedTrack = selectedTrack;
  const instrument = nonemptyText(project.instrument);
  if (instrument) result.instrument = instrument;
  return result;
}

export function parseNoteFlowJson(text: string, fallbackTitle?: string): NoteFlowImportResult {
  const project = readJson(text);
  return readProject(project, readAnalysisOptions(project.analysis_options), fallbackTitle);
}

function extractMembers(buffer: ArrayBuffer, ...names: string[]): ReturnType<typeof unzipSync> {
  try {
    const files = unzipSync(new Uint8Array(buffer), { filter: ({ name }) => names.includes(name) });
    verifyMembers(buffer, files);
    return files;
  } catch {
    throw new Error('NoteFlow 压缩包损坏或格式无效');
  }
}

export function parseNoteFlowArchive(buffer: ArrayBuffer, fileName: string): NoteFlowImportResult {
  const projectBytes = extractMembers(buffer, PROJECT_FILE)[PROJECT_FILE];
  if (!projectBytes) throw new Error('NoteFlow 压缩包缺少 project.json');
  let projectText: string;
  try {
    projectText = decoder.decode(projectBytes);
  } catch {
    throw new Error('NoteFlow 的 project.json 不是有效的 UTF-8 文本');
  }
  const project = readJson(projectText);
  const analysisOptions = readAnalysisOptions(project.analysis_options);
  const source = analysisOptions?.source;
  const nativePath = source && /^native-\d+$/.test(source) ? `audio/${source}.wav` : undefined;
  const audio = extractMembers(buffer, nativePath ?? ORIGINAL_AUDIO, DRUM_AUDIO);
  const nativeAudio = nativePath ? audio[nativePath] : undefined;
  const originalAudio = nativeAudio ?? (nativePath
    ? extractMembers(buffer, ORIGINAL_AUDIO)[ORIGINAL_AUDIO] : audio[ORIGINAL_AUDIO]);
  if (!originalAudio) throw new Error('NoteFlow 压缩包缺少 audio/original.wav');

  const result = readProject(project, analysisOptions, fileName.trim().replace(/\.noteflow$/i, ''), true);
  result.originalAudioBytes = originalAudio.slice().buffer;
  if (nativeAudio) result.audioSourceTrack = source;
  const drumsAudio = audio[DRUM_AUDIO];
  if (drumsAudio) result.drumsAudioBytes = drumsAudio.slice().buffer;
  return result;
}

export function isPolyphonicNotes(notes: readonly NoteFlowNote[]): boolean {
  const programs = new Set(notes.map(note => note.program).filter(program => program !== undefined));
  if (programs.size >= 2) return true;
  if (notes.length < 4) return false;

  let maxEnd = -Infinity;
  let overlaps = 0;
  for (const note of [...notes].sort((a, b) => a.start_s - b.start_s)) {
    if (note.start_s < maxEnd - 0.03) overlaps++;
    maxEnd = Math.max(maxEnd, note.end_s);
  }
  return overlaps >= 3 && overlaps / notes.length >= 0.25;
}

export function isNoteFlowPolyphonic(noteflow: NoteFlowImportResult): boolean {
  return noteflow.analysisOptions?.mode === 'polyphonic' || isPolyphonicNotes(noteflow.notes);
}

function noteRange(notes: readonly NoteFlowNote[]) {
  let minMidi = 127;
  let maxMidi = 0;
  let pitchSum = 0;
  for (const { midi } of notes) {
    minMidi = Math.min(minMidi, midi);
    maxMidi = Math.max(maxMidi, midi);
    pitchSum += midi;
  }
  return { minMidi: notes.length ? minMidi : 0, maxMidi, meanMidi: pitchSum / Math.max(1, notes.length) };
}

export function getNoteFlowChartOptions(noteflow: NoteFlowImportResult): NoteFlowTrackOption[] {
  if (!isNoteFlowPolyphonic(noteflow)) return [];
  const { notes } = noteflow;
  const { minMidi, maxMidi } = noteRange(notes);
  const stats = { noteCount: notes.length, minMidi, maxMidi };
  const options: NoteFlowTrackOption[] = [
    { id: 'auto:melody', label: '智能主旋律（推荐）', kind: 'melody', mode: 'melody', ...stats },
    { id: 'auto:full', label: '完整复调节拍（高密度）', kind: 'full', mode: 'full', ...stats },
  ];
  const parts = new Map<number, NoteFlowNote[]>();
  for (const note of notes) {
    if (note.program === undefined) continue;
    const part = parts.get(note.program);
    if (part) part.push(note);
    else parts.set(note.program, [note]);
  }
  if (parts.size < 2) return options;

  const ranked = Array.from(parts, ([program, part]) => {
    const { minMidi, maxMidi, meanMidi } = noteRange(part);
    const accompaniment = isBassProgram(program) || isPercussiveOrFxProgram(program);
    const start = part.reduce((min, note) => Math.min(min, note.start_s), Infinity);
    const end = part.reduce((max, note) => Math.max(max, note.end_s), 0);
    const density = part.length / Math.max(1, end - start);
    const score = Math.min(1, part.length / 8) - Math.max(55 - meanMidi, meanMidi - 84, 0) * 0.18
      - Math.max(0, density - 8) * 0.12;
    const option: NoteFlowTrackOption = {
      id: `program:${program}`, label: `${getGmInstrumentName(program)}（GM ${program}）`,
      kind: 'program', mode: 'melody', program, noteCount: part.length, minMidi, maxMidi,
    };
    return { option, accompaniment, score, program };
  }).sort((a, b) => Number(a.accompaniment) - Number(b.accompaniment) || b.score - a.score || a.program - b.program);
  return options.concat(ranked.map(({ option }) => option));
}

export function resolveNoteFlowSelection(noteflow: NoteFlowImportResult, optionId?: string): {
  notes: NoteFlowNote[];
  chartMode: PolyphonicChartMode;
  activeOption?: NoteFlowTrackOption;
} {
  const options = getNoteFlowChartOptions(noteflow);
  const activeOption = options.find(option => option.id === optionId) ?? options[0];
  if (!activeOption) return { notes: noteflow.notes, chartMode: 'melody' };
  return {
    notes: activeOption.kind === 'program'
      ? noteflow.notes.filter(note => note.program === activeOption.program) : noteflow.notes,
    chartMode: activeOption.mode,
    activeOption,
  };
}

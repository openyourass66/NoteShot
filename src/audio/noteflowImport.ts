import { unzipSync } from 'fflate';
import type {
  NoteFlowBeat,
  NoteFlowImportResult,
  NoteFlowNote,
  NoteFlowUncertainRegion,
} from '../types';

const PROJECT_FILE = 'project.json';
const ORIGINAL_AUDIO = 'audio/original.wav';
const DRUM_AUDIO = 'audio/drums.wav';
const PROJECT_MEMBERS = new Set([PROJECT_FILE, ORIGINAL_AUDIO, DRUM_AUDIO]);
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
  let offset = view.getUint32(end + 16, true);
  if (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
    const zip64 = Number(view.getBigUint64(end - 12, true));
    if (view.getUint32(zip64, true) !== 0x06064b50) throw new Error('ZIP64 目录无效');
    entryCount = Number(view.getBigUint64(zip64 + 32, true));
    offset = Number(view.getBigUint64(zip64 + 48, true));
  }
  const verified = new Set<string>();
  for (let entry = 0; entry < entryCount; entry++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error('ZIP 目录条目无效');
    }
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const nameStart = offset + 46;
    // The three project paths are ASCII regardless of the ZIP filename encoding.
    if (nameLength <= ORIGINAL_AUDIO.length) {
      const name = String.fromCharCode(...new Uint8Array(buffer, nameStart, nameLength));
      const bytes = files[name];
      if (bytes) {
        if (verified.has(name) || crc32(bytes) !== view.getUint32(offset + 16, true)) {
          throw new Error('ZIP 成员校验失败');
        }
        verified.add(name);
      }
    }
    offset = nameStart + nameLength + extraLength + commentLength;
    if (offset > end) throw new Error('ZIP 目录条目无效');
  }
  if (verified.size !== Object.keys(files).length) throw new Error('ZIP 成员与目录不一致');
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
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
    const { id, start_s, end_s, midi, strength = null, velocity = 90 } = record(entry) ?? {};
    if (
      !finite(start_s) || start_s < 0 || !finite(end_s) || end_s <= start_s ||
      !finite(midi) || !Number.isInteger(midi) || midi < 0 || midi > 127 ||
      (strength !== null && !finite(strength)) || !finite(velocity)
    ) {
      throw new Error(`NoteFlow 第 ${index + 1} 个音符的时间、音高或力度无效`);
    }
    return {
      id: (typeof id === 'string' && id.trim()) || (finite(id) ? String(id) : `note-${index + 1}`),
      start_s,
      end_s,
      midi,
      strength,
      velocity: Math.round(Math.min(127, Math.max(0, velocity))),
    };
  }).sort((a, b) => a.start_s - b.start_s);
}

function readBeat(value: unknown): NoteFlowBeat | undefined {
  const { bpm, first_beat_s, reliable } = record(value) ?? {};
  if (finite(bpm) && bpm > 0 && finite(first_beat_s)) {
    return { bpm, first_beat_s, reliable: reliable === true };
  }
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
  project: Record<string, unknown>, fallbackTitle?: string,
): NoteFlowImportResult {
  const edited = project.edited_notes;
  const notes = Array.isArray(edited) && edited.length > 0 ? edited : project.notes;
  const { name, duration_s } = record(project.media) ?? {};
  const title = (typeof name === 'string' && name.trim()) || fallbackTitle?.trim() || 'NoteFlow 曲目';
  const result: NoteFlowImportResult = {
    title,
    notes: readNotes(notes),
    uncertain: readUncertain(project.uncertain),
  };
  if (finite(duration_s) && duration_s >= 0) result.duration_s = duration_s;
  const beat = readBeat(project.beat);
  if (beat) result.beat = beat;
  return result;
}

export function parseNoteFlowJson(text: string, fallbackTitle?: string): NoteFlowImportResult {
  return readProject(readJson(text), fallbackTitle);
}

export function parseNoteFlowArchive(buffer: ArrayBuffer, fileName: string): NoteFlowImportResult {
  let files: ReturnType<typeof unzipSync>;
  try {
    files = unzipSync(new Uint8Array(buffer), { filter: ({ name }) => PROJECT_MEMBERS.has(name) });
    verifyMembers(buffer, files);
  } catch {
    throw new Error('NoteFlow 压缩包损坏或格式无效');
  }
  const projectBytes = files[PROJECT_FILE];
  if (!projectBytes) throw new Error('NoteFlow 压缩包缺少 project.json');
  const originalAudio = files[ORIGINAL_AUDIO];
  if (!originalAudio) throw new Error('NoteFlow 压缩包缺少 audio/original.wav');

  let projectText: string;
  try {
    projectText = decoder.decode(projectBytes);
  } catch {
    throw new Error('NoteFlow 的 project.json 不是有效的 UTF-8 文本');
  }
  const result = readProject(readJson(projectText), fileName.replace(/\.noteflow$/i, ''));
  result.originalAudioBytes = originalAudio.slice().buffer;
  const drumsAudio = files[DRUM_AUDIO];
  if (drumsAudio) result.drumsAudioBytes = drumsAudio.slice().buffer;
  return result;
}

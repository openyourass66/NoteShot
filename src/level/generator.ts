import type { AudioAnalysisData } from '../audio/analyzer';
import { isBassProgram, isPercussiveOrFxProgram } from '../audio/gmInstruments';
import { isPolyphonicNotes } from '../audio/noteflowImport';
import { GOOD_WINDOW_S } from '../game/scoring';
import type {
  LevelData,
  LevelTarget,
  NoteFlowImportResult,
  NoteFlowNote,
  PolyphonicChartMode,
  Section,
  SourceMode,
  TargetSource,
} from '../types';

const MAX_ANGULAR_SPEED = 2.2;
const MIN_TARGET_INTERVAL = 0.11;
const EPSILON = 1e-9;

type Aim = Pick<LevelTarget, 'yaw' | 'pitch'>;
type Onset = AudioAnalysisData['drumOnsets'][number];
type Contour = AudioAnalysisData['melodyContour'];

interface LevelParams {
  title: string;
  sourceMode: SourceMode;
  analysis: AudioAnalysisData;
  noteflow?: NoteFlowImportResult;
  chartMode?: PolyphonicChartMode;
}

interface Cue {
  time: number;
  midi: number;
  velocity: number;
  noteDuration: number;
  source: TargetSource;
  isAccent: boolean;
  isChord?: boolean;
}

type NoteSpan = Pick<NoteFlowNote, 'start_s' | 'end_s'>;

interface ChordEvent extends NoteSpan {
  note: NoteFlowNote;
  isChord: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function limitAim(aim: Aim, time: number, previous?: LevelTarget): Aim {
  const yaw = clamp(aim.yaw, -0.50, 0.50);
  const pitch = clamp(aim.pitch, -0.22, 0.26);
  if (!previous) return { yaw, pitch };

  const distance = Math.hypot(yaw - previous.yaw, pitch - previous.pitch);
  const budget = MAX_ANGULAR_SPEED * (time - previous.beatTime);
  if (distance <= budget) return { yaw, pitch };
  const ratio = budget / distance;
  return {
    yaw: previous.yaw + (yaw - previous.yaw) * ratio,
    pitch: previous.pitch + (pitch - previous.pitch) * ratio,
  };
}

function quantile(sorted: number[], fraction: number): number {
  const index = fraction * (sorted.length - 1);
  const lo = Math.floor(index);
  return sorted[lo] + (sorted[Math.ceil(index)] - sorted[lo]) * (index - lo);
}

function pitchMapper(pitches: number[]) {
  pitches.sort((a, b) => a - b);
  const low = pitches.length ? quantile(pitches, 0.05) : 61;
  const high = pitches.length ? quantile(pitches, 0.95) : 73;
  const center = (low + high) / 2;
  const span = Math.max(12, high - low);
  return (midi: number) => -0.20 + 0.44 * clamp((midi - center) / span + 0.5, 0, 1);
}

function noteLength(note: NoteFlowNote): number {
  return note.end_s - note.start_s;
}

function inRhythmicRun(interval: number): boolean {
  return interval >= MIN_TARGET_INTERVAL - EPSILON && interval <= 0.30 + EPSILON;
}

function sortedPlayableNotes(input: NoteFlowNote[], duration: number): NoteFlowNote[] {
  return input.filter(note =>
    Number.isFinite(note.start_s) && Number.isFinite(note.end_s) && Number.isFinite(note.midi) &&
    note.start_s >= 0 && note.start_s < duration && note.end_s > note.start_s &&
    note.midi >= 0 && note.midi <= 127 && Number.isFinite(note.velocity))
    .sort((a, b) => a.start_s - b.start_s);
}

function removeShortNotes(notes: NoteFlowNote[]): NoteFlowNote[] {
  return notes.filter((note, i) => {
    const length = noteLength(note);
    if (length >= 0.065 || (length >= 0.045 && note.velocity >= 55)) return true;
    const before = notes[i - 1];
    const after = notes[i + 1];
    return before && after && inRhythmicRun(note.start_s - before.start_s) &&
      inRhythmicRun(after.start_s - note.start_s);
  });
}

function cleanNotes(input: NoteFlowNote[], duration: number): NoteFlowNote[] {
  const sorted = sortedPlayableNotes(input, duration);
  const merged: NoteFlowNote[] = [];
  for (const note of sorted) {
    const previous = merged.at(-1);
    const gap = previous ? note.start_s - previous.end_s : Infinity;
    if (previous && gap >= -EPSILON && gap < 0.055 &&
      Math.abs(note.midi - previous.midi) <= 1 && noteLength(previous) < 0.12) {
      previous.end_s = Math.max(previous.end_s, note.end_s);
    } else {
      merged.push({ ...note });
    }
  }

  const audible = removeShortNotes(merged);

  const cleaned: NoteFlowNote[] = [];
  for (const [index, note] of audible.entries()) {
    const previous = cleaned.at(-1);
    if (!previous || note.start_s - previous.start_s >= MIN_TARGET_INTERVAL - EPSILON) {
      cleaned.push(note);
      continue;
    }
    const velocityDelta = note.velocity - previous.velocity;
    const higherPitch = note.midi > previous.midi;
    let preferNote: boolean;
    if (note.start_s - previous.start_s <= 0.025 + EPSILON) {
      preferNote = Math.abs(velocityDelta) >= 16 ? velocityDelta > 0 : higherPitch;
    } else if (velocityDelta !== 0) {
      preferNote = velocityDelta > 0;
    } else {
      const contextMidi = cleaned.at(-2)?.midi ?? audible[index + 1]?.midi ?? 67;
      const distance = Math.abs(note.midi - contextMidi);
      const previousDistance = Math.abs(previous.midi - contextMidi);
      preferNote = distance < previousDistance || (distance === previousDistance && higherPitch);
    }
    if (preferNote) {
      cleaned[cleaned.length - 1] = note;
    }
  }
  return cleaned;
}

function clusterChords(notes: NoteFlowNote[]): ChordEvent[] {
  const chords: ChordEvent[] = [];
  for (let first = 0; first < notes.length;) {
    const initial = notes[first];
    let end_s = initial.end_s;
    let strongest = initial;
    let isChord = false;
    let next = first + 1;
    for (; next < notes.length; next++) {
      const note = notes[next];
      const gap = note.start_s - notes[next - 1].start_s;
      if (gap > 0.030 + EPSILON && (gap > 0.055 + EPSILON || note.start_s >= end_s)) break;
      end_s = Math.max(end_s, note.end_s);
      if (note.velocity > strongest.velocity) strongest = note;
      if (note.midi !== initial.midi) isChord = true;
    }
    let representative = strongest;
    for (let i = first; i < next; i++) {
      const note = notes[i];
      if (strongest.velocity - note.velocity < 18 &&
        (note.midi > representative.midi || (note.midi === representative.midi && note.velocity > representative.velocity))) {
        representative = note;
      }
    }
    chords.push({ start_s: initial.start_s, end_s, note: representative, isChord });
    first = next;
  }
  return chords;
}

function upperVoice(events: ChordEvent[], notes: NoteFlowNote[]): ChordEvent[] {
  const endsByPitch = new Float64Array(128);
  let cursor = 0;
  const exposed = events.filter(event => {
    while (cursor < notes.length && notes[cursor].start_s < event.start_s - 0.055) {
      const { midi, end_s } = notes[cursor++];
      endsByPitch[Math.floor(midi)] = Math.max(endsByPitch[Math.floor(midi)], end_s);
    }
    for (let pitch = Math.ceil(event.note.midi + 7); pitch < endsByPitch.length; pitch++) {
      if (endsByPitch[pitch] > event.start_s + 0.04) return false;
    }
    return true;
  });
  return exposed.filter((event, i) => {
    const before = exposed[i - 1];
    const after = exposed[i + 1];
    return !(before && after && event.start_s - before.start_s <= 0.6 + EPSILON &&
      after.start_s - event.start_s <= 0.6 + EPSILON &&
      Math.min(before.note.midi, after.note.midi) >= event.note.midi + 12);
  });
}

function polyphonicEvents(input: NoteFlowNote[], duration: number, mode: PolyphonicChartMode): ChordEvent[] {
  let notes = removeShortNotes(sortedPlayableNotes(input, duration));
  if (mode === 'melody' && new Set(notes.flatMap(note => note.program === undefined ? [] : [note.program])).size >= 2) {
    const melodic = notes.filter(({ program }) =>
      program === undefined || (!isBassProgram(program) && !isPercussiveOrFxProgram(program)));
    if (melodic.length) notes = melodic;
  }
  const chords = clusterChords(notes);
  const events = mode === 'melody' ? upperVoice(chords, notes) : chords;
  const spaced: ChordEvent[] = [];
  for (const [i, event] of events.entries()) {
    const previous = spaced.at(-1);
    if (!previous || event.start_s - previous.start_s >= MIN_TARGET_INTERVAL - EPSILON) {
      spaced.push(event);
      continue;
    }

    const velocityDelta = event.note.velocity - previous.note.velocity;
    const higherPitch = event.note.midi > previous.note.midi;
    let preferEvent = higherPitch;
    if (mode === 'full') {
      preferEvent = velocityDelta === 0 ? higherPitch : velocityDelta > 0;
    } else if (Math.abs(velocityDelta) >= 16) {
      preferEvent = velocityDelta > 0;
    } else {
      const context = spaced.at(-2)?.note.midi ?? events[i + 1]?.note.midi;
      if (context !== undefined) {
        const distance = Math.abs(event.note.midi - context) - Math.abs(previous.note.midi - context);
        preferEvent = distance < 0 || (distance === 0 && higherPitch);
      }
    }
    spaced[spaced.length - 1] = {
      ...(preferEvent ? event : previous),
      end_s: Math.max(event.end_s, previous.end_s),
      isChord: event.isChord || previous.isChord,
    };
  }
  return spaced;
}

function noteCue(note: NoteFlowNote): Cue {
  return {
    time: note.start_s,
    midi: note.midi,
    velocity: clamp(note.velocity / 127, 0, 1),
    noteDuration: Math.max(0.08, noteLength(note)),
    source: 'melody',
    isAccent: false,
  };
}

function markMelodyAccents(melody: Cue[]) {
  for (const [index, cue] of melody.entries()) {
    const previous = melody[index - 1]?.velocity ?? 0;
    const next = melody[index + 1]?.velocity ?? 0;
    cue.isAccent = cue.isChord === true ||
      (cue.velocity >= 0.78 && cue.velocity - Math.max(previous, next) >= 0.10 - EPSILON);
  }
}

function lowerBound<T extends { time: number }>(timeline: T[], time: number): number {
  let low = 0;
  let high = timeline.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (timeline[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

function nearbyMelody(contour: Contour, time: number): number {
  const i = lowerBound(contour, time);
  const left = contour[i - 1];
  const right = contour[i];
  if (!left || !right) return (left ?? right)?.midiPitch ?? 67;
  const blend = (time - left.time) / (right.time - left.time);
  return left.midiPitch + (right.midiPitch - left.midiPitch) * blend;
}

function drumCue(hit: Onset, contour: Contour): Cue {
  return {
    time: hit.time,
    midi: Math.round(nearbyMelody(contour, hit.time)),
    velocity: clamp(hit.strength, 0, 1),
    noteDuration: 0.12,
    source: 'drum',
    isAccent: hit.strength >= 0.72,
  };
}

function spaceOnsets(onsets: Onset[], interval: number): Onset[] {
  const spaced: Onset[] = [];
  for (const hit of onsets) {
    const previous = spaced.at(-1);
    if (!previous || hit.time - previous.time >= interval - EPSILON) spaced.push(hit);
    else if (hit.strength > previous.strength) spaced[spaced.length - 1] = hit;
  }
  return spaced;
}

function interludeCues(
  notes: NoteSpan[], onsets: Onset[], contour: Contour, duration: number,
  halfBeat: number, origin: number, snap: boolean,
): Cue[] {
  const hits: Onset[] = [];
  let melodyEnd = 0;
  for (let i = 0; i <= notes.length; i++) {
    const gapEnd = notes[i]?.start_s ?? duration;
    if (gapEnd - melodyEnd > 1.4 + EPSILON) {
      const start = melodyEnd + 0.35;
      const end = gapEnd - 0.35;
      for (let j = lowerBound(onsets, start); j < onsets.length && onsets[j].time <= end; j++) {
        const hit = onsets[j];
        const grid = origin + Math.round((hit.time - origin) / halfBeat) * halfBeat;
        const time = snap && grid >= start && grid <= end && Math.abs(grid - hit.time) <= 0.035 + EPSILON
          ? grid : hit.time;
        hits.push({ ...hit, time });
      }
    }
    melodyEnd = Math.max(melodyEnd, notes[i]?.end_s ?? duration);
  }
  hits.sort((a, b) => a.time - b.time);
  return spaceOnsets(hits, 0.26).map(hit => drumCue(hit, contour));
}

function contourCues(
  contour: Contour,
  rmsTimeline: AudioAnalysisData['rmsTimeline'],
  duration: number,
  drums: Cue[] = [],
): Cue[] {
  const melodyPeak = contour.reduce((peak, point) => Math.max(peak, point.energy), 0);
  const rmsPeak = rmsTimeline.reduce((peak, point) => Math.max(peak, point.rms), 0);
  const melodyThreshold = Math.max(0.008, melodyPeak * 0.32);
  // The analyzer timestamps 125 ms frames at their center, including the shorter final frame.
  const frameRadius = 0.0625;
  const frameStart = (time: number) => Math.max(0, time - frameRadius, 2 * time - duration);
  const active = contour.map(frame => {
    const i = lowerBound(rmsTimeline, frame.time);
    const left = rmsTimeline[i - 1];
    const right = rmsTimeline[i];
    const rms = left && right && frame.time - left.time < right.time - frame.time ? left : right ?? left;
    const tonal = frame.clarity === undefined || frame.clarity >= 0.42;
    return frame.time < duration && tonal && frame.energy >= melodyThreshold && (!rms || rms.rms >= rmsPeak * 0.16);
  });

  const melody: Cue[] = [];
  for (let i = 0; i < contour.length;) {
    const first = contour[i];
    if (!active[i]) {
      i++;
      continue;
    }

    const time = frameStart(first.time);
    let peak = first.energy;
    let j = i + 1;
    while (j < contour.length && active[j] && contour[j].time - contour[j - 1].time <= 0.19) {
      const frame = contour[j];
      const changedPitch = Math.abs(frame.midiPitch - first.midiPitch) >= 2;
      const reattack = frame.energy >= contour[j - 1].energy * 1.5;
      if (frameStart(frame.time) - time >= MIN_TARGET_INTERVAL - EPSILON && (changedPitch || reattack)) break;
      peak = Math.max(peak, frame.energy);
      j++;
    }
    const end = Math.min(duration, contour[j - 1].time + frameRadius,
      j < contour.length ? frameStart(contour[j].time) : duration);
    const drumIdx = lowerBound(drums, time);
    const clearOfDrums =
      time - (drums[drumIdx - 1]?.time ?? -Infinity) >= MIN_TARGET_INTERVAL - EPSILON &&
      (drums[drumIdx]?.time ?? Infinity) - time >= MIN_TARGET_INTERVAL - EPSILON;
    if (clearOfDrums) {
      const frames = contour.slice(i, j);
      const clearFrames = frames.filter(frame => (frame.clarity ?? 0) >= 0.65);
      const pitches = (clearFrames.length ? clearFrames : frames).map(frame => frame.midiPitch).sort((a, b) => a - b);
      const middle = Math.floor(pitches.length / 2);
      const midi = Math.round((pitches[middle] + pitches[Math.floor((pitches.length - 1) / 2)]) / 2);
      melody.push({
        time,
        midi,
        velocity: clamp(peak / melodyPeak, 0, 1),
        noteDuration: Math.max(0.08, end - time),
        source: 'melody',
        isAccent: false,
      });
    }
    i = j;
  }
  return melody;
}

function autoDrumCues(
  onsets: Onset[],
  contour: Contour,
  duration: number,
  halfBeat: number,
  origin: number,
  snap: boolean,
): Cue[] {
  const adjusted = onsets.map(hit => {
    if (!snap || halfBeat <= EPSILON) return hit;
    const grid = origin + Math.round((hit.time - origin) / halfBeat) * halfBeat;
    if (grid >= 0 && grid < duration && Math.abs(grid - hit.time) <= 0.030 + EPSILON) {
      return { ...hit, time: grid };
    }
    return hit;
  }).sort((a, b) => a.time - b.time);
  return spaceOnsets(adjusted, MIN_TARGET_INTERVAL).map(hit => drumCue(hit, contour));
}

function makeSections(
  rmsTimeline: AudioAnalysisData['rmsTimeline'], duration: number, beat: number, origin: number,
): Section[] {
  const ends: number[] = [];
  const span = beat * (duration < beat * 32 ? 8 : 16);
  if (span >= 0.1 && Number.isFinite(span)) {
    const offset = origin % span;
    const phase = offset < 0 ? offset + span : offset;
    for (let time = phase; time < duration - EPSILON; time += span) {
      if (time > EPSILON) ends.push(time);
    }
  }
  ends.push(duration);

  let rmsIndex = 0;
  let start = 0;
  const profiles = ends.map((end, index) => {
    const final = index === ends.length - 1;
    let sum = 0;
    let count = 0;
    while (rmsIndex < rmsTimeline.length && (rmsTimeline[rmsIndex].time < end || final)) {
      const point = rmsTimeline[rmsIndex++];
      if (point.time >= start && point.time <= end) {
        sum += point.rms;
        count++;
      }
    }
    const profile = { start, end, rms: sum / Math.max(1, count) };
    start = end;
    return profile;
  });
  const peak = profiles.reduce((max, profile) => Math.max(max, profile.rms), 0);
  return profiles.map(({ rms, ...section }) => ({
    ...section,
    energyLevel: rms <= 0 || rms < peak * 0.42 ? 'low' : rms < peak * 0.78 ? 'mid' : 'high',
  }));
}

export function generateLevel({
  title, sourceMode, analysis, noteflow, chartMode,
}: LevelParams): LevelData {
  const duration = Number.isFinite(analysis.duration) ? Math.max(0, analysis.duration) : 0;
  const validTempo = (tempo: number) => tempo > 0 && Number.isFinite(tempo) && Number.isFinite(480 / tempo);
  const importedBeat = noteflow?.beat;
  const hasImportedBeat = Boolean(
    importedBeat?.reliable && validTempo(importedBeat.bpm) && Number.isFinite(importedBeat.first_beat_s),
  );
  const hasAnalyzedBeat = Boolean(
    analysis.beatReliable && validTempo(analysis.bpm) && Number.isFinite(analysis.firstBeat),
  );
  const beatInfo = hasImportedBeat
    ? importedBeat
    : hasAnalyzedBeat
      ? { bpm: analysis.bpm, first_beat_s: analysis.firstBeat!, reliable: true }
      : undefined;
  const bpm = beatInfo?.bpm ?? (validTempo(analysis.bpm) ? analysis.bpm : 120);
  const beat = 60 / bpm;
  const origin = beatInfo?.first_beat_s ?? 0;
  const leadTime = clamp(beat * 2.1, 0.90, 1.25);
  const inputNotes = noteflow?.notes ?? [];
  const isPolyphonic = chartMode !== undefined || noteflow?.analysisOptions?.mode === 'polyphonic' ||
    isPolyphonicNotes(inputNotes);
  const effectiveMode: PolyphonicChartMode = chartMode ?? 'melody';
  const events = isPolyphonic ? polyphonicEvents(inputNotes, duration, effectiveMode) : undefined;
  const notes = events ? [] : cleanNotes(inputNotes, duration);
  const spans = events ?? notes;
  const contour = analysis.melodyContour.filter(point => Number.isFinite(point.time) &&
    Number.isFinite(point.midiPitch) && Number.isFinite(point.energy) &&
    point.time >= 0 && point.time <= duration).sort((a, b) => a.time - b.time);
  const onsets = analysis.drumOnsets.filter(hit => Number.isFinite(hit.strength) &&
    hit.time >= 0 && hit.time < duration).sort((a, b) => a.time - b.time);
  const rmsTimeline = analysis.rmsTimeline.filter(point => Number.isFinite(point.time) &&
    Number.isFinite(point.rms) && point.rms >= 0 && point.time >= 0 && point.time <= duration)
    .sort((a, b) => a.time - b.time);
  let melody: Cue[];
  let drums: Cue[];
  if (spans.length) {
    melody = events
      ? events.map(event => ({ ...noteCue(event.note), time: event.start_s, isChord: event.isChord }))
      : notes.map(noteCue);
    drums = interludeCues(spans, onsets, contour, duration, beat / 2, origin, !!beatInfo);
  } else {
    drums = autoDrumCues(onsets, contour, duration, beat / 2, origin, !!beatInfo);
    melody = contourCues(contour, rmsTimeline, duration, drums);
  }
  markMelodyAccents(melody);
  const cues = [...melody, ...drums].sort((a, b) => a.time - b.time);
  if (!cues.length && duration > 0) {
    cues.push(drumCue({ time: duration / 2, strength: 0.55 }, contour));
  }

  const pitch = pitchMapper(melody.length ? melody.map(cue => cue.midi) : contour.map(point => point.midiPitch));
  const targets: LevelTarget[] = [];
  const bar = 4 * beat;
  const phrasePeriod = 8 * beat;
  const barPhase = origin % bar;
  const phrasePhase = origin % phrasePeriod;
  let runStart = 0;
  let runEnd = 0;
  let direction = 1;
  for (const [index, cue] of cues.entries()) {
    if (index === runEnd) {
      runStart = index;
      runEnd = index + 1;
      while (runEnd < cues.length && inRhythmicRun(cues[runEnd].time - cues[runEnd - 1].time)) runEnd++;
    }
    const isRun = runEnd - runStart >= 3;
    const beatTime = cue.time;
    const previous = targets.at(-1);
    const phrasePosition = ((beatTime - phrasePhase) % phrasePeriod) / phrasePeriod;
    const normalYaw = 0.37 * Math.sin(2 * Math.PI * phrasePosition);
    const desired = { yaw: normalYaw, pitch: pitch(cue.midi) };
    if (isRun && index === runStart) direction = desired.yaw > 0 ? -1 : 1;
    if (isRun && index > runStart && previous) {
      const yaw = previous.yaw + direction * 0.105;
      if (Math.abs(yaw) > 0.50) {
        direction *= -1;
        desired.yaw = previous.yaw;
        desired.pitch = previous.pitch + (previous.pitch > 0.02 ? -0.105 : 0.105);
      } else {
        const arc = 0.035 * Math.sin(Math.PI * (index - runStart) / (runEnd - runStart - 1));
        desired.yaw = yaw;
        desired.pitch = clamp(desired.pitch + arc, previous.pitch - 0.095, previous.pitch + 0.095);
      }
      desired.pitch = clamp(desired.pitch, -0.20, 0.24);
    }
    const barOffset = (beatTime - barPhase) % bar;
    const isDownbeat = Math.min(Math.abs(barOffset), bar - Math.abs(barOffset)) <= 0.06 + EPSILON;
    const target: LevelTarget = {
      id: `target-${index + 1}`,
      type: 'tap',
      source: cue.source,
      spawnTime: Math.max(0, beatTime - leadTime),
      beatTime,
      endTime: Math.min(duration, beatTime + GOOD_WINDOW_S),
      noteDuration: cue.noteDuration,
      isAccent: cue.isAccent || isDownbeat,
      ...(isRun ? { isRun } : {}),
      ...limitAim(desired, beatTime, previous),
      midiPitch: cue.midi,
      velocity: cue.velocity,
    };
    if (previous && beatTime - previous.beatTime <= 1.1 + EPSILON) previous.nextTargetId = target.id;
    targets.push(target);
  }

  return { title, duration, sourceMode, bpm, sections: makeSections(rmsTimeline, duration, beat, origin), targets };
}

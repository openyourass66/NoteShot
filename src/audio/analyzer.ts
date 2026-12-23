export interface AudioAnalysisData {
  duration: number;
  bpm: number;
  drumOnsets: { time: number; strength: number }[];
  rmsTimeline: { time: number; rms: number }[];
  melodyContour: { time: number; midiPitch: number; energy: number }[];
}

const SAMPLE_CHUNK = 16_384;
const DRUM_DETECTION_DELAY = 0.019;

function filterCoefficient(cutoff: number, sampleRate: number): number {
  return 1 - Math.exp(-2 * Math.PI * cutoff / sampleRate);
}

function estimateBpm(onsets: AudioAnalysisData['drumOnsets']): number {
  const estimates: number[] = [];
  for (let i = 1; i < onsets.length; i++) {
    const interval = onsets[i].time - onsets[i - 1].time;
    if (interval < 0.17 || interval > 1.5) continue;
    let bpm = 60 / interval;
    while (bpm > 170) bpm /= 2;
    while (bpm < 80) bpm *= 2;
    estimates.push(bpm);
  }
  if (estimates.length === 0) return 120;
  estimates.sort((a, b) => a - b);
  const middle = Math.floor(estimates.length / 2);
  const bpm = (estimates[Math.floor((estimates.length - 1) / 2)] + estimates[middle]) / 2;
  return Math.min(170, Math.max(80, Math.round(bpm)));
}

function* analyze(
  samples: Float32Array,
  sampleRate: number,
  drums: Float32Array,
  drumRate: number,
): Generator<number, AudioAnalysisData> {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('音频采样率无效');
  const duration = samples.length / sampleRate;
  const drumOnsets: AudioAnalysisData['drumOnsets'] = [];
  const rmsTimeline: AudioAnalysisData['rmsTimeline'] = [];
  const melodyContour: AudioAnalysisData['melodyContour'] = [];
  const drumLength = Math.min(drums.length, Math.ceil(duration * drumRate));
  const totalSamples = samples.length + drumLength;
  if (totalSamples === 0) return { duration, bpm: 120, drumOnsets, rmsTimeline, melodyContour };

  const drumFrame = Math.max(1, Math.round(drumRate * 0.01));
  const drumFrameDuration = drumFrame / drumRate;
  const bassAlpha = filterCoefficient(155, drumRate);
  const dcAlpha = filterCoefficient(24, drumRate);
  let bass = 0;
  let low = 0;
  let dc = 0;
  let drumPower = 0;
  let previousEnergy = 0;
  let noiseFloor = 0;
  let previousFlux = 0;
  let peak = { time: 0, value: 0, threshold: Infinity };

  for (let i = 0; i < drumLength; i++) {
    bass += bassAlpha * (drums[i] - bass);
    low += bassAlpha * (bass - low);
    dc += dcAlpha * (low - dc);
    drumPower += (low - dc) ** 2;
    const frameEnd = (i + 1) % drumFrame === 0 || i + 1 === drumLength;
    if (frameEnd) {
      const energy = Math.sqrt(drumPower / ((i % drumFrame) + 1));
      const flux = Math.max(0, energy - previousEnergy);
      if (peak.value > peak.threshold && peak.value >= previousFlux && peak.value > flux) {
        const last = drumOnsets.at(-1);
        const time = Math.max(0, peak.time - DRUM_DETECTION_DELAY);
        const strength = Math.min(1, peak.value * 8);
        if (!last || time - last.time >= 0.10) {
          drumOnsets.push({ time, strength });
        } else if (strength > last.strength) {
          last.time = time;
          last.strength = strength;
        }
      }
      previousFlux = peak.value;
      peak = {
        // A flux peak is confirmed by the following frame.
        time: (i - (i % drumFrame) / 2) / drumRate + drumFrameDuration,
        value: flux,
        threshold: Math.max(0.00035, noiseFloor * 3.2),
      };
      noiseFloor += 0.065 * (flux - noiseFloor);
      previousEnergy = energy;
      drumPower = 0;
    }
    if ((i + 1) % SAMPLE_CHUNK === 0) yield (i + 1) / totalSamples;
  }
  const lastOnset = drumOnsets.at(-1);
  if (
    peak.value > peak.threshold && peak.value > previousFlux &&
    (!lastOnset || peak.time - DRUM_DETECTION_DELAY - lastOnset.time >= 0.10)
  ) {
    drumOnsets.push({ time: Math.max(0, peak.time - DRUM_DETECTION_DELAY), strength: Math.min(1, peak.value * 8) });
  }
  yield drumLength / totalSamples;

  const rmsHop = Math.max(1, Math.round(sampleRate * 0.25));
  const rmsWindow = Math.max(rmsHop, Math.round(sampleRate * 0.375));
  const melodyFrame = Math.max(1, Math.round(sampleRate * 0.125));
  const lowAlpha = filterCoefficient(180, sampleRate);
  const highAlpha = filterCoefficient(2400, sampleRate);
  let fullPower = 0;
  let melodyPower = 0;
  let background = 0;
  let filtered = 0;
  let crossings = 0;
  let midiPitch = 67;
  let hasPitch = false;
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i];
    fullPower += value ** 2;
    if (i >= rmsWindow) fullPower -= samples[i - rmsWindow] ** 2;
    background += lowAlpha * (value - background);
    const next = filtered + highAlpha * (value - background - filtered);
    if ((next >= 0) !== (filtered >= 0)) crossings++;
    filtered = next;
    melodyPower += filtered ** 2;

    if ((i + 1) % rmsHop === 0 || i + 1 === samples.length) {
      const count = Math.min(i + 1, rmsWindow);
      rmsTimeline.push({
        time: (i + 1 - count / 2) / sampleRate,
        rms: Math.sqrt(Math.max(0, fullPower) / count),
      });
    }
    if ((i + 1) % melodyFrame === 0 || i + 1 === samples.length) {
      const count = (i % melodyFrame) + 1;
      const energy = Math.sqrt(melodyPower / count);
      if (crossings > 1 && energy > 0.001) {
        const frequency = crossings * sampleRate / (2 * count);
        const midi = 69 + 12 * Math.log2(frequency / 440);
        const pitch = Math.round(Math.min(127, Math.max(0, midi)));
        midiPitch = hasPitch ? midiPitch + Math.min(7, Math.max(-7, pitch - midiPitch)) : pitch;
        hasPitch = true;
      }
      melodyContour.push({
        time: (i + 1 - count / 2) / sampleRate,
        midiPitch,
        energy,
      });
      crossings = 0;
      melodyPower = 0;
    }
    if ((i + 1) % SAMPLE_CHUNK === 0) yield (drumLength + i + 1) / totalSamples;
  }

  return { duration, bpm: estimateBpm(drumOnsets), drumOnsets, rmsTimeline, melodyContour };
}

export function analyzePcmData(
  samples: Float32Array,
  sampleRate: number,
  onProgress?: (pct: number) => void,
  drumSamples?: Float32Array,
): AudioAnalysisData {
  const operation = analyze(samples, sampleRate, drumSamples ?? samples, sampleRate);
  onProgress?.(0);
  let step = operation.next();
  while (!step.done) {
    if (step.value < 1) onProgress?.(step.value * 100);
    step = operation.next();
  }
  onProgress?.(100);
  return step.value;
}

const yieldToBrowser = () => new Promise<void>(resolve => setTimeout(resolve, 0));

async function mixToMono(buffer: AudioBuffer, onProgress: (fraction: number) => void) {
  if (buffer.numberOfChannels === 1) return buffer.getChannelData(0);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const mono = new Float32Array(buffer.length);
  let sliceStart = performance.now();
  for (let start = 0; start < mono.length; start += SAMPLE_CHUNK) {
    const end = Math.min(start + SAMPLE_CHUNK, mono.length);
    for (const channel of channels) {
      for (let i = start; i < end; i++) mono[i] += channel[i] / channels.length;
    }
    if (performance.now() - sliceStart >= 8) {
      onProgress(end / mono.length);
      await yieldToBrowser();
      sliceStart = performance.now();
    }
  }
  return mono;
}

export async function analyzeAudioBuffer(
  buffer: AudioBuffer,
  onProgress?: (pct: number) => void,
  drumBuffer?: AudioBuffer,
): Promise<AudioAnalysisData> {
  onProgress?.(0);
  await yieldToBrowser();
  const mono = await mixToMono(buffer, fraction => onProgress?.(fraction * 4));
  const drums = drumBuffer
    ? await mixToMono(drumBuffer, fraction => onProgress?.(4 + fraction * 4))
    : mono;
  onProgress?.(8);

  const operation = analyze(mono, buffer.sampleRate, drums, drumBuffer?.sampleRate ?? buffer.sampleRate);
  let sliceStart = performance.now();
  let step = operation.next();
  while (!step.done) {
    if (performance.now() - sliceStart >= 8) {
      if (step.value < 1) onProgress?.(8 + step.value * 92);
      await yieldToBrowser();
      sliceStart = performance.now();
    }
    step = operation.next();
  }
  onProgress?.(100);
  return step.value;
}

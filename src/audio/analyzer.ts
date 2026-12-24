export type DrumBand = 'low' | 'mid' | 'high';

export interface AudioAnalysisData {
  duration: number;
  bpm: number;
  firstBeat?: number;
  beatReliable?: boolean;
  drumOnsets: { time: number; strength: number; band?: DrumBand }[];
  rmsTimeline: { time: number; rms: number }[];
  melodyContour: { time: number; midiPitch: number; energy: number; clarity?: number }[];
}

const SAMPLE_CHUNK = 16_384;
const DRUM_DETECTION_DELAY = 0.019;
const SNARE_DETECTION_DELAY = 0.008;
const MIN_BPM = 80;
const MAX_BPM = 170;

function filterCoefficient(cutoff: number, sampleRate: number): number {
  return 1 - Math.exp(-2 * Math.PI * cutoff / sampleRate);
}

function circularDistance(value: number, period: number): number {
  const mod = ((value % period) + period) % period;
  return Math.min(mod, period - mod);
}

function estimateBpmFromIntervals(onsets: AudioAnalysisData['drumOnsets']): number {
  const estimates: number[] = [];
  for (let i = 1; i < onsets.length; i++) {
    const interval = onsets[i].time - onsets[i - 1].time;
    if (interval < 0.17 || interval > 1.5) continue;
    let bpm = 60 / interval;
    while (bpm > MAX_BPM) bpm /= 2;
    while (bpm < MIN_BPM) bpm *= 2;
    estimates.push(bpm);
  }
  if (estimates.length === 0) return 120;
  estimates.sort((a, b) => a - b);
  const middle = Math.floor(estimates.length / 2);
  const bpm = (estimates[Math.floor((estimates.length - 1) / 2)] + estimates[middle]) / 2;
  return Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));
}

function autocorrAt(env: number[], lag: number): number {
  const n = env.length;
  if (lag <= 0 || lag >= n) return 0;
  const count = n - lag;
  let sum = 0;
  for (let i = 0; i < count; i++) sum += env[i] * env[i + lag];
  return sum / count;
}

function autocorrInterpolated(env: number[], lagFloat: number): number {
  const lo = Math.floor(lagFloat);
  const frac = lagFloat - lo;
  if (frac < 1e-6) return autocorrAt(env, lo);
  return autocorrAt(env, lo) * (1 - frac) + autocorrAt(env, lo + 1) * frac;
}

function estimateBeatGrid(
  onsetEnv: number[],
  frameDuration: number,
  onsets: AudioAnalysisData['drumOnsets'],
): { bpm: number; firstBeat: number; beatReliable: boolean } {
  if (onsets.length < 2) {
    return { bpm: 120, firstBeat: 0, beatReliable: false };
  }

  let bestBpm = estimateBpmFromIntervals(onsets);
  const duration = onsetEnv.length * frameDuration;
  if (duration >= 2.5 && onsetEnv.length > 0) {
    const scoreTempo = (bpm: number) => {
      const lag = (60 / bpm) / frameDuration;
      if (lag >= onsetEnv.length * 0.6) return 0;
      const ac1 = autocorrInterpolated(onsetEnv, lag);
      const ac2 = lag * 2 < onsetEnv.length * 0.85 ? autocorrInterpolated(onsetEnv, lag * 2) : 0;
      // Use the observed intervals to break near-ties between octave-related tempos.
      const prior = 0.86 + 0.14 * Math.exp(-0.5 * ((bpm - bestBpm) / 36) ** 2);
      return (ac1 + 0.65 * ac2) * prior;
    };
    let bestScore = -1;
    let coarseBpm = bestBpm;
    for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm++) {
      const score = scoreTempo(bpm);
      if (score > bestScore) {
        bestScore = score;
        coarseBpm = bpm;
      }
    }

    if (bestScore > 0) {
      let fineScore = bestScore;
      let fineBpm = coarseBpm;
      const lowBpm = Math.max(MIN_BPM, coarseBpm - 1.5);
      const highBpm = Math.min(MAX_BPM, coarseBpm + 1.5);
      for (let bpm = lowBpm; bpm <= highBpm + 1e-6; bpm += 0.1) {
        const score = scoreTempo(bpm);
        if (score > fineScore) {
          fineScore = score;
          fineBpm = bpm;
        }
      }
      bestBpm = Math.round(fineBpm * 10) / 10;
    }
  }

  const beatPeriod = 60 / bestBpm;
  const halfBeat = beatPeriod / 2;
  const candidates: number[] = [];
  const gridSteps = 48;
  for (let i = 0; i < gridSteps; i++) candidates.push((i / gridSteps) * beatPeriod);
  for (const hit of onsets) candidates.push(((hit.time % beatPeriod) + beatPeriod) % beatPeriod);

  let bestPhase = 0;
  let bestPhaseScore = -1;
  for (const phi of candidates) {
    let score = 0;
    for (const hit of onsets) {
      const dBeat = circularDistance(hit.time - phi, beatPeriod);
      const dHalf = circularDistance(hit.time - phi - halfBeat, beatPeriod);
      const bandBoost = hit.band === 'low' ? 1.25 : 1.0;
      const beatMatch = Math.exp(-0.5 * (dBeat / 0.032) ** 2);
      const halfMatch = Math.exp(-0.5 * (dHalf / 0.032) ** 2);
      score += hit.strength * (bandBoost * beatMatch + 0.45 * halfMatch);
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestPhase = phi;
    }
  }

  // Refine phase using weighted mean offset of onsets aligned to the beat grid.
  let offsetSum = 0;
  let offsetWeight = 0;
  for (const hit of onsets) {
    let diff = ((hit.time - bestPhase) % beatPeriod + beatPeriod) % beatPeriod;
    if (diff > beatPeriod / 2) diff -= beatPeriod;
    if (Math.abs(diff) <= 0.035) {
      const w = hit.strength * (hit.band === 'low' ? 1.25 : 1.0);
      offsetSum += diff * w;
      offsetWeight += w;
    }
  }
  if (offsetWeight > 0) {
    bestPhase = (((bestPhase + offsetSum / offsetWeight) % beatPeriod) + beatPeriod) % beatPeriod;
  }

  let alignedWeight = 0;
  let beatWeight = 0;
  let totalWeight = 0;
  for (const hit of onsets) {
    const dBeat = circularDistance(hit.time - bestPhase, beatPeriod);
    const dHalf = circularDistance(hit.time - bestPhase - halfBeat, beatPeriod);
    totalWeight += hit.strength;
    if (dBeat <= 0.042) beatWeight += hit.strength;
    if (Math.min(dBeat, dHalf) <= 0.042) alignedWeight += hit.strength;
  }
  const beatReliable = onsets.length >= 6 && totalWeight > 0 &&
    beatWeight / totalWeight >= 0.45 && alignedWeight / totalWeight >= 0.68;

  return { bpm: bestBpm, firstBeat: bestPhase, beatReliable };
}

function estimatePitchNsdf(
  buffer: Float32Array,
  length: number,
  sampleRate: number,
): { midi: number; clarity: number } | null {
  const windowLen = Math.min(length, 512);
  if (windowLen < 32) return null;
  const start = Math.floor((length - windowLen) / 2);

  const minLag = Math.max(4, Math.floor(sampleRate / 1850));
  const maxLag = Math.min(Math.floor(windowLen * 0.65), Math.ceil(sampleRate / 85));
  if (maxLag <= minLag + 2) return null;

  const nsdf = new Float32Array(maxLag + 2);
  let globalMax = 0;
  for (let tau = minLag - 1; tau <= maxLag + 1; tau++) {
    const count = windowLen - tau;
    let acf = 0;
    let energy = 0;
    for (let i = 0; i < count; i++) {
      const a = buffer[start + i];
      const b = buffer[start + i + tau];
      acf += a * b;
      energy += a * a + b * b;
    }
    const val = energy > 1e-12 ? (2 * acf) / energy : 0;
    nsdf[tau] = val;
    if (tau >= minLag && tau <= maxLag && val > globalMax) globalMax = val;
  }

  if (globalMax < 0.28) return null;

  // Pick the first local peak above 85% of the global maximum to avoid octave-down errors.
  const threshold = globalMax * 0.85;
  let bestTau = -1;
  let bestVal = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (nsdf[tau] >= threshold && nsdf[tau] >= nsdf[tau - 1] && nsdf[tau] >= nsdf[tau + 1]) {
      bestTau = tau;
      bestVal = nsdf[tau];
      break;
    }
  }
  if (bestTau < 0) return null;

  // Parabolic interpolation for sub-sample lag precision.
  const y0 = nsdf[bestTau - 1];
  const y1 = nsdf[bestTau];
  const y2 = nsdf[bestTau + 1];
  const denom = y0 - 2 * y1 + y2;
  const shift = Math.abs(denom) > 1e-9 ? 0.5 * (y0 - y2) / denom : 0;
  const refinedTau = bestTau + Math.max(-0.5, Math.min(0.5, shift));
  if (refinedTau <= 0) return null;

  const frequency = sampleRate / refinedTau;
  const midi = 69 + 12 * Math.log2(frequency / 440);
  return {
    midi: Math.round(Math.min(127, Math.max(0, midi))),
    clarity: Math.min(1, Math.max(0, bestVal)),
  };
}

function* analyze(
  samples: Float32Array,
  sampleRate: number,
  drums: Float32Array,
  drumRate: number,
  isIsolatedDrums: boolean,
): Generator<number, AudioAnalysisData> {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('音频采样率无效');
  const duration = samples.length / sampleRate;
  const rawDrumOnsets: AudioAnalysisData['drumOnsets'] = [];
  const rmsTimeline: AudioAnalysisData['rmsTimeline'] = [];
  const melodyContour: AudioAnalysisData['melodyContour'] = [];
  const drumLength = Math.min(drums.length, Math.ceil(duration * drumRate));
  const totalSamples = samples.length + drumLength;
  if (totalSamples === 0) {
    return { duration, bpm: 120, firstBeat: 0, beatReliable: false, drumOnsets: [], rmsTimeline, melodyContour };
  }

  const drumFrame = Math.max(1, Math.round(drumRate * 0.01));
  const drumFrameDuration = drumFrame / drumRate;
  const bassAlpha = filterCoefficient(155, drumRate);
  const dcAlpha = filterCoefficient(24, drumRate);
  const midLowAlpha = filterCoefficient(250, drumRate);
  const split = Math.PI * Math.min(2200, drumRate * 0.42) / drumRate;
  const midHighAlpha = split / (1 + split);

  let bass = 0;
  let low = 0;
  let dc = 0;
  let midLow = 0;
  let midSmooth = 0;

  let lowPower = 0;
  let midPower = 0;
  let highPower = 0;
  let prevLowEnergy = 0;
  let prevMidEnergy = 0;
  let prevHighEnergy = 0;

  let lowNoise = 0;
  let prevLowFlux = 0;
  let lowPeak = { time: 0, value: 0, threshold: Infinity };

  let snareNoise = 0;
  let prevSnareFlux = 0;
  let snarePeak = { time: 0, value: 0, threshold: Infinity, highFlux: 0 };

  const onsetEnv: number[] = [];
  const snareMultiplier = isIsolatedDrums ? 3.2 : 4.4;
  const snareFloor = isIsolatedDrums ? 0.0012 : 0.0028;

  for (let i = 0; i < drumLength; i++) {
    const sample = drums[i];
    // Low band (24–155 Hz): kick drum body
    bass += bassAlpha * (sample - bass);
    low += bassAlpha * (bass - low);
    dc += dcAlpha * (low - dc);
    const lowOut = low - dc;
    lowPower += lowOut * lowOut;

    // Mid (250–2200 Hz) & High (>2200 Hz) bands: snare, clap, sharp percussion
    midLow += midLowAlpha * (sample - midLow);
    const above250 = sample - midLow;
    // Trapezoidal low/high split keeps the high residual from collapsing at low sample rates.
    const midDelta = midHighAlpha * (above250 - midSmooth);
    const midOut = midSmooth + midDelta;
    midSmooth = midOut + midDelta;
    const highOut = above250 - midOut;
    midPower += midOut * midOut;
    highPower += highOut * highOut;

    const frameEnd = (i + 1) % drumFrame === 0 || i + 1 === drumLength;
    if (frameEnd) {
      const count = (i % drumFrame) + 1;
      const lowEnergy = Math.sqrt(lowPower / count);
      const midEnergy = Math.sqrt(midPower / count);
      const highEnergy = Math.sqrt(highPower / count);

      const lowFlux = Math.max(0, lowEnergy - prevLowEnergy);
      const midFlux = Math.max(0, midEnergy - prevMidEnergy);
      const highFlux = Math.max(0, highEnergy - prevHighEnergy);
      const snareFlux = midFlux * 0.55 + highFlux * 0.90;
      onsetEnv.push(lowFlux * 1.15 + snareFlux * 0.85);

      // Confirm low-band peak (kick)
      if (lowPeak.value > lowPeak.threshold && lowPeak.value >= prevLowFlux && lowPeak.value > lowFlux) {
        rawDrumOnsets.push({
          time: Math.max(0, lowPeak.time - DRUM_DETECTION_DELAY),
          strength: Math.min(1, lowPeak.value * 8),
          band: 'low',
        });
      }
      prevLowFlux = lowPeak.value;
      const frameCenter = (i - (i % drumFrame) / 2) / drumRate + drumFrameDuration;
      lowPeak = {
        time: frameCenter,
        value: lowFlux,
        threshold: Math.max(0.00035, lowNoise * 3.2),
      };
      lowNoise += 0.065 * (lowFlux - lowNoise);

      // Confirm mid/high-band peak (snare / clap / rimshot)
      const snareQualified = isIsolatedDrums || snarePeak.highFlux > 0.0006 || snarePeak.value > snarePeak.threshold * 1.35;
      if (
        snareQualified &&
        snarePeak.value > snarePeak.threshold &&
        snarePeak.value >= prevSnareFlux &&
        snarePeak.value > snareFlux
      ) {
        const band: DrumBand = snarePeak.highFlux * 0.90 >= snarePeak.value * 0.55 ? 'high' : 'mid';
        rawDrumOnsets.push({
          time: Math.max(0, snarePeak.time - SNARE_DETECTION_DELAY),
          strength: Math.min(1, snarePeak.value * 6.5),
          band,
        });
      }
      prevSnareFlux = snarePeak.value;
      snarePeak = {
        time: frameCenter,
        value: snareFlux,
        threshold: Math.max(snareFloor, snareNoise * snareMultiplier),
        highFlux,
      };
      snareNoise += 0.065 * (snareFlux - snareNoise);

      prevLowEnergy = lowEnergy;
      prevMidEnergy = midEnergy;
      prevHighEnergy = highEnergy;
      lowPower = 0;
      midPower = 0;
      highPower = 0;
    }
    if ((i + 1) % SAMPLE_CHUNK === 0) yield (i + 1) / totalSamples;
  }

  if (lowPeak.value > lowPeak.threshold && lowPeak.value > prevLowFlux) {
    rawDrumOnsets.push({
      time: Math.max(0, lowPeak.time - DRUM_DETECTION_DELAY),
      strength: Math.min(1, lowPeak.value * 8),
      band: 'low',
    });
  }
  const finalSnareQualified = isIsolatedDrums || snarePeak.highFlux > 0.0006 || snarePeak.value > snarePeak.threshold * 1.35;
  if (finalSnareQualified && snarePeak.value > snarePeak.threshold && snarePeak.value > prevSnareFlux) {
    const band: DrumBand = snarePeak.highFlux * 0.90 >= snarePeak.value * 0.55 ? 'high' : 'mid';
    rawDrumOnsets.push({
      time: Math.max(0, snarePeak.time - SNARE_DETECTION_DELAY),
      strength: Math.min(1, snarePeak.value * 6.5),
      band,
    });
  }

  rawDrumOnsets.sort((a, b) => a.time - b.time);
  const drumOnsets: AudioAnalysisData['drumOnsets'] = [];
  let clusterStart = -Infinity;
  for (const hit of rawDrumOnsets) {
    const previous = drumOnsets.at(-1);
    if (!previous || hit.time - clusterStart >= 0.10) {
      clusterStart = hit.time;
      drumOnsets.push(hit);
    } else if (hit.band === 'low' && previous.band !== 'low' && hit.strength >= previous.strength * 0.85) {
      drumOnsets[drumOnsets.length - 1] = { ...hit, strength: Math.max(previous.strength, hit.strength) };
    } else if (hit.strength > previous.strength) {
      drumOnsets[drumOnsets.length - 1] = hit;
    }
  }
  yield drumLength / totalSamples;

  const rmsHop = Math.max(1, Math.round(sampleRate * 0.25));
  const rmsWindow = Math.max(rmsHop, Math.round(sampleRate * 0.375));
  const melodyFrame = Math.max(1, Math.round(sampleRate * 0.125));
  const lowAlpha = filterCoefficient(110, sampleRate);
  const highAlpha = filterCoefficient(Math.min(2400, sampleRate * 0.45), sampleRate);
  const pitchDecim = Math.max(1, Math.floor(sampleRate / 12000));
  const pitchRate = sampleRate / pitchDecim;
  const pitchBuf = new Float32Array(Math.ceil(melodyFrame / pitchDecim) + 2);

  let fullPower = 0;
  let melodyPower = 0;
  let background = 0;
  let filtered = 0;
  let crossings = 0;
  let pitchLen = 0;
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
    if ((i % melodyFrame) % pitchDecim === 0 && pitchLen < pitchBuf.length) {
      pitchBuf[pitchLen++] = filtered;
    }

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
      let clarity = 0;
      let framePitch = midiPitch;
      if (energy > 0.001) {
        const nsdfPitch = estimatePitchNsdf(pitchBuf, pitchLen, pitchRate);
        if (nsdfPitch && nsdfPitch.clarity >= 0.35) {
          clarity = nsdfPitch.clarity;
          midiPitch = hasPitch
            ? midiPitch + Math.min(7, Math.max(-7, nsdfPitch.midi - midiPitch))
            : nsdfPitch.midi;
          hasPitch = true;
          framePitch = midiPitch;
        } else {
          hasPitch = false;
          if (crossings > 1) {
            const frequency = crossings * sampleRate / (2 * count);
            const midi = 69 + 12 * Math.log2(frequency / 440);
            framePitch = Math.round(Math.min(127, Math.max(0, midi)));
            clarity = nsdfPitch?.clarity ?? 0.2;
          }
        }
      } else {
        hasPitch = false;
      }
      melodyContour.push({
        time: (i + 1 - count / 2) / sampleRate,
        midiPitch: framePitch,
        energy,
        clarity,
      });
      crossings = 0;
      melodyPower = 0;
      pitchLen = 0;
    }
    if ((i + 1) % SAMPLE_CHUNK === 0) yield (drumLength + i + 1) / totalSamples;
  }

  const { bpm, firstBeat, beatReliable } = estimateBeatGrid(onsetEnv, drumFrameDuration, drumOnsets);
  return { duration, bpm, firstBeat, beatReliable, drumOnsets, rmsTimeline, melodyContour };
}

export function analyzePcmData(
  samples: Float32Array,
  sampleRate: number,
  onProgress?: (pct: number) => void,
  drumSamples?: Float32Array,
): AudioAnalysisData {
  const isIsolatedDrums = Boolean(drumSamples && drumSamples !== samples);
  const operation = analyze(samples, sampleRate, drumSamples ?? samples, sampleRate, isIsolatedDrums);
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

  const operation = analyze(
    mono,
    buffer.sampleRate,
    drums,
    drumBuffer?.sampleRate ?? buffer.sampleRate,
    Boolean(drumBuffer),
  );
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

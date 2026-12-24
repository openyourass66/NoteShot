import { describe, expect, it } from 'vitest';
import { BUILTIN_TRACKS, generateBuiltinTrack } from '../src/audio/builtinTracks';
import {
  SENSITIVITY_PROFILES,
  computeCmPer360,
  convertSensitivity,
  horizontalToVerticalFov,
  radiansPerMouseCount,
} from '../src/game/sensitivity';

function mockAudioContext(sampleRate = 22050): AudioContext {
  return {
    sampleRate,
    createBuffer: (channels: number, length: number, rate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate: rate,
        duration: length / rate,
        getChannelData: (idx: number) => data[idx],
      } as unknown as AudioBuffer;
    },
  } as unknown as AudioContext;
}

describe('Aimlabs 风格 FPS 灵敏度换算与 FOV', () => {
  it('Valorant / CS2 / Apex / OW2 换算后保持一致的 cm/360°', () => {
    const dpi = 800;
    const valSens = 0.4;
    const baseCm = computeCmPer360('valorant', valSens, dpi);
    // Valorant 0.4 @ 800 DPI => 360 / (0.4 * 0.07) / 800 * 2.54 ≈ 40.82 cm/360
    expect(baseCm).toBeCloseTo(40.82, 1);

    for (const profile of SENSITIVITY_PROFILES) {
      const converted = convertSensitivity('valorant', valSens, profile.id);
      const convertedCm = computeCmPer360(profile.id, converted, dpi);
      expect(Math.abs(convertedCm - baseCm)).toBeLessThan(0.8);
    }
  });

  it('原生 NoteShot 灵敏度 1.0 保持原有 0.0021 rad/count 兼容手感', () => {
    expect(radiansPerMouseCount('noteshot', 1.0)).toBeCloseTo(0.0021, 6);
  });

  it('水平 FOV 转垂直 FOV 在 16:9 下给出合理的 Three.js 视场角', () => {
    const vFov = horizontalToVerticalFov(103, 16 / 9);
    expect(vFov).toBeGreaterThan(68);
    expect(vFov).toBeLessThan(73);
    expect(horizontalToVerticalFov(110, 16 / 9)).toBeGreaterThan(vFov);
  });
});

describe('扩充内置曲目列表', () => {
  it('包含 8 首不同速度与难度的内置曲目，且全部可正常合成关卡', async () => {
    expect(BUILTIN_TRACKS.length).toBe(8);
    const ctx = mockAudioContext();
    const seenIds = new Set<string>();

    for (const track of BUILTIN_TRACKS) {
      expect(seenIds.has(track.id)).toBe(false);
      seenIds.add(track.id);
      const bundle = await generateBuiltinTrack(track.id, ctx);
      expect(bundle.title).toBe(track.title);
      expect(bundle.level.targets.length).toBeGreaterThan(20);
      expect(bundle.audioBuffer.duration).toBeGreaterThan(30);
    }
  });
});

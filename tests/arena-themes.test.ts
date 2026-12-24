import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LOBBY_BGM_TRACKS, getTrackForPalette } from '../src/audio/lobbyBgm';
import { buildArena } from '../src/game/arenaBuilder';
import {
  ARENA_ARCHITECTURES,
  ARENA_ATMOSPHERES,
  ARENA_PALETTES,
  contrastRatio,
  createThemeCombo,
  getAllValidThemeCombos,
  isCompatibleTheme,
  pickRandomThemeCombo,
} from '../src/game/arenaThemes';

describe('靶场主题三层组合系统', () => {
  it('提供丰富的场景架构、配色与氛围组合，且仅保留兼容搭配', () => {
    expect(ARENA_ARCHITECTURES.length).toBeGreaterThanOrEqual(10);
    expect(ARENA_PALETTES.length).toBeGreaterThanOrEqual(12);
    expect(ARENA_ATMOSPHERES.length).toBeGreaterThanOrEqual(9);

    const all = getAllValidThemeCombos();
    expect(all.length).toBeGreaterThan(800);
    const uniqueKeys = new Set(all.map((combo) => combo.key));
    expect(uniqueKeys.size).toBe(all.length);

    expect(isCompatibleTheme('minimal_lab', 'studio_white', 'floating_motes')).toBe(true);
    expect(isCompatibleTheme('desert_monolith', 'solar_sand', 'drifting_petals')).toBe(true);
    expect(isCompatibleTheme('orbital_deck', 'studio_white', 'starfield_warp')).toBe(false);
    expect(isCompatibleTheme('volcanic_forge', 'studio_white', 'rising_embers')).toBe(false);
    expect(isCompatibleTheme('volcanic_forge', 'solar_sand', 'rising_embers')).toBe(false);
  });

  it('每套配色的主旋律与鼓点靶球相对背景墙均有高对比度，且彼此色差明显', () => {
    for (const palette of ARENA_PALETTES) {
      const melodyWallContrast = contrastRatio(palette.targets.melody, palette.wall);
      const drumWallContrast = contrastRatio(palette.targets.drum, palette.wall);
      const melodySkyContrast = contrastRatio(palette.targets.melody, palette.sky);
      const drumSkyContrast = contrastRatio(palette.targets.drum, palette.sky);

      expect(melodyWallContrast, `${palette.id} melody vs wall`).toBeGreaterThanOrEqual(4.5);
      expect(drumWallContrast, `${palette.id} drum vs wall`).toBeGreaterThanOrEqual(4.5);
      expect(melodySkyContrast, `${palette.id} melody vs sky`).toBeGreaterThanOrEqual(4.5);
      expect(drumSkyContrast, `${palette.id} drum vs sky`).toBeGreaterThanOrEqual(4.5);
      expect(palette.targets.melody).not.toBe(palette.targets.drum);
    }
  });

  it('随机组合在传入当前主题时优先避开重复架构与配色，并保持合法', () => {
    const first = createThemeCombo('cyber_bay', 'neon_cyber', 'floating_motes');
    const seenKeys = new Set<string>();

    for (let i = 0; i < 40; i++) {
      const next = pickRandomThemeCombo({
        avoidKey: first.key,
        avoidArchitecture: first.architecture.id,
        avoidPalette: first.palette.id,
        rng: () => (i * 0.271828) % 1,
      });
      expect(isCompatibleTheme(next.architecture.id, next.palette.id, next.atmosphere.id)).toBe(true);
      expect(next.key).not.toBe(first.key);
      expect(next.architecture.id).not.toBe(first.architecture.id);
      expect(next.palette.id).not.toBe(first.palette.id);
      seenKeys.add(next.key);
    }
    expect(seenKeys.size).toBeGreaterThan(15);
  });

  it('所有场景架构与氛围特效都能正常构建、驱动动画并无错销毁', () => {
    const samples = [
      createThemeCombo('cyber_bay', 'neon_cyber', 'floating_motes'),
      createThemeCombo('synth_highway', 'sunset_vapor', 'starfield_warp'),
      createThemeCombo('arctic_spire', 'glacier_aurora', 'aurora_ribbons'),
      createThemeCombo('orbital_deck', 'sakura_night', 'orbit_rings'),
      createThemeCombo('volcanic_forge', 'molten_obsidian', 'rising_embers'),
      createThemeCombo('minimal_lab', 'studio_white', 'digital_rain'),
      createThemeCombo('minimal_lab', 'emerald_matrix', 'floating_motes'),
      createThemeCombo('neon_torii', 'royal_gilded', 'drifting_petals'),
      createThemeCombo('cathedral_vault', 'amethyst_void', 'sonic_waves'),
      createThemeCombo('abyssal_dome', 'abyssal_tide', 'plasma_arcs'),
      createThemeCombo('desert_monolith', 'solar_sand', 'drifting_petals'),
      createThemeCombo('cyber_bay', 'acid_lime', 'plasma_arcs'),
    ];

    const scene = new THREE.Scene();
    for (const combo of samples) {
      const handle = buildArena(scene, combo);
      expect(scene.children).toContain(handle.root);
      expect(handle.root.children.length).toBeGreaterThan(3);

      handle.update({ dt: 0.016, seconds: 1.5, pulse: 0.8, energy: 0.65, comboTier: 2 });
      handle.update({ dt: 0.016, seconds: 3.2, pulse: 0.2, energy: 1.0, comboTier: 3 });

      handle.dispose();
      expect(scene.children).not.toContain(handle.root);
    }
  });

  it('每套配色都映射到有效的主页 BGM 曲目', () => {
    const validIds = new Set(LOBBY_BGM_TRACKS.map((t) => t.id));
    expect(LOBBY_BGM_TRACKS.length).toBeGreaterThanOrEqual(4);
    for (const palette of ARENA_PALETTES) {
      const trackId = getTrackForPalette(palette.id);
      expect(validIds.has(trackId), `${palette.id} -> ${trackId}`).toBe(true);
    }
  });
});

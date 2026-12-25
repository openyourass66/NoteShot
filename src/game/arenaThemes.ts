import type { LevelTarget, TargetColorMode } from '../types';

export type ArenaArchitectureId =
  | 'cyber_bay'
  | 'synth_highway'
  | 'arctic_spire'
  | 'orbital_deck'
  | 'volcanic_forge'
  | 'minimal_lab'
  | 'neon_torii'
  | 'cathedral_vault'
  | 'abyssal_dome'
  | 'desert_monolith';

export type ArenaPaletteId =
  | 'neon_cyber'
  | 'sunset_vapor'
  | 'glacier_aurora'
  | 'molten_obsidian'
  | 'sakura_night'
  | 'emerald_matrix'
  | 'studio_white'
  | 'royal_gilded'
  | 'abyssal_tide'
  | 'amethyst_void'
  | 'acid_lime'
  | 'solar_sand';

export type ArenaAtmosphereId =
  | 'floating_motes'
  | 'starfield_warp'
  | 'aurora_ribbons'
  | 'rising_embers'
  | 'digital_rain'
  | 'orbit_rings'
  | 'drifting_petals'
  | 'plasma_arcs'
  | 'sonic_waves';

export interface ArenaArchitectureMeta {
  id: ArenaArchitectureId;
  name: string;
  subtitle: string;
}

export interface ArenaAtmosphereMeta {
  id: ArenaAtmosphereId;
  name: string;
  subtitle: string;
}

export interface ArenaTargetPalette {
  melody: number;
  drum: number;
  accentMelody: number;
  accentDrum: number;
  coreArmed: number;
  ringArmed: number;
  harmonic: number;
  critFlash: number;
  shieldFlash: number;
  missTracer: number;
  ripples: readonly [number, number, number];
}

export interface ArenaViewmodelPalette {
  tierAccents: readonly [number, number, number, number];
  rimKeyColor: number;
  rimFillColor: number;
  slideColor: number;
  frameColor: number;
  sightColor: number;
}

export interface ArenaUiPalette {
  accentPrimary: string;
  accentSecondary: string;
  accentGlow: string;
  bgCanvas: string;
  swatch: readonly [string, string, string];
}

export interface ArenaPaletteSpec {
  id: ArenaPaletteId;
  name: string;
  isLight: boolean;
  compatibleArchitectures?: readonly ArenaArchitectureId[];
  compatibleAtmospheres?: readonly ArenaAtmosphereId[];
  sky: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  floor: number;
  gridPrimary: number;
  gridSecondary: number;
  gridOpacity: number;
  wall: number;
  wallOpacity: number;
  guideLine: number;
  guideOpacity: number;
  structurePrimary: number;
  structureSecondary: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  dirColor: number;
  dirIntensity: number;
  exposure: number;
  stageCool: readonly [number, number];
  stageWarm: readonly [number, number];
  targets: ArenaTargetPalette;
  viewmodel: ArenaViewmodelPalette;
  ui: ArenaUiPalette;
}

export interface ArenaThemeCombo {
  key: string;
  label: string;
  shortLabel: string;
  architecture: ArenaArchitectureMeta;
  palette: ArenaPaletteSpec;
  atmosphere: ArenaAtmosphereMeta;
}

export const ARENA_ARCHITECTURES: readonly ArenaArchitectureMeta[] = [
  {
    id: 'cyber_bay',
    name: '赛博光棱棚',
    subtitle: '弧形光电幕墙与双侧共鸣光柱',
  },
  {
    id: 'synth_highway',
    name: '合成波落日道',
    subtitle: '条纹复古落日、远山线框与光轨拱门',
  },
  {
    id: 'arctic_spire',
    name: '极地冰晶回廊',
    subtitle: '低多面冰晶尖塔与六边形悬浮棱环',
  },
  {
    id: 'orbital_deck',
    name: '星际轨道穹顶',
    subtitle: '舰桥观察穹顶、星环巨构与雷达地弧',
  },
  {
    id: 'volcanic_forge',
    name: '熔岩锻炉祭坛',
    subtitle: '黑曜熔纹石柱、锻炉悬环与裂谷微光',
  },
  {
    id: 'minimal_lab',
    name: '极简精密训练室',
    subtitle: '柔光顶灯带、精密刻度弧墙与电竞格栅',
  },
  {
    id: 'neon_torii',
    name: '赛博鸟居庭院',
    subtitle: '重檐霓虹鸟居、悬浮灯龛与光影参道',
  },
  {
    id: 'cathedral_vault',
    name: '光翼圣殿穹廊',
    subtitle: '尖拱光肋穹顶、彩绘光窗与殿堂长廊',
  },
  {
    id: 'abyssal_dome',
    name: '深海穹顶回廊',
    subtitle: '深潜耐压拱肋、荧光礁柱与海底焦散光束',
  },
  {
    id: 'desert_monolith',
    name: '星门金字塔遗址',
    subtitle: '双侧黑曜方尖碑、悬空星环门与远丘光棱',
  },
] as const;

export const ARENA_ATMOSPHERES: readonly ArenaAtmosphereMeta[] = [
  {
    id: 'floating_motes',
    name: '浮光微尘',
    subtitle: '随节拍呼吸起伏的柔光粒子',
  },
  {
    id: 'starfield_warp',
    name: '星穹流光',
    subtitle: '深空繁星与高能径向跃迁光痕',
  },
  {
    id: 'aurora_ribbons',
    name: '极光帷幕',
    subtitle: '穹顶高空流淌的律动极光带',
  },
  {
    id: 'rising_embers',
    name: '跃动余烬',
    subtitle: '沿靶场两侧盘旋升腾的炽热星火',
  },
  {
    id: 'digital_rain',
    name: '数据流雨',
    subtitle: '外圈垂落的赛博能量流光束',
  },
  {
    id: 'orbit_rings',
    name: '轨环星屑',
    subtitle: '悬浮旋转的几何晶屑与脉冲天环',
  },
  {
    id: 'drifting_petals',
    name: '流光花瓣',
    subtitle: '随风旋舞飘落的发光樱瓣与晶叶',
  },
  {
    id: 'plasma_arcs',
    name: '脉冲电弧',
    subtitle: '双翼高压节点间跃动闪烁的等离子闪电',
  },
  {
    id: 'sonic_waves',
    name: '声波律动环',
    subtitle: '自穹顶远端随节拍扩散的同心能量波纹',
  },
] as const;

export const ARENA_PALETTES: readonly ArenaPaletteSpec[] = [
  {
    id: 'neon_cyber',
    name: '霓虹深空',
    isLight: false,
    sky: 0x060b18,
    fogColor: 0x060b18,
    fogNear: 15,
    fogFar: 36,
    floor: 0x070e20,
    gridPrimary: 0x00e5ff,
    gridSecondary: 0x2454a3,
    gridOpacity: 0.44,
    wall: 0x0c152a,
    wallOpacity: 0.96,
    guideLine: 0x5176ba,
    guideOpacity: 0.24,
    structurePrimary: 0x122242,
    structureSecondary: 0x20407a,
    hemiSky: 0xadcbff,
    hemiGround: 0x272447,
    hemiIntensity: 1.15,
    dirColor: 0xfcf4ff,
    dirIntensity: 1.9,
    exposure: 1.12,
    stageCool: [0x1cc5ff, 0x9e61ff],
    stageWarm: [0xff5278, 0xffb24c],
    targets: {
      melody: 0x00e5ff,
      drum: 0xff3d71,
      accentMelody: 0xff4d83,
      accentDrum: 0xffc66c,
      coreArmed: 0xf6ffff,
      ringArmed: 0xeefdff,
      harmonic: 0xa8ffff,
      critFlash: 0xfff3b0,
      shieldFlash: 0xffb703,
      missTracer: 0xe2efff,
      ripples: [0xcfffff, 0x7df4ff, 0x47cfff],
    },
    viewmodel: {
      tierAccents: [0x00e5ff, 0x38bdf8, 0xffb703, 0xff3d71],
      rimKeyColor: 0xdbeafe,
      rimFillColor: 0x38bdf8,
      slideColor: 0x334155,
      frameColor: 0x1e293b,
      sightColor: 0x4bf0ff,
    },
    ui: {
      accentPrimary: '#00e5ff',
      accentSecondary: '#ff3d71',
      accentGlow: 'rgba(0, 229, 255, 0.34)',
      bgCanvas: '#060b18',
      swatch: ['#060b18', '#00e5ff', '#ff3d71'],
    },
  },
  {
    id: 'sunset_vapor',
    name: '落日余晖',
    isLight: false,
    sky: 0x140826,
    fogColor: 0x1b0b31,
    fogNear: 15,
    fogFar: 38,
    floor: 0x120722,
    gridPrimary: 0xff4fd8,
    gridSecondary: 0x6c2bd9,
    gridOpacity: 0.46,
    wall: 0x1d0e36,
    wallOpacity: 0.9,
    guideLine: 0xb968ff,
    guideOpacity: 0.23,
    structurePrimary: 0x261248,
    structureSecondary: 0x5c2280,
    hemiSky: 0xffc7f2,
    hemiGround: 0x3d1852,
    hemiIntensity: 1.2,
    dirColor: 0xffe4c4,
    dirIntensity: 1.95,
    exposure: 1.14,
    stageCool: [0xff4fd8, 0x7b5cff],
    stageWarm: [0xff9a3c, 0xff3d77],
    targets: {
      melody: 0x2ef2ff,
      drum: 0xffbe2e,
      accentMelody: 0xff6be6,
      accentDrum: 0xfff08a,
      coreArmed: 0xffffff,
      ringArmed: 0xfff3d6,
      harmonic: 0x99f6ff,
      critFlash: 0xfff6b8,
      shieldFlash: 0xff9f1c,
      missTracer: 0xf4d9ff,
      ripples: [0xfff0c2, 0x80f5ff, 0xff7ae5],
    },
    viewmodel: {
      tierAccents: [0xff4fd8, 0x2ef2ff, 0xffbe2e, 0xff477e],
      rimKeyColor: 0xffd6f5,
      rimFillColor: 0xff7a59,
      slideColor: 0x3d2c54,
      frameColor: 0x221636,
      sightColor: 0x2ef2ff,
    },
    ui: {
      accentPrimary: '#ff5cd6',
      accentSecondary: '#ffbe2e',
      accentGlow: 'rgba(255, 92, 214, 0.36)',
      bgCanvas: '#140826',
      swatch: ['#140826', '#ff5cd6', '#ffbe2e'],
    },
  },
  {
    id: 'glacier_aurora',
    name: '极光冰蓝',
    isLight: false,
    sky: 0x061524,
    fogColor: 0x071a2b,
    fogNear: 15,
    fogFar: 38,
    floor: 0x081b2d,
    gridPrimary: 0x45f3d8,
    gridSecondary: 0x1c658c,
    gridOpacity: 0.42,
    wall: 0x0c2238,
    wallOpacity: 0.92,
    guideLine: 0x6bc7eb,
    guideOpacity: 0.24,
    structurePrimary: 0x153957,
    structureSecondary: 0x2d6d94,
    hemiSky: 0xc8f4ff,
    hemiGround: 0x17324d,
    hemiIntensity: 1.25,
    dirColor: 0xe6fbff,
    dirIntensity: 2.0,
    exposure: 1.14,
    stageCool: [0x38f2d4, 0x5cb8ff],
    stageWarm: [0x7c7cff, 0x36e69c],
    targets: {
      melody: 0x38ffb8,
      drum: 0xff4f8b,
      accentMelody: 0x80f5ff,
      accentDrum: 0xffbe55,
      coreArmed: 0xf4fffe,
      ringArmed: 0xdffef8,
      harmonic: 0x8effe0,
      critFlash: 0xfff5b8,
      shieldFlash: 0xffc857,
      missTracer: 0xd9f7ff,
      ripples: [0xd6fff4, 0x62f5d8, 0x52c4ff],
    },
    viewmodel: {
      tierAccents: [0x38ffb8, 0x52c4ff, 0xa78bfa, 0xff4f8b],
      rimKeyColor: 0xd9fbff,
      rimFillColor: 0x38f2d4,
      slideColor: 0x354e63,
      frameColor: 0x1a2e40,
      sightColor: 0x38ffb8,
    },
    ui: {
      accentPrimary: '#38ffb8',
      accentSecondary: '#52c4ff',
      accentGlow: 'rgba(56, 255, 184, 0.32)',
      bgCanvas: '#061524',
      swatch: ['#061524', '#38ffb8', '#52c4ff'],
    },
  },
  {
    id: 'molten_obsidian',
    name: '黑曜熔金',
    isLight: false,
    sky: 0x120908,
    fogColor: 0x190b08,
    fogNear: 14.5,
    fogFar: 35,
    floor: 0x140a09,
    gridPrimary: 0xff6b2b,
    gridSecondary: 0x7a2315,
    gridOpacity: 0.46,
    wall: 0x1c100f,
    wallOpacity: 0.95,
    guideLine: 0xc26138,
    guideOpacity: 0.24,
    structurePrimary: 0x261614,
    structureSecondary: 0x542419,
    hemiSky: 0xffd2b3,
    hemiGround: 0x3d140c,
    hemiIntensity: 1.15,
    dirColor: 0xffe8d1,
    dirIntensity: 1.95,
    exposure: 1.14,
    stageCool: [0xff7b29, 0xe83b3b],
    stageWarm: [0xffc940, 0xff5126],
    targets: {
      melody: 0x00e8ff,
      drum: 0xffb703,
      accentMelody: 0x6cf2ff,
      accentDrum: 0xff5a36,
      coreArmed: 0xffffff,
      ringArmed: 0xfff4d4,
      harmonic: 0x8ef7ff,
      critFlash: 0xfff3b0,
      shieldFlash: 0xff9f1c,
      missTracer: 0xffe4cc,
      ripples: [0xfff0c4, 0xffb85c, 0x45e8ff],
    },
    viewmodel: {
      tierAccents: [0xff7b29, 0xffb703, 0x00e8ff, 0xff3d5a],
      rimKeyColor: 0xffe3cc,
      rimFillColor: 0xff6b2b,
      slideColor: 0x3b3130,
      frameColor: 0x1f1918,
      sightColor: 0xffb703,
    },
    ui: {
      accentPrimary: '#ff8a3d',
      accentSecondary: '#00e8ff',
      accentGlow: 'rgba(255, 138, 61, 0.35)',
      bgCanvas: '#120908',
      swatch: ['#120908', '#ff8a3d', '#00e8ff'],
    },
  },
  {
    id: 'sakura_night',
    name: '绯樱月夜',
    isLight: false,
    sky: 0x0d0a1f,
    fogColor: 0x110d29,
    fogNear: 15,
    fogFar: 37,
    floor: 0x0f0b24,
    gridPrimary: 0xff79b0,
    gridSecondary: 0x4d3c8c,
    gridOpacity: 0.42,
    wall: 0x161130,
    wallOpacity: 0.94,
    guideLine: 0xa485d9,
    guideOpacity: 0.24,
    structurePrimary: 0x201945,
    structureSecondary: 0x46357a,
    hemiSky: 0xffd9ec,
    hemiGround: 0x291e4f,
    hemiIntensity: 1.2,
    dirColor: 0xfff0f8,
    dirIntensity: 1.9,
    exposure: 1.12,
    stageCool: [0xff85b8, 0x8c7aff],
    stageWarm: [0xff528b, 0xffcb6b],
    targets: {
      melody: 0x4de6ff,
      drum: 0xff5c93,
      accentMelody: 0xa6f4ff,
      accentDrum: 0xffd166,
      coreArmed: 0xfffafc,
      ringArmed: 0xffe8f3,
      harmonic: 0xb2f5ff,
      critFlash: 0xfff3b0,
      shieldFlash: 0xffb703,
      missTracer: 0xf7def0,
      ripples: [0xffe0ef, 0xff85b8, 0x6ce8ff],
    },
    viewmodel: {
      tierAccents: [0xff85b8, 0x4de6ff, 0xffcb6b, 0xff3d71],
      rimKeyColor: 0xffe6f4,
      rimFillColor: 0xff79b0,
      slideColor: 0x3b3556,
      frameColor: 0x201c36,
      sightColor: 0xff85b8,
    },
    ui: {
      accentPrimary: '#ff85b8',
      accentSecondary: '#4de6ff',
      accentGlow: 'rgba(255, 133, 184, 0.34)',
      bgCanvas: '#0d0a1f',
      swatch: ['#0d0a1f', '#ff85b8', '#4de6ff'],
    },
  },
  {
    id: 'emerald_matrix',
    name: '翡翠量子',
    isLight: false,
    sky: 0x041310,
    fogColor: 0x051814,
    fogNear: 15,
    fogFar: 36,
    floor: 0x061a15,
    gridPrimary: 0x1ee89b,
    gridSecondary: 0x13634a,
    gridOpacity: 0.44,
    wall: 0x09211b,
    wallOpacity: 0.95,
    guideLine: 0x3fa885,
    guideOpacity: 0.24,
    structurePrimary: 0x0f2e26,
    structureSecondary: 0x1d5948,
    hemiSky: 0xb8ffe2,
    hemiGround: 0x103329,
    hemiIntensity: 1.18,
    dirColor: 0xeafff7,
    dirIntensity: 1.9,
    exposure: 1.12,
    stageCool: [0x1ee89b, 0x00c8d7],
    stageWarm: [0xb4ff39, 0x26f7c2],
    targets: {
      melody: 0x4cf4ff,
      drum: 0xff5e3a,
      accentMelody: 0x99fbff,
      accentDrum: 0xffc845,
      coreArmed: 0xf7ffff,
      ringArmed: 0xe6fff9,
      harmonic: 0x8fffe0,
      critFlash: 0xfff5b0,
      shieldFlash: 0xffb703,
      missTracer: 0xd4fff0,
      ripples: [0xd9fff2, 0x52f2c8, 0x4cf4ff],
    },
    viewmodel: {
      tierAccents: [0x1ee89b, 0x4cf4ff, 0xffc845, 0xff5e3a],
      rimKeyColor: 0xd4fff0,
      rimFillColor: 0x1ee89b,
      slideColor: 0x2a423c,
      frameColor: 0x152622,
      sightColor: 0x1ee89b,
    },
    ui: {
      accentPrimary: '#1ee89b',
      accentSecondary: '#ff5e3a',
      accentGlow: 'rgba(30, 232, 155, 0.34)',
      bgCanvas: '#041310',
      swatch: ['#041310', '#1ee89b', '#ff5e3a'],
    },
  },
  {
    id: 'studio_white',
    name: '极简光室',
    isLight: true,
    compatibleArchitectures: ['minimal_lab', 'arctic_spire', 'cyber_bay', 'cathedral_vault', 'neon_torii'],
    compatibleAtmospheres: ['floating_motes', 'orbit_rings', 'aurora_ribbons', 'digital_rain', 'drifting_petals', 'sonic_waves'],
    sky: 0xdde6f2,
    fogColor: 0xdde6f2,
    fogNear: 18,
    fogFar: 44,
    floor: 0xcad6e6,
    gridPrimary: 0x3b82f6,
    gridSecondary: 0x8ea3bf,
    gridOpacity: 0.42,
    wall: 0xdce5f0,
    wallOpacity: 0.96,
    guideLine: 0x64748b,
    guideOpacity: 0.32,
    structurePrimary: 0xb9c9dd,
    structureSecondary: 0x7c93b2,
    hemiSky: 0xffffff,
    hemiGround: 0x9fb3cc,
    hemiIntensity: 1.45,
    dirColor: 0xffffff,
    dirIntensity: 1.45,
    exposure: 1.0,
    stageCool: [0x0284c7, 0x4f46e5],
    stageWarm: [0xe11d48, 0xd97706],
    targets: {
      melody: 0x004ec4,
      drum: 0xb80038,
      accentMelody: 0x4f46e5,
      accentDrum: 0xea580c,
      coreArmed: 0xfff8d6,
      ringArmed: 0x0f172a,
      harmonic: 0x0284c7,
      critFlash: 0xf59e0b,
      shieldFlash: 0xd97706,
      missTracer: 0x334155,
      ripples: [0x0284c7, 0x3b82f6, 0x6366f1],
    },
    viewmodel: {
      tierAccents: [0x0284c7, 0x4f46e5, 0xd97706, 0xe11d48],
      rimKeyColor: 0xffffff,
      rimFillColor: 0x93c5fd,
      slideColor: 0x475569,
      frameColor: 0x1e293b,
      sightColor: 0x0284c7,
    },
    ui: {
      accentPrimary: '#0284c7',
      accentSecondary: '#e11d48',
      accentGlow: 'rgba(2, 132, 199, 0.34)',
      bgCanvas: '#dde6f2',
      swatch: ['#dde6f2', '#004ec4', '#c8003e'],
    },
  },
  {
    id: 'royal_gilded',
    name: '暗金奢华',
    isLight: false,
    sky: 0x0c0912,
    fogColor: 0x120d1a,
    fogNear: 15,
    fogFar: 37,
    floor: 0x0e0a14,
    gridPrimary: 0xf5c542,
    gridSecondary: 0x5c4218,
    gridOpacity: 0.42,
    wall: 0x15101f,
    wallOpacity: 0.94,
    guideLine: 0xc29b48,
    guideOpacity: 0.24,
    structurePrimary: 0x20182b,
    structureSecondary: 0x543f22,
    hemiSky: 0xffeec2,
    hemiGround: 0x2b1d12,
    hemiIntensity: 1.18,
    dirColor: 0xfff3d4,
    dirIntensity: 1.95,
    exposure: 1.12,
    stageCool: [0xf5c542, 0xb886ff],
    stageWarm: [0xff9e2c, 0xff476f],
    targets: {
      melody: 0x38f2ff,
      drum: 0xffc83d,
      accentMelody: 0x99f8ff,
      accentDrum: 0xff5a7a,
      coreArmed: 0xfffdf2,
      ringArmed: 0xfff5cc,
      harmonic: 0x8ef5ff,
      critFlash: 0xfff6b8,
      shieldFlash: 0xffa62b,
      missTracer: 0xf7e6c4,
      ripples: [0xfff0ba, 0xf5c542, 0x38f2ff],
    },
    viewmodel: {
      tierAccents: [0xf5c542, 0x38f2ff, 0xff9e2c, 0xff476f],
      rimKeyColor: 0xfff0cc,
      rimFillColor: 0xf5c542,
      slideColor: 0x3b3242,
      frameColor: 0x1e1924,
      sightColor: 0xf5c542,
    },
    ui: {
      accentPrimary: '#f5c542',
      accentSecondary: '#38f2ff',
      accentGlow: 'rgba(245, 197, 66, 0.35)',
      bgCanvas: '#0c0912',
      swatch: ['#0c0912', '#f5c542', '#38f2ff'],
    },
  },
  {
    id: 'abyssal_tide',
    name: '深海蔚蓝',
    isLight: false,
    sky: 0x030e1c,
    fogColor: 0x041326,
    fogNear: 14,
    fogFar: 35,
    floor: 0x051526,
    gridPrimary: 0x00d9ff,
    gridSecondary: 0x0f4d78,
    gridOpacity: 0.44,
    wall: 0x071b30,
    wallOpacity: 0.92,
    guideLine: 0x3898c9,
    guideOpacity: 0.24,
    structurePrimary: 0x0d2842,
    structureSecondary: 0x1b4f78,
    hemiSky: 0xa6ecff,
    hemiGround: 0x0c243d,
    hemiIntensity: 1.22,
    dirColor: 0xd9f7ff,
    dirIntensity: 1.9,
    exposure: 1.14,
    stageCool: [0x00d9ff, 0x26f7c2],
    stageWarm: [0xff5c8a, 0xffb84d],
    targets: {
      melody: 0x2ef7d4,
      drum: 0xff5a8a,
      accentMelody: 0x80fbff,
      accentDrum: 0xffc857,
      coreArmed: 0xf5ffff,
      ringArmed: 0xd9fbff,
      harmonic: 0x80ffea,
      critFlash: 0xfff5b0,
      shieldFlash: 0xffb703,
      missTracer: 0xcceeff,
      ripples: [0xc2fff5, 0x2ef7d4, 0x00d9ff],
    },
    viewmodel: {
      tierAccents: [0x00d9ff, 0x2ef7d4, 0xffc857, 0xff5a8a],
      rimKeyColor: 0xd1f4ff,
      rimFillColor: 0x00d9ff,
      slideColor: 0x244259,
      frameColor: 0x112436,
      sightColor: 0x2ef7d4,
    },
    ui: {
      accentPrimary: '#00d9ff',
      accentSecondary: '#2ef7d4',
      accentGlow: 'rgba(0, 217, 255, 0.34)',
      bgCanvas: '#030e1c',
      swatch: ['#030e1c', '#00d9ff', '#ff5a8a'],
    },
  },
  {
    id: 'amethyst_void',
    name: '紫晶深渊',
    isLight: false,
    sky: 0x0d061c,
    fogColor: 0x120826,
    fogNear: 15,
    fogFar: 37,
    floor: 0x0f0721,
    gridPrimary: 0xc77dff,
    gridSecondary: 0x4b227a,
    gridOpacity: 0.45,
    wall: 0x160b2e,
    wallOpacity: 0.94,
    guideLine: 0x9b6bd9,
    guideOpacity: 0.24,
    structurePrimary: 0x211140,
    structureSecondary: 0x4b2780,
    hemiSky: 0xe8ccff,
    hemiGround: 0x261247,
    hemiIntensity: 1.2,
    dirColor: 0xf7e8ff,
    dirIntensity: 1.92,
    exposure: 1.13,
    stageCool: [0xc77dff, 0x34f5c5],
    stageWarm: [0xff5ca8, 0xffc857],
    targets: {
      melody: 0x34f5c5,
      drum: 0xff5ca8,
      accentMelody: 0x99ffe6,
      accentDrum: 0xffd166,
      coreArmed: 0xfcf7ff,
      ringArmed: 0xf0e0ff,
      harmonic: 0x8effe2,
      critFlash: 0xfff5b0,
      shieldFlash: 0xffb703,
      missTracer: 0xe6d4ff,
      ripples: [0xebd6ff, 0xc77dff, 0x34f5c5],
    },
    viewmodel: {
      tierAccents: [0xc77dff, 0x34f5c5, 0xffd166, 0xff5ca8],
      rimKeyColor: 0xf0d9ff,
      rimFillColor: 0xc77dff,
      slideColor: 0x3b2c59,
      frameColor: 0x1e1533,
      sightColor: 0x34f5c5,
    },
    ui: {
      accentPrimary: '#c77dff',
      accentSecondary: '#34f5c5',
      accentGlow: 'rgba(199, 125, 255, 0.36)',
      bgCanvas: '#0d061c',
      swatch: ['#0d061c', '#c77dff', '#34f5c5'],
    },
  },
  {
    id: 'acid_lime',
    name: '赛博酸橙',
    isLight: false,
    sky: 0x090f08,
    fogColor: 0x0c140b,
    fogNear: 15,
    fogFar: 36,
    floor: 0x0b120a,
    gridPrimary: 0xc6ff00,
    gridSecondary: 0x3c5e12,
    gridOpacity: 0.44,
    wall: 0x111a10,
    wallOpacity: 0.95,
    guideLine: 0x7ea832,
    guideOpacity: 0.24,
    structurePrimary: 0x192617,
    structureSecondary: 0x395424,
    hemiSky: 0xe6ffba,
    hemiGround: 0x1e2e14,
    hemiIntensity: 1.18,
    dirColor: 0xf4ffe0,
    dirIntensity: 1.9,
    exposure: 1.12,
    stageCool: [0xc6ff00, 0x00f5d4],
    stageWarm: [0xff2e88, 0xffbe0b],
    targets: {
      melody: 0xc6ff00,
      drum: 0xff3d8b,
      accentMelody: 0x00f5d4,
      accentDrum: 0xffc83d,
      coreArmed: 0xfbfff0,
      ringArmed: 0xf0ffc4,
      harmonic: 0x80ffe8,
      critFlash: 0xfff5b0,
      shieldFlash: 0xffb703,
      missTracer: 0xe5ffc2,
      ripples: [0xefffb8, 0xc6ff00, 0x00f5d4],
    },
    viewmodel: {
      tierAccents: [0xc6ff00, 0x00f5d4, 0xffbe0b, 0xff2e88],
      rimKeyColor: 0xebffcc,
      rimFillColor: 0xc6ff00,
      slideColor: 0x33402e,
      frameColor: 0x1a2118,
      sightColor: 0xc6ff00,
    },
    ui: {
      accentPrimary: '#c6ff00',
      accentSecondary: '#ff3d8b',
      accentGlow: 'rgba(198, 255, 0, 0.34)',
      bgCanvas: '#090f08',
      swatch: ['#090f08', '#c6ff00', '#ff3d8b'],
    },
  },
  {
    id: 'solar_sand',
    name: '暖阳沙丘',
    isLight: true,
    compatibleArchitectures: ['desert_monolith', 'minimal_lab', 'cathedral_vault', 'neon_torii'],
    compatibleAtmospheres: ['floating_motes', 'drifting_petals', 'sonic_waves', 'orbit_rings'],
    sky: 0xebe2d0,
    fogColor: 0xebe2d0,
    fogNear: 18,
    fogFar: 44,
    floor: 0xdccfb8,
    gridPrimary: 0xc26d2d,
    gridSecondary: 0xa6947a,
    gridOpacity: 0.4,
    wall: 0xe6dcc8,
    wallOpacity: 0.96,
    guideLine: 0x8a765c,
    guideOpacity: 0.3,
    structurePrimary: 0xc9b99e,
    structureSecondary: 0x967e5d,
    hemiSky: 0xfff9ed,
    hemiGround: 0xb8a386,
    hemiIntensity: 1.45,
    dirColor: 0xfff4de,
    dirIntensity: 1.48,
    exposure: 1.0,
    stageCool: [0x0f62a8, 0xc26d2d],
    stageWarm: [0xc83e2b, 0xd97706],
    targets: {
      melody: 0x0a499e,
      drum: 0xa81332,
      accentMelody: 0x0e7490,
      accentDrum: 0xc2410c,
      coreArmed: 0xfff8d6,
      ringArmed: 0x1c1917,
      harmonic: 0x0369a1,
      critFlash: 0xd97706,
      shieldFlash: 0xb45309,
      missTracer: 0x44403c,
      ripples: [0x0f62a8, 0xc26d2d, 0xa81332],
    },
    viewmodel: {
      tierAccents: [0x0f62a8, 0xc26d2d, 0xd97706, 0xa81332],
      rimKeyColor: 0xfff7e6,
      rimFillColor: 0xe6b88a,
      slideColor: 0x57534e,
      frameColor: 0x292524,
      sightColor: 0x0f62a8,
    },
    ui: {
      accentPrimary: '#c26d2d',
      accentSecondary: '#0a499e',
      accentGlow: 'rgba(194, 109, 45, 0.34)',
      bgCanvas: '#ebe2d0',
      swatch: ['#ebe2d0', '#c26d2d', '#0a499e'],
    },
  },
] as const;

const ARCH_BY_ID = new Map<ArenaArchitectureId, ArenaArchitectureMeta>(
  ARENA_ARCHITECTURES.map((item) => [item.id, item]),
);
const PALETTE_BY_ID = new Map<ArenaPaletteId, ArenaPaletteSpec>(
  ARENA_PALETTES.map((item) => [item.id, item]),
);
const ATMOS_BY_ID = new Map<ArenaAtmosphereId, ArenaAtmosphereMeta>(
  ARENA_ATMOSPHERES.map((item) => [item.id, item]),
);

export function isCompatibleTheme(
  architectureId: ArenaArchitectureId,
  paletteId: ArenaPaletteId,
  atmosphereId: ArenaAtmosphereId,
): boolean {
  const palette = PALETTE_BY_ID.get(paletteId);
  if (!palette) return false;
  if (palette.compatibleArchitectures && !palette.compatibleArchitectures.includes(architectureId)) {
    return false;
  }
  if (palette.compatibleAtmospheres && !palette.compatibleAtmospheres.includes(atmosphereId)) {
    return false;
  }
  return true;
}

export function createThemeCombo(
  architectureId: ArenaArchitectureId,
  paletteId: ArenaPaletteId,
  atmosphereId: ArenaAtmosphereId,
): ArenaThemeCombo {
  const architecture = ARCH_BY_ID.get(architectureId);
  const palette = PALETTE_BY_ID.get(paletteId);
  const atmosphere = ATMOS_BY_ID.get(atmosphereId);
  if (!architecture || !palette || !atmosphere) {
    throw new Error(`无效的靶场主题组合: ${architectureId}/${paletteId}/${atmosphereId}`);
  }
  return {
    key: `${architecture.id}:${palette.id}:${atmosphere.id}`,
    label: `${architecture.name} · ${palette.name} · ${atmosphere.name}`,
    shortLabel: `${architecture.name} · ${palette.name}`,
    architecture,
    palette,
    atmosphere,
  };
}

export function getAllValidThemeCombos(): ArenaThemeCombo[] {
  const combos: ArenaThemeCombo[] = [];
  for (const arch of ARENA_ARCHITECTURES) {
    for (const palette of ARENA_PALETTES) {
      for (const atmos of ARENA_ATMOSPHERES) {
        if (isCompatibleTheme(arch.id, palette.id, atmos.id)) {
          combos.push(createThemeCombo(arch.id, palette.id, atmos.id));
        }
      }
    }
  }
  return combos;
}

export interface RandomThemeOptions {
  avoidKey?: string;
  avoidArchitecture?: ArenaArchitectureId;
  avoidPalette?: ArenaPaletteId;
  rng?: () => number;
}

export function pickRandomThemeCombo(options: RandomThemeOptions = {}): ArenaThemeCombo {
  const all = getAllValidThemeCombos();
  const rng = options.rng ?? Math.random;

  let pool = all;
  if (options.avoidArchitecture && options.avoidPalette) {
    const freshBoth = all.filter(
      (c) =>
        c.architecture.id !== options.avoidArchitecture &&
        c.palette.id !== options.avoidPalette &&
        c.key !== options.avoidKey,
    );
    if (freshBoth.length > 0) pool = freshBoth;
  } else if (options.avoidKey) {
    const diff = all.filter((c) => c.key !== options.avoidKey);
    if (diff.length > 0) pool = diff;
  }

  const raw = rng();
  const normalized = Number.isFinite(raw) ? ((raw % 1) + 1) % 1 : 0;
  const index = Math.min(pool.length - 1, Math.floor(normalized * pool.length));
  return pool[index];
}

export function relativeLuminance(hex: number): number {
  const r = ((hex >> 16) & 0xff) / 255;
  const g = ((hex >> 8) & 0xff) / 255;
  const b = (hex & 0xff) / 255;
  const linearize = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function contrastRatio(hexA: number, hexB: number): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * 12 半音到 7 音阶（Do Re Mi Fa Sol La Si）的色阶索引映射。
 * 黑键归入相邻较低自然音，保持同一音名在不同八度颜色一致。
 */
const PITCH_CLASS_TO_DEGREE: readonly number[] = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];

/** 深色靶场高明度七彩音阶（Do 红 / Re 橙 / Mi 黄 / Fa 绿 / Sol 青 / La 蓝 / Si 紫） */
export const PITCH_RAINBOW_DARK: readonly [number, number, number, number, number, number, number] = [
  0xff4d6d, // Do - 珊瑚霓虹红
  0xff9436, // Re - 炽热霓虹橙
  0xffe14d, // Mi - 明亮霓虹黄
  0x34f585, // Fa - 荧光翡翠绿
  0x24e8ff, // Sol - 电光青
  0x5ca4ff, // La - 亮天蓝
  0xc77dff, // Si - 霓虹紫
];

/** 浅色靶场高饱和宝石七彩音阶（在极简光室与暖阳沙丘浅底上保持高对比度） */
export const PITCH_RAINBOW_LIGHT: readonly [number, number, number, number, number, number, number] = [
  0xb8102e, // Do - 深绯红
  0xa64000, // Re - 深焦橙
  0x785300, // Mi - 深琥珀金
  0x0a6e36, // Fa - 深翠绿
  0x006078, // Sol - 深青蓝
  0x1842ad, // La - 深宝蓝
  0x691eab, // Si - 深紫罗兰
];

export const PITCH_SCALE_LABELS: readonly string[] = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si'];

export function midiPitchToScaleIndex(midiPitch: number): number {
  if (!Number.isFinite(midiPitch)) return 0;
  const pitchClass = ((Math.round(midiPitch) % 12) + 12) % 12;
  return PITCH_CLASS_TO_DEGREE[pitchClass];
}

export function getPitchScaleColor(midiPitch: number, isLightPalette: boolean): number {
  const index = midiPitchToScaleIndex(midiPitch);
  return isLightPalette ? PITCH_RAINBOW_LIGHT[index] : PITCH_RAINBOW_DARK[index];
}

/**
 * 解析靶子主色：
 * - 音调七彩模式下，旋律靶按 MIDI 音高映射到 7 音阶色彩（自动适配深/浅背景）；
 * - 鼓点靶始终保留主题鼓点专属色，确保旋律与鼓点语义清晰区分；
 * - 主题配色模式下回退为原有主题双色。
 */
export function resolveTargetColor(
  target: Pick<LevelTarget, 'source' | 'midiPitch'>,
  palette: ArenaPaletteSpec,
  colorMode: TargetColorMode = 'pitch_rainbow',
): number {
  if (colorMode === 'pitch_rainbow' && target.source === 'melody') {
    return getPitchScaleColor(target.midiPitch, palette.isLight);
  }
  return palette.targets[target.source];
}

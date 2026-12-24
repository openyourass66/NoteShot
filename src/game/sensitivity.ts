import type { SensitivityProfileId } from '../types';

export interface SensitivityProfileMeta {
  id: SensitivityProfileId;
  label: string;
  shortLabel: string;
  /** Degrees of yaw/pitch rotation per single raw mouse count at sensitivity = 1.0 */
  degPerCount: number;
  /** Recommended horizontal FOV (16:9) for this game */
  defaultFov: number;
  minSens: number;
  maxSens: number;
  step: number;
  defaultSens: number;
  decimals: number;
}

const RAD_PER_DEG = Math.PI / 180;
// Legacy NoteShot sensitivity used 0.0021 rad/count at sens = 1.0 (~0.12032 deg/count)
const NOTESHOT_DEG_PER_COUNT = 0.0021 / RAD_PER_DEG;

export const SENSITIVITY_PROFILES: readonly SensitivityProfileMeta[] = [
  {
    id: 'noteshot',
    label: 'NoteShot 原生',
    shortLabel: '原生',
    degPerCount: NOTESHOT_DEG_PER_COUNT,
    defaultFov: 103,
    minSens: 0.1,
    maxSens: 3.0,
    step: 0.02,
    defaultSens: 1.0,
    decimals: 2,
  },
  {
    id: 'valorant',
    label: 'Valorant',
    shortLabel: 'VAL',
    degPerCount: 0.07,
    defaultFov: 103,
    minSens: 0.05,
    maxSens: 3.5,
    step: 0.01,
    defaultSens: 0.35,
    decimals: 3,
  },
  {
    id: 'cs2',
    label: 'CS2',
    shortLabel: 'CS2',
    degPerCount: 0.022,
    defaultFov: 106,
    minSens: 0.2,
    maxSens: 8.0,
    step: 0.02,
    defaultSens: 1.1,
    decimals: 2,
  },
  {
    id: 'apex',
    label: 'Apex Legends',
    shortLabel: 'Apex',
    degPerCount: 0.022,
    defaultFov: 110,
    minSens: 0.2,
    maxSens: 8.0,
    step: 0.02,
    defaultSens: 1.2,
    decimals: 2,
  },
  {
    id: 'ow2',
    label: 'Overwatch 2',
    shortLabel: 'OW2',
    degPerCount: 0.0066,
    defaultFov: 103,
    minSens: 0.5,
    maxSens: 25.0,
    step: 0.1,
    defaultSens: 4.0,
    decimals: 2,
  },
] as const;

const PROFILE_MAP = new Map<SensitivityProfileId, SensitivityProfileMeta>(
  SENSITIVITY_PROFILES.map((p) => [p.id, p]),
);

export function getSensitivityProfile(id: SensitivityProfileId): SensitivityProfileMeta {
  return PROFILE_MAP.get(id) ?? SENSITIVITY_PROFILES[0];
}

export function clampSensitivity(profileId: SensitivityProfileId, value: number): number {
  const meta = getSensitivityProfile(profileId);
  if (!Number.isFinite(value)) return meta.defaultSens;
  return Math.min(meta.maxSens, Math.max(meta.minSens, value));
}

export function radiansPerMouseCount(profileId: SensitivityProfileId, sensitivity: number): number {
  const meta = getSensitivityProfile(profileId);
  const clamped = clampSensitivity(profileId, sensitivity);
  return clamped * meta.degPerCount * RAD_PER_DEG;
}

/**
 * Computes physical mouse distance (in cm) required for a full 360-degree turn.
 */
export function computeCmPer360(
  profileId: SensitivityProfileId,
  sensitivity: number,
  dpi: number,
): number {
  const meta = getSensitivityProfile(profileId);
  const safeSens = Math.max(0.0001, clampSensitivity(profileId, sensitivity));
  const safeDpi = Math.max(100, Number.isFinite(dpi) ? dpi : 800);
  const degPerCount = safeSens * meta.degPerCount;
  const countsPer360 = 360 / degPerCount;
  return (countsPer360 / safeDpi) * 2.54;
}

/**
 * Converts sensitivity between FPS game profiles while preserving exact cm/360°.
 */
export function convertSensitivity(
  fromProfile: SensitivityProfileId,
  fromSens: number,
  toProfile: SensitivityProfileId,
): number {
  if (fromProfile === toProfile) return clampSensitivity(toProfile, fromSens);
  const fromMeta = getSensitivityProfile(fromProfile);
  const toMeta = getSensitivityProfile(toProfile);
  const converted = (fromSens * fromMeta.degPerCount) / toMeta.degPerCount;
  const clamped = clampSensitivity(toProfile, converted);
  const factor = 10 ** toMeta.decimals;
  return Math.round(clamped * factor) / factor;
}

/**
 * Converts desired horizontal FOV (degrees) and viewport aspect ratio to Three.js vertical FOV (degrees).
 */
export function horizontalToVerticalFov(horizontalFovDeg: number, aspect: number): number {
  const clampedHFov = Math.min(125, Math.max(60, Number.isFinite(horizontalFovDeg) ? horizontalFovDeg : 103));
  const safeAspect = Math.max(0.5, Number.isFinite(aspect) ? aspect : 16 / 9);
  const hRad = clampedHFov * RAD_PER_DEG;
  const vRad = 2 * Math.atan(Math.tan(hRad / 2) / safeAspect);
  return Math.min(105, Math.max(42, vRad / RAD_PER_DEG));
}

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ARENA_PALETTES } from '../src/game/arenaThemes';
import {
  DEFAULT_WEAPON_MODEL,
  FirstPersonViewmodel,
  WEAPON_MODELS,
  isWeaponModelId,
} from '../src/game/viewmodel';
import type { WeaponModelId } from '../src/types';

describe('第一人称武器模型切换', () => {
  it('内置 4 款经典 CS 武器（不含狙击枪）且元数据合法', () => {
    const ids = WEAPON_MODELS.map((w) => w.id);
    expect(ids).toEqual(['usps', 'ak47', 'm4a1s', 'deagle']);
    expect(DEFAULT_WEAPON_MODEL).toBe('usps');
    expect(isWeaponModelId('ak47')).toBe(true);
    expect(isWeaponModelId('m4a1s')).toBe(true);
    expect(isWeaponModelId('deagle')).toBe(true);
    expect(isWeaponModelId('awp')).toBe(false);
    expect(isWeaponModelId('')).toBe(false);
    expect(isWeaponModelId(null)).toBe(false);
  });

  it('每款武器均可正常构建、应用主题、开火并更新枪口位置', () => {
    const vm = new FirstPersonViewmodel();
    const palette = ARENA_PALETTES[0].viewmodel;
    vm.applyTheme(palette);

    const muzzleZByWeapon = new Map<WeaponModelId, number>();

    for (const meta of WEAPON_MODELS) {
      vm.setWeapon(meta.id);
      expect(vm.getWeapon()).toBe(meta.id);

      let meshCount = 0;
      vm.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) meshCount += 1;
      });
      expect(meshCount).toBeGreaterThan(10);

      const muzzle = vm.getMuzzleWorldPosition();
      expect(Number.isFinite(muzzle.x)).toBe(true);
      expect(Number.isFinite(muzzle.y)).toBe(true);
      expect(Number.isFinite(muzzle.z)).toBe(true);
      // Muzzle must be in front of camera (-Z)
      expect(muzzle.z).toBeLessThan(-0.5);
      muzzleZByWeapon.set(meta.id, muzzle.z);

      vm.addLookDelta(12, -8);
      vm.triggerShot(0x00e5ff, 'crit');
      vm.update(0.016, 1.2, 2, 0.8);
      vm.update(0.08, 1.28, 3, 0.2);
    }

    // Rifles should extend further forward than pistols
    expect(muzzleZByWeapon.get('ak47')!).toBeLessThan(muzzleZByWeapon.get('deagle')!);
    expect(muzzleZByWeapon.get('m4a1s')!).toBeLessThan(muzzleZByWeapon.get('usps')!);
  });

  it('传入非法武器 ID 时安全回退到默认武器', () => {
    const vm = new FirstPersonViewmodel();
    vm.setWeapon('ak47');
    expect(vm.getWeapon()).toBe('ak47');

    vm.setWeapon('invalid_gun' as WeaponModelId);
    expect(vm.getWeapon()).toBe(DEFAULT_WEAPON_MODEL);
  });

  it('AK-47 机匣与防尘盖沿枪身纵向延展，无横向错位突出', () => {
    const vm = new FirstPersonViewmodel('ak47');
    vm.root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    let longHalfCylinders = 0;
    vm.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.CylinderGeometry) {
        const params = obj.geometry.parameters;
        if (params.thetaLength && params.thetaLength < Math.PI * 1.5) {
          box.setFromObject(obj);
          const size = new THREE.Vector3();
          box.getSize(size);
          expect(size.x).toBeLessThan(0.08);
          if (params.height > 0.1) {
            longHalfCylinders += 1;
            expect(size.z).toBeGreaterThan(size.x);
          }
        }
      }
    });
    expect(longHalfCylinders).toBeGreaterThanOrEqual(2);
  });
});

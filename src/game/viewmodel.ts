import * as THREE from 'three';
import type { WeaponModelId, WeaponModelMeta } from '../types';
import type { ArenaViewmodelPalette } from './arenaThemes';

const { clamp, lerp } = THREE.MathUtils;

const DEFAULT_TIER_ACCENT_COLORS: readonly [number, number, number, number] = [
  0x00e5ff, 0x38bdf8, 0xffb703, 0xff3d71,
];

export const DEFAULT_WEAPON_MODEL: WeaponModelId = 'usps';

export const WEAPON_MODELS: readonly WeaponModelMeta[] = [
  { id: 'usps', label: 'USP-S', shortLabel: 'USP-S', category: '消音手枪' },
  { id: 'ak47', label: 'AK-47', shortLabel: 'AK-47', category: '突击步枪' },
  { id: 'm4a1s', label: 'M4A1-S', shortLabel: 'M4A1-S', category: '消音卡宾' },
  { id: 'deagle', label: 'Desert Eagle', shortLabel: '沙鹰', category: '重型手枪' },
];

export function isWeaponModelId(value: unknown): value is WeaponModelId {
  return typeof value === 'string' && WEAPON_MODELS.some((item) => item.id === value);
}

interface WeaponRecoilProfile {
  kick: number;
  maxKick: number;
  pitch: number;
  maxPitch: number;
  roll: number;
  slideBlowback: number;
  flashScale: number;
  kickDamp: number;
  pitchDamp: number;
  slideDamp: number;
}

interface WeaponRigConfig {
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
  muzzlePos: THREE.Vector3;
  recoil: WeaponRecoilProfile;
}

const WEAPON_RIGS: Record<WeaponModelId, WeaponRigConfig> = {
  usps: {
    basePos: new THREE.Vector3(0.225, -0.192, -0.53),
    baseRot: new THREE.Euler(0.018, 0.055, -0.022, 'YXZ'),
    muzzlePos: new THREE.Vector3(0, 0.012, -0.322),
    recoil: {
      kick: 0.042,
      maxKick: 0.068,
      pitch: 0.125,
      maxPitch: 0.21,
      roll: 0.05,
      slideBlowback: 0.054,
      flashScale: 1.0,
      kickDamp: 20,
      pitchDamp: 17,
      slideDamp: 34,
    },
  },
  ak47: {
    basePos: new THREE.Vector3(0.215, -0.208, -0.465),
    baseRot: new THREE.Euler(0.014, 0.092, -0.02, 'YXZ'),
    muzzlePos: new THREE.Vector3(0, 0.024, -0.605),
    recoil: {
      kick: 0.052,
      maxKick: 0.082,
      pitch: 0.145,
      maxPitch: 0.24,
      roll: 0.062,
      slideBlowback: 0.068,
      flashScale: 1.32,
      kickDamp: 18,
      pitchDamp: 15,
      slideDamp: 30,
    },
  },
  m4a1s: {
    basePos: new THREE.Vector3(0.242, -0.216, -0.495),
    baseRot: new THREE.Euler(0.012, 0.06, -0.016, 'YXZ'),
    muzzlePos: new THREE.Vector3(0, 0.024, -0.615),
    recoil: {
      kick: 0.036,
      maxKick: 0.058,
      pitch: 0.092,
      maxPitch: 0.165,
      roll: 0.034,
      slideBlowback: 0.042,
      flashScale: 0.85,
      kickDamp: 23,
      pitchDamp: 20,
      slideDamp: 38,
    },
  },
  deagle: {
    basePos: new THREE.Vector3(0.228, -0.198, -0.515),
    baseRot: new THREE.Euler(0.02, 0.052, -0.022, 'YXZ'),
    muzzlePos: new THREE.Vector3(0, 0.024, -0.275),
    recoil: {
      kick: 0.058,
      maxKick: 0.09,
      pitch: 0.21,
      maxPitch: 0.34,
      roll: 0.075,
      slideBlowback: 0.066,
      flashScale: 1.45,
      kickDamp: 16,
      pitchDamp: 13.5,
      slideDamp: 26,
    },
  },
};

function disposeGroupGeometries(group: THREE.Group, sharedMaterials: ReadonlySet<THREE.Material>): void {
  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose();
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const mat of mats) {
          if (!sharedMaterials.has(mat)) {
            mat.dispose();
          }
        }
      }
    });
  }
}

export class FirstPersonViewmodel {
  readonly root = new THREE.Group();
  private readonly gunPivot = new THREE.Group();
  private readonly staticGroup = new THREE.Group();
  private readonly slideGroup = new THREE.Group();
  private readonly muzzleAnchor = new THREE.Object3D();
  private readonly muzzleFlash = new THREE.Group();
  private readonly flashMats: THREE.MeshBasicMaterial[] = [];
  private readonly muzzleLight: THREE.PointLight;
  private readonly keyLight: THREE.PointLight;
  private readonly fillLight: THREE.PointLight;

  // Shared materials reused across weapon swaps and live theme updates
  private readonly sleeveMat: THREE.MeshStandardMaterial;
  private readonly gloveMat: THREE.MeshStandardMaterial;
  private readonly frameMat: THREE.MeshStandardMaterial;
  private readonly gripMat: THREE.MeshStandardMaterial;
  private readonly slideMat: THREE.MeshStandardMaterial;
  private readonly barrelMat: THREE.MeshStandardMaterial;
  private readonly boreMat: THREE.MeshBasicMaterial;
  private readonly sightMat: THREE.MeshBasicMaterial;
  private readonly railMat: THREE.MeshStandardMaterial;
  private readonly woodMat: THREE.MeshStandardMaterial;
  private readonly woodDarkMat: THREE.MeshStandardMaterial;
  private readonly chromeMat: THREE.MeshStandardMaterial;
  private readonly sharedMaterials: ReadonlySet<THREE.Material>;

  private weaponId: WeaponModelId = DEFAULT_WEAPON_MODEL;
  private rig: WeaponRigConfig = WEAPON_RIGS[DEFAULT_WEAPON_MODEL];
  private currentPalette: ArenaViewmodelPalette | null = null;
  private tierAccents: readonly [number, number, number, number] = DEFAULT_TIER_ACCENT_COLORS;
  private swayX = 0;
  private swayY = 0;
  private recoilKick = 0;
  private recoilPitch = 0;
  private recoilRoll = 0;
  private slideBlowback = 0;
  private flashAge = 1;
  private readonly flashDuration = 0.042;
  private readonly accentColor = new THREE.Color(DEFAULT_TIER_ACCENT_COLORS[0]);
  private readonly targetAccent = new THREE.Color(DEFAULT_TIER_ACCENT_COLORS[0]);

  constructor(initialWeapon: WeaponModelId = DEFAULT_WEAPON_MODEL) {
    this.root.add(this.gunPivot);
    this.gunPivot.add(this.staticGroup);
    this.gunPivot.add(this.slideGroup);
    this.gunPivot.add(this.muzzleAnchor);

    // Subtle camera-space rim light so dark tactical metal stays crisp inside the arena.
    this.keyLight = new THREE.PointLight(0xdbeafe, 1.35, 2.8, 1.6);
    this.keyLight.position.set(-0.22, 0.32, 0.25);
    this.root.add(this.keyLight);

    this.fillLight = new THREE.PointLight(0x38bdf8, 0.55, 2.4, 1.8);
    this.fillLight.position.set(0.35, -0.1, -0.1);
    this.root.add(this.fillLight);

    // Shared materials
    this.sleeveMat = new THREE.MeshStandardMaterial({
      color: 0x111827, roughness: 0.88, metalness: 0.08,
    });
    this.gloveMat = new THREE.MeshStandardMaterial({
      color: 0x1b2232, roughness: 0.78, metalness: 0.14,
    });
    this.frameMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b, roughness: 0.56, metalness: 0.42,
    });
    this.gripMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a, roughness: 0.84, metalness: 0.15,
    });
    this.slideMat = new THREE.MeshStandardMaterial({
      color: 0x334155, roughness: 0.34, metalness: 0.76,
    });
    this.barrelMat = new THREE.MeshStandardMaterial({
      color: 0x1e2c42, roughness: 0.28, metalness: 0.82,
    });
    this.boreMat = new THREE.MeshBasicMaterial({ color: 0x02040a });
    this.sightMat = new THREE.MeshBasicMaterial({
      color: 0x4bf0ff, toneMapped: false,
    });
    this.railMat = new THREE.MeshStandardMaterial({
      color: 0x00e5ff,
      emissive: new THREE.Color(0x00e5ff),
      emissiveIntensity: 1.5,
      roughness: 0.2,
      metalness: 0.2,
      toneMapped: false,
    });
    this.woodMat = new THREE.MeshStandardMaterial({
      color: 0x8b4a24, roughness: 0.66, metalness: 0.06,
    });
    this.woodDarkMat = new THREE.MeshStandardMaterial({
      color: 0x623117, roughness: 0.72, metalness: 0.05,
    });
    this.chromeMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1, roughness: 0.22, metalness: 0.88,
    });

    this.sharedMaterials = new Set<THREE.Material>([
      this.sleeveMat,
      this.gloveMat,
      this.frameMat,
      this.gripMat,
      this.slideMat,
      this.barrelMat,
      this.boreMat,
      this.sightMat,
      this.railMat,
      this.woodMat,
      this.woodDarkMat,
      this.chromeMat,
    ]);

    // Muzzle light & star-shaped muzzle flash
    this.muzzleLight = new THREE.PointLight(0x7df4ff, 0, 2.2, 2);
    this.muzzleAnchor.add(this.muzzleLight);

    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0xffffff : 0x7df4ff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      this.flashMats.push(mat);
      const spike = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.022), mat);
      spike.rotation.z = (i * Math.PI) / 3;
      this.muzzleFlash.add(spike);
    }
    this.muzzleFlash.visible = false;
    this.muzzleAnchor.add(this.muzzleFlash);

    this.buildWeapon(initialWeapon);
  }

  getWeapon(): WeaponModelId {
    return this.weaponId;
  }

  setWeapon(nextWeapon: WeaponModelId): void {
    const resolved = isWeaponModelId(nextWeapon) ? nextWeapon : DEFAULT_WEAPON_MODEL;
    if (resolved === this.weaponId && this.staticGroup.children.length > 0) return;
    this.buildWeapon(resolved);
    if (this.currentPalette) {
      this.applyTheme(this.currentPalette);
    }
    this.reset();
  }

  private buildWeapon(id: WeaponModelId): void {
    disposeGroupGeometries(this.staticGroup, this.sharedMaterials);
    disposeGroupGeometries(this.slideGroup, this.sharedMaterials);

    this.weaponId = id;
    this.rig = WEAPON_RIGS[id];
    this.root.position.copy(this.rig.basePos);
    this.root.rotation.copy(this.rig.baseRot);
    this.muzzleAnchor.position.copy(this.rig.muzzlePos);

    switch (id) {
      case 'ak47':
        this.buildAk47();
        break;
      case 'm4a1s':
        this.buildM4a1s();
        break;
      case 'deagle':
        this.buildDeagle();
        break;
      case 'usps':
      default:
        this.buildUsps();
        break;
    }
  }

  private addPistolArm(offsetY = 0, offsetZ = 0): void {
    const armGroup = new THREE.Group();
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.056, 0.36, 12), this.sleeveMat);
    forearm.rotation.set(1.36, 0, -0.26);
    forearm.position.set(0.065, -0.145 + offsetY, 0.215 + offsetZ);
    armGroup.add(forearm);

    const wristCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.045, 0.055, 12), this.gloveMat);
    wristCuff.rotation.set(1.32, 0, -0.22);
    wristCuff.position.set(0.025, -0.098 + offsetY, 0.085 + offsetZ);
    armGroup.add(wristCuff);

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.072, 0.084), this.gloveMat);
    palm.position.set(0.008, -0.068 + offsetY, 0.028 + offsetZ);
    palm.rotation.set(0.24, -0.08, 0.06);
    armGroup.add(palm);

    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.068), this.gloveMat);
    thumb.position.set(-0.028, -0.032 + offsetY, -0.008 + offsetZ);
    thumb.rotation.set(-0.08, 0.14, 0);
    armGroup.add(thumb);

    const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.056, 0.036), this.gloveMat);
    fingers.position.set(-0.002, -0.074 + offsetY, -0.024 + offsetZ);
    fingers.rotation.set(0.22, 0, 0);
    armGroup.add(fingers);

    this.staticGroup.add(armGroup);
  }

  private addRifleArms(supportZ: number, supportY: number): void {
    const armGroup = new THREE.Group();

    // Right trigger hand & forearm (tucked cleanly off-screen bottom-right)
    const rightForearm = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.054, 0.34, 12), this.sleeveMat);
    rightForearm.rotation.set(1.42, 0, -0.28);
    rightForearm.position.set(0.072, -0.155, 0.22);
    armGroup.add(rightForearm);

    const rightWrist = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.055, 12), this.gloveMat);
    rightWrist.rotation.set(1.34, 0, -0.22);
    rightWrist.position.set(0.024, -0.108, 0.088);
    armGroup.add(rightWrist);

    const rightPalm = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.066, 0.072), this.gloveMat);
    rightPalm.position.set(0.005, -0.074, 0.022);
    rightPalm.rotation.set(0.28, -0.08, 0.06);
    armGroup.add(rightPalm);

    // Left support arm: continuous cylinder from off-screen bottom-left directly to the left wrist under handguard
    const leftWristPos = new THREE.Vector3(-0.042, supportY - 0.036, supportZ + 0.026);
    const leftElbowPos = new THREE.Vector3(-0.34, -0.28, supportZ + 0.34);
    const leftArmVec = new THREE.Vector3().subVectors(leftWristPos, leftElbowPos);
    const leftArmLen = leftArmVec.length();
    const leftForearm = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.05, leftArmLen, 12), this.sleeveMat);
    leftForearm.position.copy(leftElbowPos).add(leftWristPos).multiplyScalar(0.5);
    leftForearm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), leftArmVec.clone().normalize());
    armGroup.add(leftForearm);

    const leftCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.039, 0.048, 12), this.gloveMat);
    leftCuff.position.copy(leftWristPos);
    leftCuff.quaternion.copy(leftForearm.quaternion);
    armGroup.add(leftCuff);

    // Left gloved hand cradling the bottom of the handguard
    const leftPalm = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.034, 0.078), this.gloveMat);
    leftPalm.position.set(-0.008, supportY - 0.024, supportZ);
    leftPalm.rotation.set(0.04, 0.06, -0.14);
    armGroup.add(leftPalm);

    const leftFingers = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.036, 0.066), this.gloveMat);
    leftFingers.position.set(0.024, supportY - 0.004, supportZ - 0.004);
    leftFingers.rotation.set(0, 0, 0.15);
    armGroup.add(leftFingers);

    const leftThumb = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.022, 0.062), this.gloveMat);
    leftThumb.position.set(-0.03, supportY + 0.006, supportZ - 0.01);
    leftThumb.rotation.set(0.08, 0.12, -0.2);
    armGroup.add(leftThumb);

    this.staticGroup.add(armGroup);
  }

  private buildUsps(): void {
    this.addPistolArm();

    // Lower pistol frame & grip
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.118, 0.058), this.gripMat);
    grip.position.set(0, -0.072, 0.015);
    grip.rotation.x = 0.23;
    this.staticGroup.add(grip);

    const magBase = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.014, 0.062), this.frameMat);
    magBase.position.set(0, -0.132, 0.03);
    magBase.rotation.x = 0.23;
    this.staticGroup.add(magBase);

    const lowerReceiver = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.028, 0.225), this.frameMat);
    lowerReceiver.position.set(0, -0.015, -0.078);
    this.staticGroup.add(lowerReceiver);

    // Trigger guard
    const guardBottom = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.008, 0.058), this.frameMat);
    guardBottom.position.set(0, -0.052, -0.046);
    const guardFront = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.034, 0.008), this.frameMat);
    guardFront.position.set(0, -0.036, -0.073);
    this.staticGroup.add(guardBottom, guardFront);

    // Compact tactical suppressor
    const barrelOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.0185, 0.0195, 0.135, 16), this.barrelMat);
    barrelOuter.rotation.x = Math.PI / 2;
    barrelOuter.position.set(0, 0.012, -0.245);
    this.staticGroup.add(barrelOuter);

    const barrelCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.014, 16), this.frameMat);
    barrelCollar.rotation.x = Math.PI / 2;
    barrelCollar.position.set(0, 0.012, -0.184);
    const barrelTipRing = new THREE.Mesh(new THREE.CylinderGeometry(0.0192, 0.0192, 0.006, 16), this.railMat);
    barrelTipRing.rotation.x = Math.PI / 2;
    barrelTipRing.position.set(0, 0.012, -0.302);
    this.staticGroup.add(barrelCollar, barrelTipRing);

    const barrelBore = new THREE.Mesh(new THREE.CircleGeometry(0.011, 14), this.boreMat);
    barrelBore.rotation.y = Math.PI;
    barrelBore.position.set(0, 0.012, -0.313);
    this.staticGroup.add(barrelBore);

    // Under-barrel laser module
    const underModule = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.02, 0.068), this.barrelMat);
    underModule.position.set(0, -0.035, -0.132);
    this.staticGroup.add(underModule);

    // Reciprocating top slide
    const slideMain = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.038, 0.228), this.slideMat);
    slideMain.position.set(0, 0.015, -0.072);
    this.slideGroup.add(slideMain);

    const slideTopBevel = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.009, 0.222), this.slideMat);
    slideTopBevel.position.set(0, 0.037, -0.072);
    this.slideGroup.add(slideTopBevel);

    const port = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.018, 0.046), this.barrelMat);
    port.position.set(0.023, 0.02, -0.075);
    this.slideGroup.add(port);

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.0065, 0.145), this.railMat);
      rail.position.set(side * 0.0245, 0.013, -0.095);
      this.slideGroup.add(rail);
    }

    const rearSightBase = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.011, 0.014), this.barrelMat);
    rearSightBase.position.set(0, 0.044, 0.026);
    this.slideGroup.add(rearSightBase);

    for (const side of [-1, 1]) {
      const dot = new THREE.Mesh(new THREE.BoxGeometry(0.0055, 0.0055, 0.004), this.sightMat);
      dot.position.set(side * 0.011, 0.046, 0.0335);
      this.slideGroup.add(dot);
    }

    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.011, 0.012), this.barrelMat);
    frontSight.position.set(0, 0.045, -0.172);
    const frontDot = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.005, 0.004), this.sightMat);
    frontDot.position.set(0, 0.047, -0.165);
    this.slideGroup.add(frontSight, frontDot);
  }

  private buildAk47(): void {
    this.addRifleArms(-0.295, -0.008);

    // Classic angled wooden buttstock + rear receiver tang
    const stockTang = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.012, 0.055), this.frameMat);
    stockTang.position.set(0, 0.015, 0.072);
    stockTang.rotation.x = 0.12;
    const stockNeck = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.054, 0.095), this.woodMat);
    stockNeck.position.set(0, -0.014, 0.105);
    stockNeck.rotation.x = 0.16;
    const stockBody = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.084, 0.2), this.woodMat);
    stockBody.position.set(0, -0.036, 0.22);
    stockBody.rotation.x = 0.12;
    const stockCheekRidge = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.018, 0.19), this.woodDarkMat);
    stockCheekRidge.position.set(0, 0.004, 0.215);
    stockCheekRidge.rotation.x = 0.12;
    this.staticGroup.add(stockTang, stockNeck, stockBody, stockCheekRidge);

    // Wooden pistol grip with ferrule
    const gripCap = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.012, 0.048), this.frameMat);
    gripCap.position.set(0, -0.028, 0.012);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.112, 0.046), this.woodDarkMat);
    grip.position.set(0, -0.078, 0.025);
    grip.rotation.x = 0.32;
    this.staticGroup.add(gripCap, grip);

    // Trigger guard & trigger blade
    const guardBottom = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.007, 0.056), this.frameMat);
    guardBottom.position.set(0, -0.052, -0.032);
    const guardFront = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.03, 0.007), this.frameMat);
    guardFront.position.set(0, -0.037, -0.058);
    const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.022, 0.008), this.slideMat);
    trigger.position.set(0, -0.036, -0.025);
    trigger.rotation.x = -0.35;
    this.staticGroup.add(guardBottom, guardFront, trigger);

    // Stamped steel AK receiver
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.048, 0.265), this.frameMat);
    receiver.position.set(0, 0.002, -0.072);
    this.staticGroup.add(receiver);

    // Longitudinal arched dust cover along -Z (thetaStart=PI/2..3PI/2 maps to +Y after rotation.x=PI/2)
    const dustCover = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.228, 16, 1, false, Math.PI / 2, Math.PI),
      this.slideMat,
    );
    dustCover.rotation.x = Math.PI / 2;
    dustCover.position.set(0, 0.025, -0.055);
    this.staticGroup.add(dustCover);

    // Subtle AKM-style stamped ribs across the top dust cover
    for (const zOff of [-0.01, -0.055, -0.1, -0.14]) {
      const rib = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0232, 0.0232, 0.01, 14, 1, false, Math.PI / 2 + 0.18, Math.PI - 0.36),
        this.frameMat,
      );
      rib.rotation.x = Math.PI / 2;
      rib.position.set(0, 0.025, zOff);
      this.staticGroup.add(rib);
    }

    // Rear dust-cover release button
    const recoilButton = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.012), this.barrelMat);
    recoilButton.position.set(0, 0.024, 0.062);
    this.staticGroup.add(recoilButton);

    // Right-side fire selector lever
    const selector = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.012, 0.088), this.barrelMat);
    selector.position.set(0.024, 0.008, -0.048);
    selector.rotation.x = 0.08;
    this.staticGroup.add(selector);

    // Iconic curved banana magazine (4 smooth angled segments)
    const magTop = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.062, 0.062), this.slideMat);
    magTop.position.set(0, -0.055, -0.13);
    magTop.rotation.x = -0.12;
    const magMid1 = new THREE.Mesh(new THREE.BoxGeometry(0.029, 0.064, 0.06), this.frameMat);
    magMid1.position.set(0, -0.112, -0.145);
    magMid1.rotation.x = -0.32;
    const magMid2 = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.062, 0.058), this.slideMat);
    magMid2.position.set(0, -0.164, -0.172);
    magMid2.rotation.x = -0.52;
    const magFloor = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.012, 0.062), this.barrelMat);
    magFloor.position.set(0, -0.194, -0.194);
    magFloor.rotation.x = -0.58;
    this.staticGroup.add(magTop, magMid1, magMid2, magFloor);

    // Front trunnion & stepped rear tangent sight block
    const sightBlock = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.03, 0.052), this.barrelMat);
    sightBlock.position.set(0, 0.034, -0.192);
    const sightLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.008, 0.042), this.slideMat);
    sightLeaf.position.set(0, 0.051, -0.194);
    sightLeaf.rotation.x = -0.06;
    const rearGlowLeft = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.0045, 0.004), this.sightMat);
    rearGlowLeft.position.set(-0.006, 0.054, -0.173);
    const rearGlowRight = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.0045, 0.004), this.sightMat);
    rearGlowRight.position.set(0.006, 0.054, -0.173);
    this.staticGroup.add(sightBlock, sightLeaf, rearGlowLeft, rearGlowRight);

    // Split wooden lower & upper handguards with steel retaining collars
    const lowerHandguard = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.036, 0.165), this.woodMat);
    lowerHandguard.position.set(0, 0.002, -0.295);
    const lowerHandguardBottom = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.01, 0.155), this.woodDarkMat);
    lowerHandguardBottom.position.set(0, -0.018, -0.295);
    const upperHandguard = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0175, 0.0185, 0.145, 14, 1, false, Math.PI / 2, Math.PI),
      this.woodMat,
    );
    upperHandguard.rotation.x = Math.PI / 2;
    upperHandguard.position.set(0, 0.028, -0.292);
    const handguardCapFront = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.044, 0.014), this.barrelMat);
    handguardCapFront.position.set(0, 0.01, -0.378);
    const handguardCapRear = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.042, 0.012), this.barrelMat);
    handguardCapRear.position.set(0, 0.008, -0.212);
    this.staticGroup.add(lowerHandguard, lowerHandguardBottom, upperHandguard, handguardCapFront, handguardCapRear);

    // Subtle neon combo accent strips recessed along the receiver sides
    for (const side of [-1, 1]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.0035, 0.0055, 0.165), this.railMat);
      strip.position.set(side * 0.0232, 0.006, -0.115);
      this.staticGroup.add(strip);
    }

    // Exposed gas tube, signature 45-degree slanted AK gas block & barrel
    const gasTube = new THREE.Mesh(new THREE.CylinderGeometry(0.0105, 0.0105, 0.075, 12), this.barrelMat);
    gasTube.rotation.x = Math.PI / 2;
    gasTube.position.set(0, 0.038, -0.415);
    const gasBlock = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.036, 0.032), this.frameMat);
    gasBlock.position.set(0, 0.028, -0.452);
    gasBlock.rotation.x = 0.48;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0115, 0.22, 14), this.barrelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.018, -0.485);
    this.staticGroup.add(gasTube, gasBlock, barrel);

    // Thin cleaning rod tucked under barrel
    const cleaningRod = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0028, 0.175, 8), this.slideMat);
    cleaningRod.rotation.x = Math.PI / 2;
    cleaningRod.position.set(0, 0.004, -0.472);
    this.staticGroup.add(cleaningRod);

    // Classic AK hooded-ear front sight tower (two side protective ears + center post)
    const frontTower = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.034, 0.022), this.barrelMat);
    frontTower.position.set(0, 0.038, -0.548);
    const frontEarLeft = new THREE.Mesh(new THREE.BoxGeometry(0.0032, 0.018, 0.014), this.barrelMat);
    frontEarLeft.position.set(-0.0085, 0.06, -0.548);
    frontEarLeft.rotation.z = -0.16;
    const frontEarRight = new THREE.Mesh(new THREE.BoxGeometry(0.0032, 0.018, 0.014), this.barrelMat);
    frontEarRight.position.set(0.0085, 0.06, -0.548);
    frontEarRight.rotation.z = 0.16;
    const frontPost = new THREE.Mesh(new THREE.BoxGeometry(0.0028, 0.014, 0.003), this.sightMat);
    frontPost.position.set(0, 0.059, -0.548);
    this.staticGroup.add(frontTower, frontEarLeft, frontEarRight, frontPost);

    // Classic AKM slant muzzle brake + subtle glowing muzzle collar + bore
    const muzzleBrake = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.038, 14), this.slideMat);
    muzzleBrake.rotation.x = Math.PI / 2;
    muzzleBrake.position.set(0, 0.018, -0.592);
    const muzzleRing = new THREE.Mesh(new THREE.CylinderGeometry(0.0128, 0.0128, 0.0045, 14), this.railMat);
    muzzleRing.rotation.x = Math.PI / 2;
    muzzleRing.position.set(0, 0.018, -0.575);
    const bore = new THREE.Mesh(new THREE.CircleGeometry(0.0075, 12), this.boreMat);
    bore.rotation.y = Math.PI;
    bore.position.set(0, 0.018, -0.612);
    this.staticGroup.add(muzzleBrake, muzzleRing, bore);

    // Reciprocating metallic bolt carrier & curved charging handle on right side
    const boltBody = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.015, 0.076), this.chromeMat);
    boltBody.position.set(0.022, 0.02, -0.115);
    const chargingHandle = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.0075, 0.011), this.chromeMat);
    chargingHandle.position.set(0.034, 0.02, -0.132);
    chargingHandle.rotation.z = 0.25;
    this.slideGroup.add(boltBody, chargingHandle);
  }

  private buildM4a1s(): void {
    this.addRifleArms(-0.275, -0.014);

    // Collapsible tactical stock buffer tube
    const bufferTube = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.019, 0.22, 12), this.frameMat);
    bufferTube.rotation.x = Math.PI / 2;
    bufferTube.position.set(0, 0.01, 0.16);
    const stockCheek = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.062, 0.12), this.gripMat);
    stockCheek.position.set(0, -0.006, 0.2);
    this.staticGroup.add(bufferTube, stockCheek);

    // Ergonomic polymer pistol grip
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.115, 0.048), this.gripMat);
    grip.position.set(0, -0.072, 0.022);
    grip.rotation.x = 0.28;
    this.staticGroup.add(grip);

    // Trigger guard
    const guardBottom = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.008, 0.056), this.frameMat);
    guardBottom.position.set(0, -0.052, -0.032);
    const guardFront = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.032, 0.008), this.frameMat);
    guardFront.position.set(0, -0.036, -0.058);
    this.staticGroup.add(guardBottom, guardFront);

    // Lower & upper matte tactical receiver
    const lowerRec = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.042, 0.215), this.frameMat);
    lowerRec.position.set(0, -0.004, -0.055);
    const upperRec = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.032, 0.225), this.slideMat);
    upperRec.position.set(0, 0.028, -0.058);
    this.staticGroup.add(lowerRec, upperRec);

    // Iconic M4A1-S compact straight 20-round magazine
    const magWell = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.048, 0.068), this.frameMat);
    magWell.position.set(0, -0.032, -0.112);
    const magBody = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.125, 0.058), this.slideMat);
    magBody.position.set(0, -0.105, -0.118);
    magBody.rotation.x = -0.08;
    this.staticGroup.add(magWell, magBody);

    // Detachable carry handle & peep sight
    const carryTop = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.012, 0.165), this.frameMat);
    carryTop.position.set(0, 0.076, -0.062);
    const carryRear = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.036, 0.028), this.frameMat);
    carryRear.position.set(0, 0.058, 0.006);
    const carryFront = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.036, 0.022), this.frameMat);
    carryFront.position.set(0, 0.058, -0.132);
    const rearSightGlow = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.005, 0.004), this.sightMat);
    rearSightGlow.position.set(0, 0.077, 0.021);
    this.staticGroup.add(carryTop, carryRear, carryFront, rearSightGlow);

    // Ribbed round/quad-rail handguard
    const handguard = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.029, 0.195, 12), this.gripMat);
    handguard.rotation.x = Math.PI / 2;
    handguard.position.set(0, 0.018, -0.265);
    const deltaRing = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.032, 0.02, 14), this.slideMat);
    deltaRing.rotation.x = Math.PI / 2;
    deltaRing.position.set(0, 0.018, -0.168);
    this.staticGroup.add(handguard, deltaRing);

    // Top Picatinny rail + glowing side rails
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.008, 0.185), this.slideMat);
    topRail.position.set(0, 0.044, -0.265);
    this.staticGroup.add(topRail);

    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.007, 0.175), this.railMat);
      rail.position.set(side * 0.028, 0.018, -0.265);
      this.staticGroup.add(rail);
    }

    // Classic M4 A-frame front sight tower
    const aFrameBase = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.048, 0.034), this.barrelMat);
    aFrameBase.position.set(0, 0.052, -0.372);
    const aFramePost = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.014, 0.004), this.sightMat);
    aFramePost.position.set(0, 0.078, -0.372);
    this.staticGroup.add(aFrameBase, aFramePost);

    // Exposed barrel collar + signature long cylindrical suppressor
    const barrelNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.065, 14), this.barrelMat);
    barrelNeck.rotation.x = Math.PI / 2;
    barrelNeck.position.set(0, 0.022, -0.39);
    const suppressor = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.021, 0.195, 18), this.barrelMat);
    suppressor.rotation.x = Math.PI / 2;
    suppressor.position.set(0, 0.022, -0.512);
    const supCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.0225, 0.0225, 0.016, 18), this.frameMat);
    supCollar.rotation.x = Math.PI / 2;
    supCollar.position.set(0, 0.022, -0.42);
    const supRing = new THREE.Mesh(new THREE.CylinderGeometry(0.0206, 0.0206, 0.006, 18), this.railMat);
    supRing.rotation.x = Math.PI / 2;
    supRing.position.set(0, 0.022, -0.595);
    const bore = new THREE.Mesh(new THREE.CircleGeometry(0.011, 14), this.boreMat);
    bore.rotation.y = Math.PI;
    bore.position.set(0, 0.022, -0.611);
    this.staticGroup.add(barrelNeck, suppressor, supCollar, supRing, bore);

    // Reciprocating bolt carrier visible in ejection port
    const boltPlate = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.016, 0.056), this.chromeMat);
    boltPlate.position.set(0.022, 0.028, -0.088);
    this.slideGroup.add(boltPlate);
  }

  private buildDeagle(): void {
    this.addPistolArm(-0.006, 0.006);

    // Heavy wide grip & flared mag base
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.124, 0.066), this.gripMat);
    grip.position.set(0, -0.074, 0.018);
    grip.rotation.x = 0.25;
    this.staticGroup.add(grip);

    const magBase = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.015, 0.072), this.frameMat);
    magBase.position.set(0, -0.138, 0.036);
    magBase.rotation.x = 0.25;
    this.staticGroup.add(magBase);

    // Chunky heavy lower frame
    const lowerFrame = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.032, 0.255), this.frameMat);
    lowerFrame.position.set(0, -0.014, -0.095);
    this.staticGroup.add(lowerFrame);

    // Trigger guard
    const guardBottom = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.009, 0.062), this.frameMat);
    guardBottom.position.set(0, -0.054, -0.048);
    const guardFront = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.036, 0.009), this.frameMat);
    guardFront.position.set(0, -0.036, -0.078);
    this.staticGroup.add(guardBottom, guardFront);

    // Signature fixed heavy triangular-profile barrel front
    const heavyBarrel = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.044, 0.145), this.chromeMat);
    heavyBarrel.position.set(0, 0.022, -0.195);
    const barrelTopRib = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.014, 0.142), this.slideMat);
    barrelTopRib.position.set(0, 0.048, -0.194);
    const barrelUnderLug = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.022, 0.125), this.frameMat);
    barrelUnderLug.position.set(0, -0.006, -0.19);
    this.staticGroup.add(heavyBarrel, barrelTopRib, barrelUnderLug);

    // Large .50 AE muzzle face & glowing muzzle accent
    const muzzleCollar = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.046, 0.012), this.slideMat);
    muzzleCollar.position.set(0, 0.022, -0.268);
    const bore = new THREE.Mesh(new THREE.CircleGeometry(0.014, 16), this.boreMat);
    bore.rotation.y = Math.PI;
    bore.position.set(0, 0.024, -0.275);
    this.staticGroup.add(muzzleCollar, bore);

    // Front glowing blade sight
    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.014, 0.016), this.barrelMat);
    frontSight.position.set(0, 0.059, -0.248);
    const frontDot = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.006, 0.004), this.sightMat);
    frontDot.position.set(0, 0.061, -0.239);
    this.staticGroup.add(frontSight, frontDot);

    // Bold side neon rails on heavy barrel
    for (const side of [-1, 1]) {
      const barrelRail = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.008, 0.118), this.railMat);
      barrelRail.position.set(side * 0.024, 0.024, -0.195);
      this.staticGroup.add(barrelRail);
    }

    // Heavy metallic rear reciprocating slide (Desert Eagle splits barrel & rear slide)
    const rearSlide = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.048, 0.15), this.chromeMat);
    rearSlide.position.set(0, 0.022, -0.048);
    const slideTop = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.012, 0.145), this.slideMat);
    slideTop.position.set(0, 0.05, -0.048);
    const hammer = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.022, 0.018), this.barrelMat);
    hammer.position.set(0, 0.024, 0.034);
    hammer.rotation.x = 0.35;
    this.slideGroup.add(rearSlide, slideTop, hammer);

    // Rear combat sights with glowing dots
    const rearSightBase = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.012, 0.016), this.barrelMat);
    rearSightBase.position.set(0, 0.058, 0.018);
    this.slideGroup.add(rearSightBase);

    for (const side of [-1, 1]) {
      const dot = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.004), this.sightMat);
      dot.position.set(side * 0.012, 0.06, 0.027);
      this.slideGroup.add(dot);
    }
  }

  applyTheme(palette: ArenaViewmodelPalette): void {
    this.currentPalette = palette;
    this.tierAccents = palette.tierAccents;
    this.keyLight.color.setHex(palette.rimKeyColor);
    this.fillLight.color.setHex(palette.rimFillColor);
    this.slideMat.color.setHex(palette.slideColor);
    this.frameMat.color.setHex(palette.frameColor);
    this.sightMat.color.setHex(palette.sightColor);
    this.accentColor.setHex(palette.tierAccents[0]);
    this.targetAccent.setHex(palette.tierAccents[0]);
    this.railMat.color.copy(this.accentColor);
    this.railMat.emissive.copy(this.accentColor);
  }

  addLookDelta(dx: number, dy: number): void {
    this.swayX = clamp(this.swayX - dx * 0.00024, -0.026, 0.026);
    this.swayY = clamp(this.swayY + dy * 0.0002, -0.022, 0.022);
  }

  triggerShot(color: number, intensity: 'normal' | 'accent' | 'crit' | 'miss' = 'normal'): void {
    const scale = intensity === 'crit' ? 1.35 : intensity === 'accent' ? 1.15 : intensity === 'miss' ? 0.85 : 1;
    const r = this.rig.recoil;
    this.recoilKick = clamp(this.recoilKick + r.kick * scale, 0, r.maxKick);
    this.recoilPitch = clamp(this.recoilPitch + r.pitch * scale, 0, r.maxPitch);
    this.recoilRoll = (Math.random() - 0.5) * r.roll * scale;
    this.slideBlowback = r.slideBlowback;
    this.flashAge = 0;
    this.muzzleFlash.rotation.z = Math.random() * Math.PI;
    this.muzzleFlash.visible = true;
    const flashColor = intensity === 'crit' ? 0xfff3b0 : color;
    this.muzzleLight.color.setHex(flashColor);
    this.flashMats.forEach((mat, index) => {
      mat.color.setHex(index === 0 ? 0xffffff : flashColor);
    });
  }

  reset(): void {
    this.swayX = 0;
    this.swayY = 0;
    this.recoilKick = 0;
    this.recoilPitch = 0;
    this.recoilRoll = 0;
    this.slideBlowback = 0;
    this.flashAge = 1;
    this.muzzleFlash.visible = false;
    this.muzzleLight.intensity = 0;
    this.gunPivot.position.set(0, 0, 0);
    this.gunPivot.rotation.set(0, 0, 0, 'YXZ');
    this.slideGroup.position.set(0, 0, 0);
  }

  getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.root.updateWorldMatrix(true, true);
    return this.muzzleAnchor.getWorldPosition(out);
  }

  update(dt: number, seconds: number, comboTier: 0 | 1 | 2 | 3, beatPulse: number): void {
    const r = this.rig.recoil;
    const damp = 1 - Math.exp(-dt * 14);
    this.swayX = lerp(this.swayX, 0, damp);
    this.swayY = lerp(this.swayY, 0, damp);

    this.recoilKick *= Math.exp(-dt * r.kickDamp);
    this.recoilPitch *= Math.exp(-dt * r.pitchDamp);
    this.recoilRoll *= Math.exp(-dt * 18);
    this.slideBlowback *= Math.exp(-dt * r.slideDamp);

    // Subtle CS2-style breathing sway
    const idleX = Math.sin(seconds * 1.45) * 0.0028;
    const idleY = Math.cos(seconds * 2.9) * 0.0022;

    this.gunPivot.position.set(
      this.swayX + idleX,
      this.swayY + idleY - this.recoilKick * 0.14,
      this.recoilKick,
    );
    this.gunPivot.rotation.set(
      this.recoilPitch + this.swayY * 1.4,
      -this.swayX * 1.8,
      this.recoilRoll - this.swayX * 1.6,
      'YXZ',
    );
    this.slideGroup.position.z = this.slideBlowback;

    // Accent rail color follows combo tier & pulses gently with the beat
    this.targetAccent.setHex(this.tierAccents[comboTier]);
    this.accentColor.lerp(this.targetAccent, 1 - Math.exp(-dt * 6));
    this.railMat.color.copy(this.accentColor);
    this.railMat.emissive.copy(this.accentColor);
    this.railMat.emissiveIntensity = 1.15 + beatPulse * 0.85 + comboTier * 0.25;

    // Crisp short muzzle flash at the barrel tip
    if (this.flashAge < this.flashDuration) {
      this.flashAge += dt;
      const t = clamp(1 - this.flashAge / this.flashDuration, 0, 1);
      const scale = (0.65 + 0.65 * t) * r.flashScale;
      this.muzzleFlash.scale.setScalar(scale);
      this.flashMats.forEach((mat, index) => {
        mat.opacity = (index === 0 ? 0.95 : 0.72) * t;
      });
      this.muzzleLight.intensity = 2.6 * t;
    } else if (this.muzzleFlash.visible) {
      this.muzzleFlash.visible = false;
      this.muzzleLight.intensity = 0;
    }
  }
}

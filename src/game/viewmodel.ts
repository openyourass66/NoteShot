import * as THREE from 'three';
import type { ArenaViewmodelPalette } from './arenaThemes';

const { clamp, lerp } = THREE.MathUtils;

const BASE_POS = new THREE.Vector3(0.225, -0.192, -0.53);
const BASE_ROT = new THREE.Euler(0.018, 0.055, -0.022, 'YXZ');

const DEFAULT_TIER_ACCENT_COLORS: readonly [number, number, number, number] = [
  0x00e5ff, 0x38bdf8, 0xffb703, 0xff3d71,
];

export class FirstPersonViewmodel {
  readonly root = new THREE.Group();
  private readonly gunPivot = new THREE.Group();
  private readonly slideGroup = new THREE.Group();
  private readonly muzzleAnchor = new THREE.Object3D();
  private readonly muzzleFlash = new THREE.Group();
  private readonly flashMats: THREE.MeshBasicMaterial[] = [];
  private readonly muzzleLight: THREE.PointLight;
  private readonly keyLight: THREE.PointLight;
  private readonly fillLight: THREE.PointLight;
  private readonly frameMat: THREE.MeshStandardMaterial;
  private readonly slideMat: THREE.MeshStandardMaterial;
  private readonly sightMat: THREE.MeshBasicMaterial;
  private readonly railMat: THREE.MeshStandardMaterial;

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

  constructor() {
    this.root.position.copy(BASE_POS);
    this.root.rotation.copy(BASE_ROT);
    this.root.add(this.gunPivot);

    // Subtle camera-space rim light so dark tactical metal stays crisp inside the arena.
    this.keyLight = new THREE.PointLight(0xdbeafe, 1.35, 2.6, 1.6);
    this.keyLight.position.set(-0.22, 0.32, 0.25);
    this.root.add(this.keyLight);

    this.fillLight = new THREE.PointLight(0x38bdf8, 0.55, 2.2, 1.8);
    this.fillLight.position.set(0.35, -0.1, -0.1);
    this.root.add(this.fillLight);

    // Materials
    const sleeveMat = new THREE.MeshStandardMaterial({
      color: 0x111827, roughness: 0.88, metalness: 0.08,
    });
    const gloveMat = new THREE.MeshStandardMaterial({
      color: 0x1b2232, roughness: 0.78, metalness: 0.14,
    });
    this.frameMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b, roughness: 0.56, metalness: 0.42,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a, roughness: 0.84, metalness: 0.15,
    });
    this.slideMat = new THREE.MeshStandardMaterial({
      color: 0x334155, roughness: 0.34, metalness: 0.76,
    });
    const barrelMat = new THREE.MeshStandardMaterial({
      color: 0x1e2c42, roughness: 0.28, metalness: 0.82,
    });
    this.sightMat = new THREE.MeshBasicMaterial({
      color: 0x4bf0ff, toneMapped: false,
    });
    const frameMat = this.frameMat;
    const slideMat = this.slideMat;
    const sightMat = this.sightMat;
    this.railMat = new THREE.MeshStandardMaterial({
      color: 0x00e5ff,
      emissive: new THREE.Color(0x00e5ff),
      emissiveIntensity: 1.5,
      roughness: 0.2,
      metalness: 0.2,
      toneMapped: false,
    });

    // --- Tactical forearm & gloved hand (anchored off-screen bottom-right) ---
    const armGroup = new THREE.Group();
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.056, 0.36, 12), sleeveMat);
    forearm.rotation.set(1.36, 0, -0.26);
    forearm.position.set(0.065, -0.145, 0.215);
    armGroup.add(forearm);

    const wristCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.045, 0.055, 12), gloveMat);
    wristCuff.rotation.set(1.32, 0, -0.22);
    wristCuff.position.set(0.025, -0.098, 0.085);
    armGroup.add(wristCuff);

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.072, 0.084), gloveMat);
    palm.position.set(0.008, -0.068, 0.028);
    palm.rotation.set(0.24, -0.08, 0.06);
    armGroup.add(palm);

    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.022, 0.068), gloveMat);
    thumb.position.set(-0.028, -0.032, -0.008);
    thumb.rotation.set(-0.08, 0.14, 0);
    armGroup.add(thumb);

    const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.056, 0.036), gloveMat);
    fingers.position.set(-0.002, -0.074, -0.024);
    fingers.rotation.set(0.22, 0, 0);
    armGroup.add(fingers);

    this.gunPivot.add(armGroup);

    // --- Lower pistol frame & grip ---
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.118, 0.058), gripMat);
    grip.position.set(0, -0.072, 0.015);
    grip.rotation.x = 0.23;
    this.gunPivot.add(grip);

    const magBase = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.014, 0.062), frameMat);
    magBase.position.set(0, -0.132, 0.03);
    magBase.rotation.x = 0.23;
    this.gunPivot.add(magBase);

    const lowerReceiver = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.028, 0.225), frameMat);
    lowerReceiver.position.set(0, -0.015, -0.078);
    this.gunPivot.add(lowerReceiver);

    // Trigger guard
    const guardBottom = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.008, 0.058), frameMat);
    guardBottom.position.set(0, -0.052, -0.046);
    const guardFront = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.034, 0.008), frameMat);
    guardFront.position.set(0, -0.036, -0.073);
    this.gunPivot.add(guardBottom, guardFront);

    // Compact tactical compensator / suppressor front (CS2 USP-S inspired silhouette)
    const barrelOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.0185, 0.0195, 0.135, 16), barrelMat);
    barrelOuter.rotation.x = Math.PI / 2;
    barrelOuter.position.set(0, 0.012, -0.245);
    this.gunPivot.add(barrelOuter);

    const barrelCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.014, 16), frameMat);
    barrelCollar.rotation.x = Math.PI / 2;
    barrelCollar.position.set(0, 0.012, -0.184);
    const barrelTipRing = new THREE.Mesh(new THREE.CylinderGeometry(0.0192, 0.0192, 0.006, 16), this.railMat);
    barrelTipRing.rotation.x = Math.PI / 2;
    barrelTipRing.position.set(0, 0.012, -0.302);
    this.gunPivot.add(barrelCollar, barrelTipRing);

    const barrelBore = new THREE.Mesh(
      new THREE.CircleGeometry(0.011, 14),
      new THREE.MeshBasicMaterial({ color: 0x02040a }),
    );
    barrelBore.rotation.y = Math.PI;
    barrelBore.position.set(0, 0.012, -0.313);
    this.gunPivot.add(barrelBore);

    // Under-barrel laser module
    const underModule = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.02, 0.068), barrelMat);
    underModule.position.set(0, -0.035, -0.132);
    this.gunPivot.add(underModule);

    // --- Reciprocating top slide ---
    const slideMain = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.038, 0.228), slideMat);
    slideMain.position.set(0, 0.015, -0.072);
    this.slideGroup.add(slideMain);

    const slideTopBevel = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.009, 0.222), slideMat);
    slideTopBevel.position.set(0, 0.037, -0.072);
    this.slideGroup.add(slideTopBevel);

    // Ejection port accent on right side
    const port = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.018, 0.046), barrelMat);
    port.position.set(0.023, 0.02, -0.075);
    this.slideGroup.add(port);

    // Neon energy side rails (left & right of slide)
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.0065, 0.145), this.railMat);
      rail.position.set(side * 0.0245, 0.013, -0.095);
      this.slideGroup.add(rail);
    }

    // Glowing tritium iron sights (rear pair + front post)
    const rearSightBase = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.011, 0.014), barrelMat);
    rearSightBase.position.set(0, 0.044, 0.026);
    this.slideGroup.add(rearSightBase);

    for (const side of [-1, 1]) {
      const dot = new THREE.Mesh(new THREE.BoxGeometry(0.0055, 0.0055, 0.004), sightMat);
      dot.position.set(side * 0.011, 0.046, 0.0335);
      this.slideGroup.add(dot);
    }

    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.011, 0.012), barrelMat);
    frontSight.position.set(0, 0.045, -0.172);
    const frontDot = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.005, 0.004), sightMat);
    frontDot.position.set(0, 0.047, -0.165);
    this.slideGroup.add(frontSight, frontDot);

    this.gunPivot.add(this.slideGroup);

    // --- Muzzle anchor & crisp star-shaped muzzle flash ---
    this.muzzleAnchor.position.set(0, 0.012, -0.322);
    this.gunPivot.add(this.muzzleAnchor);

    this.muzzleLight = new THREE.PointLight(0x7df4ff, 0, 2.0, 2);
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
  }

  applyTheme(palette: ArenaViewmodelPalette): void {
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
    this.recoilKick = clamp(this.recoilKick + 0.042 * scale, 0, 0.068);
    this.recoilPitch = clamp(this.recoilPitch + 0.125 * scale, 0, 0.21);
    this.recoilRoll = (Math.random() - 0.5) * 0.05 * scale;
    this.slideBlowback = 0.054;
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
  }

  getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.root.updateWorldMatrix(true, true);
    return this.muzzleAnchor.getWorldPosition(out);
  }

  update(dt: number, seconds: number, comboTier: 0 | 1 | 2 | 3, beatPulse: number): void {
    const damp = 1 - Math.exp(-dt * 14);
    this.swayX = lerp(this.swayX, 0, damp);
    this.swayY = lerp(this.swayY, 0, damp);

    const recoilDamp = Math.exp(-dt * 20);
    this.recoilKick *= recoilDamp;
    this.recoilPitch *= Math.exp(-dt * 17);
    this.recoilRoll *= Math.exp(-dt * 18);
    this.slideBlowback *= Math.exp(-dt * 34);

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
      const scale = 0.65 + 0.65 * t;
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

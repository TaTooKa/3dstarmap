import * as THREE from 'three';
import type { StarNode } from '../logic/types';

const SPECTRAL_COLORS: Record<string, number> = {
  O: 0x9bb0ff,
  B: 0xaabfff,
  A: 0xcad7ff,
  F: 0xf8f7ff,
  G: 0xfff4ea,
  K: 0xffd2a1,
  M: 0xff9b5e,
};

function getSpectralColor(spect: string): number {
  const match = spect.trim().toUpperCase().match(/[OBAFGKM]/);
  return match ? SPECTRAL_COLORS[match[0]] : 0xcbd5e1;
}

function getStarScale(star: StarNode): number {
  if (star.id === '0') return 1.75;
  if (star.lore) return 1.35;
  if (star.mag === null) return 0.85;
  // Brighter (lower magnitude) stars appear slightly larger
  const normalized = THREE.MathUtils.clamp((12 - star.mag) / 12, 0, 1);
  return 0.7 + normalized * 0.75;
}

/**
 * Renders all sector stars via a single InstancedMesh, batched vertical
 * drop lines to Y=0, and an invisible hit mesh for forgiving raycasting.
 */
export class StarField {
  public readonly group = new THREE.Group();
  public readonly hitMesh: THREE.InstancedMesh;

  private readonly stars: StarNode[];
  private readonly visualMesh: THREE.InstancedMesh;
  private readonly dropLines: THREE.LineSegments;
  private readonly selectionRing: THREE.Mesh;

  constructor(stars: StarNode[]) {
    this.stars = stars;
    const count = stars.length;

    const visualGeo = new THREE.SphereGeometry(0.11, 14, 14);
    const visualMat = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.visualMesh = new THREE.InstancedMesh(visualGeo, visualMat, count);

    const hitGeo = new THREE.SphereGeometry(0.28, 8, 8);
    const hitMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    });
    this.hitMesh = new THREE.InstancedMesh(hitGeo, hitMat, count);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const dropPositions = new Float32Array(count * 6);

    for (let i = 0; i < count; i++) {
      const star = stars[i];
      const scale = getStarScale(star);

      dummy.position.set(star.x, star.y, star.z);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      this.visualMesh.setMatrixAt(i, dummy.matrix);

      dummy.scale.setScalar(Math.max(1, scale));
      dummy.updateMatrix();
      this.hitMesh.setMatrixAt(i, dummy.matrix);

      color.setHex(getSpectralColor(star.spect));
      this.visualMesh.setColorAt(i, color);

      const offset = i * 6;
      dropPositions[offset] = star.x;
      dropPositions[offset + 1] = star.y;
      dropPositions[offset + 2] = star.z;
      dropPositions[offset + 3] = star.x;
      dropPositions[offset + 4] = 0;
      dropPositions[offset + 5] = star.z;
    }

    this.visualMesh.instanceMatrix.needsUpdate = true;
    if (this.visualMesh.instanceColor) {
      this.visualMesh.instanceColor.needsUpdate = true;
    }
    this.hitMesh.instanceMatrix.needsUpdate = true;

    const dropGeo = new THREE.BufferGeometry();
    dropGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(dropPositions, 3)
    );
    const dropMat = new THREE.LineBasicMaterial({
      color: 0x334155,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.dropLines = new THREE.LineSegments(dropGeo, dropMat);

    const ringGeo = new THREE.RingGeometry(0.24, 0.31, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.selectionRing = new THREE.Mesh(ringGeo, ringMat);
    this.selectionRing.visible = false;

    this.group.add(this.dropLines, this.visualMesh, this.hitMesh, this.selectionRing);
  }

  public getStarAtInstance(instanceId: number): StarNode | undefined {
    return this.stars[instanceId];
  }

  public setSelectedStar(star: StarNode | null): void {
    if (!star) {
      this.selectionRing.visible = false;
      return;
    }
    this.selectionRing.position.set(star.x, star.y, star.z);
    this.selectionRing.visible = true;
  }

  public updateBillboard(camera: THREE.Camera): void {
    if (this.selectionRing.visible) {
      this.selectionRing.quaternion.copy(camera.quaternion);
    }
  }

  public setDropLinesVisible(visible: boolean): void {
    this.dropLines.visible = visible;
  }
}

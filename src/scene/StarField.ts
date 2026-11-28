import * as THREE from 'three';
import { SECURITY_COLORS, type StarNode } from '../logic/types';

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
  if (star.faction) return 1.15;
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
  private readonly glowPoints: THREE.Points;
  private readonly dropLines: THREE.LineSegments;
  private readonly selectionRing: THREE.Mesh;

  constructor(stars: StarNode[]) {
    this.stars = stars;
    const count = stars.length;

    const visualGeo = new THREE.SphereGeometry(0.048, 14, 14);
    const visualMat = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.visualMesh = new THREE.InstancedMesh(visualGeo, visualMat, count);

    const hitGeo = new THREE.SphereGeometry(0.26, 8, 8);
    const hitMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    });
    this.hitMesh = new THREE.InstancedMesh(hitGeo, hitMat, count);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const dropPositions = new Float32Array(count * 6);
    const glowPositions = new Float32Array(count * 3);
    const glowColors = new Float32Array(count * 3);
    const glowSizes = new Float32Array(count);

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

      const pOffset = i * 3;
      glowPositions[pOffset] = star.x;
      glowPositions[pOffset + 1] = star.y;
      glowPositions[pOffset + 2] = star.z;
      glowColors[pOffset] = color.r;
      glowColors[pOffset + 1] = color.g;
      glowColors[pOffset + 2] = color.b;
      glowSizes[i] = scale;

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

    const glowGeo = new THREE.BufferGeometry();
    glowGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(glowPositions, 3)
    );
    glowGeo.setAttribute('color', new THREE.BufferAttribute(glowColors, 3));
    glowGeo.setAttribute('aSize', new THREE.BufferAttribute(glowSizes, 1));

    const glowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: `
        uniform float uPixelRatio;
        attribute float aSize;
        attribute vec3 color;
        varying vec3 vColor;
        void main() {
          vColor = color;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(
            aSize * (560.0 * uPixelRatio / max(1.0, -mvPosition.z)),
            10.0,
            180.0
          );
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float dist = length(uv) * 2.0;
          if (dist > 1.0) discard;
          float glow = pow(1.0 - dist, 2.4) * 0.95;
          gl_FragColor = vec4(vColor, glow);
        }
      `,
    });
    this.glowPoints = new THREE.Points(glowGeo, glowMat);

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
    this.dropLines.visible = false;

    const ringGeo = new THREE.RingGeometry(0.18, 0.24, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.selectionRing = new THREE.Mesh(ringGeo, ringMat);
    this.selectionRing.visible = false;

    this.group.add(
      this.dropLines,
      this.glowPoints,
      this.visualMesh,
      this.hitMesh,
      this.selectionRing
    );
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

  public setColorMode(
    mode: 'spectral' | 'sector' | 'faction' | 'security',
    activeFilter?: Set<string> | null
  ): void {
    const color = new THREE.Color();
    const glowColorAttr = this.glowPoints.geometry.getAttribute(
      'color'
    ) as THREE.BufferAttribute;
    const hasFilter = Boolean(activeFilter && activeFilter.size > 0);

    for (let i = 0; i < this.stars.length; i++) {
      const star = this.stars[i];
      if (mode === 'faction') {
        const match =
          star.faction &&
          star.factionColor &&
          (!hasFilter || activeFilter!.has(star.faction));
        color.set(match ? star.factionColor! : 0x334155);
      } else if (mode === 'sector') {
        const match =
          star.sectorId &&
          star.sectorColor &&
          (!hasFilter || activeFilter!.has(star.sectorId));
        color.set(match ? star.sectorColor! : 0x334155);
      } else if (mode === 'security') {
        const match = !hasFilter || activeFilter!.has(star.security);
        color.set(match ? SECURITY_COLORS[star.security] : 0x334155);
      } else {
        color.setHex(getSpectralColor(star.spect));
      }

      this.visualMesh.setColorAt(i, color);
      glowColorAttr.setXYZ(i, color.r, color.g, color.b);
    }

    if (this.visualMesh.instanceColor) {
      this.visualMesh.instanceColor.needsUpdate = true;
    }
    glowColorAttr.needsUpdate = true;
  }
}

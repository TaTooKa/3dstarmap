import * as THREE from 'three';

/**
 * Renders a subtle Y=0 galactic reference grid and concentric parsec rings
 * so 3D star elevations are immediately readable.
 */
export class ReferenceGrid {
  public readonly group = new THREE.Group();

  constructor(radiusParsecs = 15) {
    const gridSize = Math.ceil(radiusParsecs * 2.2);
    const grid = new THREE.GridHelper(gridSize, gridSize, 0x334155, 0x1e293b);
    const gridMaterials = Array.isArray(grid.material)
      ? grid.material
      : [grid.material];
    for (const mat of gridMaterials) {
      mat.transparent = true;
      mat.opacity = 0.25;
      mat.depthWrite = false;
    }
    this.group.add(grid);

    const ringStep = 5;
    for (let r = ringStep; r <= radiusParsecs; r += ringStep) {
      this.group.add(this.createRing(r));
    }
  }

  private createRing(radius: number): THREE.LineLoop {
    const segments = 96;
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      points.push(
        new THREE.Vector3(Math.cos(theta) * radius, 0, Math.sin(theta) * radius)
      );
    }
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    return new THREE.LineLoop(geometry, material);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }
}

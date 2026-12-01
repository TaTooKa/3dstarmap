import * as THREE from 'three';
import type {
  MapLabelSize,
  StarNode,
  StarSectorGraph,
} from '../logic/types';

export type MapLabelMode = 'sector' | 'faction' | null;

interface MapLabel {
  key: string;
  kind: Exclude<MapLabelMode, null>;
  members: StarNode[];
  screenPosition: { x: number; y: number } | null;
  element: HTMLDivElement;
}

interface ProjectedLabel {
  label: MapLabel;
  x: number;
  y: number;
  depth: number;
}

function isInView(position: THREE.Vector3): boolean {
  return (
    position.z >= -1 &&
    position.z <= 1 &&
    position.x >= -1 &&
    position.x <= 1 &&
    position.y >= -1 &&
    position.y <= 1
  );
}

const LABEL_SMOOTHING_MS = 100;

export class MapLabels {
  private readonly overlay: HTMLElement;
  private readonly viewport: HTMLElement;
  private readonly layer: HTMLDivElement;
  private readonly labels: MapLabel[] = [];
  private mode: MapLabelMode = null;
  private size: MapLabelSize = 'medium';
  private activeFilter: Set<string> | null = null;
  private lastUpdateTime: number | null = null;

  constructor(
    container: HTMLElement,
    viewport: HTMLElement,
    graph: StarSectorGraph
  ) {
    this.overlay = container;
    this.viewport = viewport;
    this.layer = document.createElement('div');
    this.layer.className = 'map-label-layer';
    this.layer.setAttribute('aria-hidden', 'true');
    this.layer.dataset.size = this.size;
    container.appendChild(this.layer);

    const stars = Array.from(graph.starsById.values());
    for (const sector of graph.sectors.values()) {
      const members = stars.filter((star) => star.sectorId === sector.id);
      if (members.length > 0) {
        this.addLabel('sector', sector.id, sector.name, sector.color, members);
      }
    }

    for (const faction of graph.factions.values()) {
      const members = stars.filter((star) => star.faction === faction.name);
      if (members.length > 0) {
        this.addLabel(
          'faction',
          faction.name,
          faction.name,
          faction.color,
          members
        );
      }
    }
  }

  public setMode(
    mode: MapLabelMode,
    activeFilter: Set<string> | null = null
  ): void {
    this.mode = mode;
    this.activeFilter = activeFilter;
    for (const label of this.labels) {
      const visible =
        label.kind === mode &&
        (!activeFilter || activeFilter.has(label.key));
      label.screenPosition = null;
      if (!visible) label.element.classList.remove('label-visible');
    }
  }

  public setSize(size: MapLabelSize): void {
    if (this.size === size) return;
    this.size = size;
    this.layer.dataset.size = size;
    for (const label of this.labels) {
      label.screenPosition = null;
      if (size === 'off') label.element.classList.remove('label-visible');
    }
  }

  public update(camera: THREE.Camera): void {
    if (!this.mode || this.size === 'off') {
      for (const label of this.labels) {
        label.element.classList.remove('label-visible');
      }
      return;
    }

    camera.updateMatrixWorld();
    const viewportBounds = this.viewport.getBoundingClientRect();
    const layerBounds = this.layer.getBoundingClientRect();
    if (viewportBounds.width <= 0 || viewportBounds.height <= 0) return;
    const now = performance.now();
    const deltaTime =
      this.lastUpdateTime === null ? 0 : Math.max(0, now - this.lastUpdateTime);
    this.lastUpdateTime = now;
    const smoothing = 1 - Math.exp(-deltaTime / LABEL_SMOOTHING_MS);
    const occluders = Array.from(
      this.overlay.querySelectorAll<HTMLElement>(
        '.hud-panel:not(.hidden):not(.panel-minimized)'
      )
    ).map((panel) => panel.getBoundingClientRect());

    const candidates: ProjectedLabel[] = [];
    const projectedPosition = new THREE.Vector3();
    for (const label of this.labels) {
      const visible =
        label.kind === this.mode &&
        (!this.activeFilter || this.activeFilter.has(label.key));
      if (!visible) {
        label.element.classList.remove('label-visible');
        continue;
      }

      let x = 0;
      let y = 0;
      let depth = 0;
      let visibleMemberCount = 0;
      for (const star of label.members) {
        projectedPosition.set(star.x, star.y, star.z).project(camera);
        if (!isInView(projectedPosition)) continue;

        x +=
          viewportBounds.left +
          ((projectedPosition.x + 1) / 2) * viewportBounds.width -
          layerBounds.left;
        y +=
          viewportBounds.top +
          ((1 - projectedPosition.y) / 2) * viewportBounds.height -
          layerBounds.top;

        const dx = star.x - camera.position.x;
        const dy = star.y - camera.position.y;
        const dz = star.z - camera.position.z;
        depth += dx * dx + dy * dy + dz * dz;
        visibleMemberCount += 1;
      }

      if (visibleMemberCount === 0) {
        label.screenPosition = null;
        label.element.classList.remove('label-visible');
        continue;
      }

      const targetX = x / visibleMemberCount;
      const targetY = y / visibleMemberCount;
      const position = label.screenPosition
        ? {
            x:
              label.screenPosition.x +
              (targetX - label.screenPosition.x) * smoothing,
            y:
              label.screenPosition.y +
              (targetY - label.screenPosition.y) * smoothing,
          }
        : { x: targetX, y: targetY };
      label.screenPosition = position;
      x = position.x;
      y = position.y;
      label.element.style.left = `${x}px`;
      label.element.style.top = `${y}px`;
      label.element.classList.add('label-visible');
      candidates.push({
        label,
        x,
        y,
        depth: depth / visibleMemberCount,
      });
    }

    candidates.sort((a, b) => a.depth - b.depth);
    const occupied: Array<{
      left: number;
      top: number;
      right: number;
      bottom: number;
    }> = [];
    const gap = 8;

    for (const { label, x, y } of candidates) {
      const width = label.element.offsetWidth;
      const height = label.element.offsetHeight;
      const left = layerBounds.left + x - width / 2;
      const top = layerBounds.top + y - height - gap;
      const right = left + width;
      const bottom = top + height;
      const insideViewport =
        left >= viewportBounds.left &&
        top >= viewportBounds.top &&
        right <= viewportBounds.right &&
        bottom <= viewportBounds.bottom;
      const overlaps = occupied.some(
        (box) =>
          left < box.right + gap &&
          right + gap > box.left &&
          top < box.bottom + gap &&
          bottom + gap > box.top
      );
      const coveredByPanel = occluders.some(
        (box) =>
          left < box.right &&
          right > box.left &&
          top < box.bottom &&
          bottom > box.top
      );

      if (!insideViewport || overlaps || coveredByPanel) {
        label.element.classList.remove('label-visible');
        continue;
      }

      occupied.push({ left, top, right, bottom });
    }
  }

  private addLabel(
    kind: Exclude<MapLabelMode, null>,
    key: string,
    text: string,
    color: string,
    members: StarNode[]
  ): void {
    const element = document.createElement('div');
    element.className = `map-label map-label-${kind}`;
    element.textContent = text;
    element.style.color = color;
    this.layer.appendChild(element);
    this.labels.push({
      key,
      kind,
      members,
      screenPosition: null,
      element,
    });
  }
}

import * as THREE from 'three';
import type { StarNode, StarSectorGraph } from '../logic/types';

export type MapLabelMode = 'sector' | 'faction' | null;

interface MapLabel {
  key: string;
  kind: Exclude<MapLabelMode, null>;
  position: THREE.Vector3;
  element: HTMLDivElement;
}

interface ProjectedLabel {
  label: MapLabel;
  x: number;
  y: number;
  depth: number;
}

function findLabelAnchor(
  members: StarNode[],
  preferredStarId?: string
): THREE.Vector3 | null {
  const preferred = members.find((star) => star.id === preferredStarId);
  if (preferred) return new THREE.Vector3(preferred.x, preferred.y, preferred.z);
  if (members.length === 0) return null;

  const center = new THREE.Vector3();
  for (const star of members) {
    center.x += star.x;
    center.y += star.y;
    center.z += star.z;
  }
  center.divideScalar(members.length);

  let closestStar = members[0];
  let closestDistance = Infinity;
  for (const star of members) {
    const distance = center.distanceToSquared(
      new THREE.Vector3(star.x, star.y, star.z)
    );
    if (distance < closestDistance) {
      closestStar = star;
      closestDistance = distance;
    }
  }

  return new THREE.Vector3(closestStar.x, closestStar.y, closestStar.z);
}

export class MapLabels {
  private readonly overlay: HTMLElement;
  private readonly viewport: HTMLElement;
  private readonly layer: HTMLDivElement;
  private readonly labels: MapLabel[] = [];
  private mode: MapLabelMode = null;
  private activeFilter: Set<string> | null = null;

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
    container.appendChild(this.layer);

    const stars = Array.from(graph.starsById.values());
    for (const sector of graph.sectors.values()) {
      const members = stars.filter((star) => star.sectorId === sector.id);
      const position = findLabelAnchor(members, sector.hubId);
      if (position) {
        this.addLabel('sector', sector.id, sector.name, sector.color, position);
      }
    }

    for (const faction of graph.factions.values()) {
      const members = stars.filter((star) => star.faction === faction.name);
      const position = findLabelAnchor(members, faction.labelStarId);
      if (position) {
        this.addLabel(
          'faction',
          faction.name,
          faction.name,
          faction.color,
          position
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
      label.element.classList.toggle('hidden', !visible);
    }
  }

  public update(camera: THREE.Camera): void {
    if (!this.mode) return;

    camera.updateMatrixWorld();
    const viewportBounds = this.viewport.getBoundingClientRect();
    const layerBounds = this.layer.getBoundingClientRect();
    if (viewportBounds.width <= 0 || viewportBounds.height <= 0) return;
    const occluders = Array.from(
      this.overlay.querySelectorAll<HTMLElement>(
        '.hud-panel:not(.hidden):not(.panel-minimized)'
      )
    ).map((panel) => panel.getBoundingClientRect());

    const candidates: ProjectedLabel[] = [];
    for (const label of this.labels) {
      const visible =
        label.kind === this.mode &&
        (!this.activeFilter || this.activeFilter.has(label.key));
      if (!visible) {
        label.element.classList.add('hidden');
        continue;
      }

      const projected = label.position.clone().project(camera);
      if (
        projected.z < -1 ||
        projected.z > 1 ||
        projected.x < -1 ||
        projected.x > 1 ||
        projected.y < -1 ||
        projected.y > 1
      ) {
        label.element.classList.add('hidden');
        continue;
      }

      const x =
        viewportBounds.left +
        ((projected.x + 1) / 2) * viewportBounds.width -
        layerBounds.left;
      const y =
        viewportBounds.top +
        ((1 - projected.y) / 2) * viewportBounds.height -
        layerBounds.top;
      label.element.style.left = `${x}px`;
      label.element.style.top = `${y}px`;
      label.element.classList.remove('hidden');
      candidates.push({
        label,
        x,
        y,
        depth: label.position.distanceToSquared(camera.position),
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
        label.element.classList.add('hidden');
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
    position: THREE.Vector3
  ): void {
    const element = document.createElement('div');
    element.className = `map-label map-label-${kind} hidden`;
    element.textContent = text;
    element.style.color = color;
    this.layer.appendChild(element);
    this.labels.push({ key, kind, position, element });
  }
}

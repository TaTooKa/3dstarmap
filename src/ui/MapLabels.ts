import * as THREE from 'three';
import type {
  MapLabelSize,
  StarNode,
  StarSectorGraph,
} from '../logic/types';

export type MapLabelMode = 'sector' | 'faction' | null;
type SystemLabelMode = 'spectral' | 'sector' | 'faction' | 'security';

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

interface SystemLabel {
  star: StarNode;
  element: HTMLDivElement;
}

interface ProjectedSystemLabel {
  label: SystemLabel;
  x: number;
  y: number;
  depth: number;
}

export interface MapLabelPerformanceStats {
  systemTotal: number;
  systemCandidates: number;
  systemVisible: number;
  groupTotal: number;
  groupCandidates: number;
  groupVisible: number;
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
const SYSTEM_LABEL_THIRTY_PERCENT_DISTANCE = 20;
const SYSTEM_LABEL_MIN_OPACITY_DISTANCE = 40;
const SYSTEM_LABEL_THIRTY_PERCENT_OPACITY = 0.3;
const SYSTEM_LABEL_MIN_OPACITY = 0.1;

function getSystemLabelOpacity(distance: number): number {
  if (distance <= SYSTEM_LABEL_THIRTY_PERCENT_DISTANCE) {
    const fadeProgress = THREE.MathUtils.clamp(
      distance / SYSTEM_LABEL_THIRTY_PERCENT_DISTANCE,
      0,
      1
    );
    return 1 - fadeProgress * (1 - SYSTEM_LABEL_THIRTY_PERCENT_OPACITY);
  }

  const fadeProgress = THREE.MathUtils.clamp(
    (distance - SYSTEM_LABEL_THIRTY_PERCENT_DISTANCE) /
      (SYSTEM_LABEL_MIN_OPACITY_DISTANCE -
        SYSTEM_LABEL_THIRTY_PERCENT_DISTANCE),
    0,
    1
  );
  return (
    SYSTEM_LABEL_THIRTY_PERCENT_OPACITY -
    fadeProgress *
      (SYSTEM_LABEL_THIRTY_PERCENT_OPACITY - SYSTEM_LABEL_MIN_OPACITY)
  );
}

export class MapLabels {
  private readonly overlay: HTMLElement;
  private readonly viewport: HTMLElement;
  private readonly layer: HTMLDivElement;
  private readonly labels: MapLabel[] = [];
  private readonly systemLabels: SystemLabel[] = [];
  private mode: MapLabelMode = null;
  private systemLabelMode: SystemLabelMode = 'spectral';
  private size: MapLabelSize = 'medium';
  private systemLabelsVisible = true;
  private activeFilter: Set<string> | null = null;
  private lastUpdateTime: number | null = null;
  private systemLabelCandidateCount = 0;
  private systemLabelVisibleCount = 0;
  private groupLabelCandidateCount = 0;
  private groupLabelVisibleCount = 0;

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

    for (const star of stars) {
      const element = document.createElement('div');
      element.className = 'system-label';
      element.textContent = star.displayName;
      this.layer.appendChild(element);
      this.systemLabels.push({ star, element });
    }
  }

  public setSystemLabelsVisible(visible: boolean): void {
    this.systemLabelsVisible = visible;
    if (!visible) {
      for (const label of this.systemLabels) {
        label.element.classList.remove('system-label-visible');
      }
    }
  }

  public setMode(
    mode: SystemLabelMode,
    activeFilter: Set<string> | null = null
  ): void {
    this.systemLabelMode = mode;
    this.mode = mode === 'sector' || mode === 'faction' ? mode : null;
    this.activeFilter = activeFilter;
    for (const label of this.labels) {
      const visible =
        label.kind === this.mode &&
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

  public getPerformanceStats(): MapLabelPerformanceStats {
    return {
      systemTotal: this.systemLabels.length,
      systemCandidates: this.systemLabelCandidateCount,
      systemVisible: this.systemLabelVisibleCount,
      groupTotal: this.labels.length,
      groupCandidates: this.groupLabelCandidateCount,
      groupVisible: this.groupLabelVisibleCount,
    };
  }

  public update(camera: THREE.Camera): void {
    const updateSystemLabels = this.systemLabelsVisible;
    const updateMapLabels = this.mode !== null && this.size !== 'off';
    this.systemLabelCandidateCount = 0;
    this.systemLabelVisibleCount = 0;
    this.groupLabelCandidateCount = 0;
    this.groupLabelVisibleCount = 0;
    if (!updateSystemLabels && !updateMapLabels) return;

    camera.updateMatrixWorld();
    const viewportBounds = this.viewport.getBoundingClientRect();
    const layerBounds = this.layer.getBoundingClientRect();
    if (viewportBounds.width <= 0 || viewportBounds.height <= 0) return;
    const occluders = Array.from(
      this.overlay.querySelectorAll<HTMLElement>(
        '.hud-panel:not(.hidden):not(.panel-minimized)'
      )
    ).map((panel) => panel.getBoundingClientRect());

    if (updateSystemLabels) {
      this.updateSystemLabels(camera, viewportBounds, layerBounds, occluders);
    }

    if (!updateMapLabels) {
      for (const label of this.labels) {
        label.element.classList.remove('label-visible');
      }
      return;
    }

    const now = performance.now();
    const deltaTime =
      this.lastUpdateTime === null ? 0 : Math.max(0, now - this.lastUpdateTime);
    this.lastUpdateTime = now;
    const smoothing = 1 - Math.exp(-deltaTime / LABEL_SMOOTHING_MS);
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
    this.groupLabelCandidateCount = candidates.length;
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
      this.groupLabelVisibleCount++;
    }
  }

  private updateSystemLabels(
    camera: THREE.Camera,
    viewportBounds: DOMRect,
    layerBounds: DOMRect,
    occluders: DOMRect[]
  ): void {
    const projectedPosition = new THREE.Vector3();
    const candidates: ProjectedSystemLabel[] = [];

    for (const label of this.systemLabels) {
      const group =
        this.systemLabelMode === 'sector'
          ? label.star.sectorId
          : this.systemLabelMode === 'faction'
            ? label.star.faction
            : null;
      const hasNoFaction =
        this.systemLabelMode === 'faction' && !label.star.faction;
      const excludedByActiveFilter =
        (this.systemLabelMode === 'sector' ||
          this.systemLabelMode === 'faction') &&
        this.activeFilter !== null &&
        (!group || !this.activeFilter.has(group));
      if (hasNoFaction || excludedByActiveFilter) {
        label.element.classList.remove('system-label-visible');
        continue;
      }

      projectedPosition
        .set(label.star.x, label.star.y, label.star.z)
        .project(camera);
      if (!isInView(projectedPosition)) {
        label.element.classList.remove('system-label-visible');
        continue;
      }

      const x =
        viewportBounds.left +
        ((projectedPosition.x + 1) / 2) * viewportBounds.width -
        layerBounds.left;
      const y =
        viewportBounds.top +
        ((1 - projectedPosition.y) / 2) * viewportBounds.height -
        layerBounds.top;
      const dx = label.star.x - camera.position.x;
      const dy = label.star.y - camera.position.y;
      const dz = label.star.z - camera.position.z;
      const depth = dx * dx + dy * dy + dz * dz;

      label.element.style.left = `${x}px`;
      label.element.style.top = `${y}px`;
      label.element.style.setProperty(
        '--system-label-opacity',
        String(getSystemLabelOpacity(Math.sqrt(depth)))
      );
      candidates.push({ label, x, y, depth });
    }

    candidates.sort((a, b) => a.depth - b.depth);
    this.systemLabelCandidateCount = candidates.length;
    this.systemLabelVisibleCount = 0;
    const occupied: Array<{
      left: number;
      top: number;
      right: number;
      bottom: number;
    }> = [];
    const collisionGap = 8;

    for (const { label, x, y } of candidates) {
      const width = label.element.offsetWidth;
      const height = label.element.offsetHeight;
      const left = layerBounds.left + x - width / 2;
      const top = layerBounds.top + y - height - 5;
      const right = left + width;
      const bottom = top + height;
      const insideViewport =
        left >= viewportBounds.left &&
        top >= viewportBounds.top &&
        right <= viewportBounds.right &&
        bottom <= viewportBounds.bottom;
      const overlaps = occupied.some(
        (box) =>
          left < box.right + collisionGap &&
          right + collisionGap > box.left &&
          top < box.bottom + collisionGap &&
          bottom + collisionGap > box.top
      );
      const coveredByPanel = occluders.some(
        (box) =>
          left < box.right &&
          right > box.left &&
          top < box.bottom &&
          bottom > box.top
      );

      if (!insideViewport || overlaps || coveredByPanel) {
        label.element.classList.remove('system-label-visible');
        continue;
      }

      occupied.push({ left, top, right, bottom });
      label.element.classList.add('system-label-visible');
      this.systemLabelVisibleCount++;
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

import * as THREE from 'three';
import type {
  MapLabelSize,
  StarNode,
  StarSectorGraph,
} from '../logic/types';

export type MapLabelMode = 'sector' | 'faction' | null;
export type SystemLabelDensity = 'off' | 'few' | 'many' | 'full';
type SystemLabelMode = 'spectral' | 'sector' | 'faction' | 'security';

interface MapLabel {
  key: string;
  kind: Exclude<MapLabelMode, null>;
  members: StarNode[];
  screenPosition: { x: number; y: number } | null;
  x: number;
  y: number;
  depth: number;
  width: number;
  height: number;
  element: HTMLDivElement;
}

interface SystemLabel {
  star: StarNode;
  x: number;
  y: number;
  depth: number;
  width: number;
  height: number;
  cssLeft: string | null;
  cssTop: string | null;
  cssOpacity: string | null;
  element: HTMLDivElement;
}

interface OccupiedRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface MapLabelPerformanceStats {
  systemTotal: number;
  systemDistanceCulled: number;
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
const SYSTEM_LABEL_CULL_DISTANCE = 22;
const SYSTEM_LABEL_THIRTY_PERCENT_OPACITY = 0.3;
const SYSTEM_LABEL_FULL_MIN_OPACITY = 0.1;

function getSystemLabelOpacity(
  distance: number,
  density: Exclude<SystemLabelDensity, 'off'>
): number {
  const distanceScale = density === 'few' ? 0.5 : 1;
  const fadeStart = SYSTEM_LABEL_THIRTY_PERCENT_DISTANCE * distanceScale;
  const cullDistance = SYSTEM_LABEL_CULL_DISTANCE * distanceScale;
  const minimumOpacity =
    density === 'full' ? SYSTEM_LABEL_FULL_MIN_OPACITY : 0;

  if (distance <= fadeStart) {
    const fadeProgress = THREE.MathUtils.clamp(
      distance / fadeStart,
      0,
      1
    );
    return 1 - fadeProgress * (1 - SYSTEM_LABEL_THIRTY_PERCENT_OPACITY);
  }

  const fadeProgress = THREE.MathUtils.clamp(
    (distance - fadeStart) / (cullDistance - fadeStart),
    0,
    1
  );
  return (
    SYSTEM_LABEL_THIRTY_PERCENT_OPACITY * (1 - fadeProgress) +
    minimumOpacity * fadeProgress
  );
}

export class MapLabels {
  private readonly overlay: HTMLElement;
  private readonly viewport: HTMLElement;
  private readonly layer: HTMLDivElement;
  private readonly labels: MapLabel[] = [];
  private readonly systemLabels: SystemLabel[] = [];
  private readonly groupCandidates: MapLabel[] = [];
  private readonly systemCandidates: SystemLabel[] = [];
  private readonly occupied: OccupiedRect[] = [];
  private readonly projectedPosition = new THREE.Vector3();
  private readonly panelMutationObserver: MutationObserver;
  private readonly overlayChildObserver: MutationObserver;
  private readonly layoutObserver: ResizeObserver;
  private readonly observedPanels = new WeakSet<HTMLElement>();
  private mode: MapLabelMode = null;
  private systemLabelMode: SystemLabelMode = 'spectral';
  private size: MapLabelSize = 'medium';
  private systemLabelDensity: SystemLabelDensity = 'full';
  private activeFilter: Set<string> | null = null;
  private lastUpdateTime: number | null = null;
  private systemLabelDistanceCulledCount = 0;
  private systemLabelCandidateCount = 0;
  private systemLabelVisibleCount = 0;
  private groupLabelCandidateCount = 0;
  private groupLabelVisibleCount = 0;
  private viewportBounds: DOMRect;
  private layerBounds: DOMRect;
  private occluders: DOMRect[] = [];
  private needsUpdate = true;
  private hasCameraState = false;
  private readonly lastCameraWorld = new THREE.Matrix4();
  private readonly lastProjectionMatrix = new THREE.Matrix4();
  private groupSmoothingPending = false;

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
      this.systemLabels.push({
        star,
        x: 0,
        y: 0,
        depth: 0,
        width: 0,
        height: 0,
        cssLeft: null,
        cssTop: null,
        cssOpacity: null,
        element,
      });
    }

    this.viewportBounds = viewport.getBoundingClientRect();
    this.layerBounds = this.layer.getBoundingClientRect();
    this.measureLabelDimensions();
    this.layoutObserver = new ResizeObserver(() => this.refreshLayoutCache());
    this.layoutObserver.observe(viewport);
    this.panelMutationObserver = new MutationObserver(() => {
      this.refreshLayoutCache();
    });
    this.overlayChildObserver = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement && node.matches('.hud-panel')) {
            this.observePanel(node);
          }
        }
      }
      this.refreshLayoutCache();
    });
    this.overlayChildObserver.observe(container, { childList: true });
    for (const panel of this.overlay.querySelectorAll<HTMLElement>('.hud-panel')) {
      this.observePanel(panel);
    }

    void document.fonts.ready.then(() => {
      this.measureLabelDimensions();
      this.needsUpdate = true;
    });
  }

  public setSystemLabelDensity(density: SystemLabelDensity): void {
    if (this.systemLabelDensity === density) return;
    this.systemLabelDensity = density;
    this.needsUpdate = true;
    if (density === 'off') {
      for (const label of this.systemLabels) {
        label.element.classList.remove('system-label-visible');
      }
      this.systemLabelCandidateCount = 0;
      this.systemLabelVisibleCount = 0;
      this.systemLabelDistanceCulledCount = 0;
    }
  }

  public setMode(
    mode: SystemLabelMode,
    activeFilter: Set<string> | null = null
  ): void {
    this.systemLabelMode = mode;
    this.mode = mode === 'sector' || mode === 'faction' ? mode : null;
    this.activeFilter = activeFilter;
    this.needsUpdate = true;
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
    this.needsUpdate = true;
    for (const label of this.labels) {
      label.screenPosition = null;
      if (size === 'off') label.element.classList.remove('label-visible');
    }
    this.measureGroupLabelDimensions();
  }

  public dispose(): void {
    this.layoutObserver.disconnect();
    this.panelMutationObserver.disconnect();
    this.overlayChildObserver.disconnect();
  }

  public getPerformanceStats(): MapLabelPerformanceStats {
    return {
      systemTotal: this.systemLabels.length,
      systemDistanceCulled: this.systemLabelDistanceCulledCount,
      systemCandidates: this.systemLabelCandidateCount,
      systemVisible: this.systemLabelVisibleCount,
      groupTotal: this.labels.length,
      groupCandidates: this.groupLabelCandidateCount,
      groupVisible: this.groupLabelVisibleCount,
    };
  }

  public update(camera: THREE.Camera): void {
    const updateSystemLabels = this.systemLabelDensity !== 'off';
    const updateMapLabels = this.mode !== null && this.size !== 'off';
    const now = performance.now();
    if (!updateSystemLabels && !updateMapLabels) {
      this.lastUpdateTime = now;
      this.groupSmoothingPending = false;
      return;
    }

    camera.updateMatrixWorld();
    const cameraChanged =
      !this.hasCameraState ||
      !this.lastCameraWorld.equals(camera.matrixWorld) ||
      !this.lastProjectionMatrix.equals(camera.projectionMatrix);
    if (!this.needsUpdate && !cameraChanged && !this.groupSmoothingPending) {
      this.lastUpdateTime = now;
      return;
    }

    this.hasCameraState = true;
    this.lastCameraWorld.copy(camera.matrixWorld);
    this.lastProjectionMatrix.copy(camera.projectionMatrix);
    this.needsUpdate = false;
    this.systemLabelCandidateCount = 0;
    this.systemLabelVisibleCount = 0;
    this.systemLabelDistanceCulledCount = 0;
    this.groupLabelCandidateCount = 0;
    this.groupLabelVisibleCount = 0;
    const viewportBounds = this.viewportBounds;
    const layerBounds = this.layerBounds;
    if (viewportBounds.width <= 0 || viewportBounds.height <= 0) return;
    const occluders = this.occluders;

    if (updateSystemLabels) {
      this.updateSystemLabels(camera, viewportBounds, layerBounds, occluders);
    }

    if (!updateMapLabels) {
      for (const label of this.labels) {
        label.element.classList.remove('label-visible');
      }
      this.groupSmoothingPending = false;
      return;
    }

    const deltaTime =
      this.lastUpdateTime === null ? 0 : Math.max(0, now - this.lastUpdateTime);
    this.lastUpdateTime = now;
    const smoothing = 1 - Math.exp(-deltaTime / LABEL_SMOOTHING_MS);
    const candidates = this.groupCandidates;
    candidates.length = 0;
    this.groupSmoothingPending = false;
    const projectedPosition = this.projectedPosition;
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
      let position = label.screenPosition;
      if (position) {
        position.x += (targetX - position.x) * smoothing;
        position.y += (targetY - position.y) * smoothing;
        this.groupSmoothingPending ||=
          Math.abs(targetX - position.x) > 0.1 ||
          Math.abs(targetY - position.y) > 0.1;
      } else {
        position = { x: targetX, y: targetY };
      }
      label.screenPosition = position;
      x = position.x;
      y = position.y;
      label.x = x;
      label.y = y;
      if (label.element.style.left !== `${x}px`) {
        label.element.style.left = `${x}px`;
      }
      if (label.element.style.top !== `${y}px`) {
        label.element.style.top = `${y}px`;
      }
      label.element.classList.add('label-visible');
      label.depth = depth / visibleMemberCount;
      candidates.push(label);
    }

    candidates.sort((a, b) => a.depth - b.depth);
    this.groupLabelCandidateCount = candidates.length;
    this.occupied.length = 0;
    const gap = 8;

    for (const label of candidates) {
      const left = layerBounds.left + label.x - label.width / 2;
      const top = layerBounds.top + label.y - label.height - gap;
      const right = left + label.width;
      const bottom = top + label.height;
      const insideViewport =
        left >= viewportBounds.left &&
        top >= viewportBounds.top &&
        right <= viewportBounds.right &&
        bottom <= viewportBounds.bottom;
      let overlaps = false;
      for (const box of this.occupied) {
        if (
          left < box.right + gap &&
          right + gap > box.left &&
          top < box.bottom + gap &&
          bottom + gap > box.top
        ) {
          overlaps = true;
          break;
        }
      }
      const coveredByPanel = this.isCoveredByPanel(
        left,
        top,
        right,
        bottom,
        occluders
      );

      if (!insideViewport || overlaps || coveredByPanel) {
        label.element.classList.remove('label-visible');
        continue;
      }

      this.occupied.push({ left, top, right, bottom });
      this.groupLabelVisibleCount++;
    }
  }

  private updateSystemLabels(
    camera: THREE.Camera,
    viewportBounds: DOMRect,
    layerBounds: DOMRect,
    occluders: DOMRect[]
  ): void {
    const density = this.systemLabelDensity;
    if (density === 'off') return;

    const projectedPosition = this.projectedPosition;
    const candidates = this.systemCandidates;
    candidates.length = 0;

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
        this.hideSystemLabel(label);
        continue;
      }

      const dx = label.star.x - camera.position.x;
      const dy = label.star.y - camera.position.y;
      const dz = label.star.z - camera.position.z;
      const depth = dx * dx + dy * dy + dz * dz;
      const distanceScale = density === 'few' ? 0.5 : 1;
      const cullDistance = SYSTEM_LABEL_CULL_DISTANCE * distanceScale;
      if (
        density !== 'full' &&
        depth >= cullDistance * cullDistance
      ) {
        this.systemLabelDistanceCulledCount++;
        this.hideSystemLabel(label);
        continue;
      }

      projectedPosition
        .set(label.star.x, label.star.y, label.star.z)
        .project(camera);
      if (!isInView(projectedPosition)) {
        this.hideSystemLabel(label);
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
      const left = `${x}px`;
      const top = `${y}px`;
      const opacity = String(
        getSystemLabelOpacity(Math.sqrt(depth), density)
      );
      if (label.cssLeft !== left) {
        label.element.style.left = left;
        label.cssLeft = left;
      }
      if (label.cssTop !== top) {
        label.element.style.top = top;
        label.cssTop = top;
      }
      if (label.cssOpacity !== opacity) {
        label.element.style.setProperty('--system-label-opacity', opacity);
        label.cssOpacity = opacity;
      }
      label.x = x;
      label.y = y;
      label.depth = depth;
      candidates.push(label);
    }

    candidates.sort((a, b) => a.depth - b.depth);
    this.systemLabelCandidateCount = candidates.length;
    this.systemLabelVisibleCount = 0;
    this.occupied.length = 0;
    const collisionGap = 8;

    for (const label of candidates) {
      const left = layerBounds.left + label.x - label.width / 2;
      const top = layerBounds.top + label.y - label.height - 5;
      const right = left + label.width;
      const bottom = top + label.height;
      const insideViewport =
        left >= viewportBounds.left &&
        top >= viewportBounds.top &&
        right <= viewportBounds.right &&
        bottom <= viewportBounds.bottom;
      let overlaps = false;
      for (const box of this.occupied) {
        if (
          left < box.right + collisionGap &&
          right + collisionGap > box.left &&
          top < box.bottom + collisionGap &&
          bottom + collisionGap > box.top
        ) {
          overlaps = true;
          break;
        }
      }
      const coveredByPanel = this.isCoveredByPanel(
        left,
        top,
        right,
        bottom,
        occluders
      );

      if (!insideViewport || overlaps || coveredByPanel) {
        this.hideSystemLabel(label);
        continue;
      }

      this.occupied.push({ left, top, right, bottom });
      label.element.classList.add('system-label-visible');
      this.systemLabelVisibleCount++;
    }
  }

  private hideSystemLabel(label: SystemLabel): void {
    if (label.element.classList.contains('system-label-visible')) {
      label.element.classList.remove('system-label-visible');
    }
  }

  private isCoveredByPanel(
    left: number,
    top: number,
    right: number,
    bottom: number,
    occluders: DOMRect[]
  ): boolean {
    for (const box of occluders) {
      if (
        left < box.right &&
        right > box.left &&
        top < box.bottom &&
        bottom > box.top
      ) {
        return true;
      }
    }
    return false;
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
      x: 0,
      y: 0,
      depth: 0,
      width: 0,
      height: 0,
      element,
    });
  }

  private measureLabelDimensions(): void {
    this.measureGroupLabelDimensions();
    for (const label of this.systemLabels) {
      label.width = label.element.offsetWidth;
      label.height = label.element.offsetHeight;
    }
  }

  private measureGroupLabelDimensions(): void {
    for (const label of this.labels) {
      label.width = label.element.offsetWidth;
      label.height = label.element.offsetHeight;
    }
  }

  private observePanel(panel: HTMLElement): void {
    if (this.observedPanels.has(panel)) return;
    this.observedPanels.add(panel);
    this.layoutObserver.observe(panel);
    this.panelMutationObserver.observe(panel, {
      attributes: true,
      attributeFilter: ['class'],
    });
  }

  private refreshLayoutCache(): void {
    this.viewportBounds = this.viewport.getBoundingClientRect();
    this.layerBounds = this.layer.getBoundingClientRect();
    this.occluders = Array.from(
      this.overlay.querySelectorAll<HTMLElement>(
        '.hud-panel:not(.hidden):not(.panel-minimized)'
      )
    ).map((panel) => panel.getBoundingClientRect());
    this.needsUpdate = true;
  }
}

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { StarNode } from '../logic/types';
import type { MapLabels } from '../ui/MapLabels';
import type { PerformanceOverlay } from '../ui/PerformanceOverlay';
import type { AutoQualityMonitor } from './AutoQualityMonitor';
import type { JumpNetwork } from './JumpNetwork';
import type { StarField } from './StarField';

export type CameraRotationMode = 'off' | 'slow' | 'med' | 'fast';

const CAMERA_ROTATION_TRANSITION_MS = 5000;
const CAMERA_ROTATION_IDLE_DELAY_MS = 2000;

export interface SceneCallbacks {
  onStarHover?: (
    star: StarNode | null,
    screenPos: { x: number; y: number }
  ) => void;
  onStarSelect?: (star: StarNode | null) => void;
}

interface FlyToState {
  startTime: number;
  durationMs: number;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromCamera: THREE.Vector3;
  toCamera: THREE.Vector3;
}

/**
 * Manages WebGLRenderer, PerspectiveCamera, OrbitControls, smooth fly-to
 * transitions, resize updates, and star pointer raycasting.
 */
export class SceneManager {
  public readonly scene = new THREE.Scene();
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly controls: OrbitControls;

  private readonly container: HTMLElement;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();

  private starField: StarField | null = null;
  private jumpNetwork: JumpNetwork | null = null;
  private mapLabels: MapLabels | null = null;
  private performanceOverlay: PerformanceOverlay | null = null;
  private autoQualityMonitor: AutoQualityMonitor | null = null;
  private callbacks: SceneCallbacks;

  private flyToState: FlyToState | null = null;
  private cameraRotationMode: CameraRotationMode = 'off';
  private controlsInteractionActive = false;
  private hasViewportInteraction = false;
  private lastViewportInteraction = 0;
  private lastAnimationTimestamp: number | null = null;
  private autoRotationBlend = 0;
  private autoRotationTarget = false;
  private autoRotationTransitionFrom = 0;
  private autoRotationTransitionStartedAt = 0;
  private pointerDownPos: { x: number; y: number } | null = null;
  private hoveredStarId: string | null = null;
  private rafId = 0;

  private readonly resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: SceneCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene.background = new THREE.Color(0x050814);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(55, width / height, 0.1, 300);
    this.camera.position.set(10, 9, 14);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.6;
    this.controls.maxDistance = 80;
    this.controls.addEventListener('start', () => {
      this.controlsInteractionActive = true;
      this.hasViewportInteraction = true;
      this.controls.autoRotate = false;
      this.flyToState = null;
    });
    this.controls.addEventListener('end', () => {
      this.controlsInteractionActive = false;
      this.hasViewportInteraction = true;
      this.lastViewportInteraction = performance.now();
    });

    this.bindPointerEvents();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.animate();
  }

  public attachStarField(starField: StarField): void {
    this.starField = starField;
    this.scene.add(starField.group);
  }

  public attachJumpNetwork(jumpNetwork: JumpNetwork): void {
    this.jumpNetwork = jumpNetwork;
    this.scene.add(jumpNetwork.group);
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    jumpNetwork.setResolution(width, height);
  }

  public attachMapLabels(mapLabels: MapLabels): void {
    this.mapLabels = mapLabels;
  }

  public attachPerformanceOverlay(performanceOverlay: PerformanceOverlay): void {
    this.performanceOverlay = performanceOverlay;
  }

  public attachAutoQualityMonitor(monitor: AutoQualityMonitor): void {
    this.autoQualityMonitor = monitor;
  }

  public setCameraRotation(mode: CameraRotationMode): void {
    this.cameraRotationMode = mode;
    this.updateAutoRotation(performance.now());
  }

  public flyTo(target: THREE.Vector3, offsetDistance = 5.5, durationMs = 550): void {
    this.hasViewportInteraction = true;
    this.controls.autoRotate = false;
    const offset = this.camera.position
      .clone()
      .sub(this.controls.target)
      .normalize()
      .multiplyScalar(offsetDistance);

    if (offset.lengthSq() < 0.001) {
      offset.set(0, 2, offsetDistance);
    }

    this.flyToState = {
      startTime: performance.now(),
      durationMs,
      fromTarget: this.controls.target.clone(),
      toTarget: target.clone(),
      fromCamera: this.camera.position.clone(),
      toCamera: target.clone().add(offset),
    };
  }

  private handleResize(): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    if (width <= 0 || height <= 0) return;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.jumpNetwork?.setResolution(width, height);
  }

  private pickStar(clientX: number, clientY: number): StarNode | null {
    if (!this.starField) return null;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObject(this.starField.hitMesh, false);
    if (hits.length === 0 || hits[0].instanceId === undefined) {
      return null;
    }

    return this.starField.getStarAtInstance(hits[0].instanceId) ?? null;
  }

  private bindPointerEvents(): void {
    const dom = this.renderer.domElement;

    dom.addEventListener('pointerdown', (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    dom.addEventListener('pointermove', (e) => {
      const star = this.pickStar(e.clientX, e.clientY);
      dom.style.cursor = star ? 'pointer' : 'grab';

      const nextId = star?.id ?? null;
      if (nextId !== this.hoveredStarId || star) {
        this.hoveredStarId = nextId;
        this.callbacks.onStarHover?.(star, { x: e.clientX, y: e.clientY });
      }
    });

    dom.addEventListener('pointerup', (e) => {
      if (!this.pointerDownPos) return;
      const moved = Math.hypot(
        e.clientX - this.pointerDownPos.x,
        e.clientY - this.pointerDownPos.y
      );
      this.pointerDownPos = null;
      if (moved > 5) return;

      const star = this.pickStar(e.clientX, e.clientY);
      this.starField?.setSelectedStar(star);
      this.callbacks.onStarSelect?.(star);
    });
  }

  private animate = (timestamp = performance.now()): void => {
    this.rafId = requestAnimationFrame(this.animate);
    this.autoQualityMonitor?.recordFrame(
      timestamp,
      document.visibilityState === 'visible'
    );
    const profiler = this.performanceOverlay?.isEnabled
      ? this.performanceOverlay
      : null;
    const frameStart = profiler ? performance.now() : 0;

    if (this.flyToState) {
      const elapsed = performance.now() - this.flyToState.startTime;
      const t = Math.min(1, elapsed / this.flyToState.durationMs);
      const eased = 1 - Math.pow(1 - t, 3);

      this.controls.target.lerpVectors(
        this.flyToState.fromTarget,
        this.flyToState.toTarget,
        eased
      );
      this.camera.position.lerpVectors(
        this.flyToState.fromCamera,
        this.flyToState.toCamera,
        eased
      );

      if (t >= 1) {
        this.flyToState = null;
        this.lastViewportInteraction = timestamp;
      }
    }

    this.updateAutoRotation(timestamp);

    let phaseStart = profiler ? performance.now() : 0;
    const deltaTime =
      this.lastAnimationTimestamp === null
        ? 0
        : Math.min(
            0.1,
            Math.max(0, (timestamp - this.lastAnimationTimestamp) / 1000)
          );
    this.lastAnimationTimestamp = timestamp;
    this.controls.update(deltaTime);
    const controlsMs = profiler ? performance.now() - phaseStart : 0;

    phaseStart = profiler ? performance.now() : 0;
    this.starField?.updateBillboard(this.camera);
    const starsMs = profiler ? performance.now() - phaseStart : 0;

    phaseStart = profiler ? performance.now() : 0;
    this.jumpNetwork?.update(performance.now() / 1000);
    const networkMs = profiler ? performance.now() - phaseStart : 0;

    phaseStart = profiler ? performance.now() : 0;
    this.mapLabels?.update(this.camera);
    const labelsMs = profiler ? performance.now() - phaseStart : 0;

    const gpuQueryStarted = profiler?.beginGpuRender() ?? false;
    phaseStart = profiler ? performance.now() : 0;
    this.renderer.render(this.scene, this.camera);
    const renderSubmitMs = profiler ? performance.now() - phaseStart : 0;
    if (gpuQueryStarted) profiler?.endGpuRender();

    if (profiler) {
      const info = this.renderer.info;
      const canvas = this.renderer.domElement;
      profiler.recordFrame(timestamp, {
        cpuFrameMs: performance.now() - frameStart,
        controlsMs,
        starsMs,
        networkMs,
        labelsMs,
        renderSubmitMs,
        renderer: {
          calls: info.render.calls,
          points: info.render.points,
          triangles: info.render.triangles,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
          width: canvas.width,
          height: canvas.height,
          pixelRatio: this.renderer.getPixelRatio(),
        },
        labels: this.mapLabels?.getPerformanceStats() ?? {
          systemTotal: 0,
          systemDistanceCulled: 0,
          systemCandidates: 0,
          systemVisible: 0,
          groupTotal: 0,
          groupCandidates: 0,
          groupVisible: 0,
        },
      });
    }
  };

  private updateAutoRotation(timestamp: number): void {
    const hasBeenIdle =
      !this.hasViewportInteraction ||
      timestamp - this.lastViewportInteraction >= CAMERA_ROTATION_IDLE_DELAY_MS;
    const shouldRotate =
      this.cameraRotationMode !== 'off' &&
      !this.controlsInteractionActive &&
      !this.flyToState &&
      hasBeenIdle;

    if (shouldRotate !== this.autoRotationTarget) {
      this.autoRotationTarget = shouldRotate;
      this.autoRotationTransitionFrom = this.autoRotationBlend;
      this.autoRotationTransitionStartedAt = timestamp;
    }

    const progress = Math.min(
      1,
      (timestamp - this.autoRotationTransitionStartedAt) /
        CAMERA_ROTATION_TRANSITION_MS
    );
    const easedProgress = progress * progress * (3 - 2 * progress);
    this.autoRotationBlend =
      this.autoRotationTransitionFrom +
      ((this.autoRotationTarget ? 1 : 0) - this.autoRotationTransitionFrom) *
        easedProgress;

    const baseSpeed =
      this.cameraRotationMode === 'fast'
        ? 2
        : this.cameraRotationMode === 'med'
          ? 0.5
          : this.cameraRotationMode === 'slow'
            ? 0.25
            : 0;
    this.controls.autoRotate =
      this.autoRotationBlend > 0 &&
      !this.controlsInteractionActive &&
      !this.flyToState;
    this.controls.autoRotateSpeed = baseSpeed * this.autoRotationBlend;
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.renderer.dispose();
    this.mapLabels?.dispose();
    this.performanceOverlay?.dispose();
  }
}

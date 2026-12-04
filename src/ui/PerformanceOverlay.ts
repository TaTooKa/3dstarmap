import type * as THREE from 'three';
import type { CloudDensity } from '../logic/types';
import type { MapLabelPerformanceStats } from './MapLabels';
import type { ViewColorMode } from './RoutePlannerUI';

interface TimerQueryExtension {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

interface RendererStats {
  calls: number;
  points: number;
  triangles: number;
  geometries: number;
  textures: number;
  width: number;
  height: number;
  pixelRatio: number;
}

interface FrameMetrics {
  cpuFrameMs: number;
  controlsMs: number;
  starsMs: number;
  networkMs: number;
  labelsMs: number;
  renderSubmitMs: number;
  renderer: RendererStats;
  labels: MapLabelPerformanceStats;
}

interface FrameSample {
  timestamp: number;
  intervalMs: number;
  cpuFrameMs: number;
  controlsMs: number;
  starsMs: number;
  networkMs: number;
  labelsMs: number;
  renderSubmitMs: number;
}

class GpuTimer {
  private readonly gl: WebGL2RenderingContext | null;
  private readonly extension: TimerQueryExtension | null;
  private activeQuery: WebGLQuery | null = null;
  private pendingQuery: WebGLQuery | null = null;
  private lastResultMs: number | null = null;

  constructor(renderer: THREE.WebGLRenderer) {
    this.gl = renderer.capabilities.isWebGL2
      ? (renderer.getContext() as WebGL2RenderingContext)
      : null;
    this.extension = this.gl
      ? (this.gl.getExtension(
          'EXT_disjoint_timer_query_webgl2'
        ) as TimerQueryExtension | null)
      : null;
  }

  public begin(): boolean {
    this.poll();
    if (!this.gl || !this.extension || this.pendingQuery || this.activeQuery) {
      return false;
    }

    const query = this.gl.createQuery();
    if (!query) return false;

    this.gl.beginQuery(this.extension.TIME_ELAPSED_EXT, query);
    this.activeQuery = query;
    return true;
  }

  public end(): void {
    if (!this.gl || !this.extension || !this.activeQuery) return;

    this.gl.endQuery(this.extension.TIME_ELAPSED_EXT);
    this.pendingQuery = this.activeQuery;
    this.activeQuery = null;
  }

  public reset(): void {
    if (!this.gl) return;
    if (this.activeQuery) {
      if (this.extension) this.gl.endQuery(this.extension.TIME_ELAPSED_EXT);
      this.gl.deleteQuery(this.activeQuery);
      this.activeQuery = null;
    }
    if (this.pendingQuery) {
      this.gl.deleteQuery(this.pendingQuery);
      this.pendingQuery = null;
    }
    this.lastResultMs = null;
  }

  public getResult(): { supported: boolean; milliseconds: number | null } {
    return {
      supported: this.gl !== null && this.extension !== null,
      milliseconds: this.lastResultMs,
    };
  }

  private poll(): void {
    if (!this.gl || !this.extension || !this.pendingQuery) return;
    const available = this.gl.getQueryParameter(
      this.pendingQuery,
      this.gl.QUERY_RESULT_AVAILABLE
    ) as boolean;
    if (!available) return;

    const isDisjoint = this.gl.getParameter(
      this.extension.GPU_DISJOINT_EXT
    ) as boolean;
    if (isDisjoint) {
      this.lastResultMs = null;
    } else {
      const nanoseconds = Number(
        this.gl.getQueryParameter(this.pendingQuery, this.gl.QUERY_RESULT)
      );
      this.lastResultMs = nanoseconds / 1_000_000;
    }
    this.gl.deleteQuery(this.pendingQuery);
    this.pendingQuery = null;
  }
}

const VIEW_MODE_LABELS: Record<ViewColorMode, string> = {
  spectral: 'Spectral',
  sector: 'Sectors',
  faction: 'Factions',
  security: 'Security',
};

const CLOUD_DENSITY_LABELS: Record<CloudDensity, string> = {
  off: 'Off',
  low: 'Low',
  med: 'Medium',
  high: 'High',
};

export class PerformanceOverlay {
  private readonly element: HTMLDivElement;
  private readonly gpuTimer: GpuTimer;
  private readonly samples: FrameSample[] = [];
  private sampleOffset = 0;
  private enabled = false;
  private lastFrameTimestamp: number | null = null;
  private lastRenderTimestamp = 0;
  private viewMode: ViewColorMode = 'faction';
  private cloudDensity: CloudDensity = 'high';
  private latestMetrics: FrameMetrics | null = null;

  constructor(
    container: HTMLElement,
    renderer: THREE.WebGLRenderer,
    initiallyEnabled = false
  ) {
    this.gpuTimer = new GpuTimer(renderer);
    this.element = document.createElement('div');
    this.element.className = 'performance-overlay hidden';
    this.element.setAttribute('aria-hidden', 'true');
    container.appendChild(this.element);
    this.setEnabled(initiallyEnabled);
  }

  public get isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.element.classList.toggle('hidden', !enabled);
    this.element.setAttribute('aria-hidden', String(!enabled));
    this.samples.length = 0;
    this.sampleOffset = 0;
    this.lastFrameTimestamp = null;
    this.lastRenderTimestamp = 0;
    this.latestMetrics = null;
    this.gpuTimer.reset();
  }

  public setSceneContext(
    viewMode: ViewColorMode,
    cloudDensity: CloudDensity
  ): void {
    this.viewMode = viewMode;
    this.cloudDensity = cloudDensity;
  }

  public beginGpuRender(): boolean {
    return this.enabled && this.gpuTimer.begin();
  }

  public endGpuRender(): void {
    this.gpuTimer.end();
  }

  public recordFrame(timestamp: number, metrics: FrameMetrics): void {
    if (!this.enabled) return;

    if (this.lastFrameTimestamp !== null) {
      const intervalMs = timestamp - this.lastFrameTimestamp;
      if (intervalMs > 0) {
        this.samples.push({
          timestamp,
          intervalMs,
          cpuFrameMs: metrics.cpuFrameMs,
          controlsMs: metrics.controlsMs,
          starsMs: metrics.starsMs,
          networkMs: metrics.networkMs,
          labelsMs: metrics.labelsMs,
          renderSubmitMs: metrics.renderSubmitMs,
        });
      }
    }
    this.lastFrameTimestamp = timestamp;
    this.latestMetrics = metrics;

    const cutoff = timestamp - 5000;
    while (
      this.sampleOffset < this.samples.length &&
      this.samples[this.sampleOffset].timestamp < cutoff
    ) {
      this.sampleOffset++;
    }
    if (this.sampleOffset > 300 && this.sampleOffset > this.samples.length / 2) {
      this.samples.splice(0, this.sampleOffset);
      this.sampleOffset = 0;
    }

    if (timestamp - this.lastRenderTimestamp >= 250) {
      this.render(timestamp);
      this.lastRenderTimestamp = timestamp;
    }
  }

  public dispose(): void {
    this.gpuTimer.reset();
    this.element.remove();
  }

  private render(timestamp: number): void {
    if (!this.latestMetrics) return;

    const samples = this.samples.slice(this.sampleOffset);
    const intervals = samples.map((sample) => sample.intervalMs);
    const sortedIntervals = [...intervals].sort((a, b) => a - b);
    const elapsedMs =
      samples.length > 1
        ? samples[samples.length - 1].timestamp - samples[0].timestamp
        : 0;
    const fps =
      elapsedMs > 0 ? ((samples.length - 1) * 1000) / elapsedMs : 0;
    const slowFrames = intervals.filter((value) => value > 1000 / 60).length;
    const verySlowFrames = intervals.filter((value) => value > 1000 / 30).length;
    const mean = (selector: (sample: FrameSample) => number): number =>
      samples.length === 0
        ? 0
        : samples.reduce((sum, sample) => sum + selector(sample), 0) /
          samples.length;
    const { renderer, labels } = this.latestMetrics;
    const gpu = this.gpuTimer.getResult();
    const gpuText = !gpu.supported
      ? 'unavailable'
      : gpu.milliseconds === null
        ? 'sampling'
        : `${gpu.milliseconds.toFixed(2)} ms (last)`;
    const percent = (count: number): string =>
      intervals.length > 0
        ? `${((count / intervals.length) * 100).toFixed(1)}%`
        : '0%';
    const percentile = (fraction: number): string => {
      if (sortedIntervals.length === 0) return '--';
      const index = Math.floor((sortedIntervals.length - 1) * fraction);
      return `${sortedIntervals[index].toFixed(1)} ms`;
    };

    this.element.textContent = [
      'PERFORMANCE (rolling 5 s)',
      `FPS ${fps.toFixed(1)} | frame p50/p95/p99 ${percentile(0.5)} / ${percentile(0.95)} / ${percentile(0.99)}`,
      `Slow frames >16.7 ms: ${slowFrames} (${percent(slowFrames)}) | >33.3 ms: ${verySlowFrames} (${percent(verySlowFrames)})`,
      `CPU ms: controls ${mean((sample) => sample.controlsMs).toFixed(2)} | stars ${mean((sample) => sample.starsMs).toFixed(2)} | network ${mean((sample) => sample.networkMs).toFixed(2)} | labels ${mean((sample) => sample.labelsMs).toFixed(2)} | render submit ${mean((sample) => sample.renderSubmitMs).toFixed(2)}`,
      `CPU frame total ${mean((sample) => sample.cpuFrameMs).toFixed(2)} ms`,
      `Labels: systems ${labels.systemVisible}/${labels.systemCandidates} visible/candidates (${labels.systemTotal} total, ${labels.systemDistanceCulled} distant culled) | map ${labels.groupVisible}/${labels.groupCandidates} (${labels.groupTotal} total)`,
      `Renderer: ${renderer.calls} calls | ${renderer.points} points | ${renderer.triangles} triangles | ${renderer.geometries} geometries | ${renderer.textures} textures`,
      `Canvas: ${renderer.width}x${renderer.height} @ ${renderer.pixelRatio.toFixed(2)}x | ${VIEW_MODE_LABELS[this.viewMode]} | clouds ${CLOUD_DENSITY_LABELS[this.cloudDensity]}`,
      `GPU render time: ${gpuText}`,
    ].join('\n');
    this.element.dataset.updatedAt = String(timestamp);
  }
}

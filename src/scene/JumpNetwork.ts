import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type {
  CloudDensity,
  GraphEdge,
  JumpType,
  RouteResult,
  StarNode,
  StarSectorGraph,
} from '../logic/types';

interface BaseStyleConfig {
  color: number;
  baseOpacity: number;
  dashed?: boolean;
}

const JUMP_LINE_COLOR = 0x22c55e;
const HIGHLIGHTED_ROUTE_COLOR = 0x86efac;
const SELECTED_NEIGHBOR_COLOR = 0xff4fa3;
const ROUTE_DASH_SIZE = 0.06;
const ROUTE_GAP_SIZE = 0.04;
const ROUTE_DASH_SPEED = 0.08;
const ROUTE_PULSE_PERIOD_SECONDS = 1.0;
const CLOUD_PARTICLES_PER_STAR = 1;
const CLOUD_STAR_SPREAD = 0.2;
const CLOUD_EDGE_SPACING = 0.075;
const CLOUD_EDGE_SPREAD = 0.55;
const CLOUD_PARTICLES_PER_EDGE_SAMPLE = 3;
const CLOUD_MAX_PARTICLES_PER_EDGE = 64;
const CLOUD_DENSITY_STRIDES: Record<CloudDensity, number> = {
  off: 0,
  low: 4,
  med: 2,
  high: 1,
};

type ConstellationInfo = { key: string; color: string };
type GetConstellationInfo = (
  a: StarNode,
  b: StarNode
) => ConstellationInfo | null;

function createRouteGlowMaterial(
  color: number,
  linewidth: number,
  opacity: number
): LineMaterial {
  const material = new LineMaterial({
    color,
    linewidth,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    dashed: true,
    dashSize: ROUTE_DASH_SIZE,
    gapSize: ROUTE_GAP_SIZE,
    depthWrite: false,
    resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
  });
  const alphaDeclaration = 'float alpha = opacity;';
  if (!material.fragmentShader.includes(alphaDeclaration)) {
    throw new Error('Unable to apply the route glow shader.');
  }
  material.fragmentShader = material.fragmentShader.replace(
    alphaDeclaration,
    `float dashPhase = mod(vLineDistance + dashOffset, dashSize + gapSize);
			float dashFade =
				smoothstep(0.0, dashSize * 0.2, dashPhase) *
				(1.0 - smoothstep(dashSize * 0.8, dashSize, dashPhase));
			float glow = exp(-abs(vUv.y) * 4.0);
			float alpha = opacity * glow * dashFade;`
  );
  return material;
}

function createCloudMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: `
      uniform float uPixelRatio;
      attribute float aSize;
      attribute float aOpacity;
      attribute vec3 color;
      varying vec3 vColor;
      varying float vOpacity;
      void main() {
        vColor = color;
        vOpacity = aOpacity;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(
          aSize * (800.0 * uPixelRatio / max(1.0, -mvPosition.z)),
          8.0,
          120.0
        );
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vOpacity;
      void main() {
        vec2 uv = gl_PointCoord - vec2(0.5);
        float dist = length(uv) * 2.0;
        if (dist > 1.0) discard;
        float falloff = exp(-dist * dist * 2.8);
        gl_FragColor = vec4(vColor, vOpacity * falloff);
      }
    `,
    toneMapped: false,
  });
}

function createSeededRandom(seed: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
  }

  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function randomOffset(
  random: () => number,
  maxRadius: number
): THREE.Vector3 {
  const z = random() * 2 - 1;
  const angle = random() * Math.PI * 2;
  const radius = maxRadius * Math.cbrt(random());
  const planarRadius = Math.sqrt(1 - z * z);
  return new THREE.Vector3(
    radius * planarRadius * Math.cos(angle),
    radius * planarRadius * Math.sin(angle),
    radius * z
  );
}

function randomPerpendicularOffset(
  random: () => number,
  maxRadius: number,
  normal: THREE.Vector3,
  binormal: THREE.Vector3
): THREE.Vector3 {
  const angle = random() * Math.PI * 2;
  const radius = maxRadius * Math.sqrt(random());
  const normalAmount = Math.cos(angle) * radius;
  const binormalAmount = Math.sin(angle) * radius;
  return new THREE.Vector3(
    normal.x * normalAmount + binormal.x * binormalAmount,
    normal.y * normalAmount + binormal.y * binormalAmount,
    normal.z * normalAmount + binormal.z * binormalAmount
  );
}

const BASE_STYLES: Record<JumpType, BaseStyleConfig> = {
  standard: { color: 0x475569, baseOpacity: 0.35 },
  patrolled: { color: 0xeab308, baseOpacity: 0.68 },
  wormhole: { color: 0xc084fc, baseOpacity: 0.78 },
  hazard: { color: 0xf97316, baseOpacity: 0.75, dashed: true },
  uncharted: { color: 0xef4444, baseOpacity: 0.6, dashed: true },
};

interface ConstellationEdge {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  key: string;
  color: string;
}

interface ConstellationCloudParticle {
  x: number;
  y: number;
  z: number;
  key: string;
  color: string;
  size: number;
  opacity: number;
}

interface ConstellationLayerState {
  group: THREE.Group;
  edges: ConstellationEdge[];
  cloudParticles: ConstellationCloudParticle[];
  mesh: LineSegments2 | null;
  cloudMesh: THREE.Points | null;
  neutralMesh: THREE.LineSegments | null;
  material: LineMaterial;
  cloudMaterial: THREE.ShaderMaterial;
}

/**
 * Renders the base jump network grouped by JumpType, plus anti-z-fighting
 * LineSegments2 corridor and Line2 single-route highlighters.
 */
export class JumpNetwork {
  public readonly group = new THREE.Group();

  private readonly graph: StarSectorGraph;
  private readonly typeGroup = new THREE.Group();
  private readonly sectorGroup = new THREE.Group();
  private readonly factionGroup = new THREE.Group();
  private readonly typeLayers: Array<{
    material: THREE.LineBasicMaterial | THREE.LineDashedMaterial;
    baseOpacity: number;
  }> = [];
  private readonly neutralOverlayLayers: Array<{
    material: THREE.LineBasicMaterial;
    baseOpacity: number;
  }> = [];
  private readonly sectorState: ConstellationLayerState;
  private readonly factionState: ConstellationLayerState;
  private sectorFilter: Set<string> | null = null;
  private factionFilter: Set<string> | null = null;
  private cloudDensity: CloudDensity = 'high';

  private readonly corridorMaterial: LineMaterial;
  private corridorMesh: LineSegments2 | null = null;
  private readonly corridorGlowMaterial: LineMaterial;
  private corridorGlowMesh: LineSegments2 | null = null;

  private readonly activeRouteMaterial: LineMaterial;
  private activeRouteMesh: Line2 | null = null;
  private readonly activeRouteGlowMaterial: LineMaterial;
  private activeRouteGlowMesh: Line2 | null = null;
  private readonly selectedNeighborMaterial: LineMaterial;
  private selectedNeighborMesh: LineSegments2 | null = null;

  constructor(graph: StarSectorGraph) {
    this.graph = graph;

    this.buildBaseLayers();
    this.sectorState = this.createConstellationState(
      this.sectorGroup,
      (a, b) =>
        a.sectorId && a.sectorId === b.sectorId && a.sectorColor
          ? { key: a.sectorId, color: a.sectorColor }
          : null
    );
    this.factionState = this.createConstellationState(
      this.factionGroup,
      (a, b) =>
        a.faction && a.faction === b.faction && a.factionColor
          ? { key: a.faction, color: a.factionColor }
          : null
    );

    this.sectorGroup.visible = false;
    this.factionGroup.visible = false;
    this.group.add(this.typeGroup, this.sectorGroup, this.factionGroup);

    this.corridorMaterial = new LineMaterial({
      color: JUMP_LINE_COLOR,
      linewidth: 3.5,
      transparent: true,
      opacity: 0.55,
      dashed: true,
      dashSize: ROUTE_DASH_SIZE,
      gapSize: ROUTE_GAP_SIZE,
      depthWrite: false,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    });

    this.corridorGlowMaterial = createRouteGlowMaterial(
      JUMP_LINE_COLOR,
      7,
      0.08
    );

    this.activeRouteMaterial = new LineMaterial({
      color: HIGHLIGHTED_ROUTE_COLOR,
      linewidth: 5,
      transparent: true,
      opacity: 0.98,
      dashed: true,
      dashSize: ROUTE_DASH_SIZE,
      gapSize: ROUTE_GAP_SIZE,
      depthWrite: false,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    });

    this.activeRouteGlowMaterial = createRouteGlowMaterial(
      HIGHLIGHTED_ROUTE_COLOR,
      8,
      0.09
    );

    this.selectedNeighborMaterial = new LineMaterial({
      color: SELECTED_NEIGHBOR_COLOR,
      linewidth: 2.6,
      transparent: true,
      opacity: 0.98,
      dashed: true,
      dashSize: ROUTE_DASH_SIZE,
      gapSize: ROUTE_GAP_SIZE,
      depthWrite: false,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    });
  }

  private buildBaseLayers(): void {
    const grouped = new Map<JumpType, GraphEdge[]>();
    for (const edge of this.graph.edges) {
      const list = grouped.get(edge.type) ?? [];
      list.push(edge);
      grouped.set(edge.type, list);
    }

    for (const [type, edges] of grouped.entries()) {
      const cfg = BASE_STYLES[type];
      const positions = new Float32Array(edges.length * 6);
      let idx = 0;

      for (const edge of edges) {
        const a = this.graph.starsById.get(edge.from);
        const b = this.graph.starsById.get(edge.to);
        if (!a || !b) continue;

        positions[idx++] = a.x;
        positions[idx++] = a.y;
        positions[idx++] = a.z;
        positions[idx++] = b.x;
        positions[idx++] = b.y;
        positions[idx++] = b.z;
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        'position',
        new THREE.BufferAttribute(positions.subarray(0, idx), 3)
      );

      let material: THREE.LineBasicMaterial | THREE.LineDashedMaterial;
      if (cfg.dashed) {
        material = new THREE.LineDashedMaterial({
          color: cfg.color,
          transparent: true,
          opacity: cfg.baseOpacity,
          dashSize: 0.25,
          gapSize: 0.14,
          depthWrite: false,
        });
      } else {
        material = new THREE.LineBasicMaterial({
          color: cfg.color,
          transparent: true,
          opacity: cfg.baseOpacity,
          depthWrite: false,
        });
      }

      const segments = new THREE.LineSegments(geometry, material);
      if (cfg.dashed) {
        segments.computeLineDistances();
      }
      segments.renderOrder = 1;

      this.typeLayers.push({ material, baseOpacity: cfg.baseOpacity });
      this.typeGroup.add(segments);
    }
  }

  private createConstellationState(
    targetGroup: THREE.Group,
    getGroupInfo: GetConstellationInfo
  ): ConstellationLayerState {
    const allPositions: number[] = [];
    const constellationEdges: ConstellationEdge[] = [];
    const cloudParticles: ConstellationCloudParticle[] = [];

    for (const star of this.graph.starsById.values()) {
      const info = getGroupInfo(star, star);
      if (!info) continue;

      const random = createSeededRandom(`${info.key}:${star.id}`);
      for (let i = 0; i < CLOUD_PARTICLES_PER_STAR; i++) {
        const offset = randomOffset(random, CLOUD_STAR_SPREAD);
        cloudParticles.push({
          x: star.x + offset.x,
          y: star.y + offset.y,
          z: star.z + offset.z,
          key: info.key,
          color: info.color,
          size: 0.7 + random() * 0.5,
          opacity: 0.015 + random() * 0.01,
        });
      }
    }

    for (const edge of this.graph.edges) {
      const a = this.graph.starsById.get(edge.from);
      const b = this.graph.starsById.get(edge.to);
      if (!a || !b) continue;

      allPositions.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const info = getGroupInfo(a, b);
      if (info) {
        constellationEdges.push({
          ax: a.x,
          ay: a.y,
          az: a.z,
          bx: b.x,
          by: b.y,
          bz: b.z,
          key: info.key,
          color: info.color,
        });

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;
        const length = Math.hypot(dx, dy, dz);
        if (length === 0) continue;

        const direction = new THREE.Vector3(dx, dy, dz).multiplyScalar(
          1 / length
        );
        const reference =
          Math.abs(direction.z) < 0.9
            ? new THREE.Vector3(0, 0, 1)
            : new THREE.Vector3(0, 1, 0);
        const normal = new THREE.Vector3()
          .crossVectors(direction, reference)
          .normalize();
        const binormal = new THREE.Vector3()
          .crossVectors(direction, normal)
          .normalize();
        const particleCount = Math.min(
          CLOUD_MAX_PARTICLES_PER_EDGE,
          Math.max(2, Math.ceil(length / CLOUD_EDGE_SPACING))
        );
        const random = createSeededRandom(
          `${info.key}:${edge.from}:${edge.to}`
        );
        for (let i = 0; i < particleCount; i++) {
          const t = (i + 0.2 + random() * 0.6) / particleCount;
          for (let j = 0; j < CLOUD_PARTICLES_PER_EDGE_SAMPLE; j++) {
            const offset = randomPerpendicularOffset(
              random,
              CLOUD_EDGE_SPREAD,
              normal,
              binormal
            );
            cloudParticles.push({
              x: a.x + dx * t + offset.x,
              y: a.y + dy * t + offset.y,
              z: a.z + dz * t + offset.z,
              key: info.key,
              color: info.color,
              size: 1.1 + random() * 0.7,
              opacity: 0.015 + random() * 0.01,
            });
          }
        }
      }
    }

    let neutralMesh: THREE.LineSegments | null = null;
    if (allPositions.length > 0) {
      const neutralGeo = new THREE.BufferGeometry();
      neutralGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(allPositions, 3)
      );
      const neutralMat = new THREE.LineBasicMaterial({
        color: 0x334155,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      });
      neutralMesh = new THREE.LineSegments(neutralGeo, neutralMat);
      neutralMesh.renderOrder = 1;
      this.neutralOverlayLayers.push({ material: neutralMat, baseOpacity: 0.1 });
      targetGroup.add(neutralMesh);
    }

    const material = new LineMaterial({
      vertexColors: true,
      linewidth: 2.6,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    });

    const state: ConstellationLayerState = {
      group: targetGroup,
      edges: constellationEdges,
      cloudParticles,
      mesh: null,
      cloudMesh: null,
      neutralMesh,
      material,
      cloudMaterial: createCloudMaterial(),
    };
    this.rebuildConstellationMesh(state, null);
    return state;
  }

  private rebuildConstellationMesh(
    state: ConstellationLayerState,
    activeFilter: Set<string> | null
  ): void {
    if (state.mesh) {
      state.group.remove(state.mesh);
      state.mesh.geometry.dispose();
      state.mesh = null;
    }
    if (state.cloudMesh) {
      state.group.remove(state.cloudMesh);
      state.cloudMesh.geometry.dispose();
      state.cloudMesh = null;
    }

    const hasFilter = Boolean(activeFilter && activeFilter.size > 0);
    if (state.neutralMesh) {
      state.neutralMesh.visible = !hasFilter;
    }
    const positions: number[] = [];
    const colors: number[] = [];
    const color = new THREE.Color();
    const cloudPositions: number[] = [];
    const cloudColors: number[] = [];
    const cloudSizes: number[] = [];
    const cloudOpacities: number[] = [];

    for (const e of state.edges) {
      if (hasFilter && !activeFilter!.has(e.key)) continue;
      color.set(e.color);
      positions.push(e.ax, e.ay, e.az, e.bx, e.by, e.bz);
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
    }

    const cloudStride = CLOUD_DENSITY_STRIDES[this.cloudDensity];
    if (cloudStride > 0) {
      for (
        let index = 0;
        index < state.cloudParticles.length;
        index += cloudStride
      ) {
        const particle = state.cloudParticles[index];
        if (hasFilter && !activeFilter!.has(particle.key)) continue;
        color.set(particle.color);
        cloudPositions.push(particle.x, particle.y, particle.z);
        cloudColors.push(color.r, color.g, color.b);
        cloudSizes.push(particle.size);
        cloudOpacities.push(particle.opacity);
      }
    }

    if (cloudPositions.length > 0) {
      const cloudGeometry = new THREE.BufferGeometry();
      cloudGeometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(cloudPositions, 3)
      );
      cloudGeometry.setAttribute(
        'color',
        new THREE.Float32BufferAttribute(cloudColors, 3)
      );
      cloudGeometry.setAttribute(
        'aSize',
        new THREE.Float32BufferAttribute(cloudSizes, 1)
      );
      cloudGeometry.setAttribute(
        'aOpacity',
        new THREE.Float32BufferAttribute(cloudOpacities, 1)
      );
      state.cloudMesh = new THREE.Points(cloudGeometry, state.cloudMaterial);
      state.cloudMesh.renderOrder = 0;
      state.group.add(state.cloudMesh);
    }

    if (positions.length === 0) return;

    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);
    geometry.setColors(colors);

    const mesh = new LineSegments2(geometry, state.material);
    mesh.renderOrder = 1;
    state.mesh = mesh;
    state.group.add(mesh);
  }

  public setColorMode(
    mode: 'type' | 'sector' | 'faction',
    activeFilter?: Set<string> | null
  ): void {
    this.typeGroup.visible = mode === 'type';
    this.sectorGroup.visible = mode === 'sector';
    this.factionGroup.visible = mode === 'faction';

    if (mode === 'sector') {
      this.sectorFilter = activeFilter ? new Set(activeFilter) : null;
      this.rebuildConstellationMesh(this.sectorState, this.sectorFilter);
    } else if (mode === 'faction') {
      this.factionFilter = activeFilter ? new Set(activeFilter) : null;
      this.rebuildConstellationMesh(this.factionState, this.factionFilter);
    }
  }

  public setCloudDensity(density: CloudDensity): void {
    if (this.cloudDensity === density) return;
    this.cloudDensity = density;
    this.rebuildConstellationMesh(this.sectorState, this.sectorFilter);
    this.rebuildConstellationMesh(this.factionState, this.factionFilter);
  }

  public setResolution(width: number, height: number): void {
    this.corridorMaterial.resolution.set(width, height);
    this.corridorGlowMaterial.resolution.set(width, height);
    this.activeRouteMaterial.resolution.set(width, height);
    this.activeRouteGlowMaterial.resolution.set(width, height);
    this.selectedNeighborMaterial.resolution.set(width, height);
    this.sectorState.material.resolution.set(width, height);
    this.factionState.material.resolution.set(width, height);
  }

  public update(timeSeconds: number): void {
    const pulse =
      (Math.sin((timeSeconds * Math.PI * 2) / ROUTE_PULSE_PERIOD_SECONDS) + 1) /
      2;
    this.corridorMaterial.opacity = 0.35 + pulse * 0.2;
    this.corridorGlowMaterial.opacity = 0.04 + pulse * 0.12;
    this.activeRouteMaterial.opacity = 0.72 + pulse * 0.26;
    this.activeRouteGlowMaterial.opacity = 0.12 + pulse * 0.24;

    const dashCycle = ROUTE_DASH_SIZE + ROUTE_GAP_SIZE;
    const dashOffset = -((timeSeconds * ROUTE_DASH_SPEED) % dashCycle);
    this.corridorMaterial.dashOffset = dashOffset;
    this.corridorGlowMaterial.dashOffset = dashOffset;
    this.activeRouteMaterial.dashOffset = dashOffset;
    this.activeRouteGlowMaterial.dashOffset = dashOffset;
    this.selectedNeighborMaterial.dashOffset = dashOffset;
  }

  public highlightCorridor(
    edgeDirections: Map<string, { from: string; to: string }> | null
  ): void {
    if (this.corridorGlowMesh) {
      this.group.remove(this.corridorGlowMesh);
      this.corridorGlowMesh = null;
    }
    if (this.corridorMesh) {
      this.group.remove(this.corridorMesh);
      this.corridorMesh.geometry.dispose();
      this.corridorMesh = null;
    }

    const hasCorridor = Boolean(edgeDirections && edgeDirections.size > 0);
    for (const layer of this.typeLayers) {
      layer.material.opacity = hasCorridor ? 0.12 : layer.baseOpacity;
    }
    for (const layer of this.neutralOverlayLayers) {
      layer.material.opacity = hasCorridor ? 0.06 : layer.baseOpacity;
    }
    this.sectorState.material.opacity = hasCorridor ? 0.35 : 0.92;
    this.factionState.material.opacity = hasCorridor ? 0.35 : 0.92;

    if (!edgeDirections || edgeDirections.size === 0) return;

    const positions: number[] = [];
    for (const { from, to } of edgeDirections.values()) {
      const a = this.graph.starsById.get(from);
      const b = this.graph.starsById.get(to);
      if (!a || !b) continue;
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }

    if (positions.length === 0) return;

    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);

    const glowMesh = new LineSegments2(geometry, this.corridorGlowMaterial);
    glowMesh.computeLineDistances();
    glowMesh.renderOrder = 1.5;
    this.corridorGlowMesh = glowMesh;
    this.group.add(glowMesh);

    const mesh = new LineSegments2(geometry, this.corridorMaterial);
    mesh.renderOrder = 2;
    this.corridorMesh = mesh;
    this.group.add(mesh);
  }

  public highlightStarNeighbors(star: StarNode | null): void {
    if (this.selectedNeighborMesh) {
      this.group.remove(this.selectedNeighborMesh);
      this.selectedNeighborMesh.geometry.dispose();
      this.selectedNeighborMesh = null;
    }

    if (!star) return;

    const positions: number[] = [];
    for (const { to } of this.graph.adjacency.get(star.id) ?? []) {
      const neighbor = this.graph.starsById.get(to);
      if (!neighbor) continue;
      positions.push(
        star.x,
        star.y,
        star.z,
        neighbor.x,
        neighbor.y,
        neighbor.z
      );
    }
    if (positions.length === 0) return;

    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(positions);

    const mesh = new LineSegments2(geometry, this.selectedNeighborMaterial);
    mesh.computeLineDistances();
    mesh.renderOrder = 4;
    this.selectedNeighborMesh = mesh;
    this.group.add(mesh);
  }

  public highlightRoute(route: RouteResult | null): void {
    if (this.activeRouteGlowMesh) {
      this.group.remove(this.activeRouteGlowMesh);
      this.activeRouteGlowMesh = null;
    }
    if (this.activeRouteMesh) {
      this.group.remove(this.activeRouteMesh);
      this.activeRouteMesh.geometry.dispose();
      this.activeRouteMesh = null;
    }

    if (!route || route.starIds.length < 2) return;

    const positions: number[] = [];
    for (const starId of route.starIds) {
      const star = this.graph.starsById.get(starId);
      if (!star) continue;
      positions.push(star.x, star.y, star.z);
    }

    if (positions.length < 6) return;

    const geometry = new LineGeometry();
    geometry.setPositions(positions);

    const glowMesh = new Line2(geometry, this.activeRouteGlowMaterial);
    glowMesh.computeLineDistances();
    glowMesh.renderOrder = 2.5;
    this.activeRouteGlowMesh = glowMesh;
    this.group.add(glowMesh);

    const mesh = new Line2(geometry, this.activeRouteMaterial);
    mesh.renderOrder = 3;
    this.activeRouteMesh = mesh;
    this.group.add(mesh);
  }
}

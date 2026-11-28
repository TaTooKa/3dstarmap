import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type {
  GraphEdge,
  JumpType,
  RouteResult,
  StarSectorGraph,
} from '../logic/types';

interface BaseStyleConfig {
  color: number;
  baseOpacity: number;
  dashed?: boolean;
}

const JUMP_LINE_COLOR = 0x22c55e;
const HIGHLIGHTED_ROUTE_COLOR = 0x86efac;
const ROUTE_DASH_SIZE = 0.06;
const ROUTE_GAP_SIZE = 0.04;
const ROUTE_PULSE_PERIOD_SECONDS = 1.0;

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
    'float glow = pow(max(0.0, 1.0 - abs(vUv.y)), 2.4) * 0.95;\n\t\t\tfloat alpha = opacity * glow;'
  );
  return material;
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

interface ConstellationLayerState {
  group: THREE.Group;
  edges: ConstellationEdge[];
  mesh: LineSegments2 | null;
  neutralMesh: THREE.LineSegments | null;
  material: LineMaterial;
}

/**
 * Renders the base jump network grouped by JumpType, plus anti-z-fighting
 * LineSegments2 corridor and Line2 single-route highlighters.
 */
export class JumpNetwork {
  public readonly group = new THREE.Group();

  private readonly graph: StarSectorGraph;
  private readonly edgesById = new Map<string, GraphEdge>();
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

  private readonly corridorMaterial: LineMaterial;
  private corridorMesh: LineSegments2 | null = null;
  private readonly corridorGlowMaterial: LineMaterial;
  private corridorGlowMesh: LineSegments2 | null = null;

  private readonly activeRouteMaterial: LineMaterial;
  private activeRouteMesh: Line2 | null = null;
  private readonly activeRouteGlowMaterial: LineMaterial;
  private activeRouteGlowMesh: Line2 | null = null;

  constructor(graph: StarSectorGraph) {
    this.graph = graph;
    for (const edge of graph.edges) {
      this.edgesById.set(edge.id, edge);
    }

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
      13,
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
      13,
      0.09
    );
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
    getGroupInfo: (
      a: StarSectorGraph['starsById'] extends Map<string, infer V> ? V : never,
      b: StarSectorGraph['starsById'] extends Map<string, infer V> ? V : never
    ) => { key: string; color: string } | null
  ): ConstellationLayerState {
    const allPositions: number[] = [];
    const constellationEdges: ConstellationEdge[] = [];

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
      mesh: null,
      neutralMesh,
      material,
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

    const hasFilter = Boolean(activeFilter && activeFilter.size > 0);
    if (state.neutralMesh) {
      state.neutralMesh.visible = !hasFilter;
    }
    const positions: number[] = [];
    const colors: number[] = [];
    const color = new THREE.Color();

    for (const e of state.edges) {
      if (hasFilter && !activeFilter!.has(e.key)) continue;
      color.set(e.color);
      positions.push(e.ax, e.ay, e.az, e.bx, e.by, e.bz);
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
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
      this.rebuildConstellationMesh(this.sectorState, activeFilter ?? null);
    } else if (mode === 'faction') {
      this.rebuildConstellationMesh(this.factionState, activeFilter ?? null);
    }
  }

  public setResolution(width: number, height: number): void {
    this.corridorMaterial.resolution.set(width, height);
    this.corridorGlowMaterial.resolution.set(width, height);
    this.activeRouteMaterial.resolution.set(width, height);
    this.activeRouteGlowMaterial.resolution.set(width, height);
    this.sectorState.material.resolution.set(width, height);
    this.factionState.material.resolution.set(width, height);
  }

  public update(timeSeconds: number): void {
    const pulse =
      (Math.sin((timeSeconds * Math.PI * 2) / ROUTE_PULSE_PERIOD_SECONDS) + 1) /
      2;
    this.corridorMaterial.opacity = 0.35 + pulse * 0.2;
    this.corridorGlowMaterial.opacity = 0.08 + pulse * 0.22;
    this.activeRouteMaterial.opacity = 0.72 + pulse * 0.26;
    this.activeRouteGlowMaterial.opacity = 0.35 + pulse * 0.45;
  }

  public highlightCorridor(edgeIds: Set<string> | null): void {
    if (this.corridorGlowMesh) {
      this.group.remove(this.corridorGlowMesh);
      this.corridorGlowMesh = null;
    }
    if (this.corridorMesh) {
      this.group.remove(this.corridorMesh);
      this.corridorMesh.geometry.dispose();
      this.corridorMesh = null;
    }

    const hasCorridor = Boolean(edgeIds && edgeIds.size > 0);
    for (const layer of this.typeLayers) {
      layer.material.opacity = hasCorridor ? 0.12 : layer.baseOpacity;
    }
    for (const layer of this.neutralOverlayLayers) {
      layer.material.opacity = hasCorridor ? 0.06 : layer.baseOpacity;
    }
    this.sectorState.material.opacity = hasCorridor ? 0.35 : 0.92;
    this.factionState.material.opacity = hasCorridor ? 0.35 : 0.92;

    if (!edgeIds || edgeIds.size === 0) return;

    const positions: number[] = [];
    for (const id of edgeIds) {
      const edge = this.edgesById.get(id);
      if (!edge) continue;
      const a = this.graph.starsById.get(edge.from);
      const b = this.graph.starsById.get(edge.to);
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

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

const BASE_STYLES: Record<JumpType, BaseStyleConfig> = {
  standard: { color: 0x475569, baseOpacity: 0.35 },
  patrolled: { color: 0xeab308, baseOpacity: 0.68 },
  wormhole: { color: 0xc084fc, baseOpacity: 0.78 },
  hazard: { color: 0xf97316, baseOpacity: 0.75, dashed: true },
  uncharted: { color: 0xef4444, baseOpacity: 0.6, dashed: true },
};

/**
 * Renders the base jump network grouped by JumpType, plus anti-z-fighting
 * LineSegments2 corridor and Line2 single-route highlighters.
 */
export class JumpNetwork {
  public readonly group = new THREE.Group();

  private readonly graph: StarSectorGraph;
  private readonly edgesById = new Map<string, GraphEdge>();
  private readonly typeGroup = new THREE.Group();
  private readonly factionGroup = new THREE.Group();
  private readonly typeLayers: Array<{
    material: THREE.LineBasicMaterial | THREE.LineDashedMaterial;
    baseOpacity: number;
  }> = [];
  private readonly factionNeutralLayers: Array<{
    material: THREE.LineBasicMaterial;
    baseOpacity: number;
  }> = [];
  private factionConstellationMat: LineMaterial | null = null;

  private readonly corridorMaterial: LineMaterial;
  private corridorMesh: LineSegments2 | null = null;

  private readonly activeRouteMaterial: LineMaterial;
  private activeRouteMesh: Line2 | null = null;

  constructor(graph: StarSectorGraph) {
    this.graph = graph;
    for (const edge of graph.edges) {
      this.edgesById.set(edge.id, edge);
    }

    this.buildBaseLayers();
    this.buildFactionLayers();
    this.factionGroup.visible = false;
    this.group.add(this.typeGroup, this.factionGroup);

    this.corridorMaterial = new LineMaterial({
      color: 0x38bdf8,
      linewidth: 3.5,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    });

    this.activeRouteMaterial = new LineMaterial({
      color: 0xfef08a,
      linewidth: 5,
      transparent: true,
      opacity: 0.98,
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

  private buildFactionLayers(): void {
    const internalPositions: number[] = [];
    const internalColors: number[] = [];
    const neutralPositions: number[] = [];
    const color = new THREE.Color();

    for (const edge of this.graph.edges) {
      const a = this.graph.starsById.get(edge.from);
      const b = this.graph.starsById.get(edge.to);
      if (!a || !b) continue;

      if (a.faction && a.faction === b.faction && a.factionColor) {
        color.set(a.factionColor);
        internalPositions.push(a.x, a.y, a.z, b.x, b.y, b.z);
        internalColors.push(color.r, color.g, color.b, color.r, color.g, color.b);
      } else {
        neutralPositions.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    }

    if (neutralPositions.length > 0) {
      const neutralGeo = new THREE.BufferGeometry();
      neutralGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(neutralPositions, 3)
      );
      const neutralMat = new THREE.LineBasicMaterial({
        color: 0x334155,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      });
      const neutralMesh = new THREE.LineSegments(neutralGeo, neutralMat);
      neutralMesh.renderOrder = 1;
      this.factionNeutralLayers.push({ material: neutralMat, baseOpacity: 0.1 });
      this.factionGroup.add(neutralMesh);
    }

    if (internalPositions.length > 0) {
      const internalGeo = new LineSegmentsGeometry();
      internalGeo.setPositions(internalPositions);
      internalGeo.setColors(internalColors);

      this.factionConstellationMat = new LineMaterial({
        vertexColors: true,
        linewidth: 2.6,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      });
      const internalMesh = new LineSegments2(
        internalGeo,
        this.factionConstellationMat
      );
      internalMesh.renderOrder = 1;
      this.factionGroup.add(internalMesh);
    }
  }

  public setColorMode(mode: 'type' | 'faction'): void {
    this.typeGroup.visible = mode === 'type';
    this.factionGroup.visible = mode === 'faction';
  }

  public setResolution(width: number, height: number): void {
    this.corridorMaterial.resolution.set(width, height);
    this.activeRouteMaterial.resolution.set(width, height);
    this.factionConstellationMat?.resolution.set(width, height);
  }

  public highlightCorridor(edgeIds: Set<string> | null): void {
    if (this.corridorMesh) {
      this.group.remove(this.corridorMesh);
      this.corridorMesh.geometry.dispose();
      this.corridorMesh = null;
    }

    const hasCorridor = Boolean(edgeIds && edgeIds.size > 0);
    for (const layer of this.typeLayers) {
      layer.material.opacity = hasCorridor ? 0.12 : layer.baseOpacity;
    }
    for (const layer of this.factionNeutralLayers) {
      layer.material.opacity = hasCorridor ? 0.06 : layer.baseOpacity;
    }
    if (this.factionConstellationMat) {
      this.factionConstellationMat.opacity = hasCorridor ? 0.35 : 0.92;
    }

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

    const mesh = new LineSegments2(geometry, this.corridorMaterial);
    mesh.renderOrder = 2;
    this.corridorMesh = mesh;
    this.group.add(mesh);
  }

  public highlightRoute(route: RouteResult | null): void {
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

    const mesh = new Line2(geometry, this.activeRouteMaterial);
    mesh.renderOrder = 3;
    this.activeRouteMesh = mesh;
    this.group.add(mesh);
  }
}

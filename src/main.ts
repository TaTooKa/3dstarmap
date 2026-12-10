import './style.css';
import * as THREE from 'three';
import { buildSectorGraph } from './logic/GraphBuilder';
import { collectCorridorEdgeDirections } from './logic/RouteFinder';
import type {
  CampaignLore,
  CloudDensity,
  JumpLinesDataset,
  SectorsDataset,
  StarsDataset,
} from './logic/types';
import { JumpNetwork } from './scene/JumpNetwork';
import { ReferenceGrid } from './scene/ReferenceGrid';
import { AutoQualityMonitor } from './scene/AutoQualityMonitor';
import { SceneManager } from './scene/SceneManager';
import { StarField } from './scene/StarField';
import { RoutePlannerUI, type ViewColorMode } from './ui/RoutePlannerUI';
import { MapLabels } from './ui/MapLabels';
import { PerformanceOverlay } from './ui/PerformanceOverlay';
import { SystemInspector } from './ui/SystemInspector';
import { Tooltip } from './ui/Tooltip';

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

async function init() {
  const viewport = document.getElementById('viewport');
  const uiOverlay = document.getElementById('ui-overlay');
  if (!viewport || !uiOverlay) {
    throw new Error('Missing #viewport or #ui-overlay element');
  }

  const [starsData, jumpsData, loreData, sectorsData] = await Promise.all([
    fetchJson<StarsDataset>('/data/stars.json'),
    fetchJson<JumpLinesDataset>('/data/jump-lines.json'),
    fetchJson<CampaignLore>('/data/campaign-lore.json').catch(
      () => ({}) as CampaignLore
    ),
    fetchJson<SectorsDataset>('/data/sectors.json').catch(() => undefined),
  ]);

  const graph = buildSectorGraph(starsData, jumpsData, loreData, sectorsData);
  const stars = Array.from(graph.starsById.values());
  const performanceOverlayInitiallyEnabled =
    new URLSearchParams(window.location.search).get('perf') === '1';

  const mapLabels = new MapLabels(uiOverlay, viewport, graph);
  const tooltip = new Tooltip(uiOverlay);
  const referenceGrid = new ReferenceGrid(starsData.meta.radiusParsecs);
  const starField = new StarField(stars);
  const jumpNetwork = new JumpNetwork(graph);

  let inspector: SystemInspector;
  let routePlanner: RoutePlannerUI;
  let viewMode: ViewColorMode = 'faction';
  let cloudDensity: CloudDensity = 'high';

  const sceneManager = new SceneManager(viewport, {
    onStarHover: (star, pos) => {
      tooltip.show(star, pos);
    },
    onStarSelect: (star) => {
      inspector.setStar(star);
      jumpNetwork.highlightStarNeighbors(star);
      if (star) {
        sceneManager.flyTo(new THREE.Vector3(star.x, star.y, star.z));
      }
    },
  });
  sceneManager.setCameraRotation('slow');
  const performanceOverlay = new PerformanceOverlay(
    uiOverlay,
    sceneManager.renderer,
    performanceOverlayInitiallyEnabled
  );
  performanceOverlay.setSceneContext(viewMode, cloudDensity);
  sceneManager.attachPerformanceOverlay(performanceOverlay);
  const autoQualityMonitor = new AutoQualityMonitor({
    onTierChanged: (tier, fps, reason) => {
      routePlanner.setAutoQualityTier(tier, fps, reason);
    },
    onTargetUnmet: (tier, fps) => {
      routePlanner.reportAutoQualityLimitReached(tier, fps);
    },
  });
  sceneManager.attachAutoQualityMonitor(autoQualityMonitor);

  sceneManager.scene.add(referenceGrid.group);
  sceneManager.attachStarField(starField);
  sceneManager.attachJumpNetwork(jumpNetwork);
  sceneManager.attachMapLabels(mapLabels);

  inspector = new SystemInspector(uiOverlay, graph, {
    onSetStart: (id) => routePlanner.setStart(id),
    onSetEnd: (id) => routePlanner.setEnd(id),
    onToggleSector: (id) => routePlanner.toggleSectorFilter(id),
    onToggleFaction: (faction) => routePlanner.toggleFactionFilter(faction),
    onSelectStar: (star) => {
      starField.setSelectedStar(star);
      jumpNetwork.highlightStarNeighbors(star);
      inspector.setStar(star);
      sceneManager.flyTo(new THREE.Vector3(star.x, star.y, star.z));
    },
  });

  routePlanner = new RoutePlannerUI(uiOverlay, graph, {
    onRoutesChanged: (response) => {
      const corridor = collectCorridorEdgeDirections(response.routes);
      jumpNetwork.highlightCorridor(corridor.size > 0 ? corridor : null);
      jumpNetwork.highlightRoute(null);
    },
    onRouteHover: (route) => {
      jumpNetwork.highlightRoute(route);
    },
    onRouteSelect: (route) => {
      jumpNetwork.highlightRoute(route);
    },
    onUnitChange: (unit) => {
      tooltip.setUnit(unit);
      inspector.setUnit(unit);
    },
    onToggleGrid: (visible) => {
      referenceGrid.setVisible(visible);
    },
    onToggleDropLines: (visible) => {
      starField.setDropLinesVisible(visible);
    },
    onCameraRotationChange: (mode) => {
      sceneManager.setCameraRotation(mode);
    },
    onSystemLabelDensityChange: (density) => {
      mapLabels.setSystemLabelDensity(density);
    },
    onGraphicsQualityChange: (quality) => {
      autoQualityMonitor.setEnabled(quality === 'auto');
    },
    onTogglePerformanceOverlay: (visible) => {
      performanceOverlay.setEnabled(visible);
    },
    onCloudDensityChange: (density) => {
      cloudDensity = density;
      performanceOverlay.setSceneContext(viewMode, cloudDensity);
      jumpNetwork.setCloudDensity(density);
    },
    onMapLabelSizeChange: (size) => {
      mapLabels.setSize(size);
    },
    onViewModeChange: (mode, activeFilter) => {
      viewMode = mode;
      performanceOverlay.setSceneContext(viewMode, cloudDensity);
      mapLabels.setMode(mode, activeFilter);
      starField.setColorMode(mode, activeFilter);
      jumpNetwork.setColorMode(
        mode === 'sector' || mode === 'faction' ? mode : 'type',
        mode === 'sector' || mode === 'faction' ? activeFilter : null
      );
    },
  }, performanceOverlayInitiallyEnabled);
  autoQualityMonitor.setEnabled(true);
}

init().catch((err) => {
  console.error('Failed to initialize star map:', err);
});

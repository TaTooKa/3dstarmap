import {
  DEFAULT_MAX_SEARCH_STEPS,
  findAllRoutes,
} from '../logic/RouteFinder';
import type {
  RouteResult,
  RouteSearchResponse,
  CloudDensity,
  MapLabelSize,
  SecurityLevel,
  StarNode,
  StarSectorGraph,
} from '../logic/types';
import { SECURITY_COLORS } from '../logic/types';
import type { SystemLabelDensity } from './MapLabels';
import type {
  AutoQualityChangeReason,
  AutoQualityTier,
} from '../scene/AutoQualityMonitor';
import type { CameraRotationMode } from '../scene/SceneManager';
import { addPanelMinimizeControl } from './PanelControls';
import { formatDistance, toParsecs, type DistanceUnit } from './units';

export type ViewColorMode = 'spectral' | 'sector' | 'faction' | 'security';

const SECURITY_LEVELS: SecurityLevel[] = ['HiSec', 'LoSec', '0Sec'];
const ROUTE_SECURITY_CLASSES: Record<SecurityLevel, string> = {
  HiSec: 'route-system-hisec',
  LoSec: 'route-system-losesec',
  '0Sec': 'route-system-0sec',
};
const CLOUD_DENSITIES: Array<{ value: CloudDensity; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'low', label: 'Low' },
  { value: 'med', label: 'Med' },
  { value: 'high', label: 'High' },
];
const MAP_LABEL_SIZES: Array<{ value: MapLabelSize; label: string }> = [
  { value: 'off', label: 'Off' },
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];
const CAMERA_ROTATION_MODES: Array<{
  value: CameraRotationMode;
  label: string;
}> = [
  { value: 'off', label: 'Off' },
  { value: 'slow', label: 'Slow' },
  { value: 'med', label: 'Med' },
  { value: 'fast', label: 'Fast' },
];
export type GraphicsQuality = 'auto' | 'low' | 'medium' | 'high' | 'ultra';

const GRAPHICS_QUALITIES: Array<{
  value: GraphicsQuality;
  label: string;
}> = [
  { value: 'auto', label: 'Auto' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'ultra', label: 'Ultra' },
];

const SYSTEM_LABEL_DENSITIES: Array<{
  value: SystemLabelDensity;
  label: string;
  title: string;
}> = [
  { value: 'off', label: 'Off', title: 'Hide all system labels.' },
  {
    value: 'few',
    label: 'Few',
    title: 'Show labels within 11 pc of the camera.',
  },
  {
    value: 'many',
    label: 'Many',
    title: 'Show labels within the current 22 pc limit.',
  },
  {
    value: 'full',
    label: 'Full',
    title: 'Show labels at any distance, with a 10% minimum opacity.',
  },
];

const GRAPHICS_QUALITY_SETTINGS: Record<
  Exclude<GraphicsQuality, 'auto'>,
  { systemLabelDensity: SystemLabelDensity; cloudDensity: CloudDensity }
> = {
  low: { systemLabelDensity: 'off', cloudDensity: 'off' },
  medium: { systemLabelDensity: 'few', cloudDensity: 'low' },
  high: { systemLabelDensity: 'many', cloudDensity: 'med' },
  ultra: { systemLabelDensity: 'full', cloudDensity: 'high' },
};

export interface RoutePlannerCallbacks {
  onRoutesChanged: (response: RouteSearchResponse) => void;
  onRouteHover: (route: RouteResult | null) => void;
  onRouteSelect: (route: RouteResult | null) => void;
  onUnitChange: (unit: DistanceUnit) => void;
  onToggleGrid: (visible: boolean) => void;
  onToggleDropLines: (visible: boolean) => void;
  onCameraRotationChange: (mode: CameraRotationMode) => void;
  onSystemLabelDensityChange: (density: SystemLabelDensity) => void;
  onGraphicsQualityChange: (quality: GraphicsQuality | null) => void;
  onTogglePerformanceOverlay: (visible: boolean) => void;
  onCloudDensityChange: (density: CloudDensity) => void;
  onMapLabelSizeChange: (size: MapLabelSize) => void;
  onViewModeChange: (
    mode: ViewColorMode,
    activeFilter: Set<string> | null
  ) => void;
}

/**
 * Provides visualization, route-planning, and settings panels for the map.
 */
export class RoutePlannerUI {
  private readonly el: HTMLElement;
  private readonly visualizationEl: HTMLElement;
  private readonly settingsEl: HTMLElement;
  private readonly graph: StarSectorGraph;
  private readonly callbacks: RoutePlannerCallbacks;

  private readonly startSelect: HTMLSelectElement;
  private readonly endSelect: HTMLSelectElement;
  private readonly waypointSelect: HTMLSelectElement;
  private readonly maxRangeInput: HTMLInputElement;
  private readonly rangeUnitLabel: HTMLSpanElement;
  private readonly extraHopsSelect: HTMLSelectElement;
  private readonly maxSearchStepsInput: HTMLInputElement;
  private readonly securityFilterButtons = new Map<
    SecurityLevel,
    HTMLButtonElement
  >();
  private readonly unitButtons = new Map<DistanceUnit, HTMLButtonElement>();
  private readonly graphicsQualityButtons = new Map<
    GraphicsQuality,
    HTMLButtonElement
  >();
  private readonly systemLabelDensityButtons = new Map<
    SystemLabelDensity,
    HTMLButtonElement
  >();
  private readonly cloudDensityButtons = new Map<
    CloudDensity,
    HTMLButtonElement
  >();
  private readonly mapLabelSizeButtons = new Map<
    MapLabelSize,
    HTMLButtonElement
  >();
  private readonly cameraRotationButtons = new Map<
    CameraRotationMode,
    HTMLButtonElement
  >();
  private readonly summaryEl: HTMLDivElement;
  private readonly routeListEl: HTMLDivElement;
  private readonly factionLegendEl: HTMLDivElement;
  private readonly sectorLegendEl: HTMLDivElement;
  private readonly securityLegendEl: HTMLDivElement;
  private readonly calculatingEl: HTMLDivElement;
  private readonly autoQualityStatus: HTMLDivElement;
  private readonly modeButtons = new Map<ViewColorMode, HTMLButtonElement>();
  private readonly legendControls = new Map<
    Set<string>,
    {
      allButton: HTMLButtonElement;
      itemButtons: Map<string, HTMLButtonElement>;
    }
  >();

  private unit: DistanceUnit = 'ly';
  private graphicsQuality: GraphicsQuality | null = 'auto';
  private activeAutoTier: AutoQualityTier = 'ultra';
  private systemLabelDensity: SystemLabelDensity = 'full';
  private cloudDensity: CloudDensity = 'high';
  private mapLabelSize: MapLabelSize = 'medium';
  private cameraRotationMode: CameraRotationMode = 'med';
  private viewMode: ViewColorMode = 'faction';
  private readonly selectedSectors = new Set<string>();
  private readonly selectedFactions = new Set<string>();
  private readonly selectedSecurityLevels = new Set<string>();
  private searchGeneration = 0;
  private selectedRouteIndex: number | null = null;
  private currentRoutes: RouteResult[] = [];

  constructor(
    container: HTMLElement,
    graph: StarSectorGraph,
    callbacks: RoutePlannerCallbacks,
    performanceOverlayInitiallyEnabled = false
  ) {
    this.graph = graph;
    this.callbacks = callbacks;

    this.visualizationEl = document.createElement('aside');
    this.visualizationEl.className =
      'hud-panel visualization-panel panel-minimized';
    container.appendChild(this.visualizationEl);

    this.el = document.createElement('aside');
    this.el.className = 'hud-panel route-planner panel-minimized';
    container.appendChild(this.el);

    this.settingsEl = document.createElement('aside');
    this.settingsEl.className = 'hud-panel settings-panel panel-minimized';
    container.appendChild(this.settingsEl);

    const routeHeader = document.createElement('div');
    routeHeader.className = 'panel-header';
    const routeTitle = document.createElement('h1');
    routeTitle.className = 'panel-title';
    routeTitle.textContent = 'Routes';
    routeHeader.appendChild(routeTitle);
    addPanelMinimizeControl(
      this.el,
      routeHeader,
      'Routes',
      '/icons/path-distance.svg'
    );
    this.el.appendChild(routeHeader);

    this.calculatingEl = document.createElement('div');
    this.calculatingEl.className = 'route-calculating hidden';
    this.calculatingEl.setAttribute('role', 'status');
    this.calculatingEl.setAttribute('aria-live', 'polite');
    this.calculatingEl.textContent = 'Calculating routes...';
    container.appendChild(this.calculatingEl);

    // Visualization header
    const header = document.createElement('div');
    header.className = 'panel-header';

    const title = document.createElement('h1');
    title.className = 'panel-title';
    title.textContent = 'Visualization';

    header.appendChild(title);
    addPanelMinimizeControl(
      this.visualizationEl,
      header,
      'Visualization',
      '/icons/brass-eye.svg'
    );
    this.visualizationEl.appendChild(header);

    // Settings header and toggles
    const settingsHeader = document.createElement('div');
    settingsHeader.className = 'panel-header';
    const settingsTitle = document.createElement('h1');
    settingsTitle.className = 'panel-title';
    settingsTitle.textContent = 'Settings';
    settingsHeader.appendChild(settingsTitle);
    addPanelMinimizeControl(
      this.settingsEl,
      settingsHeader,
      'Settings',
      '/icons/cog.svg'
    );
    this.settingsEl.appendChild(settingsHeader);

    const distanceUnitsSection = document.createElement('section');
    distanceUnitsSection.className = 'settings-section';
    const distanceUnitsTitle = document.createElement('div');
    distanceUnitsTitle.className = 'field-label';
    distanceUnitsTitle.textContent = 'DISTANCE UNITS';
    const distanceUnitButtons = document.createElement('div');
    distanceUnitButtons.className =
      'settings-control-row settings-unit-options';
    for (const [unit, label] of [
      ['ly', 'Light Years'],
      ['pc', 'Parsecs'],
    ] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `chip-btn ${unit === this.unit ? 'active' : ''}`;
      button.textContent = label;
      button.setAttribute('aria-pressed', String(unit === this.unit));
      button.addEventListener('click', () => this.setUnit(unit));
      this.unitButtons.set(unit, button);
      distanceUnitButtons.appendChild(button);
    }
    distanceUnitsSection.append(distanceUnitsTitle, distanceUnitButtons);
    this.settingsEl.appendChild(distanceUnitsSection);

    const performanceSection = document.createElement('section');
    performanceSection.className = 'settings-section';
    const performanceTitle = document.createElement('div');
    performanceTitle.className = 'field-label';
    performanceTitle.textContent = 'PERFORMANCE';

    const graphicsQualityTitle = document.createElement('div');
    graphicsQualityTitle.className = 'field-label';
    graphicsQualityTitle.textContent = 'GRAPHICS QUALITY';
    const graphicsQualityControls = document.createElement('div');
    graphicsQualityControls.className =
      'settings-quality-options settings-control-row';
    for (const { value, label } of GRAPHICS_QUALITIES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `chip-btn ${
        value === this.graphicsQuality ? 'active' : ''
      }`;
      button.textContent = label;
      button.setAttribute(
        'aria-pressed',
        String(value === this.graphicsQuality)
      );
      button.addEventListener('click', () => this.setGraphicsQuality(value));
      this.graphicsQualityButtons.set(value, button);
      graphicsQualityControls.appendChild(button);
    }

    this.autoQualityStatus = document.createElement('div');
    this.autoQualityStatus.className = 'graphics-quality-hint';
    this.autoQualityStatus.textContent =
      'Auto starts at Ultra and adjusts if performance stays below 30 FPS.';
    const performanceOverlayBtn = this.makeToggleChip(
      'Toggle Performance Overlay',
      performanceOverlayInitiallyEnabled,
      (v) => this.callbacks.onTogglePerformanceOverlay(v)
    );
    const performanceControls = document.createElement('div');
    performanceControls.className = 'settings-control-row';
    performanceControls.appendChild(performanceOverlayBtn);
    performanceSection.append(
      performanceTitle,
      graphicsQualityTitle,
      graphicsQualityControls,
      this.autoQualityStatus,
      performanceControls
    );
    this.settingsEl.appendChild(performanceSection);

    const visualSettingsSection = document.createElement('section');
    visualSettingsSection.className = 'settings-section';
    const visualSettingsTitle = document.createElement('div');
    visualSettingsTitle.className = 'field-label';
    visualSettingsTitle.textContent = 'VISUAL';
    const visualControls = document.createElement('div');
    visualControls.className = 'settings-control-row';

    const gridBtn = this.makeToggleChip('Toggle Grid', true, (v) =>
      this.callbacks.onToggleGrid(v)
    );
    const dropsBtn = this.makeToggleChip('Toggle Star Drops', false, (v) =>
      this.callbacks.onToggleDropLines(v)
    );
    const fullscreenBtn = document.createElement('button');
    fullscreenBtn.type = 'button';
    fullscreenBtn.className = 'chip-btn';
    fullscreenBtn.textContent = 'Toggle Fullscreen';
    fullscreenBtn.title = 'Toggle fullscreen mode';
    fullscreenBtn.setAttribute('aria-pressed', 'false');

    const fullscreenStatus = document.createElement('div');
    fullscreenStatus.className = 'settings-status hidden';
    fullscreenStatus.setAttribute('role', 'status');
    fullscreenStatus.setAttribute('aria-live', 'polite');

    const updateFullscreenButton = () => {
      const isFullscreen = document.fullscreenElement !== null;
      fullscreenBtn.textContent = 'Toggle Fullscreen';
      fullscreenBtn.classList.toggle('active', isFullscreen);
      fullscreenBtn.setAttribute('aria-pressed', String(isFullscreen));
      fullscreenStatus.textContent = '';
      fullscreenStatus.classList.add('hidden');
    };

    fullscreenBtn.addEventListener('click', async () => {
      fullscreenStatus.classList.add('hidden');
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await document.documentElement.requestFullscreen();
        }
      } catch (error) {
        const detail =
          error instanceof Error ? error.message : String(error);
        fullscreenStatus.textContent = `Fullscreen unavailable: ${detail}`;
        fullscreenStatus.classList.remove('hidden');
      }
    });
    document.addEventListener('fullscreenchange', updateFullscreenButton);

    visualControls.append(
      gridBtn,
      dropsBtn,
      fullscreenBtn
    );
    visualSettingsSection.append(
      visualSettingsTitle,
      visualControls,
      fullscreenStatus
    );
    this.settingsEl.appendChild(visualSettingsSection);

    const cameraRotationSection = document.createElement('section');
    cameraRotationSection.className = 'settings-section';
    const cameraRotationTitle = document.createElement('div');
    cameraRotationTitle.className = 'field-label';
    cameraRotationTitle.textContent = 'CAMERA ROTATION';
    const cameraRotationControls = document.createElement('div');
    cameraRotationControls.className =
      'settings-control-row settings-camera-rotation-options';
    for (const { value, label } of CAMERA_ROTATION_MODES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `chip-btn ${
        value === this.cameraRotationMode ? 'active' : ''
      }`;
      button.textContent = label;
      button.setAttribute(
        'aria-pressed',
        String(value === this.cameraRotationMode)
      );
      button.addEventListener('click', () =>
        this.setCameraRotationMode(value)
      );
      this.cameraRotationButtons.set(value, button);
      cameraRotationControls.appendChild(button);
    }
    cameraRotationSection.append(
      cameraRotationTitle,
      cameraRotationControls
    );
    this.settingsEl.appendChild(cameraRotationSection);

    const cloudDensitySection = document.createElement('section');
    cloudDensitySection.className = 'settings-section';
    const cloudDensityTitle = document.createElement('div');
    cloudDensityTitle.className = 'field-label';
    cloudDensityTitle.textContent = 'CLOUD DENSITY';
    const cloudDensityControls = document.createElement('div');
    cloudDensityControls.className =
      'settings-control-row settings-density-options';
    for (const { value, label } of CLOUD_DENSITIES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `chip-btn ${
        value === this.cloudDensity ? 'active' : ''
      }`;
      button.textContent = label;
      button.setAttribute(
        'aria-pressed',
        String(value === this.cloudDensity)
      );
      button.addEventListener('click', () => {
        this.setCloudDensity(value);
        this.clearGraphicsQualitySelection();
      });
      this.cloudDensityButtons.set(value, button);
      cloudDensityControls.appendChild(button);
    }
    cloudDensitySection.append(cloudDensityTitle, cloudDensityControls);
    this.settingsEl.appendChild(cloudDensitySection);

    const systemLabelSection = document.createElement('section');
    systemLabelSection.className = 'settings-section';
    const systemLabelTitle = document.createElement('div');
    systemLabelTitle.className = 'field-label';
    systemLabelTitle.textContent = 'SYSTEM LABELS';
    const systemLabelControls = document.createElement('div');
    systemLabelControls.className =
      'settings-control-row settings-system-label-options';
    for (const { value, label, title } of SYSTEM_LABEL_DENSITIES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `chip-btn ${
        value === this.systemLabelDensity ? 'active' : ''
      }`;
      button.textContent = label;
      button.title = title;
      button.setAttribute(
        'aria-pressed',
        String(value === this.systemLabelDensity)
      );
      button.addEventListener('click', () => {
        this.clearGraphicsQualitySelection();
        this.setSystemLabelDensity(value);
      });
      this.systemLabelDensityButtons.set(value, button);
      systemLabelControls.appendChild(button);
    }
    systemLabelSection.append(systemLabelTitle, systemLabelControls);
    this.settingsEl.appendChild(systemLabelSection);

    const mapLabelSizeSection = document.createElement('section');
    mapLabelSizeSection.className = 'settings-section';
    const mapLabelSizeTitle = document.createElement('div');
    mapLabelSizeTitle.className = 'field-label';
    mapLabelSizeTitle.textContent = 'REGIONAL LABELS';
    const mapLabelSizeControls = document.createElement('div');
    mapLabelSizeControls.className =
      'settings-control-row settings-label-options';
    for (const { value, label } of MAP_LABEL_SIZES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `chip-btn ${
        value === this.mapLabelSize ? 'active' : ''
      }`;
      button.textContent = label;
      button.setAttribute(
        'aria-pressed',
        String(value === this.mapLabelSize)
      );
      button.addEventListener('click', () => this.setMapLabelSize(value));
      this.mapLabelSizeButtons.set(value, button);
      mapLabelSizeControls.appendChild(button);
    }
    mapLabelSizeSection.append(mapLabelSizeTitle, mapLabelSizeControls);
    this.settingsEl.appendChild(mapLabelSizeSection);

    this.factionLegendEl = this.buildLegend(
      Array.from(this.graph.factions.values()).map((f) => ({
        key: f.name,
        name: f.name,
        color: f.color,
        count: f.starCount,
      })),
      this.selectedFactions,
      'No factions defined in campaign-lore.json.'
    );
    this.sectorLegendEl = this.buildLegend(
      Array.from(this.graph.sectors.values()).map((s) => ({
        key: s.id,
        name: s.name,
        color: s.color,
        count: s.starCount,
      })),
      this.selectedSectors,
      'No regional sectors loaded.'
    );
    const securityCounts = new Map(
      SECURITY_LEVELS.map((security) => [security, 0])
    );
    for (const star of this.graph.starsById.values()) {
      securityCounts.set(star.security, securityCounts.get(star.security)! + 1);
    }
    this.securityLegendEl = this.buildLegend(
      SECURITY_LEVELS.map((security) => ({
        key: security,
        name: security,
        color: SECURITY_COLORS[security],
        count: securityCounts.get(security)!,
      })),
      this.selectedSecurityLevels,
      'No systems found.'
    );

    const modeBar = this.buildModeSelector();
    this.visualizationEl.append(
      modeBar,
      this.sectorLegendEl,
      this.factionLegendEl,
      this.securityLegendEl
    );

    // Sorted star options: Sol + lore systems first, then alphabetical
    const sortedStars = Array.from(graph.starsById.values()).sort((a, b) => {
      if (a.id === '0') return -1;
      if (b.id === '0') return 1;
      const aLore = a.lore ? 0 : 1;
      const bLore = b.lore ? 0 : 1;
      if (aLore !== bLore) return aLore - bLore;
      return a.displayName.localeCompare(b.displayName);
    });

    this.startSelect = this.makeStarSelect(sortedStars, 'Select start...');
    this.endSelect = this.makeStarSelect(sortedStars, 'Select destination...');
    this.waypointSelect = this.makeStarSelect(sortedStars, 'Any (no waypoint)');

    // Endpoint controls
    const endpoints = document.createElement('div');
    endpoints.className = 'planner-section';
    const endpointsContent = document.createElement('div');
    endpointsContent.id = 'route-endpoints-content';
    endpointsContent.className = 'planner-section-content';

    this.startSelect.setAttribute('aria-label', 'Start System');
    this.endSelect.setAttribute('aria-label', 'Destination');
    const startField = document.createElement('div');
    startField.className = 'field';
    startField.appendChild(this.startSelect);
    const destinationField = document.createElement('div');
    destinationField.className = 'field';
    destinationField.appendChild(this.endSelect);

    endpointsContent.append(startField, destinationField);

    const endpointBtns = document.createElement('div');
    endpointBtns.className = 'endpoint-actions';

    const swapBtn = document.createElement('button');
    swapBtn.type = 'button';
    swapBtn.className = 'btn btn-secondary btn-sm';
    swapBtn.textContent = 'Swap';
    swapBtn.addEventListener('click', () => {
      const tmp = this.startSelect.value;
      this.startSelect.value = this.endSelect.value;
      this.endSelect.value = tmp;
      this.recompute();
    });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-secondary btn-sm';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', () => this.clearRoute());

    endpointBtns.append(swapBtn, clearBtn);
    endpointsContent.appendChild(endpointBtns);
    endpoints.append(
      this.makeSectionHeading('Start & Destination', endpointsContent),
      endpointsContent
    );
    this.el.appendChild(endpoints);

    // Filters
    const filters = document.createElement('div');
    filters.className = 'planner-section';
    const filtersContent = document.createElement('div');
    filtersContent.id = 'route-constraints-content';
    filtersContent.className = 'planner-section-content';

    filtersContent.appendChild(this.makeField('Waypoint', this.waypointSelect));

    const rangeWrap = document.createElement('div');
    rangeWrap.className = 'range-input-wrap';
    this.maxRangeInput = document.createElement('input');
    this.maxRangeInput.type = 'number';
    this.maxRangeInput.min = '0';
    this.maxRangeInput.step = '0.5';
    this.maxRangeInput.placeholder = 'Unlimited';
    this.maxRangeInput.className = 'input-control';
    this.rangeUnitLabel = document.createElement('span');
    this.rangeUnitLabel.className = 'input-suffix';
    this.rangeUnitLabel.textContent = this.unit;
    rangeWrap.append(this.maxRangeInput, this.rangeUnitLabel);
    filtersContent.appendChild(this.makeField('Max Hop Range', rangeWrap));

    this.extraHopsSelect = document.createElement('select');
    this.extraHopsSelect.className = 'input-control';
    for (const val of [0, 1, 2, 3, 4, 5]) {
      const opt = document.createElement('option');
      opt.value = String(val);
      opt.textContent = val === 0 ? 'Shortest only (+0)' : `Up to +${val} hops`;
      if (val === 0) opt.selected = true;
      this.extraHopsSelect.appendChild(opt);
    }
    filtersContent.appendChild(
      this.makeField('Detour Allowance', this.extraHopsSelect)
    );

    this.maxSearchStepsInput = document.createElement('input');
    this.maxSearchStepsInput.type = 'number';
    this.maxSearchStepsInput.min = '1';
    this.maxSearchStepsInput.step = '10000';
    this.maxSearchStepsInput.value = String(DEFAULT_MAX_SEARCH_STEPS);
    this.maxSearchStepsInput.className = 'input-control';
    this.maxSearchStepsInput.title =
      'Higher limits can find more routes but may take longer.';
    filtersContent.appendChild(
      this.makeField('Max Search Steps', this.maxSearchStepsInput)
    );

    const securityFilterLabel = document.createElement('div');
    securityFilterLabel.className = 'field-label';
    securityFilterLabel.textContent = 'AVOID SYSTEMS BY SECURITY LEVELS';
    filtersContent.appendChild(securityFilterLabel);

    const securityFilters = document.createElement('div');
    securityFilters.className = 'security-filter-buttons';
    for (const security of SECURITY_LEVELS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'security-filter-toggle';
      button.textContent = `Avoid ${security}`;
      button.title = `Exclude ${security} systems from routes`;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => {
        const excluded = !button.classList.contains('active');
        button.classList.toggle('active', excluded);
        button.setAttribute('aria-pressed', String(excluded));
        this.recompute();
      });
      securityFilters.appendChild(button);
      this.securityFilterButtons.set(security, button);
    }
    filtersContent.appendChild(securityFilters);

    filters.append(
      this.makeSectionHeading('Route Constraints', filtersContent, false),
      filtersContent
    );
    this.el.appendChild(filters);

    // Summary & Route List
    this.summaryEl = document.createElement('div');
    this.summaryEl.className = 'route-summary';
    this.summaryEl.textContent = 'Select a start and destination system.';
    this.el.appendChild(this.summaryEl);

    this.routeListEl = document.createElement('div');
    this.routeListEl.className = 'route-list';
    this.el.appendChild(this.routeListEl);

    // Bind change listeners
    for (const control of [
      this.startSelect,
      this.endSelect,
      this.waypointSelect,
      this.extraHopsSelect,
    ]) {
      control.addEventListener('change', () => this.recompute());
    }
    this.maxRangeInput.addEventListener('input', () => this.recompute());
    this.maxSearchStepsInput.addEventListener('input', () => this.recompute());
    this.setViewMode(this.viewMode);
  }

  public setStart(starId: string): void {
    this.startSelect.value = starId;
    this.recompute();
  }

  private setCloudDensity(density: CloudDensity): void {
    if (this.cloudDensity === density) return;
    this.cloudDensity = density;
    for (const [buttonDensity, button] of this.cloudDensityButtons) {
      const isActive = buttonDensity === density;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    }
    this.callbacks.onCloudDensityChange(density);
  }

  private setCameraRotationMode(mode: CameraRotationMode): void {
    if (this.cameraRotationMode === mode) return;
    this.cameraRotationMode = mode;
    for (const [buttonMode, button] of this.cameraRotationButtons) {
      const isActive = buttonMode === mode;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    }
    this.callbacks.onCameraRotationChange(mode);
  }

  private setGraphicsQuality(quality: GraphicsQuality): void {
    this.graphicsQuality = quality;
    for (const [buttonQuality, button] of this.graphicsQualityButtons) {
      const isActive = buttonQuality === quality;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    }

    if (quality === 'auto') {
      this.autoQualityStatus.classList.remove('hidden');
      this.callbacks.onGraphicsQualityChange(quality);
      return;
    }

    this.autoQualityStatus.classList.add('hidden');
    this.applyGraphicsQualityProfile(quality);
    this.callbacks.onGraphicsQualityChange(quality);
  }

  public setAutoQualityTier(
    tier: AutoQualityTier,
    fps: number | null,
    reason: AutoQualityChangeReason
  ): void {
    if (this.graphicsQuality !== 'auto') return;

    this.activeAutoTier = tier;
    this.applyGraphicsQualityProfile(tier);
    if (fps === null) {
      this.autoQualityStatus.textContent =
        `Auto: ${this.getGraphicsQualityLabel(tier)} — monitoring (down below 30 FPS; up at 50+ FPS).`;
    } else if (reason === 'slow-frames') {
      this.autoQualityStatus.textContent =
        `Auto: ${this.getGraphicsQualityLabel(tier)} — reduced for frequent slow frames (${fps.toFixed(1)} FPS average).`;
    } else if (reason === 'recovery') {
      this.autoQualityStatus.textContent =
        `Auto: ${this.getGraphicsQualityLabel(tier)} — raised after sustained 50+ FPS.`;
    } else {
      this.autoQualityStatus.textContent =
        `Auto: ${this.getGraphicsQualityLabel(tier)} — ${fps.toFixed(1)} FPS average.`;
    }
  }

  public reportAutoQualityLimitReached(
    tier: AutoQualityTier,
    fps: number
  ): void {
    if (this.graphicsQuality !== 'auto' || tier !== this.activeAutoTier) return;

    this.autoQualityStatus.textContent =
      `Auto: Low — ${fps.toFixed(1)} FPS; minimum quality reached.`;
  }

  private applyGraphicsQualityProfile(
    quality: Exclude<GraphicsQuality, 'auto'>
  ): void {
    const profile = GRAPHICS_QUALITY_SETTINGS[quality];
    this.setCloudDensity(profile.cloudDensity);
    this.setSystemLabelDensity(profile.systemLabelDensity);
  }

  private getGraphicsQualityLabel(tier: AutoQualityTier): string {
    return tier[0].toUpperCase() + tier.slice(1);
  }

  private setSystemLabelDensity(density: SystemLabelDensity): void {
    if (this.systemLabelDensity === density) return;
    this.systemLabelDensity = density;
    for (const [buttonDensity, button] of this.systemLabelDensityButtons) {
      const isActive = buttonDensity === density;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    }
    this.callbacks.onSystemLabelDensityChange(density);
  }

  private clearGraphicsQualitySelection(): void {
    if (this.graphicsQuality === null) return;
    this.graphicsQuality = null;
    for (const button of this.graphicsQualityButtons.values()) {
      button.classList.remove('active');
      button.setAttribute('aria-pressed', 'false');
    }
    this.autoQualityStatus.classList.add('hidden');
    this.callbacks.onGraphicsQualityChange(null);
  }

  private setMapLabelSize(size: MapLabelSize): void {
    if (this.mapLabelSize === size) return;
    this.mapLabelSize = size;
    for (const [buttonSize, button] of this.mapLabelSizeButtons) {
      const isActive = buttonSize === size;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    }
    this.callbacks.onMapLabelSizeChange(size);
  }

  public setEnd(starId: string): void {
    this.endSelect.value = starId;
    this.recompute();
  }

  public toggleSectorFilter(sectorId: string): void {
    this.setViewMode('sector', false);
    this.toggleLegendEntry(this.selectedSectors, sectorId);
  }

  public toggleFactionFilter(faction: string): void {
    this.setViewMode('faction', false);
    this.toggleLegendEntry(this.selectedFactions, faction);
  }

  public clearRoute(): void {
    this.searchGeneration++;
    this.calculatingEl.classList.add('hidden');
    this.startSelect.value = '';
    this.endSelect.value = '';
    this.waypointSelect.value = '';
    this.selectedRouteIndex = null;
    this.currentRoutes = [];
    this.summaryEl.textContent = 'Select a start and destination system.';
    this.routeListEl.replaceChildren();
    this.callbacks.onRouteSelect(null);
    this.callbacks.onRoutesChanged({
      routes: [],
      minHops: null,
      truncated: false,
    });
  }

  private setUnit(unit: DistanceUnit): void {
    if (this.unit === unit) return;
    this.unit = unit;
    for (const [buttonUnit, button] of this.unitButtons) {
      const isActive = buttonUnit === unit;
      button.classList.toggle('active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    }
    this.rangeUnitLabel.textContent = this.unit;
    this.callbacks.onUnitChange(this.unit);
    this.recompute();
  }

  private async recompute(): Promise<void> {
    const searchGeneration = ++this.searchGeneration;
    const startId = this.startSelect.value;
    const endId = this.endSelect.value;

    this.selectedRouteIndex = null;
    this.callbacks.onRouteSelect(null);

    if (!startId || !endId) {
      this.calculatingEl.classList.add('hidden');
      this.currentRoutes = [];
      this.summaryEl.textContent = 'Select a start and destination system.';
      this.routeListEl.replaceChildren();
      this.callbacks.onRoutesChanged({
        routes: [],
        minHops: null,
        truncated: false,
      });
      return;
    }

    const rawRange = Number(this.maxRangeInput.value);
    const maxHopDistance =
      this.maxRangeInput.value.trim() !== '' &&
      Number.isFinite(rawRange) &&
      rawRange > 0
        ? toParsecs(rawRange, this.unit)
        : undefined;

    const options = {
      extraHops: Number(this.extraHopsSelect.value),
      maxRoutes: 50,
      maxSearchSteps: this.getMaxSearchSteps(),
      maxHopDistance,
      excludedSecurityLevels: new Set(
        Array.from(this.securityFilterButtons)
          .filter(([, button]) => button.classList.contains('active'))
          .map(([security]) => security)
      ),
      requiredWaypointId: this.waypointSelect.value || undefined,
    };

    this.calculatingEl.classList.remove('hidden');
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => resolve());
      });
    });

    if (searchGeneration !== this.searchGeneration) return;

    try {
      const response = findAllRoutes(this.graph, startId, endId, options);
      this.currentRoutes = response.routes;
      this.renderRoutes(response);
      this.callbacks.onRoutesChanged(response);
    } finally {
      if (searchGeneration === this.searchGeneration) {
        this.calculatingEl.classList.add('hidden');
      }
    }
  }

  private getMaxSearchSteps(): number {
    const value = this.maxSearchStepsInput.valueAsNumber;
    return Number.isFinite(value) && value >= 1
      ? Math.floor(value)
      : DEFAULT_MAX_SEARCH_STEPS;
  }

  private renderRoutes(response: RouteSearchResponse): void {
    this.routeListEl.replaceChildren();

    if (response.minHops === null || response.routes.length === 0) {
      this.summaryEl.textContent = response.truncated
        ? 'Search limit reached; route results may be incomplete.'
        : 'No route available under current filters.';
      return;
    }

    const countText = `${response.routes.length}${response.truncated ? '+' : ''} route${response.routes.length === 1 ? '' : 's'}`;
    this.summaryEl.textContent = `${countText} • min ${response.minHops} jump${response.minHops === 1 ? '' : 's'}`;

    response.routes.forEach((route, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'route-item';

      const top = document.createElement('div');
      top.className = 'route-item-top';

      const meta = document.createElement('span');
      meta.className = 'route-meta';
      meta.textContent = `${route.hops} jump${route.hops === 1 ? '' : 's'} • ${formatDistance(route.totalDistParsecs, this.unit)}`;
      top.appendChild(meta);

      if (route.hasHazard) {
        const warn = document.createElement('span');
        warn.className = 'jump-tag jump-hazard';
        warn.textContent = 'Hazard';
        top.appendChild(warn);
      }

      const path = document.createElement('div');
      path.className = 'route-path';
      route.starIds.forEach((id, systemIndex) => {
        if (systemIndex > 0) {
          const separator = document.createElement('span');
          separator.className = 'route-path-separator';
          separator.textContent = ' → ';
          path.appendChild(separator);
        }

        const star = this.graph.starsById.get(id);
        const systemName = document.createElement('span');
        systemName.className = 'route-system-name';
        if (star) {
          systemName.classList.add(ROUTE_SECURITY_CLASSES[star.security]);
        }
        systemName.textContent = star?.displayName ?? id;
        path.appendChild(systemName);
      });

      item.append(top, path);

      item.addEventListener('mouseenter', () => {
        this.callbacks.onRouteHover(route);
      });

      item.addEventListener('mouseleave', () => {
        const pinned =
          this.selectedRouteIndex !== null
            ? this.currentRoutes[this.selectedRouteIndex] ?? null
            : null;
        this.callbacks.onRouteHover(pinned);
      });

      item.addEventListener('click', () => {
        if (this.selectedRouteIndex === index) {
          this.selectedRouteIndex = null;
          item.classList.remove('selected');
          this.callbacks.onRouteSelect(null);
        } else {
          this.selectedRouteIndex = index;
          for (const child of this.routeListEl.children) {
            child.classList.remove('selected');
          }
          item.classList.add('selected');
          this.callbacks.onRouteSelect(route);
        }
      });

      this.routeListEl.appendChild(item);
    });
  }

  private makeStarSelect(
    stars: StarNode[],
    placeholder: string
  ): HTMLSelectElement {
    const select = document.createElement('select');
    select.className = 'input-control';

    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = placeholder;
    select.appendChild(emptyOpt);

    for (const star of stars) {
      const opt = document.createElement('option');
      opt.value = star.id;
      opt.textContent = star.lore
        ? `★ ${star.displayName}`
        : star.displayName;
      select.appendChild(opt);
    }

    return select;
  }

  private makeField(labelText: string, control: HTMLElement): HTMLLabelElement {
    const label = document.createElement('label');
    label.className = 'field';
    const span = document.createElement('span');
    span.className = 'field-label';
    span.textContent = labelText;
    label.append(span, control);
    return label;
  }

  private makeSectionHeading(
    title: string,
    content: HTMLElement,
    initiallyExpanded = true
  ): HTMLDivElement {
    const heading = document.createElement('div');
    heading.className = 'planner-section-heading';

    const label = document.createElement('div');
    label.className = 'section-label';
    label.textContent = title;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'section-collapse-btn';
    button.setAttribute('aria-controls', content.id);

    const updateButton = (expanded: boolean) => {
      content.classList.toggle('hidden', !expanded);
      button.textContent = expanded ? '−' : '+';
      button.setAttribute('aria-expanded', String(expanded));
      const action = expanded ? 'Collapse' : 'Expand';
      button.setAttribute('aria-label', `${action} ${title} section`);
      button.title = `${action} ${title}`;
    };

    button.addEventListener('click', () => {
      updateButton(button.getAttribute('aria-expanded') !== 'true');
    });
    updateButton(initiallyExpanded);

    heading.append(label, button);
    return heading;
  }

  private buildModeSelector(): HTMLDivElement {
    const bar = document.createElement('div');
    bar.className = 'mode-segmented';

    const modes: Array<{ id: ViewColorMode; label: string }> = [
      { id: 'spectral', label: 'Spectral' },
      { id: 'sector', label: 'Sectors' },
      { id: 'faction', label: 'Factions' },
      { id: 'security', label: 'Security' },
    ];

    for (const m of modes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mode-btn ${m.id === this.viewMode ? 'active' : ''}`;
      btn.textContent = m.label;
      btn.addEventListener('click', () => this.setViewMode(m.id));
      this.modeButtons.set(m.id, btn);
      bar.appendChild(btn);
    }

    return bar;
  }

  private setViewMode(mode: ViewColorMode, emit = true): void {
    this.viewMode = mode;
    for (const [buttonMode, button] of this.modeButtons) {
      button.classList.toggle('active', buttonMode === mode);
    }
    this.sectorLegendEl.classList.toggle('hidden', mode !== 'sector');
    this.factionLegendEl.classList.toggle('hidden', mode !== 'faction');
    this.securityLegendEl.classList.toggle('hidden', mode !== 'security');
    if (emit) this.emitViewMode();
  }

  private emitViewMode(): void {
    const activeSet =
      this.viewMode === 'sector'
        ? this.selectedSectors
        : this.viewMode === 'faction'
          ? this.selectedFactions
          : this.viewMode === 'security'
            ? this.selectedSecurityLevels
            : null;
    this.callbacks.onViewModeChange(
      this.viewMode,
      activeSet && activeSet.size > 0 ? new Set(activeSet) : null
    );
  }

  private buildLegend(
    entries: Array<{ key: string; name: string; color: string; count: number }>,
    selectedSet: Set<string>,
    emptyMessage: string
  ): HTMLDivElement {
    const legend = document.createElement('div');
    legend.className = 'faction-legend hidden';

    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'legend-empty';
      empty.textContent = emptyMessage;
      legend.appendChild(empty);
      return legend;
    }

    const itemButtons = new Map<string, HTMLButtonElement>();

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'legend-item legend-all selected';
    allBtn.textContent = 'All';

    this.legendControls.set(selectedSet, { allButton: allBtn, itemButtons });

    allBtn.addEventListener('click', () => {
      selectedSet.clear();
      this.syncLegendStyles(selectedSet);
      this.emitViewMode();
    });
    legend.appendChild(allBtn);

    for (const entry of entries) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'legend-item';
      item.dataset.legendKey = entry.key;

      const swatch = document.createElement('span');
      swatch.className = 'legend-swatch';
      swatch.style.backgroundColor = entry.color;

      const name = document.createElement('span');
      name.className = 'legend-name';
      name.textContent = entry.name;

      const count = document.createElement('span');
      count.className = 'legend-count';
      count.textContent = String(entry.count);

      item.append(swatch, name, count);

      item.addEventListener('click', () =>
        this.toggleLegendEntry(selectedSet, entry.key)
      );

      itemButtons.set(entry.key, item);
      legend.appendChild(item);
    }

    return legend;
  }

  private toggleLegendEntry(selectedSet: Set<string>, key: string): void {
    if (selectedSet.has(key)) {
      selectedSet.delete(key);
    } else {
      selectedSet.add(key);
    }
    this.syncLegendStyles(selectedSet);
    this.emitViewMode();
  }

  private syncLegendStyles(selectedSet: Set<string>): void {
    const controls = this.legendControls.get(selectedSet);
    if (!controls) return;

    const hasSelection = selectedSet.size > 0;
    controls.allButton.classList.toggle('selected', !hasSelection);
    controls.allButton.classList.toggle('dimmed', hasSelection);
    for (const [key, button] of controls.itemButtons) {
      const isSelected = selectedSet.has(key);
      button.classList.toggle('selected', isSelected);
      button.classList.toggle('dimmed', hasSelection && !isSelected);
    }
  }

  private makeToggleChip(
    label: string,
    initial: boolean,
    onChange: (active: boolean) => void
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn ${initial ? 'active' : ''}`;
    btn.textContent = label;
    btn.setAttribute('aria-pressed', String(initial));
    btn.addEventListener('click', () => {
      const active = btn.getAttribute('aria-pressed') !== 'true';
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      onChange(active);
    });
    return btn;
  }
}

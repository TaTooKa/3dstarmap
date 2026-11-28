import { findAllRoutes } from '../logic/RouteFinder';
import type {
  RouteResult,
  RouteSearchResponse,
  StarNode,
  StarSectorGraph,
} from '../logic/types';
import { formatDistance, toParsecs, type DistanceUnit } from './units';

export interface RoutePlannerCallbacks {
  onRoutesChanged: (response: RouteSearchResponse) => void;
  onRouteHover: (route: RouteResult | null) => void;
  onRouteSelect: (route: RouteResult | null) => void;
  onUnitChange: (unit: DistanceUnit) => void;
  onToggleGrid: (visible: boolean) => void;
  onToggleDropLines: (visible: boolean) => void;
  onToggleFactions: (enabled: boolean) => void;
}

/**
 * Left-hand navigation HUD: Start/End selectors, waypoint/hazard/range filters,
 * pc/ly unit toggle, grid/drop-line toggles, and interactive route list.
 */
export class RoutePlannerUI {
  private readonly el: HTMLElement;
  private readonly graph: StarSectorGraph;
  private readonly callbacks: RoutePlannerCallbacks;

  private readonly startSelect: HTMLSelectElement;
  private readonly endSelect: HTMLSelectElement;
  private readonly waypointSelect: HTMLSelectElement;
  private readonly maxRangeInput: HTMLInputElement;
  private readonly rangeUnitLabel: HTMLSpanElement;
  private readonly extraHopsSelect: HTMLSelectElement;
  private readonly avoidHazardsCheck: HTMLInputElement;
  private readonly unitBtn: HTMLButtonElement;
  private readonly summaryEl: HTMLDivElement;
  private readonly routeListEl: HTMLDivElement;
  private readonly factionLegendEl: HTMLDivElement;

  private unit: DistanceUnit = 'ly';
  private selectedRouteIndex: number | null = null;
  private currentRoutes: RouteResult[] = [];

  constructor(
    container: HTMLElement,
    graph: StarSectorGraph,
    callbacks: RoutePlannerCallbacks
  ) {
    this.graph = graph;
    this.callbacks = callbacks;

    this.el = document.createElement('aside');
    this.el.className = 'hud-panel route-planner';
    container.appendChild(this.el);

    // Header + quick toggles
    const header = document.createElement('div');
    header.className = 'panel-header';

    const title = document.createElement('h1');
    title.className = 'panel-title';
    title.textContent = 'Sector Navigation';

    const toggles = document.createElement('div');
    toggles.className = 'header-toggles';

    this.unitBtn = document.createElement('button');
    this.unitBtn.type = 'button';
    this.unitBtn.className = 'chip-btn active';
    this.unitBtn.textContent = 'ly';
    this.unitBtn.title = 'Toggle light-years / parsecs';
    this.unitBtn.addEventListener('click', () => this.toggleUnit());

    const gridBtn = this.makeToggleChip('Grid', true, (v) =>
      this.callbacks.onToggleGrid(v)
    );
    const dropsBtn = this.makeToggleChip('Drops', true, (v) =>
      this.callbacks.onToggleDropLines(v)
    );
    const factionsBtn = this.makeToggleChip('Factions', false, (v) => {
      this.factionLegendEl.classList.toggle('hidden', !v);
      this.callbacks.onToggleFactions(v);
    });

    toggles.append(this.unitBtn, gridBtn, dropsBtn, factionsBtn);
    header.append(title, toggles);
    this.el.appendChild(header);

    this.factionLegendEl = this.buildFactionLegend();
    this.el.appendChild(this.factionLegendEl);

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
    endpoints.append(
      this.makeField('Start System', this.startSelect),
      this.makeField('Destination', this.endSelect)
    );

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
    endpoints.appendChild(endpointBtns);
    this.el.appendChild(endpoints);

    // Filters
    const filters = document.createElement('div');
    filters.className = 'planner-section filters-grid';

    filters.appendChild(this.makeField('Waypoint', this.waypointSelect));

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
    filters.appendChild(this.makeField('Max Hop Range', rangeWrap));

    this.extraHopsSelect = document.createElement('select');
    this.extraHopsSelect.className = 'input-control';
    for (const val of [0, 1, 2, 3]) {
      const opt = document.createElement('option');
      opt.value = String(val);
      opt.textContent = val === 0 ? 'Shortest only (+0)' : `Up to +${val} hops`;
      if (val === 2) opt.selected = true;
      this.extraHopsSelect.appendChild(opt);
    }
    filters.appendChild(this.makeField('Detour Allowance', this.extraHopsSelect));

    const hazardLabel = document.createElement('label');
    hazardLabel.className = 'checkbox-row';
    this.avoidHazardsCheck = document.createElement('input');
    this.avoidHazardsCheck.type = 'checkbox';
    hazardLabel.append(
      this.avoidHazardsCheck,
      document.createTextNode('Avoid hazardous lanes')
    );
    filters.appendChild(hazardLabel);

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
      this.avoidHazardsCheck,
    ]) {
      control.addEventListener('change', () => this.recompute());
    }
    this.maxRangeInput.addEventListener('input', () => this.recompute());
  }

  public setStart(starId: string): void {
    this.startSelect.value = starId;
    this.recompute();
  }

  public setEnd(starId: string): void {
    this.endSelect.value = starId;
    this.recompute();
  }

  public clearRoute(): void {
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

  private toggleUnit(): void {
    this.unit = this.unit === 'ly' ? 'pc' : 'ly';
    this.unitBtn.textContent = this.unit;
    this.rangeUnitLabel.textContent = this.unit;
    this.callbacks.onUnitChange(this.unit);
    this.recompute();
  }

  private recompute(): void {
    const startId = this.startSelect.value;
    const endId = this.endSelect.value;

    this.selectedRouteIndex = null;
    this.callbacks.onRouteSelect(null);

    if (!startId || !endId) {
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

    const response = findAllRoutes(this.graph, startId, endId, {
      extraHops: Number(this.extraHopsSelect.value),
      maxRoutes: 50,
      maxHopDistance,
      avoidHazards: this.avoidHazardsCheck.checked,
      requiredWaypointId: this.waypointSelect.value || undefined,
    });

    this.currentRoutes = response.routes;
    this.renderRoutes(response);
    this.callbacks.onRoutesChanged(response);
  }

  private renderRoutes(response: RouteSearchResponse): void {
    this.routeListEl.replaceChildren();

    if (response.minHops === null || response.routes.length === 0) {
      this.summaryEl.textContent =
        'No route available under current filters.';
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
      path.textContent = route.starIds
        .map((id) => this.graph.starsById.get(id)?.displayName ?? id)
        .join(' → ');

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

  private buildFactionLegend(): HTMLDivElement {
    const legend = document.createElement('div');
    legend.className = 'faction-legend hidden';

    if (this.graph.factions.size === 0) {
      const empty = document.createElement('div');
      empty.className = 'legend-empty';
      empty.textContent = 'No factions defined in campaign-lore.json.';
      legend.appendChild(empty);
      return legend;
    }

    for (const faction of this.graph.factions.values()) {
      const item = document.createElement('div');
      item.className = 'legend-item';

      const swatch = document.createElement('span');
      swatch.className = 'legend-swatch';
      swatch.style.backgroundColor = faction.color;

      const name = document.createElement('span');
      name.className = 'legend-name';
      name.textContent = faction.name;

      const count = document.createElement('span');
      count.className = 'legend-count';
      count.textContent = String(faction.starCount);

      item.append(swatch, name, count);
      legend.appendChild(item);
    }

    return legend;
  }

  private makeToggleChip(
    label: string,
    initial: boolean,
    onChange: (active: boolean) => void
  ): HTMLButtonElement {
    let active = initial;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn ${active ? 'active' : ''}`;
    btn.textContent = label;
    btn.addEventListener('click', () => {
      active = !active;
      btn.classList.toggle('active', active);
      onChange(active);
    });
    return btn;
  }
}

import type { StarNode, StarSectorGraph } from '../logic/types';
import { addPanelMinimizeControl } from './PanelControls';
import { findStarSearchMatches } from './starSearch';
import { formatDistance, type DistanceUnit } from './units';

export interface SystemInspectorCallbacks {
  onSetStart: (starId: string) => void;
  onSetEnd: (starId: string) => void;
  onToggleSector: (sectorId: string) => void;
  onToggleFaction: (faction: string) => void;
  onSelectStar: (star: StarNode) => void;
}

/**
 * Right-hand sidebar displaying astronomical stats, campaign lore,
 * connected jump lanes, and quick route-endpoint actions for a selected star.
 */
export class SystemInspector {
  private readonly el: HTMLElement;
  private readonly graph: StarSectorGraph;
  private readonly stars: StarNode[];
  private readonly callbacks: SystemInspectorCallbacks;
  private selectedStar: StarNode | null = null;
  private unit: DistanceUnit = 'ly';

  constructor(
    container: HTMLElement,
    graph: StarSectorGraph,
    callbacks: SystemInspectorCallbacks
  ) {
    this.graph = graph;
    this.stars = Array.from(graph.starsById.values());
    this.callbacks = callbacks;

    this.el = document.createElement('aside');
    this.el.className = 'hud-panel system-inspector panel-minimized';
    container.appendChild(this.el);
    this.render(null);
  }

  public setUnit(unit: DistanceUnit): void {
    this.unit = unit;
    if (this.selectedStar) {
      this.render(this.selectedStar);
    }
  }

  public setStar(star: StarNode | null): void {
    this.selectedStar = star;
    this.render(star);
  }

  private render(star: StarNode | null): void {
    this.el.replaceChildren();

    const panelHeader = document.createElement('div');
    panelHeader.className = 'panel-header';
    const panelTitle = document.createElement('h1');
    panelTitle.className = 'panel-title';
    panelTitle.textContent = 'Star System Info';
    panelHeader.appendChild(panelTitle);
    addPanelMinimizeControl(
      this.el,
      panelHeader,
      'Star System Info',
      '/icons/magnifying-glass.svg'
    );
    this.el.appendChild(panelHeader);

    this.el.appendChild(this.createSearchSection(star));

    if (!star) return;

    const selectedSection = document.createElement('section');
    selectedSection.className = 'inspector-selected-section';
    const selectedTitle = document.createElement('div');
    selectedTitle.className = 'section-label';
    selectedTitle.textContent = 'SELECTED STAR SYSTEM';
    selectedSection.appendChild(selectedTitle);
    this.el.appendChild(selectedSection);

    const header = document.createElement('div');
    header.className = 'panel-header';

    const titleWrap = document.createElement('div');
    const title = document.createElement('h2');
    title.className = 'panel-title';
    title.textContent = star.displayName;

    const sub = document.createElement('div');
    sub.className = 'panel-subtitle';
    sub.textContent =
      star.displayName !== star.name
        ? `${star.name} • HYG #${star.id}`
        : `HYG #${star.id}`;

    titleWrap.append(title, sub);

    header.appendChild(titleWrap);
    selectedSection.appendChild(header);

    // Quick route actions
    const actions = document.createElement('div');
    actions.className = 'inspector-actions';

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'btn btn-secondary';
    startBtn.textContent = 'Set as Start';
    startBtn.addEventListener('click', () => this.callbacks.onSetStart(star.id));

    const endBtn = document.createElement('button');
    endBtn.type = 'button';
    endBtn.className = 'btn btn-primary';
    endBtn.textContent = 'Set as Destination';
    endBtn.addEventListener('click', () => this.callbacks.onSetEnd(star.id));

    actions.append(startBtn, endBtn);
    selectedSection.appendChild(actions);

    // Astronomical stats
    const distSol = Math.hypot(star.x, star.y, star.z);
    const stats = document.createElement('div');
    stats.className = 'stat-grid';
    stats.append(
      this.makeStat('Spectral', star.spect),
      this.makeStat('Security', star.security),
      this.makeStat('Dist (Sol)', formatDistance(distSol, this.unit)),
      this.makeStat('App. Mag', star.mag !== null ? String(star.mag) : '—'),
      this.makeStat(
        'Coords (pc)',
        `${star.x.toFixed(2)}, ${star.y.toFixed(2)}, ${star.z.toFixed(2)}`
      )
    );
    if (star.sectorName) {
      const sectorId = star.sectorId;
      stats.appendChild(
        this.makeStat(
          'Sector',
          star.sectorName,
          sectorId ? () => this.callbacks.onToggleSector(sectorId) : undefined
        )
      );
    }
    selectedSection.appendChild(stats);

    // Campaign lore / faction section
    if (star.lore || star.faction) {
      const loreBox = document.createElement('div');
      loreBox.className = 'lore-box';

      if (star.faction || star.lore?.techLevel) {
        const badges = document.createElement('div');
        badges.className = 'badge-row';
        const faction = star.faction;
        if (faction) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'badge badge-faction badge-button';
          b.title = 'Toggle faction filter';
          b.addEventListener('click', () =>
            this.callbacks.onToggleFaction(faction)
          );
          b.textContent = faction;
          if (star.factionColor) {
            b.style.borderLeft = `3px solid ${star.factionColor}`;
          }
          badges.appendChild(b);
        }
        if (star.lore?.techLevel) {
          const b = document.createElement('span');
          b.className = 'badge badge-tl';
          b.textContent = star.lore.techLevel;
          badges.appendChild(b);
        }
        loreBox.appendChild(badges);
      }

      if (star.lore?.planets && star.lore.planets.length > 0) {
        const planets = document.createElement('div');
        planets.className = 'lore-field';
        const label = document.createElement('strong');
        label.textContent = 'Worlds: ';
        planets.append(label, document.createTextNode(star.lore.planets.join(', ')));
        loreBox.appendChild(planets);
      }

      if (star.lore?.notes) {
        const notes = document.createElement('p');
        notes.className = 'lore-notes';
        notes.textContent = star.lore.notes;
        loreBox.appendChild(notes);
      }

      selectedSection.appendChild(loreBox);
    }

    // Connected jump lanes
    const neighbors = [...(this.graph.adjacency.get(star.id) ?? [])].sort(
      (a, b) => a.edge.dist - b.edge.dist
    );

    const linksHeader = document.createElement('div');
    linksHeader.className = 'section-label';
    linksHeader.textContent = `Jump Connections (${neighbors.length})`;
    selectedSection.appendChild(linksHeader);

    const list = document.createElement('ul');
    list.className = 'neighbor-list';

    for (const { to, edge } of neighbors) {
      const target = this.graph.starsById.get(to);
      if (!target) continue;

      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'neighbor-item';
      btn.addEventListener('click', () => this.callbacks.onSelectStar(target));

      const nameSpan = document.createElement('span');
      nameSpan.className = 'neighbor-name';
      nameSpan.textContent = edge.label
        ? `${target.displayName} (${edge.label})`
        : target.displayName;

      const rightSpan = document.createElement('span');
      rightSpan.className = 'neighbor-meta';
      if (edge.type !== 'standard') {
        const tag = document.createElement('span');
        tag.className = `jump-tag jump-${edge.type}`;
        tag.textContent = edge.type;
        rightSpan.appendChild(tag);
      }
      const distSpan = document.createElement('span');
      distSpan.textContent = formatDistance(edge.dist, this.unit);
      rightSpan.appendChild(distSpan);

      btn.append(nameSpan, rightSpan);
      li.appendChild(btn);
      list.appendChild(li);
    }

    selectedSection.appendChild(list);
  }

  private createSearchSection(selectedStar: StarNode | null): HTMLElement {
    const section = document.createElement('section');
    const title = document.createElement('div');
    title.className = 'section-label';
    title.textContent = 'SEARCH';

    const search = document.createElement('div');
    search.className = 'system-search';

    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'input-control';
    input.placeholder = 'Search by name or HYG ID';
    input.setAttribute('aria-label', 'Search star systems');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.value = selectedStar?.displayName ?? '';

    const results = document.createElement('div');
    results.className = 'system-search-results';
    results.hidden = true;

    const options = document.createElement('div');
    options.className = 'system-search-options';
    options.id = 'system-search-options';
    options.setAttribute('role', 'listbox');
    input.setAttribute('aria-controls', options.id);

    const emptyMessage = document.createElement('div');
    emptyMessage.className = 'system-search-empty';
    emptyMessage.setAttribute('role', 'status');
    emptyMessage.textContent = 'No matching systems.';
    emptyMessage.hidden = true;
    results.append(options, emptyMessage);
    search.append(input, results);
    section.append(title, search);

    let matches: StarNode[] = [];
    let optionButtons: HTMLButtonElement[] = [];
    let activeIndex = -1;

    const closeResults = () => {
      matches = [];
      optionButtons = [];
      activeIndex = -1;
      results.hidden = true;
      options.replaceChildren();
      options.hidden = false;
      emptyMessage.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    };

    const updateActiveOption = () => {
      optionButtons.forEach((button, index) => {
        button.setAttribute('aria-selected', String(index === activeIndex));
      });
      if (activeIndex >= 0) {
        input.setAttribute(
          'aria-activedescendant',
          optionButtons[activeIndex].id
        );
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    };

    const selectStar = (star: StarNode) => {
      input.value = star.displayName;
      closeResults();
      this.callbacks.onSelectStar(star);
      const currentInput = this.el.querySelector<HTMLInputElement>(
        '.system-search input'
      );
      currentInput?.focus();
      currentInput?.select();
    };

    const updateResults = () => {
      const query = input.value.trim();
      if (!query) {
        closeResults();
        return;
      }

      matches = findStarSearchMatches(this.stars, query);
      activeIndex = -1;
      options.replaceChildren();
      optionButtons = [];
      results.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      emptyMessage.hidden = matches.length > 0;
      options.hidden = matches.length === 0;

      matches.forEach((star, index) => {
        const option = document.createElement('button');
        option.type = 'button';
        option.className = 'system-search-option';
        option.id = `system-search-option-${star.id}`;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');

        const name = document.createElement('span');
        name.className = 'system-search-option-name';
        name.textContent = star.displayName;

        const details = document.createElement('span');
        details.className = 'system-search-option-details';
        details.textContent =
          star.displayName !== star.name
            ? `${star.name} • HYG #${star.id}`
            : `HYG #${star.id}`;

        option.append(name, details);
        option.addEventListener('mousedown', (event) => event.preventDefault());
        option.addEventListener('click', () => selectStar(star));
        options.appendChild(option);
        optionButtons[index] = option;
      });
    };

    input.addEventListener('input', updateResults);
    input.addEventListener('keydown', (event) => {
      if (matches.length > 0 && event.key === 'ArrowDown') {
        event.preventDefault();
        activeIndex = (activeIndex + 1) % matches.length;
        updateActiveOption();
      } else if (matches.length > 0 && event.key === 'ArrowUp') {
        event.preventDefault();
        activeIndex =
          activeIndex <= 0 ? matches.length - 1 : activeIndex - 1;
        updateActiveOption();
      } else if (event.key === 'Enter' && matches.length > 0) {
        event.preventDefault();
        selectStar(matches[activeIndex >= 0 ? activeIndex : 0]);
      } else if (event.key === 'Escape' && !results.hidden) {
        closeResults();
      }
    });
    input.addEventListener('blur', () => {
      window.setTimeout(closeResults, 150);
    });

    return section;
  }

  private makeStat(
    label: string,
    value: string,
    onClick?: () => void
  ): HTMLDivElement {
    const cell = document.createElement('div');
    cell.className = 'stat-cell';
    const k = document.createElement('div');
    k.className = 'stat-label';
    k.textContent = label;
    let v: HTMLDivElement | HTMLButtonElement;
    if (onClick) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'stat-value inspector-filter-button';
      button.title = `Toggle ${label.toLowerCase()} filter`;
      button.addEventListener('click', onClick);
      v = button;
    } else {
      v = document.createElement('div');
      v.className = 'stat-value';
    }
    v.textContent = value;
    cell.append(k, v);
    return cell;
  }
}

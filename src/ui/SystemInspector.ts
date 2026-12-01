import type { StarNode, StarSectorGraph } from '../logic/types';
import { addPanelMinimizeControl } from './PanelControls';
import { formatDistance, type DistanceUnit } from './units';

export interface SystemInspectorCallbacks {
  onSetStart: (starId: string) => void;
  onSetEnd: (starId: string) => void;
  onToggleSector: (sectorId: string) => void;
  onToggleFaction: (faction: string) => void;
  onSelectNeighbor: (star: StarNode) => void;
}

/**
 * Right-hand sidebar displaying astronomical stats, campaign lore,
 * connected jump lanes, and quick route-endpoint actions for a selected star.
 */
export class SystemInspector {
  private readonly el: HTMLElement;
  private readonly graph: StarSectorGraph;
  private readonly callbacks: SystemInspectorCallbacks;
  private selectedStar: StarNode | null = null;
  private unit: DistanceUnit = 'ly';

  constructor(
    container: HTMLElement,
    graph: StarSectorGraph,
    callbacks: SystemInspectorCallbacks
  ) {
    this.graph = graph;
    this.callbacks = callbacks;

    this.el = document.createElement('aside');
    this.el.className = 'hud-panel system-inspector';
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
    addPanelMinimizeControl(this.el, panelHeader, 'Star System Info', 'I');
    this.el.appendChild(panelHeader);

    const searchSection = document.createElement('section');
    const searchTitle = document.createElement('div');
    searchTitle.className = 'section-label';
    searchTitle.textContent = 'SEARCH';
    searchSection.appendChild(searchTitle);
    this.el.appendChild(searchSection);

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
      btn.addEventListener('click', () => this.callbacks.onSelectNeighbor(target));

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

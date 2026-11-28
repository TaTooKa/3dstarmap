import type { StarNode } from '../logic/types';
import { formatDistance, type DistanceUnit } from './units';

/**
 * Floating cursor-following label showing star name, spectral class,
 * optional faction, and distance from Sol.
 */
export class Tooltip {
  private readonly el: HTMLDivElement;
  private unit: DistanceUnit = 'ly';
  private currentStar: StarNode | null = null;

  constructor(container: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'star-tooltip hidden';
    container.appendChild(this.el);
  }

  public setUnit(unit: DistanceUnit): void {
    this.unit = unit;
    if (this.currentStar) {
      this.renderContent(this.currentStar);
    }
  }

  public show(star: StarNode | null, screenPos: { x: number; y: number }): void {
    this.currentStar = star;
    if (!star) {
      this.el.classList.add('hidden');
      return;
    }

    this.renderContent(star);
    this.el.classList.remove('hidden');

    const pad = 14;
    const rect = this.el.getBoundingClientRect();
    let left = screenPos.x + pad;
    let top = screenPos.y + pad;

    if (left + rect.width > window.innerWidth - 8) {
      left = screenPos.x - rect.width - pad;
    }
    if (top + rect.height > window.innerHeight - 8) {
      top = screenPos.y - rect.height - pad;
    }

    this.el.style.left = `${Math.max(8, left)}px`;
    this.el.style.top = `${Math.max(8, top)}px`;
  }

  private renderContent(star: StarNode): void {
    const distFromSol = Math.hypot(star.x, star.y, star.z);
    this.el.replaceChildren();

    const title = document.createElement('div');
    title.className = 'tooltip-title';
    title.textContent = star.displayName;

    const meta = document.createElement('div');
    meta.className = 'tooltip-meta';
    meta.textContent = `${star.spect} • ${formatDistance(distFromSol, this.unit)} from Sol`;

    this.el.append(title, meta);

    if (star.sectorName || star.faction) {
      const sub = document.createElement('div');
      sub.className = 'tooltip-faction';
      sub.textContent = [star.sectorName, star.faction]
        .filter(Boolean)
        .join(' • ');
      this.el.appendChild(sub);
    }
  }
}

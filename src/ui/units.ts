import { PARSECS_TO_LY } from '../logic/types';

export type DistanceUnit = 'pc' | 'ly';

export function toDisplayDistance(parsecs: number, unit: DistanceUnit): number {
  return unit === 'ly' ? parsecs * PARSECS_TO_LY : parsecs;
}

export function toParsecs(value: number, unit: DistanceUnit): number {
  return unit === 'ly' ? value / PARSECS_TO_LY : value;
}

export function formatDistance(
  parsecs: number,
  unit: DistanceUnit,
  decimals = 2
): string {
  const val = toDisplayDistance(parsecs, unit);
  return `${val.toFixed(decimals)} ${unit}`;
}

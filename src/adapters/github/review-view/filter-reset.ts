import type { FilterDefaults } from '@diffseek/browser';
import type { FilterState } from '@diffseek/review';

export function resetTransientExclusions(
  filters: FilterState,
  defaults: FilterDefaults | undefined,
): void {
  for (const values of filters.values()) values.clear();
  for (const facet of defaults?.hidden ?? []) {
    filters.get(facet)?.add('true');
  }
}

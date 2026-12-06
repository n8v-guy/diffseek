import type {
  FilterDefaults,
  FilterDefaultState,
  RememberedFilterFacet,
} from '@diffseek/browser';
import type { LabelFacet, MenuRow } from '@diffseek/review';

import { syncAttribute } from '../sync-attribute';

export type FilterDefaultOptions = {
  facet: LabelFacet;
  value: string;
  excluded: Set<string>;
  filterDefaults?: FilterDefaults;
  onFilterDefaultChange?: (
    facet: RememberedFilterFacet,
    state: FilterDefaultState,
  ) => void;
};

export function applyCheckedState(
  item: HTMLButtonElement,
  { facet, checked }: Pick<MenuRow, 'facet' | 'checked'>,
): void {
  syncAttribute(item, 'aria-checked', checked);
  if (!isRememberedFilterFacet(facet)) return;
  const current = cycleIndex(checked);
  syncAttribute(
    item,
    'title',
    cycleSteps
      .map((step, index) => `${index === current ? '●' : '○'} ${step}`)
      .join('\n'),
  );
  const name = facet === 'generated' ? 'Generated' : 'Viewed';
  const currentStep = cycleSteps.at(current) ?? cycleSteps[0];
  const nextStep =
    cycleSteps.at((current + 1) % cycleSteps.length) ?? cycleSteps[0];
  syncAttribute(
    item,
    'aria-label',
    `${name}: ${currentStep}, click for ${nextStep}`,
  );
}

export function cycleFilterDefault(options: FilterDefaultOptions): MenuRow['checked'] | null {
  const defaults = options.filterDefaults;
  if (!isRememberedFilterFacet(options.facet) || !defaults) return null;
  if (defaults.hidden.has(options.facet)) {
    defaults.hidden.delete(options.facet);
    options.excluded.delete(options.value);
    options.onFilterDefaultChange?.(options.facet, 'shown');
    return 'true';
  }
  if (options.excluded.has(options.value)) {
    defaults.hidden.add(options.facet);
    options.onFilterDefaultChange?.(options.facet, 'hidden');
    return 'mixed';
  }
  options.excluded.add(options.value);
  return 'false';
}

const cycleSteps = ['Show now', 'Hide now', 'Always hide'] as const;

function cycleIndex(checked: string): number {
  if (checked === 'false') return 1;
  if (checked === 'mixed') return 2;
  return 0;
}

function isRememberedFilterFacet(
  facet: LabelFacet,
): facet is RememberedFilterFacet {
  return facet === 'viewed' || facet === 'generated';
}

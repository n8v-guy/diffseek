import type {
  FilterDefaults,
  FilterDefaultState,
  RememberedFilterFacet,
} from '@diffseek/browser';
import type { FilterState, MenuPlan, MenuRow } from '@diffseek/review';

export type FilterMenuOptions = {
  filters: FilterState;
  filterDefaults?: FilterDefaults;
  onChange: () => void;
  onFilterDefaultChange?: (
    facet: RememberedFilterFacet,
    state: FilterDefaultState,
  ) => void;
  onAlwaysReadChange?: (enabled: boolean) => void;
  onViewed?: (viewed: boolean, paths: string[]) => void;
};

export type MenuRowModel = MenuRow &
  FilterMenuOptions & {
    excluded: Set<string>;
    onlyValues?: string[];
  };

export type MenuSectionModel = { heading?: string; all?: boolean; rows: MenuRowModel[] };

export function menuRowModels(
  plan: MenuPlan,
  options: FilterMenuOptions,
): MenuSectionModel[] {
  return plan.sections.map(({ heading, all, rows }) => {
    const facet = rows[0]?.facet;
    const excluded =
      (facet == null ? undefined : options.filters.get(facet)) ?? new Set<string>();
    if (facet != null) options.filters.set(facet, excluded);
    const onlyValues = rows.length > 1 ? rows.map((row) => row.value) : undefined;
    return {
      ...(heading !== undefined && { heading }),
      ...(all !== undefined && { all }),
      rows: rows.map((row): MenuRowModel => ({
        ...options,
        ...row,
        excluded,
        ...(onlyValues && { onlyValues }),
      })),
    };
  });
}

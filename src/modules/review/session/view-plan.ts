import type { LabelFacet } from '../classification/labels';
import { projectFacets } from '../filtering/facet-projection';
import {
  facetChoices,
  facetDefinitions,
  isFallbackFacetValue,
  matchesFacets,
} from '../filtering/facets';
import {
  emptyCountBucket,
  includeCountedFiles,
  viewedScope,
  type ViewedScope,
} from '../filtering/viewed-scope';
import type { FileRecord, FilterState } from '../model/file';
import { ReviewIndex } from '../model/review-index';

type ViewInputs = {
  files: readonly FileRecord[];
  filterablePaths: ReadonlySet<string>;
  unavailablePaths?: Iterable<string>;
  filters: FilterState;
  filterDefaults?: { hidden: ReadonlySet<string>; viewed: ReadonlySet<string> };
  generatedDefaultBusy?: boolean;
  countsSettling?: boolean;
};

export type PagePlan = {
  hiddenPaths: string[];
  visibleItems: string[];
  actions: [string, ViewedScope & { target: 'file' | 'folder' }][];
};

export type MenuRow = ViewedScope & {
  facet: LabelFacet;
  value: string;
  label: string;
  count: string;
  checked: 'true' | 'false' | 'mixed';
  autoView?: boolean;
  disabled?: boolean;
};

type MenuSection = { heading?: string; all?: boolean; rows: MenuRow[] };
export type MenuPlan = { reset: boolean; sections: MenuSection[] };
export type ViewPlan = { page: PagePlan; menu: MenuPlan };

export function planView(inputs: ViewInputs): ViewPlan {
  const { files, filters, filterablePaths, unavailablePaths = [] } = inputs;
  const hidden = new Set<string>();
  const visible = [...unavailablePaths];
  for (const file of files) {
    if (filterablePaths.has(file.path) && !matchesFacets(file.labels, filters))
      hidden.add(file.path);
    else visible.push(file.path);
  }
  const index = new ReviewIndex(files);
  const counted = new Set(files.filter(includeCountedFiles(filters)));
  const actions: PagePlan['actions'] = [];
  for (const { path, viewed } of counted) {
    actions.push([
      path,
      { counted: 1, viewedCount: Number(viewed), paths: [path], target: 'file' },
    ]);
  }
  for (const [path, bucket] of index.folderViewed((file) => counted.has(file))) {
    actions.push([path, { ...viewedScope(bucket), target: 'folder' }]);
  }
  return {
    page: {
      hiddenPaths: [...hidden],
      visibleItems: [...index.visibleItems(visible)],
      actions,
    },
    menu: planMenu(inputs, hidden),
  };
}

export function changedSurfaces(
  applied: ViewPlan | null,
  next: ViewPlan,
): { page: boolean; menu: boolean } {
  return {
    page: JSON.stringify(applied?.page) !== JSON.stringify(next.page),
    menu: JSON.stringify(applied?.menu) !== JSON.stringify(next.menu),
  };
}

export function hasTransientExclusions(
  filters: FilterState,
  defaults: ViewInputs['filterDefaults'],
): boolean {
  for (const [facet, values] of filters) {
    for (const value of values) {
      if (!(
        value === 'true' &&
        (facet === 'viewed' || facet === 'generated') &&
        defaults?.hidden.has(facet)
      )) {
        return true;
      }
    }
  }
  return false;
}

function planMenu(
  { files, filters, filterDefaults, generatedDefaultBusy, countsSettling }: ViewInputs,
  hidden: ReadonlySet<string>,
): MenuPlan {
  const facets = projectFacets(files, hidden);
  function row(facet: LabelFacet, value: string, label: string): MenuRow {
    const bucket = facets.get(facet)?.get(value);
    const remembered =
      (facet === 'viewed' || facet === 'generated') && filterDefaults?.hidden.has(facet);
    const checked = filters.get(facet)?.has(value) ? 'false' : 'true';
    return {
      ...viewedScope(bucket?.viewed ?? emptyCountBucket()),
      facet,
      value,
      label,
      count: countsSettling ? '…' : `${bucket?.visible ?? 0}/${bucket?.total ?? 0}`,
      checked: remembered ? 'mixed' : checked,
    };
  }
  const sections: MenuSection[] = [{ rows: [row('viewed', 'true', 'Viewed files')] }];
  if (facets.get('generated')?.has('true')) {
    sections.push({
      rows: [
        {
          ...row('generated', 'true', 'Generated files'),
          ...(filterDefaults && { autoView: filterDefaults.viewed.has('generated') }),
          ...(generatedDefaultBusy && { disabled: true }),
        },
      ],
    });
  }
  for (const { facet, heading, label } of facetDefinitions) {
    const excluded = filters.get(facet);
    const values = facetChoices(facet, facets.get(facet), excluded);
    const [first, second] = values;
    if (
      first === undefined ||
      (second === undefined && isFallbackFacetValue(facet, first))
    )
      continue;
    const prefix = facet === 'owners' ? sharedOwnerPrefix(values) : '';
    sections.push({
      heading,
      all: (excluded?.size ?? 0) > 0,
      rows: values.map((value) => {
        const name = label(value);
        return row(
          facet,
          value,
          name.startsWith(prefix) ? name.slice(prefix.length) : name,
        );
      }),
    });
  }
  return { reset: hasTransientExclusions(filters, filterDefaults), sections };
}

function sharedOwnerPrefix(values: string[]): string {
  const owners = values.filter((value) => value !== 'Unmapped');
  const prefix = owners[0]?.match(/^(@[^/]+\/).+$/)?.[1];
  return prefix &&
    owners.length > 1 &&
    owners.every((owner) => owner.startsWith(prefix) && owner.length > prefix.length)
    ? prefix
    : '';
}

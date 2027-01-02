import type { LabelFacet } from '../classification/labels';
import type { FileRecord, FilterState } from '../model/file';

import { matchesFacets } from './facets';

export type ViewedMark = 'empty' | 'partial' | 'filled';

export type CountBucket = {
  counted: number;
  viewed: number;
  unreadPaths: string[];
  countedPaths: string[];
};

export function emptyCountBucket(): CountBucket {
  return { counted: 0, viewed: 0, unreadPaths: [], countedPaths: [] };
}

export function addCountedFile(bucket: CountBucket, file: FileRecord): void {
  bucket.counted += 1;
  bucket.countedPaths.push(file.path);
  if (file.viewed) bucket.viewed += 1;
  else bucket.unreadPaths.push(file.path);
}

export function viewedMark(viewed: number, counted: number): ViewedMark {
  if (counted <= 0 || viewed <= 0) return 'empty';
  if (viewed >= counted) return 'filled';
  return 'partial';
}

/** Paths the click will change. Filled clears every counted file; otherwise only unread ones. */
function bucketActionPaths(bucket: CountBucket): string[] {
  return viewedMark(bucket.viewed, bucket.counted) === 'filled'
    ? bucket.countedPaths
    : bucket.unreadPaths;
}

export type ViewedScope = { counted: number; viewedCount: number; paths: string[] };

export function viewedScope(bucket: CountBucket): ViewedScope {
  return {
    counted: bucket.counted,
    viewedCount: bucket.viewed,
    paths: bucketActionPaths(bucket),
  };
}

/** Tree folders: markable files that pass every filter except Viewed's hiding. */
export function includeCountedFiles(filters: FilterState): (file: FileRecord) => boolean {
  const counted = filtersIgnoringHides(filters, ['viewed']);
  return (file) => file.capabilities.viewed && matchesFacets(file.labels, counted);
}

export function fileViewedLabel(viewed: boolean): string {
  return viewed ? 'Unmark' : 'Mark viewed';
}

const scopeViewedLabels: Record<ViewedMark, string> = {
  empty: 'Mark all viewed',
  partial: 'Mark the rest viewed',
  filled: 'Unmark all',
};

export function scopeViewedLabel(viewed: number, counted: number): string {
  return scopeViewedLabels[viewedMark(viewed, counted)];
}

export function scopeAriaPressed(
  viewed: number,
  counted: number,
): 'true' | 'false' | 'mixed' {
  const state = viewedMark(viewed, counted);
  if (state === 'filled') return 'true';
  if (state === 'partial') return 'mixed';
  return 'false';
}

function filtersIgnoringHides(
  filters: FilterState,
  facets: readonly LabelFacet[],
): FilterState {
  let next: FilterState | null = null;
  for (const facet of facets) {
    const values = (next ?? filters).get(facet);
    if (!values?.has('true')) continue;
    next ??= new Map(filters);
    const remaining = new Set(values);
    remaining.delete('true');
    next.set(facet, remaining);
  }
  return next ?? filters;
}

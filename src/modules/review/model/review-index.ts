import {
  addCountedFile,
  emptyCountBucket,
  type CountBucket,
} from '../filtering/viewed-scope';

import type { FileRecord } from './file';

export class ReviewIndex {
  private readonly entries: Map<string, { file: FileRecord; items: string[] }>;

  constructor(files: readonly FileRecord[]) {
    this.entries = new Map(
      files.map((file) => [file.path, { file, items: ancestors(file.path) }]),
    );
  }

  /**
   * One pass over files. Each counted file updates every ancestor folder.
   * The result sums files, not child-folder states.
   */
  folderViewed(include: (file: FileRecord) => boolean): Map<string, CountBucket> {
    const totals = new Map<string, CountBucket>();
    for (const { file, items } of this.entries.values()) {
      if (!include(file)) continue;
      for (const folder of items.slice(0, -1)) {
        let bucket = totals.get(folder);
        if (!bucket) {
          bucket = emptyCountBucket();
          totals.set(folder, bucket);
        }
        addCountedFile(bucket, file);
      }
    }
    return totals;
  }

  visibleItems(paths: Iterable<string>): Set<string> {
    const visible = new Set<string>();
    for (const path of paths) {
      for (const item of this.entries.get(path)?.items ?? ancestors(path))
        visible.add(item);
    }
    return visible;
  }
}

function ancestors(path: string): string[] {
  const segments = path.split('/');
  return segments.map((_, index) => segments.slice(0, index + 1).join('/'));
}

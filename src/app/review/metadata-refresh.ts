import type { RepositoryCache } from '@diffseek/browser';
import type { ReviewRef } from '@diffseek/github';
import {
  pullMetadataPaths,
  unloadedMetadataPaths,
  type MetadataFiles,
  type RepositoryMetadata,
} from '@diffseek/repository-metadata';

import type { DefaultMetadata } from '../metadata/reader';

import { sessionQuiet, type QuietClock } from './quiet-revalidate';

type ReadReview = ReviewRef & { paths: string[] };

export type MetadataReads = {
  refreshDefault: (
    review: ReadReview,
    options?: { revalidate?: boolean; cached: RepositoryCache | undefined },
  ) => Promise<DefaultMetadata>;
  readPull: (
    review: ReadReview,
    base: DefaultMetadata,
    options?: { revalidate?: boolean },
  ) => Promise<DefaultMetadata>;
};

type MetadataOptions = MetadataReads & {
  root: Document;
  review: ReviewRef;
  metadata: RepositoryMetadata;
  quietClock?: QuietClock;
  signal: AbortSignal;
  commit: (cache: RepositoryCache) => Promise<boolean>;
  changed: () => void;
  finished: () => void;
};

type MetadataRefresh = {
  readonly current: RepositoryMetadata;
  readonly settled: boolean;
  activity: () => void;
  observe: (paths: string[]) => void;
};

const emptyDefault: DefaultMetadata = {
  metadata: { codeowners: '', attributes: '' },
  cache: { files: {}, refreshedAt: 0, overlays: {} },
  changed: false,
};

export function metadataRefresh(options: MetadataOptions): MetadataRefresh {
  const { signal, review } = options;
  const aborted = () => signal.aborted;
  let metadata = options.metadata;
  let paths: string[] | undefined;
  let files: MetadataFiles = {};
  const covered = new Set<string>();
  let phase: 'idle' | 'reading' | 'settled' = 'idle';
  let quietRequested = false;
  // After the retry fails, only quiet can restart the read.
  let retried = false;
  const quiet = sessionQuiet(options.root, options.quietClock, () => {
    quietRequested = true;
    start();
  });
  signal.addEventListener('abort', () => quiet.cancel(), { once: true });

  function needsRead(next: string[]): boolean {
    return (
      unloadedMetadataPaths(files, next).length > 0 ||
      pullMetadataPaths(next).some((path) => !covered.has(path))
    );
  }

  async function readLevel(
    read: () => Promise<DefaultMetadata>,
  ): Promise<DefaultMetadata | undefined> {
    try {
      const result = await read();
      if (aborted()) return undefined;
      if (JSON.stringify(metadata) !== JSON.stringify(result.metadata)) {
        metadata = result.metadata;
        options.changed();
      }
      if (result.changed) await options.commit(result.cache).catch(() => false);
      return result;
    } catch (error) {
      console.error(error);
      return undefined;
    }
  }

  async function drain(): Promise<void> {
    let revalidate = false;
    let retry = false;
    let cached: RepositoryCache | undefined;
    while (paths) {
      if (!retry) {
        revalidate = quietRequested;
        quietRequested = false;
      }
      const defaultPaths = paths;
      const base = await readLevel(() =>
        options.refreshDefault(
          { ...review, paths: defaultPaths },
          { revalidate, cached },
        ),
      );
      if (aborted()) return;
      if (base) files = base.cache.files;

      const pullPaths = paths;
      const pull = await readLevel(() =>
        options.readPull({ ...review, paths: pullPaths }, base ?? emptyDefault, {
          revalidate,
        }),
      );
      if (aborted()) return;
      if (pull) {
        for (const path of pullMetadataPaths(pullPaths)) covered.add(path);
      }

      const levels = [base, pull];
      const failed = levels.some((level) => !level || level.failed === true);
      retry = failed && !retried;
      retried = failed;
      if (retry) continue;

      if (failed || levels.some((level) => level?.due === true)) quiet.noteStale();
      else {
        quietRequested = false;
        quiet.cancel();
      }
      const pending =
        quietRequested || (!failed && paths !== defaultPaths && needsRead(paths));
      if (!pending) phase = pull ? 'settled' : 'idle';
      // Counts can settle after their first read, even while more paths are queued.
      options.finished();
      if (!pending) return;
      if (!failed) cached = pull?.cache;
    }
  }

  function start(): void {
    if (phase === 'reading' || aborted()) return;
    phase = 'reading';
    void drain();
  }

  return {
    get current() {
      return metadata;
    },
    get settled() {
      return phase === 'settled';
    },
    activity() {
      quietRequested = false;
      quiet.activity();
    },
    observe(next: string[]) {
      const previous = paths;
      if (
        previous &&
        next.length === previous.length &&
        next.every((path, index) => path === previous[index])
      )
        return;
      paths = next;
      if (phase !== 'reading' && !retried && (!previous || needsRead(next))) start();
    },
  };
}

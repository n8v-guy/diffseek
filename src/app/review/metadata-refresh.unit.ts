import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

import { writeCache, type RepositoryCache } from '@diffseek/browser';
import type { RawFileRequest, RawFileResult } from '@diffseek/github';

import {
  defaultMetadataTtlMs,
  pullMetadataTtlMs,
  refreshDefaultMetadata,
  readPullMetadata,
  type DefaultMetadata,
} from '../metadata/reader';

import { metadataRefresh, type MetadataReads } from './metadata-refresh';
import { manualClock } from './test-support/quiet-clock.support';

const review = { owner: 'owner', repo: 'repo', pull: 1, key: 'owner/repo/1' };
const base: DefaultMetadata = {
  metadata: { codeowners: '', attributes: 'src/** group=Code' },
  cache: { files: {}, refreshedAt: 0, overlays: {} },
  changed: false,
};
const pulled = {
  ...base,
  metadata: { codeowners: '', attributes: '*.ts linguist-generated' },
};
const src = ['src/a.ts'];
const attributes = '.gitattributes';

function workflow() {
  const clock = manualClock();
  const controller = new AbortController();
  const commit = vi.fn(async (_cache: RepositoryCache) => true);
  const refreshDefault = vi.fn<MetadataReads['refreshDefault']>().mockResolvedValue(base);
  const readPull = vi
    .fn<MetadataReads['readPull']>()
    .mockImplementation(async (_review, result) => ({
      ...result,
      changed: false,
      due: false,
    }));
  let completion = Promise.withResolvers<undefined>();
  const finished = vi.fn(() => completion.resolve(undefined));
  const changed = vi.fn();
  const refresh = metadataRefresh({
    root: document,
    review,
    metadata: base.metadata,
    quietClock: clock,
    signal: controller.signal,
    refreshDefault,
    readPull,
    commit,
    changed,
    finished,
  });
  async function finish(run: () => void): Promise<void> {
    completion = Promise.withResolvers<undefined>();
    run();
    await completion.promise;
  }
  return {
    refresh,
    clock,
    controller,
    commit,
    refreshDefault,
    readPull,
    changed,
    finished,
    finish,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('metadata refresh', () => {
  it('starts the quiet reread after a streamed-path read already in flight', async () => {
    const { refresh, clock, refreshDefault, finish, finished } = workflow();
    const due = { ...base, due: true };
    const streamed = Promise.withResolvers<DefaultMetadata>();
    const reread = Promise.withResolvers<DefaultMetadata>();
    refreshDefault
      .mockResolvedValueOnce(due)
      .mockReturnValueOnce(streamed.promise)
      .mockReturnValueOnce(reread.promise);

    await finish(() => refresh.observe(src));
    expect(clock.armed()).toBe(true);
    refresh.observe([attributes]);
    refresh.activity();
    clock.fire();
    expect(refreshDefault.mock.calls.map(([, options]) => options?.revalidate)).toEqual([
      false,
      false,
    ]);
    expect(refresh.settled).toBe(false);

    await finish(() => streamed.resolve(due));
    expect(refreshDefault.mock.calls.map(([, options]) => options?.revalidate)).toEqual([
      false,
      false,
      true,
    ]);
    expect(refreshDefault.mock.lastCall?.[0].paths).toEqual([attributes]);
    expect(refresh.settled).toBe(false);
    await finish(() => reread.resolve(base));
    expect(refresh.settled).toBe(true);
    expect(finished).toHaveBeenCalledTimes(3);
  });

  it('waits again if native activity resumes before a queued quiet read starts', async () => {
    const { refresh, clock, refreshDefault, finish } = workflow();
    const due = { ...base, due: true };
    const streamed = Promise.withResolvers<DefaultMetadata>();
    refreshDefault.mockResolvedValueOnce(due).mockReturnValueOnce(streamed.promise);

    await finish(() => refresh.observe(src));
    refresh.observe([attributes]);
    clock.fire();
    refresh.activity();

    await finish(() => streamed.resolve(due));
    expect(refreshDefault).toHaveBeenCalledTimes(2);
    expect(clock.armed()).toBe(true);
    await finish(clock.fire);
    expect(refreshDefault.mock.lastCall?.[1]?.revalidate).toBe(true);
  });

  it('opens a settled read only for a streamed path with an unloaded ancestor', async () => {
    const { refresh, refreshDefault, readPull, commit, finish } = workflow();
    const known = { 'web/.gitattributes': { blob: 'w' } };
    refreshDefault
      .mockResolvedValueOnce({ ...base, cache: { ...base.cache, files: known } })
      .mockResolvedValueOnce({
        ...base,
        cache: {
          ...base.cache,
          files: { 'web/.gitattributes': { ...known['web/.gitattributes'], text: '' } },
        },
      });

    await finish(() => refresh.observe(src));
    refresh.observe([...src, 'docs/a.md']);
    expect(refreshDefault).toHaveBeenCalledOnce();

    const paths = [...src, 'web/page.ts'];
    await finish(() => refresh.observe(paths));
    expect(refreshDefault.mock.lastCall?.[0].paths).toEqual(paths);
    refresh.observe([...paths, 'web/other.ts']);
    expect(refreshDefault).toHaveBeenCalledTimes(2);
    expect(readPull).toHaveBeenCalledTimes(2);
    expect(commit).not.toHaveBeenCalled();
  });

  it('reads a same-size path change that adds metadata during a pull read', async () => {
    const { refresh, refreshDefault, readPull, finish, finished } = workflow();
    const reading = Promise.withResolvers<undefined>();
    const pull = Promise.withResolvers<DefaultMetadata>();
    const next = Promise.withResolvers<DefaultMetadata>();
    const readingNext = Promise.withResolvers<undefined>();
    readPull
      .mockImplementationOnce(() => {
        reading.resolve(undefined);
        return pull.promise;
      })
      .mockImplementationOnce(() => {
        readingNext.resolve(undefined);
        return next.promise;
      });

    refresh.observe(src);
    await reading.promise;
    expect(readPull.mock.lastCall?.[0].paths).toEqual(src);
    refresh.observe([attributes]);
    expect(refreshDefault).toHaveBeenCalledOnce();

    await finish(() => pull.resolve(base));
    await readingNext.promise;
    expect(readPull).toHaveBeenCalledTimes(2);
    expect(readPull.mock.lastCall?.[0].paths).toEqual([attributes]);
    expect(finished).toHaveBeenCalledOnce();
    expect(refresh.settled).toBe(false);
    await finish(() => next.resolve(base));
    expect(refresh.settled).toBe(true);
  });

  it.each([
    { failure: 'the default read fails', pull: pulled },
    { failure: 'both reads fail', pull: undefined },
  ])('keeps cached metadata visible when $failure', async ({ pull }) => {
    const failure = new Error('Metadata unavailable');
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { refresh, refreshDefault, readPull, changed, commit, finish } = workflow();
    refreshDefault.mockRejectedValue(failure);
    readPull.mockImplementation(() =>
      pull ? Promise.resolve(pull) : Promise.reject(failure),
    );
    const shown = [refresh.current];
    changed.mockImplementation(() => {
      shown.push(refresh.current);
    });

    await finish(() => refresh.observe([attributes]));

    expect(reported).toHaveBeenCalledWith(failure);
    expect(refreshDefault).toHaveBeenCalledTimes(2);
    expect(readPull).toHaveBeenCalledTimes(2);
    expect(refresh.current).toEqual((pull ?? base).metadata);
    expect(shown).toEqual(pull ? [base.metadata, pull.metadata] : [base.metadata]);
    expect(commit).not.toHaveBeenCalled();
  });

  it('keeps the default after a head failure and retries once before waiting for quiet', async () => {
    const failure = new Error('head unavailable');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { refresh, clock, refreshDefault, readPull, commit, finish } = workflow();
    const defaults = {
      ...base,
      metadata: { ...base.metadata, codeowners: '* @default' },
    };
    refreshDefault
      .mockResolvedValue(defaults)
      .mockResolvedValueOnce({ ...defaults, changed: true });
    readPull.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);

    await finish(() => refresh.observe([attributes]));
    expect(commit).toHaveBeenCalledExactlyOnceWith(base.cache);
    expect(refresh.current).toEqual(defaults.metadata);
    expect(refresh.settled).toBe(false);
    expect(readPull).toHaveBeenCalledTimes(2);

    const paths = [attributes, 'web/.gitattributes'];
    refresh.observe(paths);
    expect(readPull).toHaveBeenCalledTimes(2);
    readPull.mockResolvedValueOnce(pulled);
    await finish(clock.fire);
    expect(readPull.mock.lastCall).toEqual([
      { ...review, paths },
      defaults,
      { revalidate: true },
    ]);
    expect(refresh.current).toEqual(pulled.metadata);
    expect(refresh.settled).toBe(true);
  });

  it.each(['during', 'after'])(
    'retries a failed quiet search with native activity %s the read',
    async (activity) => {
      fakeBrowser.reset();
      await writeCache(review, {
        ...base.cache,
        files: { [attributes]: { blob: 'g', text: base.metadata.attributes } },
      });
      const { refresh, clock, refreshDefault, commit, finish } = workflow();
      const failure = new Error('Metadata search is unavailable');
      const search = vi
        .fn()
        .mockImplementationOnce(async () => {
          if (activity === 'during') refresh.activity();
          throw failure;
        })
        .mockRejectedValue(failure);
      refreshDefault.mockImplementation((input, read) =>
        refreshDefaultMetadata(input, {
          ...read,
          search,
          now: () => defaultMetadataTtlMs,
        }),
      );

      await finish(() => refresh.observe(src));
      expect(search).not.toHaveBeenCalled();
      await finish(clock.fire);
      expect(search).toHaveBeenCalledTimes(2);
      expect(refresh.current.attributes).toBe(base.metadata.attributes);
      expect(commit).not.toHaveBeenCalled();
      expect(clock.armed()).toBe(activity === 'during');

      if (activity === 'after') refresh.activity();
      await finish(clock.fire);
      expect(search).toHaveBeenCalledTimes(3);
    },
  );

  it.each([
    { listing: 'fresh', age: pullMetadataTtlMs },
    { listing: 'due', age: defaultMetadataTtlMs },
  ])(
    'keeps the streamed pull overlay with a $listing listing after a rejected write',
    async ({ age }) => {
      fakeBrowser.reset();
      await writeCache(review, {
        ...base.cache,
        overlays: {
          [review.pull]: {
            oid: 'old',
            refreshedAt: 0,
            files: { [attributes]: base.metadata.attributes },
          },
        },
      });
      const { refresh, clock, refreshDefault, readPull, commit, changed, finish } =
        workflow();
      const head = Promise.withResolvers<string>();
      const listing = Promise.withResolvers<[]>();
      const resolveHead = vi.fn(() => head.promise);
      const search = vi.fn(() => listing.promise);
      const request = vi.fn(async (_input: RawFileRequest): Promise<RawFileResult> => ({
        status: 'found',
        text: pulled.metadata.attributes,
        contentType: 'text/plain',
        url: '',
      }));
      const now = () => age;
      refreshDefault.mockImplementation((input, read) =>
        refreshDefaultMetadata(input, { ...read, now, resolveHead, search }),
      );
      readPull.mockImplementation((input, defaults, read) =>
        readPullMetadata(input, defaults, { ...read, now, resolveHead, request }),
      );
      commit.mockRejectedValue(new Error('Storage unavailable'));

      await finish(() => refresh.observe([attributes]));
      const shown: string[] = [];
      changed.mockImplementation(() => {
        shown.push(refresh.current.attributes);
      });
      const paths = [attributes, `web/${attributes}`];
      refresh.observe(paths);
      clock.fire();
      await finish(() => head.resolve('new'));

      const due = age === defaultMetadataTtlMs;
      if (due) await finish(() => listing.resolve([]));

      expect(refreshDefault).toHaveBeenCalledTimes(due ? 3 : 2);
      expect(search).toHaveBeenCalledTimes(Number(due));
      expect(shown).toEqual([pulled.metadata.attributes]);
      expect(resolveHead).toHaveBeenCalledOnce();
      expect(request.mock.calls.map(([{ path }]) => path)).toEqual(paths);
      expect(commit).toHaveBeenCalledTimes(due ? 2 : 1);
      expect(refresh.settled).toBe(true);
    },
  );

  it('applies both levels even when a cache write is rejected', async () => {
    const { refresh, refreshDefault, readPull, commit, changed, finish } = workflow();
    const defaults = {
      ...base,
      metadata: { ...base.metadata, codeowners: '* @default' },
      changed: true,
    };
    const pull = { ...pulled, changed: true, cache: { ...base.cache, refreshedAt: 1 } };
    refreshDefault.mockResolvedValue(defaults);
    readPull.mockResolvedValue(pull);
    commit.mockRejectedValueOnce(new Error('storage unavailable'));
    const shown = [refresh.current];
    changed.mockImplementation(() => {
      shown.push(refresh.current);
    });

    await finish(() => refresh.observe([attributes]));
    expect(shown).toEqual([base.metadata, defaults.metadata, pulled.metadata]);
    expect(commit.mock.calls).toEqual([[defaults.cache], [pull.cache]]);
    expect(refresh.settled).toBe(true);
  });

  it('drops queued quiet demand and ignores a pending read when its review stops', async () => {
    const stale = workflow();
    const pending = Promise.withResolvers<DefaultMetadata>();
    stale.refreshDefault
      .mockResolvedValueOnce({ ...base, due: true })
      .mockReturnValueOnce(pending.promise);
    await stale.finish(() => stale.refresh.observe(src));

    stale.refresh.observe([attributes]);
    stale.clock.fire();
    stale.controller.abort();
    pending.resolve({ ...pulled, changed: true });
    const live = workflow();
    await live.finish(() => live.refresh.observe(src));

    expect(stale.readPull).toHaveBeenCalledOnce();
    expect(stale.refreshDefault).toHaveBeenCalledTimes(2);
    expect(stale.finished).toHaveBeenCalledOnce();
    expect(stale.changed).not.toHaveBeenCalled();
    expect(stale.commit).not.toHaveBeenCalled();
    expect(stale.refresh.current).toEqual(base.metadata);
    expect(stale.clock.armed()).toBe(false);
  });
});

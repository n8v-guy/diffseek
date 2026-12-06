import type {
  FilterDefaultState,
  FilterDefaults,
  RepositoryCache,
} from '@diffseek/browser';
import { hasSavedFilterSelection, restoreFilterSelection, saveFilterSelection } from '@diffseek/browser';
import {
  afterNextPaint,
  autoViewNotice,
  classifyPageMutations,
  dismissSnackbar,
  filterMenus,
  menuNeedsRepair,
  mountFilterMenu,
  mountViewedActions,
  pageNodesChanged,
  removeInjected,
  removeUnavailable,
  ReviewPresenter,
  scanPage,
  showAlwaysRead,
  showBatchResult,
  showBatchStarted,
  showRememberedFilterDefault,
  showUnavailable,
  syncFilterReset,
  watchObservationRoots,
  type markViewed,
  type PageMutation,
  type PageSnapshot,
  type ReviewRef,
  type ViewedTarget,
} from '@diffseek/github';
import type {
  MetadataCommitGuard,
  RepositoryMetadata,
} from '@diffseek/repository-metadata';
import {
  changedSurfaces,
  emptyFacetExclusions,
  excludedFacetCount,
  FileCatalog,
  planView,
  type ViewPlan,
} from '@diffseek/review';

import type { DefaultMetadata } from '../metadata/reader';

import { ViewedActionExecutor } from './action-executor';
import { countsSettling, settleCounts } from './counts-settle';
import {
  consumeMetadataOpportunity,
  loadSessionMetadata,
  metadataRefreshState,
  metadataWatch,
  streamedMetadataStale,
  trackedMetadata,
  type TrackedMetadata,
} from './metadata-refresh';
import {
  sessionQuiet,
  type QuietClock,
  type QuietRevalidate,
} from './quiet-revalidate';
import {
  autoViewWork,
  cancelPanelReconcile,
  classifyKeyFor,
  classifySnapshot,
  type PanelReconcileSchedule,
  type PanelScheduleOptions,
  queuePanelReconcile,
  syncViewedLabels,
} from './session-observation';

const measureRedraws = import.meta.env.MODE === 'e2e';
const writesEvent = 'diffseek-test-writes';

type SupportedSnapshot = Extract<PageSnapshot, { supported: true }>;

export type ReviewSessionOptions = {
  root: Document;
  review: ReviewRef;
  metadata: RepositoryMetadata;
  metadataCommits: MetadataCommitGuard<RepositoryCache>;
  refreshDefault: (
    review: ReviewRef & { paths: string[] },
    options?: { revalidate?: boolean },
  ) => Promise<DefaultMetadata>;
  readPull: (
    review: ReviewRef & { paths: string[] },
    base: DefaultMetadata,
    options?: { revalidate?: boolean },
  ) => Promise<DefaultMetadata>;
  quietClock?: QuietClock;
  markFile: typeof markViewed;
  filterDefaults: FilterDefaults;
  writeFilterDefaults: (defaults: FilterDefaults) => Promise<void>;
  settledCounts: Set<string>;
};

export class ReviewSession {
  private readonly lifecycle = new AbortController();
  private readonly catalog = new FileCatalog();
  private readonly presenter = new ReviewPresenter();
  private readonly filters = emptyFacetExclusions();
  private readonly defaultViewedAttempts = new Set<string>();
  private readonly metadataRevision: number;
  private readonly actionExecutor: ViewedActionExecutor;
  private readonly observer: MutationObserver;
  private readonly discoveryObserver: MutationObserver;
  private readonly observedRoots = new Set<Element>();
  private readonly onNativeClick: (event: MouseEvent) => void;
  private snapshot: SupportedSnapshot | null = null;
  private readonly scheduleState: PanelReconcileSchedule = {
    cancel: null,
    immediate: false,
  };
  private reconciling = false;
  private dirty = false;
  private defaultViewedInFlight = 0;
  private readonly autoViewNotice: ReturnType<typeof autoViewNotice>;
  private readonly metadataWatch = metadataWatch();
  private readonly metadataRefresh = metadataRefreshState();
  private applied: ViewPlan | null = null;
  private classifyKey = '';
  private metadata: RepositoryMetadata;
  private readonly tracked: TrackedMetadata = trackedMetadata();
  private readonly quiet: QuietRevalidate;

  private readonly options: ReviewSessionOptions;
  /** A saved review or a closed filter menu still owes one badge insert. */
  private badgeDue = false; private sawFilterMenu = false;

  constructor(options: ReviewSessionOptions) {
    this.options = options;
    this.badgeDue = hasSavedFilterSelection(options.root, options.review.key);
    restoreFilterSelection(options.root, options.review.key, this.filters, options.filterDefaults.hidden);
    this.metadata = options.metadata;
    this.metadataRevision = options.metadataCommits.begin(options.review);
    this.actionExecutor = new ViewedActionExecutor({
      current: () =>
        this.snapshot
          ? {
              reviewKey: options.review.key,
              generation: this.metadataRevision,
              snapshot: this.snapshot,
            }
          : null,
      beforeExecute: () => afterNextPaint(options.root),
      markFile: options.markFile,
      onConfirmed: (path, viewed) => this.catalog.setViewed(path, viewed),
    });
    this.onNativeClick = (event) => {
      const path = this.snapshot?.nativeViewedPath(event);
      if (path) this.actionExecutor.invalidate(path);
    };
    options.root.addEventListener('click', this.onNativeClick, true);
    this.autoViewNotice = autoViewNotice(options.root);
    this.quiet = sessionQuiet(options.root, options.quietClock, () => this.requestRevalidation());
    if (measureRedraws) options.root.dispatchEvent(new Event('diffseek-test-session'));
    this.observer = new MutationObserver((records) => {
      const mode = classifyPageMutations(records, this.snapshot?.regions);
      if (mode) this.onPageMutation(mode);
      else if (this.badgeDue && records.some((record) => record.attributeName === 'style')) this.schedule();
    });
    this.discoveryObserver = new MutationObserver((records) => {
      const mode = classifyPageMutations(records);
      if (!mode) return;
      this.refreshObservationRoots();
      this.onPageMutation(mode);
    });
    this.reattachObservers();
  }

  start(): void { this.reconcile(); }

  private reconcile(): void {
    if (this.lifecycle.signal.aborted || this.reconciling) {
      this.dirty = true;
      return;
    }
    this.reconciling = true;
    // This pass reads the whole page, so a queued pass has nothing left to do.
    cancelPanelReconcile(this.scheduleState);
    try {
      do {
        this.dirty = false;
        this.reconcileOnce();
        // reconcileOnce writes these; a direct read is typed as a constant.
      } while (Object.is(this.dirty, true) && Object.is(this.lifecycle.signal.aborted, false));
    } finally {
      this.reconciling = false;
    }
  }

  stop(): void {
    if (this.lifecycle.signal.aborted) return;
    this.lifecycle.abort();
    this.quiet.cancel();
    this.autoViewNotice.cancel();
    this.options.metadataCommits.invalidate(this.options.review);
    this.actionExecutor.cancel();
    this.options.root.removeEventListener('click', this.onNativeClick, true);
    this.observer.disconnect();
    this.discoveryObserver.disconnect();
    this.observedRoots.clear();
    cancelPanelReconcile(this.scheduleState);
    this.clearInjected();
  }

  private reconcileOnce(): void {
    // Disconnect while writing so our own dataset toggles do not
    // immediately re-schedule another full reconcile during panel storms.
    this.observer.disconnect();
    this.discoveryObserver.disconnect();
    this.observedRoots.clear();
    const root = this.options.root;
    const next = scanPage(root, this.catalog.files());
    const menus = filterMenus(root);
    const firstObservation = !this.metadataWatch.ready;
    const metadataOpportunity = consumeMetadataOpportunity(this.metadataWatch, next, menus.length > 0) || firstObservation;
    if (!next.supported) {
      if (metadataOpportunity) this.refreshMetadata();
      this.applied = null;
      this.classifyKey = '';
      this.clearInjected(true);
      if (excludedFacetCount(this.filters) > 0) {
        showUnavailable(root, next.reason);
      }
      this.reattachObservers();
      this.emitReconciled();
      return;
    }

    const structureChanged = pageNodesChanged(this.snapshot, next);
    this.catalog.merge(next.files);
    const catalogSnapshot = {
      ...next,
      files: this.catalog.files().filter((file) => !next.unavailable.has(file.path)),
    };
    this.snapshot = catalogSnapshot;
    if (this.reopenStaleMetadata() || metadataOpportunity) this.refreshMetadata();
    removeUnavailable(this.options.root);
    this.classifyIfNeeded(catalogSnapshot);
    this.presentView(catalogSnapshot, structureChanged, menus);
  }

  /** Computes the desired view, then writes only what differs from the applied one. */
  private presentView(
    catalogSnapshot: SupportedSnapshot,
    structureChanged: boolean,
    menus: HTMLElement[],
  ): void {
    const root = this.options.root;
    const { pending: defaultViewedPaths, outstanding } = autoViewWork(
      catalogSnapshot.files, this.options.filterDefaults, this.defaultViewedAttempts, this.metadataRefresh.settled,
    );
    const generatedDefaultBusy = this.defaultViewedInFlight > 0 || defaultViewedPaths.length > 0;
    if (!generatedDefaultBusy && !outstanding) this.autoViewNotice.done();
    const plan = planView({
      files: catalogSnapshot.files,
      filterablePaths: catalogSnapshot.filterablePaths,
      unavailablePaths: catalogSnapshot.unavailable.keys(),
      filters: this.filters,
      filterDefaults: this.options.filterDefaults,
      generatedDefaultBusy,
      countsSettling: countsSettling(this.options.settledCounts, this.options.review.key),
    });
    if (this.sawFilterMenu && menus.length === 0) { this.badgeDue = true; this.sawFilterMenu = false; }
    const badge = syncFilterReset(root, {
      filters: this.filters,
      filterDefaults: this.options.filterDefaults,
      onChange: () => this.schedule(),
    }, this.badgeDue);
    if (measureRedraws) root.dispatchEvent(new Event(writesEvent));
    if (badge.placed) this.badgeDue = false;
    const resetMoved = badge.wrote;
    const change = changedSurfaces(this.applied, plan);
    this.applied = plan;
    const pageStale = structureChanged || change.page;
    const staleMenus = change.menu ? menus : menus.filter(menuNeedsRepair);
    if (!resetMoved && !pageStale && staleMenus.length === 0 && defaultViewedPaths.length === 0) {
      this.reattachObservers();
      return;
    }
    if (pageStale) {
      this.presenter.apply(catalogSnapshot, plan.page);
      mountViewedActions(
        catalogSnapshot, (target, viewed, paths) => this.batch(target, viewed, paths), plan.page.actions,
      );
    }
    if (defaultViewedPaths.length > 0) this.enqueueDefaultViewed(defaultViewedPaths);
    for (const menu of staleMenus) this.mountMenu(menu, plan.menu);
    if (measureRedraws) root.dispatchEvent(new Event(writesEvent));
    this.sawFilterMenu = menus.some((menu) => menu.isConnected && menu.dataset.diffseekMenuOwned === 'true');
    this.reattachObservers();
    this.emitReconciled();
  }

  private reattachObservers(): void {
    this.discoveryObserver.observe(this.options.root.body, {
      childList: true,
      subtree: true,
    });
    this.refreshObservationRoots();
  }

  /** Page noise during an auto-view batch is ignored; the batch ends with a pass. */
  private onPageMutation(options: PageMutation): void {
    this.quiet.activity();
    if (!('quietOnly' in options) && this.defaultViewedInFlight === 0) this.schedule(options);
  }

  /**
   * Requests in the same task or frame share one pass.
   */
  private schedule(options: PanelScheduleOptions = {}): void {
    if (this.lifecycle.signal.aborted) return;
    if (this.reconciling) {
      this.dirty = true;
      return;
    }
    queuePanelReconcile(
      this.scheduleState,
      this.options.root,
      options,
      () => this.reconcile(),
    );
  }

  private batch(target: ViewedTarget, viewed: boolean, paths: string[]): void {
    if (!this.snapshot) return;
    const progress = showBatchStarted(this.options.root, target, viewed);
    void this.actionExecutor
      .enqueue({
        reviewKey: this.options.review.key,
        generation: this.metadataRevision,
        viewed,
        paths,
      })
      .then((result) => {
        if (!result || this.lifecycle.signal.aborted) return dismissSnackbar(progress);
        showBatchResult(this.options.root, target, viewed, result, progress);
        this.schedule();
      });
  }

  private rememberFilterDefault(state: FilterDefaultState): void {
    showRememberedFilterDefault(this.options.root, state);
    void this.options.writeFilterDefaults(this.options.filterDefaults);
  }

  private enqueueDefaultViewed(paths: string[]): void {
    for (const path of paths) this.defaultViewedAttempts.add(path);
    this.defaultViewedInFlight += 1;
    this.autoViewNotice.started();
    void this.actionExecutor
      .enqueue({
        reviewKey: this.options.review.key,
        generation: this.metadataRevision,
        viewed: true,
        paths,
      })
      .catch(() => null)
      .then((result) => {
        this.defaultViewedInFlight = Math.max(0, this.defaultViewedInFlight - 1);
        if (this.lifecycle.signal.aborted) return;
        this.autoViewNotice.finished(result);
        this.schedule();
      });
  }

  private mountMenu(menu: HTMLElement, plan: ViewPlan['menu']): void {
    mountFilterMenu(menu, plan, {
      filters: this.filters,
      filterDefaults: this.options.filterDefaults,
      onChange: () => this.schedule(),
      onFilterDefaultChange: (_facet, state) =>
        this.rememberFilterDefault(state),
      onAlwaysReadChange: (enabled) => {
        if (!enabled) this.defaultViewedAttempts.clear();
        showAlwaysRead(this.options.root, enabled);
        void this.options.writeFilterDefaults(this.options.filterDefaults);
      },
      onViewed: (viewed, paths) => this.batch('category', viewed, paths),
    });
  }

  /** The path set, not its length: a same-sized tree can still gain a metadata file. */
  private reopenStaleMetadata(): boolean {
    const next = streamedMetadataStale(
      this.metadataRefresh.settled,
      this.tracked,
      this.catalogPaths(),
    );
    if (!next?.stale) return false;
    this.metadataRefresh.settled = false;
    return true;
  }

  private catalogPaths(): string[] {
    return this.catalog.files().map((file) => file.path);
  }

  private requestRevalidation(): void {
    if (this.lifecycle.signal.aborted) return;
    this.tracked.requested = true;
    this.metadataRefresh.settled = false;
    this.refreshMetadata();
  }

  private refreshMetadata(): void {
    loadSessionMetadata({
      state: this.metadataRefresh,
      tracked: this.tracked,
      quiet: this.quiet,
      paths: () => this.catalogPaths(),
      readDefault: (revalidate) =>
        this.options.refreshDefault(
          { ...this.options.review, paths: this.catalogPaths() },
          { revalidate },
        ),
      readPull: (base, revalidate) =>
        this.options.readPull(
          { ...this.options.review, paths: this.catalogPaths() },
          base,
          { revalidate },
        ),
      commit: (cache) =>
        this.options.metadataCommits.commit(
          this.options.review,
          this.metadataRevision,
          cache,
        ),
      aborted: () => this.lifecycle.signal.aborted,
      autoView: this.options.filterDefaults.viewed.has('generated'),
      current: () => this.metadata,
      needsPass: () =>
        excludedFacetCount(this.filters) > 0 ||
        this.options.filterDefaults.viewed.has('generated') ||
        filterMenus(this.options.root).length > 0,
      schedule: () => this.schedule({ coalesce: true }),
      store: (metadata) => {
        this.metadata = metadata;
        this.classifyKey = '';
      },
      reopen: () => this.reopenStaleMetadata(),
      finished: () => settleCounts(this.options.settledCounts, this.options.review.key, this.options.root, () => this.schedule({ coalesce: true })),
    });
  }

  private classifyIfNeeded(snapshot: SupportedSnapshot): void {
    const nextKey = classifyKeyFor(this.metadata, snapshot.files);
    if (nextKey === this.classifyKey) {
      syncViewedLabels(snapshot.files);
      return;
    }
    classifySnapshot(snapshot, this.metadata);
    this.classifyKey = nextKey;
  }

  private refreshObservationRoots(): void {
    watchObservationRoots({
      root: this.options.root,
      observer: this.observer,
      observedRoots: this.observedRoots,
    });
  }

  private clearInjected(keepBadge = false): void {
    this.presenter.reset(this.options.root);
    this.snapshot = null;
    removeInjected(this.options.root, keepBadge);
  }

  private emitReconciled(): void {
    const epoch = measureRedraws ? Date.now() : undefined;
    saveFilterSelection(this.options.root, this.options.review.key, this.filters);
    this.options.root.dispatchEvent(new CustomEvent('diffseek-reconciled',
      measureRedraws ? { detail: epoch } : undefined,
    ));
  }
}

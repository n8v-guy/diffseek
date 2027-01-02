import type { GithubChurn, RedrawCounts } from './redraw-trace.support';

export type { RedrawCounts };

/** Live DiffSeek performance defaults for sha-tm/diffseek-test-data#1 (seed 185108). */
export const defaultLivePrUrl =
  'https://github.com/sha-tm/diffseek-test-data/pull/1/changes?new_files_changed=true';

/** Deleted `neutral/.gitattributes` still matches tip `neutral/** linguist-generated`. */
export const expectedGeneratedTotal = 87;

/**
 * Cold is a first load with an empty extension cache. Warm is a reload.
 * Hot is an in-page navigation back to the files view. `panelsSeconds` ends
 * when the catalog has the full file list and every non-viewed facet is
 * classified. Viewed-state settle is out of scope, except in the loads below.
 * Cold-mark is cold with the fresh-install defaults, so auto-view marks the
 * generated files viewed; it ends when they all are. Unmark starts at a click
 * on the generated count and ends when they are all unmarked. Restored starts
 * at a click on the pull in the repository's list, from filters set on the
 * hot load, and ends like hot with those filters back.
 */
export const livePerfScenarios = [
  'cold',
  'warm',
  'hot',
  'coldMark',
  'unmark',
  'restored',
] as const;

export type LivePerfScenario = (typeof livePerfScenarios)[number];

/** Loads plus the cold sample's actions: each is measured with DiffSeek and, natively where GitHub can, without. */
export const liveSteps = [...livePerfScenarios, 'toggle-filter', 'mark-viewed'] as const;

export type LiveStep = (typeof liveSteps)[number];

const churnLimited = ['mutations', 'panelsRemoved', 'treeRowsRemoved'] as const;

type ChurnLimits = Record<(typeof churnLimited)[number], number>;

export type ChurnSamples = { extension: GithubChurn[]; control: GithubChurn[] };

export function emptyChurnSamples(): Record<LiveStep, ChurnSamples> {
  return Object.fromEntries(
    liveSteps.map((step): [LiveStep, ChurnSamples] => [
      step,
      { extension: [], control: [] },
    ]),
  ) as Record<LiveStep, ChurnSamples>;
}

type ScenarioLimits = {
  firstRenderSeconds: number;
  menuOpenSeconds: number;
  panelsSeconds: number;
  reconciles: number;
  domMutations: number;
  treeRebuilds: number;
  panelRebuilds: number;
};

type LimitedScenario = 'coldMark' | 'unmark' | 'restored';

export type LivePerfSample = RedrawCounts & {
  scenario: LivePerfScenario;
  firstRenderSeconds: number;
  menuOpenSeconds: number;
  panelsSeconds: number;
  requests: GithubRequestCounts;
};

/** github.com requests during one sample. `metadata` is a raw or blob read of a metadata file. */
export type GithubRequestCounts = {
  total: number;
  search: number;
  metadata: number;
  other: number;
};

export type LivePerfBudgets = {
  coldFirstRenderSeconds: number;
  warmFirstRenderSeconds: number;
  hotFirstRenderSeconds: number;
  coldPanelsSeconds: number;
  warmPanelsSeconds: number;
  hotPanelsSeconds: number;
  menuOpenSeconds: number;
  reconciles: number;
  domMutations: number;
  actionReconciles: number;
  treeRebuilds: number;
  panelRebuilds: number;
  coldTreeRebuilds: number;
  coldPanelRebuilds: number;
  warmTreeRebuilds: number;
  warmPanelRebuilds: number;
  scenarios: Record<LimitedScenario, ScenarioLimits>;
  githubChurn: Record<LiveStep, ChurnLimits>;
};

export type CookieLike = {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
};

/**
 * Defaults use successful main Live E2E runs from the last 28 days. Seconds
 * are the highest run median plus min(3 s, 10% of it), rounded up to 0.1 s.
 * Cold, warm, and hot share the largest menu limit. Reconciles, DOM mutations, and
 * churn differences use the highest asserted value: run medians for median
 * checks and single samples for per-sample checks.
 */
export function defaultLivePerfBudgets(
  env: NodeJS.ProcessEnv = process.env,
): LivePerfBudgets {
  return {
    coldFirstRenderSeconds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_COLD_RENDER_S, 4.5),
    warmFirstRenderSeconds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_WARM_RENDER_S, 4.1),
    hotFirstRenderSeconds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_HOT_RENDER_S, 1.5),
    coldPanelsSeconds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_COLD_PANELS_S, 9.4),
    warmPanelsSeconds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_WARM_PANELS_S, 8.6),
    hotPanelsSeconds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_HOT_PANELS_S, 8.7),
    menuOpenSeconds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_MENU_S, 2.1),
    reconciles: numberEnv(env.DIFFSEEK_LIVE_BUDGET_RECONCILES, 4),
    domMutations: numberEnv(env.DIFFSEEK_LIVE_BUDGET_MUTATIONS, 4),
    actionReconciles: numberEnv(env.DIFFSEEK_LIVE_BUDGET_ACTION_RECONCILES, 4),
    treeRebuilds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_TREE_REBUILDS, 0),
    panelRebuilds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_PANEL_REBUILDS, 0),
    coldTreeRebuilds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_COLD_TREE_REBUILDS, 1),
    coldPanelRebuilds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_COLD_PANEL_REBUILDS, 1),
    warmTreeRebuilds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_WARM_TREE_REBUILDS, 1),
    warmPanelRebuilds: numberEnv(env.DIFFSEEK_LIVE_BUDGET_WARM_PANEL_REBUILDS, 1),
    // Scenario limits use the same 28-day rule as the three main loads.
    scenarios: {
      coldMark: scenarioLimits(env, 'COLD_MARK', {
        firstRenderSeconds: 4.0,
        menuOpenSeconds: 2.1,
        panelsSeconds: 24.2,
        reconciles: 78,
        domMutations: 19,
        treeRebuilds: 0,
        panelRebuilds: 0,
      }),
      unmark: scenarioLimits(env, 'UNMARK', {
        firstRenderSeconds: 5.4,
        menuOpenSeconds: 0,
        panelsSeconds: 6.0,
        reconciles: 1,
        domMutations: 2,
        treeRebuilds: 0,
        panelRebuilds: 0,
      }),
      restored: scenarioLimits(env, 'RESTORED', {
        firstRenderSeconds: 3.5,
        menuOpenSeconds: 2.0,
        panelsSeconds: 23.5,
        reconciles: 41,
        domMutations: 18,
        treeRebuilds: 1,
        panelRebuilds: 1,
      }),
    },
    // Highest observed per-run differences of medians from GitHub-only medians
    // in the last 28 days. Both samples end on GitHub's own viewed count;
    // GitHub-only marks from the file header and mutates more than DiffSeek's
    // tree-row mark, so mark-viewed's negative difference is capped at zero.
    githubChurn: {
      cold: { mutations: 2272, panelsRemoved: 4, treeRowsRemoved: 0 },
      warm: { mutations: 2238, panelsRemoved: 4, treeRowsRemoved: 0 },
      hot: { mutations: 723, panelsRemoved: 12, treeRowsRemoved: 0 },
      coldMark: { mutations: 11271, panelsRemoved: 142, treeRowsRemoved: 0 },
      unmark: { mutations: 1740, panelsRemoved: 0, treeRowsRemoved: 0 },
      restored: { mutations: 7289, panelsRemoved: 322, treeRowsRemoved: 288 },
      'toggle-filter': { mutations: 159, panelsRemoved: 4, treeRowsRemoved: 0 },
      'mark-viewed': { mutations: 0, panelsRemoved: 8, treeRowsRemoved: 0 },
    },
  };
}

function scenarioLimits(
  env: NodeJS.ProcessEnv,
  name: string,
  defaults: ScenarioLimits,
): ScenarioLimits {
  const limit = (suffix: string, metric: keyof ScenarioLimits) =>
    numberEnv(env[`DIFFSEEK_LIVE_BUDGET_${name}_${suffix}`], defaults[metric]);
  return {
    firstRenderSeconds: limit('RENDER_S', 'firstRenderSeconds'),
    menuOpenSeconds: limit('MENU_S', 'menuOpenSeconds'),
    panelsSeconds: limit('PANELS_S', 'panelsSeconds'),
    reconciles: limit('RECONCILES', 'reconciles'),
    domMutations: limit('MUTATIONS', 'domMutations'),
    treeRebuilds: limit('TREE_REBUILDS', 'treeRebuilds'),
    panelRebuilds: limit('PANEL_REBUILDS', 'panelRebuilds'),
  };
}

function limitsFor(scenario: LivePerfScenario, budgets: LivePerfBudgets): ScenarioLimits {
  if (scenario !== 'cold' && scenario !== 'warm' && scenario !== 'hot') {
    return budgets.scenarios[scenario];
  }
  return {
    firstRenderSeconds: {
      cold: budgets.coldFirstRenderSeconds,
      warm: budgets.warmFirstRenderSeconds,
      hot: budgets.hotFirstRenderSeconds,
    }[scenario],
    menuOpenSeconds: budgets.menuOpenSeconds,
    panelsSeconds: {
      cold: budgets.coldPanelsSeconds,
      warm: budgets.warmPanelsSeconds,
      hot: budgets.hotPanelsSeconds,
    }[scenario],
    reconciles: budgets.reconciles,
    domMutations: budgets.domMutations,
    treeRebuilds: {
      cold: budgets.coldTreeRebuilds,
      warm: budgets.warmTreeRebuilds,
      hot: budgets.treeRebuilds,
    }[scenario],
    panelRebuilds: {
      cold: budgets.coldPanelRebuilds,
      warm: budgets.warmPanelRebuilds,
      hot: budgets.panelRebuilds,
    }[scenario],
  };
}

export function liveSampleCount(env: NodeJS.ProcessEnv = process.env): number {
  return Math.max(1, Math.floor(numberEnv(env.DIFFSEEK_LIVE_SAMPLES, 3)));
}

export function emptyGithubRequestCounts(): GithubRequestCounts {
  return { total: 0, search: 0, metadata: 0, other: 0 };
}

/** Counts one github.com request. raw.githubusercontent.com counts only for metadata reads. */
export function noteGithubRequest(counts: GithubRequestCounts, url: string): void {
  const kind = githubRequestKind(url);
  if (kind == null) return;
  counts.total += 1;
  counts[kind] += 1;
}

export function isExtensionMetadataRequest(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (
    parsed.hostname !== 'github.com' &&
    parsed.hostname !== 'raw.githubusercontent.com'
  ) {
    return false;
  }
  if (/\/pull\/\d+\/commits\/?$/.test(parsed.pathname)) return true;
  return (
    parsed.pathname.endsWith('/.gitattributes') || parsed.pathname.endsWith('/CODEOWNERS')
  );
}

/** Generated facet shows visible/total; fully indexed + unfiltered is N/N. */
export function generatedIndexedText(total: number): string {
  return `${total}/${total}`;
}

/**
 * Denominator-ready generated counter: total is known even when fresh-install
 * hiding leaves the visible numerator at 0.
 */
export function generatedCategorizedPattern(total: number): RegExp {
  return new RegExp(`^\\d+/${total}$`);
}

/** True when a `visible/total` counter's denominator matches `total`. */
export function isGeneratedCategorized(
  text: string | null | undefined,
  total: number,
): boolean {
  return generatedCategorizedPattern(total).test(text?.trim() ?? '');
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? 0;
  if (sorted.length % 2 === 1) return upper;
  const lower = sorted[mid - 1] ?? 0;
  return Number(((lower + upper) / 2).toFixed(3));
}

function medianCounts<K extends string>(
  empty: Record<K, number>,
  rows: readonly Record<K, number>[],
): Record<K, number> {
  const result = { ...empty };
  for (const key of Object.keys(empty) as K[])
    result[key] = median(rows.map((row) => row[key]));
  return result;
}

/** Extension median minus GitHub-only median. A step GitHub has no native form of has no control. */
function churnMedians({ extension, control }: ChurnSamples) {
  const empty = {
    mutations: 0,
    panelsRemoved: 0,
    panelsReadded: 0,
    treeRowsRemoved: 0,
    treeRowsReadded: 0,
  };
  const withDiffseek = medianCounts(empty, extension);
  const github = medianCounts(empty, control);
  const difference = { ...empty };
  for (const key of Object.keys(empty) as (keyof GithubChurn)[]) {
    difference[key] = withDiffseek[key] - github[key];
  }
  return { withDiffseek, github, difference };
}

export function githubChurnFailures(
  step: LiveStep,
  samples: ChurnSamples,
  budgets: LivePerfBudgets,
): string[] {
  const { difference } = churnMedians(samples);
  const limits = budgets.githubChurn[step];
  return churnLimited
    .filter((metric) => difference[metric] > limits[metric])
    .map(
      (metric) =>
        `${step} ${metric} over GitHub alone ${difference[metric]} > ${limits[metric]}`,
    );
}

export function medianSample(samples: readonly LivePerfSample[]): LivePerfSample {
  const scenario = samples[0]?.scenario ?? 'cold';
  const requests = medianCounts(
    emptyGithubRequestCounts(),
    samples.map((sample) => sample.requests),
  );
  return {
    scenario,
    firstRenderSeconds: median(samples.map((sample) => sample.firstRenderSeconds)),
    menuOpenSeconds: median(samples.map((sample) => sample.menuOpenSeconds)),
    panelsSeconds: median(samples.map((sample) => sample.panelsSeconds)),
    reconciles: median(samples.map((sample) => sample.reconciles)),
    domMutations: median(samples.map((sample) => sample.domMutations)),
    treeRebuilds: median(samples.map((sample) => sample.treeRebuilds)),
    panelRebuilds: median(samples.map((sample) => sample.panelRebuilds)),
    treeRowsRemoved: median(samples.map((sample) => sample.treeRowsRemoved)),
    panelsRemoved: median(samples.map((sample) => sample.panelsRemoved)),
    treeRowsReadded: median(samples.map((sample) => sample.treeRowsReadded)),
    panelsReadded: median(samples.map((sample) => sample.panelsReadded)),
    treeNetLoss: median(samples.map((sample) => sample.treeNetLoss)),
    panelNetLoss: median(samples.map((sample) => sample.panelNetLoss)),
    requests,
  };
}

export function actionFailures(
  action: string,
  counts: RedrawCounts,
  budgets: LivePerfBudgets,
): string[] {
  const failures = rebuildFailures(
    {
      ...counts,
      scenario: 'hot',
      firstRenderSeconds: 0,
      menuOpenSeconds: 0,
      panelsSeconds: 0,
      requests: emptyGithubRequestCounts(),
    },
    budgets,
  ).map((failure) => failure.replace('hot ', `${action} `));
  if (counts.reconciles > budgets.actionReconciles) {
    failures.push(
      `${action} reconciles ${counts.reconciles} > ${budgets.actionReconciles}`,
    );
  }
  return failures;
}

/**
 * Rebuilds stay at or under the scenario cap. Cold and warm leave room for a
 * GitHub load redraw without requiring that exact count. Actions use the
 * tighter caps.
 */
export function rebuildFailures(
  sample: LivePerfSample,
  budgets: LivePerfBudgets,
): string[] {
  const limits = limitsFor(sample.scenario, budgets);
  const failures: string[] = [];
  if (sample.treeRebuilds > limits.treeRebuilds) {
    failures.push(
      `${sample.scenario} treeRebuilds ${sample.treeRebuilds} > ${limits.treeRebuilds}`,
    );
  }
  if (sample.panelRebuilds > limits.panelRebuilds) {
    failures.push(
      `${sample.scenario} panelRebuilds ${sample.panelRebuilds} > ${limits.panelRebuilds}`,
    );
  }
  return failures;
}

/** In-page navigation churns GitHub's own panels. Fail only when rows stay gone. */
export function hotLossFailures(sample: LivePerfSample): string[] {
  const failures: string[] = [];
  if (sample.treeNetLoss > 0) {
    failures.push(`${sample.scenario} treeNetLoss ${sample.treeNetLoss} > 0`);
  }
  if (sample.panelNetLoss > 0) {
    failures.push(`${sample.scenario} panelNetLoss ${sample.panelNetLoss} > 0`);
  }
  return failures;
}

/** Median timings and redraw volume. Durations are noisy; rebuilds are not. */
export function medianBudgetFailures(
  samples: readonly LivePerfSample[],
  budgets: LivePerfBudgets,
): string[] {
  if (samples.length === 0) return ['no samples'];
  const sample = medianSample(samples);
  const limits = limitsFor(sample.scenario, budgets);
  return (
    [
      'firstRenderSeconds',
      'menuOpenSeconds',
      'panelsSeconds',
      'reconciles',
      'domMutations',
    ] as const
  )
    .filter((metric) => sample[metric] > limits[metric])
    .map(
      (metric) => `${sample.scenario} ${metric} ${sample[metric]} > ${limits[metric]}`,
    );
}

export function livePerfSummary(
  report: { prUrl: string; githubChurn: Record<LiveStep, ChurnSamples> } & Record<
    LivePerfScenario,
    LivePerfSample[]
  >,
): string {
  const churnRows = liveSteps.map((step) => {
    const { withDiffseek, github, difference } = churnMedians(report.githubChurn[step]);
    const cells = Object.keys(difference).map((key) => {
      const metric = key as keyof GithubChurn;
      return `${withDiffseek[metric]} / ${github[metric]} / ${difference[metric]}`;
    });
    return `| ${step} | ${cells.join(' | ')} |`;
  });
  const rows = livePerfScenarios.map((scenario) => {
    const medianRow = medianSample(report[scenario]);
    const { requests } = medianRow;
    return {
      timing: `| ${scenario} | ${medianRow.firstRenderSeconds} | ${medianRow.menuOpenSeconds} | ${medianRow.panelsSeconds} | ${medianRow.reconciles} | ${medianRow.domMutations} | ${medianRow.treeRebuilds} | ${medianRow.panelRebuilds} | ${medianRow.treeRowsRemoved} | ${medianRow.treeRowsReadded} | ${medianRow.panelsRemoved} | ${medianRow.panelsReadded} | ${medianRow.treeNetLoss} | ${medianRow.panelNetLoss} |`,
      requests: `| ${scenario} | ${requests.total} | ${requests.search} | ${requests.metadata} | ${requests.other} |`,
    };
  });
  return [
    `### DiffSeek live performance`,
    '',
    report.prUrl,
    '',
    '| scenario | first render s | menu s | panels s | reconciles | DOM mutations | tree rebuilds | panel rebuilds | tree removed | tree re-added | panels removed | panels re-added | tree net loss | panel net loss |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows.map((row) => row.timing),
    '',
    '| scenario | github.com requests | /search | raw or blob metadata | other |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...rows.map((row) => row.requests),
    '',
    'Durations and request counts are medians. The total counts github.com plus a raw.githubusercontent.com read of .gitattributes or CODEOWNERS. Metadata is a raw or blob fetch of those files. Other is the rest of the total.',
    'Cold and warm tree rebuilds and diff-panel rebuilds must stay within their caps (a GitHub load redraw may be present or absent). Hot and restored ignore mass removal and fail only when a row removed after the first DiffSeek control is still gone 500 ms later.',
    '',
    '| step | page mutations | panels removed | panels re-added | tree rows removed | tree rows re-added |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...churnRows,
    '',
    'Each cell is the DiffSeek median / the GitHub-only median / their difference. Page mutations and rows removed are budgeted on the difference. Toggle-filter and unmark have no GitHub-only form, so GitHub alone counts zero.',
    '',
  ].join('\n');
}

export function parseStorageCookies(raw: unknown): CookieLike[] {
  if (!isRecord(raw) || !Array.isArray(raw.cookies)) {
    throw new Error('storageState JSON must include a cookies array');
  }
  return raw.cookies.map((cookie, index) => readCookie(cookie, index));
}

/** Cursor/GitHub secrets inject JSON; local runs usually pass a file path. */
export function isInlineStorageState(source: string): boolean {
  return source.trimStart().startsWith('{');
}

export function parseInlineStorageState(source: string): unknown {
  return JSON.parse(source);
}

function readCookie(cookie: unknown, index: number): CookieLike {
  if (!isRecord(cookie)) {
    throw new Error(`storageState cookies[${index}] is invalid`);
  }
  if (typeof cookie.name !== 'string' || typeof cookie.value !== 'string') {
    throw new Error(`storageState cookies[${index}] is missing name/value`);
  }
  if (typeof cookie.domain !== 'string') {
    throw new Error(`storageState cookies[${index}] is missing domain`);
  }
  const parsed: CookieLike = {
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
  };
  if (typeof cookie.path === 'string') parsed.path = cookie.path;
  if (typeof cookie.expires === 'number') parsed.expires = cookie.expires;
  if (typeof cookie.httpOnly === 'boolean') parsed.httpOnly = cookie.httpOnly;
  if (typeof cookie.secure === 'boolean') parsed.secure = cookie.secure;
  if (
    cookie.sameSite === 'Strict' ||
    cookie.sameSite === 'Lax' ||
    cookie.sameSite === 'None'
  ) {
    parsed.sameSite = cookie.sameSite;
  }
  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function githubRequestKind(url: string): 'search' | 'metadata' | 'other' | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const github = parsed.hostname === 'github.com';
  const rawHost = parsed.hostname === 'raw.githubusercontent.com';
  if (!github && !rawHost) return null;
  if (
    github &&
    (parsed.pathname === '/search' || parsed.pathname.startsWith('/search/'))
  ) {
    return 'search';
  }
  if (isRawOrBlobMetadata(parsed)) return 'metadata';
  return github ? 'other' : null;
}

function isRawOrBlobMetadata(parsed: URL): boolean {
  let path = parsed.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    path = parsed.pathname;
  }
  const metadataFile = path.endsWith('/.gitattributes') || path.endsWith('/CODEOWNERS');
  if (!metadataFile) return false;
  if (parsed.hostname === 'raw.githubusercontent.com') return true;
  return path.includes('/raw/') || path.includes('/blob/');
}

function numberEnv(value: string | undefined, fallback: number): number {
  if (value == null || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

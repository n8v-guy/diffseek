import { markViewed, type ActionResult, type PageSnapshot } from '@diffseek/github';

type SupportedSnapshot = Extract<PageSnapshot, { supported: true }>;

export type ViewedCommand = {
  reviewKey: string;
  generation: number;
  viewed: boolean;
  paths: string[];
};

type CurrentReviewState = {
  reviewKey: string;
  generation: number;
  snapshot: SupportedSnapshot;
};

type ViewedActionExecutorOptions = {
  current: () => CurrentReviewState | null;
  beforeExecute?: () => Promise<void>;
  markFile?: typeof markViewed;
  onConfirmed?: (path: string, viewed: boolean) => void;
};

export class ViewedActionExecutor {
  private tail: Promise<unknown> = Promise.resolve();
  private epoch = 0;
  private active: AbortController | null = null;
  private readonly revisions = new Map<string, number>();
  private readonly options: ViewedActionExecutorOptions;

  constructor(options: ViewedActionExecutorOptions) {
    this.options = options;
  }

  enqueue(command: ViewedCommand): Promise<ActionResult | null> {
    const epoch = this.epoch;
    const revisions = new Map(command.paths.map((path) => [path, this.revision(path)]));
    const result = this.tail.then(() => this.execute(command, epoch, revisions));
    this.tail = result.catch(() => undefined);
    return result;
  }

  invalidate(path: string): void {
    this.revisions.set(path, this.revision(path) + 1);
  }

  cancel(): void {
    this.epoch += 1;
    this.active?.abort();
    this.active = null;
  }

  private async execute(
    command: ViewedCommand,
    epoch: number,
    revisions: ReadonlyMap<string, number>,
  ): Promise<ActionResult | null> {
    if (epoch !== this.epoch) return null;
    await this.options.beforeExecute?.();
    if (epoch !== this.epoch) return null;
    const controller = new AbortController();
    this.active = controller;
    const result: ActionResult = {
      requested: command.paths.length,
      completed: [],
      failed: [],
    };

    for (const path of command.paths) {
      if (epoch !== this.epoch) return null;
      if (revisions.get(path) !== this.revision(path)) continue;
      const current = this.snapshotFor(command);
      if (!current) return null;

      const completed = await (this.options.markFile ?? markViewed)(
        current,
        path,
        command.viewed,
        { signal: controller.signal },
      );
      if (epoch !== this.epoch || !this.snapshotFor(command)) return null;
      if (completed) this.options.onConfirmed?.(path, command.viewed);
      (completed ? result.completed : result.failed).push(path);
    }

    this.active = null;
    return result;
  }

  private snapshotFor({
    reviewKey,
    generation,
  }: ViewedCommand): SupportedSnapshot | undefined {
    const current = this.options.current();
    if (current?.reviewKey !== reviewKey || current.generation !== generation) return;
    return current.snapshot;
  }

  private revision(path: string): number {
    return this.revisions.get(path) ?? 0;
  }
}

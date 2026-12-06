import {
  markViewed,
  type ActionResult,
  type PageSnapshot,
} from '@diffseek/github';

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
};

export class ViewedActionExecutor {
  private tail: Promise<unknown> = Promise.resolve();
  private epoch = 0;
  private active: AbortController | null = null;
  private readonly revisions = new Map<string, number>();
  private readonly current: () => CurrentReviewState | null;
  private readonly beforeExecute: () => Promise<void>;
  private readonly markFile: typeof markViewed;

  constructor(options: ViewedActionExecutorOptions) {
    this.current = options.current;
    this.beforeExecute = options.beforeExecute ?? (() => Promise.resolve());
    this.markFile = options.markFile ?? markViewed;
  }

  enqueue(command: ViewedCommand): Promise<ActionResult | null> {
    const epoch = this.epoch;
    const revisions = new Map(
      command.paths.map((path) => [path, this.revision(path)]),
    );
    const result = this.tail.then(() =>
      this.execute(command, epoch, revisions),
    );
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
    await this.beforeExecute();
    if (epoch !== this.epoch) return null;
    const controller = new AbortController();
    this.active = controller;
    const result: ActionResult = {
      requested: command.paths.length,
      completed: [],
      failed: [],
    };

    for (const path of command.paths) {
      if (this.superseded(epoch, controller.signal)) return null;
      if (revisions.get(path) !== this.revision(path)) continue;
      const current = this.current();
      if (
        !current ||
        current.reviewKey !== command.reviewKey ||
        current.generation !== command.generation
      ) {
        return null;
      }

      const completed = await this.markFile(
        current.snapshot, path, command.viewed, { signal: controller.signal },
      );
      if (this.superseded(epoch, controller.signal) || !this.isCurrent(command)) return null;
      (completed ? result.completed : result.failed).push(path);
    }

    if (this.active === controller) this.active = null;
    return result;
  }

  private superseded(epoch: number, signal: AbortSignal): boolean {
    return signal.aborted || epoch !== this.epoch;
  }

  private isCurrent(command: ViewedCommand): boolean {
    const current = this.current();
    return (
      current?.reviewKey === command.reviewKey &&
      current.generation === command.generation
    );
  }

  private revision(path: string): number {
    return this.revisions.get(path) ?? 0;
  }
}

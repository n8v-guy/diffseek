/** How long the page must stay quiet before one reread of a due metadata entry. */
export const metadataQuietMs = 3_000;

export type QuietClock = {
  arm(run: () => void): void;
  cancel(): void;
};

export function browserQuiet(view: Window, delayMs: number): QuietClock {
  let timer: number | undefined;
  return {
    arm(run) {
      this.cancel();
      timer = view.setTimeout(run, delayMs);
    },
    cancel() {
      if (timer === undefined) return;
      view.clearTimeout(timer);
      timer = undefined;
    },
  };
}

type QuietRevalidate = {
  /** A native page change. Resets the quiet wait, and may arm another attempt. */
  activity(): void;
  noteStale(): void;
  cancel(): void;
};

/**
 * One reread after the page has been quiet. It does not poll while the page
 * stays still, including after a failed reread.
 */
export function quietRevalidate(
  clock: QuietClock,
  onQuiet: () => void,
): QuietRevalidate {
  let due = false;
  return {
    activity() {
      if (due) clock.arm(onQuiet);
    },
    noteStale() {
      if (due) return;
      due = true;
      clock.arm(onQuiet);
    },
    cancel() {
      due = false;
      clock.cancel();
    },
  };
}

const idleClock: QuietClock = {
  arm() {},
  cancel() {},
};

/** The review clock: an injected clock, the browser timer, or a no-op without a window. */
export function sessionQuiet(
  root: Document,
  clock: QuietClock | undefined,
  onQuiet: () => void,
): QuietRevalidate {
  const view = root.defaultView;
  return quietRevalidate(
    clock ?? (view ? browserQuiet(view, metadataQuietMs) : idleClock),
    onQuiet,
  );
}

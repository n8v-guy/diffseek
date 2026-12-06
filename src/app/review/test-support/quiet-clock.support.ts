import type { QuietClock } from '../quiet-revalidate';

export function manualClock(): QuietClock & { fire: () => void; armed: () => boolean } {
  let run: (() => void) | undefined;
  return {
    arm(next) {
      run = next;
    },
    cancel() {
      run = undefined;
    },
    fire() {
      const current = run;
      run = undefined;
      current?.();
    },
    armed: () => run !== undefined,
  };
}

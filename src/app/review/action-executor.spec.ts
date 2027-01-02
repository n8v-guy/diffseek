import { beforeEach, describe, expect, it, vi } from 'vitest';

import { markViewed, scanPage } from '@diffseek/github';
import fixture from '@diffseek/github/review-page/fixtures/github-pr.html?raw';

import { ViewedActionExecutor } from './action-executor';

describe('ViewedActionExecutor', () => {
  beforeEach(() => {
    document.documentElement.innerHTML = fixture;
  });

  it('waits for UI paint before starting a queued command', async () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    let painted: (() => void) | undefined;
    let started!: () => void;
    const executeStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const beforeExecute = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          painted = resolve;
          started();
        }),
    );
    const markFile = vi.fn().mockResolvedValue(true);
    const executor = new ViewedActionExecutor({
      current: () => ({
        reviewKey: 'octo/repo#1',
        generation: 0,
        snapshot,
      }),
      beforeExecute,
      markFile,
    });

    const result = executor.enqueue({
      reviewKey: 'octo/repo#1',
      generation: 0,
      viewed: true,
      paths: ['src/app.ts'],
    });
    await executeStarted;
    expect(beforeExecute).toHaveBeenCalledOnce();

    expect(markFile).not.toHaveBeenCalled();
    painted?.();
    await result;

    expect(markFile).toHaveBeenCalledOnce();
  });

  it('preserves opposing command order while GitHub commits asynchronously', async () => {
    const firstSnapshot = scanPage(document);
    if (!firstSnapshot.supported) throw new Error(firstSnapshot.reason);
    const button = firstSnapshot.viewedControl('src/app.ts');
    if (!button) throw new Error('Missing viewed control');

    let firstClicked: (() => void) | undefined;
    const clicked = new Promise<void>((resolve) => {
      firstClicked = resolve;
    });
    const nativeStates: boolean[] = [];
    button.addEventListener('click', () => {
      const next = button.getAttribute('aria-pressed') !== 'true';
      nativeStates.push(next);
      if (nativeStates.length === 1) {
        firstClicked?.();
        return;
      }
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', 'Not Viewed');
    });

    const executor = new ViewedActionExecutor({
      current: () => {
        const snapshot = scanPage(document);
        return snapshot.supported
          ? { reviewKey: 'octo/repo#1', generation: 0, snapshot }
          : null;
      },
      markFile: (snapshot, path, viewed) =>
        markViewed(snapshot, path, viewed, { timeoutMs: 50 }),
    });
    const mark = executor.enqueue({
      reviewKey: 'octo/repo#1',
      generation: 0,
      viewed: true,
      paths: ['src/app.ts'],
    });
    const unmark = executor.enqueue({
      reviewKey: 'octo/repo#1',
      generation: 0,
      viewed: false,
      paths: ['src/app.ts'],
    });

    await clicked;
    expect(nativeStates).toEqual([true]);
    button.setAttribute('aria-pressed', 'true');
    button.setAttribute('aria-label', 'Viewed');
    await Promise.all([mark, unmark]);

    expect(nativeStates).toEqual([true, false]);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Not Viewed');
  });

  it('skips a pending path superseded by a native action', async () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    let finishFirst: (() => void) | undefined;
    const firstPending = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    let firstCalled!: () => void;
    const firstCall = new Promise<void>((resolve) => {
      firstCalled = resolve;
    });
    const markFile = vi.fn(async (_snapshot, path: string) => {
      firstCalled();
      if (path === 'src/app.ts') await firstPending;
      return true;
    });
    const executor = new ViewedActionExecutor({
      current: () => ({
        reviewKey: 'octo/repo#1',
        generation: 0,
        snapshot,
      }),
      markFile,
    });
    const result = executor.enqueue({
      reviewKey: 'octo/repo#1',
      generation: 0,
      viewed: true,
      paths: ['src/app.ts', 'src/new.ts'],
    });
    await firstCall;
    expect(markFile).toHaveBeenCalledOnce();

    executor.invalidate('src/new.ts');
    finishFirst?.();

    await expect(result).resolves.toMatchObject({
      requested: 2,
      completed: ['src/app.ts'],
      failed: [],
    });
    expect(markFile).toHaveBeenCalledOnce();
  });

  it('continues a batch after a file loses its native control', async () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    snapshot.viewedControl('src/app.ts')?.remove();
    const next = snapshot.viewedControl('src/new.ts');
    next?.addEventListener('click', () => {
      next.setAttribute('aria-pressed', 'true');
      next.setAttribute('aria-label', 'Viewed');
    });
    const reviewKey = 'octo/repo#1';
    const executor = new ViewedActionExecutor({
      current: () => ({ reviewKey, generation: 0, snapshot }),
    });

    await expect(
      executor.enqueue({
        reviewKey,
        generation: 0,
        viewed: true,
        paths: ['src/app.ts', 'src/new.ts'],
      }),
    ).resolves.toEqual({
      requested: 2,
      completed: ['src/new.ts'],
      failed: ['src/app.ts'],
    });
    expect(next?.getAttribute('aria-label')).toBe('Viewed');
  });

  it('cancels an active command and drops commands already queued behind it', async () => {
    const snapshot = scanPage(document);
    if (!snapshot.supported) throw new Error(snapshot.reason);
    const executor = new ViewedActionExecutor({
      current: () => ({
        reviewKey: 'octo/repo#1',
        generation: 0,
        snapshot,
      }),
      markFile: async (_snapshot, _path, _viewed, options) =>
        new Promise((resolve) => {
          options?.signal?.addEventListener('abort', () => resolve(false), {
            once: true,
          });
        }),
    });
    const active = executor.enqueue({
      reviewKey: 'octo/repo#1',
      generation: 0,
      viewed: true,
      paths: ['src/app.ts'],
    });
    const queued = executor.enqueue({
      reviewKey: 'octo/repo#1',
      generation: 0,
      viewed: false,
      paths: ['src/new.ts'],
    });

    await Promise.resolve();
    executor.cancel();

    await expect(active).resolves.toBeNull();
    await expect(queued).resolves.toBeNull();
  });
});

export async function nextReconcile(action?: () => void | Promise<void>): Promise<void> {
  const ready = new Promise<void>((resolve) => {
    document.addEventListener('diffseek-reconciled', () => resolve(), { once: true });
  });
  await action?.();
  await ready;
}

export function afterDomChange(action: () => void): Promise<void> {
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    action();
  });
}

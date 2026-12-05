export async function nextReconcile(action?: () => void | Promise<void>): Promise<void> {
  const ready = new Promise<void>((resolve) => {
    document.addEventListener('diffseek-reconciled', () => resolve(), { once: true });
  });
  await action?.();
  await ready;
}

import { syncAttribute } from '../sync-attribute';

import { applyCheckedState } from './filter-default-state';
import type { MenuRowModel, MenuSectionModel } from './filter-menu-model';
import { onlyFocusApplied, syncAlwaysRead } from './filter-shortcuts';
import { configureViewedAction, syncCountText } from './menu-viewed-action';

export const filtersRootSelector = '[data-diffseek="filters"]';

export function syncMenuItemDisabled(
  button: HTMLButtonElement,
  disabled: boolean,
): void {
  button.toggleAttribute('disabled', disabled);
  syncAttribute(button, 'aria-disabled', disabled ? 'true' : null);
  syncAttribute(button, 'aria-busy', disabled ? 'true' : null);
}

export function patchFilterMenu(
  root: HTMLElement,
  sections: MenuSectionModel[],
  resetEnabled: boolean,
): boolean {
  const rows = sections.flatMap((section) => section.rows);
  const buttons = [
    ...root.querySelectorAll<HTMLButtonElement>(
      '[data-filter-kind][data-filter-value]',
    ),
  ];
  if (buttons.length !== rows.length) return false;
  for (const [index, row] of rows.entries()) {
    const button = buttons[index];
    if (
      !button ||
      button.dataset.filterKind !== row.facet ||
      button.dataset.filterValue !== row.value
    ) {
      return false;
    }
    const section = button.closest('.diffseek-menu-section');
    if (
      section &&
      (section.querySelector('[data-filter-all]') != null) !==
        (row.excluded.size > 0)
    ) {
      return false;
    }
  }
  const reset = root.querySelector<HTMLButtonElement>('[data-reset-filters]');
  if (!reset) return false;

  for (const [index, row] of rows.entries()) {
    if (!patchRow(buttons[index], row)) return false;
  }
  reset.toggleAttribute('disabled', !resetEnabled);
  return true;
}

function patchAlwaysRead(
  rowElement: HTMLElement,
  row: MenuRowModel,
): boolean {
  const alwaysRead = rowElement.querySelector<HTMLButtonElement>(
    '[data-diffseek-always-read]',
  );
  if (row.autoView === undefined) return alwaysRead == null;
  if (!alwaysRead) return false;
  alwaysRead.toggleAttribute('disabled', row.disabled === true);
  syncAlwaysRead(alwaysRead, row.autoView);
  return true;
}

function patchOnly(
  rowElement: HTMLElement,
  row: MenuRowModel,
): boolean {
  const only = rowElement.querySelector<HTMLButtonElement>('[data-filter-only]');
  const values = row.onlyValues;
  if (!values) return only == null;
  if (!only) return false;
  syncAttribute(
    only,
    'aria-pressed',
    String(onlyFocusApplied(row.value, values, row.excluded)),
  );
  return true;
}

function patchRow(
  button: HTMLButtonElement | undefined,
  row: MenuRowModel,
): boolean {
  if (!button) return false;
  const rowElement = button.closest('.diffseek-menu-row');
  if (!(rowElement instanceof HTMLElement)) return false;
  applyCheckedState(button, row);
  if (!patchAlwaysRead(rowElement, row)) return false;
  if (!patchOnly(rowElement, row)) return false;
  syncMenuItemDisabled(button, row.disabled === true);
  const onViewed = row.onViewed;
  const counter = rowElement.querySelector<HTMLElement>('.diffseek-menu-count');
  const viewedAction = rowElement.querySelector<HTMLButtonElement>(
    '[data-diffseek-menu-viewed-action]',
  );
  const countAction = rowElement.querySelector<HTMLButtonElement>(
    '[data-diffseek-menu-count-action]',
  );
  if (row.paths.length > 0 && onViewed) {
    if (!countAction || !viewedAction) return false;
    const actionOptions = { ...row, onViewed };
    syncCountText(countAction, row.count);
    configureViewedAction(countAction, actionOptions);
    configureViewedAction(viewedAction, actionOptions);
    return true;
  }
  if (countAction || viewedAction) return false;
  if (counter) {
    syncCountText(counter, row.count);
    return true;
  }
  return false;
}

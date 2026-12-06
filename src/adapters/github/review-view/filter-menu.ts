import type { MenuPlan } from '@diffseek/review';

import { resetFiltersButton } from './filter-button-reset';
import {
  applyCheckedState,
  cycleFilterDefault,
} from './filter-default-state';
import {
  itemKey,
  moveFocus,
} from './filter-menu-keyboard';
import {
  type FilterMenuOptions,
  type MenuRowModel,
  menuRowModels,
} from './filter-menu-model';
import {
  filtersRootSelector,
  patchFilterMenu,
  syncMenuItemDisabled,
} from './filter-menu-patch';
import { resetTransientExclusions } from './filter-reset';
import {
  alwaysReadAction,
  itemOnlyAction,
  sectionAllAction,
} from './filter-shortcuts';
import {
  menuViewedCounter,
  menuViewedOverlay,
} from './menu-viewed-action';
import { showHideNow } from './review-ui';

const ownedRoots = new WeakMap<HTMLElement, HTMLElement>();

export function menuNeedsRepair(menu: HTMLElement): boolean {
  const owned = ownedRoots.get(menu);
  return owned?.parentElement !== menu || [...menu.children].some((child) =>
    child instanceof HTMLElement && child !== owned && (child.matches(filtersRootSelector) || child.hidden === false),
  );
}

export function mountFilterMenu(
  menu: HTMLElement,
  plan: MenuPlan,
  options: FilterMenuOptions,
): void {
  if (menu.dataset.diffseekMenuOwned !== 'true' && clearNativeFilters(menu)) return;
  const focused = focusedItem(menu);
  const owned = ownedRoots.get(menu);
  const mounted = owned?.parentElement === menu ? owned : undefined;
  takeOverMenu(menu, mounted);
  const sections = menuRowModels(plan, options);
  if (mounted && patchFilterMenu(mounted, sections, plan.reset)) return;
  mounted?.remove();

  const root = document.createElement('li');
  root.dataset.diffseek = 'filters';
  root.setAttribute('role', 'none');
  appendResetFilters(root, plan.reset, options);
  const content = document.createElement('div');
  content.className = 'diffseek-menu-content';
  root.append(content);

  for (const block of sections) {
    if (!block.heading) {
      for (const row of block.rows) appendItem(content, row);
      continue;
    }
    appendSeparator(content);
    appendSection(content, block.heading, block.rows, block.all === true);
  }

  root.addEventListener('keydown', moveFocus);
  menu.append(root);
  ownedRoots.set(menu, root);
  if (focused) {
    [...root.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => itemKey(button) === focused)
      ?.focus();
  }
}

function appendSection(
  root: HTMLElement,
  heading: string,
  rows: MenuRowModel[],
  all: boolean,
): void {
  const first = rows[0];
  const section = document.createElement('section');
  section.className = 'diffseek-menu-section';
  const titleRow = document.createElement('div');
  titleRow.className = 'diffseek-menu-section-title';
  const title = document.createElement('h3');
  title.textContent = heading;
  titleRow.append(title);
  if (first && all) {
    titleRow.append(
      sectionAllAction({
        excluded: first.excluded,
        heading,
        onChange: first.onChange,
      }),
    );
  }
  section.append(titleRow);
  for (const row of rows) appendItem(section, row);
  root.append(section);
}

function appendItem(root: HTMLElement, options: MenuRowModel): void {
  const row = document.createElement('div');
  row.className = 'diffseek-menu-row';
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'diffseek-menu-item';
  item.setAttribute('role', 'menuitemcheckbox');
  item.dataset.filterKind = options.facet;
  item.dataset.filterValue = options.value;
  applyCheckedState(item, options);
  syncMenuItemDisabled(item, options.disabled === true);
  const text = document.createElement('span');
  text.textContent = options.label;
  item.append(text);
  item.addEventListener('click', () => {
    if (item.disabled) return;
    const checked = cycleFilterDefault(options);
    if (checked) {
      applyCheckedState(item, { facet: options.facet, checked });
      if (checked === 'false') {
        showHideNow(item.ownerDocument);
      }
      options.onChange();
      return;
    }
    if (options.excluded.has(options.value)) {
      options.excluded.delete(options.value);
    } else {
      options.excluded.add(options.value);
    }
    item.setAttribute(
      'aria-checked',
      String(!options.excluded.has(options.value)),
    );
    options.onChange();
  });
  row.append(item);
  const defaults = options.filterDefaults;
  if (options.autoView !== undefined && defaults) {
    row.append(
      alwaysReadAction({
        enabled: options.autoView,
        disabled: options.disabled === true,
        onToggle: (enabled) => {
          if (enabled) defaults.viewed.add('generated');
          else defaults.viewed.delete('generated');
          options.onAlwaysReadChange?.(enabled);
          options.onChange();
        },
      }),
    );
  }
  if (options.onlyValues) {
    row.append(
      itemOnlyAction({
        excluded: options.excluded,
        label: options.label,
        onChange: options.onChange,
        value: options.value,
        values: options.onlyValues,
      }),
    );
  }
  const onViewed = options.onViewed;
  if (options.paths.length > 0 && onViewed) {
    const actionOptions = { ...options, onViewed };
    row.append(menuViewedCounter(actionOptions), menuViewedOverlay(actionOptions));
  } else {
    const counter = document.createElement('span');
    counter.className = 'diffseek-menu-count';
    counter.textContent = options.count;
    row.append(counter);
  }
  root.append(row);
}

function appendSeparator(root: HTMLElement): void {
  const separator = document.createElement('div');
  separator.dataset.diffseekSeparator = 'true';
  separator.setAttribute('role', 'separator');
  root.append(separator);
}

function appendResetFilters(
  root: HTMLElement,
  enabled: boolean,
  options: FilterMenuOptions,
): void {
  const reset = resetFiltersButton();
  reset.toggleAttribute('disabled', !enabled);
  reset.setAttribute('role', 'menuitem');
  reset.addEventListener('click', () => {
    // Reset disables itself, so focus moves to the first row first.
    root.querySelector<HTMLButtonElement>('[data-filter-kind]')?.focus();
    resetTransientExclusions(options.filters, options.filterDefaults);
    options.onChange();
  });
  root.append(reset);
}

function focusedItem(menu: HTMLElement): string | null {
  const active = menu.ownerDocument.activeElement;
  return active instanceof HTMLButtonElement &&
    active.closest(filtersRootSelector)
    ? itemKey(active)
    : null;
}

function clearNativeFilters(menu: HTMLElement): boolean {
  const clear = [...menu.querySelectorAll<HTMLElement>('button, [role="menuitem"]')]
    .find(
      (item) =>
        !item.closest(filtersRootSelector) &&
        item.textContent.trim() === 'Clear filters',
    );
  if (!clear) {
    delete menu.dataset.diffseekNativeClearing;
    return false;
  }
  if (!menu.dataset.diffseekNativeClearing) {
    menu.dataset.diffseekNativeClearing = 'true';
    clear.click();
  }
  return true;
}

function takeOverMenu(menu: HTMLElement, owned: HTMLElement | undefined): void {
  if (menu.dataset.diffseekMenuOwned !== 'true') menu.dataset.diffseekMenuOwned = 'true';
  for (const child of [...menu.children]) {
    if (!(child instanceof HTMLElement) || child === owned) continue;
    if (child.matches(filtersRootSelector)) child.remove();
    else if (child.hidden === false) {
      child.dataset.diffseekNativeHidden = 'true';
      child.hidden = true;
    }
  }
}

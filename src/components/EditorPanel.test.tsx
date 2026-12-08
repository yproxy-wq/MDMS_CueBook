// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { EditorPanel } from './EditorPanel';

let container: HTMLDivElement;
let root: Root;
const close = vi.fn();
async function show(isOpen: boolean, expanded = false) {
  await act(() => root.render(<>
    <button id="origin">本文を編集</button>
    <div id="performance"><details><summary>GMメモ</summary>進行中</details></div>
    <EditorPanel isOpen={isOpen} expanded={expanded} onClose={close} onToggleExpanded={() => {}}>
      <input aria-label="下書き" defaultValue="原文" />
    </EditorPanel>
  </>));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  close.mockClear();
  container = document.createElement('div'); document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => { await act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it('keeps the performance and draft mounted through expanding and closing', async () => {
  await show(false);
  expect(container.querySelector('input')).toBeNull();
  const origin = container.querySelector<HTMLButtonElement>('#origin')!;
  origin.focus();
  const performance = container.querySelector<HTMLElement>('#performance')!;
  performance.scrollTop = 180;
  performance.querySelector('details')!.open = true;
  await show(true);
  const draft = container.querySelector<HTMLInputElement>('input')!;
  draft.value = '編集中の内容';
  await show(true, true);
  await show(false);
  expect(document.activeElement).toBe(origin);
  expect(container.querySelector('#scenario-editor-panel')?.hasAttribute('hidden')).toBe(true);
  await show(true);
  expect(container.querySelector('input')).toBe(draft);
  expect(draft.value).toBe('編集中の内容');
  expect(container.querySelector('#performance')).toBe(performance);
  expect(performance.scrollTop).toBe(180);
  expect(performance.querySelector('details')!.open).toBe(true);
});

it('blurs an edited field before closing with Escape', async () => {
  await show(true);
  const draft = container.querySelector<HTMLInputElement>('input')!;
  draft.focus();
  const blur = vi.fn();
  draft.addEventListener('blur', blur);
  await act(() => draft.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(blur).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(blur.mock.invocationCallOrder[0]).toBeLessThan(close.mock.invocationCallOrder[0]);
});

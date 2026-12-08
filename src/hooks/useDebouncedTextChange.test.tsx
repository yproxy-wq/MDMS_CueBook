// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useDebouncedTextChange } from './useDebouncedTextChange';

let container: HTMLDivElement;
let root: Root;
function Draft({ onChange }: { onChange: (value: string) => void }) {
  const { schedule, flush } = useDebouncedTextChange(onChange);
  return <input onInput={event => schedule(event.currentTarget.value)} onBlur={flush} />;
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.useFakeTimers();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(() => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('flushes pending text on blur using the latest update handler exactly once', async () => {
  const oldUpdate = vi.fn(); const latestUpdate = vi.fn();
  await act(() => root.render(<Draft onChange={oldUpdate} />));
  const input = container.querySelector('input')!;
  await act(() => { input.focus(); input.value = '修正した台本'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(() => vi.advanceTimersByTime(400));
  expect(oldUpdate).not.toHaveBeenCalled();
  await act(() => root.render(<Draft onChange={latestUpdate} />));
  await act(() => input.blur());
  await act(() => vi.advanceTimersByTime(600));
  expect(oldUpdate).not.toHaveBeenCalled();
  expect(latestUpdate).toHaveBeenCalledExactlyOnceWith('修正した台本');
});

it('discards a removed editor pending callback instead of applying it to another scenario', async () => {
  const update = vi.fn();
  await act(() => root.render(<Draft onChange={update} />));
  const input = container.querySelector('input')!;
  await act(() => { input.value = '別シナリオに混ぜない'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(() => root.render(null));
  await act(() => vi.advanceTimersByTime(600));
  expect(update).not.toHaveBeenCalled();
});

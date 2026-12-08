// @vitest-environment jsdom
import React, { act, lazy, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DeferredContent } from './DeferredContent';

it('loads only on first opening and retains drafts without remounting', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const mounted = vi.fn(); const unmounted = vi.fn();
  function Content() { useEffect(() => { mounted(); return unmounted; }, []); return <input defaultValue="原文" />; }
  const load = vi.fn(async () => ({ default: Content }));
  const Child = lazy(load); const container = document.createElement('div'); const root = createRoot(container);
  const show = async (active: boolean) => { await act(() => root.render(<DeferredContent active={active}><Child /></DeferredContent>)); };
  try {
    await show(false); expect(load).not.toHaveBeenCalled();
    await show(true); expect(load).toHaveBeenCalledOnce();
    const input = container.querySelector('input')!; input.value = '保存待ちの入力';
    await show(false); await show(true);
    expect(container.querySelector('input')).toBe(input);
    expect(input.value).toBe('保存待ちの入力'); expect(mounted).toHaveBeenCalledOnce(); expect(unmounted).not.toHaveBeenCalled();
  } finally { await act(() => root.unmount()); vi.unstubAllGlobals(); }
});

// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { EasyEditorBlock } from './EasyEditorBlock';

it('reads formatting only for the selected editor, even with 20 mounted blocks', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const state = vi.fn(() => false); const value = vi.fn(() => '');
  Object.defineProperties(document, { queryCommandState: {configurable:true,value:state}, queryCommandValue: {configurable:true,value} });
  const container = document.createElement('div'); document.body.append(container); const root = createRoot(container);
  try {
    await act(() => root.render(<>{Array.from({length:20}, (_,i) => <EasyEditorBlock key={i} initialContent={`本文 ${i}`} onChange={() => {}} />)}</>));
    const editors = container.querySelectorAll('[contenteditable]');
    const range = document.createRange(); range.selectNodeContents(editors[7]);
    document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(range);
    await act(() => vi.runOnlyPendingTimers());
    state.mockClear(); value.mockClear();
    await act(() => document.dispatchEvent(new Event('selectionchange')));
    expect(state).toHaveBeenCalledTimes(10); expect(value).toHaveBeenCalledTimes(1);
    document.getSelection()!.removeAllRanges(); state.mockClear(); value.mockClear();
    await act(() => document.dispatchEvent(new Event('selectionchange')));
    expect(state).not.toHaveBeenCalled(); expect(value).not.toHaveBeenCalled();
  } finally { await act(() => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); }
});

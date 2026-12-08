// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { PhasesTab } from './PhasesTab';
import { INITIAL_SCENARIO } from '../../constants';
import type { Scenario } from '../../types';

const editorRenders = vi.hoisted(() => vi.fn());
vi.mock('./EasyEditorBlock', async importOriginal => {
  const original = await importOriginal<typeof import('./EasyEditorBlock')>();
  return { ...original, EasyEditorBlock: (props: React.ComponentProps<typeof original.EasyEditorBlock>) => {
    editorRenders(props.initialContent);
    return <original.EasyEditorBlock {...props} />;
  } };
});

let container: HTMLDivElement;
let root: Root;
const update = vi.fn();
const phase = { ...INITIAL_SCENARIO.phases[0], id: 'phase', script: '', timers: [], checklists: [] };
const scenario: Scenario = { ...INITIAL_SCENARIO, phases: [{ ...phase, scriptBlocks: [
  { id: 'one', type: 'markdown', content: '最初の本文' },
  { id: 'two', type: 'markdown', content: '別の本文' },
] }] };
async function show(value: Scenario) {
  await act(() => root.render(<PhasesTab scenario={value} onUpdate={update} collapsedPhases={new Set()}
    onToggleCollapse={() => {}} onSetAllCollapsed={() => {}} isVisible={false} />));
}
beforeEach(() => {
  Object.defineProperties(document, {
    queryCommandState: { configurable: true, value: () => false },
    queryCommandValue: { configurable: true, value: () => '' },
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.useFakeTimers(); update.mockClear();
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(() => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('flushes text before switching away and preserves another block updated during the debounce', async () => {
  await show(scenario);
  const input = container.querySelector<HTMLElement>('[aria-label="台本本文"]')!;
  await act(() => { input.focus(); input.innerHTML = '<p>入力中の本文</p>'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  const latest = { ...scenario, phases: [{ ...scenario.phases[0], name: '別操作で更新した名前', scriptBlocks: [
    scenario.phases[0].scriptBlocks![0], { id: 'two', type: 'markdown' as const, content: '別操作で更新した本文' },
  ] }] };
  await show(latest);
  await act(() => input.blur());
  await act(() => vi.advanceTimersByTime(600));
  expect(update).toHaveBeenCalledOnce();
  const edited = update.mock.calls[0][0].phases[0];
  expect(edited.name).toBe('別操作で更新した名前');
  expect(edited.scriptBlocks[0].content).toContain('入力中の本文');
  expect(edited.scriptBlocks[1].content).toBe('別操作で更新した本文');
});

it('allows editing legacy script text and migrates that text into a single block', async () => {
  await show({ ...scenario, phases: [{ ...phase, script: '古い形式の本文', scriptBlocks: [] }] });
  const input = container.querySelector<HTMLElement>('[aria-label="台本本文"]')!;
  expect(input.textContent).toContain('古い形式の本文');
  await act(() => { input.focus(); input.innerHTML = '<p>修正した本文</p>'; input.dispatchEvent(new Event('input', { bubbles: true })); input.blur(); });
  const edited = update.mock.calls[0][0].phases[0];
  expect(edited.script).toBe('');
  expect(edited.scriptBlocks).toHaveLength(1);
  expect(edited.scriptBlocks[0].content).toContain('修正した本文');
});

it('keeps unchanged text editors out of metadata and sibling block updates', async () => {
  await show(scenario);
  editorRenders.mockClear();
  const renamed = { ...scenario, phases: [{ ...scenario.phases[0], name: '名前だけ変更' }] };
  await show(renamed);
  expect(editorRenders).not.toHaveBeenCalled();
  await show({ ...renamed, phases: [{ ...renamed.phases[0], scriptBlocks: [
    scenario.phases[0].scriptBlocks![0], { id: 'two', type: 'markdown', content: '二つ目だけ変更' },
  ] }] });
  expect(editorRenders.mock.calls).toEqual([['二つ目だけ変更']]);
  expect(container.querySelectorAll('[aria-label="台本本文"]')[1].textContent).toContain('二つ目だけ変更');
});

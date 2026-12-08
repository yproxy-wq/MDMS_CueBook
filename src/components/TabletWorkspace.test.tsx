// @vitest-environment jsdom
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import TabletWorkspace from './TabletWorkspace';
import { INITIAL_SCENARIO } from '../constants';

it('retains the selected phase, panel state, and collapsed navigation while switching tabs', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const phases = INITIAL_SCENARIO.phases.slice(0, 2);
  const next = vi.fn();
  function StatefulPanel() {
    const [open, setOpen] = useState(false);
    return <button onClick={() => setOpen(!open)}>{open ? 'opened' : 'closed'}</button>;
  }
  function Fixture() {
    const [preview, setPreview] = useState(phases[0].id);
    return <TabletWorkspace phases={phases} currentPhaseId={phases[0].id} previewPhaseId={preview} onPhasePreview={setPreview} onNextPhase={next} script={<StatefulPanel />} audio={<StatefulPanel />} />;
  }
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  await act(() => root.render(<Fixture />));
  const click = async (element: Element | null) => { expect(element).not.toBeNull(); await act(() => (element as HTMLElement).click()); };
  await click(container.querySelectorAll('nav button')[2]);
  expect(container.textContent).toContain(`閲覧中：${phases[1].name}`);
  await click(container.querySelector('[aria-label="フェーズを番号のみ表示"]'));
  await click(container.querySelector('#tablet-script-panel button'));
  await click(container.querySelector('[role="tab"]:nth-child(2)'));
  await click(container.querySelector('#tablet-audio-panel button'));
  await click(container.querySelector('[role="tab"]:nth-child(1)'));
  expect(container.querySelector('#tablet-script-panel button')?.textContent).toBe('opened');
  expect(container.querySelector('#tablet-audio-panel button')?.textContent).toBe('opened');
  expect(container.querySelector('[aria-label="フェーズ名を表示"]')).not.toBeNull();
  expect(container.querySelectorAll('nav button')[2].getAttribute('aria-pressed')).toBe('true');
  await click(container.querySelector('[aria-label="フェーズ名を表示"]'));
  expect(container.querySelectorAll('nav button')[2].textContent).toContain(phases[1].name);
  await click([...container.querySelectorAll('button')].find(button => button.textContent === '進行中の台本へ') || null);
  expect(container.querySelectorAll('nav button')[1].getAttribute('aria-pressed')).toBe('true');
  expect(next).not.toHaveBeenCalled();
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('allows phase names to be expanded on a narrow screen', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const phases = INITIAL_SCENARIO.phases.slice(0, 2);
  await act(() => root.render(
    <TabletWorkspace phases={phases} currentPhaseId={phases[0].id} previewPhaseId={phases[0].id}
      onPhasePreview={vi.fn()} onNextPhase={vi.fn()} script={null} audio={null} />,
  ));
  const nav = container.querySelector('nav')!;
  expect(nav.className).toContain('w-16');
  expect(nav.textContent).not.toContain(phases[0].name);
  await act(() => (nav.querySelector('[aria-label="フェーズ名を表示"]') as HTMLButtonElement).click());
  expect(nav.className).toContain('w-48');
  expect(nav.textContent).toContain(phases[0].name);
  expect(nav.querySelector('.hidden')).toBeNull();
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

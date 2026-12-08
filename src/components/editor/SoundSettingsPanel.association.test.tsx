// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SoundSettingsPanel } from './SoundSettingsPanel';
import { SoundType, type Phase, type SoundConfig } from '../../types';

it('stores scenario and phase IDs from the association controls', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const update = vi.fn();
  const sound: SoundConfig = { id: 'sound', name: '音', url: '', type: SoundType.SE };
  const phases = [{ id: 'phase-id', name: '開始' } as Phase];
  const render = async (value: SoundConfig, title = '作品', phaseList = phases) => act(() => root.render(
    <SoundSettingsPanel
      sound={value} scenarioId="scenario-id" scenarioTitle={title} phases={phaseList}
      onUpdate={update} onRemove={vi.fn()} previewingSoundId={null} onTogglePreview={vi.fn()}
    />,
  ));
  const checkbox = (label: string) => [...host.querySelectorAll('label')]
    .find(element => element.textContent?.includes(label))!.querySelector('input')!;

  await render(sound);
  await act(() => checkbox('作品').click());
  expect(update).toHaveBeenLastCalledWith({ scenarioId: 'scenario-id', phaseIds: [] });
  await render({ ...sound, scenarioId: 'scenario-id', phaseIds: [] });
  await act(() => checkbox('P1').click());
  expect(update).toHaveBeenLastCalledWith({ phaseIds: ['phase-id'] });
  await render({ ...sound, scenarioId: 'scenario-id', phaseIds: ['phase-id'] }, '改名後', [
    { id: 'other', name: '追加' } as Phase,
    { id: 'phase-id', name: '改名' } as Phase,
  ]);
  expect(checkbox('P2').checked).toBe(true);
  expect(checkbox('P1').checked).toBe(false);
  await act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

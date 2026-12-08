// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import AudioConsole from './AudioConsole';
import { SoundType, type SoundConfig } from '../types';
import { type Phase } from '../types';

it('dispatches independent transport and SE presses, preserving the muted fader value', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const play = vi.fn(), pause = vi.fn(), stop = vi.fn(), update = vi.fn();
  const music: SoundConfig = { id: 'm', name: '曲', type: SoundType.BGM, url: '', volume: 0.6 };
  const se: SoundConfig = { id: 's', name: '音', type: SoundType.SE, url: '' };
  const render = async (sound: SoundConfig, active: boolean) => act(() => root.render(
    <AudioConsole
      sounds={[sound, se]} isPlaying={{ m: active }} onToggleSound={vi.fn()}
      onPlaySound={play} onPauseSound={pause} onStopSound={stop} onUpdateSoundConfig={update}
    />,
  ));
  const click = async (label: string) => act(() => {
    (container.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click();
  });

  await render(music, false);
  await click('曲 再生');
  await click('音 再生');
  await click('音 再生');
  expect(play).toHaveBeenCalledTimes(3);
  await render(music, true);
  await click('曲 一時停止');
  await click('曲 停止');
  await click('音 停止');
  expect(pause).toHaveBeenCalledWith('m');
  expect(stop).toHaveBeenCalledWith('m');
  expect(stop).toHaveBeenCalledWith('s');
  await click('曲 ミュート');
  expect(update).toHaveBeenLastCalledWith('m', { volume: 0, muteRestoreVolume: 0.6 });
  await render({ ...music, volume: 0, muteRestoreVolume: 0.6 }, true);
  const slider = container.querySelector('[aria-label="曲 音量"]') as HTMLInputElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '0.4');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(update).toHaveBeenLastCalledWith('m', { muteRestoreVolume: 0.4 });
  await click('曲 ミュート解除');
  expect(update).toHaveBeenLastCalledWith('m', { volume: 0.6, muteRestoreVolume: undefined });
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('shows the selected phase, playback and mute states on compact cards', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const music: SoundConfig = {
    id: 'm', name: '曲', type: SoundType.BGM, url: '', volume: 0,
    muteRestoreVolume: 0.5, scenarioId: 's', phaseIds: ['p'],
  };
  await act(() => root.render(
    <AudioConsole sounds={[music]} isPlaying={{ m: true }} onToggleSound={vi.fn()}
      scenarioId="s" scenarioTitle="作品" previewPhaseId="p" phases={[{ id: 'p', name: '導入' } as Phase]} />,
  ));
  expect(container.textContent).toContain('P1 選択中');
  expect(container.textContent).toContain('再生中');
  expect(container.textContent).toContain('MUTE中');
  expect(container.querySelector('[aria-label="曲 ミュート解除"]')).not.toBeNull();
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('keeps the SE pad and explicit resume available together while instances are paused and playing', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const play = vi.fn(), pause = vi.fn(), resume = vi.fn();
  const sound: SoundConfig = { id: 'se', name: '効果', type: SoundType.SE, url: '' };
  await act(() => root.render(
    <AudioConsole sounds={[sound]} isPlaying={{ se: true }} pausedSounds={{ se: true }}
      onToggleSound={vi.fn()} onPlaySound={play} onPauseSound={pause} onResumeSound={resume} />,
  ));
  for (const label of ['効果 再生', '効果 再生', '効果 一時停止', '効果 再開']) {
    await act(() => (container.querySelector(`[aria-label="${label}"]`) as HTMLButtonElement).click());
  }
  expect(play).toHaveBeenCalledTimes(2);
  expect(pause).toHaveBeenCalledWith('se');
  expect(resume).toHaveBeenCalledWith('se');
  expect(container.textContent).toContain('再生中');
  expect(container.textContent).toContain('一時停止中');
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

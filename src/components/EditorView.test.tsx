// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { INITIAL_SCENARIO } from '../constants';
import { SoundType, type Scenario, type SoundConfig } from '../types';
import { audioService } from '../services/AudioService';

vi.mock('../services/AudioService', () => ({ audioService: { stop: vi.fn(), playPreview: vi.fn(async () => true) } }));
vi.mock('./editor/ScenarioTab', () => ({ ScenarioTab: () => null }));
vi.mock('./editor/CharactersTab', () => ({ CharactersTab: () => null }));
vi.mock('./editor/IdentityTab', () => ({ IdentityTab: () => null }));
vi.mock('./editor/MediaTab', () => ({ MediaTab: () => <p>画像の素材一覧</p> }));
vi.mock('./editor/SnapshotsTab', () => ({ SnapshotsTab: () => null }));
vi.mock('./modals/ShortcutsGuideModal', () => ({ ShortcutsGuideModal: () => null }));
vi.mock('./editor/PhasesTab', () => ({ PhasesTab: ({ settingsPhaseId }: { settingsPhaseId?: string }) => <p data-settings-phase={settingsPhaseId}>フェーズ設定</p> }));
vi.mock('./editor/SoundTab', () => ({ SoundTab: ({ selectionId, onSelectionChange, onTogglePreview, onUpdate, scenario, previewingSoundId }: {
  selectionId: string | null; onSelectionChange: (id: string) => void;
  onTogglePreview: (sound: SoundConfig) => void; onUpdate: (scenario: Scenario) => void;
  scenario: Scenario; previewingSoundId: string | null;
}) => <div><p data-selected-sound={selectionId} data-preview={previewingSoundId}>音源設定</p>
  <button onClick={() => onSelectionChange('sound-b')}>別の音源を選ぶ</button>
  <button onClick={() => onTogglePreview(scenario.sounds[0])}>試聴テスト</button>
  <button onClick={() => onUpdate({ ...scenario, sounds: scenario.sounds.map(sound => ({ ...sound, name: '変更済み' })) })}>音源名を変更</button>
</div> }));
import EditorView from './EditorView';

let container: HTMLDivElement;
let root: Root;
const update = vi.fn();
const scenario = {
  ...INITIAL_SCENARIO,
  phases: INITIAL_SCENARIO.phases.slice(0, 2).map((phase, index) => ({ ...phase, id: `phase-${index}`, name: `フェーズ${index}`, recommendedSounds: index === 0 ? ['sound-a'] : [] })),
  sounds: ['sound-a', 'sound-b'].map(id => ({ id, name: id, url: '', type: SoundType.BGM, volume: 1 })),
};
function button(label: string) { return Array.from(container.querySelectorAll('button')).find(element => element.textContent === label)!; }
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  update.mockClear();
  vi.mocked(audioService.stop).mockClear();
  vi.mocked(audioService.playPreview).mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(() => root.render(<EditorView scenario={scenario} currentPhaseId="phase-0" user={null} onUpdate={update} />));
});
afterEach(async () => { await act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it('opens the chosen phase settings without changing the session or scenario', async () => {
  const select = container.querySelector('select')!;
  await act(() => { select.value = 'phase-1'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(() => button('タイマー・音源割当').click());
  expect(container.querySelector('[data-settings-phase]')?.getAttribute('data-settings-phase')).toBe('phase-1');
  expect(update).not.toHaveBeenCalled();
});

it('selects the linked audio and retains a manual selection across category changes', async () => {
  await act(() => button('音源を調整').click());
  expect(container.querySelector('[data-selected-sound]')?.getAttribute('data-selected-sound')).toBe('sound-a');
  await act(() => button('別の音源を選ぶ').click());
  await act(() => button('画像一覧').click());
  await act(() => button('演出音響').click());
  expect(container.querySelector('[data-selected-sound]')?.getAttribute('data-selected-sound')).toBe('sound-b');
  await act(() => button('音源を調整').click());
  expect(container.querySelector('[data-selected-sound]')?.getAttribute('data-selected-sound')).toBe('sound-a');
  expect(update).not.toHaveBeenCalled();
});

it('opens an unassigned phase without silently choosing unrelated audio', async () => {
  const select = container.querySelector('select')!;
  await act(() => { select.value = 'phase-1'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(() => button('音源を調整').click());
  expect(container.querySelector('[data-selected-sound]')).toBeNull();
  expect(update).not.toHaveBeenCalled();
});

it('retains the audio selection and category after closing and reopening', async () => {
  await act(() => button('音源を調整').click());
  await act(() => button('別の音源を選ぶ').click());
  await act(() => root.render(<EditorView scenario={scenario} currentPhaseId="phase-0" user={null} onUpdate={update} isOpen={false} />));
  await act(() => root.render(<EditorView scenario={scenario} currentPhaseId="phase-1" user={null} onUpdate={update} isOpen />));
  expect(button('演出音響').getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('[data-selected-sound]')?.getAttribute('data-selected-sound')).toBe('sound-b');
  expect(update).not.toHaveBeenCalled();
});

it('routes a contextual edit to another phase without changing the live phase', async () => {
  await act(() => root.render(<EditorView scenario={scenario} currentPhaseId="phase-0" user={null} onUpdate={update}
    target={{ scenarioId: scenario.id, phaseId: 'phase-1', section: 'settings', requestId: 1 }} />));
  expect(container.querySelector('select')!.value).toBe('phase-1');
  expect(container.querySelector('[data-settings-phase]')?.getAttribute('data-settings-phase')).toBe('phase-1');
  expect(update).not.toHaveBeenCalled();
});

it('forwards only edited fields instead of replacing the live scenario', async () => {
  await act(() => button('演出音響').click());
  await act(() => button('音源名を変更').click());
  expect(Object.keys(update.mock.calls[0][0])).toEqual(['sounds']);
  expect(update.mock.calls[0][0].sounds[0].name).toBe('変更済み');
});

it('never starts an audition or stops stage audio while the stage is playing', async () => {
  await act(() => root.render(<EditorView scenario={scenario} currentPhaseId="phase-0" user={null} onUpdate={update} liveAudioActive />));
  await act(() => button('演出音響').click());
  await act(() => button('試聴テスト').click());
  await act(() => root.render(<EditorView scenario={scenario} currentPhaseId="phase-0" user={null} onUpdate={update} liveAudioActive isOpen={false} />));
  expect(audioService.playPreview).not.toHaveBeenCalled();
  expect(audioService.stop).not.toHaveBeenCalled();
});

it('cancels an audition before a stage cue and does not stop that cue when closing', async () => {
  const register = vi.fn();
  await act(() => root.render(<EditorView scenario={scenario} currentPhaseId="phase-0" user={null} onUpdate={update} onPreviewStopChange={register} />));
  await act(() => button('演出音響').click());
  await act(() => button('試聴テスト').click());
  expect(audioService.playPreview).toHaveBeenCalledWith(scenario.sounds[0], expect.any(Function));
  await act(() => register.mock.calls.at(-1)![0]());
  expect(audioService.stop).toHaveBeenCalledExactlyOnceWith('sound-a', true);
  await act(() => root.render(<EditorView scenario={scenario} currentPhaseId="phase-0" user={null} onUpdate={update} onPreviewStopChange={register} liveAudioActive isOpen={false} />));
  expect(audioService.stop).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[data-preview]')).toBeNull();
});

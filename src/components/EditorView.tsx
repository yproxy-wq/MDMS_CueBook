import { DeferredContent } from './DeferredContent';
import { getR2AssetIdFromUrl } from '../services/R2AssetService';
import { resolveR2Sound } from '../services/R2AudioPlayback';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { Scenario, SoundConfig } from '../types';
import {
  Palette, Music, Users, FileText, Fingerprint, Image as ImageIcon, Undo2, Redo2, Camera, Keyboard
} from 'lucide-react';

import { audioService } from '../services/AudioService';
import { User } from 'firebase/auth';

// Import sub-components
import { PhasesTab } from './editor/PhasesTab';
import type { AudioLibrarySyncStatus } from '../services/AudioLibrarySession';
import { ShortcutsGuideModal } from './modals/ShortcutsGuideModal';

const ScenarioTab = React.lazy(() => import('./editor/ScenarioTab').then(module => ({ default: module.ScenarioTab })));
const CharactersTab = React.lazy(() => import('./editor/CharactersTab').then(module => ({ default: module.CharactersTab })));
const SoundTab = React.lazy(() => import('./editor/SoundTab').then(module => ({ default: module.SoundTab })));
const IdentityTab = React.lazy(() => import('./editor/IdentityTab').then(module => ({ default: module.IdentityTab })));
const MediaTab = React.lazy(() => import('./editor/MediaTab').then(module => ({ default: module.MediaTab })));
const SnapshotsTab = React.lazy(() => import('./editor/SnapshotsTab').then(module => ({ default: module.SnapshotsTab })));

export interface EditorTarget {
  scenarioId: string;
  phaseId: string;
  section: 'script' | 'settings' | 'sounds';
  soundId?: string;
  requestId: number;
}

interface EditorViewProps {
  scenario: Scenario;
  audioLibraryStatus?: AudioLibrarySyncStatus;
  user: User | null;
  onUpdate: (updated: Partial<Scenario>) => void;
  currentPhaseId: string;
  target?: EditorTarget;
  compact?: boolean;
  isOpen?: boolean;
  liveAudioActive?: boolean;
  onPreviewStopChange?: (stop: (() => void) | null) => void;
  onExport?: () => void;
  onImport?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
}

const EditorView: React.FC<EditorViewProps> = React.memo(({
  scenario, user, onUpdate, audioLibraryStatus, canUndo = false, canRedo = false, onUndo, onRedo, currentPhaseId,
  target, compact = false, isOpen = true, liveAudioActive = false, onPreviewStopChange,
}) => {
  const [activeTab, setActiveTab] = useState<'phases' | 'sounds' | 'characters' | 'scenario' | 'identity' | 'media' | 'snapshots'>('phases');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewingSoundId, setPreviewingSoundId] = useState<string | null>(null);
  const [collapsedPhases, setCollapsedPhases] = useState<Set<string>>(new Set());
  const [showShortcuts, setShowShortcuts] = useState<boolean>(false);
  const [editingPhaseId, setEditingPhaseId] = useState(target?.phaseId || currentPhaseId);
  const [settingsPhaseId, setSettingsPhaseId] = useState<string | undefined>(target?.section === 'settings' ? target.phaseId : undefined);
  const [settingsRequest, setSettingsRequest] = useState(target?.requestId || 0);
  const [selectedSoundId, setSelectedSoundId] = useState<string | null>(null);
  const [handledTarget, setHandledTarget] = useState<EditorTarget | undefined>(undefined);
  const [wasOpen, setWasOpen] = useState(isOpen);

  const phases = useMemo(() => scenario.phases || [], [scenario.phases]);
  const editingPhase = phases.find(phase => phase.id === editingPhaseId) || phases.find(phase => phase.id === currentPhaseId) || phases[0];
  if (target !== handledTarget && target?.scenarioId === scenario.id) {
    setHandledTarget(target);
    setEditingPhaseId(target.phaseId);
    setActiveTab(target.section === 'sounds' ? 'sounds' : 'phases');
    if (target.section === 'sounds') setSelectedSoundId(target.soundId || null);
    setCollapsedPhases(previous => {
      const next = new Set(previous);
      next.delete(target.phaseId);
      return next;
    });
    setSettingsPhaseId(target.section === 'settings' ? target.phaseId : undefined);
    setSettingsRequest(target.requestId);
  }
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (!isOpen) {
      setPreviewingSoundId(null);
      setShowShortcuts(false);
    }
  }
  const openPhaseSettings = () => {
    if (!editingPhase) return;
    setCollapsedPhases(prev => {
      const next = new Set(prev);
      next.delete(editingPhase.id);
      return next;
    });
    setSettingsPhaseId(editingPhase.id);
    setSettingsRequest(value => value + 1);
    setActiveTab('phases');
  };

  const updateScenario = useCallback((updates: Partial<Scenario>) => {
    if (updates.id && updates.id !== scenario.id) {
      onUpdate(updates);
      return;
    }
    // Older tabs return a complete scenario. Forward only their changed fields.
    const changes = Object.fromEntries(Object.entries(updates).filter(([key, value]) =>
      value !== scenario[key as keyof Scenario]
    ));
    if (Object.keys(changes).length > 0) onUpdate(changes);
  }, [onUpdate, scenario]);

  const togglePhaseCollapse = useCallback((id: string) => {
    setCollapsedPhases(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const setAllCollapsed = useCallback((collapsed: boolean) => {
    if (collapsed) {
      setCollapsedPhases(new Set(phases.map(p => p.id)));
    } else {
      setCollapsedPhases(new Set());
    }
  }, [phases]);

  const previewRevision = useRef(0);
  const previewIdRef = useRef<string | null>(null);
  const stopPreview = useCallback(() => {
    previewRevision.current += 1;
    if (previewIdRef.current) audioService.stop(previewIdRef.current, true);
    previewIdRef.current = null;
    setPreviewingSoundId(null);
  }, []);
  useEffect(() => {
    onPreviewStopChange?.(stopPreview);
    return () => onPreviewStopChange?.(null);
  }, [onPreviewStopChange, stopPreview]);
  useEffect(() => {
    if (isOpen) return;
    previewRevision.current += 1;
    if (previewIdRef.current) audioService.stop(previewIdRef.current, true);
    previewIdRef.current = null;
  }, [isOpen]);
  useEffect(() => () => {
    previewRevision.current += 1;
    if (previewIdRef.current) audioService.stop(previewIdRef.current, true);
    previewIdRef.current = null;
  }, [scenario.id]);

  useEffect(() => {
    if (previewingSoundId && !scenario.sounds.some(sound => sound.id === previewingSoundId)) {
      if (previewIdRef.current) audioService.stop(previewIdRef.current, true);
      previewIdRef.current = null;
      previewRevision.current += 1;
    }
  }, [previewingSoundId, scenario.sounds]);

  const togglePreview = useCallback(async (sound: SoundConfig) => {
    if (!isOpen || liveAudioActive) return;
    if (previewingSoundId && previewingSoundId !== sound.id) {
      audioService.stop(previewingSoundId, true);
    }

    setPreviewError(null);
    const revision = ++previewRevision.current;
    previewIdRef.current = sound.id;
    try {
      if (getR2AssetIdFromUrl(sound.url)) {
        void audioService.activateAudio();
        setPreviewingSoundId(sound.id);
      }
      const resolved = getR2AssetIdFromUrl(sound.url) ? await resolveR2Sound(sound) : sound;
      if (revision !== previewRevision.current) return;
      const played = await audioService.playPreview(resolved, () => {
        if (previewIdRef.current === sound.id) setPreviewingSoundId(null);
      });
      if (revision === previewRevision.current) setPreviewingSoundId(played ? sound.id : null);
    } catch (error) {
      if (revision === previewRevision.current) {
        setPreviewingSoundId(null);
        setPreviewError(error instanceof Error ? error.message : '音声の読み込みに失敗しました。');
      }
      console.warn('音源の試聴に失敗しました。', error);
    }
  }, [previewingSoundId, isOpen, liveAudioActive]);

  const toolbarPos = compact ? 'bottom' : scenario.editorToolbarPosition || 'left';

  return (
    <div className={`editor-workspace ${compact ? 'editor-workspace--compact' : ''} flex h-full bg-[#050505] z-20 w-full overflow-hidden ${toolbarPos === 'bottom' ? 'flex-col' : 'flex-row'}`}>
      {/* Sidebar / Toolbar */}
      <div className={`
        editor-navigation bg-black shrink-0 flex items-center
        ${toolbarPos === 'bottom' ? 'w-full border-t border-white/10 order-last flex-row px-2 gap-2 overflow-x-auto' : `w-[104px] h-full border-white/10 flex-col py-3 gap-2 overflow-y-auto ${toolbarPos === 'right' ? 'border-l order-last' : 'border-r'}`}
      `}>
        {([
          ['scenario', 'デザイン', Palette], ['characters', '登場人物', Users], ['phases', '進行・台本', FileText],
          ['sounds', '演出音響', Music], ['media', '画像', ImageIcon], ['snapshots', '履歴', Camera], ['identity', 'プロジェクト', Fingerprint],
        ] as const).map(([tab, label, Icon]) => <button key={tab} type="button" onClick={() => setActiveTab(tab)} aria-pressed={activeTab === tab}
          className={activeTab === tab ? 'flex shrink-0 flex-col items-center gap-1 rounded-lg bg-emerald-300/10 px-2 py-2 text-emerald-200' : 'flex shrink-0 flex-col items-center gap-1 rounded-lg px-2 py-2 text-white/60 hover:bg-white/5 hover:text-white'}>
          <Icon size={18} /><span className="text-[11px]">{label}</span>
        </button>)}

        {/* Undo/Redo & Shortcuts Section */}
        <div className={`flex ${toolbarPos === 'bottom' ? 'flex-row items-center gap-4 ml-6 border-l pl-6 border-white/10' : 'flex-col items-center gap-4 mt-auto border-t pt-6 border-white/10'}`}>
          <button
            onClick={() => setShowShortcuts(true)}
            className="p-2.5 rounded-lg text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 transition-all cursor-pointer"
            title="ショートカットキー一覧 (Keyboard Shortcuts)"
          >
            <Keyboard size={18} />
          </button>
          <button
            disabled={!canUndo}
            onClick={onUndo}
            className={`p-2.5 rounded-lg transition-all ${canUndo ? 'text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer' : 'text-white/5 cursor-not-allowed'}`}
            title="元に戻す (Ctrl+Z)"
          >
            <Undo2 size={18} />
          </button>
          <button
            disabled={!canRedo}
            onClick={onRedo}
            className={`p-2.5 rounded-lg transition-all ${canRedo ? 'text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer' : 'text-white/5 cursor-not-allowed'}`}
            title="やり直す (Ctrl+Y / Ctrl+Shift+Z)"
          >
            <Redo2 size={18} />
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="min-w-0 min-h-0 flex-1 flex flex-col overflow-hidden relative bg-black/40">
        <section aria-label="フェーズの演出設定" className="shrink-0 flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2 bg-zinc-950">
          <label className="editor-phase-target flex min-w-0 flex-1 items-center gap-2 text-sm text-white/70">
            編集対象
            <select aria-label="演出を調整するフェーズ" value={editingPhase?.id || ''} onChange={event => {
              setEditingPhaseId(event.target.value);
              setSettingsPhaseId(undefined);
              setSettingsRequest(value => value + 1);
            }}
              className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-white/15 bg-zinc-900 px-3 text-base text-white">
              {phases.map((phase, index) => <option key={phase.id} value={phase.id}>{index + 1}. {phase.name}</option>)}
            </select>
          </label>
          <button type="button" disabled={!editingPhase} onClick={openPhaseSettings} className="editor-context-action">タイマー・音源割当</button>
          <button type="button" onClick={() => {
            setSelectedSoundId(editingPhase?.onEnterSoundId || editingPhase?.recommendedSounds?.[0] || null);
            setActiveTab('sounds');
          }} className="editor-context-action">音源を調整</button>
          <button type="button" onClick={() => setActiveTab('media')} className="editor-context-action">画像一覧</button>
        </section>
        <React.Suspense fallback={<div role="status" className="p-4 text-white/70">編集を読み込み中…</div>}>
        <div className="editor-content min-h-0 flex-1 overflow-y-auto p-4 md:p-6 max-w-6xl mx-auto w-full scrollbar-thin">

          {activeTab === 'scenario' && (
            <ScenarioTab scenario={scenario} onUpdate={updateScenario} />
          )}

          {activeTab === 'characters' && (
            <CharactersTab scenario={scenario} onUpdate={updateScenario} />
          )}

          {(
            <DeferredContent active={activeTab === 'sounds'}>
            <div hidden={activeTab !== 'sounds'}>
            {previewError && <p role="alert" className="mb-3 rounded-lg border border-red-400/20 bg-red-500/10 p-3 text-sm text-red-200">{previewError}</p>}
            <SoundTab
              addRequest={target?.section === 'sounds' && !target.soundId && target.scenarioId === scenario.id ? target.requestId : undefined}
              selectionId={selectedSoundId}
              onSelectionChange={setSelectedSoundId}
              syncStatus={audioLibraryStatus}
              user={user}
              scenario={scenario}
              onUpdate={updateScenario}
              previewingSoundId={scenario.sounds.some(sound => sound.id === previewingSoundId) ? previewingSoundId : null}
              previewDisabled={liveAudioActive}
              onTogglePreview={togglePreview}
              onStopPreview={soundId => {
                if (previewIdRef.current === soundId || previewingSoundId === soundId) {
                  stopPreview();
                }
              }}
            />
            </div>
            </DeferredContent>
          )}

          {(
            <div hidden={activeTab !== 'phases'}>
            <PhasesTab
              scenario={scenario}
              onUpdate={updateScenario}
              collapsedPhases={collapsedPhases}
              onToggleCollapse={togglePhaseCollapse}
              onSetAllCollapsed={setAllCollapsed}
              settingsPhaseId={settingsPhaseId}
              settingsRequest={settingsRequest}
              focusedPhaseId={compact ? editingPhase?.id : undefined}
              navigationPhaseId={editingPhase?.id}
              target={target}
              isVisible={isOpen && activeTab === 'phases'}
              onTabChange={setActiveTab}
            />
            </div>
          )}

          {activeTab === 'media' && (
            <MediaTab
              scenario={scenario}
              user={user}
              onUpdate={updateScenario}
            />
          )}

          {activeTab === 'snapshots' && (
            <SnapshotsTab
              scenario={scenario}
              onUpdate={updateScenario}
            />
          )}

          {activeTab === 'identity' && (
            <IdentityTab scenario={scenario} user={user} onUpdate={updateScenario} />
          )}
        </div>

        </React.Suspense>
        <ShortcutsGuideModal
          isOpen={showShortcuts}
          onClose={() => setShowShortcuts(false)}
          themeColor={scenario.themeColor || '#f59e0b'}
          customShortcuts={scenario.customShortcuts}
          isEditorMode={true}
        />
      </div>
    </div>
  );
});

export default EditorView;

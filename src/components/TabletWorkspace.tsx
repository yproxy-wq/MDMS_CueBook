import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Phase } from '../types';

interface Props {
  phases: Phase[];
  currentPhaseId: string;
  previewPhaseId: string;
  onPhasePreview: (id: string) => void;
  onNextPhase: () => void;
  script: React.ReactNode;
  audio: React.ReactNode;
}

export default function TabletWorkspace({ phases, currentPhaseId, previewPhaseId, onPhasePreview, onNextPhase, script, audio }: Props) {
  const [tabletPhaseNumbersOnly, setTabletPhaseNumbersOnly] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 639px)').matches,
  );
  const [tabletWorkspaceTab, setTabletWorkspaceTab] = useState<'script' | 'audio'>('script');
  const viewedPhase = phases.find(phase => phase.id === previewPhaseId);
  const previewIndex = phases.findIndex(phase => phase.id === previewPhaseId);
  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-[#080808]">
      <nav aria-label="フェーズ一覧" className={`flex shrink-0 flex-col border-r border-white/10 bg-zinc-950 ${tabletPhaseNumbersOnly ? 'w-16' : 'w-48'}`}>
        <button type="button" aria-label={tabletPhaseNumbersOnly ? 'フェーズ名を表示' : 'フェーズを番号のみ表示'} aria-expanded={!tabletPhaseNumbersOnly}
          onClick={() => setTabletPhaseNumbersOnly(value => !value)} className="min-h-11 border-b border-white/10 px-2 text-xs text-white/70 hover:text-white">
          {tabletPhaseNumbersOnly ? '名前' : '番号のみ'}
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {phases.map((phase, index) => (
            <button key={phase.id} type="button" onClick={() => onPhasePreview(phase.id)} aria-pressed={phase.id === previewPhaseId}
              aria-label={`${index + 1} ${phase.name}${phase.id === currentPhaseId ? '、進行中' : ''}`}
              className={`mb-1 flex min-h-11 w-full items-center gap-2 rounded border px-2 text-left text-sm ${phase.id === previewPhaseId ? 'border-white/40 bg-white/10 text-white' : 'border-transparent text-white/65 hover:bg-white/5'}`}>
              <span className="font-mono">{String(index + 1).padStart(2, '0')}</span>
              {!tabletPhaseNumbersOnly && <span className="min-w-0 flex-1 break-words">{phase.name}</span>}
              {phase.id === currentPhaseId && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />}
            </button>
          ))}
        </div>
      </nav>
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex shrink-0 items-center border-b border-white/10 bg-zinc-950" role="tablist" aria-label="ワークスペース">
          <button type="button" role="tab" aria-selected={tabletWorkspaceTab === 'script'} aria-controls="tablet-script-panel" onClick={() => setTabletWorkspaceTab('script')} className={`min-h-11 flex-1 px-3 text-sm ${tabletWorkspaceTab === 'script' ? 'border-b-2 border-amber-400 text-white' : 'text-white/55'}`}>台本</button>
          <button type="button" role="tab" aria-selected={tabletWorkspaceTab === 'audio'} aria-controls="tablet-audio-panel" onClick={() => setTabletWorkspaceTab('audio')} className={`min-h-11 flex-1 px-3 text-sm ${tabletWorkspaceTab === 'audio' ? 'border-b-2 border-amber-400 text-white' : 'text-white/55'}`}>音響</button>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 bg-zinc-950 px-3 py-2 text-xs">
          <span>進行中：{phases.find(phase => phase.id === currentPhaseId)?.name || '未開始'}</span>
          {viewedPhase && viewedPhase.id !== currentPhaseId && <><span className="text-amber-200">閲覧中：{viewedPhase.name}</span><button type="button" onClick={() => onPhasePreview(currentPhaseId)} className="phase-context-action">進行中の台本へ</button></>}
          <button type="button" disabled={previewIndex < 0 || previewIndex >= phases.length - 1} onClick={onNextPhase} className="phase-context-action">次のフェーズを表示 <ChevronRight size={16} /></button>
        </div>
        <div id="tablet-script-panel" role="tabpanel" hidden={tabletWorkspaceTab !== 'script'} className="min-h-0 flex-1 overflow-hidden">
          {script}
        </div>
        <div id="tablet-audio-panel" role="tabpanel" hidden={tabletWorkspaceTab !== 'audio'} className="min-h-0 flex-1 overflow-hidden">
          {audio}
        </div>
      </section>
    </div>
  );
}

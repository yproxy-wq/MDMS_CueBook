import React, { useMemo } from 'react';
import { Play, Pause, Square, Volume2, VolumeX, Settings, Plus } from 'lucide-react';
import { Phase, SoundConfig, SoundType } from '../types';
import { prioritizeSounds } from '../utils/prioritizeSounds';

export interface AudioConsoleProps {
  sounds: SoundConfig[];
  isPlaying: Record<string, boolean>;
  onToggleSound: (sound: SoundConfig) => void;
  onPlaySound?: (sound: SoundConfig) => void;
  onPauseSound?: (soundId: string) => void;
  onResumeSound?: (soundId: string) => void;
  pausedSounds?: Record<string, boolean>;
  onStopSound?: (soundId: string) => void;
  onUpdateSoundConfig?: (soundId: string, updates: Partial<SoundConfig>) => void;
  onAddSound?: () => void;
  onEditSound?: (soundId: string) => void;
  previewPhaseId?: string;
  phases?: Phase[];
  scenarioId?: string;
  scenarioTitle?: string;
}

const AudioConsole: React.FC<AudioConsoleProps> = React.memo((props) => {
  const { sounds, isPlaying, previewPhaseId, phases = [], scenarioId, scenarioTitle, onAddSound } = props;
  const ordered = useMemo(
    () => prioritizeSounds(sounds, previewPhaseId, scenarioId),
    [sounds, previewPhaseId, scenarioId],
  );
  const phaseIndex = phases.findIndex(phase => phase.id === previewPhaseId);

  return (
    <section aria-label="音響コンソール" className="flex h-full min-h-0 min-w-0 flex-col gap-4 overflow-y-auto p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-xs text-white/60">
          {scenarioTitle} {phaseIndex >= 0 ? `・P${phaseIndex + 1}` : ''}
        </span>
        <button type="button" onClick={onAddSound} className="flex min-h-11 shrink-0 items-center gap-1 rounded bg-white/10 px-3 text-xs text-white">
          <Plus size={16} />音源を追加
        </button>
      </div>
      {([SoundType.BGM, SoundType.SE] as const).map(type => (
        <div key={type} className="min-w-0 space-y-2">
          <h3 className="font-cinzel text-xs tracking-widest text-white/60">
            {type === SoundType.BGM ? 'MUSIC' : 'SE'}
          </h3>
          <div className="flex gap-2 overflow-x-auto pb-2">
            {ordered.filter(sound => sound.type === type).map(sound => (
              <ConsoleSound
                key={sound.id}
                sound={sound}
                music={type === SoundType.BGM}
                active={!!isPlaying[sound.id]}
                paused={!!props.pausedSounds?.[sound.id]}
                phases={phases}
                scenarioId={scenarioId}
                scenarioTitle={scenarioTitle}
                previewPhaseId={previewPhaseId}
                onToggleSound={props.onToggleSound}
                onPlaySound={props.onPlaySound}
                onPauseSound={props.onPauseSound}
                onResumeSound={props.onResumeSound}
                onStopSound={props.onStopSound}
                onUpdateSoundConfig={props.onUpdateSoundConfig}
                onEditSound={props.onEditSound}
              />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
});
AudioConsole.displayName = 'AudioConsole';

type ConsoleSoundProps = Pick<AudioConsoleProps,
  'onToggleSound' | 'onPlaySound' | 'onPauseSound' | 'onResumeSound' | 'onStopSound' |
  'onUpdateSoundConfig' | 'onEditSound' | 'scenarioId' | 'scenarioTitle' | 'previewPhaseId'
> & { sound: SoundConfig; music: boolean; active: boolean; paused: boolean; phases: Phase[] };

const ConsoleSound = React.memo(({
  sound, music, active, paused, phases, scenarioId, scenarioTitle, previewPhaseId, onToggleSound,
  onPlaySound, onPauseSound, onResumeSound, onStopSound, onUpdateSoundConfig, onEditSound,
}: ConsoleSoundProps) => {
  const muted = sound.muteRestoreVolume !== undefined;
  const volume = muted ? sound.muteRestoreVolume! : sound.volume ?? 1;
  const changeVolume = (value: number) => onUpdateSoundConfig?.(
    sound.id, muted ? { muteRestoreVolume: value } : { volume: value },
  );
  const tags = sound.scenarioId === scenarioId
    ? [
      ...(scenarioTitle ? [{ label: scenarioTitle, selected: false }] : []),
      ...phases.flatMap((phase, index) => sound.phaseIds?.includes(phase.id)
        ? [{ label: `P${index + 1}`, selected: phase.id === previewPhaseId }] : []),
    ]
    : [];
  const play = () => onPlaySound ? onPlaySound(sound) : onToggleSound(sound);
  const volumeInput = (
    <input
      type="range" min="0" max="1" step="0.01" value={volume}
      aria-label={`${sound.name} 音量`}
      onChange={event => changeVolume(Number(event.target.value))}
      className={music ? 'h-1 w-28 -rotate-90 accent-sky-400' : 'w-full accent-amber-400'}
    />
  );

  return (
    <div className={`flex shrink-0 flex-col gap-2 rounded-lg border bg-zinc-900 p-2 ${music ? 'w-40' : 'w-44'} ${active ? 'border-sky-400/70' : 'border-white/10'}`}>
      <div className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-white" title={sound.name}>{sound.name}</span>
        <button type="button" aria-label={`${sound.name} を設定`} onClick={() => onEditSound?.(sound.id)}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center text-white/60">
          <Settings size={16} />
        </button>
      </div>
      <div className="flex min-h-5 flex-wrap gap-1">
        {tags.map(tag => (
          <span key={tag.label} className={`rounded border px-1.5 py-0.5 text-[10px] ${tag.selected ? 'border-sky-400/70 bg-sky-400/20 text-sky-100' : 'border-white/15 text-white/70'}`}>
            {tag.label}{tag.selected ? ' 選択中' : ''}
          </span>
        ))}
      </div>
      {music ? <div className="flex h-36 items-center justify-center">{volumeInput}</div> : volumeInput}
      <span className="font-mono text-xs text-white/70">{Math.round(volume * 100)}% {active ? '再生中' : ''} {paused ? '一時停止中' : ''}</span>
      {music && (
        <button type="button" aria-label={`${sound.name} ${muted ? 'ミュート解除' : 'ミュート'}`}
          onClick={() => onUpdateSoundConfig?.(sound.id, muted
            ? { volume, muteRestoreVolume: undefined }
            : { volume: 0, muteRestoreVolume: volume })}
          className={`flex min-h-11 w-full items-center justify-center gap-2 rounded ${muted ? 'bg-red-500/25 text-red-200' : 'bg-white/5 text-white/70'}`}>
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />} {muted ? 'MUTE中' : 'MUTE'}
        </button>
      )}
      <div className={`flex min-w-0 gap-1 ${music ? '' : 'flex-wrap'}`}>
        <button type="button" aria-label={`${sound.name} 再生`} onClick={play} disabled={music && active}
          className={`flex min-w-11 flex-1 items-center justify-center gap-2 rounded bg-white/10 text-white hover:bg-white/20 disabled:opacity-40 ${music ? 'min-h-11' : 'min-h-24 basis-full flex-col bg-amber-500/20 text-amber-100'}`}>
          <Play size={music ? 16 : 24} />
          {!music && <span className="max-w-full truncate text-sm font-semibold">{sound.name}</span>}
        </button>
        {music && (
          <button type="button" aria-label={`${sound.name} 一時停止`} disabled={!active}
            onClick={() => onPauseSound?.(sound.id)}
            className="flex min-h-11 w-11 shrink-0 items-center justify-center rounded bg-white/5 text-white/70 disabled:opacity-40">
            <Pause size={16} />
          </button>
        )}
        {!music && <>
          <button type="button" aria-label={`${sound.name} 一時停止`} disabled={!active}
            onClick={() => onPauseSound?.(sound.id)}
            className="min-h-11 flex-1 rounded bg-white/5 text-xs text-white/70 disabled:opacity-40">一時停止</button>
          <button type="button" aria-label={`${sound.name} 再開`} disabled={!paused}
            onClick={() => onResumeSound?.(sound.id)}
            className="min-h-11 flex-1 rounded bg-white/5 text-xs text-white/70 disabled:opacity-40">再開</button>
        </>}
        <button type="button" aria-label={`${sound.name} 停止`} onClick={() => onStopSound?.(sound.id)}
          className="flex min-h-11 w-11 shrink-0 items-center justify-center rounded bg-white/5 text-white/70">
          <Square size={16} />
        </button>
        {!music && <button type="button" aria-label={`${sound.name} ${muted ? 'ミュート解除' : 'ミュート'}`}
          onClick={() => onUpdateSoundConfig?.(sound.id, muted
            ? { volume, muteRestoreVolume: undefined }
            : { volume: 0, muteRestoreVolume: volume })}
          className={`flex min-h-11 flex-1 items-center justify-center gap-2 rounded ${muted ? 'bg-red-500/25 text-red-200' : 'bg-white/5 text-white/70'}`}>
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          {muted ? 'MUTE中' : 'MUTE'}
        </button>}
      </div>
    </div>
  );
});
ConsoleSound.displayName = 'ConsoleSound';
export default AudioConsole;

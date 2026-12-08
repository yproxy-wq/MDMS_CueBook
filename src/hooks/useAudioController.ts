import { getR2AssetIdFromUrl } from '../services/R2AssetService';
import { resolveR2Sound } from '../services/R2AudioPlayback';

import { useCallback, useEffect, useRef, useState } from 'react';
import { audioService } from '../services/AudioService';
import { SoundConfig, SoundType, AppState } from '../types';

export function useAudioController(
  state: AppState, 
  setState: React.Dispatch<React.SetStateAction<AppState>>,
  activateAudioWithPrefs: () => void,
  onPlaybackError?: (message: string) => void
) {
  const stopRevision = useRef(0);
  const requestVersions = useRef(new Map<string, number>());
  const pauseVersions = useRef(new Map<string, number>());
  const consoleRestartIds = useRef(new Set<string>());
  const [pausedSounds, setPausedSounds] = useState<Record<string, boolean>>({});
  const [pausedScenarioId, setPausedScenarioId] = useState(state.currentScenario.id);
  if (pausedScenarioId !== state.currentScenario.id) {
    setPausedScenarioId(state.currentScenario.id);
    setPausedSounds({});
  }
  const latestSounds = useRef(state.currentScenario.sounds);
  useEffect(() => { latestSounds.current = state.currentScenario.sounds; }, [state.currentScenario.sounds]);
  const currentScenarioId = useRef(state.currentScenario.id);
  useEffect(() => {
    currentScenarioId.current = state.currentScenario.id;
    consoleRestartIds.current.clear();
    return () => { stopRevision.current += 1; };
  }, [state.currentScenario.id]);
  useEffect(() => { 
    audioService.setVolume(state.volume); 
  }, [state.volume]);

  useEffect(() => { 
    audioService.setDucking(state.isDucking); 
  }, [state.isDucking]);

  const handleStopAllSounds = useCallback(() => {
    stopRevision.current += 1;
    audioService.stopAll();
    setPausedSounds({});
    setState(prev => ({ ...prev, isPlaying: {} }));
  }, [setState]);

  const handleStopSound = useCallback((soundId: string) => {
    if (soundId === 'all') { handleStopAllSounds(); return; }
    requestVersions.current.set(soundId, (requestVersions.current.get(soundId) || 0) + 1);
    audioService.stop(soundId);
    setPausedSounds(previous => ({ ...previous, [soundId]: false }));
    setState(prev => ({ ...prev, isPlaying: { ...prev.isPlaying, [soundId]: false } }));
  }, [setState, handleStopAllSounds]);

  const handleConsoleStopSound = useCallback((soundId: string) => {
    const sound = state.currentScenario.sounds.find(item => item.id === soundId);
    if (sound?.type === SoundType.BGM) consoleRestartIds.current.add(soundId);
    handleStopSound(soundId);
  }, [handleStopSound, state.currentScenario.sounds]);

  const handlePauseSound = useCallback((soundId: string) => {
    const isSE = latestSounds.current.some(sound => sound.id === soundId && sound.type === SoundType.SE);
    if (!isSE && !audioService.isPlaying(soundId)) {
      handleStopSound(soundId);
      return;
    }
    pauseVersions.current.set(soundId, (pauseVersions.current.get(soundId) || 0) + 1);
    audioService.pause(soundId);
    setPausedSounds(previous => ({ ...previous, [soundId]: audioService.isPaused(soundId) }));
    setState(prev => ({ ...prev, isPlaying: { ...prev.isPlaying, [soundId]: false } }));
  }, [setState, handleStopSound]);

  const handlePlaySound = useCallback(async (sound: SoundConfig) => {
    const revision = stopRevision.current;
    const scenarioId = state.currentScenario.id;
    const pauseVersion = pauseVersions.current.get(sound.id) || 0;
    // AudioService retains the original onEnded handler when resuming a paused stream.
    const shouldRestart = sound.type === SoundType.BGM && consoleRestartIds.current.has(sound.id);
    const requestVersion = sound.type === SoundType.SE || (!shouldRestart && audioService.isPaused(sound.id))
      ? (requestVersions.current.get(sound.id) || 0)
      : (requestVersions.current.get(sound.id) || 0) + 1;
    requestVersions.current.set(sound.id, requestVersion);
    activateAudioWithPrefs();
    const updatedIsPlaying: Record<string, boolean> = { [sound.id]: true };
    if (sound.chokeGroup) {
        (state.currentScenario.sounds || []).forEach(s => {
            if (s.id !== sound.id && s.chokeGroup === sound.chokeGroup) {
                requestVersions.current.set(s.id, (requestVersions.current.get(s.id) || 0) + 1);
                audioService.stop(s.id);
                setPausedSounds(previous => ({ ...previous, [s.id]: false }));
                updatedIsPlaying[s.id] = false;
            }
        });
    }
    try {
      if ((getR2AssetIdFromUrl(sound.url) && sound.type !== SoundType.SE) || sound.chokeGroup) {
        const pendingState = sound.type === SoundType.SE ? { ...updatedIsPlaying, [sound.id]: audioService.isPlaying(sound.id) } : updatedIsPlaying;
        setState(prev => ({ ...prev, isPlaying: { ...prev.isPlaying, ...pendingState } }));
      }
      const resolved = getR2AssetIdFromUrl(sound.url) ? await resolveR2Sound(sound) : sound;
      if (revision !== stopRevision.current || requestVersion !== requestVersions.current.get(sound.id) || scenarioId !== currentScenarioId.current || pauseVersion !== (pauseVersions.current.get(sound.id) || 0)) return;
      const latest = latestSounds.current.find(item => item.id === sound.id);
      const currentSound = sound.type === SoundType.SE && latest ? { ...resolved, volume: latest.volume } : resolved;
      const playRequest = audioService.play(currentSound, () => {
        if (revision !== stopRevision.current || requestVersion !== requestVersions.current.get(sound.id) || scenarioId !== currentScenarioId.current) return;
        const playing = sound.type === SoundType.SE && audioService.isPlaying(sound.id);
        if (sound.type === SoundType.SE) setPausedSounds(previous => ({ ...previous, [sound.id]: audioService.isPaused(sound.id) }));
        setState(prev => ({ ...prev, isPlaying: { ...prev.isPlaying, [sound.id]: playing } }));
      });
      if (shouldRestart) {
        audioService.resetToStart(sound.id);
        consoleRestartIds.current.delete(sound.id);
      }
      const played = await playRequest;
      if (revision !== stopRevision.current || requestVersion !== requestVersions.current.get(sound.id) || scenarioId !== currentScenarioId.current) return;
      if (pauseVersion !== (pauseVersions.current.get(sound.id) || 0)) return;
      if (played === false) {
        if (sound.type !== SoundType.SE || !audioService.isPlaying(sound.id)) setState(prev => ({ ...prev, isPlaying: { ...prev.isPlaying, [sound.id]: false } }));
        return;
      }
      if (sound.type === SoundType.SE) {
        const currentVolume = latestSounds.current.find(item => item.id === sound.id)?.volume;
        if (currentVolume !== undefined && currentVolume !== currentSound.volume) audioService.updateVolume(sound.id, currentVolume);
      }
      else setPausedSounds(previous => ({ ...previous, [sound.id]: false }));
      setState(prev => {
        const newUsedSounds = new Set(prev.usedSounds || []);
        newUsedSounds.add(sound.id);
        return {
          ...prev,
          isPlaying: { ...prev.isPlaying, ...updatedIsPlaying, [sound.id]: sound.type === SoundType.SE ? audioService.isPlaying(sound.id) : true },
          usedSounds: newUsedSounds
        };
      });
    } catch (err) {
      if (revision !== stopRevision.current || requestVersion !== requestVersions.current.get(sound.id) || scenarioId !== currentScenarioId.current) return;
      console.error("Playback failed:", err);
      onPlaybackError?.(err instanceof Error ? err.message : '音声の読み込みに失敗しました。もう一度再生してください。');
      if (sound.type !== SoundType.SE || !audioService.isPlaying(sound.id)) setState(prev => ({ ...prev, isPlaying: { ...prev.isPlaying, [sound.id]: false } }));
    }
  }, [state.currentScenario, activateAudioWithPrefs, setState, onPlaybackError]);

  const handleToggleSound = useCallback(async (sound: SoundConfig) => {
    const active = state.isPlaying[sound.id];
    if (active) {
      handleStopSound(sound.id);
    } else {
      handlePlaySound(sound);
    }
  }, [state.isPlaying, handlePlaySound, handleStopSound]);

  const handleResumeSound = useCallback(async (soundId: string) => {
    const revision = stopRevision.current;
    const requestVersion = requestVersions.current.get(soundId) || 0;
    const pauseVersion = pauseVersions.current.get(soundId) || 0;
    const scenarioId = currentScenarioId.current;
    activateAudioWithPrefs();
    try {
      const resumed = await audioService.resume(soundId);
      if (revision !== stopRevision.current || requestVersion !== (requestVersions.current.get(soundId) || 0) || pauseVersion !== (pauseVersions.current.get(soundId) || 0) || scenarioId !== currentScenarioId.current) return;
      setPausedSounds(previous => ({ ...previous, [soundId]: audioService.isPaused(soundId) }));
      if (resumed) setState(prev => ({ ...prev, isPlaying: { ...prev.isPlaying, [soundId]: audioService.isPlaying(soundId) } }));
    } catch (error) {
      if (revision !== stopRevision.current || requestVersion !== (requestVersions.current.get(soundId) || 0) || pauseVersion !== (pauseVersions.current.get(soundId) || 0) || scenarioId !== currentScenarioId.current) return;
      onPlaybackError?.(error instanceof Error ? error.message : '音声の再開に失敗しました。');
      setPausedSounds(previous => ({ ...previous, [soundId]: audioService.isPaused(soundId) }));
      setState(prev => ({ ...prev, isPlaying: { ...prev.isPlaying, [soundId]: audioService.isPlaying(soundId) } }));
    }
  }, [activateAudioWithPrefs, setState, onPlaybackError]);

  return { handleStopSound, handleConsoleStopSound, handlePauseSound, handleResumeSound, pausedSounds, handlePlaySound, handleToggleSound, handleStopAllSounds };
}

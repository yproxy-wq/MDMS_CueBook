import type { SoundConfig } from '../types';

/** Explicit scenario/phase matches are moved first without changing their saved order. */
export function prioritizeSounds(sounds: SoundConfig[], phaseId?: string, scenarioId?: string): SoundConfig[] {
  const matches = (sound: SoundConfig) => !!scenarioId && !!phaseId && sound.scenarioId === scenarioId && !!sound.phaseIds?.includes(phaseId);
  return [...sounds.filter(matches), ...sounds.filter(sound => !matches(sound))];
}

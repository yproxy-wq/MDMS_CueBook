import { describe, expect, it } from 'vitest';
import { prioritizeSounds } from '../utils/prioritizeSounds';
import { normalizeSound } from '../utils/scenarioValidator';
import { mergeSounds, portableSounds } from '../utils/audioLibrary';
import { SoundConfig, SoundType } from '../types';

const cue = (id: string, extra: Partial<SoundConfig> = {}): SoundConfig => ({
  id, name: id, url: '', type: SoundType.BGM, ...extra,
});

describe('audio console associations', () => {
  it('moves only explicit scenario and phase matches first, retaining relative order', () => {
    const sounds = [
      cue('a'),
      cue('b', { scenarioId: 's', phaseIds: ['p'] }),
      cue('c', { scenarioId: 'other', phaseIds: ['p'] }),
      cue('d', { scenarioId: 's', phaseIds: ['p'] }),
    ];
    expect(prioritizeSounds(sounds, 'p', 's').map(sound => sound.id)).toEqual(['b', 'd', 'a', 'c']);
    expect(prioritizeSounds(sounds, undefined, 's')).toEqual(sounds);
  });

  it('round trips associations and unknown legacy fields through normalization and cloud merge', () => {
    const original = { ...cue('a', { scenarioId: 's', phaseIds: ['p'] }), tags: ['legacy'] };
    const exported = JSON.parse(JSON.stringify(original));
    const normalized = normalizeSound(exported);
    const expected = { scenarioId: 's', phaseIds: ['p'], tags: ['legacy'] };
    expect(normalized).toMatchObject(expected);
    const remote = portableSounds([normalized]);
    expect(mergeSounds([normalized], [normalized], remote)[0]).toMatchObject(expected);
    expect(normalizeSound(cue('old'))).not.toHaveProperty('scenarioId');
  });
});

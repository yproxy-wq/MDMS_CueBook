// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AudioService } from './AudioService';
import { SoundType, type SoundConfig } from '../types';

const fetchAudio = vi.hoisted(() => vi.fn());
vi.mock('./NetworkMonitor', () => ({ networkMonitor: { safeFetch: fetchAudio } }));
const elements: FakeAudio[] = [];
const sources: FakeSource[] = [];
const decode = vi.fn<() => Promise<AudioBuffer>>();

class FakeAudio {
  paused = true;
  currentTime = 0;
  duration = 100;
  readyState = 4;
  src = '';
  onended: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  constructor() { elements.push(this); }
  play = vi.fn(async () => { this.paused = false; });
  pause = vi.fn(() => { this.paused = true; });
  removeAttribute = vi.fn(() => { this.src = ''; });
  load = vi.fn();
}
class FakeSource {
  buffer: AudioBuffer | null = null;
  start = vi.fn();
  stop = vi.fn();
  connect = vi.fn();
  onended: (() => void) | null = null;
}
class FakeContext {
  state = 'running'; currentTime = 0; destination = {};
  createGain() {
    return { connect: vi.fn(), disconnect: vi.fn(), gain: {
      value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(),
    } };
  }
  createMediaElementSource() { return { connect: vi.fn(), disconnect: vi.fn() }; }
  createBufferSource() { const source = new FakeSource(); sources.push(source); return source; }
  decodeAudioData() { return decode(); }
}
const buffer = (mebibytes: number) => ({
  length: mebibytes * 1024 * 1024 / 8, numberOfChannels: 2, duration: 100,
} as AudioBuffer);
const sound = (id: string, type = SoundType.BGM): SoundConfig => ({
  id, name: id, url: `https://example.com/${id}.wav`, type, volume: 1, loopEnabled: false,
});
beforeEach(() => {
  elements.length = 0; sources.length = 0;
  decode.mockReset().mockImplementation(async () => buffer(24));
  fetchAudio.mockReset().mockImplementation(async () => ({
    ok: true, headers: { get: () => 'audio/wav' }, arrayBuffer: async () => new ArrayBuffer(8),
  }));
  vi.stubGlobal('Audio', FakeAudio); vi.stubGlobal('AudioContext', FakeContext);
});
afterEach(() => { vi.unstubAllGlobals(); });

it('preserves playing and paused streams while preloading more than 20 sounds', async () => {
  const service = new AudioService();
  await service.play(sound('playing'));
  await service.play(sound('paused'));
  service.seek('paused', 37); service.pause('paused');
  service.preload(Array.from({ length: 30 }, (_, i) => sound(`preload-${i}`)));
  expect(service.isPlaying('playing')).toBe(true);
  expect(service.isPaused('paused')).toBe(true);
  expect(elements[0].removeAttribute).not.toHaveBeenCalled();
  expect(elements[1].removeAttribute).not.toHaveBeenCalled();
  expect(elements.filter(element => element.src)).toHaveLength(20);
  await service.play(sound('paused'));
  expect(service.getPlaybackStats('paused')?.current).toBe(37);
  expect(service.isPlaying('paused')).toBe(true);
});

it('protects a stream while its play promise is still pending', async () => {
  const service = new AudioService();
  service.preload([sound('pending')]);
  let finish!: () => void;
  elements[0].play.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const pending = service.play(sound('pending'));
  service.preload(Array.from({ length: 25 }, (_, i) => sound(`other-${i}`)));
  expect(elements[0].removeAttribute).not.toHaveBeenCalled();
  finish(); expect(await pending).toBe(true);
});

it('allows active streams above the soft limit and reclaims them only after stopping', async () => {
  const service = new AudioService();
  for (let i = 0; i < 21; i++) await service.play(sound(`active-${i}`));
  service.preload([sound('speculative')]);
  expect(elements).toHaveLength(21);
  expect(elements.every(element => !element.paused && element.src)).toBe(true);
  service.stop('active-0', true);
  expect(elements[0].removeAttribute).toHaveBeenCalledOnce();
  expect(elements.slice(1).every(element => !element.paused && element.src)).toBe(true);
});

it('keeps a fading stream until its fade has completed', async () => {
  vi.useFakeTimers();
  try {
    const service = new AudioService();
    await service.play({ ...sound('fading'), fadeOutEnabled: true, fadeOutDuration: 2 });
    for (let i = 0; i < 20; i++) await service.play(sound(`active-${i}`));
    service.stop('fading');
    service.preload([sound('new')]);
    expect(elements[0].removeAttribute).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2200);
    expect(elements[0].removeAttribute).toHaveBeenCalledOnce();
    expect(elements.slice(1).every(element => !element.paused && element.src)).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('does not let an earlier fade stop a newly started instance of the same sound', async () => {
  vi.useFakeTimers();
  try {
    const service = new AudioService();
    const cue = { ...sound('restart'), fadeOutEnabled: true, fadeOutDuration: 2 };
    await service.play(cue);
    service.stop(cue.id);
    await service.play(cue);
    await vi.advanceTimersByTimeAsync(2200);
    expect(service.isPlaying(cue.id)).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('does not let a cancelled pending play pause its replacement', async () => {
  const service = new AudioService(); const cue = sound('restart-pending');
  service.preload([cue]);
  let finish!: () => void;
  elements[0].play.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const oldPlay = service.play(cue);
  service.stop(cue.id, true);
  await service.play(cue);
  finish();
  expect(await oldPlay).toBe(false);
  expect(service.isPlaying(cue.id)).toBe(true);
});

it('does not let an earlier play rejection delete a newer playback instance', async () => {
  const service = new AudioService(); const cue = sound('reject-pending');
  service.preload([cue]);
  let fail!: (reason: Error) => void;
  elements[0].play.mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = reject; }));
  const oldPlay = service.play(cue).catch(() => false);
  service.stop(cue.id, true);
  await service.play(cue);
  fail(new Error('Interrupted earlier playback'));
  expect(await oldPlay).toBe(false);
  expect(service.isPlaying(cue.id)).toBe(true);
});

it('reclaims an over-budget stream on natural completion and preserves the completion callback', async () => {
  const service = new AudioService(); const ended = vi.fn();
  await service.play(sound('ending'), ended);
  for (let i = 0; i < 20; i++) await service.play(sound(`active-${i}`));
  elements[0].paused = true;
  elements[0].onended!();
  expect(ended).toHaveBeenCalledOnce();
  expect(elements[0].removeAttribute).toHaveBeenCalledOnce();
  service.stopAll();
  expect(elements.filter(element => element.src)).toHaveLength(20);
  expect(elements.every(element => element.paused)).toBe(true);
});

it('evicts the least recently used idle stream, rather than a recently reused one', () => {
  const service = new AudioService();
  service.preload(Array.from({ length: 20 }, (_, i) => sound(`idle-${i}`)));
  service.preload([sound('idle-0'), sound('new')]);
  expect(elements[0].removeAttribute).not.toHaveBeenCalled();
  expect(elements[1].removeAttribute).toHaveBeenCalledOnce();
});

it('bounds decoded PCM by bytes and evicts old cache references without stopping active effects', async () => {
  const service = new AudioService();
  await service.play(sound('a', SoundType.SE));
  const playingBuffer = sources[0].buffer;
  await service.play(sound('b', SoundType.SE));
  await service.play(sound('a', SoundType.SE)); // refresh a; b is now the oldest
  await service.play(sound('c', SoundType.SE)); // 72 MiB would exceed 64 MiB
  await service.play(sound('a', SoundType.SE));
  expect(decode).toHaveBeenCalledTimes(3);
  await service.play(sound('b', SoundType.SE));
  expect(decode).toHaveBeenCalledTimes(4);
  expect(sources[0].buffer).toBe(playingBuffer);
  expect(sources.every(source => source.stop.mock.calls.length === 0)).toBe(true);
});

it('plays oversized effects without retaining them or displacing small cached effects', async () => {
  const service = new AudioService();
  decode.mockResolvedValueOnce(buffer(1)).mockResolvedValue(buffer(65));
  await service.play(sound('small', SoundType.SE));
  expect(await service.play(sound('large', SoundType.SE))).toBe(true);
  expect(await service.play(sound('large', SoundType.SE))).toBe(true);
  await service.play(sound('small', SoundType.SE));
  expect(decode).toHaveBeenCalledTimes(3);
  expect(sources).toHaveLength(4);
});

it('deduplicates concurrent decoding and retains the count limit for tiny effects', async () => {
  const service = new AudioService();
  decode.mockResolvedValue(buffer(1 / 1024));
  await Promise.all([service.play(sound('first', SoundType.SE)), service.play(sound('first', SoundType.SE))]);
  expect(fetchAudio).toHaveBeenCalledOnce();
  expect(decode).toHaveBeenCalledOnce();
  for (let i = 0; i < 100; i++) await service.play(sound(`tiny-${i}`, SoundType.SE));
  await service.play(sound('tiny-99', SoundType.SE));
  expect(decode).toHaveBeenCalledTimes(101);
  await service.play(sound('first', SoundType.SE));
  expect(decode).toHaveBeenCalledTimes(102);
});

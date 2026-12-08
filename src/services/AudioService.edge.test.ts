// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from './AudioService';
import { SoundType, type SoundConfig } from '../types';
const sources: {start:ReturnType<typeof vi.fn>;stop:ReturnType<typeof vi.fn>;connect:ReturnType<typeof vi.fn>;buffer?:unknown;onended?:()=>void}[] = [];
const elements: FakeAudio[] = [];
const gains: {gain:{setValueAtTime:ReturnType<typeof vi.fn>;linearRampToValueAtTime:ReturnType<typeof vi.fn>}}[] = [];
let decode: () => Promise<{duration:number}>;
vi.mock('./NetworkMonitor', () => ({networkMonitor:{safeFetch:async()=>({ok:true,headers:{get:()=> 'audio/wav'},arrayBuffer:async()=>new ArrayBuffer(8)})}}));
class FakeAudio {
  paused = true; currentTime = 0; duration = 10; readyState = 4; src = ''; loop = false;
  ontimeupdate?:()=>void; onended?:()=>void;
  constructor() { elements.push(this); }
  play = vi.fn(async()=> { this.paused=false; });
  pause = vi.fn(()=> {this.paused=true;});
  removeAttribute = vi.fn(); load = vi.fn();
}
class FakeContext {
  state = 'running'; currentTime=0; destination={};
  createGain() { const gain = {connect:vi.fn(),disconnect:vi.fn(),gain:{value:1,cancelScheduledValues:vi.fn(),setValueAtTime:vi.fn(),linearRampToValueAtTime:vi.fn(),setValueCurveAtTime:vi.fn(),setTargetAtTime:vi.fn()}}; gains.push(gain); return gain; }
  createMediaElementSource() { return {connect:vi.fn(),disconnect:vi.fn()}; }
  createBufferSource() { const source={start:vi.fn(),stop:vi.fn(),connect:vi.fn()}; sources.push(source);return source; }
  decodeAudioData() { return decode(); }
}
const sound:SoundConfig = {id:'effect',name:'Effect',type:SoundType.SE,url:'https://example.com/effect.wav',volume:1,loopEnabled:false,startTime:2,endTime:5};
beforeEach(()=> { sources.length=0;elements.length=0;gains.length=0;decode=async()=>({duration:10});vi.stubGlobal('Audio',FakeAudio);vi.stubGlobal('AudioContext',FakeContext); });
afterEach(()=>vi.unstubAllGlobals());
describe('audio operation boundaries',()=> {
  it('fades out at the configured SE endpoint without extending the clip',async()=> {
    const service=new AudioService();await service.play({...sound,fadeOutEnabled:true,fadeOutDuration:1});
    expect(gains[3].gain.setValueAtTime).toHaveBeenCalledWith(1,0);
    const fade = gains[4].gain as typeof gains[4]['gain'] & { setValueCurveAtTime: ReturnType<typeof vi.fn> };
    expect(fade.setValueCurveAtTime).toHaveBeenCalledWith(expect.any(Float32Array), 2, 1);
    expect(sources[0].start).toHaveBeenCalledWith(0,2,3);
  });
  it('does not play an inverted SE interval',async()=> {
    const service=new AudioService();expect(await service.play({...sound,startTime:5,endTime:2})).toBe(false);
    expect(sources[0].start).not.toHaveBeenCalled();
  });
  it('plays the configured SE interval instead of the complete buffer',async()=> {
    const service=new AudioService();expect(await service.play(sound)).toBe(true);
    expect(sources[0].start).toHaveBeenCalledWith(0,2,3);
  });
  it('clamps SE end to the actual source duration',async()=> {
    const service=new AudioService();await service.play({...sound,endTime:50});
    expect(sources[0].start).toHaveBeenCalledWith(0,2,8);
  });
  it('offers monitorable, pausable and seekable SE preview',async()=> {
    const service=new AudioService();await service.playPreview(sound);
    expect(sources).toHaveLength(0);expect(service.isPlaying(sound.id)).toBe(true);
    expect(service.getPlaybackStats(sound.id)).toEqual({current:2,duration:10,isLoading:false});
    service.seek(sound.id,3);expect(service.getPlaybackStats(sound.id)?.current).toBe(3);
    await service.playPreview(sound);expect(service.isPaused(sound.id)).toBe(true);
    await service.playPreview(sound);expect(service.isPlaying(sound.id)).toBe(true);
  });
  it('does not start a decoded SE after stop all during loading',async()=> {
    let finish!:(value:{duration:number})=>void;decode=()=>new Promise(resolve=>{finish=resolve;});
    const service=new AudioService();const pending=service.play(sound);
    await vi.waitFor(()=>expect(finish).toBeDefined());service.stopAll();finish({duration:10});
    expect(await pending).toBe(false);expect(sources).toHaveLength(0);
  });
  it('cancels a pending sound individually and stops a playing preview immediately',async()=> {
    let finish!:(value:{duration:number})=>void;decode=()=>new Promise(resolve=>{finish=resolve;});
    const service=new AudioService();const pending=service.play(sound);
    await vi.waitFor(()=>expect(finish).toBeDefined());service.stop(sound.id,true);finish({duration:10});
    expect(await pending).toBe(false);
    await service.playPreview({...sound,fadeOutEnabled:true,fadeOutDuration:3});service.stop(sound.id,true);
    expect(service.isPlaying(sound.id)).toBe(false);expect(elements[0].pause).toHaveBeenCalled();
  });
});


describe('overlapping SE control', () => {
  it('pauses and resumes every instance, isolates volume, and notifies each ending', async () => {
    const service = new AudioService(); const endedA = vi.fn(); const endedB = vi.fn();
    await service.play(sound, endedA); await service.play(sound, endedB);
    await service.play({...sound, id: 'other'});
    expect(sources).toHaveLength(3);
    service.updateVolume(sound.id, 0);
    expect((gains[3].gain as unknown as {setTargetAtTime: ReturnType<typeof vi.fn>}).setTargetAtTime).toHaveBeenCalledWith(0, 0, 0.05);
    expect((gains[5].gain as unknown as {setTargetAtTime: ReturnType<typeof vi.fn>}).setTargetAtTime).toHaveBeenCalledWith(0, 0, 0.05);
    expect((gains[7].gain as unknown as {setTargetAtTime: ReturnType<typeof vi.fn>}).setTargetAtTime).not.toHaveBeenCalled();
    service.pause(sound.id);
    expect(service.isPaused(sound.id)).toBe(true); expect(service.isPlaying(sound.id)).toBe(false);
    sources[0].onended?.(); expect(endedA).not.toHaveBeenCalled();
    expect(await service.resume(sound.id)).toBe(true); expect(service.isPlaying(sound.id)).toBe(true);
    expect(sources).toHaveLength(5);
    sources[4].onended?.(); expect(endedB).toHaveBeenCalledOnce(); expect(service.isPlaying(sound.id)).toBe(true);
    sources[3].onended?.(); expect(endedA).toHaveBeenCalledOnce(); expect(service.isPlaying(sound.id)).toBe(false);
    expect(service.isPlaying('other')).toBe(true);
  });
  it('reschedules the original fade at the resumed offset and volume does not cancel fade automation', async () => {
    const service = new AudioService(); await service.play({...sound, fadeOutEnabled:true, fadeOutDuration:2});
    const ctx = (service as unknown as {ctx: FakeContext}).ctx;
    ctx.currentTime = 2; service.pause(sound.id);
    service.updateVolume(sound.id, 0.4);
    await service.resume(sound.id);
    expect(sources[1].start).toHaveBeenCalledWith(0,4,1);
    const fade = gains[4].gain as typeof gains[4]['gain'] & {setValueCurveAtTime:ReturnType<typeof vi.fn>};
    const [curve, at, duration] = fade.setValueCurveAtTime.mock.calls.at(-1)!;
    expect(at).toBe(2); expect(duration).toBe(1); expect(curve[0]).toBeCloseTo(0.5); expect(curve.at(-1)).toBe(0);
  });
  it('supports two pause/resume cycles for BGM', async () => {
    const service = new AudioService(); const bgm = {...sound, type: SoundType.BGM};
    await service.play(bgm);
    for (let i=0; i<2; i++) { service.pause(bgm.id); expect(service.isPaused(bgm.id)).toBe(true); await service.play(bgm); expect(service.isPlaying(bgm.id)).toBe(true); }
  });
  it('separates streaming fallbacks sharing a URL', async () => {
    decode = async () => { throw new Error('decode'); };
    const service = new AudioService();
    await service.play(sound); await service.play({...sound,id:'other'});
    expect(elements).toHaveLength(2); expect(elements[0]).not.toBe(elements[1]);
    service.pause(sound.id); expect(elements[0].paused).toBe(true); expect(elements[1].paused).toBe(false);
  });
});


describe('pending SE ownership', () => {
  it('keeps the newer pending mute when an older stopped decode settles', async () => {
    const finishes: Array<(buffer:{duration:number})=>void> = [];
    decode = () => new Promise(resolve => finishes.push(resolve));
    const service = new AudioService();
    const old = service.play(sound);
    await vi.waitFor(() => expect(finishes).toHaveLength(1));
    service.stopAll();
    const newer = service.play({...sound, url:'https://example.com/other.wav'});
    await vi.waitFor(() => expect(finishes).toHaveLength(2));
    service.updateVolume(sound.id, 0);
    finishes[0]({duration:10}); expect(await old).toBe(false);
    finishes[1]({duration:10}); expect(await newer).toBe(true);
    expect(gains[3].gain.setValueAtTime).toHaveBeenCalledWith(0, 0);
  });
  it('does not reuse a pending-only volume override after its request ends', async () => {
    const service = new AudioService();
    await service.play(sound); service.updateVolume(sound.id, 0); service.stop(sound.id,true);
    await service.play({...sound,volume:0.6});
    expect(gains[5].gain.setValueAtTime).toHaveBeenCalledWith(0.6, 0);
  });
});


describe('SE mixed and boundary states', () => {
  it('keeps paused instances distinct from a newly triggered hit and notifies the active end', async () => {
    const service = new AudioService(); const first = vi.fn(); const second = vi.fn();
    await service.play(sound, first); service.pause(sound.id);
    await service.play(sound, second); expect(service.isPaused(sound.id)).toBe(true); expect(service.isPlaying(sound.id)).toBe(true);
    sources[1].onended?.(); expect(second).toHaveBeenCalledOnce(); expect(service.isPlaying(sound.id)).toBe(false); expect(service.isPaused(sound.id)).toBe(true);
    await service.resume(sound.id); sources[2].onended?.(); expect(first).toHaveBeenCalledOnce();
  });
  it('finishes once if pause catches the clip at its endpoint', async () => {
    const service = new AudioService(); const ended = vi.fn();
    await service.play(sound, ended);
    (service as unknown as {ctx: FakeContext}).ctx.currentTime = 3;
    service.pause(sound.id); await service.resume(sound.id);
    sources[0].onended?.(); expect(ended).toHaveBeenCalledOnce(); expect(service.isPaused(sound.id)).toBe(false);
  });
  it('leaves failed streaming resumes paused', async () => {
    decode = async () => { throw new Error('decode'); };
    const service = new AudioService(); await service.play(sound); service.pause(sound.id);
    elements[0].play.mockRejectedValueOnce(new Error('blocked'));
    await expect(service.resume(sound.id)).rejects.toThrow('blocked');
    expect(service.isPaused(sound.id)).toBe(true); expect(service.isPlaying(sound.id)).toBe(false);
  });
});

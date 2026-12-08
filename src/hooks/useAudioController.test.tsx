// @vitest-environment jsdom
import React, { act, useState, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const resolveR2=vi.hoisted(()=>vi.fn());
vi.mock('../services/R2AssetService',()=>({getR2AssetIdFromUrl:(url:string)=>url.startsWith('r2://')?url.slice(5):null}));
vi.mock('../services/R2AudioPlayback',()=>({resolveR2Sound:resolveR2}));
import { useAudioController } from './useAudioController';
import { audioService } from '../services/AudioService';
import { type AppState, type SoundConfig, SoundType } from '../types';
vi.mock('../services/AudioService',()=>({audioService:{setVolume:vi.fn(),setDucking:vi.fn(),stop:vi.fn(),stopAll:vi.fn(),resetToStart:vi.fn(),pause:vi.fn(),resume:vi.fn(async()=>true),updateVolume:vi.fn(),isPlaying:vi.fn(()=>false),isPaused:vi.fn(()=>false),play:vi.fn(async()=>true)}}));
let controls:ReturnType<typeof useAudioController>;
let current:AppState;
let changeScenario:(id:string)=>void;
let changeSounds:(sounds:SoundConfig[])=>void;
let root:Root;
let container:HTMLDivElement;
const a:SoundConfig={id:'a',name:'A',url:'a.wav',type:SoundType.BGM,volume:1};
const b:SoundConfig={...a,id:'b',name:'B',url:'b.wav'};
const playbackError = vi.fn();
function Harness() {
  const [state,setState]=useState({volume:1,isDucking:false,isPlaying:{a:true,b:true},usedSounds:new Set(),currentScenario:{id:'test',sounds:[a,b]}} as unknown as AppState);
  const controller=useAudioController(state,setState,vi.fn(),playbackError);
  useEffect(()=>{controls=controller;current=state;
    changeSounds=(sounds:SoundConfig[])=>setState(prev=>({...prev,currentScenario:{...prev.currentScenario,sounds}}));
    changeScenario=(id:string)=>setState(prev=>({...prev,currentScenario:{...prev.currentScenario,id}}));
  },[controller,state]);return null;
}
beforeEach(async()=>{vi.clearAllMocks();vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);container=document.createElement('div');root=createRoot(container);await act(()=>root.render(<Harness/>));});
afterEach(async()=>{await act(()=>root.unmount());vi.unstubAllGlobals();});
describe('audio controller state boundaries',()=>{
  it('stops every sound through the existing all shortcut and clears playing markers',async()=>{
    await act(()=>controls.handleStopSound('all'));
    expect(audioService.stopAll).toHaveBeenCalledOnce();expect(audioService.stop).not.toHaveBeenCalled();expect(current.isPlaying).toEqual({});
  });
  it('does not revive playing markers after stop all while play is awaiting',async()=>{
    let finish!:(value:boolean)=>void;vi.mocked(audioService.play).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const pending=controls.handlePlaySound(a);await act(()=>controls.handleStopAllSounds());
    await act(async()=>{finish(true);await pending;});expect(current.isPlaying).toEqual({});
  });
  it('merges overlapping completions without resurrecting unrelated stopped sounds',async()=>{
    await act(()=>controls.handleStopAllSounds());
    let finishA!:(value:boolean)=>void;let finishB!:(value:boolean)=>void;
    vi.mocked(audioService.play).mockImplementationOnce(()=>new Promise(resolve=>{finishA=resolve;})).mockImplementationOnce(()=>new Promise(resolve=>{finishB=resolve;}));
    const pendingA=controls.handlePlaySound(a);const pendingB=controls.handlePlaySound(b);
    await act(async()=>{finishA(true);await pendingA;});await act(async()=>{finishB(true);await pendingB;});
    expect(current.isPlaying).toEqual({a:true,b:true});
  });
});

describe('pending R2 playback cancellation',()=>{
  const r2Sound={...a,url:'r2://asset'};
  function pendingRead(){
    let finish!:(sound:SoundConfig)=>void;
    resolveR2.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    return ()=>finish({...a,url:'blob:local'});
  }
  it.each(['one','all','scenario'])('cancels a download after %s stop or navigation',async action=>{
    const finish=pendingRead();let pending!:Promise<void>;
    await act(()=>{pending=controls.handlePlaySound(r2Sound);});
    await act(()=>{if(action==='one')controls.handleStopSound(a.id);else if(action==='all')controls.handleStopAllSounds();else changeScenario('other');});
    await act(async()=>{finish();await pending;});expect(audioService.play).not.toHaveBeenCalled();
  });
  it('cancels a pending download when another sound in its choke group starts',async()=>{
    await act(()=>changeSounds([{...a,chokeGroup:'one'},{...b,chokeGroup:'one'}]));
    const finish=pendingRead();let pending!:Promise<void>;
    await act(()=>{pending=controls.handlePlaySound({...r2Sound,chokeGroup:'one'});});
    await act(()=>controls.handlePlaySound({...b,chokeGroup:'one'}));
    await act(async()=>{finish();await pending;});
    expect(audioService.play).toHaveBeenCalledOnce();expect(vi.mocked(audioService.play).mock.calls[0][0].id).toBe('b');
  });
  it('does not resurrect the playing marker after an individual stop during engine loading',async()=>{
    let finish!:(value:boolean)=>void;vi.mocked(audioService.play).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const pending=controls.handlePlaySound(a);await act(()=>controls.handleStopSound(a.id));
    await act(async()=>{finish(true);await pending;});expect(current.isPlaying[a.id]).toBe(false);
  });
});


describe('pause and resume', () => {
  it('does not restore a playing marker when pause happens during a pending play', async () => {
    let finish!: (value: boolean) => void;
    vi.mocked(audioService.play).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    let pending!: Promise<void>;
    await act(() => { pending = controls.handlePlaySound(a); });
    vi.mocked(audioService.isPlaying).mockReturnValue(true);
    await act(() => controls.handlePauseSound(a.id));
    await act(async () => { finish(true); await pending; });
    expect(current.isPlaying[a.id]).toBe(false);
  });
  it('keeps the original ended callback valid after resuming, and invalidates it after stop', async () => {
    await act(() => controls.handleStopAllSounds());
    let ended: (() => void) | undefined;
    vi.mocked(audioService.play).mockImplementation(async (_sound, callback) => { if (!ended) ended = callback; return true; });
    await act(() => controls.handlePlaySound(a));
    vi.mocked(audioService.isPlaying).mockReturnValue(true);
    await act(() => controls.handlePauseSound(a.id));
    expect(audioService.pause).toHaveBeenCalledWith(a.id);
    expect(current.isPlaying[a.id]).toBe(false);
    vi.mocked(audioService.isPaused).mockReturnValue(true);
    await act(() => controls.handlePlaySound(a));
    await act(() => ended?.());
    expect(current.isPlaying[a.id]).toBe(false);
    await act(() => controls.handleStopSound(a.id));
    vi.mocked(audioService.isPaused).mockReturnValue(false);
    await act(() => controls.handlePlaySound(a));
    await act(() => ended?.());
    expect(current.isPlaying[a.id]).toBe(true);
  });
});


describe('console stop and restart', () => {
  it('resets a stopped BGM after play starts but before its promise settles', async () => {
    let finish!: (value: boolean) => void;
    vi.mocked(audioService.play).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(() => controls.handleConsoleStopSound(a.id));
    let pending!: Promise<void>;
    await act(() => { pending = controls.handlePlaySound(a); });
    expect(audioService.resetToStart).toHaveBeenCalledWith(a.id);
    expect(vi.mocked(audioService.play).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(audioService.resetToStart).mock.invocationCallOrder[0]);
    await act(async () => { finish(true); await pending; });
  });
  it('leaves pause/resume and ordinary stop playback position alone', async () => {
    vi.mocked(audioService.isPlaying).mockReturnValue(true);
    await act(() => controls.handlePauseSound(a.id));
    vi.mocked(audioService.isPaused).mockReturnValue(true);
    await act(() => controls.handlePlaySound(a));
    expect(audioService.resetToStart).not.toHaveBeenCalled();
    await act(() => controls.handleStopSound(a.id));
    vi.mocked(audioService.isPaused).mockReturnValue(false);
    await act(() => controls.handlePlaySound(a));
    expect(audioService.resetToStart).not.toHaveBeenCalled();
  });
  it('waits for R2 resolution and does not reset a cancelled request', async () => {
    let finish!: (sound: SoundConfig) => void;
    resolveR2.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await act(() => controls.handleConsoleStopSound(a.id));
    let pending!: Promise<void>;
    await act(() => { pending = controls.handlePlaySound({...a, url: 'r2://asset'}); });
    expect(audioService.resetToStart).not.toHaveBeenCalled();
    await act(() => controls.handleStopSound(a.id));
    await act(async () => { finish({...a, url: 'blob:local'}); await pending; });
    expect(audioService.resetToStart).not.toHaveBeenCalled();
  });
});

describe('overlapping SE requests', () => {
  const se: SoundConfig = { ...a, id: 'se', type: SoundType.SE, url: 'r2://se' };
  it('allows concurrent R2 requests for the same SE and cancels them on pause', async () => {
    await act(() => changeSounds([se]));
    const finishes: Array<(value: SoundConfig) => void> = [];
    resolveR2.mockImplementation(() => new Promise(resolve => { finishes.push(resolve); }));
    let first!: Promise<void>, second!: Promise<void>;
    await act(() => { first = controls.handlePlaySound(se); second = controls.handlePlaySound(se); });
    await act(async () => { finishes[1]({ ...se, url: 'blob:two' }); finishes[0]({ ...se, url: 'blob:one' }); await Promise.all([first, second]); });
    expect(audioService.play).toHaveBeenCalledTimes(2);
    await act(() => { first = controls.handlePlaySound(se); controls.handlePauseSound(se.id); });
    await act(async () => { finishes[2]({ ...se, url: 'blob:three' }); await first; });
    expect(audioService.play).toHaveBeenCalledTimes(2);
  });
  it('uses the latest mute volume after an R2 resolve and retains independent paused state', async () => {
    await act(() => changeSounds([se]));
    let finish!: (sound: SoundConfig) => void;
    resolveR2.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    let pending!: Promise<void>;
    await act(() => { pending = controls.handlePlaySound(se); });
    await act(() => changeSounds([{ ...se, volume: 0 }]));
    await act(async () => { finish({ ...se, url: 'blob:ready' }); await pending; });
    expect(vi.mocked(audioService.play).mock.calls[0][0].volume).toBe(0);
    vi.mocked(audioService.isPaused).mockReturnValue(true);
    await act(() => controls.handlePauseSound(se.id));
    expect(controls.pausedSounds[se.id]).toBe(true);
    vi.mocked(audioService.isPaused).mockReturnValue(false);
    await act(() => controls.handleResumeSound(se.id));
    expect(audioService.resume).toHaveBeenCalledWith(se.id);
    expect(controls.pausedSounds[se.id]).toBe(false);
  });
  it('clears the playing marker when the earlier overlapping cue ends last', async () => {
    const local = { ...se, url: 'se.wav' };
    await act(() => changeSounds([local]));
    const endings: Array<() => void> = [];
    vi.mocked(audioService.play).mockImplementation(async (_sound, ended) => {
      if (ended) endings.push(ended);
      return true;
    });
    vi.mocked(audioService.isPlaying).mockReturnValue(true);
    await act(async () => { await controls.handlePlaySound(local); await controls.handlePlaySound(local); });
    vi.mocked(audioService.isPlaying).mockReturnValueOnce(true).mockReturnValueOnce(false);
    await act(() => endings[1]());
    expect(current.isPlaying[local.id]).toBe(true);
    await act(() => endings[0]());
    expect(current.isPlaying[local.id]).toBe(false);
  });
  it('reports resume failures and retains mixed playing/paused state', async () => {
    const local = { ...se, url: 'se.wav' };
    await act(() => changeSounds([local]));
    vi.mocked(audioService.isPaused).mockReturnValue(true);
    await act(() => controls.handlePauseSound(local.id));
    vi.mocked(audioService.isPlaying).mockReturnValue(true);
    await act(() => controls.handlePlaySound(local));
    expect(current.isPlaying[local.id]).toBe(true);
    expect(controls.pausedSounds[local.id]).toBe(true);
    vi.mocked(audioService.isPlaying).mockReturnValue(true);
    vi.mocked(audioService.resume).mockRejectedValueOnce(new Error('再開失敗'));
    await act(() => controls.handleResumeSound(local.id));
    expect(playbackError).toHaveBeenCalledWith('再開失敗');
    expect(current.isPlaying[local.id]).toBe(true);
    expect(controls.pausedSounds[local.id]).toBe(true);
  });
});

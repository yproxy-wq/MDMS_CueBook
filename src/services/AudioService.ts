
import { FadeCurve, SoundConfig, SoundType } from '../types';
import { networkMonitor } from './NetworkMonitor';
import { createFadeCurve, getFadeCurveProgress, normalizeFadeCurve } from '../utils/fadeCurve';

const MAX_DECODED_CACHE_BYTES = 64 * 1024 * 1024;
const MAX_DECODED_CACHE_ENTRIES = 100;
const MAX_STREAM_CACHE_ENTRIES = 20;

export class AudioService {
  private playbackGeneration = 0;
  private effectCounter = 0;
  private pendingEffects = new Map<string, Set<{ volume?: number }>>();
  private soundGenerations = new Map<string, number>();
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private seGain: GainNode | null = null;
  private silentAudio: HTMLAudioElement | null = null;
  private silentNoiseNode: AudioWorkletNode | ScriptProcessorNode | AudioBufferSourceNode | null = null;
  private isSilentAudioStarted: boolean = false;
  private onStatusChange: ((active: boolean) => void) | null = null;
  
  // Cache for decoded AudioBuffers (for low-latency effects)
  private bufferPool: Map<string, AudioBuffer> = new Map();
  private bufferPoolBytes = 0;
  private loadingBuffers: Map<string, Promise<AudioBuffer | null>> = new Map();
  
  // Cache for preloaded/reusable audio elements and their Web Audio nodes
  private audioPool: Map<string, {
    element: HTMLAudioElement;
    source: MediaElementAudioSourceNode;
    gain: GainNode;
  }> = new Map();
  
  private activeNodes: Map<string, { 
    element?: HTMLAudioElement;
    bufferSource?: AudioBufferSourceNode;
    gain: GainNode; 
    chokeGroup?: string;
    isLoop: boolean;
    stopping?: boolean;
    fadeOutDuration?: number;
    config: SoundConfig;
    buffer?: AudioBuffer;
    offset?: number;
    end?: number;
    startedAt?: number;
    paused?: boolean;
    onEnded?: () => void;
    volume?: number;
    fadeGain?: GainNode;
    initialOffset?: number;
    streamPoolKey?: string;
  }> = new Map();

  constructor() {
    // 100ms周期のタイマーは、バックグラウンドでの遅延やCPU無駄消費の原因になるため完全廃止し、ontimeupdate イベントで代替
    if (typeof window !== 'undefined') {
      const handleRestore = () => {
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch((e) => console.warn('[AudioService] Auto resume failed on focus/restore:', e));
        }
      };
      window.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') handleRestore();
      });
      window.addEventListener('focus', handleRestore);
    }
  }

  private init() {
    if (this.ctx) return;
    const audioWindow = window as Window & { webkitAudioContext?: typeof AudioContext };
    const AudioContextConstructor = window.AudioContext || audioWindow.webkitAudioContext;
    if (!AudioContextConstructor) {
      throw new Error('DERR_01: Web Audio API is unavailable in this browser.');
    }
    this.ctx = new AudioContextConstructor();
    this.masterGain = this.ctx.createGain();
    this.bgmGain = this.ctx.createGain();
    this.seGain = this.ctx.createGain();

    this.bgmGain.connect(this.masterGain);
    this.seGain.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);
  }

  private scheduleFadeIn(gain: GainNode, targetVolume: number, duration: number, curve?: FadeCurve) {
    const now = this.ctx!.currentTime;
    const param = gain.gain;
    param.cancelScheduledValues(now);
    param.setValueAtTime(0, now);
    if (duration <= 0) {
      param.setValueAtTime(targetVolume, now);
      return;
    }
    if (normalizeFadeCurve(curve) === 'linear') {
      param.linearRampToValueAtTime(targetVolume, now + duration);
      return;
    }
    param.setValueCurveAtTime(createFadeCurve(curve, 0, targetVolume), now, duration);
  }

  private scheduleFadeOut(gain: GainNode, duration: number, curve?: FadeCurve) {
    const now = this.ctx!.currentTime;
    const param = gain.gain;
    param.cancelScheduledValues(now);
    if (duration <= 0) {
      param.setValueAtTime(0, now);
      return;
    }
    if (normalizeFadeCurve(curve) === 'linear') {
      param.linearRampToValueAtTime(0, now + duration);
      return;
    }
    const currentVolume = Math.max(0, param.value);
    param.setValueAtTime(currentVolume, now);
    param.setValueCurveAtTime(createFadeCurve(curve, currentVolume, 0), now, duration);
  }

  private scheduleEffectEnvelope(gain: GainNode, config: SoundConfig, start: number, end: number, position: number) {
    const now = this.ctx!.currentTime;
    const fadeIn = config.fadeInEnabled ? Math.min(Math.max(0, config.fadeInDuration ?? 3), end - start) : 0;
    const fadeOut = config.fadeOutEnabled ? Math.min(Math.max(0, config.fadeOutDuration ?? 3), end - start - fadeIn) : 0;
    const fadeOutStart = end - fadeOut;
    const valueAt = (at: number) => {
      if (fadeIn > 0 && at < start + fadeIn) return getFadeCurveProgress(config.fadeInCurve, (at - start) / fadeIn);
      if (fadeOut > 0 && at > fadeOutStart) return 1 - getFadeCurveProgress(config.fadeOutCurve, (at - fadeOutStart) / fadeOut);
      return 1;
    };
    const param = gain.gain;
    param.cancelScheduledValues(0);
    param.setValueAtTime(valueAt(position), now);
    const schedule = (from: number, to: number) => {
      if (to <= from) return;
      const values = Float32Array.from({ length: 32 }, (_, i) => valueAt(from + (to - from) * i / 31));
      param.setValueCurveAtTime(values, now + from - position, to - from);
    };
    if (position < start + fadeIn) schedule(position, start + fadeIn);
    if (fadeOut > 0 && position < end) schedule(Math.max(position, fadeOutStart), end);
  }

  private cacheDecodedBuffer(url: string, buffer: AudioBuffer) {
    // AudioBuffer stores float32 PCM; compressed download size is not a memory estimate.
    const bytes = buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
    if (!Number.isFinite(bytes) || bytes <= 0 || bytes > MAX_DECODED_CACHE_BYTES) return;
    while (this.bufferPool.size >= MAX_DECODED_CACHE_ENTRIES || this.bufferPoolBytes + bytes > MAX_DECODED_CACHE_BYTES) {
      const oldest = this.bufferPool.entries().next().value;
      if (!oldest) break;
      this.bufferPool.delete(oldest[0]);
      this.bufferPoolBytes -= oldest[1].length * oldest[1].numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
    }
    this.bufferPool.set(url, buffer);
    this.bufferPoolBytes += bytes;
    // Removing a cache reference never stops a source: playing sources retain their buffer.
  }

  private trimAudioPool(targetSize = MAX_STREAM_CACHE_ENTRIES) {
    if (this.audioPool.size <= targetSize) return;
    const retained = new Set(Array.from(this.activeNodes.values(), node => node.element));
    for (const [url, cached] of this.audioPool) {
      if (this.audioPool.size <= targetSize) break;
      // Includes paused, fading and play()-pending sounds so they can resume intact.
      if (retained.has(cached.element) || !cached.element.paused) continue;
      try {
        cached.element.onended = null;
        cached.element.ontimeupdate = null;
        cached.element.removeAttribute('src');
        cached.element.load();
        cached.source.disconnect();
        cached.gain.disconnect();
        this.audioPool.delete(url);
      } catch (err) {
        console.warn('[AudioService] Failed cleaning unused audio node:', err);
      }
    }
  }

  private async fetchAndDecode(url: string): Promise<AudioBuffer | null> {
    const cached = this.bufferPool.get(url);
    if (cached) {
      this.bufferPool.delete(url);
      this.bufferPool.set(url, cached);
      return cached;
    }
    if (this.loadingBuffers.has(url)) return this.loadingBuffers.get(url)!;

    const promise = (async () => {
      try {
        const targetUrl = url.startsWith('data:') ? url : this.transformUrl(url);
        const response = await networkMonitor.safeFetch(targetUrl);
        
        if (!response.ok) {
          throw new Error(`FERR_${response.status}`);
        }

        const contentType = response.headers.get('content-type');
        if (contentType && (contentType.includes('text/html') || contentType.includes('application/json'))) {
          throw new Error('FERR_TYPE');
        }

        const arrayBuffer = await response.arrayBuffer();
        if (!arrayBuffer || arrayBuffer.byteLength === 0) {
          throw new Error("FERR_EMPTY");
        }

        if (arrayBuffer.byteLength > 40 * 1024 * 1024) {
          console.warn(`[AudioService] Large file (${Math.round(arrayBuffer.byteLength / 1024 / 1024)}MB). Decoding may lag.`);
        }

        try {
          const audioBuffer = await this.ctx!.decodeAudioData(arrayBuffer);
          this.cacheDecodedBuffer(url, audioBuffer);
          return audioBuffer;
        } catch {
          throw new Error(`DERR_01`);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[AudioService][${msg}] Failed: ${url.substring(0, 50)}...`);
        return null;
      } finally {
        this.loadingBuffers.delete(url);
      }
    })();

    this.loadingBuffers.set(url, promise);
    return promise;
  }

  /**
   * ユーザーの初回操作時に呼び出し、バックグラウンド再生を維持するための
   * 無音または極小音量の信号を開始します。
   */
  public async activateAudio(scenarioTitle: string = "CueBook Session", mode: 'silent-wav' | 'white-noise' = 'silent-wav') {
    this.init();
    if (this.ctx!.state === 'suspended') {
      await this.ctx!.resume();
    }

    if (this.isSilentAudioStarted) {
      return;
    }

    // iOS/Android のサイレントスイッチ対策として、少量のノイズ信号を発生させる
    if (mode === 'white-noise') { 
      try {
        const bufferSize = 2 * this.ctx!.sampleRate;
        const noiseBuffer = this.ctx!.createBuffer(1, bufferSize, this.ctx!.sampleRate);
        const output = noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
          output[i] = (Math.random() * 2 - 1) * 0.005; // 極小
        }

        const whiteNoise = this.ctx!.createBufferSource();
        whiteNoise.buffer = noiseBuffer;
        whiteNoise.loop = true;

        const noiseGain = this.ctx!.createGain();
        noiseGain.gain.value = 1.0; 

        whiteNoise.connect(noiseGain);
        noiseGain.connect(this.masterGain!);
        
        whiteNoise.start();
        this.silentNoiseNode = whiteNoise;
        this.isSilentAudioStarted = true;
        this.updateMediaSession(scenarioTitle);
        if (this.onStatusChange) this.onStatusChange(true);
      } catch (err) {
        console.warn("Silent node generation failed:", err);
      }
    }
    
    // HTMLAudioElement 側も並行して動かしておく（メディアセッション維持のため）
    const silentWav = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQQAAAAAAA==";
    this.silentAudio = new Audio(silentWav);
    this.silentAudio.loop = true;
    this.silentAudio.volume = 0.01;
    try {
      await this.silentAudio.play();
    } catch (err) {
      console.warn("Silent audio element failed:", err);
    }
  }

  public setStatusCallback(callback: (active: boolean) => void) {
    this.onStatusChange = callback;
    callback(this.isSilentAudioStarted);
  }

  public get isBTActive(): boolean {
    return this.isSilentAudioStarted;
  }

  private updateMediaSession(title: string) {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: title,
        artist: 'CueBook GM Engine',
        album: 'Scenario Master Dashboard',
        artwork: [
          { src: 'https://github.com/yproxy-wq/MDMS_CueBook/blob/main/CueBookIcon.png?raw=true', sizes: '512x512', type: 'image/png' }
        ]
      });

      navigator.mediaSession.setActionHandler('play', () => {
        this.ctx?.resume();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        this.ctx?.suspend();
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        this.stopAll();
      });
    }
  }



  public transformUrl(url: string): string {
    if (!url) return url;
    const targetUrl = url.trim();

    // GitHub raw conversion
    if (targetUrl.includes('github.com') && targetUrl.includes('/raw/')) {
      return targetUrl
        .replace('github.com', 'raw.githubusercontent.com')
        .replace('/raw/', '/');
    }

    const driveRegex = /(?:https?:\/\/)?(?:drive|docs)\.google\.com\/(?:file\/d\/|open\?id=)([a-zA-Z0-9_-]+)/i;
    const driveMatch = targetUrl.match(driveRegex);
    if (driveMatch && driveMatch[1]) {
      return `https://docs.google.com/uc?id=${driveMatch[1]}&export=download`;
    }

    if (targetUrl.includes('dropbox.com') || targetUrl.includes('db.tt')) {
      let directUrl = targetUrl
        .replace('www.dropbox.com', 'dl.dropboxusercontent.com')
        .replace('db.tt', 'dl.dropboxusercontent.com');
      if (directUrl.includes('dl=0')) {
        directUrl = directUrl.replace('dl=0', 'raw=1');
      } else if (!directUrl.includes('raw=1')) {
        const separator = directUrl.includes('?') ? '&' : '?';
        directUrl = `${directUrl}${separator}raw=1`;
      }
      return directUrl;
    }
    return targetUrl;
  }

  setVolume(value: number) {
    if (!this.masterGain) return;
    this.masterGain.gain.setTargetAtTime(value, this.ctx!.currentTime, 0.1);
  }

  setDucking(active: boolean) {
    if (!this.bgmGain) return;
    const target = active ? 0.2 : 1.0;
    this.bgmGain.gain.setTargetAtTime(target, this.ctx!.currentTime, 0.2);
  }

  stopAll() {
    this.playbackGeneration += 1;
    this.activeNodes.forEach((node) => {
      node.stopping = true;
      if (node.element) node.element.pause();
      if (node.bufferSource) try { node.bufferSource.stop(); } catch (e) { console.warn(e); }
      if (this.ctx) {
        node.gain.gain.cancelScheduledValues(this.ctx.currentTime);
        node.gain.gain.setValueAtTime(0, this.ctx.currentTime);
      }
    });
    this.activeNodes.clear();
    this.pendingEffects.clear();
    this.trimAudioPool();
  }

  getPlaybackStats(id: string) {
    const node = this.activeNodes.get(id);
    if (!node) return null;
    if (node.element) {
      return {
        current: node.element.currentTime,
        duration: node.element.duration || 0,
        isLoading: node.element.readyState < 2
      };
    }
    // For AudioBufferSourceNode, we don't directly have currentTime. 
    // We'd need to track it manually if needed, but usually SEs don't need seekbars in the board.
    return null; 
  }

  seek(id: string, time: number) {
    const node = this.activeNodes.get(id);
    if (node && node.element) {
      node.element.currentTime = time;
    }
  }

  public resetToStart(id: string) {
    const node = this.activeNodes.get(id);
    if (node && node.element) {
      node.element.currentTime = node.config.startTime || 0;
    }
  }

  public pause(id: string) {
    // Invalidate pending decode requests without changing already active instances.
    this.soundGenerations.set(id, (this.soundGenerations.get(id) || 0) + 1);
    this.activeNodes.forEach(node => {
      if (node.config.id !== id || node.stopping || node.paused) return;
      if (node.element) node.element.pause();
      if (node.bufferSource && node.buffer && this.ctx) {
        node.offset = Math.min(node.end ?? node.buffer.duration, (node.offset ?? 0) + this.ctx.currentTime - (node.startedAt ?? this.ctx.currentTime));
        node.paused = true;
        (node.fadeGain || node.gain).gain.cancelScheduledValues(0);
        const source = node.bufferSource;
        node.bufferSource = undefined;
        try { source.stop(); } catch { /* already ended */ }
      } else if (node.element) node.paused = true;
    });
  }

  public async resume(id: string): Promise<boolean> {
    const pending: Promise<void>[] = [];
    let resumed = false;
    this.activeNodes.forEach((node, key) => {
      if (node.config.id !== id || !node.paused || node.stopping) return;
      resumed = true;
      if (this.ctx && node.volume !== undefined) {
        node.gain.gain.cancelScheduledValues(this.ctx.currentTime);
        node.gain.gain.setValueAtTime(node.volume, this.ctx.currentTime);
      }
      if (node.element) {
        node.paused = false;
        const element = node.element;
        pending.push(element.play().then(() => {
          if (this.activeNodes.get(key) !== node && ![...this.activeNodes.values()].some(item => item.element === element)) element.pause();
        }).catch(error => { if (this.activeNodes.get(key) === node) node.paused = true; throw error; }));
      } else if (node.buffer && this.ctx && node.gain) {
        const offset = node.offset ?? 0;
        const end = node.end ?? node.buffer.duration;
        if (end <= offset) { node.paused = false; this.finishEffect(key); return; }
        const source = this.ctx.createBufferSource();
        source.buffer = node.buffer;
        source.connect(node.gain);
        node.bufferSource = source;
        this.scheduleEffectEnvelope(node.fadeGain || node.gain, node.config, node.initialOffset ?? 0, end, offset);
        node.startedAt = this.ctx.currentTime;
        node.paused = false;
        source.onended = () => this.finishEffect(key, source);
        source.start(0, offset, end - offset);
      }
    });
    await Promise.all(pending);
    return resumed;
  }

  private finishEffect(key: string, source?: AudioBufferSourceNode) {
    const node = this.activeNodes.get(key);
    if (!node || node.stopping || node.paused || (source && node.bufferSource !== source)) return;
    this.activeNodes.delete(key);
    this.trimAudioPool();
    node.onEnded?.();
  }

  public updateVolume(id: string, volume: number) {
    this.pendingEffects.get(id)?.forEach(token => { token.volume = volume; });
    this.activeNodes.forEach(node => {
      if (node.config.id !== id || !this.ctx || node.stopping) return;
      try {
        node.volume = volume;
        node.gain.gain.cancelScheduledValues(this.ctx.currentTime);
        node.gain.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.05);
      } catch (err) {
        console.warn(`Failed to update volume for ${id}:`, err);
      }
    });
  }

  /**
   * 必要な音源を事前に読み込み、キャッシュに配置します。
   */
  public preload(sounds: (SoundConfig | string)[]) {
    sounds.forEach(item => {
      const url = typeof item === 'string' ? item : item.url;
      const type = typeof item === 'string' ? null : item.type;
      
      this.getOrBufferSource(url, false);
      
      // SEの場合はメモリにデコード（低レイテンシ用）
      // 型情報がない場合(紐付けのみ)は一律デコードを試みるが、巨大なBGMを避けるため型判別を優先
      if (type === SoundType.SE || type === null) {
        if (!url.startsWith('data:')) {
          this.fetchAndDecode(url);
        }
      }
    });
  }

  private getOrBufferSource(url: string, forPlayback = true, instanceKey?: string): { element: HTMLAudioElement, source: MediaElementAudioSourceNode, gain: GainNode } | null {
    this.init();
    const streamUrl = this.transformUrl(url);
    if (!streamUrl) return null;

    const poolKey = instanceKey || streamUrl;
    let cached = this.audioPool.get(poolKey);
    if (!cached) {
      this.trimAudioPool(MAX_STREAM_CACHE_ENTRIES - 1);
      // Keep active sounds even above the soft limit. Speculative preloads must wait.
      if (!forPlayback && this.audioPool.size >= MAX_STREAM_CACHE_ENTRIES) return null;

      const element = new Audio();
      element.src = streamUrl;
      element.preload = "auto";
      if (!streamUrl.startsWith('data:')) {
        element.crossOrigin = "anonymous";
      }

      // Safe, loop boundary observer triggered directly by the browser audio thread
      element.ontimeupdate = () => {
        this.activeNodes.forEach((node) => {
          if (node.element === element) {
            const { config } = node;
            if (config.loopEnabled && config.loopEnd && config.loopEnd > 0) {
              if (element.currentTime >= config.loopEnd) {
                element.currentTime = config.loopStart || 0;
              }
            } else if (config.endTime && config.endTime > 0) {
              if (element.currentTime >= config.endTime) {
                element.pause();
                element.currentTime = config.startTime || 0;
              }
            }
          }
        });
      };
      
      const source = this.ctx!.createMediaElementSource(element);
      const gain = this.ctx!.createGain();
      source.connect(gain);
      
      cached = { element, source, gain };
      this.audioPool.set(poolKey, cached);
    } else {
      this.audioPool.delete(poolKey);
      this.audioPool.set(poolKey, cached);
    }
    return cached;
  }

  public isPlaying(id: string): boolean {
    return [...this.activeNodes.values()].some(node => node.config.id === id && !node.paused && !node.stopping && (!!node.bufferSource || !!(node.element && !node.element.paused)));
  }

  public isPaused(id: string): boolean {
    return [...this.activeNodes.values()].some(node => node.config.id === id && !node.stopping && (node.paused || !!(node.element && node.element.paused)));
  }

  playPreview(sound: SoundConfig, onEnded?: () => void): Promise<boolean> {
    return this.play(sound, onEnded, true);
  }

  async play(sound: SoundConfig, onEnded?: () => void, preview = false): Promise<boolean> {
    const generation = this.playbackGeneration;
    const soundGeneration = this.soundGenerations.get(sound.id) || 0;
    const cancelled = () => generation !== this.playbackGeneration || soundGeneration !== (this.soundGenerations.get(sound.id) || 0);
    this.init();
    if (this.ctx!.state === 'suspended') {
      // Keep play() in the user gesture call stack for iOS/iPadOS.
      void this.ctx!.resume().catch((error) => console.warn('[AudioService] Resume failed:', error));
    }

    if (!sound.url) return false;

    const isSE = sound.type === SoundType.SE && !sound.loopEnabled && !preview;

    // Toggle logic for BGM / looping sounds
    if (!isSE) {
      const existing = this.activeNodes.get(sound.id);
      if (existing?.element && existing.stopping) {
        // A new cue during fade-out starts a new instance; it is not a pause toggle.
        existing.element.pause();
        this.activeNodes.delete(sound.id);
      } else if (existing && existing.element) {
        if (existing.element.paused) {
          await existing.element.play();
          existing.paused = false;
        } else {
          existing.element.pause();
          existing.paused = true;
        }
        if (cancelled()) {
          if (![...this.activeNodes.values()].some(node => node !== existing && node.element === existing.element)) existing.element.pause();
          return false;
        }
        return true;
      }
    }

    if (sound.chokeGroup) {
      this.activeNodes.forEach((node, activeKey) => {
        if (node.chokeGroup === sound.chokeGroup) {
          this.stop(activeKey);
        }
      });
    }

    const fadeIn = sound.fadeInEnabled ? (sound.fadeInDuration ?? 3.0) : 0;
    const targetVolume = sound.volume !== undefined ? sound.volume : 1.0;
    const instanceKey = isSE ? `${sound.id}_se_${++this.effectCounter}` : sound.id;

    // SE optimization: AudioBuffer usage for parallel processing and low latency
    let fallbackVolume = targetVolume;
    if (isSE) {
       const token: { volume?: number } = {};
       const pending = this.pendingEffects.get(sound.id) || new Set();
       pending.add(token);
       this.pendingEffects.set(sound.id, pending);
       try {
         const buffer = await this.fetchAndDecode(sound.url);
         if (cancelled()) return false;
         if (buffer) {
           const source = this.ctx!.createBufferSource();
           source.buffer = buffer;
           const gain = this.ctx!.createGain();
           const fadeGain = this.ctx!.createGain();
           source.connect(gain);
           gain.connect(fadeGain);
           fadeGain.connect(this.seGain!);

           const effectVolume = token.volume ?? targetVolume;
           gain.gain.setValueAtTime(effectVolume, this.ctx!.currentTime);

           const offset = Math.min(Math.max(0, sound.startTime || 0), buffer.duration);
           const end = sound.endTime && sound.endTime > 0 ? Math.min(sound.endTime, buffer.duration) : buffer.duration;
           if (end <= offset) return false;
           this.scheduleEffectEnvelope(fadeGain, sound, offset, end, offset);
           source.start(0, offset, end - offset);
           this.activeNodes.set(instanceKey, {
             bufferSource: source,
             gain,
             chokeGroup: sound.chokeGroup,
             isLoop: false,
             config: sound,
             buffer, offset, end, startedAt: this.ctx!.currentTime, onEnded, volume: effectVolume, fadeGain, initialOffset: offset
           });
           source.onended = () => this.finishEffect(instanceKey, source);
           return true;
         }
       } catch (err) {
         console.warn(`[AudioService] decodeAudioData failed for SE ${sound.id}, falling back to streaming:`, err);
       } finally {
         fallbackVolume = token.volume ?? targetVolume;
         pending.delete(token);
         if (pending.size === 0 && this.pendingEffects.get(sound.id) === pending) this.pendingEffects.delete(sound.id);
       }
    }

    // Default to streaming (BGM) or fallback
    if (cancelled()) return false;
    const cached = this.getOrBufferSource(sound.url, true, isSE ? instanceKey : undefined);
    if (!cached) return false;
    const { element, gain } = cached;
    if (!element.paused && !isSE) element.pause();
    
    element.loop = !!sound.loopEnabled && (!sound.loopEnd || sound.loopEnd === 0);
    
    gain.disconnect(); 
    const fadeGain = isSE ? this.ctx!.createGain() : undefined;
    if (fadeGain) { gain.connect(fadeGain); fadeGain.connect(this.seGain!); }
    else if (sound.type === SoundType.BGM) gain.connect(this.bgmGain!);
    else gain.connect(this.seGain!);

    if (fadeGain) {
      gain.gain.setValueAtTime(fallbackVolume, this.ctx!.currentTime);
      this.scheduleFadeIn(fadeGain, 1, fadeIn, sound.fadeInCurve);
    } else this.scheduleFadeIn(gain, targetVolume, fadeIn, sound.fadeInCurve);

    const playbackNode = {
      element,
      gain, 
      chokeGroup: sound.chokeGroup,
      isLoop: !!sound.loopEnabled,
      fadeOutDuration: sound.fadeOutDuration,
      config: sound,
      onEnded: isSE ? onEnded : undefined,
      volume: isSE ? fallbackVolume : targetVolume,
      fadeGain,
      streamPoolKey: isSE ? instanceKey : undefined
    };
    this.activeNodes.set(instanceKey, playbackNode);

    element.onended = () => {
      if (isSE) { this.finishEffect(instanceKey); return; }
      if (!sound.loopEnabled && this.activeNodes.get(instanceKey) === playbackNode) {
        this.activeNodes.delete(instanceKey);
        this.trimAudioPool();
        if (onEnded) onEnded();
      }
    };

    try {
      if (sound.startTime !== undefined && (element.currentTime < 0.1 || element.currentTime < sound.startTime)) {
        element.currentTime = sound.startTime;
      }
      await element.play();
      if (cancelled()) {
        if (![...this.activeNodes.values()].some(node => node !== playbackNode && node.element === element)) element.pause();
        return false;
      }
      return true;
    } catch (err) {
      if (cancelled()) return false;
      console.warn("Audio play failed:", err);
      if (this.activeNodes.get(instanceKey) === playbackNode) this.activeNodes.delete(instanceKey);
      this.trimAudioPool();
      throw err;
    }
  }

  stop(id: string, immediate = false) {
    this.soundGenerations.set(id, (this.soundGenerations.get(id) || 0) + 1);
    const keysToStop: string[] = [];
    this.activeNodes.forEach((node, key) => {
      if (key === id || node.config.id === id) {
        keysToStop.push(key);
      }
    });

    if (keysToStop.length === 0) return;

    keysToStop.forEach((key) => {
      const node = this.activeNodes.get(key);
      if (!node) return;

      const { element, gain, config, bufferSource } = node;
      node.stopping = true;
      const fadeOut = !immediate && config.fadeOutEnabled ? (config.fadeOutDuration ?? 3.0) : 0;
      
      try {
        if (node.fadeGain && this.ctx) {
          const current = node.fadeGain.gain.value;
          node.fadeGain.gain.cancelScheduledValues(0);
          node.fadeGain.gain.setValueAtTime(current, this.ctx.currentTime);
        }
        this.scheduleFadeOut(node.fadeGain || gain, fadeOut, config.fadeOutCurve);
        
        const finish = () => {
          const currentNode = this.activeNodes.get(key);
          if (currentNode === node) {
            if (currentNode.element === element && element) element.pause();
            if (currentNode.bufferSource === bufferSource && bufferSource) {
              try { currentNode.bufferSource.stop(); } catch (err) { console.warn(err); }
            }
            this.activeNodes.delete(key);
            this.trimAudioPool();
          }
        };
        if (immediate) finish();
        else setTimeout(finish, (fadeOut + 0.1) * 1000);
      } catch (err) {
        console.warn(err);
        this.activeNodes.delete(key);
      }
    });
  }

  playLapChime() {
    try {
      this.init();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch((e) => console.warn('[AudioService] failed to resume ctx:', e));
      }

      const now = this.ctx.currentTime;
      
      // Beautiful synthesized double-tone crystal chime
      const tones = [
        { freq: 880, start: 0, duration: 0.8 },
        { freq: 1318.51, start: 0.1, duration: 1.2 }
      ];

      tones.forEach((t) => {
        const osc = this.ctx!.createOscillator();
        const gainNode = this.ctx!.createGain();
        
        osc.type = 'sine';
        osc.frequency.setValueAtTime(t.freq, now + t.start);
        
        gainNode.gain.setValueAtTime(0, now + t.start);
        gainNode.gain.linearRampToValueAtTime(0.2, now + t.start + 0.04);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.duration);
        
        osc.connect(gainNode);
        if (this.masterGain) {
          gainNode.connect(this.masterGain);
        } else {
          gainNode.connect(this.ctx!.destination);
        }
        
        osc.start(now + t.start);
        osc.stop(now + t.start + t.duration);
      });
    } catch (e) {
      console.warn('[AudioService] playLapChime failed:', e);
    }
  }
}

export const audioService = new AudioService();

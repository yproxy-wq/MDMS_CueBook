// Browser smoke test for the real Web Audio engine. Not a production entry point.
import { audioService } from '../../src/services/AudioService';
import { SoundType, type SoundConfig } from '../../src/types';

function silentWav() {
  const frames = 8000 * 4;
  const bytes = new ArrayBuffer(44 + frames * 2);
  const view = new DataView(bytes);
  const word = (offset: number, value: string) => [...value].forEach((letter, index) => view.setUint8(offset + index, letter.charCodeAt(0)));
  word(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); word(8, 'WAVE');
  word(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, 8000, true); view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); word(36, 'data'); view.setUint32(40, frames * 2, true);
  return new Blob([bytes], { type: 'audio/wav' });
}

const run = document.querySelector<HTMLButtonElement>('#run')!;
const result = document.querySelector<HTMLPreElement>('#result')!;
run.onclick = async () => {
  run.disabled = true;
  result.textContent = '検証中…\n';
  const urls: string[] = [];
  const sound = (id: string): SoundConfig => {
    const url = URL.createObjectURL(silentWav()); urls.push(url);
    return { id, name: id, url, type: SoundType.BGM, loopEnabled: true, volume: 0 };
  };
  const check = (condition: boolean, label: string) => {
    if (!condition) throw new Error(label);
    result.textContent += `PASS: ${label}\n`;
  };
  try {
    const playing = sound('playing'); const paused = sound('paused');
    check(await audioService.play(playing), '無音BGMを開始');
    check(await audioService.play(paused), '二つ目のBGMを開始');
    audioService.seek(paused.id, 1); audioService.pause(paused.id);
    const position = audioService.getPlaybackStats(playing.id)!.current;
    audioService.preload(Array.from({ length: 30 }, (_, index) => sound(`preload-${index}`)));
    await new Promise(resolve => setTimeout(resolve, 500));
    check(audioService.isPlaying(playing.id) && audioService.getPlaybackStats(playing.id)!.current > position, '30音源を読み込んでも再生が継続');
    check(audioService.isPaused(paused.id) && audioService.getPlaybackStats(paused.id)!.current === 1, '一時停止位置を保持');
    check(await audioService.play(paused), '一時停止から再開');
    const effect = { ...sound('effect'), type: SoundType.SE, loopEnabled: false, endTime: 0.1 };
    let ended = false;
    check(await audioService.play(effect, () => { ended = true; }), 'SEをデコードして再生');
    await new Promise(resolve => setTimeout(resolve, 500));
    check(ended, 'SEの終了通知を維持');

    const layered = {
      ...sound('layered'), type: SoundType.SE, loopEnabled: false, volume: 0.8, endTime: 3,
      fadeInEnabled: true, fadeInDuration: 0.6, fadeOutEnabled: true, fadeOutDuration: 0.6,
    };
    const other = { ...sound('other'), type: SoundType.SE, loopEnabled: false, volume: 0.7, endTime: 3.8 };
    let endedCount = 0;
    const onEnded = () => { endedCount += 1; };
    check(await audioService.play(layered, onEnded), '重ねSEの一回目を開始');
    check(await audioService.play(layered, onEnded), '重ねSEの二回目を開始');
    check(await audioService.play(other), '別のSEを開始');
    await new Promise(resolve => setTimeout(resolve, 100));
    audioService.pause(layered.id);
    check(audioService.isPaused(layered.id) && !audioService.isPlaying(layered.id), '重ねたSEをまとめて一時停止');
    check(audioService.isPlaying(other.id), '別のSEは一時停止しない');
    check(await audioService.play(layered, onEnded), '一時停止中のSEを新規発音');
    check(audioService.isPlaying(layered.id) && audioService.isPaused(layered.id), '再生中と一時停止中のSEが共存');
    audioService.updateVolume(layered.id, 0);
    await new Promise(resolve => setTimeout(resolve, 250));
    type Voice = { config: SoundConfig; gain: GainNode; fadeGain?: GainNode; paused?: boolean; stopping?: boolean };
    const engine = audioService as unknown as { activeNodes: Map<string, Voice> };
    const voices = (id: string) => [...engine.activeNodes.entries()].filter(([, node]) => node.config.id === id);
    const report = (id: string) => {
      const items = voices(id);
      return `count=${items.length} ${items.map(([key, node]) => `${key}:${node.paused ? 'paused' : node.stopping ? 'stopping' : 'playing'} volume=${node.gain.gain.value.toFixed(4)} fade=${node.fadeGain?.gain.value.toFixed(4) ?? 'missing'}`).join(' ')}`;
    };
    const mutedVoices = voices(layered.id);
    check(mutedVoices.length === 3 && mutedVoices.filter(([, node]) => !node.paused).length === 1 &&
      mutedVoices.filter(([, node]) => !node.paused).every(([, node]) => node.gain.gain.value < 0.02),
    `再生中のSEをミュート (${report(layered.id)})`);
    check(voices(other.id).some(([, node]) => node.gain.gain.value > 0.6), `別音源の音量を保護 (${report(other.id)})`);
    check(await audioService.resume(layered.id), '一時停止した重ねSEを明示再開');
    await new Promise(resolve => setTimeout(resolve, 250));
    const resumedVoices = voices(layered.id);
    check(resumedVoices.length === 3 && resumedVoices.every(([, node]) => !node.paused && node.gain.gain.value < 0.02),
      `再開後も3個体がミュート (${report(layered.id)})`);
    check(resumedVoices.every(([, node]) => node.fadeGain && node.fadeGain !== node.gain && node.fadeGain.gain.value > 0),
      `再開後も独立したフェードインが進行 (${report(layered.id)})`);
    audioService.updateVolume(layered.id, 0.4);
    await new Promise(resolve => setTimeout(resolve, 250));
    const restoredVoices = voices(layered.id);
    check(restoredVoices.length === 3 && restoredVoices.every(([, node]) => Math.abs(node.gain.gain.value - 0.4) < 0.02),
      `重ねSEすべての音量を変更 (${report(layered.id)})`);
    await new Promise(resolve => setTimeout(resolve, 1800));
    check(voices(layered.id).some(([, node]) => node.fadeGain && node.fadeGain.gain.value < 0.98 && node.gain.gain.value > 0.38),
      `音量を維持したままフェードアウト (${report(layered.id)})`);
    await new Promise(resolve => setTimeout(resolve, 1500));
    check(endedCount === 3 && !audioService.isPlaying(layered.id) && !audioService.isPaused(layered.id),
      `3個体それぞれの自然終了通知 (ended=${endedCount}, ${report(layered.id)})`);
    result.textContent += '完了: すべて成功\n';
  } catch (error) {
    result.textContent += `FAIL: ${error instanceof Error ? error.message : error}\n`;
  } finally {
    audioService.stopAll(); urls.forEach(url => URL.revokeObjectURL(url)); run.disabled = false;
  }
};

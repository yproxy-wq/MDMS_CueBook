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
    result.textContent += '完了: すべて成功\n';
  } catch (error) {
    result.textContent += `FAIL: ${error instanceof Error ? error.message : error}\n`;
  } finally {
    audioService.stopAll(); urls.forEach(url => URL.revokeObjectURL(url)); run.disabled = false;
  }
};

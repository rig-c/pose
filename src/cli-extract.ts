import { need, num } from './cli-values.ts';
import { runExtract } from './runextract.ts';

export function runExtractFromFlags(f: Map<string, string>, say: (line: string) => void): void {
  const model = need(f, 'model');
  const map = need(f, 'map');
  const animation = need(f, 'animation');
  const out = need(f, 'out');
  need(f, 'fps');
  runExtract({
    model,
    map,
    animation,
    fps: num(f, 'fps', 0, (n) => n > 0, 'a positive finite frame rate'),
    loop: f.has('loop'),
    out,
  }, say);
}

import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export function createStore(dir, defaults = {}) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'state.json');
  let state = { intervalMinutes: defaults.intervalMinutes ?? 2, trackings: {} };
  if (existsSync(file)) {
    try {
      state = { ...state, ...JSON.parse(readFileSync(file, 'utf8')) };
      state.trackings ??= {};
    } catch (err) {
      console.error(`[store] ${file} повреждён, начинаю с пустого состояния: ${err.message}`);
    }
  }
  const save = () => {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2));
    renameSync(tmp, file);
  };
  return { state, save, file };
}

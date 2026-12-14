import { describe, expect, it } from 'vitest';
import { loadKnownTrainer, saveKnownTrainer } from '../src/workout/library';

function memStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe('known trainer', () => {
  it('is kept per transport, so simulator rides never replace the real trainer', () => {
    const s = memStore();
    saveKnownTrainer('web-bluetooth', { id: 'abc==', name: 'Hammer 20858' }, s);
    saveKnownTrainer('sim', { id: 'sim-trainer', name: 'SIM H3' }, s);
    expect(loadKnownTrainer('web-bluetooth', s)).toEqual({ id: 'abc==', name: 'Hammer 20858' });
    expect(loadKnownTrainer('sim', s)?.id).toBe('sim-trainer');
    saveKnownTrainer('sim', undefined, s);
    expect(loadKnownTrainer('sim', s)).toBeUndefined();
    expect(loadKnownTrainer('web-bluetooth', s)?.id).toBe('abc==');
  });

  it('ignores a damaged entry', () => {
    const s = memStore();
    s.setItem('opencycle.trainer.web-bluetooth', '{"name":"no id"}');
    expect(loadKnownTrainer('web-bluetooth', s)).toBeUndefined();
    s.setItem('opencycle.trainer.web-bluetooth', 'not json');
    expect(loadKnownTrainer('web-bluetooth', s)).toBeUndefined();
  });
});

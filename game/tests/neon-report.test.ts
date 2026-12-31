import { afterEach, expect, it, vi } from 'vitest';
import { Session } from '../src/race/session';
import { showResults } from '../src/ui';

class Item {
  children: Item[] = [];
  classList = { toggle() {} };
  hidden = false;
  scrollTop = 0;
  textContent = '';
  expanded = '';
  onclick?: () => void;
  setAttribute(key: string, value: string) {
    if (key === 'aria-expanded') this.expanded = value;
  }
  append(...items: Item[]) { this.children.push(...items); }
  replaceChildren() { this.children = []; }
}

afterEach(() => vi.unstubAllGlobals());

it('reviews precision gates in HUD metres, collapses on retry and clears on a track change', async () => {
  const items = new Map<string, Item>();
  function node(id: string) {
    if (!items.has(id)) items.set(id, new Item());
    return items.get(id)!;
  }
  vi.stubGlobal('document', { createElement: () => new Item(), getElementById: node });
  const finish = (s: Session) => {
    s.results = [{ index: s.sector, penalty: 0, time: 30, exitSpeed: 70 }];
    showResults(s, { total: 3000, splits: [3000] }, null, null, false, () => {});
  };
  const s = new Session('NEON');
  s.reset('practice', 1);
  const passes = s.neon!.precision.passes;
  passes.set(606, { gate: { m: 606, side: 1 }, clean: false, detail: '偏左 1.3 米' });
  passes.set(668, { gate: { m: 668, side: -1 }, clean: true, detail: '左线' });
  finish(s);
  const list = node('gateList'), toggle = node('gateToggle');
  expect(node('gateCount').textContent).toBe('1/2');
  expect(list.hidden).toBe(true);
  toggle.onclick!();
  expect(toggle.expanded).toBe('true');
  expect(list.hidden).toBe(false);
  expect(list.children[0].children.map(c => c.textContent)).toEqual(['206 m', '右侧绿区 →', '偏左 1.3 米']);

  await Promise.resolve();
  node('stats').scrollTop = node('dialog').scrollTop = 300;
  s.reset('sprint');
  passes.set(132, { gate: { m: 132, limit: 75 }, clean: true, detail: '73 km/h' });
  finish(s);
  await Promise.resolve();
  expect(node('stats').scrollTop).toBe(0);
  expect(node('dialog').scrollTop).toBe(0);
  expect(toggle.expanded).toBe('false');
  expect(list.hidden).toBe(true);
  expect(node('gateCount').textContent).toBe('1/1');
  expect(list.children[0].children.map(c => c.textContent)).toEqual(['132 m', '≤ 75 km/h', '通过 · 73 km/h']);
  const next = new Session('PINE');
  next.reset('sprint');
  finish(next);
  expect(node('gateReport').hidden).toBe(true);
  expect(list.children).toHaveLength(0);
});

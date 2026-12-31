import { describe, expect, it } from 'vitest';
import { KeyMap, type Action } from '../src/bindings';

describe('riding shortcuts', () => {
  it('preserves the existing shortcuts and routes the shared key to the contextual action', () => {
    const keys = new KeyMap(null);
    const expected: Record<string, Action> = {
      KeyW: 'gas',
      KeyS: 'brake',
      KeyA: 'left',
      KeyD: 'right',
      ShiftLeft: 'drift',
      KeyB: 'boost',
      ArrowUp: 'gas',
      ArrowDown: 'brake',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      KeyR: 'recover',
      KeyM: 'sound',
      KeyV: 'view',
      KeyG: 'ghost',
      Escape: 'pause',
      KeyQ: 'rise',
      KeyE: 'lock',
      Space: 'kick',
    };
    for (const [code, action] of Object.entries(expected)) expect(keys.action(code)).toBe(action);
    expect(keys.action('KeyJ')).toBeNull();
    expect(keys.action('Enter')).toBeNull();
    expect(keys.sharedBrake).toBe(true);
    expect(keys.label('drift')).toBe('左 Shift');
    expect(keys.label('rear')).toBe('Space');
    expect(keys.label('kick')).toBe('Space');
    expect(keys.label('pause')).toBe('Esc');
    expect(keys.changes).toBe(0);
  });

  it('preserves an older B binding and saves an independent boost shortcut', () => {
    const keys = new KeyMap('{"rise":"KeyB","view":"KeyI"}');
    expect(keys.action('KeyB')).toBe('rise');
    expect(keys.action('KeyI')).toBe('view');
    expect(keys.label('boost')).not.toBe('B');
    expect(keys.set('boost', 'KeyB')).toContain('起身');
    expect(keys.set('boost', 'KeyP')).toBe('');
    const saved = new KeyMap(keys.serialize());
    expect(saved.action('KeyP')).toBe('boost');
    expect(saved.action('KeyB')).toBe('rise');
  });

  it('adds drift to older layouts and lets riders switch Shift keys without changing the shared brake', () => {
    const keys = new KeyMap('{"lock":"KeyF","gas":"KeyI"}');
    expect(keys.action('ShiftLeft')).toBe('drift');
    expect(keys.set('rear', 'ShiftLeft')).toContain('漂移侧滑');
    expect(keys.set('drift', 'Space')).toContain('后刹');
    expect(keys.set('drift', 'ShiftRight')).toBe('');
    const saved = new KeyMap(keys.serialize());
    expect(saved.action('ShiftRight')).toBe('drift');
    expect(saved.label('drift')).toBe('右 Shift');
    expect(saved.action('ShiftLeft')).toBeNull();
    expect(saved.sharedBrake).toBe(true);
    expect(saved.action('KeyI')).toBe('gas');
    expect(saved.action('KeyF')).toBe('lock');
    expect(saved.set('drift', 'ShiftLeft')).toBe('');
    expect(saved.changes).toBe(2);
  });

  it('keeps arrows and Escape available after changing primary controls', () => {
    const keys = new KeyMap(null);
    for (const [a, code, backup] of [
      ['gas', 'KeyI', 'ArrowUp'],
      ['brake', 'KeyK', 'ArrowDown'],
      ['left', 'KeyJ', 'ArrowLeft'],
      ['right', 'KeyL', 'ArrowRight'],
      ['pause', 'KeyP', 'Escape'],
    ] as const) {
      expect(keys.set(a, code)).toBe('');
      expect(keys.action(code)).toBe(a);
      expect(keys.action(backup)).toBe(a);
      expect(keys.label(a)).toBe(code.slice(3));
    }
    for (const key of 'WASD') expect(keys.action('Key' + key)).toBeNull();
    expect(keys.changes).toBe(5);
    expect(keys.set('pause', 'Escape')).toBe('');
    expect(keys.action('KeyP')).toBeNull();
  });

  it('captures function and keypad keys while keeping browser navigation keys reserved', () => {
    const keys = new KeyMap(null);
    expect(keys.set('rise', 'F8')).toBe('');
    expect(keys.action('F8')).toBe('rise');
    expect(keys.label('rise')).toBe('F8');
    expect(keys.set('sound', 'NumpadAdd')).toBe('');
    expect(keys.label('sound')).toBe('Num +');
    expect(keys.set('view', 'Enter')).toContain('菜单确认');
    expect(keys.set('view', 'Tab')).toContain('页面导航');
  });

  it('can separate and rejoin rear brake and kick, including on a different key', () => {
    const keys = new KeyMap(null);
    expect(keys.set('kick', 'KeyX')).toBe('');
    expect(keys.sharedBrake).toBe(false);
    expect(keys.action('Space')).toBe('rear');
    expect(keys.action('KeyX')).toBe('kick');
    expect(keys.set('rear', 'KeyX')).toBe('');
    expect(keys.action('Space')).toBeNull();
    expect(keys.set('lock', 'KeyX')).toBeTruthy();
    const saved = new KeyMap(keys.serialize());
    expect(saved.sharedBrake).toBe(true);
    expect(saved.action('KeyX')).toBe('kick');
    expect(saved.set('rear', 'Space')).toBe('');
    expect(saved.set('kick', 'Space')).toBe('');
    expect(saved.changes).toBe(0);
  });

  it('rejects reserved, unknown and conflicting keys without changing the current layout', () => {
    const keys = new KeyMap(null);
    const before = keys.serialize();
    for (const code of ['Escape', 'Enter', 'Tab', 'ControlLeft', 'ArrowLeft', '', 'KeyA', 'Space']) {
      expect(keys.set('rise', code)).toBeTruthy();
    }
    expect(keys.set('rear', 'KeyQ')).toContain('起身');
    expect(keys.set('kick', 'KeyE')).toContain('锁定');
    expect(keys.serialize()).toBe(before);
  });

  it('validates swapped keys together and can restore every default after reloading', () => {
    const keys = new KeyMap(null);
    keys.set('gas', 'KeyI');
    keys.set('brake', 'KeyW');
    keys.set('gas', 'KeyS');
    keys.set('view', 'Digit1');
    keys.set('sound', 'Numpad1');
    keys.set('rise', 'Slash');
    const saved = new KeyMap(keys.serialize());
    expect(saved.action('KeyS')).toBe('gas');
    expect(saved.action('KeyW')).toBe('brake');
    expect(saved.label('view')).toBe('1');
    expect(saved.label('sound')).toBe('Num1');
    expect(saved.label('rise')).toBe('/');
    saved.reset();
    expect(saved.action('KeyW')).toBe('gas');
    expect(saved.serialize()).toBe(new KeyMap(null).serialize());
    expect(keys.changes).toBe(5);
  });

  it('recovers from corrupt storage and ignores unrelated fields', () => {
    const defaults = new KeyMap(null).serialize();
    for (const raw of [
      '{',
      'null',
      '[]',
      '3',
      '{"gas":null}',
      '{"gas":"KeyS"}',
      '{"kick":"Escape"}',
      '{"pause":"Tab"}',
      '{"rise":["KeyJ"]}',
      '{"lock":"<script>"}',
      '{"brake":"ArrowLeft"}',
    ]) {
      expect(new KeyMap(raw).serialize()).toBe(defaults);
    }
    const partial = new KeyMap('{"lock":"KeyF","obsolete":"KeyH"}');
    expect(partial.action('KeyF')).toBe('lock');
    expect(partial.action('KeyH')).toBeNull();
    expect(partial.sharedBrake).toBe(true);
    expect(partial.changes).toBe(1);
  });
});

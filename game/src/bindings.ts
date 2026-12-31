import { el } from './ui';

const defaults = {
  gas: 'KeyW',
  brake: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  drift: 'ShiftLeft',
  boost: 'KeyB',
  rear: 'Space',
  kick: 'Space',
  rise: 'KeyQ',
  lock: 'KeyE',
  recover: 'KeyR',
  view: 'KeyV',
  ghost: 'KeyG',
  sound: 'KeyM',
  pause: 'Escape',
};
export type Action = keyof typeof defaults;
const actions = Object.keys(defaults) as Action[];
const names: Record<Action, string> = {
  gas: '油门',
  brake: '刹车',
  left: '左转',
  right: '右转',
  drift: '漂移侧滑',
  boost: '能量冲刺',
  rear: '后刹',
  kick: '近身侧踢',
  rise: '连按起身',
  lock: '锁定投盔',
  recover: '复位',
  view: '切换视角',
  ghost: '幽灵车',
  sound: '音效',
  pause: '暂停',
};
const backup = new Map<string, Action>([
  ['ArrowUp', 'gas'],
  ['ArrowDown', 'brake'],
  ['ArrowLeft', 'left'],
  ['ArrowRight', 'right'],
  ['Escape', 'pause'],
]);
const labels = new Map<string, string>([
  ['Escape', 'Esc'],
  ['Space', 'Space'],
  ['ShiftLeft', '左 Shift'],
  ['ShiftRight', '右 Shift'],
]);
for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') labels.set('Key' + letter, letter);
for (const digit of '0123456789') labels.set('Digit' + digit, digit);
for (let n = 1; n <= 24; n++) labels.set('F' + n, 'F' + n);
for (const code of ['Backspace', 'Enter', 'Tab', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'NumpadEnter'])
  labels.set(code, code === 'NumpadEnter' ? 'Num Enter' : code);
for (const [code, label] of Object.entries({
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  NumpadMultiply: 'Num ×',
  NumpadDivide: 'Num /',
  NumpadDecimal: 'Num .',
  NumpadEqual: 'Num =',
  PrintScreen: 'Print Screen',
  ScrollLock: 'Scroll Lock',
  Pause: 'Pause',
  ContextMenu: 'Menu',
})) labels.set(code, label);
for (const [code, label] of Object.entries({
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
}))
  labels.set(code, label);
for (const digit of '0123456789') labels.set('Numpad' + digit, 'Num' + digit);

function conflict(codes: typeof defaults, action: Action, code: string) {
  if (code.startsWith('Arrow') && backup.has(code)) return '方向键已保留给油门、刹车和转向。';
  if (code === 'Tab' || code === 'Enter') return code + ' 已保留给页面导航和菜单确认。';
  if (!labels.has(code) || (code === 'Escape' && action !== 'pause')) return '此键不可用，请换一个键。';
  const other = actions.find((a) => a !== action && codes[a] === code);
  if (!other || (other === 'rear' && action === 'kick') || (other === 'kick' && action === 'rear')) return '';
  return labels.get(code) + ' 已用于' + names[other] + '，请换一个键。';
}

export class KeyMap {
  private codes = { ...defaults };

  constructor(saved: string | null) {
    if (!saved) return;
    try {
      const data = JSON.parse(saved);
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      // Validate the complete layout at once so a swap survives a reload.
      const next = { ...defaults };
      for (const a of actions) if (a in data) next[a] = data[a];
      // A pre-NEON layout may already use B. Keep that binding intact.
      if (!('boost' in data) && conflict(next, 'boost', next.boost)) {
        next.boost = [...labels.keys()].find(code => code.startsWith('Key') && !conflict(next, 'boost', code))!;
      }
      if (actions.every((a) => typeof next[a] === 'string' && !conflict(next, a, next[a]))) this.codes = next;
    } catch {
      // Damaged storage leaves all default shortcuts intact.
    }
  }

  action(code: string): Action | null {
    if (code === this.codes.kick) return 'kick';
    return backup.get(code) ?? actions.find((a) => this.codes[a] === code) ?? null;
  }

  get sharedBrake() {
    return this.codes.rear === this.codes.kick;
  }

  label(action: Action) {
    return labels.get(this.codes[action])!;
  }

  get changes() {
    return actions.filter((a) => this.codes[a] !== defaults[a]).length;
  }

  conflict(action: Action, code: string) {
    return conflict(this.codes, action, code);
  }

  set(action: Action, code: string) {
    const error = this.conflict(action, code);
    if (!error) this.codes[action] = code;
    return error;
  }

  reset() {
    this.codes = { ...defaults };
  }

  serialize() {
    return JSON.stringify(this.codes);
  }
}

export function bindKeys(
  saved: string | null,
  write: (value: string) => boolean | void,
  onChanged: () => void,
) {
  const map = new KeyMap(saved);
  const root = el('keySettings');
  root.innerHTML = `
    <button type="button" id="keyToggle" aria-expanded="false" aria-controls="keyPanel"
      aria-labelledby="keyHeading" aria-describedby="keyCount">
      <span id="keyHeading">自定义按键</span><span id="keyCount"></span><svg aria-hidden="true"><use href="#chevron"/></svg>
    </button>
    <div id="keyPanel" hidden>
      <div id="keyGuide">选中要设置的操作后，直接按下新键。按 Esc 取消，暂停键也可设为 Esc。</div>
      <div id="keyGrid" role="group" aria-label="键盘操作" aria-describedby="keyGuide"></div>
      <div id="keyEdit" hidden>
        <div id="keyPrompt" role="status"></div>
        <button type="button" id="keyCancel">取消</button>
      </div>
      <button type="button" id="keyReset">恢复默认按键</button>
      <div id="keyNotice" role="status"></div>
      <div id="keyTips"><span id="keyBrake"></span>连按锁定键，锁满自动投盔，每场一次。失盔后风震增强，暴雨和沙尘中视野受限，倒地无法快速起身。</div>
    </div>`;
  const toggle = el<HTMLButtonElement>('keyToggle');
  const panel = el('keyPanel');
  const grid = el('keyGrid');
  const edit = el('keyEdit');
  const prompt = el('keyPrompt');
  const reset = el<HTMLButtonElement>('keyReset');
  let active: Action | null = null;
  const buttons = actions.map((a) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = a;
    button.innerHTML = names[a] + '<kbd></kbd>';
    button.setAttribute('aria-controls', 'keyEdit');
    button.onclick = () => {
      if (active === a) return cancel();
      active = a;
      button.after(edit);
      edit.hidden = false;
      prompt.classList.remove('error');
      prompt.textContent = '按下新键设置「' + names[a] + '」，按 Esc 取消。';
      render();
      button.focus({ preventScroll: true });
      edit.scrollIntoView({ block: 'nearest' });
    };
    grid.append(button);
    return button;
  });
  grid.append(reset);

  function render() {
    const n = map.changes;
    el('keyCount').textContent = n ? '已改 ' + n + ' 项' : '默认';
    reset.disabled = !n;
    el('keyBrake').textContent = '中高速时按住后刹并转向，甩尾过急弯。松开后刹恢复抓地。' + (map.sharedBrake
      ? '出现侧踢提示时，同一按键连按三次出脚。'
      : '后刹和侧踢也可设为同一个键。');
    buttons.forEach((b, i) => {
      const a = actions[i];
      b.setAttribute('aria-expanded', String(active === a));
      b.setAttribute('aria-label', names[a] + '，当前按键 ' + map.label(a));
      b.querySelector('kbd')!.textContent = map.label(a);
    });
  }

  function cancel(returnFocus = false) {
    if (!active) return;
    if (returnFocus) buttons[actions.indexOf(active)].focus({ preventScroll: true });
    active = null;
    edit.hidden = true;
    render();
  }

  function save() {
    const stored = write(map.serialize());
    el('keyNotice').textContent = stored === false ? '浏览器无法保存，按键仅在当前页面生效。' : '';
    onChanged();
  }

  function assign(code: string) {
    if (!active || !code) return;
    const a = active;
    const old = map.label(a);
    const error = map.set(a, code);
    if (error) {
      prompt.classList.add('error');
      prompt.textContent = error;
      return;
    }
    cancel(true);
    if (map.label(a) !== old) save();
  }

  toggle.onclick = () => {
    cancel();
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) root.scrollIntoView({ block: 'start' });
  };
  el('keyCancel').onclick = () => cancel(true);
  reset.onclick = () => {
    cancel();
    map.reset();
    render();
    save();
    toggle.focus();
  };

  // Keep the captured key's repeat and release out of the game's listeners too.
  const consumed = new Set<string>();
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat && consumed.has(e.code)) {
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      if (!active || e.code === 'Tab') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      consumed.add(e.code);
      if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.shiftKey && e.code !== 'ShiftLeft' && e.code !== 'ShiftRight') return;
      if (e.code === 'Escape' && active !== 'pause') cancel(true);
      else assign(e.code);
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (!consumed.delete(e.code)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true,
  );
  window.addEventListener('blur', () => {
    consumed.clear();
    cancel();
  });
  // Wait for a pointer click to land before removing the editor and moving rows.
  document.addEventListener('click', (e) => {
    if (active && !grid.contains(e.target as Node)) cancel();
  });
  document.addEventListener('focusin', (e) => {
    if (!active || !(e.target instanceof HTMLElement) || !e.target.matches(':focus-visible')) return;
    if (e.target !== buttons[actions.indexOf(active)] && !edit.contains(e.target)) cancel();
  });
  render();
  return {
    action: (code: string) => map.action(code),
    label: (a: Action) => map.label(a),
    get sharedBrake() {
      return map.sharedBrake;
    },
    get capturing() {
      return active !== null;
    },
    cancel,
  };
}

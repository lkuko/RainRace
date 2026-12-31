import type { WeatherMode } from './race/climate';
import type { TimeMode } from './race/daylight';
import { PAINTS } from './data/paint';
import { el, text } from './ui';

type Choice<T extends string> = { value: T; label: string; short?: string; icon?: string; color?: string };
export const weatherOptions: Choice<WeatherMode>[] = [
  { value: 'dynamic', label: '动态天气', icon: 'forecast' },
  { value: 'light', label: '小雨', icon: 'rain' },
  { value: 'storm', label: '暴雨', icon: 'storm' },
  { value: 'clearing', label: '雨后放晴', icon: 'sun' },
];

export const timeOptions: Choice<TimeMode>[] = [
  { value: 'day', label: '白天', icon: 'sun' },
  { value: 'dusk', label: '黄昏', icon: 'sunset' },
  { value: 'night', label: '夜晚', icon: 'moon' },
  { value: 'cycle', label: '昼夜循环', short: '昼夜', icon: 'cycle' },
];
export const paintOptions = PAINTS.map(({ id, name, color }) => ({ value: id, label: name, color }));

// Keyboard focus stays on the trigger. The active option may preview a colour
// but only an explicit choice updates the stored preference.
export function bindPicker<T extends string>(
  id: 'weather' | 'time' | 'paint',
  choices: Choice<T>[],
  saved: string | null,
  onChange: (value: T) => void,
  preview?: (value: T) => void,
) {
  const picker = el(id + 'Pick');
  const button = el<HTMLButtonElement>(id);
  const list = el(id + 'List');
  let selected = Math.max(
    0,
    choices.findIndex((c) => c.value === saved),
  );
  let active = selected;
  const options = choices.map(({ value, label, icon, color }, i) => {
    const row = document.createElement('div');
    row.id = id + '-' + value;
    row.setAttribute('role', 'option');
    const symbol = color ? '<i class="paintChip"></i>' : `<svg aria-hidden="true"><use href="#${icon}"/></svg>`;
    row.innerHTML = symbol + label + '<svg aria-hidden="true"><use href="#tick"/></svg>';
    if (color) row.style.setProperty('--paint', color);
    if (preview) row.onpointerenter = () => preview(value);
    row.onmousedown = (e) => e.preventDefault();
    row.onclick = () => {
      choose(i);
      button.blur();
    };
    list.append(row);
    return row;
  });

  function renderValue() {
    const { label, icon, color } = choices[selected];
    if (color) {
      button.style.setProperty('--paint', color);
      button.title = '车身涂装 · ' + label;
      button.setAttribute('aria-valuetext', label);
    } else {
      text(id + 'Text', choices[selected].short ?? label);
      button.title = label;
      document.getElementById(id + 'Icon')!.setAttribute('href', '#' + icon);
    }
    options.forEach((row, i) => row.setAttribute('aria-selected', String(i === selected)));
  }

  function close() {
    if (list.hidden) return;
    list.hidden = true;
    preview?.(choices[selected].value);
    button.setAttribute('aria-expanded', 'false');
    button.removeAttribute('aria-activedescendant');
  }

  function choose(index: number) {
    if (index === selected) return close();
    selected = index;
    close();
    renderValue();
    onChange(choices[selected].value);
  }

  function highlight(index: number) {
    active = Math.max(0, Math.min(options.length - 1, index));
    if (list.hidden) {
      list.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      list.style.setProperty('--room-below', innerHeight - button.getBoundingClientRect().bottom - 15 + 'px');
    }
    options.forEach((row, i) => row.classList.toggle('active', i === active));
    preview?.(choices[active].value);
    button.setAttribute('aria-activedescendant', options[active].id);
    options[active].scrollIntoView({ block: 'nearest' });
  }

  button.onclick = () => {
    button.focus({ preventScroll: true });
    if (list.hidden) highlight(selected);
    else close();
  };
  button.onkeydown = (e) => {
    if (e.ctrlKey || e.metaKey) return;
    const key = e.key;
    const open = !list.hidden;
    if (!open && !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    e.stopPropagation();
    if (key === 'Tab') return close();
    e.preventDefault();
    if (key === 'Escape') close();
    if (key === 'Enter' || key === ' ') choose(active);
    if (key === 'Home') highlight(0);
    if (key === 'End') highlight(options.length - 1);
    if (key === 'ArrowDown' || key === 'ArrowUp')
      highlight(open ? active + (key === 'ArrowDown' ? 1 : -1) : selected);
  };
  button.onblur = close;
  document.addEventListener('pointerdown', (e) => {
    if (!list.hidden && !picker.contains(e.target as Node)) close();
  });
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  renderValue();
  return {
    get value() {
      return choices[selected].value;
    },
  };
}

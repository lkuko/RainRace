import {
  controlViewport, fitControl, fitToolbar, HUD_BLOCKS, isMobileScheme, readMobilePositions, RIDE_TOOLS, TOUCH_CONTROLS,
  type ControlBox, type MobilePositions, type MobileScheme, type MobileTarget, type Point,
} from './mobile-controls';
import { el, text } from './ui';

type Target = { action: MobileTarget; element: HTMLElement | SVGElement; prefix: string };
type Preset = Exclude<MobileScheme, 'custom'>;

function position({ element, prefix }: Target, point: Point | undefined) {
  for (const axis of ['x', 'y'] as const) {
    const name = `${prefix}-${axis}`;
    // Keep fixed buttons and HUD transforms in the same viewport coordinates.
    const unit = axis === 'x' ? 'vw' : 'dvh';
    if (point) element.style.setProperty(name, point[axis].toFixed(4) + unit);
    else element.style.removeProperty(name);
  }
}

export function bindMobileLayout(
  read: (key: string) => string | null, write: (key: string, value: string) => boolean, coarse: MediaQueryList,
) {
  const body = document.body, header = document.querySelector('header')!;
  const editor = el('touchEditor'), bar = editor.querySelector<HTMLElement>('.touchEditorBar')!;
  const boost = el<HTMLButtonElement>('boost'), useSaved = el<HTMLButtonElement>('mobileCustomApply');
  const presets = [...document.querySelectorAll<HTMLButtonElement>('[data-mobile-scheme]')];
  // Reserve space for tappable controls before placing read-only instruments.
  const targets: Target[] = [...TOUCH_CONTROLS, 'boost' as const, ...HUD_BLOCKS.filter(k => k !== 'boost')].map(action => {
    const element = document.querySelector<HTMLElement | SVGElement>(
      `[data-key="${action}"], [data-touch-control="${action}"], [data-hud-block="${action}"]`,
    )!;
    return { action, element, prefix: element.hasAttribute('data-hud-block') ? '--hud' : '--touch' };
  });
  const storedBase = read('touchCustomBase'), storedScheme = read('touchScheme');
  let base: Preset = storedBase === 'stick' || storedBase === 'three' ? storedBase : 'two';
  let saved = readMobilePositions(read('touchPositions'), base === 'stick');
  let scheme: MobileScheme = storedScheme === 'gyro' ? 'stick'
    : isMobileScheme(storedScheme) && (storedScheme !== 'custom' || saved) ? storedScheme : 'two';
  const preset = (): Preset => scheme === 'custom' ? base : scheme;
  let draft: MobilePositions | null = null, boostDisabled = false;
  let drag: { target: Target; id: number; dx: number; dy: number; start: Point } | null = null;
  const boxes = new Map<MobileTarget, ControlBox>();
  const hud = el('hud');
  let area: ReturnType<typeof controlViewport>;
  function percent({ x, y }: Point) {
    return { x: x * 100 / area.width, y: y * 100 / area.height };
  }

  function obstacles(action: MobileTarget) {
    const result: ControlBox[] = [];
    for (const [other, box] of boxes) {
      if (action === other) continue;
      // While down the recovery card replaces the driving cluster. Keep the top tools available.
      if (action === 'rise' && !RIDE_TOOLS.some(key => key === other)) continue;
      if (other === 'rise' && !RIDE_TOOLS.some(key => key === action)) continue;
      result.push(box);
    }
    return result;
  }

  function layout(preferred: MobilePositions) {
    // Measure even the conditional actions together. The preview is synchronous
    // and never changes the live hidden flags or the bindings of these buttons.
    body.dataset.touchLayout = preset();
    body.classList.add('layoutPreview');
    area = controlViewport(hud.getBoundingClientRect(), getComputedStyle(hud));
    const positions = { ...preferred };
    boxes.clear();
    for (const { action, element } of targets) {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const p = preferred[action];
      const box = {
        x: p ? p.x * area.width / 100 : rect.left + rect.width / 2,
        y: p ? p.y * area.height / 100 : rect.top + rect.height / 2,
        width: rect.width, height: rect.height,
      };
      const point = fitControl(box, area, obstacles(action));
      boxes.set(action, { ...box, ...point });
      positions[action] = percent(point);
    }
    for (const target of targets) position(target, positions[target.action]);
    // The helmet warning replaces the throw button after the helmet is gone.
    if (positions.lock) {
      const bare = el('bare');
      bare.style.setProperty('--lock-x', `${positions.lock.x}vw`);
      bare.style.setProperty('--lock-y', `${positions.lock.y}dvh`);
    }
    body.dataset.touchLayout = 'custom';
    if (editor.hidden) body.classList.remove('layoutPreview');
    return positions;
  }
  function apply(next: MobileScheme) {
    scheme = next;
    body.dataset.touchBase = preset();
    body.dataset.touchLayout = scheme;
    if (scheme === 'custom' && saved && coarse.matches && innerWidth > innerHeight) layout(saved);
    else for (const target of targets) position(target, undefined);
    for (const button of presets) button.setAttribute('aria-pressed', String(button.dataset.mobileScheme === scheme));
    useSaved.setAttribute('aria-pressed', String(scheme === 'custom'));
    useSaved.disabled = !saved;
    text('mobileLayoutState', saved ? scheme === 'custom' ? '当前正在使用' : '已保存，可随时启用' : '尚未创建');
    text('mobileCustomEdit', scheme === 'custom' ? '重新摆放' : saved ? '从当前方案创建' : '创建自定义');
    text('mobileSettingsHelp', scheme === 'three'
      ? '右手食指负责上移的漂移与后刹，双拇指控制转向、油门和刹车。'
      : scheme === 'stick'
        ? '上推摇杆加速，下压刹车，左右转向。右手控制漂移和后刹。'
        : scheme === 'custom'
          ? '点「重新摆放」拖动黄框。用箭头移动工具栏，点「编辑起身」单独摆放起身卡。'
          : '左下转向，右下油门和刹车，漂移与后刹在右手上排。');
  }
  function dock(top: boolean, manual = false) {
    const { width, height } = bar.getBoundingClientRect();
    const requested = { x: area.width / 2, y: top ? area.top : area.bottom, width, height };
    // Prefer free space near the requested edge. The arrow always takes the
    // toolbar all the way to the opposite edge, even on a crowded layout.
    const buttons: ControlBox[] = [], readouts: ControlBox[] = [];
    if (!manual) for (const [action, box] of boxes) {
      if ((action === 'rise') !== (body.dataset.touchLayer === 'rise')) continue;
      if (action === 'boost' || TOUCH_CONTROLS.some(key => key === action)) buttons.push(box);
      else readouts.push(box);
    }
    const point = fitToolbar(requested, area, buttons, readouts);
    bar.style.left = `${point.x}px`;
    bar.style.top = `${point.y}px`;
    const upper = point.y < area.height / 2;
    text('touchDock', upper ? '↓' : '↑');
    el('touchDock').setAttribute('aria-label', upper ? '工具栏移到底部' : '工具栏移到顶部');
  }
  const dockedTop = () => bar.getBoundingClientRect().top + bar.offsetHeight / 2 < area.height / 2;
  function layer(rise: boolean) {
    body.dataset.touchLayer = rise ? 'rise' : 'ride';
    text('touchLayer', rise ? '编辑骑行' : '编辑起身');
    dock(false);
  }
  function open() {
    if (draft) return;
    boostDisabled = boost.disabled;
    boost.disabled = false;
    header.inert = false;
    el('overlay').hidden = true;
    editor.hidden = false;
    body.classList.add('touchEditing');
    draft = layout(scheme === 'custom' && saved ? saved : {});
    layer(false);
  }
  function finishDrag(cancel: boolean) {
    if (!drag || !draft) return;
    const { target, id, start } = drag, { action, element } = target;
    drag = null;
    const box = boxes.get(action)!;
    // If the HUD fills every remaining slot, keep the old hit area usable.
    const point = cancel ? start : fitControl(box, area, obstacles(action), 8, start);
    Object.assign(box, point);
    const placement = percent(point);
    if (!cancel) draft[action] = placement;
    position(target, placement);
    element.classList.remove('dragging');
    bar.hidden = false;
    if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
    const rect = bar.getBoundingClientRect();
    if (point.x + box.width / 2 > rect.left && point.x - box.width / 2 < rect.right &&
        point.y + box.height / 2 > rect.top && point.y - box.height / 2 < rect.bottom) dock(point.y > area.height / 2);
  }
  function close(save: boolean) {
    if (!draft) return;
    finishDrag(true);
    const next = draft;
    draft = null;
    body.classList.remove('layoutPreview', 'touchEditing');
    delete body.dataset.touchLayer;
    editor.hidden = true;
    el('overlay').hidden = false;
    header.inert = true;
    boost.disabled = boostDisabled;
    if (save) {
      base = preset();
      // Persist the positions the player actually sees after any viewport changes.
      for (const [action, box] of boxes) next[action] = percent(box);
      saved = next;
      const stored = write('touchPositions', JSON.stringify(saved)) && write('touchCustomBase', base) && write('touchScheme', 'custom');
      apply('custom');
      text('mobileSettingsNotice', stored ? '自定义布局已保存' : '设备存储不可用，布局仅在本页生效');
    } else {
      apply(scheme);
      text('mobileSettingsNotice', '已取消摆放修改');
    }
    el('mobileCustomize').focus({ preventScroll: true });
  }

  // Capture before the game handlers, including the stunt buttons' tap-on-down
  // and the synthesized click emitted after a drag on some touch browsers.
  for (const target of targets) {
    const { element, action } = target;
    element.addEventListener('click', event => {
      if (!draft) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    element.addEventListener('pointerdown', event => {
      if (!draft || !(event instanceof PointerEvent)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (drag || event.button !== 0 || (action === 'rise') !== (body.dataset.touchLayer === 'rise')) return;
      const box = boxes.get(action);
      if (!box) return;
      element.setPointerCapture(event.pointerId);
      drag = { target, id: event.pointerId, dx: event.clientX - box.x, dy: event.clientY - box.y, start: { x: box.x, y: box.y } };
      element.classList.add('dragging');
      bar.hidden = true;
    }, true);
  }
  window.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    event.preventDefault();
    const box = boxes.get(drag.target.action)!;
    const point = fitControl({ ...box, x: event.clientX - drag.dx, y: event.clientY - drag.dy }, area);
    Object.assign(box, point);
    position(drag.target, percent(point));
  }, true);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    window.addEventListener(type, event => {
      if (drag && drag.id === event.pointerId && (type !== 'lostpointercapture' || event.target === drag.target.element))
        finishDrag(type !== 'pointerup');
    }, true);
  }
  function resize() {
    finishDrag(true);
    if (!coarse.matches) return close(false);
    if (innerWidth <= innerHeight) return;
    if (draft) {
      // Refit from the user's choices, not the last temporary browser-bar height.
      layout(draft);
      dock(dockedTop());
    } else if (scheme === 'custom' && saved) layout(saved);
  }
  window.addEventListener('resize', resize);
  // Safari can update the usable area after the rotation/resize event.
  new ResizeObserver(([entry]) => {
    if (!area || (!draft && scheme !== 'custom') || !entry.contentRect.width) return;
    const current = controlViewport(hud.getBoundingClientRect(), getComputedStyle(hud));
    if (current.width !== area.width || current.height !== area.height || current.left !== area.left ||
        current.right !== area.right || current.top !== area.top || current.bottom !== area.bottom) resize();
  }).observe(hud);
  document.addEventListener('fullscreenchange', resize);
  document.addEventListener('webkitfullscreenchange', resize);
  coarse.addEventListener('change', resize);
  window.addEventListener('blur', () => finishDrag(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) finishDrag(true); });
  for (const button of [...presets, useSaved]) {
    button.onclick = () => {
      const value = button.dataset.mobileScheme ?? 'custom';
      if (!isMobileScheme(value) || (value === 'custom' && !saved)) return;
      apply(value);
      write('touchScheme', value);
      text('mobileSettingsNotice', value === 'custom' ? '已启用保存的自定义布局' : '');
    };
  }
  el('mobileCustomize').onclick = open;
  el('touchDock').onclick = () => dock(!dockedTop(), true);
  el('touchLayer').onclick = () => layer(body.dataset.touchLayer !== 'rise');
  el('touchSave').onclick = () => close(true);
  el('touchCancel').onclick = () => close(false);
  el('touchReset').onclick = () => {
    if (!draft) return;
    draft = layout({});
    dock(false);
  };
  apply(scheme);
  return {
    get editing() { return !!draft; },
    get usesStick() { return preset() === 'stick'; },
    cancel: () => close(false),
  };
}

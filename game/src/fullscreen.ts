import { el } from './ui';

/** Keep the request synchronous with the tap, including older WebKit builds. */
export function bindFullscreen(setIcon: (id: string, icon: string, title: string) => void) {
  const button = el<HTMLButtonElement>('fullscreen'), tip = el('fullscreenTip');
  const doc = document as Document & {
    webkitFullscreenEnabled?: boolean;
    webkitFullscreenElement?: Element;
    webkitExitFullscreen?: () => void;
  };
  const root = doc.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  const standard = doc.fullscreenEnabled !== false && typeof root.requestFullscreen === 'function' &&
    typeof doc.exitFullscreen === 'function';
  const prefixed = doc.webkitFullscreenEnabled !== false && typeof root.webkitRequestFullscreen === 'function' &&
    typeof doc.webkitExitFullscreen === 'function';
  const appleMobile = /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)');
  const active = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement);
  let timer = 0;
  function syncFullscreen() {
    const appMode = standalone.matches || (navigator as Navigator & { standalone?: boolean }).standalone;
    button.hidden = !active() && !standard && !prefixed && (!appleMobile || !!appMode);
    if (active()) setIcon('fullscreen', 'collapse', '退出全屏');
    else setIcon('fullscreen', 'expand', standard || prefixed ? '全屏' : '全屏使用说明');
    tip.hidden = true;
  }
  function explain(message: string) {
    clearTimeout(timer);
    tip.textContent = message;
    tip.hidden = false;
    timer = window.setTimeout(() => { tip.hidden = true; }, 8500);
  }
  function showAppGuide() {
    explain(location.protocol === 'file:'
      ? '当前浏览器无法将本地文件全屏显示。可在 Safari 打开网页版，点「共享」→「添加到主屏幕」。'
      : '当前浏览器无法直接全屏。在 Safari 点「共享」→「添加到主屏幕」，如有「作为网页 App 打开」请开启，再从主屏幕启动。');
  }
  button.onclick = async () => {
    if (button.disabled) return;
    if (!standard && !prefixed) {
      if (!tip.hidden) tip.hidden = true;
      else showAppGuide();
      return;
    }
    button.disabled = true;
    try {
      if (doc.fullscreenElement) await doc.exitFullscreen();
      else if (doc.webkitFullscreenElement) await doc.webkitExitFullscreen!();
      else if (standard) await root.requestFullscreen();
      else await root.webkitRequestFullscreen!();
      syncFullscreen();
    } catch {
      if (appleMobile && !active()) showAppGuide();
      else explain('浏览器未允许切换全屏，请重试。');
    } finally {
      button.disabled = false;
    }
  };
  syncFullscreen();
  doc.addEventListener('fullscreenchange', syncFullscreen);
  doc.addEventListener('webkitfullscreenchange', syncFullscreen);
  standalone.addEventListener('change', syncFullscreen);
  window.addEventListener('pageshow', syncFullscreen);
  doc.addEventListener('pointerdown', event => {
    if (!button.contains(event.target as Node)) tip.hidden = true;
  }, true);
}

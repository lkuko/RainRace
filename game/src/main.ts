import { Session, STEP, type RiderInput } from './race/session';
import { FULL_STEER_TIME } from './race/steering';
import { DRIFT_SPEED } from './sim/bike';
import { Stage } from './render/stage';
import { bindKeys, type Action } from './bindings';
import { bindStunts, type Stunt } from './stunts';
import { remountFX } from './remount-fx';
import { RECOVERY_PENALTY, SEAT_CONTACT } from './race/fall';
import { Sfx } from './sfx';
import { GhostBook, GhostRecorder, type GhostTrack } from './race/ghost';
import { OnlineClient } from './net/client';
import type { OnlinePath, OnlineRoom, OnlineState } from './net/protocol';
import { capture } from './sim/pose';
import { stickFromPixels, touchTime, type StickInput, type TouchAction } from './mobile-controls';
import { bindMobileLayout } from './mobile-layout';
import { bindFullscreen } from './fullscreen';

import type { RunMode, TrackId } from './data/tracks';
import { storedMotorcycle } from './data/motorcycle';
import { ROUTES, getRoute } from './data/routes';
import { climate, LIGHT_RAIN } from './race/climate';
import { bindPicker, weatherOptions, timeOptions, paintOptions } from './picker';
import { storedCount } from './race/grid';
import { Pack } from './race/pack';
import { BestTimes, centiseconds, scoreRun, type Score } from './race/records';
import {
  bindCount,
  showFall,
  bindSelect,
  clock,
  difference,
  el,
  route,
  showCourse,
  showBoost,
  showRanking,
  showOnlineLive,
  showOnlineRanking,
  showResults,
  text,
} from './ui';

function read(key: string) {
  try {
    return localStorage.getItem('rainrace.v1.' + key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem('rainrace.v1.' + key, value);
  } catch {
    return false;
  }
  return true;
}

// Start fetching the selected scenery while the session builds its terrain.
async function prepareCourse(id: TrackId) {
  const scenery = id === 'NEON'
    ? import('./render/neon-interchange').then(m => m.loadNeon())
    : id === 'COAST'
      ? import('./render/scenery').then(m => m.addScenery)
      : import('./render/inland').then(m => m.addInland);
  return { session: new Session(id), scenery: await scenery };
}

async function boot() {
  const canvas = el<HTMLCanvasElement>('viewport');
  const touch = matchMedia('(pointer: coarse)');
  const portrait = matchMedia('(orientation: portrait) and (pointer: coarse)');
  // A long press can target a label or SVG inside a held control.
  for (const type of ['selectstart', 'contextmenu', 'dragstart']) {
    document.addEventListener(type, event => {
      const element = event.target instanceof Element ? event.target : (event.target as Node)?.parentElement;
      if (!element?.closest('.onlineFields input, #onlineRoomCode, textarea, [contenteditable="true"]'))
        event.preventDefault();
    }, true);
  }
  const [initial, kit] = await Promise.all([
    prepareCourse(getRoute(read('route')).def.id),
    import('./render/rider-v6').then(m => m.loadRider()).catch(error => {
      console.warn('Using the built-in rider', error);
      return undefined;
    }),
  ]);
  const initialModel = kit ? storedMotorcycle(read('motorcycle')) : 'classic';
  let s = initial.session;
  const stage = new Stage(s, canvas, initial.scenery, kit, initialModel);
  const fx = new Sfx();
  type Mode = 'menu' | 'count' | 'ride' | 'pause' | 'options' | 'finish';
  let mode: Mode = 'menu',
    resumeMode: Mode = 'ride';
  let sound = read('sound') !== 'off';
  let count = 0,
    messageUntil = 0,
    now = 0,
    last = 0,
    accumulator = 0,
    active = 0,
    lastUpdate = 0;
  let lastStyleSequence = 0;
  const bests = new BestTimes(read, write, s.route.def.id, storedCount(read('aiCount')));
  const ghosts = new GhostBook(read, write, s.route.def.id);
  let pack: Pack | null = null;
  let benchmark: Score | null = null;
  let track: GhostTrack | null = null;
  let recording: GhostRecorder | null = null;
  let onlineClient: OnlineClient | null = null;
  let onlineRoom: OnlineRoom | null = null;
  let onlineRacing = false, onlineFinished = false, onlineTicks = 0, onlineHudAt = 0;
  let onlineLoadingTrack: Promise<boolean> | null = null;
  let pendingOnlineStart: { trackId: TrackId; startAt: number } | null = null;
  const onlinePose = new Float32Array(31);
  const ghost = el<HTMLInputElement>('ghost');
  ghost.checked = read('ghost') !== 'off';
  const steering = el<HTMLSelectElement>('steering');
  s.progressive = read('steering') !== 'direct';
  steering.value = s.progressive ? 'progressive' : 'direct';
  steering.onchange = () => {
    s.progressive = steering.value === 'progressive';
    write('steering', steering.value);
    steeringHints();
  };
  let practiceIndex = 0;
  let updateRoute: ReturnType<typeof route>;
  const quality = el<HTMLSelectElement>('quality');
  quality.value = read('quality') ?? 'auto';
  if (!quality.value) quality.value = 'auto';
  stage.setQuality(quality.value);
  quality.onchange = () => {
    write('quality', quality.value);
    stage.setQuality(quality.value);
    stageNeedsRefresh = true;
  };
  const assist = el<HTMLInputElement>('assist'),
    calm = el<HTMLInputElement>('calm'),
    audio = el<HTMLInputElement>('audio');
  assist.checked = s.assist = read('assist') !== 'off';
  calm.checked = stage.calm = read('calm') === 'on';
  const bindings = bindKeys(read('keys'), (value) => write('keys', value), refreshHints);
  const stunts = bindStunts(tap, (number) => stage.targetScreen(number), fx);
  const remount = remountFX();
  function steeringHints() {
    const turn = touch.matches ? (mobile.usesStick ? '左右推摇杆' : '按左右方向键')
      : `按 ${bindings.label('left')} / ${bindings.label('right')} `;
    const gas = touch.matches ? (mobile.usesStick ? '上推摇杆' : '按油门') : `按 ${bindings.label('gas')} `;
    text(
      'assistHelp',
      s.assist
        ? `辅助只做小幅修正。入弯前减速，${turn}主动过弯。只给油会冲出弯道。`
        : `手动过弯，${turn}控制方向。只${gas}不会跟弯。`,
    );
    text(
      'steeringHelp',
      s.progressive
        ? `高速轻点可微调，按住约 ${FULL_STEER_TIME} 秒达到完整转向输入。`
        : '按下即给出完整转向输入，高速轻点时更灵敏。',
    );
  }
  function refreshHints() {
    for (const key of document.querySelectorAll<HTMLElement>('[data-bind]')) {
      key.textContent = bindings.label(key.dataset.bind as Action);
    }
    el('pauseBtn').title = '暂停 (' + bindings.label('pause') + ')';
    el('ghostToggle').title = '显示或隐藏幽灵车 (' + bindings.label('ghost') + ')';
    el('viewBtn').title =
      (stage.thirdPerson ? '切换到第一人称' : '切换到第三人称') + ' (' + bindings.label('view') + ')';
    steeringHints();
    updateSound();
    raceHints();
  }
  function raceHints() {
    const racing = !!pack?.riders.length;
    el('kickHint').hidden = !racing || bindings.sharedBrake;
    el('lockHint').hidden = !racing;
    text('rearName', racing && bindings.sharedBrake ? '侧踢 / 后刹' : '后刹');
  }
  const keys = new Map<string, keyof RiderInput>();
  const control: RiderInput = { gas: false, brake: false, left: false, right: false, rear: false, drift: false };
  // A thumb between the steering buttons stays tracked but steers neither way.
  const pointers = new Map<number, TouchAction | null>();
  const touchStick = el('touchStick');
  const stickKnob = touchStick.querySelector<HTMLElement>('.stickKnob')!;
  let stick: StickInput | null = null, stickPointer: number | null = null;
  function release() {
    s.releaseTurn();
    control.boost = false;
    keys.clear();
    pointers.clear();
    resetVirtualStick();
    document.querySelectorAll('.held').forEach((b) => b.classList.remove('held'));
  }
  function sample() {
    control.gas = control.brake = control.left = control.right = control.rear = control.drift = false;
    for (const action of keys.values()) control[action] = true;
    for (const action of pointers.values()) if (action) control[action] = true;
    if (mobile.usesStick && stick) {
      control.left ||= stick.left;
      control.right ||= stick.right;
      control.gas ||= stick.gas;
      control.brake ||= stick.brake;
    }
  }
  function tap(action: Stunt) {
    advanceRace();
    if (mode !== 'ride') return false;
    const combat = pack?.combat;
    const accepted = action === 'rise' ? s.fall.tapRise() : action === 'kick' ? combat?.tapKick() : combat?.tapLock();
    if (accepted) stunts.pulse(action);
    return !!accepted;
  }
  function setIcon(id: string, href: string, label: string) {
    el(id)
      .querySelector('use')!
      .setAttribute('href', '#' + href);
    el(id).setAttribute('aria-label', label);
    el(id).title = label;
  }
  function updateSound() {
    setIcon('sound', sound ? 'vol' : 'muted', (sound ? '静音' : '开启音效') + ' (' + bindings.label('sound') + ')');
    audio.checked = sound;
  }
  function toggleSound() {
    sound = !sound;
    write('sound', sound ? 'on' : 'off');
    fx.setEnabled(sound);
    updateSound();
  }
  function syncGhost() {
    el('ghostToggle').hidden = !track;
    el('noTrack').hidden = !!track || s.mode === 'race';
    el('ghostToggle').setAttribute('aria-pressed', String(ghost.checked));
    text('ghostState', ghost.checked ? '幽灵车开' : '幽灵车关');
    if (!ghost.checked) stage.rival = null;
  }
  function prepareField() {
    pack = !onlineRoom && s.mode === 'race' ? new Pack(s, bests.aiCount) : null;
    stage.setGrid(pack);
    stage.setOnline(onlineRoom, onlineClient?.self ?? '');
    benchmark = bests.get(s.mode, s.assist);
    track = ghosts.load(s.mode, s.assist, benchmark);
  }
  function syncModeSelection() {
    const online = !onlinePanel.hidden;
    onlineOpen.setAttribute('aria-pressed', String(online));
    for (const node of document.querySelectorAll<HTMLButtonElement>('[data-run]')) {
      node.setAttribute('aria-pressed', String(!online && node.dataset.run === s.mode));
    }
  }
  function refreshCourse() {
    prepareField();
    showCourse(s, benchmark, bests.aiCount);
    syncModeSelection();
    raceHints();
    syncGhost();
  }
  function chooseGhost() {
    write('ghost', ghost.checked ? 'on' : 'off');
    syncGhost();
  }
  ghost.onchange = chooseGhost;
  el('ghostToggle').onclick = () => {
    ghost.checked = !ghost.checked;
    chooseGhost();
  };
  const paint = bindPicker(
    'paint',
    paintOptions,
    read('paint'),
    (id) => write('paint', id),
    (id) => stage.setPaint(id),
  );
  stage.setPaint(paint.value);
  const motorcycle = el<HTMLSelectElement>('motorcycle');
  motorcycle.value = initialModel;
  if (!kit) {
    motorcycle.disabled = true;
    text('motorcycleHelp', '精修模型加载失败，暂用经典车与骑手。重新打开游戏可重试。');
  }
  motorcycle.onchange = () => {
    const model = storedMotorcycle(motorcycle.value);
    stage.setMotorcycle(model);
    write('motorcycle', model);
    stageNeedsRefresh = true;
  };
  const time = bindPicker('time', timeOptions, read('time'), (value) => {
    stage.timeMode = value;
    stage.reset();
    write('time', value);
  });
  stage.timeMode = time.value;
  const weather = bindPicker('weather', weatherOptions, read('weather'), (mode) => {
    write('weather', mode);
    stage.reset();
  });
  function setView(third: boolean) {
    stage.thirdPerson = third;
    text('viewName', third ? '第三人称' : '第一人称');
    el('viewBtn').title = (third ? '切换到第一人称' : '切换到第三人称') + ' (' + bindings.label('view') + ')';
    el('viewBtn').setAttribute('aria-pressed', String(third));
    el('speedo').hidden = !third;
    stage.reset();
    stageNeedsRefresh = true;
  }
  function toggleView() {
    setView(!stage.thirdPerson);
    write('camera', stage.thirdPerson ? 'chase' : 'helmet');
  }
  el('viewBtn').onclick = toggleView;
  let changing = false;
  async function changeCourse(dest: ReturnType<typeof getRoute>, remember: boolean) {
    if (changing) return false;
    changing = true;
    el('menu').inert = true;
    document.querySelector('header')!.inert = true;
    text('switching', '正在载入 ' + dest.def.name + '…');
    el('switching').hidden = false;
    await new Promise<void>(resolveFrame =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame())),
    );
    try {
      const { session: next, scenery } = await prepareCourse(dest.def.id);
      next.assist = s.assist;
      next.progressive = s.progressive;
      next.reset(s.mode, practiceIndex);
      stage.changeCourse(next, scenery);
      s = next;
      bests.route = ghosts.route = s.route.def.id;
      if (remember) write('route', s.route.def.id);
      refreshCourse();
      return true;
    } catch (err) {
      console.error(err);
      text('switching', '赛道载入失败，请重试');
      return false;
    } finally {
      el('switching').hidden = true;
      changing = false;
      el('menu').inert = false;
      document.querySelector('header')!.inert = false;
    }
  }
  function changeRoute(step: number) {
    if (changing || mode !== 'menu' || onlineRoom) return;
    const dest = ROUTES[(ROUTES.indexOf(s.route) + step + ROUTES.length) % ROUTES.length];
    void changeCourse(dest, true);
  }
  el('prevRoute').onclick = () => changeRoute(-1);
  el('nextRoute').onclick = () => changeRoute(1);
  const onlinePanel = el('onlinePanel'), onlineOpen = el<HTMLButtonElement>('onlineOpen');
  const onlineName = el<HTMLInputElement>('onlineName'), onlineCode = el<HTMLInputElement>('onlineCode');
  const onlineCreate = el<HTMLButtonElement>('onlineCreate'), onlineJoin = el<HTMLButtonElement>('onlineJoin');
  const onlineLeave = el<HTMLButtonElement>('onlineLeave'), onlineStartButton = el<HTMLButtonElement>('onlineStart');
  onlineName.value = read('onlineName') ?? '车手' + String(Math.floor(100 + Math.random() * 900));

  function onlineStatus(label: string) {
    text('onlineStatus', label);
  }
  function normalizeOnlineCode(value: string) {
    return value.normalize('NFKC').trim();
  }
  function renderOnlineRoom() {
    const room = onlineRoom, connected = !!room;
    el('onlineRoom').hidden = !connected;
    onlineCreate.hidden = connected;
    onlineJoin.hidden = connected;
    onlineLeave.hidden = !connected;
    onlineCreate.disabled = onlineJoin.disabled = false;
    if (!room) {
      onlineStatus('房间已关闭，可重新创建或输入新房间码加入。');
      return;
    }
    text('onlineRoomCode', room.code);
    text('onlineTrack', getRoute(room.trackId).def.name);
    text('onlinePlayerCount', room.players.length + ' / 4');
    const list = el('onlinePlayers');
    list.replaceChildren();
    for (const player of room.players) {
      const item = document.createElement('li'), number = document.createElement('b'), name = document.createElement('span');
      const state = document.createElement('small');
      item.classList.toggle('mine', player.id === onlineClient?.self);
      item.classList.toggle('host', player.id === room.hostId);
      item.classList.toggle('offline', !player.connected);
      number.textContent = '#' + String(player.number).padStart(2, '0');
      name.textContent = player.name + (player.id === onlineClient?.self ? '（你）' : '');
      state.textContent = !player.connected ? '离线'
        : player.finishTime !== null ? '完赛'
          : room.phase === 'race' ? '比赛中'
            : player.id === room.hostId ? '房主' : '已加入';
      item.append(number, name, state);
      list.append(item);
    }
    onlineStartButton.hidden = room.phase !== 'lobby' || room.hostId !== onlineClient?.self;
    onlineStartButton.disabled = room.phase !== 'lobby';
    onlineStatus(
      room.phase === 'lobby'
        ? room.hostId === onlineClient?.self ? `${room.players.length} 人已就绪，可开始比赛` : '已加入，等待房主开始比赛'
        : room.phase === 'race' ? '比赛进行中' : '本房间比赛已结束',
    );
  }
  function showOnlineResults() {
    if (!onlineClient || !onlineRoom || !s.finished) return;
    const standings = onlineClient.standings(onlineClient.self, s.distance, s.time);
    showOnlineRanking(s, standings, onlineClient.self, stage.colors);
  }
  function applyOnlineRoom(room: OnlineRoom, self: string) {
    if (s.route.def.id !== room.trackId || changing || onlineLoadingTrack) return;
    if (mode === 'menu' && !onlineRacing) {
      s.mode = 'race';
      s.reset('race');
      refreshCourse();
    } else stage.setOnline(room, self);
    renderOnlineRoom();
    if (mode === 'finish') showOnlineResults();
    if (pendingOnlineStart?.trackId === room.trackId && mode === 'menu') {
      const startAt = pendingOnlineStart.startAt;
      pendingOnlineStart = null;
      beginOnlineRace(startAt);
    }
  }
  function onlineRoomChanged(room: OnlineRoom, self: string) {
    onlineRoom = room;
    onlinePanel.hidden = false;
    document.body.classList.add('onlineLobby');
    syncModeSelection();
    if (mode === 'options' && s.route.def.id !== room.trackId) setMode('menu');
    if (mode === 'menu' && !changing && s.route.def.id !== room.trackId) {
      onlineStatus('正在载入房间赛道…');
      if (!onlineLoadingTrack) {
        onlineLoadingTrack = changeCourse(getRoute(room.trackId), false).finally(() => {
          onlineLoadingTrack = null;
          const latest = onlineRoom;
          if (latest) applyOnlineRoom(latest, onlineClient?.self ?? self);
        });
      }
      return;
    }
    applyOnlineRoom(room, self);
  }
  function onlineStarted(trackId: TrackId, startAt: number) {
    if (mode === 'options') setMode('menu');
    pendingOnlineStart = { trackId, startAt };
    if (!changing && !onlineLoadingTrack && s.route.def.id === trackId && mode === 'menu') {
      pendingOnlineStart = null;
      beginOnlineRace(startAt);
    }
  }
  function onlineStateChanged(id: string, state: OnlineState) {
    stage.onlineState(id, state);
    if (mode === 'finish') showOnlineResults();
  }
  function onlineError(label: string) {
    onlineStatus(label);
    onlineCreate.disabled = onlineJoin.disabled = false;
  }
  function onlineClosed() {
    if (!onlineRoom && !onlineRacing) return;
    onlineRoom = null;
    onlineRacing = false;
    pendingOnlineStart = null;
    renderOnlineRoom();
    onlineStatus('与服务器的连接已断开');
    if (mode !== 'menu') menu();
  }
  function client() {
    return onlineClient ??= new OnlineClient({
      room: onlineRoomChanged,
      start: onlineStarted,
      state: onlineStateChanged,
      error: onlineError,
      close: onlineClosed,
    });
  }
  async function enterOnline(action: 'create' | 'join') {
    onlineName.value = onlineName.value.trim().slice(0, 16) || '车手';
    write('onlineName', onlineName.value);
    if (action === 'create' || action === 'join') {
      onlineCode.value = normalizeOnlineCode(onlineCode.value);
      if (!/^[A-Za-z0-9]{4}$/.test(onlineCode.value)) {
        onlineStatus('请输入 4 位字母或数字房间码');
        return;
      }
    }
    onlineCreate.disabled = onlineJoin.disabled = true;
    onlineStatus(action === 'create' ? '正在创建房间…' : '正在加入房间…');
    try {
      if (action === 'create') await client().create(onlineName.value, s.route.def.id, onlineCode.value);
      else await client().join(onlineName.value, onlineCode.value);
    } catch (error) {
      onlineCreate.disabled = onlineJoin.disabled = false;
      onlineStatus(error instanceof Error ? error.message : '联机服务暂时不可用');
    }
  }
  function leaveOnlineRoom() {
    onlineClient?.leave();
    onlineRoom = null;
    pendingOnlineStart = null;
    onlineRacing = false;
    onlineFinished = false;
    renderOnlineRoom();
  }
  onlineOpen.onclick = () => {
    if (mode !== 'menu' || onlineRoom) return;
    onlinePanel.hidden = !onlinePanel.hidden;
    document.body.classList.toggle('onlineLobby', !onlinePanel.hidden);
    syncModeSelection();
    if (touch.matches && !onlinePanel.hidden) onlinePanel.scrollIntoView({ block: 'nearest' });
  };
  onlineCreate.onclick = () => void enterOnline('create');
  onlineJoin.onclick = () => void enterOnline('join');
  onlineLeave.onclick = leaveOnlineRoom;
  // Some on-screen keyboards only shrink the visual viewport. Leave the race
  // canvas alone and scroll the active lobby field inside the remaining space.
  const menuPanel = el('menu');
  let fitting = false;
  function fitLobby() {
    fitting = false;
    const viewport = window.visualViewport;
    const field = document.activeElement;
    const editing = touch.matches && viewport && (field === onlineName || field === onlineCode);
    document.body.classList.toggle('shortKeyboard', !!editing && viewport.height <= 220);
    if (editing) {
      menuPanel.style.setProperty('--visible-height', `${viewport.height}px`);
      menuPanel.style.setProperty('--visible-top', `${viewport.offsetTop}px`);
      const r = field.getBoundingClientRect(), panel = menuPanel.getBoundingClientRect();
      if (r.top < panel.top + 4) menuPanel.scrollTop += r.top - panel.top - 4;
      else if (r.bottom > panel.bottom - 4) menuPanel.scrollTop += r.bottom - panel.bottom + 4;
    } else {
      menuPanel.style.removeProperty('--visible-height');
      menuPanel.style.removeProperty('--visible-top');
    }
  }
  function scheduleFit() {
    if (fitting) return;
    fitting = true;
    requestAnimationFrame(fitLobby);
  }
  onlinePanel.addEventListener('focusin', scheduleFit);
  onlinePanel.addEventListener('focusout', scheduleFit);
  window.visualViewport?.addEventListener('resize', scheduleFit);
  window.visualViewport?.addEventListener('scroll', scheduleFit);
  onlineName.onkeydown = onlineCode.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (event.target === onlineName) onlineCode.focus();
    else onlineCode.blur();
  };
  onlineCode.onblur = onlineCode.onchange = () => {
    onlineCode.value = normalizeOnlineCode(onlineCode.value);
  };
  onlineStartButton.onclick = () => {
    onlineStatus('已发车，准备起步…');
    client().start();
  };
  function setMode(next: Mode) {
    if (mode === 'options') {
      mobile.cancel();
      bindings.cancel();
    }
    mode = next;
    document.body.dataset.mode = mode;
    el('pauseBtn').hidden = onlineRacing;
    const dialog = ['finish', 'options', 'pause'].includes(mode);
    el('overlay').hidden = !dialog;
    el('menu').inert = dialog;
    document.querySelector('header')!.inert = dialog;
    const focus = document.activeElement;
    if (focus instanceof HTMLElement) focus.blur();
    if (dialog) {
      const options = mode === 'options',
        finish = mode === 'finish';
      text(
        'caption',
        options ? 'SETTINGS' : finish ? (s.fullCourse ? s.route.def.name : s.sectors[s.sector].name) : 'PAUSED',
      );
      text('title', options ? '骑行设置' : finish ? (s.mode === 'practice' ? '练习完成' : '抵达终点') : '已暂停');
      if (finish && pack) {
        const n = pack.riders.length;
        text('caption', s.route.def.name + (n ? '  /  ' + (n + 1) + ' 人碰撞赛' : '  /  单人骑行'));
        text('title', !n ? '抵达终点' : pack.position === 1 ? '夺得冠军' : '第 ' + pack.position + ' 名');
      }
      text('confirm', options ? '完成' : finish ? '再跑一次' : '继续骑行');
      el('options').hidden = !options;
      el('stats').hidden = !finish;
      if (!finish) el('train').hidden = true;
      el('restart').hidden = mode !== 'pause';
      el('back').hidden = options;
      el('dismiss').hidden = finish;
      el('dialog').scrollTop = 0;
      if (finish) el('stats').scrollTop = 0;
      release();
      el('confirm').focus({ preventScroll: true });
    }
    if (mode === 'menu') refreshCourse();
  }
  function signal(content: string, sec: number, big = false) {
    text('signal', content);
    el('signal').classList.toggle('big', big);
    messageUntil = active + sec;
  }
  function impactPulse(kind: 'fall' | 'graze' | 'contact' | 'landing', strength = 0.55) {
    const ink = el('impactInk');
    ink.dataset.kind = kind;
    ink.style.setProperty('--hit-opacity', String(Math.min(0.58, 0.12 + strength * 0.38)));
    ink.classList.remove('pulse');
    void ink.offsetWidth;
    ink.classList.add('pulse');
  }
  function start() {
    if (onlineRoom) {
      if (!onlineRacing) onlineStatus('等待房主开始比赛');
      return;
    }
    fx.setEnabled(sound);
    release();
    s.reset();
    stage.reset();
    prepareField();
    recording = s.mode === 'practice' || pack ? null : new GhostRecorder();
    recording?.capture(s);
    updateRoute = route(s, pack, stage.colors);
    stunts.reset();
    remount.reset();
    count = 3;
    accumulator = 0;
    active = 0;
    lastUpdate = performance.now();
    setMode('count');
    fx.beep(false);
    signal('3', 1.2, true);
    sample();
    hud();
  }
  function beginOnlineRace(startAt: number) {
    fx.setEnabled(sound);
    release();
    onlineRacing = true;
    onlineFinished = false;
    onlineTicks = 0;
    onlineClient?.reset();
    s.reset('race');
    stage.reset();
    pack = null;
    benchmark = track = recording = null;
    stage.setGrid(null);
    stage.setOnline(onlineRoom, onlineClient?.self ?? '');
    updateRoute = route(s, null, stage.colors);
    stunts.reset();
    remount.reset();
    count = Math.max(0, (startAt - (onlineClient?.serverNow() ?? Date.now())) / 1000);
    accumulator = 0;
    active = 0;
    lastUpdate = performance.now();
    setMode('count');
    fx.beep(false);
    signal(String(Math.max(1, Math.ceil(count))), 1.2, true);
    sample();
    hud();
  }
  function sendOnlineState() {
    if (!onlineRacing || !onlineClient?.connected || s.time === 0 && !s.finished) return;
    capture(s.bike, onlinePose);
    const path = (s.quarry?.taking ? 'cut' : s.neon?.path ?? 'main') as OnlinePath;
    onlineClient.sendState({
      motorcycle: storedMotorcycle(motorcycle.value),
      pose: Array.from(onlinePose, value => Math.round(value * 1000) / 1000),
      distance: s.distance,
      time: s.time,
      finished: s.finished,
      finishTime: s.finished ? s.time : null,
      fall: s.fall.active,
      path,
    });
  }
  function select(event: RunMode, index = practiceIndex) {
    if (onlineRoom) return;
    if (!onlinePanel.hidden) {
      onlinePanel.hidden = true;
      document.body.classList.remove('onlineLobby');
    }
    if (event === 'practice') practiceIndex = index;
    s.reset(event, index);
    stage.reset();
    refreshCourse();
  }
  function menu() {
    if (onlineRoom) leaveOnlineRoom();
    onlineRacing = onlineFinished = false;
    onlineTicks = 0;
    recording = null;
    stage.rival = null;
    release();
    s.reset();
    stage.reset();
    stage.setOnline(null);
    accumulator = 0;
    setMode('menu');
  }
  function pause() {
    if (onlineRacing) return;
    advanceRace();
    if (mode === 'ride' || mode === 'count') {
      resumeMode = mode;
      setMode('pause');
    }
  }
  function confirm() {
    if (mode === 'options') setMode('menu');
    else if (mode === 'pause') {
      fx.setEnabled(sound);
      lastUpdate = performance.now();
      setMode(resumeMode);
    } else if (mode === 'finish' && onlineRacing) menu();
    else if (mode === 'finish' || mode === 'menu') start();
  }
  function finish() {
    if (onlineRacing) {
      finishOnline();
      return;
    }
    if (pack?.riders.length) {
      pack.settle();
      showRanking(pack, stage.colors);
    }
    const run = scoreRun(s.results);
    const replay = recording?.finish() ?? null;
    // On an exact tie we can attach a missing replay from an older version.
    // Replace the splits with that same run to keep live comparisons coherent.
    const fillMissing = !track && !!replay;
    const { prior, best, temporary } = bests.submit(s.mode, s.assist, run, fillMissing);
    const saved =
      !prior || run.total < prior.total || fillMissing
        ? ghosts.save(s.mode, s.assist, run, best, replay, temporary)
        : null;
    recording = null;
    el('ghostSaved').hidden = !saved;
    text('ghostSaved', saved === 'temporary' ? '幽灵车仅在当前页面保留' : '本次轨迹已保存为最佳幽灵车');
    showResults(
      s,
      run,
      prior,
      best,
      temporary,
      (index) => {
        select('practice', index);
        start();
      },
      pack?.riders.length === 0,
    );
    setMode('finish');
  }
  function finishOnline() {
    if (onlineFinished) return;
    onlineFinished = true;
    sendOnlineState();
    const run = scoreRun(s.results);
    recording = null;
    showResults(s, run, null, null, false, () => {}, true);
    setMode('finish');
    text('confirm', '返回大厅');
    el('restart').hidden = true;
    showOnlineResults();
  }
  function showRecovery(penalty: number, vault = false) {
    const label = s.neon ? ' · ' + s.neon.recoveryLabel(s.distance) : '';
    signal((vault ? '翻身落座！' : '已复位') + label + '   +' + penalty + ' 秒', 1.25);
  }
  function recover() {
    const down = s.fall.active;
    advanceRace();
    if (mode !== 'ride' || down || s.fall.active) return;
    s.recover();
    recording?.capture(s);
    stage.reset();
    showRecovery(RECOVERY_PENALTY);
  }
  // Latch a tap until the next physics step, including very short touches.
  function boost(event?: PointerEvent) {
    advanceRace(event);
    if (mode === 'ride' && (s.neon ?? s.styleBoost).canBoost && !s.fall.active) control.boost = true;
  }
  const boostButton = el<HTMLButtonElement>('boost');
  boostButton.onpointerdown = event => {
    if (event.button || boostButton.disabled) return;
    event.preventDefault();
    boost(event);
  };
  boostButton.onclick = event => { if (!event.detail) boost(); };
  bindSelect(select);
  bindCount(bests.aiCount, (count) => {
    bests.aiCount = count;
    write('aiCount', String(count));
    refreshCourse();
  });
  el('start').onclick = start;
  el('restart').onclick = start;
  el('confirm').onclick = el('dismiss').onclick = confirm;
  el('back').onclick = menu;
  el('pauseBtn').onclick = pause;
  el('sound').onclick = toggleSound;
  el('settings').onclick = () => setMode('options');
  audio.onchange = toggleSound;
  assist.onchange = () => {
    s.assist = assist.checked;
    write('assist', s.assist ? 'on' : 'off');
    steeringHints();
  };
  calm.onchange = () => {
    stage.calm = calm.checked;
    write('calm', stage.calm ? 'on' : 'off');
    raceHints();
  };
  bindFullscreen(setIcon);
  window.addEventListener('pagehide', (e) => {
    suspendInput();
    if (!e.persisted) {
      onlineClient?.destroy();
      fx.dispose();
    }
  });
  function suspendInput() {
    pause();
    release();
    fx.update(false, 0, 0, false, false, false);
  }
  window.addEventListener('blur', suspendInput);
  window.addEventListener('orientationchange', release);
  screen.orientation?.addEventListener('change', release);
  portrait.addEventListener('change', () => {
    if (portrait.matches) suspendInput();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) suspendInput();
    last = 0;
  });
  window.addEventListener('keydown', (e) => {
    const editing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement || (e.target instanceof HTMLElement && e.target.isContentEditable);
    if (
      changing ||
      portrait.matches ||
      bindings.capturing ||
      editing ||
      e.defaultPrevented ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey
    )
      return;
    if (mobile.editing) {
      if (e.code === 'Escape') {
        e.preventDefault();
        mobile.cancel();
      }
      return;
    }
    const k = e.code;
    const action = bindings.action(k);
    if (mode === 'menu' && (k === 'ArrowLeft' || k === 'ArrowRight')) {
      e.preventDefault();
      if (!e.repeat) changeRoute(k === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (k === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      if (!e.repeat) confirm();
      return;
    }
    const riding = mode === 'ride' || mode === 'count';
    if (
      !action || (action === 'boost' && !s.neon && !s.styleBoost.enabled) ||
      (!riding && k === 'Space' && (e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement))
    )
      return;
    if (mode === 'options' && k !== 'Escape') return;
    if (mode === 'finish' && action !== 'pause' && action !== 'sound') return;
    if (mode === 'pause' && action !== 'pause' && action !== 'sound') return;
    e.preventDefault();
    if (e.repeat || keys.has(k)) return;
    if (action === 'pause') {
      if (mode === 'pause' || mode === 'options') confirm();
      else if (mode === 'finish') menu();
      else pause();
      return;
    }
    if (action === 'view') return toggleView();
    if (action === 'sound') return toggleSound();
    if (action === 'ghost') {
      if (track) {
        ghost.checked = !ghost.checked;
        chooseGhost();
        if (mode === 'ride') signal(ghost.checked ? '已显示幽灵车' : '已隐藏幽灵车', 0.9);
      }
      return;
    }
    if (mode === 'menu' && action === 'gas') {
      if (onlineRoom) return;
      start();
      keys.set(k, 'gas');
      return;
    }
    if (!riding) return;
    if (action === 'recover') return recover();
    if (action === 'boost') return boost();
    if (action === 'rise' || action === 'lock' || action === 'kick') {
      // Pick the role once per press so riding past another bike cannot turn
      // a kick into a held brake (or trigger a kick while already braking).
      if (!tap(action) && action === 'kick' && bindings.sharedBrake && !s.bike.kickT && !s.fall.active)
        keys.set(k, 'rear');
      return;
    }
    advanceRace();
    keys.set(k, action);
  });
  window.addEventListener('keyup', (e) => {
    if (keys.has(e.code)) advanceRace();
    keys.delete(e.code);
  });
  const mobile = bindMobileLayout(read, write, touch);
  touch.addEventListener('change', () => {
    release();
    steeringHints();
  });
  el('mobileSettings').addEventListener('click', steeringHints);
  const driveButtons = [...document.querySelectorAll<HTMLButtonElement>('#touch [data-key]')];
  function setPress(id: number, action?: TouchAction | null) {
    if (action === undefined) pointers.delete(id);
    else pointers.set(id, action);
    const pressed = new Set(pointers.values());
    for (const button of driveButtons)
      button.classList.toggle('held', pressed.has(button.dataset.key as TouchAction));
  }
  function captureTouch(element: HTMLElement, id: number) {
    try {
      element.setPointerCapture(id);
    } catch {
      // A cancelled pointer may already have gone away while a slow frame was drawing.
      return false;
    }
    return true;
  }
  for (const button of driveButtons) {
    const action = button.dataset.key as TouchAction;
    button.onpointerdown = e => {
      if (e.button !== 0) return;
      e.preventDefault();
      advanceRace(e);
      if (mode !== 'ride' && mode !== 'count') return;
      if (captureTouch(button, e.pointerId)) setPress(e.pointerId, action);
    };
    if (action === 'left' || action === 'right') button.onpointermove = e => {
      if (!pointers.has(e.pointerId)) return;
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.touchSteer [data-key]');
      const next = hit?.dataset.key === 'left' || hit?.dataset.key === 'right' ? hit.dataset.key : null;
      if (next === pointers.get(e.pointerId)) return;
      advanceRace(e);
      if (pointers.has(e.pointerId)) setPress(e.pointerId, next);
    };
    button.onpointerup = button.onpointercancel = button.onlostpointercapture = e => {
      if (!pointers.has(e.pointerId)) return;
      advanceRace(e);
      setPress(e.pointerId);
    };
  }
  function resetVirtualStick() {
    stick = null;
    stickPointer = null;
    stickKnob.style.transform = 'translate(-50%, -50%)';
    touchStick.classList.remove('held');
  }
  function updateVirtualStick(event: PointerEvent) {
    advanceRace(event);
    if (stickPointer !== event.pointerId) return;
    const rect = touchStick.getBoundingClientRect();
    const max = rect.width * 0.3;
    if (!max) return resetVirtualStick();
    let dx = event.clientX - (rect.left + rect.width / 2);
    let dy = event.clientY - (rect.top + rect.height / 2);
    const length = Math.hypot(dx, dy);
    if (length > max) {
      dx *= max / length;
      dy *= max / length;
    }
    stick = stickFromPixels(dx, dy, max);
    stickKnob.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
  }
  touchStick.onpointerdown = event => {
    if (!mobile.usesStick || stickPointer !== null || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (!captureTouch(touchStick, event.pointerId)) return;
    stickPointer = event.pointerId;
    touchStick.classList.add('held');
    updateVirtualStick(event);
  };
  touchStick.onpointermove = event => {
    if (stickPointer !== event.pointerId) return;
    event.preventDefault();
    updateVirtualStick(event);
  };
  touchStick.onpointerup = touchStick.onpointercancel = touchStick.onlostpointercapture = event => {
    if (stickPointer !== event.pointerId) return;
    advanceRace(event);
    resetVirtualStick();
  };

  function driftKey() {
    return touch.matches ? '「漂移」' : bindings.label('drift');
  }
  function hud() {
    text('timer', clock(centiseconds(s.time)));
    if (onlineRacing && onlineClient && active - onlineHudAt >= 0.08) {
      onlineHudAt = active;
      showOnlineLive(s, onlineClient.standings(onlineClient.self, s.distance, s.finished ? s.time : null), onlineClient.self, stage.colors);
    }
    showFall(s);
    showBoost(s);
    remount.draw(s.fall, active, stage.steadyRemount);
    el('speedo').hidden = !stage.thirdPerson || s.fall.active;
    if (stage.thirdPerson && !s.fall.active) {
      text('speedValue', String(Math.round(Math.max(0, s.bike.speed) * 3.6)));
      text('gearValue', String(s.bike.gear));
      el('rpmValue').style.transform = 'scaleX(' + Math.min(1, s.bike.rpm) + ')';
    }
    const rival = ghost.checked ? track : null;
    stage.rival = rival?.at(s.time) ?? null;
    updateRoute(stage.rival?.distance, stage.rival?.lateral, stage.rival?.world);
    el('gap').hidden = !rival;
    if (rival) {
      const delta = centiseconds(s.time - rival.timeAt(s.distance) / 100);
      const underway = s.distance > 1;
      text('gapValue', underway ? difference(delta) : '待发');
      el('gapValue').style.color = !underway || delta === 0 ? '#fff' : delta > 0 ? '#ff966f' : '#69f6df';
    }
    text('penalty', s.penalty ? '+' + s.penalty + ' s' : '');
    const roadCue = s.fall.active ? null : s.roadCue;
    let cue = roadCue;
    if (s.nearEdge) {
      const inward = s.lateral > 0 ? '向左修正' : '向右修正';
      cue = { id: 'edge', kind: 'hazard', text: `接近路肩 · ${inward}` };
    } else if (roadCue?.barSide) {
      const bypass = roadCue.barSide > 0 ? '左绕' : '右绕';
      let action = bypass;
      if (!s.bike.driftRecovering && s.bike.gR && s.bike.vT >= DRIFT_SPEED && !control.rear && !control.brake) {
        if (s.bike.drift && control.drift) action = '保持侧滑';
        else if (roadCue.slideCue === 'prepare') action += '或准备侧滑';
        else if (roadCue.slideCue === 'press') action += `或按住 ${driftKey()}`;
      }
      cue = { ...roadCue, text: `${roadCue.text} · ${action}` };
    } else if (s.bike.air > 0.1 && !(s.neon?.path === 'jump' && roadCue?.kind === 'hazard')) {
      cue = { id: 'air', kind: 'surface', text: '腾空 ' + s.bike.air.toFixed(1) + ' 秒' };
    } else if (roadCue?.kind !== 'hazard' && !roadCue?.id.startsWith('precision-')) {
      let handling = '';
      if (control.rear) {
        if (control.brake) handling = '强力制动';
        else if (s.bike.holdingRearSlide) handling = '后刹 · 松开恢复抓地';
        else handling = s.bike.vT < DRIFT_SPEED ? '后刹 · 低速制动' : '后刹 · 配合转向过急弯';
      } else if (s.bike.driftRecovering) handling = control.drift ? `松开 ${driftKey()}，回正后再按` : '回正中';
      else if (s.bike.drift > 0) handling = '漂移侧滑';
      else if (control.drift && !control.brake && s.bike.gR && s.bike.vT < DRIFT_SPEED)
        handling = `加速至 ${Math.ceil(DRIFT_SPEED * 3.6)} km/h 开始漂移`;
      else if (s.bike.slide > 0.42) handling = '打滑 · 收油稳定车身';
      if (handling) cue = { id: 'handling', kind: 'surface', text: handling };
    }
    const warning = cue?.kind === 'dust' && climate(weather.value, s.distance).rain >= LIGHT_RAIN
      ? cue.id === 'dust-bend' ? '雨雾弯 · 跟随橙色箭头' : '雨雾  ·  能见度与抓地下降' : cue?.text;
    text('coastStatus', s.fall.active ? '' : s.coast?.status(s.bike) ?? '');
    text('surface', s.fall.active ? '' : warning ?? (s.wet ? '浅水' : ''));
    const surface = el('surface').parentElement!;
    surface.setAttribute('data-cue', cue?.kind ?? '');
    surface.classList.toggle('precision', !!cue?.id.startsWith('precision-'));
    const styleHud = el('styleHud');
    styleHud.hidden = s.fall.active || !s.style.score;
    text('styleToast', s.style.flash || '骑行风格');
    text('stylePoints', String(s.style.score));
    const combo = s.style.currentCombo(s.time);
    text('styleCombo', combo > 1 ? `连段 ×${combo}` : s.style.bestCombo > 0 ? `最佳连段 ×${s.style.bestCombo}` : '技术总分');
    if (s.style.score && lastStyleSequence !== s.style.sequence) {
      lastStyleSequence = s.style.sequence;
      styleHud.classList.remove('style-pop');
      void styleHud.offsetWidth;
      styleHud.classList.add('style-pop');
    }
    text(
      'help',
      !s.fall.active && mode === 'ride' && s.distance < s.startM + 3 && !control.gas
        ? touch.matches
          ? mobile.usesStick ? '向上推动摇杆起步' : '按住油门起步'
          : '按住 ' + bindings.label('gas') + ' 加速'
        : '',
    );
    if (active > messageUntil) text('signal', '');
  }
  // Integrate up to each input change, even if rendering is slow. Pausing and
  // resuming reset the time origin, while physics always advances at 120 Hz.
  function advanceRace(event?: PointerEvent) {
    if (mode !== 'ride' && mode !== 'count') return;
    const timestamp = touchTime(lastUpdate, performance.now(), event?.timeStamp);
    let dt = (timestamp - lastUpdate) / 1000;
    lastUpdate = timestamp;
    if (dt > 5) {
      if (onlineRacing) dt = 0.25;
      else {
        resumeMode = mode;
        setMode('pause');
        return;
      }
    }
    sample();
    active += dt;
    let advance = dt;
    if (mode === 'count') {
      const prior = Math.ceil(count);
      count -= dt;
      if (count <= 0) {
        advance = -count;
        setMode('ride');
        fx.beep(true);
        signal('出发', 0.68, true);
      } else {
        advance = 0;
        if (prior !== Math.ceil(count)) {
          signal(String(Math.ceil(count)), 1.2, true);
          fx.beep(false);
        }
      }
    }
    accumulator += advance;
    // Charge the real-time cost of each tick separately so a slow frame
    // spanning the vault doesn't change its duration or the other riders' pace.
    let tickCost = STEP / s.fall.timeScale;
    while (accumulator >= tickCost && !s.finished) {
      const priorPenalty = s.penalty,
        wasDown = s.fall.active,
        wasVault = s.fall.vault,
        rise = s.fall.rise,
        passed = s.results.length,
        split = s.split;
      s.step(control, pack?.leadS);
      control.boost = false;
      pack?.step();
      if (onlineRacing && ++onlineTicks % 6 === 0) sendOnlineState();
      recording?.capture(s);
      if (s.fall.active && !wasDown) {
        signal('', 0);
        impactPulse('fall', 1);
        fx.hit(1, true, s.neon?.bridgeFall === 'short');
      } else if (wasDown && s.fall.active) {
        if (wasVault && rise < 0.42 && s.fall.rise >= 0.42) fx.cue('swoosh');
        if (rise < SEAT_CONTACT && s.fall.rise >= SEAT_CONTACT) fx.land(wasVault);
      } else if (s.impact) {
        signal('碰撞 · 车身偏移', 0.55);
        impactPulse('contact', Math.abs(s.impact));
        fx.hit(Math.abs(s.impact), false);
      } else if (s.bike.events.some((event) => event.type === 'bump')) {
        const bump = s.bike.events.find((event) => event.type === 'bump');
        if (bump?.type === 'bump') {
          signal(bump.soft ? '轻擦 · 速度下降' : '撞击 · 车身失稳', 0.6);
          impactPulse(bump.soft ? 'graze' : 'contact', Math.min(1, bump.speed / 14));
          fx.hit(Math.min(1, bump.speed / 14), false);
        }
      } else if (s.bike.events.some((event) => event.type === 'land')) {
        const landing = s.bike.events.find((event) => event.type === 'land');
        if (landing?.type === 'land') {
          impactPulse(landing.grade === 'rough' ? 'contact' : 'landing', Math.min(0.85, landing.impact / 18));
          fx.land(false);
        }
      } else if (priorPenalty !== s.penalty) {
        stage.reset();
        if (wasVault) remount.landed(active);
        showRecovery(s.penalty - priorPenalty, wasVault);
      } else if (s.results.length > passed && !s.finished) {
        const part = scoreRun(s.results).splits[passed];
        const gap = benchmark ? '   ' + difference(part - benchmark.splits[passed]) : '';
        signal(s.sectors[passed].name + '   ' + clock(part) + gap, 2.6);
      } else if (!s.fullCourse && split === null && s.split !== null) {
        signal(s.sectors[s.sector].bend.name + '  ' + (centiseconds(s.split) / 100).toFixed(2) + ' 秒', 1.4);
      }
      stage.tick();
      accumulator -= tickCost;
      tickCost = STEP / s.fall.timeScale;
    }
    if (s.finished) {
      finish();
      accumulator = 0;
    }
  }
  function frame(timestamp: number) {
    const dt = last ? Math.min(1, (timestamp - last) / 1000) : 0;
    last = timestamp;
    const frozen = mode === 'pause' || mode === 'options' || mode === 'finish';
    if (mode === 'ride' || mode === 'count') {
      advanceRace();
      hud();
    }
    const pace = s.fall.timeScale;
    if (!frozen) now += dt * pace;
    const conditions = climate(weather.value, s.distance);
    fx.update(
      mode === 'ride',
      s.fall.active ? 0 : s.bike.speed * 3.6,
      s.fall.active ? 0.1 : s.bike.rpm,
      !s.fall.active && control.gas,
      !s.fall.active && s.wet,
      !s.fall.active && control.rear,
      s.bike.gear,
      s.fall.active ? 0 : s.bike.slide,
      !s.fall.active && control.brake,
      conditions.rain,
      pack,
      pace,
      s.bike.surface,
    );
    fx.hoist(s.neon?.path === 'main' ? s.neon.bridge : undefined, s.distance);
    if (!frozen || stageNeedsRefresh)
      stage.draw(
        now,
        dt * pace,
        (accumulator * pace) / STEP,
        mode === 'menu' || mode === 'options',
        frozen,
        conditions,
      );
    if (mode === 'ride') {
      if (!s.hasHelmet) text('bareText', stage.limitedVision ? '失盔 · 视野受限'
        : stage.steadyRemount ? '失盔 · 起身变慢' : '失盔 · 风震增强');
      stunts.draw(pack, active, s.fall.active);
    }
    stageNeedsRefresh = false;
    requestAnimationFrame(frame);
  }
  let stageNeedsRefresh = true;
  window.addEventListener('resize', () => {
    stageNeedsRefresh = true;
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    suspendInput();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    stageNeedsRefresh = true;
    stage.reset();
  });
  setView(read('camera') === 'chase');
  refreshHints();
  menu();
  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error(err);
  text('load-msg', '场景加载失败，请刷新重试，并确认浏览器已开启 WebGL 2 硬件加速。');
});

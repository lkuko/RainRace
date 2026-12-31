import { KICK_TAPS, type CombatEvent } from './race/combat';
import type { Pack } from './race/pack';
import type { Sfx } from './sfx';
import { el, text } from './ui';

export type Stunt = 'kick' | 'rise' | 'lock';

const messages: Record<CombatEvent['kind'], [string, string]> = {
  kick: ['近身攻击', '出脚！'],
  whiff: ['超出范围', '踢空！'],
  knockdown: ['侧踢命中', '击倒！'],
  throw: ['锁定完成', '投盔！'],
  hit: ['头盔命中', '击倒！'],
  miss: ['对手闪避', '投空！'],
  lost: ['对手变线', '锁定中断'],
  incoming: ['头盔来袭', '快闪开！'],
  evade: ['摆脱对手', '闪避成功！'],
  struck: ['头盔来袭', '被击中！'],
};

function show(node: HTMLElement, visible: boolean) {
  if (node.hidden === visible) node.hidden = !visible;
}

export function bindStunts(
  tap: (action: Stunt) => void,
  screen: (number: number) => { x: number; y: number } | null,
  fx: Sfx,
) {
  const duel = el('duel'),
    reticle = el('reticle'),
    threat = el('threat'),
    result = el('outcome');
  const buttons = { kick: el('kickBtn'), rise: el('fallCard'), lock: el('lockBtn') };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let event: CombatEvent | null = null,
    until = 0;

  // Count one activation per press even on browsers synthesizing a click
  // after touch. The same actions remain accessible via keyboard and click.
  for (const action of Object.keys(buttons) as Stunt[]) {
    const button = buttons[action];
    button.onpointerdown = (e) => {
      e.preventDefault();
      if (!e.button) tap(action);
    };
    button.onclick = (e) => {
      if (!e.detail) tap(action);
    };
    button.oncontextmenu = (e) => e.preventDefault();
  }
  el('viewport').addEventListener('pointerdown', (e) => {
    if (!e.button && !duel.hidden && !buttons.kick.hidden) tap('kick');
  });

  function pulse(action: Stunt) {
    fx.cue('tap');
    if (reduced.matches) return;
    const label = buttons[action].querySelector(action === 'rise' ? '#riseHits' : 'strong')!;
    label.getAnimations().forEach((a) => a.cancel());
    label.animate([{ transform: 'scale(1.12) rotate(-2deg)', color: '#ffad29' }, { transform: 'none' }], {
      duration: 160,
      easing: 'ease-out',
    });
  }
  function report(next: CombatEvent, now: number) {
    event = next;
    const { kind, number } = next;
    until = now + (kind === 'kick' || kind === 'throw' ? 0.48 : 1.24);
    const [detail, title] = messages[kind];
    text('actionInfo', '#' + number + '  /  ' + detail);
    text('actionResult', title);
    result.classList.toggle('bad', ['incoming', 'whiff', 'miss', 'lost', 'struck'].includes(kind));
    if (kind === 'knockdown' || kind === 'hit') fx.hit(0.94, false);
    if (kind === 'throw' || kind === 'kick' || kind === 'incoming') fx.cue('swoosh');
    if (!reduced.matches) result.animate([{ scale: '1.28' }, { scale: '1' }], { duration: 210, easing: 'ease-out' });
  }

  function draw(pack: Pack | null, now: number, down: boolean) {
    show(duel, !!pack?.riders.length && !down);
    if (!pack?.riders.length) return;
    const c = pack.combat;
    if (c.event && c.event !== event) report(c.event, now);
    if (down) {
      until = 0;
      return;
    }
    const { kickTarget, lockTarget, lockProgress, kickProgress } = c;
    show(buttons.kick, kickTarget !== null);
    if (kickTarget !== null) {
      text('kickNumber', c.kickSide > 0 ? '#' + kickTarget + ' ›' : '‹ #' + kickTarget);
      text('kickHits', Math.round(KICK_TAPS * kickProgress) + '/' + KICK_TAPS);
      el('kickBar').style.transform = 'scaleX(' + kickProgress + ')';
    }
    show(buttons.lock, lockTarget !== null);
    if (lockTarget !== null) {
      text('lockTip', c.dodge(lockTarget) ? '对手正在闪避' : c.canSwitchTarget ? '左右晃动换目标' : '每场限投一次');
      text('lockNumber', '#' + lockTarget);
      text('chargeValue', Math.floor(100 * lockProgress) + '%');
      el('lockBar').style.transform = 'scaleX(' + lockProgress + ')';
    }
    const point = lockTarget !== null && c.targetSelected ? screen(lockTarget) : null;
    show(reticle, !!point);
    if (point) {
      text('targetNumber', '#' + lockTarget);
      reticle.style.transform = 'translate(' + point.x + 'px,' + point.y + 'px) translate(-50%,-100%)';
      reticle.style.setProperty('--sweep', lockProgress * 360 + 'deg');
    }
    if (c.threat !== null) {
      if (threat.hidden) fx.cue('warning');
      text('attacker', '#' + c.threat + ' 正在锁定你');
      el('dangerBar').style.transform = 'scaleX(' + c.danger + ')';
    }
    show(threat, c.threat !== null);
    show(result, now < until && c.threat === null);
    show(el('bare'), !c.hasHelmet(1));
  }

  function reset() {
    event = null;
    until = 0;
    duel.hidden = threat.hidden = true;
  }
  return { pulse, draw, reset };
}

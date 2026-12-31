import { rng, smooth, TAU } from './core/math';
import { SEAT_CONTACT, type FallState } from './race/fall';

// Draw the two fixed sheets of pen strokes once. Each nib has its own
// width, shoulder and taper. The clear centre adapts to tall screens too.
function speedLines(seed: number, count: number, heavy: boolean) {
  const random = rng(seed);
  const paths = ['', '', ''];
  for (let i=0;i<count;i++) {
    const a = ((i+random.range(.1,.9))/count)*TAU;
    const x = Math.cos(a), y = Math.sin(a);
    const edge = 500/Math.max(Math.abs(x),Math.abs(y));
    const width = heavy ? random.range(6,24) : random.range(1.3,5.5);
    const length = edge * random.range(.48, .88);
    const pt = (r:number,w:number) => Math.round(r*x-w*y)+' '+Math.round(r*y+w*x);
    const nib = (r:number,w:number,shift=0) =>
      'M'+pt(r,shift*r/edge)+'L'+pt(edge*1.2,shift*1.2+w)+' '+pt(edge*1.2,shift*1.2-w)+'Z';
    paths[0] += nib(length, width);
    if (i%3!==0) paths[i%3]+=nib(length+random.range(4,58),width*.52);
    if (heavy) paths[2]+=nib(length*1.07, 1.2, width + random.range(4,10));
  }
  const colors = ['#070917','#ffdc16','#fff7df'];
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-500 -500 1000 1000" preserveAspectRatio="none">'+
    paths.map((d,i)=>'<path fill="'+colors[i]+'" d="'+d+'"/>').join('')+'</svg>';
  return 'url("data:image/svg+xml,'+encodeURIComponent(svg)+'")';
}

// Drive the wash into the final seated frame, cover the cut back to the
// riding camera, and reveal it on the race's unscaled clock. A browser
// animation started after the switch could be over by the first render.
export function wipeOffset(fall: FallState, sinceRecovery:number, steady:boolean) {
  if (steady) return null;
  if (fall.active) {
    if (!fall.vault || fall.rise < .922) return null;
    return smooth(.922,1,fall.rise)-1;
  }
  if (sinceRecovery < 0 || sinceRecovery >= .32) return null;
  return 1-(1-sinceRecovery/.32)**2;
}

export function remountFX() {
  const ink = document.getElementById('vaultInk')!;
  const cut = document.getElementById('cut')!;
  const layers = ink.querySelectorAll('i');
  layers[0].style.backgroundImage=speedLines(41,55,true);
  layers[1].style.backgroundImage=speedLines(17,96,false);
  let resetAt = -Infinity;
  return {
    reset(){ resetAt = -Infinity; },
    landed(now:number){ resetAt=now; },
    draw(fall:FallState, now:number, steady:boolean){
      const p=fall.rise;
      if (ink.hidden === fall.vault) ink.hidden = !fall.vault;
      if (fall.vault) {
        const strength = smooth(.05,.47,p);
        const impact = smooth(.84,SEAT_CONTACT,p)*smooth(1,.9,p);
        ink.style.opacity=String(steady ? .59 : .42+.5*strength+.08*impact);
        const scale = steady ? 1.08 : 1.23-.14*strength-.06*impact;
        // Each layer sweeps out at a different rate, opening back up for landing.
        layers[0].style.transform = 'scale('+(scale + (steady ? 0 : .05*Math.sin(21*p)))+')';
        layers[1].style.transform = 'scale('+(steady ? 1 : Math.max(1,scale+.105*Math.sin(33*p)))+')';
      }
      const offset=wipeOffset(fall,now-resetAt,steady);
      if(cut.hidden === (offset!==null)) cut.hidden=offset===null;
      if(offset!==null) cut.style.transform='translateX('+offset*100+'%) skewX(-11deg)';
    }
  }
}

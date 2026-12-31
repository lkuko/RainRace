import * as T from 'three';
import { rng, smooth } from '../core/math';
import type { TrackId } from '../data/tracks';
import { climate, LIGHT_RAIN, type Climate } from '../race/climate';
import { daylight, type Daylight } from '../race/daylight';

// Foliage cards and the two rivers use baked colours. Modulate them once per
// shared material, leaving the retroreflective sign panels readable at night.
function unlitScenery(scene: T.Scene) {
  const materials = new Set<T.MeshBasicMaterial>();
  scene.traverse((object) => {
    if (!(object instanceof T.Mesh) || object.parent?.parent instanceof T.LOD) return;
    const material = object.material;
    if (material instanceof T.MeshBasicMaterial && material.map) materials.add(material);
  });
  return Array.from(materials, (material) => ({ material, base: material.color.clone() }));
}

// The visor only needs fragments at the actual droplets. A point sprite's
// circular rim, catchlight and lower caustic stay sharp at any resolution.
function visorDrops(time: T.IUniform<number>, pixelScale: T.IUniform<number>) {
  const rand = rng(114);
  const seeds = new Float32Array(108 * 3);
  for (let i = 0; i < seeds.length; i += 3) {
    const upper = i % 12 === 0;
    seeds[i] = upper ? rand.range(-0.96, 0.96) : rand.sign() * rand.range(0.52, 0.99);
    seeds[i + 1] = upper ? rand.range(0.66, 1.04) : rand.range(-0.45, 1.06);
    seeds[i + 2] = rand.next();
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(seeds, 3));
  const beads = new T.Points(
    geometry,
    new T.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      transparent: true,
      uniforms: { time, pixelScale, amount: { value: 0 }, extra: { value: 0 } },
      vertexShader: `
        uniform float time, pixelScale, amount, extra;
        varying float alpha, stretch, bias;
        void main(){
          float seed=position.z;
          float mass=pow(seed,3.);
          float cycle=fract(seed*49.71+time*(.078+.15*mass));
          float loosen=smoothstep(.52,.94,cycle);
          float travel=(.018+.25*mass)*loosen;
          vec2 xy=position.xy+vec2(position.x*.24*travel,-travel);
          xy.x+=sin(seed*40.+cycle*17.)*.004*loosen;
          stretch=mass*loosen;
          bias=sin(seed*88.);
          alpha=smoothstep(0.,.11,cycle)*(1.-smoothstep(.82,1.,cycle));
          alpha*=amount*(.20+.23*mass+extra*.14);
          gl_Position=vec4(xy,0.,1.);
          gl_PointSize=pixelScale*(5.+mass*16.)*(.8+.28*cycle+.24*extra);
        }`,
      fragmentShader: `
        varying float alpha, stretch, bias;
        void main(){
          vec2 q=(gl_PointCoord-.5)*2.;
          q.x*=1.05+stretch*.44;
          q.x+=bias*.08*q.y;
          q.y+=.08*q.x*q.x;
          float d=length(q);
          float rim=smoothstep(.52,.83,d)*(1.-smoothstep(.83,.99,d));
          float shade=(1.-smoothstep(.73,1.,d))*.17+rim*.55;
          float glint=1.-smoothstep(.06,.28,length((q-vec2(-.33,-.46))*vec2(.72,1.26)));
          float base=1.-smoothstep(.04,.3,length((q-vec2(.21,.55))*vec2(.58,1.)));
          float light=glint+.66*base;
          vec3 col=mix(vec3(.022,.08,.11),vec3(.90,.97,1.),smoothstep(.03,.64,light));
          gl_FragColor=vec4(col,alpha*max(shade,light));
        }`,
    }),
  );
  beads.name = 'Visor';
  beads.frustumCulled = false;
  beads.renderOrder = 202;
  beads.visible = false;
  return beads;
}

export function atmosphere(scene: T.Scene, noise: T.Texture, route: TrackId = 'PINE', rainExposure?: () => number) {
  const canyon = route === 'QUARRY', coast = route === 'COAST', city = route === 'NEON';
  const fog = new T.FogExp2(0xadbfc2, 0.008);
  scene.background = fog.color;
  scene.fog = fog;
  // Three's lights and default fog work in linear space. Custom road, sky
  // and water shaders write display colours and share their own RGB vector.
  const fogColor = new T.Vector3(173 / 255, 191 / 255, 194 / 255);
  const mist = new T.Vector3(173 / 255, 191 / 255, 194 / 255);
  const haze = coast ? new T.Vector3(.57, .70, .75) : new T.Vector3(0.84, 0.83, 0.78);
  const dustHaze = new T.Vector3(0.68, 0.48, 0.32);
  const shower = new T.Vector3(0.48, 0.59, 0.65);
  const sunset = new T.Vector3(0.95, 0.54, 0.36);
  const midnight = new T.Vector3(0.086, 0.153, 0.24);
  const eveningFog = new T.Vector3(),
    nightFog = new T.Vector3();
  const skyLight = new T.HemisphereLight(0xe6f1fd, 0x8b9686, 1.65);
  const sun = new T.DirectionalLight(0xfff2d4, 1.7);
  sun.position.set(-32, 42, -35);
  const cloudLight = sun.color.clone();
  const warmLight = new T.Color(0xffd596);
  const coolLight = new T.Color(0xd5e7fc);
  const whiteFill = skyLight.color.clone();
  const blueFill = new T.Color(0xc5dceb);
  const groundFill = skyLight.groundColor.clone();
  const moon = new T.Color(0x88b7ff),
    amber = new T.Color(0xff9240);
  const eveningFill = new T.Color(0xe3b4de),
    nightFill = new T.Color(0x7799d8);
  const duskGround = new T.Color(0x9f6456),
    nightGround = new T.Color(0x364866);
  const tint = new T.Color();
  let baked: ReturnType<typeof unlitScenery> | undefined;
  scene.add(sun, skyLight);
  const time = { value: 0 };
  const storm = { value: 0 };
  const clear = { value: 0 };
  const dusk = { value: 0 },
    night = { value: 0 };
  const worldUniforms = {
    noiseTex: { value: noise },
    time,
    storm,
    clearSky: clear,
    dusk,
    night,
    horizon: { value: fogColor },
  };
  const pixelScale = { value: 1 };
  const speedFactor = { value: 0 };
  const wind = { value: 0 };
  const sky = new T.Mesh(
    new T.SphereGeometry(650, 40, 24),
    new T.ShaderMaterial({
      defines: canyon ? { CANYON: 1 } : coast ? { COAST_SKY: 1 } : city ? { CITY_SKY: 1 } : {},
      side: T.BackSide,
      depthWrite: false,
      uniforms: worldUniforms,
      vertexShader: `
      varying vec3 ray;
      void main(){
        ray=position;
        gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);
      }`,
      fragmentShader: `
      uniform sampler2D noiseTex;
      uniform float time, storm, clearSky, dusk, night;
      uniform vec3 horizon;
      varying vec3 ray;
      float clouds(vec2 p){
        float low=texture2D(noiseTex,p).r;
        float mid=texture2D(noiseTex,p*2.91+low*.064).r;
        return .56*low+.31*mid+.13*texture2D(noiseTex,p*8.).r;
      }
      // Hash a lattice on the celestial sphere, not screen pixels. The
      // projected star size uses pixel derivatives to avoid sparkling at speed.
      float stars(vec3 v){
        vec2 p=vec2(atan(v.x,-v.z),v.y)*87.;
        vec3 hash=fract(vec3(floor(p).xyx)*vec3(.1031,.11369,.13787));
        hash+=dot(hash,hash.zyx+19.19);
        hash=fract((hash.xxy+hash.yzz)*hash.zyx);
        vec2 q=fract(p)-(.25+.5*hash.xy);
        float px=clamp(fwidth(p.y),.043,.31);
        float mask=1.-smoothstep(.024,.034+px,length(q));
        return mask*smoothstep(.915,.999,hash.z);
      }
      void main(){
        vec3 v=normalize(ray);
        float h=max(v.y,0.);
        vec3 sunDir=normalize(mix(vec3(-.37,.239,-1.),vec3(-.18,.159,-1.),dusk+night));
        vec2 uv=v.xz/(h+.058)*.086+vec2(.34+time*.001,.27);
        float a=clouds(uv);
        float b=clouds(uv+vec2(.006,.012));
        float streak=smoothstep(.18,.65,a+.35*(a-b));
        float light=pow(max(0.,dot(normalize(vec3(-.34,.31,-1.)),v)),7.);
        vec3 c=mix(vec3(.80,.86,.86),vec3(.15,.24,.28),streak+.16*h);
        c+=vec3(.28,.254,.214)*light*(1.-.54*streak);
        c=mix(vec3(.72,.79,.80),c,smoothstep(.0,.36,h));
        // Let the same cloud field darken as the rider enters the squall.
        // Vertical shafts below the cloud base use the far ridge direction.
        if(storm>.0){
          float veil=texture2D(noiseTex,v.xz*.53+vec2(.06*h+.003*time,0.)).r;
          vec3 base=mix(vec3(.45,.54,.61),vec3(.055,.09,.15),streak);
          base+=.28*(a-b)+.045*light;
          c=mix(c,mix(horizon,base,smoothstep(.02,.32,h+.13*(veil-.4))),storm);
        }
        if(clearSky>.0){
          float gap=length(v-sunDir);
          float glow=exp(-gap*4.5);
          vec3 blue=mix(vec3(.93,.87,.76),vec3(.23,.54,.77),smoothstep(.01,.57,h));
          float cover=smoothstep(.47,.62,a+.19*(a-b));
          float edge=smoothstep(-.03,.045,b-a);
          vec3 billow=mix(vec3(.61,.69,.75),vec3(.99,.94,.86),edge);
          vec3 bright=mix(blue,billow,cover);
          bright+=vec3(.46,.29,.115)*glow*(1.-.47*cover);
          bright+=vec3(.34,.255,.133)*exp(-gap*26.);
          bright=mix(bright,vec3(1.,1.,.91),1.-smoothstep(.018,.022,gap));
          c=mix(c,mix(horizon,bright,smoothstep(-.01,.09,h)),clearSky);
        }
        if(dusk+night>0.){
          // A single advecting cloud field carries the light through sunset
          // into moonlight. Breaks in the cloud reveal the disk and stars.
          float cloud=smoothstep(.32,.62,a+.34*(a-b)-.11*clearSky+.14*storm);
          float gaps=(1.-cloud*.74)*(1.-storm*.78);
          float edge=smoothstep(.0,.066,b-a);
          vec3 evening=horizon;
          if(dusk>0.){
            float gap=distance(v,sunDir);
            vec3 copper=mix(vec3(1.,.59,.30),vec3(.79,.34,.37),smoothstep(.06,.26,h));
            vec3 blue=mix(copper,vec3(.18,.19,.39),smoothstep(.12,.51,h));
            vec3 shadow=mix(vec3(.35,.20,.30),vec3(.14,.15,.29),smoothstep(.09,.33,h));
            vec3 rim=vec3(1.,.56,.26)*(.45+.55*exp(-gap*3.));
            evening=mix(blue,shadow+edge*rim,cloud);
            evening+=vec3(.68,.37,.14)*exp(-gap*5.3)*(1.-.7*cloud);
            evening=mix(evening,vec3(.26,.21,.32)+.16*(a-b),.64*storm);
            evening=mix(horizon,evening,smoothstep(-.02,.15,h));
            evening+=vec3(.72,.52,.22)*exp(-gap*20.)*gaps;
            evening=mix(evening,vec3(1.,.98,.78),gaps*(1.-smoothstep(.026,.029,gap)));
          }
          vec3 dark=horizon;
          if(night>0.){
            vec3 moonDir=normalize(vec3(-.105,.216,-1.));
            float gap=distance(v,moonDir);
            vec3 glow=vec3(.33,.55,.83);
            dark=mix(vec3(.047,.092,.196),vec3(.012,.019,.079),smoothstep(.08,.52,h));
            dark+=vec3(.77,.87,1.)*stars(v)*smoothstep(.045,.17,h)*gaps*(1.-cloud);
            dark=mix(dark,vec3(.036,.058,.124)+.34*(b-a)+edge*.055,cloud);
            dark+=glow*(.36*exp(-gap*7.)+.52*exp(-gap*35.))*(1.-.74*cloud);
            dark=mix(horizon,dark,smoothstep(-.035,.17,h));
            if(gap<.033){
              float maria=texture2D(noiseTex,(v.xy-moonDir.xy)*9.).r;
              vec3 silver=vec3(.96,1.,1.)*(.73+.41*maria);
              dark=mix(dark,silver,(1.-smoothstep(.024,.027,gap))*gaps);
            }
          }
          c=c*(1.-dusk-night)+evening*dusk+dark*night;
        }
        #ifdef CITY_SKY
        // The tower silhouettes supply the horizon. Light escaping the
        // stadium washes the cloud base in violet, even in overcast weather.
        vec3 high=mix(vec3(.18,.19,.48),vec3(.038,.03,.16),night+.5*dusk);
        float halo=pow(max(0.,dot(v,normalize(vec3(1.,.21,-.2)))),10.);
        c=mix(horizon,high,smoothstep(.02,.65,h+.10*(a-.5)));
        c+=vec3(.41,.17,.26)*halo*(1.-.44*storm)+vec3(.32,.18,.40)*(a-b);
        c+=stars(v)*smoothstep(.20,.49,h)*(.24+.65*night)*(1.-storm);
        #else
        vec2 ridge=normalize(v.xz);
        for(int i=0;i<3;i++){
          float k=float(i);
          float amp=texture2D(noiseTex,ridge*.29+vec2(k*.17,.3)).r;
          #ifdef CANYON
          // Distant mesas recede into the same rain haze as the nearby cliffs.
          float mesa=smoothstep(.41,.62,amp+.07*texture2D(noiseTex,ridge*.71).a);
          float top=.025+.115*amp+.083*mesa-.035*k+.009*texture2D(noiseTex,ridge*.84).a;
          vec3 hills=mix(vec3(.635,.47,.43),vec3(.34,.19,.16),k*.5);
          hills=mix(hills,horizon,.51+.16*storm);
          #elif defined(COAST_SKY)
          // Open water to the north, with low islands dissolving in sea mist.
          float land=smoothstep(-.77,.5,ridge.y+.18*ridge.x);
          float top=(.015+.26*amp-.034*k+.018*texture2D(noiseTex,ridge*.84).a)*(.29+.78*land);
          vec3 hills=mix(vec3(.47,.61,.67),vec3(.19,.34,.39),k*.5);
          #else
          float top=.018+.3*amp-.042*k+.018*texture2D(noiseTex,ridge*1.6).b;
          top*=.33+smoothstep(-1.,.3,ridge.x)*.78;
          vec3 hills=mix(vec3(.58,.68,.69),vec3(.27,.39,.42),k*.5);
          #endif
          hills*=1.-.23*storm;
          hills+=clearSky*vec3(.137,.084,.023);
          hills=hills*(1.-dusk-night)+dusk*vec3(.42,.225,.283)*(1.-.24*k)
            +night*vec3(.045,.079,.145)*(1.-.22*k);
          #ifdef CANYON
          c=mix(c,hills,.68*smoothstep(-.065,.09,v.y)*(1.-smoothstep(top-.009,top,v.y)));
          #elif defined(COAST_SKY)
          c=mix(c,hills,.61*(1.-smoothstep(top-.008,top,v.y)));
          #else
          if(v.y<top) c=mix(c,hills,.6*smoothstep(-.045,.055,v.y));
          #endif
        }
        #ifdef CANYON
        // Match fully fogged geometry where it crosses the distant skyline.
        c=mix(horizon,c,smoothstep(.065,.245,v.y));
        #elif defined(COAST_SKY)
        c=mix(horizon,c,smoothstep(-.012,.067,v.y));
        #endif
        #endif
        gl_FragColor=vec4(c,1.);
      }`,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = -12;
  const sea = new T.Mesh(
    new T.PlaneGeometry(2400, 4000),
    new T.ShaderMaterial({
      uniforms: worldUniforms,
      vertexShader: `
      varying vec3 p;
      void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
      fragmentShader: `
      varying vec3 p;
      uniform sampler2D noiseTex;
      uniform float time, storm, clearSky, dusk, night;
      uniform vec3 horizon;
      void main(){
        vec2 q=vec2(p.x+.38*p.z,p.z-.38*p.x);
        float swell=texture2D(noiseTex,q/vec2(96.,47.)-time*.003).r;
        vec4 chop=texture2D(noiseTex,q/vec2(42.,14.)+vec2(swell*.23,-time*.019));
        float ripples=texture2D(noiseTex,p.xz/vec2(23.,8.)+vec2(-time*.014,swell*.42)).a;
        float f=clamp(.46*swell+.47*chop.r+.32*(ripples-.5)+.22*(chop.a-.5),0.,1.);
        vec3 c=mix(vec3(.032,.173,.239),vec3(.36,.63,.66),f);
        c+=vec3(.52,.62,.58)*smoothstep(.72-.09*storm,.93,f+.11*chop.b);
        vec2 bearing=normalize(p.xz-cameraPosition.xz);
        float spec=pow(max(0.,dot(bearing,normalize(vec2(mix(-.37,-.18,dusk+night),-1.)))),42.);
        c=mix(c,c*vec3(.62,.72,.8),storm);
        c+=clearSky*(vec3(.03,.096,.123)+vec3(.98,.76,.40)*spec*smoothstep(.45,.71,f));
        if(dusk+night>0.){
          float sparkle=smoothstep(.47,.74,f)*spec*(1.-.8*storm);
          vec3 auburn=mix(vec3(.175,.102,.164),vec3(.647,.388,.375),f);
          vec3 indigo=mix(vec3(.015,.026,.063),vec3(.085,.20,.32),f);
          c=c*(1.-dusk-night)+dusk*(auburn+vec3(.93,.52,.23)*sparkle)
            +night*(indigo+vec3(.25,.43,.65)*sparkle);
        }
        c=mix(c,horizon,smoothstep(18.,300.-105.*storm,length(cameraPosition-p)));
        gl_FragColor=vec4(c,1.);
      }`,
    }),
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(430, 0, -420);
  scene.add(sky, sea);

  const rand = rng(74),
    a = [],
    b = [];
  for (let i = 0; i < 2100; i++) {
    const x = rand.next(),
      y = rand.next(),
      z = rand.next();
    a.push(x, y, z, x, y, z);
    b.push(0, 1);
  }
  const rainGeo = new T.BufferGeometry();
  rainGeo.setAttribute('position', new T.Float32BufferAttribute(a, 3));
  rainGeo.setAttribute('tail', new T.Float32BufferAttribute(b, 1));
  const rain = new T.LineSegments(
    rainGeo,
    new T.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { time, speed: speedFactor, wind, storm, density: { value: 1 } },
      vertexShader: `
      attribute float tail;
      uniform float time,speed,wind,density,storm;
      varying float intensity;
      void main(){
        float z=position.z;
        vec2 p=fract(position.xy+vec2(-.061,-.63)*time*(.5+z))-vec2(.5);
        p*=2.2;
        // Near drops spread faster from the vanishing point than distant rain.
        float parallax=speed*z*(1.1-p.y)*.24;
        p+=vec2(p.x,p.y-.22)*parallax;
        p.x-=wind*(1.1-p.y)*.044;
        vec2 dir=vec2(-.13-wind*.20-storm*.18,-1.)+speed*vec2(p.x,p.y-.22)*1.25;
        p+=dir*tail*(.012+.055*z*z)*(1.+storm*.27);
        gl_Position=vec4(p,0.,1.);
        float edge=smoothstep(.10,.74,length(vec2(p.x,p.y-.18)));
        intensity=(.065+.18*z*z)*(.88-.67*tail)*(.64+.36*edge)*density;
      }`,
      fragmentShader: `varying float intensity; void main(){gl_FragColor=vec4(.85,.94,.99,intensity);}`,
    }),
  );
  rain.frustumCulled = false;
  rain.renderOrder = 200;
  const buffer = new T.Vector2();
  rain.onBeforeRender = (renderer) => {
    pixelScale.value = T.MathUtils.clamp(renderer.getDrawingBufferSize(buffer).y / 900, 0.58, 1.45);
  };
  scene.add(rain);
  const dustGeometry = new T.BufferGeometry();
  const dustSeeds = new Float32Array(540 * 3);
  for (let i = 0; i < dustSeeds.length; i += 3) {
    dustSeeds[i] = rand.range(-1.12, 1.12);
    dustSeeds[i + 1] = rand.range(-1.08, 1.08);
    dustSeeds[i + 2] = rand.next();
  }
  dustGeometry.setAttribute('position', new T.BufferAttribute(dustSeeds, 3));
  const dustParticles = new T.Points(
    dustGeometry,
    new T.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { time, pixelScale, amount: { value: 0 }, gust: { value: 0 } },
      vertexShader: `
      uniform float time,pixelScale,amount,gust;
      varying float opacity, size;
      void main(){
        float seed=position.z;
        float phase=time*(.12+seed*.11)+seed*59.;
        float x=position.x+sin(phase)*(.026+.018*abs(gust))+gust*.035*sin(time*.37+seed*23.);
        float y=position.y+cos(phase*.72)*.018;
        gl_Position=vec4(x,y,0.,1.);
        size=.8+seed*3.4;
        gl_PointSize=pixelScale*size;
        opacity=amount*(.045+.075*(1.-seed));
      }`,
      fragmentShader: `
      varying float opacity,size;
      void main(){
        vec2 q=(gl_PointCoord-.5)*2.;
        q.x*=.72+.28*size/4.2;
        float mask=1.-smoothstep(.28,1.,length(q));
        gl_FragColor=vec4(.78,.54,.34,mask*opacity);
      }`,
    }),
  );
  dustParticles.name = 'Quarry dust';
  dustParticles.frustumCulled = false;
  dustParticles.renderOrder = 199;
  rain.add(dustParticles);
  const sprayGeometry = new T.BufferGeometry();
  const seeds = Float32Array.from({ length: 1200 }, () => rand.next());
  sprayGeometry.setAttribute('position', new T.BufferAttribute(seeds, 3));
  const spray = new T.Points(
    sprayGeometry,
    new T.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { time, pixelScale, wind, amount: { value: 0 }, impact: { value: 0 } },
      vertexShader: `
      uniform float time,pixelScale,wind,amount,impact;
      varying float opacity, mist;
      void main(){
        float age=fract(position.x+time*(1.65+position.y*1.12));
        float side=position.z<.5?-1.:1.;
        float spread=fract(position.z*2.);
        float lift=(1.88+spread*.83)*(.66+.34*amount)+.48*impact;
        float x=side*(.12+age*(.75+position.y*1.14))-.065*wind*age;
        float y=-.90+age*lift-age*age*2.51;
        mist=step(.91,position.y);
        gl_Position=vec4(x,y,0.,1.);
        gl_PointSize=pixelScale*mix(1.5+age*5.5*position.y,18.+age*52.,mist);
        opacity=amount*(1.-age)*(.61+.27*impact)*mix(1.,.18,mist);
        opacity*=smoothstep(.14,.39,abs(x))*(1.-smoothstep(-.15,.12,y));
      }`,
      fragmentShader: `
      varying float opacity, mist;
      void main(){
        vec2 q=gl_PointCoord-.5;
        float mask=1.-smoothstep(.13*(1.-mist),.5,length(q));
        gl_FragColor=vec4(.84,.94,1.,mask*opacity);
      }`,
    }),
  );
  spray.name = 'Tyre spray';
  spray.frustumCulled = false;
  spray.renderOrder = 201;
  const beads = visorDrops(time, pixelScale);
  // A soft squint at the periphery leaves a clear opening over the road.
  // Keep it on the weather layer so neither the HUD nor the mirror inherits it.
  const squint = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: { exposure: { value: 0 }, dust: { value: 0 }, daze: { value: 0 } },
    vertexShader: `
      varying vec2 screenPos;
      void main() {
        screenPos=position.xy;
        gl_Position=vec4(position.xy,0.,1.);
      }`,
    fragmentShader: `
      varying vec2 screenPos;
      uniform float exposure, dust, daze;
      void main() {
        float r=length((screenPos-vec2(0.,.08))*vec2(.94,1.20));
        float edge=smoothstep(.42,1.18,r);
        vec3 tint=mix(vec3(.045,.090,.14),vec3(.25,.115,.042),dust);
        tint=mix(tint,vec3(.082,.025,.070),daze);
        gl_FragColor=vec4(tint,edge*max(.69*exposure,.83*daze));
      }`,
  }));
  squint.name = 'Peripheral vision';
  squint.frustumCulled = squint.visible = false;
  squint.renderOrder = 203;
  // The road mirror hides the rain parent. Neither the visor nor the spray
  // should appear twice in a reflection.
  rain.add(spray, beads, squint);
  let strength = 0,
    last = 0,
    impact = 0,
    residual = 0,
    inWater = false;
  return {
    rain,
    sea,
    fogColor,
    get fogDensity() {
      return fog.density;
    },
    update(
      t: number,
      speed: number,
      steer: number,
      wet: boolean,
      calm = false,
      low = false,
      conditions: Climate = climate('light', 0),
      chase = false,
      land = false,
      light: Daylight = daylight('day', 0),
      helmet = true,
      routeDust = 0,
      crosswind = 0,
      daze = 0,
    ) {
      const dt = T.MathUtils.clamp(t - last, 0, 1);
      last = t;
      const velocity = T.MathUtils.clamp(speed, 0, 1);
      const moving = smooth(0.04, 0.34, velocity);
      const detail = !low && !calm;
      const pulse = detail ? 0.64 * Math.sin(t * 0.27) + 0.36 * Math.sin(t * 0.59) : 0;
      const downpour = (storm.value = smooth(LIGHT_RAIN, 1, conditions.rain));
      const sunlight = (clear.value = conditions.clear);
      const twilight = (dusk.value = light.dusk);
      const darkness = (night.value = light.night);
      const dust = T.MathUtils.clamp(routeDust, 0, 1);
      const airborneDust = canyon ? dust * (1 - smooth(0, LIGHT_RAIN, conditions.rain)) : dust;
      const grit = smooth(.36, .87, airborneDust);
      const exposure = helmet ? 0 : Math.max(downpour, grit) * (.65 + .35 * velocity);
      squint.visible = exposure > 0 || daze > 0;
      squint.material.uniforms.exposure.value = exposure;
      squint.material.uniforms.dust.value = grit;
      squint.material.uniforms.daze.value = daze;
      const day = 1 - twilight - darkness;
      sea.visible = !land;
      fogColor.copy(mist).lerp(shower, downpour).lerp(haze, sunlight);
      eveningFog
        .copy(sunset)
        .lerp(shower, 0.6 * downpour)
        .multiplyScalar(1 - 0.17 * downpour);
      nightFog.copy(midnight).multiplyScalar(1 + downpour * 0.22 - 0.11 * sunlight);
      fogColor.multiplyScalar(day).addScaledVector(eveningFog, twilight).addScaledVector(nightFog, darkness);
      fogColor.lerp(dustHaze, airborneDust * 0.58);
      if (city) fogColor.set(.43 + .19 * twilight - .19 * darkness, .35 - .16 * darkness, .73 - .21 * darkness)
        .multiplyScalar(1 + .13 * downpour);
      fog.color.setRGB(fogColor.x, fogColor.y, fogColor.z, T.SRGBColorSpace);
      fog.density =
        (0.008 + 0.0028 * downpour - 0.0011 * sunlight + darkness * 0.0025 + dust * 0.009) *
        (1 + pulse * 0.052 * moving);
      if (city) fog.density = .0048 + .0019 * downpour + .0003 * darkness;
      fog.density += .009 * exposure;
      sun.color
        .copy(cloudLight)
        .lerp(coolLight, downpour)
        .lerp(warmLight, sunlight)
        .lerp(amber, twilight)
        .lerp(moon, darkness);
      sun.position.set(-32 + 21 * twilight + 24 * darkness, 42 - 31 * twilight - 17 * darkness, -35);
      sun.intensity =
        day * (1.7 + sunlight * 1.45 - downpour * 0.86) +
        twilight * (2.15 + 0.6 * sunlight - 1.38 * downpour) +
        darkness * (0.38 + 0.14 * sunlight - 0.19 * downpour);
      skyLight.intensity =
        day * (1.65 - 0.16 * downpour + 0.12 * sunlight) + twilight * 1.18 + darkness * 0.46;
      skyLight.color
        .copy(whiteFill)
        .lerp(blueFill, downpour)
        .lerp(eveningFill, twilight)
        .lerp(nightFill, darkness);
      skyLight.groundColor.copy(groundFill).lerp(duskGround, twilight).lerp(nightGround, darkness);

      if (!city && !baked && day < 1) baked = unlitScenery(scene);
      if (baked) {
        tint.setRGB(
          day + 0.91 * twilight + 0.068 * darkness,
          day + 0.5 * twilight + 0.122 * darkness,
          day + 0.48 * twilight + 0.26 * darkness,
        );
        for (const { base, material } of baked) material.color.copy(base).multiply(tint);
      }

      const showerScale = Math.min(1, conditions.rain / LIGHT_RAIN);
      const particles = (1100 + 1000 * downpour) * showerScale;
      rainGeo.setDrawRange(0, 2 * Math.round(particles * (low ? 0.38 : calm ? 0.53 : 1)));
      // A roof screens falling rain. Water already on the road and visor stays.
      rain.material.uniforms.density.value =
        (calm ? 0.67 : 1) * (1 + 0.13 * pulse) * (1 + downpour * 0.42) * (1 - 0.28 * darkness) *
        (rainExposure?.() ?? 1);
      time.value = t;
      speedFactor.value = velocity * (calm ? 0.32 : 1);
      wind.value = calm ? 0 : steer + 0.29 * pulse;
      dustParticles.visible = airborneDust > 0.025;
      dustGeometry.setDrawRange(0, Math.round(540 * (low ? 0.32 : calm ? 0.55 : 1)));
      dustParticles.material.uniforms.amount.value = airborneDust * (calm ? 0.68 : 1);
      dustParticles.material.uniforms.gust.value = calm ? 0 : crosswind;

      // A short entry fan settles into continuous fine spray. Residual beads
      // linger longer than the detached spray when the rider exits a puddle.
      const splashing = wet && velocity > 0.04 && !chase;
      impact = splashing && !inWater && detail ? velocity : impact * Math.exp(-dt * 7);
      inWater = splashing;
      strength = T.MathUtils.damp(strength, splashing ? velocity : 0, splashing ? 34 : 9, dt);
      residual = Math.max(strength, residual * Math.exp(-dt * 1.78));
      if (!velocity || chase) impact = strength = residual = 0;
      sprayGeometry.setDrawRange(0, detail ? 400 : 134);
      spray.visible = strength > 0.015;
      spray.material.uniforms.amount.value = strength * (calm ? 0.45 : 1);
      spray.material.uniforms.impact.value = detail ? impact : 0;
      beads.visible = helmet && !chase && detail && moving > 0 && (showerScale > 0 || residual > 0.025);
      beads.material.uniforms.amount.value =
        moving * (showerScale * (0.72 + 0.28 * downpour) + residual * 0.28);
      beads.material.uniforms.extra.value = residual;
      return exposure > .15;
    },
  };
}

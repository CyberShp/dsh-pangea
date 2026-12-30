/* PANGEA • glyphs on a 64-unit drawing plane. No external assets. */
const makeGlyph = (() => {
  'use strict';
  const N = 240, TAU = Math.PI * 2, pi = Math.PI;
  const unit = x => Math.max(0, Math.min(1, x));
  const ease = x => 1 - (1 - unit(x)) ** 3;
  const mix = (a, b, u) => a + (b - a) * u;
  const shapes = ['rose', 'moon', 'ripple', 'orbit'];
  const modes = ['thinking', 'working', 'waiting', 'idle', 'success', 'error'];
  const terminal = s => s === 'success' || s === 'error';
  const curves = new Map();

  // Sample once, then walk equal arc lengths so that the glint doesn't stall
  // near a petal tip. Petals start and finish at the same central crossing.
  function curve(shape, petals) {
    const key = shape + petals;
    if (curves.has(key)) return curves.get(key);
    const M = N * 10, p = [], q = [], d = [0];
    for (let i = 0; i <= M; i++) {
      const t = i / M, a = t * TAU;
      if (shape === 'rose') {
        const j = Math.floor(t * petals), v = (t * petals - j - .5) * pi;
        const r = 27 * Math.cos(v);
        const u = j * TAU / petals + v * 1.28 / petals - pi / 2;
        p.push(r * Math.cos(u)); q.push(r * Math.sin(u));
      } else if (shape === 'ripple') {
        const f = petals === 3 ? 8 : petals === 5 ? 12 : 5;
        const r = 23.8 + 2.85 * Math.sin(f * a);
        p.push(r * Math.sin(a)); q.push(-r * Math.cos(a));
      } else {
        p.push(27 * Math.sin(a)); q.push(-15 * Math.cos(a));
      }
      if (i) d.push(d[i - 1] + Math.hypot(p[i] - p[i - 1], q[i] - q[i - 1]));
    }
    const xy = new Float32Array(N * 2);
    for (let i = 0, j = 1; i < N; i++) {
      const target = i / N * d[M];
      while (d[j] < target) j++;
      const u = (target - d[j - 1]) / (d[j] - d[j - 1] || 1);
      xy[2*i] = mix(p[j - 1], p[j], u);
      xy[2*i + 1] = mix(q[j - 1], q[j], u);
    }
    const item = { xy, length: d[M] };
    curves.set(key, item);
    return item;
  }
  const palette = Array.from({length: 25}, (_, j) =>
    Array.from({length: 49}, (_, i) => {
      const f = i/48, a = j/24;
      return 'rgb(' + Math.round(mix(12 - f*9, 241, a)) + ',' +
        Math.round(mix(95 + f*95, 133 + f*47, a)) + ',' +
        Math.round(mix(252 - f*44, 20 + f*30, a)) + ')';
    }));

  function target(shape, mode) {
    const work = mode === 'working', wait = mode === 'waiting', idle = mode === 'idle';
    const path = curve(shape, work ? 5 : wait ? 4 : 3);
    return {
      xy: path.xy, length: path.length, amber: +wait, still: +idle,
      orbit: +(shape === 'orbit'), ripple: +(shape === 'ripple'), moon: +(shape === 'moon'),
      speed: idle ? 0 : work ? 96 : wait ? 26 : 60,
      rotate: idle ? 0 : work ? .79 : wait ? .04 : .13,
      moonRate: idle || wait ? 0 : work ? 2.88 : 1.56,
    };
  }
  const fields = ['length','amber','still','orbit','ripple','moon','speed','rotate','moonRate'];
  return function makeGlyph(canvas, options={}) {
    const g = canvas.getContext('2d');
    let shape = shapes.includes(options.shape) ? options.shape : 'rose';
    let state = modes.includes(options.state) ? options.state : 'thinking';
    let reduce = !!options.reduced, pause = false, visible = true, disposed = false;
    let speed = 1, last = 0, raf = 0, angle = 0, head = .235, lunation = 1.27, tick = 0;
    let size, thin, pixel, morph = 1, end = terminal(state) ? 1 : 0, intro = 1;
    let restingPhase = pi/2;
    let to = target(shape, state), from = to;
    const v = {...to, xy:to.xy.slice()};
    const vertex = new Float32Array(2);
    function dot(x, y, r, fill) {
      g.fillStyle = fill;
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    }
    function moveToPhase(frac) {
      const a = (frac + 1) % 1 * N;
      const i = Math.floor(a), j = ((i+1) % N)*2;
      vertex[0] = mix(v.xy[i*2], v.xy[j], a - i);
      vertex[1] = mix(v.xy[i*2+1], v.xy[j+1], a - i);
    }

    function tracer(alpha, colors) {
      const xy = v.xy;
      g.save();
      g.rotate(angle - .5*v.orbit);
      if (v.ripple > .001) {
        const r = 15 + 2.6*Math.sin(tick * 2.45);
        g.globalAlpha = alpha * .24 * v.ripple;
        g.strokeStyle = colors[32]; g.lineWidth = thin * .49;
        g.beginPath(); g.arc(0,0,r,0,TAU); g.stroke();
        g.globalAlpha = alpha * .5 * v.ripple;
        dot(0,0,4.1 + 1.2*Math.cos(tick*2.45),colors[40]);
      }
      if (v.orbit > .001) {
        g.globalAlpha = alpha * v.orbit;
        const light = g.createRadialGradient(-3,-5,0,0,0,10);
        light.addColorStop(0,'#edffff'); light.addColorStop(.42,colors[48]); light.addColorStop(1,colors[1]);
        dot(0,0,9.6,light);
        moveToPhase(head+.5);
        dot(vertex[0],vertex[1],2.9,colors[10]);
      }
      g.beginPath(); g.moveTo(xy[0],xy[1]);
      for (let i=2; i<xy.length; i+=2) g.lineTo(xy[i],xy[i+1]);
      g.closePath();
      g.lineWidth = thin + v.still * .55;
      g.strokeStyle = colors[9];
      g.globalAlpha = alpha * (.31 + v.still*.42);
      g.stroke();
      // Use a continuous curve with a variable-width, blue-to-cyan trail.
      const tail = Math.min(.63,109 / v.length);
      const segments = Math.ceil(N*tail);
      moveToPhase(head - tail);
      for (let i=1; i<=segments; i++) {
        const f = i/segments;
        g.beginPath(); g.moveTo(vertex[0],vertex[1]);
        moveToPhase(head - (1-f)*tail);
        g.lineTo(vertex[0],vertex[1]);
        g.lineWidth = thin * (.79 + .9*f);
        g.globalAlpha = alpha * (.04 + .96 * Math.min(1, f*2.4));
        g.strokeStyle = colors[Math.round(48*ease((f-.41)/.78))];
        g.stroke();
      }
      g.globalAlpha = alpha;
      dot(vertex[0],vertex[1],thin*(.99 + .43*v.orbit),colors[48]);
      if (size >= 42) dot(vertex[0]-.5,vertex[1]-.6,1.16,'#ecffff');
      g.restore();
    }

    function moon(alpha, colors) {
      const r = 25.3 + v.amber * Math.cos(tick * 2) * 1.25;
      g.save(); g.globalAlpha = alpha;
      g.rotate(-.39 + Math.sin(lunation)*.15);
      const night = g.createRadialGradient(-12, -14, 1, -3, -5, r + 6);
      night.addColorStop(0,colors[32]); night.addColorStop(.7,colors[3]);
      night.addColorStop(1,v.amber > .5 ? '#d17607' : '#1753c8');
      dot(0,0,r,night);
      // A full or new moon is symmetric at the instant the lit side changes.
      // At rest the terminator gently breathes around the nearest half moon.
      const k = Math.cos(lunation);
      const sunrise = Math.sin(lunation) >= 0;
      if (!sunrise) g.scale(-1,1);
      const day = g.createRadialGradient(sunrise?12:-12,-13,2,sunrise?1:-1,0,r*1.26);
      day.addColorStop(0,'#faffff'); day.addColorStop(.24, v.amber > .5 ? '#ffefad' : '#b7f9ff');
      day.addColorStop(1,colors[48]);
      g.fillStyle=day;
      g.beginPath(); g.arc(0,0,r,-pi/2,pi/2);
      g.ellipse(0,0,Math.max(.002,Math.abs(k)*r),r,0,pi/2,-pi/2,k>0);
      g.closePath(); g.fill();
      g.globalAlpha=alpha*.28; g.strokeStyle=colors[12]; g.lineWidth=1.15;
      g.beginPath(); g.arc(0,0,r,0,TAU); g.stroke();
      g.restore();
    }
    function finish() {
      const bad = state === 'error', u = unit((end - .19)/.42);
      const wiggle = unit((end - .46)/.26);
      g.save();
      g.strokeStyle = bad ? '#e86451' : '#09a180'; g.lineWidth = thin + 2.35;
      if (bad) g.translate(3.5*Math.sin(wiggle*TAU*1.6)*(1-wiggle),0);
      g.globalAlpha = unit(u*6);
      g.beginPath();
      if (bad) {
        const a = ease(u*1.7), b = ease((u-.39)*1.65);
        g.moveTo(-15,-15); g.lineTo(-15+30*a,-15+30*a);
        if (b>0) {g.moveTo(15,-15); g.lineTo(15-30*b,-15+30*b);}
      } else {
        const a = Math.min(1,ease(u)*2.7), b = unit((ease(u)-1/2.7)/(1-1/2.7));
        g.moveTo(-19,-.8); g.lineTo(-19+13*a,-.8+12.8*a);
        if (b>0) g.lineTo(-6+26*b,12-26*b);
      }
      g.stroke(); g.restore();
    }
    function draw() {
      if (disposed || !pixel) return;
      const delta = ease(morph);
      if (reduce) {morph = intro = 1; if (terminal(state)) end=1;}
      const u = reduce ? 1 : delta;
      for (const name of fields) v[name] = mix(from[name],to[name],u);
      for (let i=0;i<N*2;i++) v.xy[i]=mix(from.xy[i],to.xy[i],u);
      g.setTransform(1,0,0,1,0,0); g.clearRect(0,0,canvas.width,canvas.height);
      g.setTransform(pixel,0,0,pixel,canvas.width/2,canvas.height/2);
      g.lineCap='round';g.lineJoin='round';
      const colors = palette[Math.round(v.amber*24)];
      const alpha = (1 - unit(end/.24)) * ease(intro);
      if (alpha>0 && v.moon<1) tracer(alpha*(1-v.moon),colors);
      if (alpha>0 && v.moon>0) moon(alpha*v.moon,colors);
      if (terminal(state) && end>.19) finish();
    }
    function schedule() {
      if (disposed || pause || document.hidden || !visible || reduce || raf || (terminal(state) ? end>=.72 : state==='idle' && morph>=1 && intro>=1)) return;
      raf = requestAnimationFrame(frame);
    }
    function frame(now) {
      raf = 0;
      const dt = last ? Math.min(.064,(now-last)/1000)*speed : 0;
      last = now;
      morph = Math.min(1,morph+dt/.52);
      intro = Math.min(1,intro+dt/.24);
      if (terminal(state)) end+=dt;
      angle = (angle + v.rotate*dt)%TAU;
      head = (head + v.speed*dt/v.length)%1;
      tick += dt*v.speed/60;
      const desired = restingPhase + .19*Math.sin(tick*2.2);
      const shift = (desired-lunation+3*pi)%TAU-pi;
      lunation = (TAU+lunation + v.moonRate*dt + shift*v.amber*(1-Math.exp(-8*dt)))%TAU;
      draw();schedule();
    }
    function wake() {
      if (raf) cancelAnimationFrame(raf);
      last=raf=0;draw();schedule();
    }
    function change(nextShape,nextState) {
      if (disposed || (state===nextState && shape===nextShape)) return;
      if (terminal(state) && !terminal(nextState)) intro = 0;
      if (state!==nextState) end = 0;
      if (state !== 'waiting' && nextState === 'waiting') restingPhase = lunation < pi ? pi/2 : 1.5*pi;
      state=nextState;shape=nextShape;
      if (!terminal(state)) {
        from={...v,xy:v.xy.slice()};to=target(shape,state);morph=0;
      }
      if (pause) {morph=intro=1; if (terminal(state)) end=1;}
      wake();
    }
    if (!canvas.hasAttribute('width') && canvas.clientWidth===300 && canvas.clientHeight===150) {
      canvas.style.width=canvas.style.height=(Number(options.size)||32)+'px';
    }
    function resize() {
      if (disposed) return;
      const w = canvas.clientWidth || Number(options.size) || 32;
      const h = canvas.clientHeight || Number(options.size) || 32;
      const dpr = Math.min(3, Math.max(2, window.devicePixelRatio||1));
      const width = Math.round(w*dpr), height = Math.round(h*dpr);
      if (canvas.width!==width) canvas.width=width;
      if (canvas.height!==height) canvas.height=height;
      pixel = Math.min(width,height)/64;
      size = Math.min(w,h);
      thin = 3.05 + 1.35*unit((40-size)/21);
      draw();
    }
    const ro = new ResizeObserver(resize);
    const io = new IntersectionObserver(entries => {
      visible = entries[entries.length-1].isIntersecting;
      wake();
    });
    resize();ro.observe(canvas);io.observe(canvas);
    document.addEventListener('visibilitychange',wake);schedule();
    return {
      setState(s) {if (modes.includes(s)) change(shape,s);},
      setShape(s) {if (shapes.includes(s)) change(s,state);},
      setReduced(flag) {reduce=!!flag;wake();},
      setSpeed(n) {if (Number.isFinite(n)) speed=Math.max(.05,Math.min(12,n));},
      setPaused(flag) {pause=!!flag;wake();},
      destroy() {disposed=true;cancelAnimationFrame(raf);io.disconnect();ro.disconnect();document.removeEventListener('visibilitychange',wake);}
    };
  };
})();

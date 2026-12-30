const makeReveal = (() => {
  'use strict';
  const names = ['cloud', 'rings', 'helix'];
  const {sin, cos, PI, exp, hypot, abs, max, min, round} = Math;
  const clamp = x => min(1, max(0, x));
  const smooth = x => (x = clamp(x), x*x*(3-2*x));
  const index = name => max(0, names.indexOf(name));

  // Quantize only the ink, not the dot positions. Each bucket is a single fill.
  const palette = Array.from({length: 24 * 14}, (_, k) => {
    const f = (k % 24) / 23, t = Math.floor(k / 24) / 13;
    const r = round(22 - 16 * t + 24 * (1-f));
    const g = round(99 + 92*t + 24*(1-f));
    const b = round(252 - 64*t*t);
    return {ink: 'rgba('+r+','+g+','+b+','+(.09 + .89*f)+')', size: .068 + .224*f};
  });

  return function makeReveal(canvas, {pattern = 'cloud', reduced = false} = {}) {
    const ctx = canvas.getContext('2d', {alpha: true});
    let w = 0, h = 0, pitch = 0, cols = 0, rows = 0, aspect = 1, density = 1;
    let alive = true, paused = false, visible = true, frame = 0, last = null, speed = 1;
    let time = 0, mixTime = 1, phase = 'waiting', elapsed = 0, pending, settle;
    let goal = index(pattern), weights = names.map((_, i) => +(i === goal)), from = weights.slice();
    const head = new Int32Array(palette.length);
    let points = [], next, X, Y;
    function layout() {
      if (!alive) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const d = min(3, window.devicePixelRatio || 1);
      if (rect.width === w && rect.height === h && d === density) return;
      w = rect.width; h = rect.height; density = d; aspect = w / h;
      canvas.width = round(w*d); canvas.height = round(h*d);
      ctx.setTransform(canvas.width/w, 0, 0, canvas.height/h, 0, 0);
      pitch = max(6.1, min(11, h / 41), Math.sqrt(w*h / 7400));
      cols = Math.floor(w/pitch); rows = Math.floor(h/pitch);
      points = []; next = new Int32Array(rows*cols);
      X = new Float32Array(rows*cols); Y = new Float32Array(rows*cols);
      const far = hypot(w,h)*.5;
      for(let i = 0; i < cols; ++i) {
        const px = (i - (cols-1)*.5)*pitch, x = px*2/w, u = x*aspect;
        for(let j = 0; j < rows; ++j) {
          const py = (j - (rows-1)*.5)*pitch, y = py*2/h;
          const r = hypot(px,py), phaseNoise = sin(i*17.3 + j*37.18)*sin(i*47.1-j*6.7);
          points.push({
            x,y,u,px: px+w*.5, py: py+h*.5,
            edge: smooth((1-abs(x))/.22)*smooth((1-abs(y))/.26),
            dx: r ? px/r : 0, dy: r ? py/r : 0,
            arrival: max(0,r/far+.037*phaseNoise), phaseNoise,
            a: hypot(u+aspect*.394,y+.105),
            b: hypot(u-aspect*.36,y-.085),
            c: hypot(u+aspect*.03,y-.52),
          });
        }
      }
      paint();
    }
    function paint() {
      ctx.clearRect(0,0,w,h);
      if (!alive || !w || phase === 'done') return;
      head.fill(-1);
      const [cloud,rings,helix] = weights;
      const t = time, front = 1.46*(1 - (1 - elapsed)**1.38) - .095;
      const frequency = min(6.8, max(3.9, aspect*2.87));
      let i = 0;
      for(let col = 0; col < cols; ++col) {
        const x = points[i].x, q = x * frequency;
        const s = sin(q - t*.88), z = cos(q - t*.88);
        const wave = sin(q*.79+t*.67), shift = cos(q*.45-t*.56);
        const hue = .47+.32*sin(q*.52 - .62*t);
        const bridge = .34 + .28*(1+cos(q*3.7-t*2.12));
        for(let row = 0; row < rows; ++row, ++i) {
          const p = points[i], y = p.y;
          let lum = 0, tint = 0;
          if(cloud > 0) {
            // Curl the second band through the first one. The lattice stays still.
            const a = y + .31*wave + .14*sin(q*.46 - y*3.04 - .72*t);
            const b = q*.59 + .94*sin(3.7*a + shift - t*.65);
            const v = a + .195*cos(1.54*b - t*.64) + .085*sin(6.2*a - b + t*.92);
            const mist = .5+.5*sin(6.42*v + .88*cos(1.53*b + 1.25*t) + shift);
            const curl = .5+.5*cos(11.8*v - 2*b + t*.75);
            const band = exp(-2.72*v*v)*(.29+.58*mist*mist+.21*curl);
            const veil = exp(-12*(a+.28*shift)**2)*(.54-.19*mist);
            lum += cloud*(band + veil*(1-band));
            tint += cloud*(hue+.27*cos(3*v + b*.67 + t*.4));
          }
          if(rings > 0) {
            const a = cos(12.9*p.a - t*2.18), b = cos(12.9*p.b - t*2.18 - .94);
            const c = cos(10.6*p.c - t*1.42);
            const left = exp(-.78*p.a*p.a), right = exp(-.78*p.b*p.b);
            const interference = (.5+.25*(a+b));
            const envelope = exp(-1.02*y*y-.8*x*x);
            lum += rings*(.54*(left*(1+a)+right*(1+b))+.78*envelope*interference*interference+.10*(1+c)*envelope);
            tint += rings*(.5+.29*(right-left)+.155*c+.13*sin(2*p.b-t));
          }
          if(helix > 0) {
            const arch = s*.48, d1 = y-arch, d2 = y+arch;
            const strandA = exp(-100*d1*d1)*(.81+.25*z);
            const strandB = exp(-100*d2*d2)*(.81-.25*z);
            const weave = smooth((abs(arch)-abs(y))/.11);
            lum += helix*(strandA+strandB + weave*bridge*.62+.055*exp(-3*y*y));
            tint += helix*(.47+.48*(strandB-strandA)+.16*s);
          }
          let px = p.px, py = p.py, level = p.edge * (.038 + lum);
          if(phase === 'out') {
            const r = front - p.arrival;
            if (r >= .31) continue;
            if (r > -.095) {
              const flare = exp(-r*r*278), fade = smooth(r/.31);
              level = (level + (.17+.43*lum)*flare*p.edge)*(1-fade);
              tint += .26*flare;
              const thrust = pitch*(.9*flare + fade*(4 + 2.3*p.phaseNoise));
              const drift = pitch*fade*(p.phaseNoise*2.6+.6);
              px += p.dx*thrust - p.dy*drift;
              py += p.dy*thrust + p.dx*drift;
            }
          }
          if (level < .022) continue;
          const bucket = round(clamp(level)*23)+24*round(clamp(tint)*13);
          X[i] = px; Y[i] = py; next[i] = head[bucket]; head[bucket] = i;
        }
      }
      for(let k = 0; k < head.length; ++k) {
        if (head[k] === -1) continue;
        const r = pitch*palette[k].size;
        ctx.beginPath();
        for(let j = head[k]; j !== -1; j = next[j]) {
          ctx.moveTo(X[j]+r,Y[j]); ctx.arc(X[j],Y[j],r,0,PI*2);
        }
        ctx.fillStyle = palette[k].ink; ctx.fill();
      }
    }
    function stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0; last = null;
    }
    function finish() {
      if(!settle) return;
      const resolve = settle;
      pending = settle = null;
      resolve();
    }
    function sync() {
      if (!alive) return;
      if (phase === 'out' && (reduced || !visible || document.hidden || elapsed >= 1)) {
        phase = 'done'; elapsed = 1; finish();
      }
      if (phase === 'done' || reduced || paused || document.hidden || !visible) {
        stop(); paint(); return;
      }
      if(!frame) frame = requestAnimationFrame(tick);
    }
    function morph(amount) {
      mixTime = clamp(amount);
      const ease = smooth(mixTime);
      for(let i=0; i<3; ++i) weights[i] = from[i] + (+(i===goal)-from[i])*ease;
    }
    function tick(now) {
      frame = 0;
      if(!alive) return;
      const dt = last == null ? 0 : min(.1, (now-last)/1000)*speed;
      last = now; time += dt;
      if (mixTime < 1) morph(mixTime + dt/.48);
      if (phase === 'out') elapsed = min(1, elapsed + dt/1.2);
      if (elapsed < 1) paint();
      sync();
    }
    const observer = new ResizeObserver(layout);
    observer.observe(canvas);
    const view = new IntersectionObserver(entries => {
      visible = entries[entries.length-1].isIntersecting;
      sync();
    });
    view.observe(canvas);
    window.addEventListener('resize',layout);
    document.addEventListener('visibilitychange',sync);
    layout(); sync();
    return {
      setPattern(name) {
        if(!alive || goal === index(name)) return;
        from = weights.slice(); goal = index(name);
        morph(paused || reduced ? 1 : 0); sync();
      },
      setReduced(value) { reduced = !!value; if(reduced) morph(1); sync(); },
      setSpeed(value) { if(Number.isFinite(value)) speed = max(.1, min(8,value)); },
      setPaused(value) { paused = !!value; sync(); },
      reveal() {
        if (!alive || phase === 'done') return Promise.resolve();
        if (pending) return pending;
        phase = 'out'; elapsed = 0;
        const outcome = pending = new Promise(resolve => {settle = resolve;});
        sync(); return outcome;
      },
      restart() {
        if(!alive) return;
        finish(); phase = 'waiting'; elapsed = 0; time = 0; last = null;
        morph(1); paint(); sync();
      },
      destroy() {
        if(!alive) return;
        alive = false; stop(); finish();
        observer.disconnect(); view.disconnect();
        window.removeEventListener('resize',layout);
        document.removeEventListener('visibilitychange',sync);
        ctx.clearRect(0,0,w,h);
        points = [];
      },
    };
  };
})();

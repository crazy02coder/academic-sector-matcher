'use strict';
/* Waiting scenes. Each operation has its own picture: people gather around a topic, university columns rise, a topic splits
   into three beams, sources feed a portrait, terms are woven into the map of Türkiye. The globe scene of the firm search lives in app.js. */
(() => {
  const AKA = '#6f8dff', SAN = '#f2b34c', LINK = '#35d6bf', PAPER = '#dfe8ff';
  const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), ease = t => 1 - (1 - clamp(t)) ** 3, mix = (a, b, t) => a + (b - a) * t;
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rnd = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${clamp(a)})`; };

  /** Canvas loop that ends by itself when its element leaves the page. With reduced motion one still frame is drawn. */
  function loop(canvas, draw, still = 4) {
    const ctx = canvas.getContext('2d'); let W = 0, H = 0, alive = true, seen = false; const t0 = performance.now();
    const size = () => { const r = canvas.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height; canvas.width = W * d; canvas.height = H * d; ctx.setTransform(d, 0, 0, d, 0, 0); if (calm() && W) { ctx.clearRect(0, 0, W, H); draw(ctx, W, H, still); } };
    const ro = new ResizeObserver(size); ro.observe(canvas);
    const frame = now => {
      if (canvas.isConnected) seen = true;
      if (!alive || seen && !canvas.isConnected) { ro.disconnect(); return; }
      if (W) { ctx.clearRect(0, 0, W, H); draw(ctx, W, H, Math.max(0, (now - t0) / 1000)); }
      requestAnimationFrame(frame);
    };
    if (!calm()) requestAnimationFrame(frame);
    return {stop() { alive = false; }};
  }
  function stage(box, cls, title, text) {
    box.innerHTML = `<div class="scene ${cls}" role="status"><canvas aria-hidden="true"></canvas><div class="scene-cap"><strong>${esc(title)}</strong><span data-cap>${esc(text)}</span></div></div>`;
    return box.querySelector('canvas');
  }
  const dot = (c, x, y, r, fill) => { c.fillStyle = fill; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
  const line = (c, x1, y1, x2, y2, s, w = 1) => { c.strokeStyle = s; c.lineWidth = w; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
  const person = (c, x, y, s, fill) => { dot(c, x, y - s * .55, s * .42, fill); c.beginPath(); c.arc(x, y + s * .55, s * .72, Math.PI, 0); c.closePath(); c.fill(); };
  const box = (c, x, y, w, h, r, fill) => { c.fillStyle = fill; c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };

  /* People drift in the dark; the ones whose work touches the topic light up and are tied to the centre. */
  function people(host, title, text, terms = []) {
    const r = rnd(41), P = Array.from({length: 70}, () => ({x: r(), y: r(), s: 5 + r() * 6, p: r() * TAU, hit: r() < .24, at: 1 + r() * 6}));
    return loop(stage(host, 'sc-people', title, text), (c, W, H, t) => {
      const cx = W / 2, cy = H * .46;
      P.forEach(p => {
        const x = (p.x + Math.sin(t * .25 + p.p) * .015) * W, y = (p.y * .86 + Math.cos(t * .3 + p.p) * .02) * H + 8;
        const on = p.hit ? clamp((t % 9 - p.at) / .6) * clamp((8.6 - t % 9) / .5) : 0;
        if (on) {
          const g = c.createLinearGradient(cx, cy, x, y); g.addColorStop(0, rgba(LINK, .9 * on)); g.addColorStop(1, rgba(AKA, .5 * on)); line(c, cx, cy, mix(cx, x, ease(on)), mix(cy, y, ease(on)), g, 1.4);
        }
        person(c, x, y, p.s * (1 + on * .5), on ? rgba(AKA, .35 + on * .65) : 'rgba(160,180,230,.2)');
      });
      const pulse = 1 + Math.sin(t * 2.4) * .05; box(c, cx - 17 * pulse, cy - 17 * pulse, 34 * pulse, 34 * pulse, 9, SAN);
      c.fillStyle = '#0a1530'; for (const [dx, dy] of [[-8, -8], [2, -8], [-8, 2], [2, 2]]) c.fillRect(cx + dx, cy + dy, 6, 6);
      labels(c, terms, cx, cy, Math.min(W, H) * .33, t);
    });
  }
  function labels(c, terms, cx, cy, R, t) {
    if (!terms.length) return;
    c.font = '600 12px Inter,sans-serif'; c.textAlign = 'center';
    terms.slice(0, 6).forEach((w, i, a) => { const g = t * .18 + i * TAU / a.length; c.fillStyle = rgba(PAPER, .55 + .4 * Math.sin(t * 1.6 + i)); c.fillText(w, cx + Math.cos(g) * R * 2.1, cy + Math.sin(g) * R * .95 + 4); });
  }

  /* University facades rise one after the other while a light passes over them. */
  function unis(host, title, text) {
    const r = rnd(9), U = Array.from({length: 13}, (_, i) => ({i, h: .3 + r() * .42, n: 3 + Math.floor(r() * 3)}));
    return loop(stage(host, 'sc-unis', title, text), (c, W, H, t) => {
      const base = H * .82, w = W / (U.length + 1.5), beam = ((t * .22) % 1.3 - .15) * W;
      line(c, 0, base + 1, W, base + 1, rgba(AKA, .35), 1.5);
      U.forEach(u => {
        const x = w * (u.i + .95), up = ease((t - u.i * .12) / .9), h = H * u.h * up, near = clamp(1 - Math.abs(x + w * .35 - beam) / (w * 1.6)), a = .3 + near * .7, bw = w * .74, top = base - h;
        c.fillStyle = rgba(near > .55 ? LINK : AKA, a); c.beginPath(); c.moveTo(x, top); c.lineTo(x + bw / 2, top - bw * .3); c.lineTo(x + bw, top); c.closePath(); c.fill();
        c.fillRect(x, top + 3, bw, 4); c.fillRect(x - 2, base - 5, bw + 4, 5);
        const cw = bw / (u.n * 2 - 1); for (let k = 0; k < u.n; k++) c.fillRect(x + k * 2 * cw, top + 10, cw, Math.max(0, h - 18));
      });
      const g = c.createLinearGradient(beam - 60, 0, beam + 60, 0); g.addColorStop(0, 'rgba(53,214,191,0)'); g.addColorStop(.5, 'rgba(53,214,191,.16)'); g.addColorStop(1, 'rgba(53,214,191,0)'); c.fillStyle = g; c.fillRect(beam - 60, 0, 120, base);
    });
  }

  /* One topic enters a prism; three beams leave it: firms, academics, universities. */
  function prism(host, title, text) {
    return loop(stage(host, 'sc-prism', title, text), (c, W, H, t) => {
      const cx = W * .42, cy = H * .47, s = Math.min(W, H) * .2, out = [[SAN, -.36], [LINK, 0], [AKA, .36]];
      const inn = ease(t / .7); line(c, 0, cy + 24, mix(0, cx - s * .3, inn), mix(cy + 24, cy + 4, inn), rgba('#ffffff', .85), 3);
      out.forEach(([col, k], i) => {
        const p = ease((t - .8 - i * .12) / .9), ex = W * .97, ey = cy + k * H; if (p <= 0) return;
        const g = c.createLinearGradient(cx, cy, ex, ey); g.addColorStop(0, rgba(col, .95)); g.addColorStop(1, rgba(col, .12)); line(c, cx + s * .25, cy, mix(cx, ex, p), mix(cy, ey, p), g, 5);
        for (let n = 0; n < 6; n++) { const q = (t * .32 + n / 6 + i * .11) % 1; if (q < p) dot(c, mix(cx + s * .25, ex, q), mix(cy, ey, q), 3.4 - q * 1.6, col); }
      });
      c.beginPath(); c.moveTo(cx, cy - s); c.lineTo(cx + s * .95, cy + s * .72); c.lineTo(cx - s * .95, cy + s * .72); c.closePath(); c.fillStyle = 'rgba(140,165,255,.16)'; c.fill(); c.strokeStyle = rgba(PAPER, .8); c.lineWidth = 1.6; c.stroke();
    });
  }

  /* Three pieces circle each other and lock into a triangle: the team. */
  function trio(host, title, text) {
    const names = ['Firma', 'Akademisyen', 'Üniversite'], cols = [SAN, LINK, AKA];
    return loop(stage(host, 'sc-trio', title, text), (c, W, H, t) => {
      const cy = H * .46, q = t % 5, lockd = ease((q - 1.8) / .9), R = Math.min(W, H) * mix(.42, .27, lockd), turn = -Math.PI / 2 + (1 - lockd) * (q * 1.9 + .6);
      const P = names.map((_, i) => [W / 2 + Math.cos(turn + i * TAU / 3) * R * (1 + (1 - lockd) * .5), cy + Math.sin(turn + i * TAU / 3) * R]);
      P.forEach((a, i) => { const b = P[(i + 1) % 3], k = ease((q - 2.4 - i * .18) / .5); if (k) line(c, a[0], a[1], mix(a[0], b[0], k), mix(a[1], b[1], k), rgba('#ffffff', .75), 2); });
      P.forEach(([x, y], i) => { dot(c, x, y, 26, rgba(cols[i], .2)); dot(c, x, y, 17, cols[i]); c.font = '650 12px Inter,sans-serif'; c.textAlign = 'center'; c.fillStyle = rgba(PAPER, .95); c.fillText(names[i], x, y + 42); });
      const flash = clamp(1 - Math.abs(q - 3.2) / .5); if (flash) { c.strokeStyle = rgba(LINK, flash); c.lineWidth = 2; c.beginPath(); c.arc(W / 2, cy, R * (1.1 + (1 - flash) * .5), 0, TAU); c.stroke(); }
    });
  }

  /* The windows of a faculty building light up as its staff list is read. */
  function campus(host, title, text) {
    const r = rnd(77), on = Array.from({length: 120}, () => r() * 7);
    return loop(stage(host, 'sc-campus', title, text), (c, W, H, t) => {
      const cols = 20, rows = 6, bw = Math.min(W * .76, 720), x0 = (W - bw) / 2, y0 = H * .16, cw = bw / cols, ch = H * .56 / rows, q = t % 9;
      c.fillStyle = 'rgba(111,141,255,.1)'; c.fillRect(x0 - 12, y0 - 12, bw + 24, ch * rows + 26); line(c, x0 - 12, y0 - 12, x0 + bw + 12, y0 - 12, rgba(AKA, .8), 3);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const k = clamp((q - on[j * cols + i]) / .35) * clamp((9 - q) / .6), x = x0 + i * cw + cw * .2, y = y0 + j * ch + ch * .18;
        c.fillStyle = k ? rgba(SAN, .18 + k * .72) : 'rgba(150,175,235,.13)'; c.fillRect(x, y, cw * .6, ch * .62);
        if (k > .6 && (i * 7 + j * 3) % 4 === 0) person(c, x + cw * .3, y + ch * .4, Math.min(cw, ch) * .19, 'rgba(10,21,48,.8)');
      }
    });
  }

  /* Pages of the open web pass under a reading light; found facts are pinned beside them. */
  function dossier(host, title, text) {
    const r = rnd(5), L = Array.from({length: 40}, () => .35 + r() * .6);
    return loop(stage(host, 'sc-dossier', title, text), (c, W, H, t) => {
      const pw = Math.min(150, W * .2), ph = H * .62, y = H * .1, gap = pw + 22, off = (t * 46) % gap, mid = W / 2;
      for (let i = -1; i < W / gap + 2; i++) {
        const x = i * gap - off, id = i + Math.floor(t * 46 / gap), lit = clamp(1 - Math.abs(x + pw / 2 - mid) / (pw * .7));
        box(c, x, y - lit * 8, pw, ph, 8, `rgba(223,232,255,${.1 + lit * .85})`);
        for (let k = 0; k < 7; k++) { const w = L[Math.abs(id * 7 + k) % 40] * (pw - 28), hot = lit > .5 && (id + k) % 4 === 0; c.fillStyle = hot ? rgba(SAN, .95) : lit ? `rgba(36,70,216,${.15 + lit * .3})` : 'rgba(223,232,255,.18)'; c.fillRect(x + 14, y - lit * 8 + 20 + k * (ph - 34) / 7, w, hot ? 8 : 5); }
      }
      const sy = y + (Math.sin(t * 2.2) * .5 + .5) * ph; line(c, mid - pw * .7, sy, mid + pw * .7, sy, rgba(LINK, .95), 2);
    });
  }

  /* Sources stand on both sides of the portrait. A line of the real log makes its own source send papers. */
  const SRC = [['YÖK', /yök|akademik\.yok|kadro/i], ['OpenAlex', /openalex/i], ['Crossref', /crossref|doi/i], ['ORCID', /orcid/i], ['Google Akademik', /scholar|akademik profil|google/i], ['TR Dizin', /tr ?dizin/i], ['OpenAIRE', /openaire/i], ['Tez Merkezi', /tez/i], ['EPO', /epo|patent/i], ['Ortak depo', /git|paylaş|yerel|önbellek/i]];
  function harvest(host, name) {
    const canvas = stage(host, 'sc-harvest', name, 'Kaynaklar okunuyor'), cap = host.querySelector('[data-cap]'), heat = SRC.map(() => -9), papers = [];
    const mono = name.split(/\s+/).slice(0, 2).map(w => w[0]).join('').toLocaleUpperCase('tr'); let seen = 0, now = 0;
    const at = (i, W, H) => { const left = i % 2 === 0, k = Math.floor(i / 2); return [left ? W * .15 : W * .85, H * (.12 + k * .165), left]; };
    const run = loop(canvas, (c, W, H, t) => {
      now = t; const cx = W / 2, cy = H * .45;
      SRC.forEach(([n], i) => {
        const [x, y, left] = at(i, W, H), hot = clamp(1 - (t - heat[i]) / 3);
        c.strokeStyle = rgba(hot ? LINK : AKA, .16 + hot * .6); c.lineWidth = 1 + hot; c.beginPath(); c.moveTo(x, y); c.bezierCurveTo(mix(x, cx, .5), y, mix(x, cx, .5), cy, cx, cy); c.stroke();
        dot(c, x, y, 5 + hot * 4, heat[i] > 0 ? LINK : rgba(AKA, .55)); c.font = '600 12px Inter,sans-serif'; c.textAlign = left ? 'right' : 'left'; c.fillStyle = heat[i] > 0 ? '#fff' : 'rgba(200,214,255,.7)'; c.fillText(n, x + (left ? -14 : 14), y + 4);
      });
      for (let k = papers.length - 1; k >= 0; k--) { const p = papers[k], q = (t - p.at) / 1.3; if (q > 1) { papers.splice(k, 1); continue; } if (q < 0) continue; const [x, y] = at(p.i, W, H), u = 1 - q, mx = mix(x, cx, .5), X = u ** 3 * x + 3 * u * u * q * mx + 3 * u * q * q * mx + q ** 3 * cx, Y = u ** 3 * y + 3 * u * u * q * y + 3 * u * q * q * cy + q ** 3 * cy; box(c, X - 7, Y - 9, 14, 18, 2, rgba(PAPER, .95)); c.fillStyle = 'rgba(36,70,216,.6)'; for (let l = 0; l < 3; l++) c.fillRect(X - 4, Y - 5 + l * 4, 8, 1.6); }
      const R = 38; dot(c, cx, cy, R + 8 + Math.sin(t * 3) * 2, 'rgba(53,214,191,.16)'); dot(c, cx, cy, R, '#2446d8'); c.font = '750 24px Inter,sans-serif'; c.textAlign = 'center'; c.fillStyle = '#fff'; c.fillText(mono, cx, cy + 9);
      c.strokeStyle = LINK; c.lineWidth = 3; c.lineCap = 'round'; c.beginPath(); c.arc(cx, cy, R + 8, -Math.PI / 2, -Math.PI / 2 + TAU * clamp(heat.filter(h => h > 0).length / SRC.length, .03)); c.stroke();
    });
    return {stop: run.stop, feed(events) {
      events.slice(seen).forEach((e, n) => { SRC.forEach(([, rx], i) => { if (rx.test(e.message || '')) { heat[i] = Math.max(now, .01) + n * .08; for (let k = 0; k < 4; k++) papers.push({i, at: now + n * .08 + k * .16}); } }); });
      seen = events.length; if (events.length) cap.textContent = events.at(-1).message;
    }};
  }

  /* Eşleştir: every term is a thread. Threads are woven while the sources answer, then the same points settle into the map. */
  function weave(host, terms, geo) {
    host.innerHTML = '<canvas aria-hidden="true"></canvas><div class="wv-head"><strong data-wv-title>Terimler dokunuyor</strong><span data-wv-sub>Yayınlar, kayıtlı profiller ve firma havuzu aynı anda okunuyor</span></div><div class="wv-notes"></div><p class="wv-skip" hidden>Sonuçlara geçmek için tıklayın</p>';
    host.classList.add('weave');
    const list = terms.length ? terms.slice(0, 8) : ['konu'], r = rnd(1234), cols = [AKA, SAN, LINK, '#b79bff', '#7fd0ff', '#ff9d8a', '#a8e06c', '#ffd98a'];
    const edge = []; geo.outline.forEach((p, i) => { const q = geo.outline[(i + 1) % geo.outline.length], n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) * 14); for (let k = 0; k < n; k++) edge.push([mix(p[0], q[0], k / n), mix(p[1], q[1], k / n), 1]); });
    const goal = [...edge, ...geo.dots.map(([lat, lon]) => [lon, lat, 0])], N = 1100, pts = Array.from({length: N}, (_, i) => ({row: i % list.length, u: r(), j: r(), g: goal[Math.floor(i * goal.length / N) % goal.length], d: r() * .7}));
    let lockAt = 0, points = [], now = 0;
    const run = loop(host.querySelector('canvas'), (c, W, H, t) => {
      now = t; const k = lockAt ? t - lockAt : 0, s = Math.min(W * .74 / 19.4, H * .6 / 8.6), X = lon => W * .46 + (lon - 35.4) * s, Y = lat => H * .53 - (lat - 39) * s * 1.28, L = list.length;
      const thread = (row, u) => { const y0 = H * (.5 + (row - (L - 1) / 2) * .085); return [W * (.06 + u * .88), y0 + Math.sin(u * 13 + t * 1.5 + row * Math.PI) * H * .043 * Math.sin(u * Math.PI)]; };
      const fade = lockAt ? clamp(1 - k / .8) : ease(t / .8);
      list.forEach((w, i) => {
        c.beginPath(); for (let u = 0; u <= 1.001; u += .02) { const [x, y] = thread(i, u); u ? c.lineTo(x, y) : c.moveTo(x, y); }
        c.strokeStyle = rgba(cols[i], .28 * fade); c.lineWidth = 9; c.stroke(); c.strokeStyle = rgba(cols[i], .8 * fade); c.lineWidth = 1.6; c.stroke();
        const u = (t * .09 + i * .37) % 1, [x, y] = thread(i, u); c.font = '650 15px Inter,sans-serif'; c.textAlign = 'center'; const tw = c.measureText(w).width; box(c, x - tw / 2 - 12, y - 15, tw + 24, 30, 15, rgba('#0a1530', .92 * fade)); c.strokeStyle = rgba(cols[i], fade); c.lineWidth = 1.4; c.stroke(); c.fillStyle = rgba('#ffffff', fade); c.fillText(w, x, y + 5);
      });
      pts.forEach(p => {
        const [x, y] = thread(p.row, (p.u + t * .05) % 1), q = lockAt ? ease((k - p.d) / 1.5) : 0, gx = X(p.g[0]), gy = Y(p.g[1]);
        dot(c, mix(x, gx, q), mix(y + (p.j - .5) * 24, gy, q) - Math.sin(q * Math.PI) * 60, p.g[2] && q > .5 ? 1.7 : 1.35, rgba(q > .9 && !p.g[2] ? '#8ea6ff' : cols[p.row], q > .9 && !p.g[2] ? .34 : .85));
      });
      if (!lockAt) return;
      const vis = points.map((pt, i) => ({pt, i, q: ease((k - 2 - i * .16) / .6), x: X(pt.lon), y: Y(pt.lat)}));
      vis.forEach((a, i) => vis.slice(i + 1, i + 3).forEach(b => { const q = Math.min(a.q, b.q); if (!q) return; const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - Math.hypot(a.x - b.x, a.y - b.y) * .25; c.strokeStyle = rgba(LINK, .5 * q); c.lineWidth = 1.6; c.setLineDash([7, 7]); c.lineDashOffset = -t * 26; c.beginPath(); c.moveTo(a.x, a.y); c.quadraticCurveTo(mx, my, b.x, b.y); c.stroke(); c.setLineDash([]); }));
      vis.forEach(a => { if (!a.q) return; const R = 5 + Math.sqrt(a.pt.count) * 2.2; dot(c, a.x, a.y, R * 1.9 * a.q, rgba(SAN, .18)); dot(c, a.x, a.y, R * a.q, SAN); c.font = '700 13px Inter,sans-serif'; c.textAlign = 'left'; c.fillStyle = rgba('#ffffff', a.q); c.fillText(`${a.pt.city} ${a.pt.count}`, a.x + R + 6, a.y + (a.i % 2 ? 14 : -4)); });
    }, 5);
    return {
      lock(pts2, summary, insights = []) {
        points = (pts2 || []).slice(0, 14); lockAt = now || .01;
        host.querySelector('[data-wv-title]').textContent = 'Eşleşenler haritada'; host.querySelector('[data-wv-sub]').innerHTML = summary; host.querySelector('.wv-skip').hidden = false;
        const box2 = host.querySelector('.wv-notes');
        insights.forEach((h, i) => setTimeout(() => { if (host.isConnected) box2.insertAdjacentHTML('beforeend', `<div>${h}</div>`); }, 1700 + i * 700));
        return new Promise(res => { const id = setTimeout(res, 3800 + insights.length * 700); host.onclick = () => { clearTimeout(id); res(); }; });
      },
      stop: run.stop,
    };
  }

  /* Open calls travel on a belt under a reading gate; the ones that carry the topic are stamped and lifted to the shelf. */
  function calls(host, title, text) {
    const names = ['TÜBİTAK', 'HAMLE', 'Horizon', 'TÜBİTAK', 'Horizon', 'HAMLE'], r = rnd(23), rows = Array.from({length: 30}, () => .4 + r() * .55);
    return loop(stage(host, 'sc-calls', title, text), (c, W, H, t) => {
      const w = clamp(W * .13, 84, 132), h = w * 1.26, gap = w * 1.42, belt = H * .66, gate = W * .5, off = t * 84, y0 = belt - h;
      line(c, 0, belt + 3, W, belt + 3, rgba(AKA, .5), 2); for (let x = -(off % 26); x < W; x += 26) line(c, x, belt + 9, x + 10, belt + 9, rgba(AKA, .35), 3);
      const first = Math.floor((off - W) / gap) - 1;
      for (let i = first; i < off / gap + 1; i++) {
        const x = off - i * gap - w; if (x < -w || x > W + w) continue;
        const k = ((i % 30) + 30) % 30, hit = k % 3 === 1, past = clamp((x + w / 2 - gate) / (W * .16)), lift = hit ? ease(past) * H * .13 : 0, y = y0 - lift, col = [SAN, LINK, AKA][k % 3];
        box(c, x, y, w, h, 9, hit && past ? '#ffffff' : `rgba(223,232,255,${past ? .3 : .82})`); box(c, x, y, w, 20, [9, 9, 0, 0], rgba(col, past && !hit ? .35 : 1));
        c.font = '700 10px Inter,sans-serif'; c.textAlign = 'left'; c.fillStyle = '#0a1530'; c.fillText(names[k % 6], x + 8, y + 14);
        for (let l = 0; l < 5; l++) { c.fillStyle = hit && past > .3 && l % 2 ? rgba(LINK, .9) : 'rgba(36,70,216,.24)'; c.fillRect(x + 9, y + 32 + l * (h - 50) / 5, (w - 18) * rows[(k * 5 + l) % 30], 5); }
        if (hit && past > .45) { const s = 1 + (1 - ease((past - .45) / .3)) * 1.4; c.save(); c.translate(x + w * .74, y + h * .78); c.rotate(-.24); c.scale(s, s); c.strokeStyle = '#0f9f8f'; c.lineWidth = 2.6; c.beginPath(); c.arc(0, 0, 17, 0, TAU); c.stroke(); c.beginPath(); c.moveTo(-7, 0); c.lineTo(-2, 6); c.lineTo(8, -6); c.stroke(); c.restore(); }
      }
      const g = c.createLinearGradient(gate - 34, 0, gate + 34, 0); g.addColorStop(0, rgba(LINK, 0)); g.addColorStop(.5, rgba(LINK, .34)); g.addColorStop(1, rgba(LINK, 0)); c.fillStyle = g; c.fillRect(gate - 34, y0 - 30, 68, h + 34);
      line(c, gate, y0 - 34, gate, belt, rgba(LINK, .9), 2); box(c, gate - 26, y0 - 46, 52, 14, 7, LINK);
    });
  }

  /* The institution in the middle; co-authors, project partners and firms arrive on three orbits and get tied to it. */
  function network(host, title, text) {
    const r = rnd(61), N = Array.from({length: 34}, (_, i) => ({o: i % 3, a: r() * TAU, at: .3 + r() * 5, s: 3.4 + r() * 5}));
    return loop(stage(host, 'sc-network', title, text), (c, W, H, t) => {
      const cx = W / 2, cy = H * .45, cols = [AKA, SAN, LINK], q = t % 10;
      [.5, .74, 1].forEach((k, i) => { c.strokeStyle = rgba(cols[i], .2); c.lineWidth = 1; c.beginPath(); c.ellipse(cx, cy, W * .4 * k, H * .37 * k, 0, 0, TAU); c.stroke(); });
      N.forEach(p => { const k = [.5, .74, 1][p.o], a = p.a + t * (.16 - p.o * .035), x = cx + Math.cos(a) * W * .4 * k, y = cy + Math.sin(a) * H * .37 * k, on = clamp((q - p.at) / .7) * clamp((9.6 - q) / .5);
        if (on) line(c, cx, cy, mix(cx, x, ease(on)), mix(cy, y, ease(on)), rgba(cols[p.o], .5 * on), 1.2); dot(c, x, y, p.s * (1 + on * .4), rgba(cols[p.o], .22 + on * .78)); if (p.o === 1 && on > .5) { c.fillStyle = 'rgba(10,21,48,.6)'; c.fillRect(x - 1.6, y - 1.6, 3.2, 3.2); } });
      dot(c, cx, cy, 30 + Math.sin(t * 2.4) * 2, 'rgba(255,255,255,.12)'); dot(c, cx, cy, 22, '#fff'); c.fillStyle = '#2446d8'; c.beginPath(); c.moveTo(cx - 12, cy - 4); c.lineTo(cx, cy - 12); c.lineTo(cx + 12, cy - 4); c.closePath(); c.fill(); for (let i = 0; i < 3; i++) c.fillRect(cx - 9 + i * 7.5, cy - 2, 3.4, 9); c.fillRect(cx - 12, cy + 8, 24, 3);
    });
  }

  /* Project folders in an archive: a drawer opens, folders rise, the matching ones light up. */
  function archive(host, title, text) {
    const r = rnd(88), F = Array.from({length: 26}, (_, i) => ({h: .62 + r() * .3, hit: r() < .32, at: .5 + i * .16 + r() * .4}));
    return loop(stage(host, 'sc-archive', title, text), (c, W, H, t) => {
      const w = Math.min(W * .82, 880), x0 = (W - w) / 2, base = H * .72, fw = w / F.length, q = t % 8;
      F.forEach((f, i) => { const up = ease((q - f.at) / .6) * clamp((7.7 - q) / .4), lit = f.hit ? clamp((q - f.at - .7) / .4) * clamp((7.7 - q) / .4) : 0, h = H * .46 * f.h, y = base - h * (.35 + up * .65) - lit * 20, x = x0 + i * fw;
        box(c, x + 2, y, fw - 4, h + 30, [5, 5, 0, 0], lit ? rgba(SAN, .35 + lit * .65) : `rgba(150,175,235,${.13 + up * .2})`); if (up > .2) { c.fillStyle = lit ? 'rgba(10,21,48,.55)' : 'rgba(223,232,255,.3)'; c.fillRect(x + fw * .3, y + 12, fw * .4, 4); c.fillRect(x + fw * .3, y + 21, fw * .4, 4); } });
      box(c, x0 - 14, base - 8, w + 28, H * .16, 8, '#1b2f63'); box(c, W / 2 - 34, base + H * .05, 68, 9, 4.5, rgba(PAPER, .6));
    });
  }

  /** Changes the line under a scene while it runs, so a wait tells what is being done. */
  function tell(host, lines, every = 1500) {
    let i = 0; const id = setInterval(() => { const cap = host.querySelector('.scene [data-cap]'); if (!host.isConnected || !cap) { clearInterval(id); return; } cap.classList.remove('swap'); void cap.offsetWidth; cap.textContent = lines[++i % lines.length]; cap.classList.add('swap'); }, every);
  }

  /** Two piers and a deck that is laid while the evidence is read. */
  const bridge = done => `<svg class="br-svg ${done ? 'done' : ''}" viewBox="0 0 360 120" aria-hidden="true"><path class="br-cable" pathLength="1" d="M10 70 L70 22 Q180 104 290 22 L350 70"/>${Array.from({length: 11}, (_, i) => { const x = 90 + i * 18, u = (x - 70) / 220, y = 22 * (1 - u) ** 2 + 2 * u * (1 - u) * 104 + 22 * u * u; return `<path class="br-rod" style="--n:${i}" d="M${x} ${y.toFixed(1)}V84"/>`; }).join('')}<path class="br-pier a" d="M70 16V112"/><path class="br-pier b" d="M290 16V112"/><path class="br-deck" pathLength="1" d="M4 84H356"/><circle class="br-car" r="4"/></svg>`;

  window.SCENES = {people, unis, prism, trio, campus, dossier, harvest, weave, bridge, calls, network, archive, tell, loop, calm, util: {dot, line, person, box, rgba, ease, clamp, mix, rnd, AKA, SAN, LINK, PAPER}};
})();

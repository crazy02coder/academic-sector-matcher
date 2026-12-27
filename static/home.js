'use strict';
/* Home page: a self-playing film of the whole idea, short films of the sections and two maps fed by the site's own records. */
(() => {
  const A = window.ASM, Sc = window.SCENES, {dot, line, person, box, rgba, ease, clamp, mix, rnd, AKA, SAN, LINK, PAPER} = Sc.util, {esc, $, $$} = A;
  const n = x => Number(x || 0).toLocaleString('tr');
  let DATA = null;

  /* ------------------------------------------------------------ projection shared by both maps */
  const KX = 1000 / 19.6, KY = KX * 1.287, px = lon => (lon - 25.5) * KX, py = lat => (42.35 - lat) * KY, MH = 6.75 * KY;
  /** Province areas: the part of the outline that is nearest to each province centre. */
  function areas() {
    const C = Object.entries(A.TR_XY).map(([city, [lat, lon]]) => ({city, x: px(lon), y: py(lat)}));
    C.forEach(c => {
      let P = [[-20, -20], [1020, -20], [1020, MH + 20], [-20, MH + 20]];
      C.forEach(o => {
        if (o === c || !P.length) return;
        const mx = (c.x + o.x) / 2, my = (c.y + o.y) / 2, nx = o.x - c.x, ny = o.y - c.y, side = p => (p[0] - mx) * nx + (p[1] - my) * ny, out = [];
        P.forEach((p, i) => { const q = P[(i + 1) % P.length], a = side(p), b = side(q); if (a <= 0) out.push(p); if (a < 0 && b > 0 || a > 0 && b < 0) { const t = a / (a - b); out.push([mix(p[0], q[0], t), mix(p[1], q[1], t)]); } });
        P = out;
      });
      c.d = 'M' + P.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L') + 'Z';
    });
    return C;
  }
  const outline = () => 'M' + A.GX_TR.map(([lon, lat]) => `${px(lon).toFixed(1)} ${py(lat).toFixed(1)}`).join('L') + 'Z';

  /* ------------------------------------------------------------ the film */
  const ACTS = [['İzler toplanır', 'Akademisyenin yayınları, projeleri ve patentleri açık kaynaklardan gelir.'], ['Konular ayıklanır', 'Metinden gerçekten ne üzerine çalıştığı çıkarılır.'],
    ['Firmalar taranır', 'Aynı konularda iş yapan firmalar illere göre aranır.'], ['Köprü kurulur', 'Ortak yayın, proje ve konular köprünün kanıtı olur.'], ['Görüşme başlar', 'Kanıtlardan proje fikri ve ilk görüşme metni yazılır.']];
  const LEN = 7;
  function film(host) {
    host.innerHTML = `<div class="film"><div class="film-screen"><canvas role="img" aria-label="Uygulamanın nasıl çalıştığını anlatan kendi kendine oynayan canlandırma"></canvas><button type="button" class="film-pause">Duraklat</button></div>
      <ol class="film-acts">${ACTS.map(([t, s]) => `<li><strong>${t}</strong><span>${s}</span><i></i></li>`).join('')}</ol></div>`;
    const canvas = $('canvas', host), ctx = canvas.getContext('2d'), acts = $$('.film-acts li', host), btn = $('.film-pause', host), r = rnd(23);
    const cards = Array.from({length: 26}, (_, i) => ({a: r() * 6.28, d: .55 + r() * .5, at: r() * 3.4, k: i % 5 === 0 ? 2 : i % 4 === 0 ? 1 : 0})), rows = Array.from({length: 9}, () => .5 + r() * .5), stars = Array.from({length: 60}, () => [r(), r(), r()]);
    const dots = A.TR_DOTS, cities = [[41.01, 28.98], [39.93, 32.86], [38.42, 27.14], [40.19, 29.06], [37.87, 32.48], [37.06, 37.38], [38.73, 35.48], [39.77, 30.52], [41, 39.72]];
    let W = 0, H = 0, t = 0, last = 0, playing = true, visible = false, act = -1;
    const size = () => { const b = canvas.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); W = b.width; H = b.height; canvas.width = W * d; canvas.height = H * d; ctx.setTransform(d, 0, 0, d, 0, 0); if (Sc.calm()) { t = LEN * 3 + 5; paint(); } };
    const pill = (c, x, y, text, col, a = 1) => { c.font = '650 14px Inter,sans-serif'; c.textAlign = 'center'; const w = c.measureText(text).width + 26; box(c, x - w / 2, y - 16, w, 32, 16, rgba(col, a)); c.fillStyle = rgba('#0a1530', a); c.fillText(text, x, y + 5); };
    const TOPICS = ['alüminyum döküm', 'gözenek analizi', 'süreç benzetimi'];
    const draw = [
      (c, q) => { // traces gather around a person
        const cx = W / 2, cy = H * .5, R = Math.min(W, H) * .62;
        cards.forEach(k => { const p = ease((q - k.at) / 1.6); if (!p) return; const d = mix(R * k.d * 1.5, 62 + k.d * 40, p), g = k.a + q * .22, x = cx + Math.cos(g) * d * 1.35, y = cy + Math.sin(g) * d * .85, col = [PAPER, SAN, LINK][k.k];
          line(c, x, y, cx, cy, rgba(col, .16 * p)); box(c, x - 13, y - 17, 26, 34, 4, rgba(col, .25 + p * .7)); c.fillStyle = 'rgba(10,21,48,.55)'; for (let i = 0; i < 4; i++) c.fillRect(x - 8, y - 11 + i * 6, 16 - (i % 2) * 5, 2); });
        dot(c, cx, cy, 52 + Math.sin(q * 2.5) * 2, 'rgba(111,141,255,.25)'); dot(c, cx, cy, 42, '#2446d8'); person(c, cx, cy + 4, 24, '#fff');
        c.font = '600 13px Inter,sans-serif'; c.textAlign = 'left'; [['yayın', PAPER], ['proje', LINK], ['patent', SAN]].forEach(([w, col], i) => { dot(c, 26 + i * 82, H - 30, 5, col); c.fillStyle = 'rgba(223,232,255,.85)'; c.fillText(w, 37 + i * 82, H - 25); });
      },
      (c, q) => { // topics leave the text
        const pw = Math.min(W * .4, 330), x = W * .08, y = H * .12, ph = H * .76; box(c, x, y, pw, ph, 12, 'rgba(223,232,255,.95)');
        const scan = clamp(q / 4.2); rows.forEach((w, i) => { const yy = y + 28 + i * (ph - 50) / 9, hot = [1, 4, 7].indexOf(i), on = hot >= 0 && scan > (i + 1) / 9.5; box(c, x + 24, yy, (pw - 48) * w, on ? 13 : 8, 4, on ? SAN : 'rgba(36,70,216,.22)');
          if (on) { const p = ease((q - (i + 1) / 9.5 * 4.2) / 1), tx = W * .74, ty = H * (.27 + hot * .23); c.strokeStyle = rgba(LINK, .6 * p); c.lineWidth = 1.5; c.beginPath(); c.moveTo(x + 24 + (pw - 48) * w, yy + 6); c.bezierCurveTo(W * .56, yy, W * .56, ty, mix(x + pw, tx - 80, p), ty); c.stroke(); pill(c, mix(x + pw * .8, tx, p), mix(yy, ty, p), TOPICS[hot], [LINK, SAN, '#a9bbff'][hot], p); } });
        const sy = y + scan * ph; if (scan < 1) { line(c, x - 8, sy, x + pw + 8, sy, LINK, 2.5); const g = c.createLinearGradient(0, sy - 40, 0, sy); g.addColorStop(0, 'rgba(53,214,191,0)'); g.addColorStop(1, 'rgba(53,214,191,.25)'); c.fillStyle = g; c.fillRect(x, sy - 40, pw, 40); }
      },
      (c, q) => { // the map answers
        const s = Math.min(W * .86 / 1000, H * .8 / MH), ox = (W - 1000 * s) / 2, oy = (H - MH * s) / 2, X = lo => ox + px(lo) * s, Y = la => oy + py(la) * s, o = [X(32.86), Y(39.93)], wave = q * W * .16;
        dots.forEach(([la, lo]) => { const x = X(lo), y = Y(la), d = Math.hypot(x - o[0], y - o[1]), k = clamp(1 - Math.abs(d - wave) / 46), done = d < wave ? .22 : 0; dot(c, x, y, 1.5 + k * 1.8, rgba(k > .1 ? LINK : AKA, .22 + done + k * .7)); });
        cities.forEach(([la, lo], i) => { const x = X(lo), y = Y(la), d = Math.hypot(x - o[0], y - o[1]), k = ease((wave - d) / 60); if (!k) return; const h = 12 + (i * 37 % 26); c.fillStyle = rgba(SAN, k); c.fillRect(x - 9, y - h * k, 18, h * k); c.fillStyle = 'rgba(10,21,48,.65)'; for (let f = 6; f < h * k - 4; f += 7) { c.fillRect(x - 5, y - f, 3, 3); c.fillRect(x + 2, y - f, 3, 3); } });
        dot(c, o[0], o[1], 9, '#fff'); dot(c, o[0], o[1], 5, '#2446d8');
      },
      (c, q) => { // evidence becomes the deck
        const y = H * .62, l = W * .2, r2 = W * .8, top = H * .2, k = ease(q / 1.2);
        const cable = u => (1 - u) ** 2 * top + 2 * u * (1 - u) * (y + 20) + u * u * top, wave = Array.from({length: 40}, (_, i) => i / 39);
        c.strokeStyle = rgba(AKA, .3); c.lineWidth = 1.5; for (let j = 0; j < 4; j++) { c.beginPath(); wave.forEach((u, i) => { const yy = H * .84 + j * 13 + Math.sin(u * 20 + q * 1.6 + j) * 3; i ? c.lineTo(u * W, yy) : c.moveTo(0, yy); }); c.stroke(); }
        [[l, AKA], [r2, SAN]].forEach(([x, col]) => { c.fillStyle = col; c.fillRect(x - 7, mix(H * .86, top - 14, k), 14, (H * .86 - top + 14) * k); });
        const kc = ease((q - 1) / 1.1); c.strokeStyle = PAPER; c.lineWidth = 2.2; c.beginPath(); wave.filter(u => u <= kc).forEach((u, i) => { const x = mix(l, r2, u), yy = cable(u); i ? c.lineTo(x, yy) : c.moveTo(x, yy); }); c.stroke();
        const W3 = ['ortak yayın', 'ortak proje', 'aynı konu']; W3.forEach((w, i) => { const p = ease((q - 1.9 - i * .7) / .6); if (!p) return; const x1 = mix(l, r2, i / 3) + 7, w1 = (r2 - l) / 3 - 7; box(c, x1, mix(y - 120, y - 13, p), w1, 26, 5, rgba(LINK, p)); c.font = `650 ${W < 560 ? 10 : 13}px Inter,sans-serif`; c.textAlign = 'center'; c.fillStyle = rgba('#0a1530', p); c.fillText(w, x1 + w1 / 2, mix(y - 120, y - 13, p) + 17); for (let j = 1; j < 5; j++) { const u = (i + j / 5) / 3, x = mix(l, r2, u); line(c, x, cable(u), x, mix(cable(u), y - 13, p), rgba(PAPER, .5)); } });
        [[l, 'Üniversite', AKA, -1], [r2, 'Firma', SAN, 1]].forEach(([x, w, col, d]) => { c.fillStyle = rgba(col, .8 * k); d < 0 ? c.fillRect(0, y - 13, l, 26) : c.fillRect(r2, y - 13, W - r2, 26); c.font = '700 14px Inter,sans-serif'; c.textAlign = 'center'; c.fillStyle = rgba('#ffffff', k); c.fillText(w, x + d * W * .1, y - 26); });
        const go = clamp((q - 4.4) / 2); if (go) { const x = mix(l - 60, W / 2 - 22, ease(go)), x2 = mix(r2 + 60, W / 2 + 22, ease(go)); person(c, x, y - 28, 15, '#fff'); person(c, x2, y - 28, 15, '#ffe2b0'); }
      },
      (c, q) => { // the proposal is written and sent
        const out = ease((q - 5) / 1.4), pw = Math.min(W * .46, 360), ph = H * .74, x = W / 2 - pw / 2 + out * W * .1, y = H * .13 - out * H * .08; c.save(); c.globalAlpha = 1 - out * .9; c.translate(x + pw / 2, y + ph / 2); c.rotate(out * .18); c.scale(1 - out * .55, 1 - out * .55); c.translate(-pw / 2, -ph / 2);
        box(c, 0, 0, pw, ph, 12, '#fff'); box(c, 24, 24, pw * .55 * ease(q / .8), 14, 5, '#2446d8');
        for (let i = 0; i < 8; i++) { const p = ease((q - .7 - i * .36) / .5), w = pw - 48 - (i * 53 % 90); box(c, 24, 56 + i * (ph - 120) / 8, w * p, 8, 4, i % 3 === 2 ? 'rgba(15,159,143,.55)' : 'rgba(51,68,92,.28)'); }
        const st = ease((q - 3.6) / .5); if (st) { c.strokeStyle = rgba('#0f9f8f', st); c.lineWidth = 3; c.beginPath(); c.arc(pw - 54, ph - 46, 22 * (2 - st), 0, 6.3); c.stroke(); c.beginPath(); c.moveTo(pw - 64, ph - 46); c.lineTo(pw - 56, ph - 38); c.lineTo(pw - 43, ph - 55); c.stroke(); } c.restore();
        if (out) { const X = mix(W * .55, W * 1.05, out), Y = mix(H * .5, H * .02, out ** .8); c.fillStyle = '#fff'; c.beginPath(); c.moveTo(X + 34, Y - 16); c.lineTo(X - 24, Y); c.lineTo(X - 6, Y + 8); c.lineTo(X, Y + 26); c.closePath(); c.fill(); c.strokeStyle = rgba(LINK, .6); c.setLineDash([6, 8]); c.beginPath(); c.moveTo(W * .5, H * .55); c.quadraticCurveTo(W * .7, H * .5, X - 20, Y + 10); c.stroke(); c.setLineDash([]); }
      },
    ];
    function paint() {
      ctx.clearRect(0, 0, W, H); stars.forEach(([x, y, k]) => dot(ctx, x * W, y * H, .6 + k, `rgba(170,190,255,${.12 + .25 * Math.abs(Math.sin(t * .6 + k * 9))})`));
      const i = Math.floor(t / LEN) % 5, q = t % LEN; ctx.save(); ctx.globalAlpha = Math.min(clamp(q / .45), Sc.calm() ? 1 : clamp((LEN - q) / .4)); draw[i](ctx, q); ctx.restore();
      if (i !== act) { act = i; acts.forEach((li, k) => { li.classList.toggle('on', k === i); }); }
      acts[i].style.setProperty('--p', q / LEN);
    }
    const frame = now => { if (!canvas.isConnected) { ro.disconnect(); io.disconnect(); return; } const dt = Math.min(.05, (now - last) / 1000); last = now; if (playing && visible && W) { t += dt; paint(); } requestAnimationFrame(frame); };
    const ro = new ResizeObserver(size); ro.observe(canvas); const io = new IntersectionObserver(e => { visible = e[0].isIntersecting; }, {threshold: .1}); io.observe(canvas);
    btn.onclick = () => { playing = !playing; btn.textContent = playing ? 'Duraklat' : 'Oynat'; };
    if (Sc.calm()) btn.hidden = true; else requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------ short films of the sections */
  const SHORTS = [
    ['firms', 'Firmaya hoca bul', 'Firmayı açın; işine uygun akademisyenler, kanıt yayınlarıyla gelir.', (c, W, H, t) => { const q = t % 5; box(c, W * .12, H * .3, 54, 54, 12, SAN); c.fillStyle = 'rgba(10,21,48,.7)'; for (const [x, y] of [[12, 12], [30, 12], [12, 30], [30, 30]]) c.fillRect(W * .12 + x, H * .3 + y, 11, 11); for (let i = 0; i < 4; i++) { const p = ease((q - .4 - i * .45) / .6), y = H * (.16 + i * .22), x = W * .72; if (p) line(c, W * .12 + 58, H * .3 + 27, mix(W * .12 + 58, x - 20, p), mix(H * .3 + 27, y, p), rgba(LINK, .8), 1.6); person(c, x, y, 11 + p * 3, p ? '#a9bbff' : 'rgba(169,187,255,.25)'); box(c, x + 22, y - 6, 58 * p, 5, 2, 'rgba(223,232,255,.8)'); box(c, x + 22, y + 4, 38 * p, 4, 2, 'rgba(223,232,255,.4)'); } }],
    ['unis', 'Bölümün bütün hocaları', 'Üniversiteyi, sonra bölümü seçin; YÖK Akademik kadrosu eksiksiz listelenir.', (c, W, H, t) => { const q = t % 6; for (let j = 0; j < 4; j++) for (let i = 0; i < 9; i++) { const p = ease((q - (i + j * 2) * .16) / .4), x = W * .13 + i * W * .092, y = H * .2 + j * H * .2; person(c, x, y, 9, p ? rgba(['#a9bbff', LINK, SAN][(i + j) % 3], .3 + p * .7) : 'rgba(169,187,255,.16)'); } }],
    ['topic', 'Konudan ekip kur', 'Konuyu yazın; firma, hoca ve üniversite üçlüsü birlikte önerilsin.', (c, W, H, t) => { const q = t % 5, k = ease((q - .8) / 1.4), P = [[-1, .6, SAN], [1, .6, AKA], [0, -.8, LINK]].map(([x, y, col]) => [W / 2 + x * mix(W * .36, 46, k), H / 2 + y * mix(H * .36, 36, k), col]); P.forEach((a, i) => { const b = P[(i + 1) % 3], e = ease((q - 2 - i * .2) / .4); if (e) line(c, a[0], a[1], mix(a[0], b[0], e), mix(a[1], b[1], e), '#fff', 2); }); P.forEach(([x, y, col]) => { dot(c, x, y, 21, rgba(col, .25)); dot(c, x, y, 13, col); }); }],
    ['match', 'Çağrıya kim uyar?', 'Çağrı metnini ya da sorunu yapıştırın; uyan hoca ve firmalar yan yana gelsin.', (c, W, H, t) => { const q = t % 5; box(c, W * .08, H * .16, W * .26, H * .66, 6, 'rgba(223,232,255,.9)'); for (let i = 0; i < 6; i++) box(c, W * .11, H * .25 + i * H * .09, W * (.13 + (i * 7 % 5) * .015), 5, 2, i % 2 ? SAN : 'rgba(36,70,216,.3)'); for (let i = 0; i < 3; i++) { const p = ease((q - .6 - i * .5) / .7), y = H * (.27 + i * .23); if (!p) continue; line(c, W * .35, H * .48, mix(W * .35, W * .56, p), mix(H * .48, y, p), rgba(LINK, .8), 1.5); person(c, W * .61, y, 10, rgba('#a9bbff', p)); line(c, W * .67, y, mix(W * .67, W * .82, p), y, rgba(LINK, p), 3); box(c, W * .84, y - 10, 20, 20, 5, rgba(SAN, p)); } }],
  ];

  /* ------------------------------------------------------------ map 1: provinces */
  function provinceMap(host, d) {
    const by = Object.fromEntries(d.cities.map(c => [c.city, c])), C = areas(); let key = 'firms', sel = null;
    host.innerHTML = `<div class="pm-head"><div><h2>İl il firma ve üniversiteler</h2><p>Bir ile basın; oradaki firmaları, üniversiteleri ve kurduğu bağları görün.</p></div>
      <div class="seg" role="group" aria-label="Haritada gösterilen"><button type="button" data-k="firms" class="on" aria-pressed="true">Firma</button><button type="button" data-k="universities" aria-pressed="false">Üniversite</button></div></div>
      <div class="pm-body"><div class="pm-map"><svg viewBox="0 0 1000 ${MH.toFixed(0)}" role="group" aria-label="Türkiye il haritası"><defs><clipPath id="tr-clip"><path d="${outline()}"/></clipPath></defs><path class="pm-shadow" d="${outline()}" transform="translate(0 9)"/>
        <g clip-path="url(#tr-clip)">${C.map(c => `<path class="pm-c" d="${c.d}" data-c="${esc(c.city)}" tabindex="0" role="button"/>`).join('')}</g><path class="pm-line" d="${outline()}"/><g class="pm-links"></g><g class="pm-names">${C.filter(c => (by[c.city]?.firms || 0) > 90).map(c => `<text x="${c.x.toFixed(0)}" y="${c.y.toFixed(0)}">${esc(c.city)}</text>`).join('')}</g></svg><div class="pm-tip" hidden></div>
        <div class="pm-scale"><span>az</span><i></i><span>çok</span></div></div><aside class="pm-side" aria-live="polite"></aside></div><p class="hint">İl alanları il merkezlerine göre yaklaşık çizilmiştir, resmî idari sınır değildir.</p>`;
    const max = k => Math.max(1, ...d.cities.map(c => c[k])), at = Object.fromEntries(C.map(c => [c.city, c])), tip = $('.pm-tip', host);
    const paint = () => { const m = Math.log(1 + max(key)); $$('.pm-c', host).forEach(p => { const v = by[p.dataset.c]?.[key] || 0; p.style.setProperty('--v', v ? (.1 + .9 * Math.log(1 + v) / m).toFixed(3) : 0); p.setAttribute('aria-label', `${p.dataset.c}: ${n(by[p.dataset.c]?.firms)} firma, ${n(by[p.dataset.c]?.universities)} üniversite`); }); };
    const side = () => {
      const box2 = $('.pm-side', host), ties = sel ? d.links.filter(l => l.a === sel || l.b === sel).slice(0, 6).map(l => ({city: l.a === sel ? l.b : l.a, count: l.count})) : [];
      $('.pm-links', host).innerHTML = sel ? ties.filter(t => at[t.city]).map(t => { const a = at[sel], b = at[t.city]; return `<path pathLength="1" d="M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${(a.y + b.y) / 2 - Math.hypot(a.x - b.x, a.y - b.y) * .3} ${b.x} ${b.y}"/><circle cx="${b.x}" cy="${b.y}" r="4"/>`; }).join('') : '';
      if (!sel) { const top = [...d.cities].sort((a, b) => b[key] - a[key]).slice(0, 8); box2.innerHTML = `<h3>${key === 'firms' ? 'En çok firma' : 'En çok üniversite'}</h3><ol class="pm-top">${top.map(c => `<li><button type="button" data-pick="${esc(c.city)}"><span>${esc(c.city)}</span><i style="--w:${(100 * c[key] / top[0][key]).toFixed(1)}%"></i><b>${n(c[key])}</b></button></li>`).join('')}</ol>`; }
      else { const c = by[sel] || {firms: 0, universities: 0}; box2.innerHTML = `<h3>${esc(sel)}</h3><div class="pm-nums"><button type="button" data-open="firms"><b>${n(c.firms)}</b><span>firmayı aç</span></button><button type="button" data-open="unis"><b>${n(c.universities)}</b><span>üniversiteyi aç</span></button></div>
        <h4>AB projelerinde birlikte çalıştığı iller</h4>${ties.length ? `<ul class="pm-ties">${ties.map(t => `<li><span>${esc(t.city)}</span><b>${n(t.count)}</b></li>`).join('')}</ul>` : '<p class="muted">Kayıtlı ortak proje yok.</p>'}<button type="button" class="link-btn" data-all>Bütün illere dön</button>`; }
      $$('[data-pick]', box2).forEach(b => b.onclick = () => pick(b.dataset.pick)); const all = $('[data-all]', box2); if (all) all.onclick = () => pick(null);
      $$('[data-open]', box2).forEach(b => b.onclick = () => A.setMode(b.dataset.open, {city: sel}));
    };
    const pick = c => { sel = c; $$('.pm-c', host).forEach(p => p.classList.toggle('on', p.dataset.c === sel)); side(); };
    $$('.pm-c', host).forEach(p => { p.onclick = () => pick(sel === p.dataset.c ? null : p.dataset.c); p.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onclick(); } };
      p.onpointermove = e => { const b = $('.pm-map', host).getBoundingClientRect(), c = by[p.dataset.c]; tip.hidden = false; tip.innerHTML = `<b>${esc(p.dataset.c)}</b>${n(c?.firms)} firma, ${n(c?.universities)} üniversite`; tip.style.transform = `translate(${Math.min(e.clientX - b.left + 14, b.width - 190)}px,${e.clientY - b.top - 54}px)`; }; p.onpointerleave = () => { tip.hidden = true; }; });
    $$('.seg button', host).forEach(b => b.onclick = () => { key = b.dataset.k; $$('.seg button', host).forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); paint(); side(); });
    paint(); side();
  }

  /* ------------------------------------------------------------ map 2: real joint projects as light */
  function linkMap(host, d) {
    const at = c => A.TR_XY[c] && [px(A.TR_XY[c][1]), py(A.TR_XY[c][0])], L = d.links.filter(l => at(l.a) && at(l.b)).slice(0, 110), max = Math.max(1, ...L.map(l => l.count)), sum = {};
    L.forEach(l => { sum[l.a] = (sum[l.a] || 0) + l.count; sum[l.b] = (sum[l.b] || 0) + l.count; }); const big = Math.max(1, ...Object.values(sum));
    host.innerHTML = `<div class="lm-text"><h2>Üniversitelerle firmalar arasında kurulmuş bağlar</h2><p>Her ışık, bir üniversite ile başka ildeki bir firmanın aynı AB projesinde yer aldığı gerçek bir kayıttır (CORDIS).</p><p class="lm-now" aria-hidden="true"></p></div><canvas role="img" aria-label="İller arasındaki ortak AB projelerini gösteren ışıklı harita"></canvas>`;
    const now = $('.lm-now', host); let shown = -1;
    Sc.loop($('canvas', host), (c, W, H, t) => {
      const s = Math.min(W / 1000, H / MH) * .96, ox = (W - 1000 * s) / 2, oy = (H - MH * s) / 2, X = v => ox + v * s, Y = v => oy + v * s, f = Math.floor(t / 2.6) % Math.min(14, L.length || 1);
      A.TR_DOTS.forEach(([la, lo]) => dot(c, X(px(lo)), Y(py(la)), 1.1, 'rgba(130,155,230,.3)'));
      L.forEach((l, i) => { const a = at(l.a), b = at(l.b), hot = i === f, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2 - Math.hypot(a[0] - b[0], a[1] - b[1]) * .32, k = Math.sqrt(l.count / max); c.strokeStyle = hot ? rgba(SAN, .95) : rgba(AKA, .1 + k * .4); c.lineWidth = hot ? 2.6 : .7 + k * 1.8; c.beginPath(); c.moveTo(X(a[0]), Y(a[1])); c.quadraticCurveTo(X(mx), Y(my), X(b[0]), Y(b[1])); c.stroke();
        const q = (t * (.14 + (i % 5) * .02) + i * .173) % 1, u = 1 - q; dot(c, X(u * u * a[0] + 2 * u * q * mx + q * q * b[0]), Y(u * u * a[1] + 2 * u * q * my + q * q * b[1]), hot ? 3.4 : 1.7, hot ? '#fff' : rgba(LINK, .9)); });
      c.font = '650 12px Inter,sans-serif'; c.textAlign = 'center'; Object.entries(sum).forEach(([city, v]) => { const p = at(city), r = 2.5 + 9 * Math.sqrt(v / big); dot(c, X(p[0]), Y(p[1]), r * 2, rgba(LINK, .12)); dot(c, X(p[0]), Y(p[1]), r, LINK); if (r > 5.2) { c.fillStyle = '#fff'; c.fillText(city, X(p[0]), Y(p[1]) - r - 6); } });
      if (f !== shown && L[f]) { shown = f; now.innerHTML = `<b>${esc(L[f].a)} ve ${esc(L[f].b)}</b> ${n(L[f].count)} ortak proje kaydı`; }
    });
  }

  A.screens.home = async () => {
    const my = A.now(), host = $('#content');
    host.innerHTML = `<div class="home"><section class="h-hero"><div class="h-copy"><h1>Doğru hocayı doğru firmayla aynı masaya oturtun</h1><p>Yayınlar, projeler ve patentler firmaların yaptığı işle karşılaştırılır. Her öneri neden çıktığını kanıtıyla gösterir.</p>
        <form class="h-search" role="search"><label class="sr" for="h-q">Konu, sorun ya da teknoloji</label><input id="h-q" type="search" maxlength="300" placeholder="Bir konu yazın, örneğin alüminyum döküm"><button class="primary" type="submit">Konuyu ara</button></form><div class="h-nums"></div></div><div class="h-film"></div></section>
      <section class="h-shorts">${SHORTS.map(([m, t, s]) => `<button type="button" class="short" data-go="mode:${m}"><canvas aria-hidden="true"></canvas><strong>${t}</strong><span>${s}</span></button>`).join('')}</section>
      <section class="pm"></section><section class="lm"></section></div>`;
    $('.h-search', host).onsubmit = e => { e.preventDefault(); const q = $('#h-q').value.trim(); A.setMode('topic', {q}); };
    film($('.h-film', host)); $$('.short canvas', host).forEach((c, i) => Sc.loop(c, SHORTS[i][3], 4.4));
    try { DATA = DATA || await A.api('/api/home'); } catch (err) { if (A.live(my)) $('.pm', host).innerHTML = A.empty('!', 'Harita verisi okunamadı', esc(err.message)); return; }
    if (!A.live(my)) return;
    $('.h-nums', host).innerHTML = [[DATA.firms, 'firma'], [DATA.universities, 'üniversite'], [DATA.people, 'incelenmiş akademisyen'], [DATA.projects, 'AB projesi']].map(([v, l]) => `<div><b>${n(v)}</b><span>${l}</span></div>`).join('');
    provinceMap($('.pm', host), DATA); if (DATA.links.length) linkMap($('.lm', host), DATA); else $('.lm', host).remove();
  };
})();

'use strict';
/* 3D province map of the home page. Turkey is laid with hexagonal columns; every column belongs to the nearest province centre and
   rises with that province's number of firms or universities. It can be turned, tilted, zoomed and clicked. It draws only when something moves. */
(() => {
  const A = window.ASM, {esc, $, $$} = A, n = x => Number(x || 0).toLocaleString('tr');
  const P = s => s.split(';').map(x => x.trim().split(',').map(Number));
  // Land outline as lon,lat. It only decides where a column stands, it is not an official border.
  const THRACE = P('26.05,40.73;26.33,40.95;26.35,41.25;26.63,41.35;26.55,41.62;26.35,41.71;26.6,41.93;27,42.08;27.35,42.07;27.55,41.93;28.03,41.98;28.1,41.63;28.6,41.36;29.1,41.23;29.04,41.05;28.95,41;28.6,40.98;28.2,41.07;27.95,40.97;27.5,40.97;27.3,40.72;26.95,40.55;26.7,40.42;26.4,40.2;26.2,40.07;26.25,40.3;26.75,40.58;26.1,40.6');
  const ANATOLIA = P('29.15,41.22;29.6,41.17;30.3,41.2;30.95,41.08;31.4,41.3;31.8,41.47;32.35,41.75;33,42;33.75,42;34.6,41.97;34.95,42.1;35.2,41.95;35.5,41.65;36,41.72;36.4,41.28;36.8,41.35;37.1,41.15;37.88,41;38.4,40.93;39.1,41.07;39.73,41.01;40.5,41.04;41.1,41.25;41.53,41.52;42,41.5;42.5,41.44;42.85,41.57;43.2,41.28;43.45,41.12;43.75,40.74;43.6,40.45;43.65,40.1;44.3,40.02;44.78,39.7;44.4,39.4;44.05,39.35;44.4,38.9;44.3,38.4;44.5,38.1;44.25,37.9;44.6,37.75;44.8,37.25;44.3,36.97;43.9,37.2;43.2,37.35;42.35,37.12;41.2,37.07;40.2,36.9;39.2,36.67;38.2,36.9;37.4,36.65;36.65,36.83;36.55,36.5;36.68,36.2;36.4,36;36.15,35.82;35.95,35.95;35.78,36.3;36.2,36.6;36.05,36.9;35.6,36.57;35,36.7;34.6,36.78;34.05,36.3;33.7,36.15;32.85,36.02;32.35,36.15;32,36.53;31.3,36.82;30.7,36.88;30.55,36.55;30.4,36.22;29.7,36.13;29.2,36.3;29.05,36.65;28.4,36.75;28.25,36.65;28,36.55;27.4,36.7;28.1,36.9;28.3,37.03;27.4,37;27.25,37.15;27.4,37.4;27.2,37.6;27.2,37.95;26.7,38.1;26.35,38.25;26.4,38.65;26.75,38.4;27.1,38.45;26.8,38.7;26.9,38.95;26.7,39.25;26.95,39.55;26.1,39.47;26.15,39.9;26.35,40.1;26.75,40.4;27.3,40.42;27.75,40.5;28,40.4;28.9,40.38;29.1,40.42;28.85,40.55;28.95,40.65;29.5,40.72;29.9,40.74;29.35,40.8;29.02,41');
  const inside = (x, y, R) => { let on = false; for (let i = 0, j = R.length - 1; i < R.length; j = i++) if (R[i][1] > y !== R[j][1] > y && x < (R[j][0] - R[i][0]) * (y - R[i][1]) / (R[j][1] - R[i][1]) + R[i][0]) on = !on; return on; };
  const HEX = 8.2, RAMP = {firms: ['#f7ead2', '#f2b34c', '#c5640f'], universities: ['#dfe7ff', '#7f98ff', '#1f3fc4']}, NONE = '#e3e9f3', SEL = '#0f9f8f';

  /** Columns in map units: x to the east, y to the south, and the province each one belongs to. */
  function tiles() {
    const {px, py, MH} = A.proj, lon = x => x / px(26.5) + 25.5, lat = y => 42.35 - y / py(41.35);
    const C = Object.entries(A.TR_XY).map(([city, [la, lo]]) => ({city, x: px(lo), y: py(la)})), out = [], dx = HEX * Math.sqrt(3), dy = HEX * 1.5, must = new Set();
    const cell = (c, r) => [c * dx + (r & 1 ? dx / 2 : 0), r * dy], rows = Math.ceil(MH / dy) + 2, cols = Math.ceil(1000 / dx) + 2;
    C.forEach(c => { let best = 1e9, key = ''; const r0 = Math.round(c.y / dy); for (let r = r0 - 1; r <= r0 + 1; r++) for (let k = Math.floor(c.x / dx) - 1; k <= c.x / dx + 1; k++) { const [x, y] = cell(k, r), d = Math.hypot(x - c.x, y - c.y); if (d < best) { best = d; key = k + ':' + r; } } must.add(key); });
    for (let r = -1; r < rows; r++) for (let k = -1; k < cols; k++) {
      const [x, y] = cell(k, r), lo = lon(x), la = lat(y);
      if (!must.has(k + ':' + r) && !inside(lo, la, ANATOLIA) && !inside(lo, la, THRACE)) continue;
      let near = C[0], best = 1e9; C.forEach(c => { const d = (c.x - x) ** 2 + (c.y - y) ** 2; if (d < best) { best = d; near = c; } });
      out.push({x, y, city: near.city});
    }
    return {T: out, C};
  }

  A.map3d = (host, d) => {
    const by = Object.fromEntries(d.cities.map(c => [c.city, c])), names = Object.keys(A.TR_XY).sort((a, b) => a.localeCompare(b, 'tr')); let key = 'firms', sel = null, view = null;
    const ico = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
    host.innerHTML = `<div class="pm-head"><div><h2>İl il firma ve üniversiteler</h2><p>Haritayı sürükleyip çevirin, bir ile basın; oradaki firmalar, üniversiteler ve kurduğu bağlar açılsın.</p></div>
        <div class="pm-tools"><div class="seg" role="group" aria-label="Haritada gösterilen"><button type="button" data-k="firms" class="on" aria-pressed="true">Firma</button><button type="button" data-k="universities" aria-pressed="false">Üniversite</button></div>
          <select class="pm-pick" aria-label="İl seç"><option value="">İl seçin</option>${names.map(c => `<option>${esc(c)}</option>`).join('')}</select></div></div>
      <div class="m3"><div class="m3-stage"><canvas role="img" aria-label="Türkiye'nin üç boyutlu il haritası. İller yandaki listeden de seçilebilir."></canvas><div class="m3-names"></div><div class="m3-wait"><i></i>Harita kuruluyor</div>
          <div class="m3-zoom"><button type="button" data-z="in" aria-label="Yakınlaştır">${ico('<path d="M12 6v12M6 12h12"/>')}</button><button type="button" data-z="out" aria-label="Uzaklaştır">${ico('<path d="M6 12h12"/>')}</button><button type="button" data-z="home" aria-label="İlk görünüme dön">${ico('<path d="M5 11a7 7 0 1 1 1.6 5M5 6v5h5"/>')}</button></div>
          <div class="m3-scale"><span>az</span><i></i><span>çok</span></div></div><aside class="pm-side" aria-live="polite"></aside></div>
      <p class="hint">Sütunlar il merkezlerine göre dağıtılmıştır, resmî idari sınır değildir. Yükseklik ve renk sayıyla birlikte artar.</p>`;
    const ties = () => sel ? d.links.filter(l => l.a === sel || l.b === sel).slice(0, 8).map(l => ({city: l.a === sel ? l.b : l.a, count: l.count})) : [], pickEl = $('.pm-pick', host);
    const side = () => {
      const el = $('.pm-side', host), T = ties(); el.dataset.k = key;
      if (!sel) { const top = [...d.cities].sort((a, b) => b[key] - a[key]).slice(0, 8); el.innerHTML = `<h3>${key === 'firms' ? 'En çok firma' : 'En çok üniversite'}</h3><ol class="pm-top">${top.map(c => `<li><button type="button" data-pick="${esc(c.city)}"><span>${esc(c.city)}</span><i style="--w:${(100 * c[key] / (top[0][key] || 1)).toFixed(1)}%"></i><b>${n(c[key])}</b></button></li>`).join('')}</ol>`; }
      else { const c = by[sel] || {firms: 0, universities: 0}; el.innerHTML = `<button type="button" class="link-btn m3-back" data-all>Bütün iller</button><h3>${esc(sel)}</h3><div class="pm-nums"><button type="button" data-open="firms"${c.firms ? '' : ' disabled'}><b>${n(c.firms)}</b><span>firmayı aç</span></button><button type="button" data-open="unis"${c.universities ? '' : ' disabled'}><b>${n(c.universities)}</b><span>üniversiteyi aç</span></button></div>
        <h4>AB projelerinde birlikte çalıştığı iller</h4>${T.length ? `<ul class="pm-ties">${T.map(t => `<li><button type="button" data-pick="${esc(t.city)}"><span>${esc(t.city)}</span><b>${n(t.count)}</b></button></li>`).join('')}</ul>` : '<p class="muted">Kayıtlı ortak proje yok.</p>'}`; }
      $$('[data-pick]', el).forEach(b => b.onclick = () => pick(b.dataset.pick)); $$('[data-open]', el).forEach(b => b.onclick = () => A.setMode(b.dataset.open, {city: sel}));
      const all = $('[data-all]', el); if (all) all.onclick = () => pick(null);
    };
    const pick = c => { sel = c === sel ? null : c; pickEl.value = sel || ''; side(); view?.select(); };
    pickEl.onchange = () => { const c = pickEl.value || null; if (c !== sel) { sel = null; pick(c); } };
    const scale = () => $('.m3-scale i', host).style.background = `linear-gradient(90deg,${RAMP[key].join(',')})`;
    $$('.seg button', host).forEach(b => b.onclick = () => { key = b.dataset.k; $$('.seg button', host).forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); scale(); side(); view?.values(); });
    scale(); side();
    // three.js is fetched only when the map is about to be seen
    const near = new IntersectionObserver(async e => {
      if (!e.some(x => x.isIntersecting)) return; near.disconnect();
      try { const T3 = await import('/static/vendor/three.module.min.js'); if (host.isConnected) view = scene(T3, host, d, by, () => ({key, sel, ties: ties()}), pick); $('.m3-wait', host)?.remove(); }
      catch (err) { console.error(err); const w = $('.m3-wait', host); if (w) { w.classList.add('off'); w.textContent = 'Bu tarayıcıda 3B çizim açılamadı. İlleri listeden seçebilirsiniz.'; } $('.m3-zoom', host).hidden = true; }
    }, {rootMargin: '500px'}); near.observe(host);
  };

  function scene(T3, host, d, by, state, pick) {
    const canvas = $('canvas', host), stageEl = $('.m3-stage', host), labelsEl = $('.m3-names', host), sideEl = $('.pm-side', host), calm = A.calmMotion(), {MH} = A.proj, {T, C} = tiles(), U = 100;
    const gl = new T3.WebGLRenderer({canvas, antialias: true, alpha: true, powerPreference: 'high-performance'}); gl.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    gl.shadowMap.enabled = true; gl.shadowMap.type = T3.PCFSoftShadowMap; gl.shadowMap.autoUpdate = false;
    const world = new T3.Scene(), cam = new T3.PerspectiveCamera(30, 1, .1, 100), at = new T3.Vector3(0, .1, .12), wx = x => (x - 500) / U, wz = y => (y - MH / 2) / U;
    world.add(new T3.HemisphereLight('#ffffff', '#b9c6e6', 1.55)); const sun = new T3.DirectionalLight('#fff6e6', 2.1); sun.position.set(-4.5, 7.5, 3.4); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .02; sun.shadow.radius = 5;
    Object.assign(sun.shadow.camera, {left: -6.4, right: 6.4, top: 5, bottom: -5, near: 1, far: 20}); world.add(sun);
    const floor = new T3.Mesh(new T3.PlaneGeometry(40, 30), new T3.ShadowMaterial({opacity: .17})); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; world.add(floor);
    const geo = new T3.CylinderGeometry(HEX * .95 / U, HEX * .97 / U, 1, 6); geo.translate(0, .5, 0); const mat = new T3.MeshStandardMaterial({roughness: .62, metalness: .02, flatShading: true}), mesh = new T3.InstancedMesh(geo, mat, T.length);
    mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; world.add(mesh);
    const M = new T3.Matrix4(), col = new T3.Color(), num = T.length, h = new Float32Array(num).fill(.02), goal = new Float32Array(num), rgb = new Float32Array(num * 3), want = new Float32Array(num * 3), delay = new Float32Array(num), centre = Object.fromEntries(C.map(c => [c.city, c])), ank = centre.Ankara, links = new T3.Group(); world.add(links);
    mesh.instanceColor = new T3.InstancedBufferAttribute(rgb, 3); T.forEach((t, i) => { col.set(NONE).toArray(rgb, i * 3); delay[i] = calm ? 0 : Math.hypot(t.x - ank.x, t.y - ank.y) / 430; });
    let hover = null, az = calm ? 0 : -.42, pol = calm ? .82 : 1.12, zoom = 1, goAz = 0, goPol = .82, goZoom = 1, W = 0, H = 0, seen = false, running = false, born = 0, last = 0, moving = true, top = {}, travel = [], dead = false;
    const share = v => { const {key} = state(), m = Math.log(1 + Math.max(1, ...d.cities.map(c => c[key]))); return v ? Math.log(1 + v) / m : 0; };
    const ramp = (key, s) => { const [a, b, c] = RAMP[key]; return s < .5 ? col.set(a).lerp(new T3.Color(b), s * 2) : col.set(b).lerp(new T3.Color(c), s * 2 - 1); };
    const values = () => {
      const {key, sel} = state(), rise = {};
      C.forEach(({city}) => { const s = share(by[city]?.[key]); top[city] = .07 + s ** 1.7 * .95 + (city === sel ? .16 : 0) + (city === hover && city !== sel ? .07 : 0); if (city === sel) col.set(SEL); else if (s) ramp(key, .06 + s ** 1.4 * .94); else col.set(NONE); if (city === hover && city !== sel) col.lerp(new T3.Color('#ffffff'), .28); rise[city] = col.toArray(); });
      T.forEach((t, i) => { goal[i] = top[t.city]; want.set(rise[t.city], i * 3); }); moving = true; wake();
    };
    const arcs = () => {
      links.children.slice().forEach(o => { o.geometry.dispose(); o.material.dispose(); links.remove(o); }); travel = [];
      const {sel, ties} = state(), a = centre[sel]; if (!a) return;
      const max = Math.max(1, ...ties.map(t => t.count));
      ties.forEach((t, i) => {
        const b = centre[t.city]; if (!b) return; const p1 = new T3.Vector3(wx(a.x), top[sel], wz(a.y)), p2 = new T3.Vector3(wx(b.x), top[t.city], wz(b.y)), mid = p1.clone().lerp(p2, .5); mid.y = Math.max(p1.y, p2.y) + .35 + p1.distanceTo(p2) * .32;
        const curve = new T3.QuadraticBezierCurve3(p1, mid, p2), tube = new T3.Mesh(new T3.TubeGeometry(curve, 44, .008 + .016 * Math.sqrt(t.count / max), 6), new T3.MeshBasicMaterial({color: SEL, transparent: true, opacity: .85}));
        const total = tube.geometry.index.count; if (!calm) tube.geometry.setDrawRange(0, 0); const bead = new T3.Mesh(new T3.SphereGeometry(.042, 14, 10), new T3.MeshBasicMaterial({color: '#ffffff'})); bead.visible = !calm; links.add(tube, bead); travel.push({curve, tube, bead, total, at: performance.now() + i * 70, off: i * .17});
      });
    };
    const size = () => {
      const r = stageEl.getBoundingClientRect(); W = r.width; H = r.height; if (!W || !H) return; gl.setSize(W, H, false);
      const over = getComputedStyle(sideEl).position === 'absolute' ? sideEl.offsetWidth + 24 : 0, tan = Math.tan(cam.fov * Math.PI / 360); cam.aspect = W / H; if (over) cam.setViewOffset(W, H, over / 2, 0, W, H); else cam.clearViewOffset();
      cam.userData.fit = Math.max(10.7 * W / (W - over) / (2 * tan * cam.aspect), 5.3 / (2 * tan)) + .5; cam.updateProjectionMatrix(); wake();
    };
    const v3 = new T3.Vector3(), tags = new Map();
    /** Names are placed one after the other; a name that would cover an earlier one is left out until there is room for it. */
    const names = () => {
      const {key, sel, ties} = state(), first = [sel, hover, ...ties.map(t => t.city)].filter(Boolean), rows = [...new Set([...first, ...[...d.cities].sort((a, b) => b[key] - a[key]).slice(0, 40).map(c => c.city)])].filter(c => centre[c]), used = [], live = new Set(), edge = getComputedStyle(sideEl).position === 'absolute' ? W - sideEl.offsetWidth - 20 : W;
      for (const city of rows) {
        const c = centre[city]; v3.set(wx(c.x), top[city] + .05, wz(c.y)).project(cam); const x = (v3.x + 1) * W / 2, y = (1 - v3.y) * H / 2, val = n(by[city]?.[key]), w = (city.length + val.length) * 7.3 + 32, b = [x - w / 2 - 4, y - 36, x + w / 2 + 4, y - 2], must = city === sel || city === hover;
        if (b[0] < 4 || b[2] > edge || b[1] < 4 || b[3] > H - 4) { if (!must) continue; }
        if (!must && (live.size >= 26 || used.some(u => b[0] < u[2] && b[2] > u[0] && b[1] < u[3] && b[3] > u[1]))) continue;
        used.push(b); live.add(city); let el = tags.get(city); if (!el) { el = document.createElement('button'); el.type = 'button'; el.tabIndex = -1; el.onclick = () => pick(city); labelsEl.append(el); tags.set(city, el); }
        if (el.dataset.t !== val) { el.dataset.t = val; el.innerHTML = `${esc(city)}<b>${val}</b>`; } el.className = city === sel ? 'sel' : must || first.includes(city) ? 'hot' : ''; el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
      }
      tags.forEach((el, city) => { if (!live.has(city)) { el.remove(); tags.delete(city); } });
    };
    const frame = now => {
      if (!canvas.isConnected) { end(); return; }
      const dt = Math.min(.05, (now - last) / 1000 || .016); last = now; born += dt; let busy = false; const k = calm ? 1 : 1 - Math.exp(-dt * 7);
      if (moving) {
        for (let i = 0; i < num; i++) {
          if (born < delay[i]) { busy = true; } else { const gap = goal[i] - h[i]; if (Math.abs(gap) > .0008) { h[i] += gap * k; busy = true; } else h[i] = goal[i]; for (let j = i * 3; j < i * 3 + 3; j++) rgb[j] += (want[j] - rgb[j]) * k; }
          M.makeScale(1, h[i], 1).setPosition(wx(T[i].x), 0, wz(T[i].y)); mesh.setMatrixAt(i, M);
        }
        mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = gl.shadowMap.needsUpdate = true; mesh.boundingSphere = null; moving = busy;
        if (!busy) { rgb.set(want); mesh.instanceColor.needsUpdate = true; }
      }
      const s = calm ? 1 : 1 - Math.exp(-dt * 5); if (Math.abs(goAz - az) + Math.abs(goPol - pol) + Math.abs(goZoom - zoom) > .0006) busy = true; az += (goAz - az) * s; pol += (goPol - pol) * s; zoom += (goZoom - zoom) * s;
      const dist = cam.userData.fit / zoom; cam.position.set(at.x + Math.sin(az) * Math.sin(pol) * dist, at.y + Math.cos(pol) * dist, at.z + Math.cos(az) * Math.sin(pol) * dist); cam.lookAt(at); cam.updateMatrixWorld();
      travel.forEach(l => { const p = Math.min(1, Math.max(0, (now - l.at) / 700)); if (!calm) { l.tube.geometry.setDrawRange(0, Math.floor(l.total * p / 3) * 3); l.bead.visible = p === 1; l.curve.getPoint((now / 2600 + l.off) % 1, l.bead.position); } });
      gl.render(world, cam); names();
      if (seen && (busy || travel.length && !calm)) requestAnimationFrame(frame); else running = false;
    };
    function wake() { if (running || !seen || dead || !W) return; running = true; last = performance.now(); requestAnimationFrame(frame); }
    function end() { if (dead) return; dead = true; running = false; ro.disconnect(); io.disconnect(); links.children.forEach(o => { o.geometry.dispose(); o.material.dispose(); }); [geo, mat, floor.geometry, floor.material, mesh].forEach(o => o.dispose()); gl.dispose(); gl.forceContextLoss(); }
    const ro = new ResizeObserver(size); ro.observe(stageEl); ro.observe(sideEl);
    const io = new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; if (!canvas.isConnected) end(); else wake(); }, {threshold: .02}); io.observe(canvas);
    // turning, tilting and picking with one pointer; a short press is a click
    const ray = new T3.Raycaster(), ptr = new T3.Vector2(); let drag = null;
    const hit = e => { const r = canvas.getBoundingClientRect(); ptr.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(ptr, cam); const o = ray.intersectObject(mesh)[0]; return o ? T[o.instanceId].city : null; };
    canvas.onpointerdown = e => { if (e.button) return; drag = {x: e.clientX, y: e.clientY, az: goAz, pol: goPol, moved: false}; };
    canvas.onpointermove = e => {
      if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!drag.moved && Math.hypot(dx, dy) < 5) return; if (!drag.moved) { drag.moved = true; canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); } goAz = Math.max(-1.1, Math.min(1.1, drag.az - dx * .005)); if (e.pointerType === 'mouse') goPol = Math.max(.12, Math.min(1.22, drag.pol - dy * .004)); wake(); return; }
      if (e.pointerType !== 'mouse') return; const c = hit(e); if (c !== hover) { hover = c; canvas.style.cursor = c ? 'pointer' : ''; values(); }
    };
    const up = e => { if (drag && !drag.moved && e.type === 'pointerup') { const c = hit(e); if (c) pick(c); } drag = null; canvas.classList.remove('drag'); };
    canvas.onpointerup = up; canvas.onpointercancel = up; canvas.onpointerleave = () => { if (hover && !drag) { hover = null; values(); } };
    $$('.m3-zoom button', host).forEach(b => b.onclick = () => { if (b.dataset.z === 'home') { goAz = 0; goPol = .82; goZoom = 1; } else goZoom = Math.max(.8, Math.min(2.2, goZoom * (b.dataset.z === 'in' ? 1.25 : .8))); wake(); });
    canvas.addEventListener('webglcontextlost', e => e.preventDefault()); canvas.addEventListener('webglcontextrestored', () => { moving = true; wake(); });
    seen = true; size(); values();
    return {values: () => { values(); arcs(); }, select: () => { values(); arcs(); wake(); }};
  }
})();

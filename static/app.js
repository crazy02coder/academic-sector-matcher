'use strict';
(() => {
  /* ------------------------------------------------------------ yardımcılar */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safe = u => { try { const x = new URL(u); return ['http:', 'https:'].includes(x.protocol) ? x.href : ''; } catch { return ''; } };
  const link = (u, label) => safe(u) ? `<a href="${esc(safe(u))}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>` : '';
  const host = u => { try { return new URL(/^https?:/.test(u) ? u : 'https://' + u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const pct = s => Math.round(100 * (1 - Math.exp(-(s || 0) / 3)));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let S = {token: '', cities: [], gemini: false, epo: false, firms: 0, universities: 0};
  const SOURCES = [['arge', 'Ar-Ge Merkezi'], ['tasarim', 'Tasarım Merkezi'], ['tskgv', 'TSKGV'], ['teknopark', 'Teknopark'], ['yonetim', 'Park yönetimi'], ['cordis', 'AB projesi (CORDIS)'], ['ozel', 'Elle eklenen']];
  const TIER_ICON = Object.assign(['◆', '★', '▲', '■', '●', '✎'], {user: '✚'});

  async function api(path, body) {
    if (!S.token) await session();
    const r = await fetch(path, body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Session-Token': S.token}, body: JSON.stringify(body)});
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : 'İstek tamamlanamadı.');
    return d;
  }
  async function session() {
    const d = await (await fetch('/api/session')).json();
    S = {...S, token: d.session_token, cities: d.cities, gemini: d.gemini, epo: d.epo, firms: d.firms, universities: d.universities};
    $('#top-status').innerHTML = `<span class="dot ${S.gemini ? 'on' : ''}"></span>Gemini <span class="dot ${S.epo ? 'on' : ''}"></span>EPO`;
  }

  /* ------------------------------------------------------------ toast */
  const ICON = {success: '✓', error: '!', info: 'i', warn: '△'};
  function toast(type, title, msg = '', ms = 4200) {
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.innerHTML = `<span class="t-icon">${ICON[type]}</span><div><strong>${esc(title)}</strong>${msg ? `<p>${esc(msg)}</p>` : ''}</div><button type="button" aria-label="Kapat">×</button><i style="animation-duration:${ms}ms"></i>`;
    $('#toasts').appendChild(t);
    const close = () => { t.classList.add('out'); setTimeout(() => t.remove(), 300); };
    t.querySelector('button').onclick = close;
    setTimeout(close, ms);
  }

  /* ------------------------------------------------------------ logolar */
  const initials = n => (String(n || '?').replace(/\b(prof|doç|dr|öğr|gör|üyesi|arş|a\.ş|ltd|şti|anonim|şirketi)\.?\b/gi, '')
    .split(/\s+/).filter(w => /^[\p{L}\d]/u.test(w)).slice(0, 2).map(w => w[0]).join('') || '?').toLocaleUpperCase('tr');
  const hue = n => [...String(n)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  function logo(kind, e, size = '') {
    const name = e.name || '';
    const mono = `<span class="mono" style="--h:${hue(name)}">${esc(initials(name))}</span>`;
    let src = '';
    if (kind === 'university' && e.logo) src = e.logo;
    else if (kind === 'firm' && e.website && host(e.website)) src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host(e.website))}&sz=128`;
    return `<span class="logo ${kind} ${size}">${mono}${src ? `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.remove()" onload="if(this.naturalWidth<20)this.remove()">` : ''}</span>`;
  }
  const scoreBtn = (s, attrs) => `<button type="button" class="score" ${attrs} title="Benzerlik ölç"><span class="ring" style="--p:${pct(s)}"><b>${pct(s)}</b></span><span class="score-cta">Benzerlik<br>ölç</span></button>`;
  const chips = (arr, cls = '') => (arr || []).map(t => `<span class="chip ${cls}">${esc(t)}</span>`).join('');
  const citySelect = (id, value = '', all = 'Tüm iller') => `<label class="select"><span>İl</span><select id="${id}"><option value="">${all}</option>${S.cities.map(c => `<option ${c === value ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>`;
  const sourceChips = id => `<div class="src-chips" id="${id}">${SOURCES.map(([k, l]) => `<label><input type="checkbox" value="${k}" ${k !== 'yonetim' && k !== 'cordis' ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`;
  const ACAD_BASIS = [['patent', 'Patent'], ['article', 'Makale'], ['proceeding', 'Bildiri'], ['book', 'Kitap'], ['thesis', 'Tez'], ['interest', 'İlgi alanları']];
  const FIRM_FIELDS = [['area', 'Çalışma alanı'], ['project', 'Projeler'], ['about', 'Hakkımızda'], ['sector', 'Sektör']];
  /** Öneri temeli seçimi (varsayılan: hepsi). Boş seçim gönderilirse sunucu hepsini kullanır. */
  const basisChips = (id, title, opts, note = '') => `<div class="basis"><span class="basis-title">${title}</span><div class="src-chips basis-chips" id="${id}">${opts.map(([k, l]) => `<label><input type="checkbox" value="${k}" checked><span>${l}</span></label>`).join('')}</div>${note ? `<small class="muted">${note}</small>` : ''}</div>`;
  const fixedBasis = (title, label) => `<div class="basis"><span class="basis-title">${title}</span><div class="src-chips"><label><input type="checkbox" checked disabled><span>${label}</span></label></div></div>`;
  const picked = id => $$(`#${id} input:checked`).map(i => i.value).join(',');
  const basisQS = (b, f) => `${b ? `&basis=${picked(b)}` : ''}${f ? `&fields=${picked(f)}` : ''}`;
  const pickedSources = id => $$(`#${id} input:checked`).map(i => i.value).join(',');
  const skeleton = (n = 4) => `<div class="skel-list">${'<div class="skel"><i></i><div><b></b><b></b></div></div>'.repeat(n)}</div>`;
  const filterBox = (ph = 'Sonuçlarda ada göre ara…') => `<label class="res-filter"><span>⌕</span><input type="search" placeholder="${ph}" maxlength="80"><em></em></label>`;
  /** Sonuç kartlarını ada göre süzer; boş kalan grupları gizler, sayıları günceller. */
  function attachFilter(box) {
    const inp = $('.res-filter input', box); if (!inp) return;
    const fold = t => t.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
    inp.oninput = () => {
      const q = fold(inp.value.trim()); let shown = 0;
      $$('.card', box).forEach(c => { const ok = !q || fold(c.querySelector('h4').textContent).includes(q); c.hidden = !ok; if (ok) { shown++; c.style.animation = 'none'; c.style.opacity = 1; } });
      $$('.tier', box).forEach(t => { const n = $$('.card:not([hidden])', t).length; t.hidden = !n; const c = $('.count', t); if (c) c.textContent = n; });
      $('.res-filter em', box).textContent = q ? `${shown} sonuç` : '';
    };
  }
  const empty = (icon, title, text) => `<div class="empty"><span class="empty-icon">${icon}</span><h3>${esc(title)}</h3><p>${text}</p></div>`;

  /* ------------------------------------------------------------ patentler */
  const PAT = [];  // görüntüleyicide açılacak patentler (data-pat dizini)
  const patRef = p => { PAT.push(p); return PAT.length - 1; };
  const hasFull = p => (p.numbers || []).some(n => /^(EP|WO)/.test(n));
  function patentRow(p) {
    return `<article class="patent"><div class="patent-head"><span class="pat-year">${esc(p.year || '')}</span><h4><button type="button" class="pat-open" data-pat="${patRef(p)}" title="Özgün belgeyi aç">${esc(p.title)}</button></h4></div>
      ${p.title_en ? `<p class="muted small">${esc(p.title_en)}</p>` : ''}
      ${p.abstract || hasFull(p) ? `<details class="pat-text" data-pnums="${esc((p.numbers || []).join('|'))}"><summary>${hasFull(p) ? 'Özet ve açıklama' : 'Özet'}</summary>${p.abstract ? `<p>${esc(p.abstract)}</p>` : ''}${hasFull(p) ? '<div class="pat-desc"></div>' : ''}</details>` : ''}
      <dl><div><dt>Patentin sahibi</dt><dd>${esc((p.applicants || []).join(', ') || '—')}</dd></div>
      <div><dt>Buluş sahipleri</dt><dd>${esc((p.inventors || []).join(', ') || '—')}</dd></div>
      <div><dt>Yayın</dt><dd>${esc((p.numbers || []).join(' · '))}</dd></div></dl>
      <div class="patent-foot">${chips(p.ipc, 'ipc')}${(p.hit || []).length ? chips(p.hit, 'hit') : ''}${link(p.url, 'Espacenet')}</div></article>`;
  }
  function openDrawer(title, sub, html) {
    const d = $('#drawer');
    d.innerHTML = `<header><div><p class="eyebrow">${esc(sub)}</p><h2>${esc(title)}</h2></div><button type="button" class="icon-btn" aria-label="Kapat">×</button></header><div class="drawer-body">${html}</div>`;
    d.classList.add('open'); d.setAttribute('aria-hidden', 'false'); $('#drawer-back').hidden = false;
    d.querySelector('header button').onclick = closeDrawer;
  }
  function closeDrawer() { $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); $('#drawer-back').hidden = true; }
  $('#drawer-back').onclick = closeDrawer;
  function showPatents(title, pats) {
    const items = pats?.items || [], possible = pats?.possible || [];
    openDrawer(title, `${items.length} patent${possible.length ? ` · ${possible.length} olası` : ''}`,
      (items.length ? items.map(patentRow).join('') : '<p class="muted">EPO\'da patent bulunamadı.</p>') +
      (possible.length ? `<h3 class="drawer-sub">Yalnız adla eşleşen (kurum doğrulanmadı)</h3>${possible.map(patentRow).join('')}` : ''));
  }

  /* Patent görüntüleyici: künye, özet ve EPO'daki özgün belgenin taranmış sayfaları (academic-profile-poc ile aynı). */
  async function openPatent(x) {
    const pv = $('#pv'), nums = (x.numbers || []).map(n => 'n=' + encodeURIComponent(n)).join('&');
    pv.innerHTML = `<div class="pv-back"></div><div class="pv-modal" role="dialog" aria-modal="true"><button type="button" class="icon-btn pv-close" aria-label="Kapat">×</button>
      <p class="eyebrow">PATENT · ${esc(x.year || '')}</p><h2>${esc(x.title)}</h2>${x.title_en ? `<p class="muted">${esc(x.title_en)}</p>` : ''}
      <div class="chips">${(x.numbers || []).map(n => `<span class="chip ghost">${esc(n)}</span>`).join('')}${chips(x.ipc, 'ipc')}${link(x.url, 'Espacenet')}</div>
      <dl><div><dt>Patentin sahibi</dt><dd>${esc((x.applicants || []).join(', ') || '—')}</dd></div><div><dt>Buluş sahipleri</dt><dd>${esc((x.inventors || []).join(', ') || '—')}</dd></div></dl>
      ${x.abstract || x.text ? `<h3 class="pv-sub">Özet</h3><p class="pv-abs">${esc(x.abstract || x.text)}</p>` : ''}
      ${hasFull(x) ? `<details class="pat-text" data-pnums="${esc(x.numbers.join('|'))}"><summary>Açıklama (tam metin)</summary><div class="pat-desc"></div></details>` : ''}
      <h3 class="pv-sub">Özgün belge</h3><div id="pv-pages"><div class="progress-head"><span class="spinner"></span>Belge EPO'dan alınıyor…</div></div></div>`;
    pv.hidden = false;
    const close = () => { pv.hidden = true; pv.innerHTML = ''; };
    $('.pv-close', pv).onclick = close; $('.pv-back', pv).onclick = close;
    if (!nums) { $('#pv-pages').innerHTML = '<p class="muted">Yayın numarası yok.</p>'; return; }
    let d;
    try { d = await api('/api/patents/document?' + nums); } catch (err) { d = {pages: 0, error: err.message}; }
    const box = $('#pv-pages'); if (!box || pv.hidden) return;
    box.innerHTML = d.pages ? `<p class="muted small">${esc(d.source)} · ${d.pages} sayfa</p>${Array.from({length: d.pages}, (_, i) => `<img class="pv-page" loading="lazy" alt="Sayfa ${i + 1}" src="/api/patents/page/${encodeURIComponent(d.source)}/${i + 1}.png">`).join('')}`
      : `<p class="muted">${esc(d.error || "Bu patentin taranmış belgesi EPO'da yok.")}</p>`;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-pat]');
    if (b) { e.preventDefault(); openPatent(PAT[+b.dataset.pat]); }
  });
  document.addEventListener('toggle', async e => {
    const det = e.target;
    if (!det.matches?.('details.pat-text') || !det.open || det.dataset.loaded) return;
    const box = $('.pat-desc', det); if (!box || !det.dataset.pnums) return;
    det.dataset.loaded = '1';
    box.innerHTML = '<div class="progress-head small"><span class="spinner"></span>Açıklama EPO\'dan alınıyor…</div>';
    try {
      const d = await api('/api/patents/description?' + det.dataset.pnums.split('|').map(n => 'n=' + encodeURIComponent(n)).join('&'));
      box.innerHTML = d.text ? `<p class="muted small">Açıklama · ${esc(d.source)}</p><p class="pv-abs">${esc(d.text.slice(0, 12000))}${d.text.length > 12000 ? '…' : ''}</p>` : '<p class="muted small">Bu patentin açıklama metni EPO\'da yok.</p>';
    } catch (err) { delete det.dataset.loaded; box.innerHTML = `<p class="muted small">${esc(err.message)}</p>`; }
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#pv').hidden) { e.stopImmediatePropagation(); $('#pv').hidden = true; $('#pv').innerHTML = ''; } }, true);

  /* ------------------------------------------------------------ mod ve iskelet */
  const MODES = {
    academic: {eyebrow: 'AKADEMİSYEN → FİRMA', title: 'Akademisyeni bul.<span> Doğru firmayla eşleştir.</span>',
      lead: 'YÖK\'te ara; yayınlar ve EPO patentleri açık kaynaklardan toplanır. Öneriler Ar-Ge/Tasarım Merkezleri, TSKGV ve teknopark firmaları arasından, öncelik sırasıyla gelir.'},
    firm: {eyebrow: 'FİRMA → AKADEMİSYEN', title: 'Firmayı seç.<span> Uzman akademisyenleri gör.</span>',
      lead: 'Firmanın alanında yayın yapan, firmayla ortak yayını olan ve konuyla ilgili patentin buluş sahibi akademisyenler.'},
    firmuni: {eyebrow: 'FİRMA → ÜNİVERSİTE', title: 'Firmayı seç.<span> Uygun üniversiteleri bul.</span>',
      lead: 'Firmanın çalışma alanı üniversitelerin EPO patentleri ve Türkiye\'deki yayın hacmiyle karşılaştırılır.'},
    match: {eyebrow: 'METİN → AKADEMİSYEN · FİRMA', title: 'Sorunu ya da çağrıyı yapıştır.<span> Doğru kişileri ve firmaları bul.</span>',
      lead: 'Metinden arama terimleri çıkarılır; terimleri düzenleyin, uygun akademisyenler ve firmalar eşleşen terimler ve kanıt yayınlarla gelsin.'},
    unifirm: {eyebrow: 'ÜNİVERSİTE → FİRMA', title: 'Üniversiteyi seç.<span> Patentlerine uyan firmaları gör.</span>',
      lead: 'Üniversitenin patentlerinin konu başlıkları ve IPC sınıfları firma havuzunda puanlanır; her öneri eşleşen patentlerle gelir.'},
  };
  let mode = 'academic', seq = 0;
  function setMode(m, opts = {}) {
    mode = m; seq++;
    $$('.modes button').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
    moveInk();
    const M = MODES[m];
    $('#hero-eyebrow').textContent = M.eyebrow; $('#hero-title').innerHTML = M.title; $('#hero-lead').textContent = M.lead;
    $('#hero-stats').innerHTML = `<div><strong>${S.firms.toLocaleString('tr')}</strong><span>firma</span></div><div><strong>${S.universities}</strong><span>üniversite</span></div><div><strong>${S.cities.length}</strong><span>il</span></div>`;
    document.body.dataset.mode = m;
    ({academic: academicSide, firm: firmSide, firmuni: firmSide, unifirm: uniSide, match: matchSide})[m](opts);
  }
  function moveInk() {
    const b = $('.modes button.active'), ink = $('.modes-ink');
    if (b) { ink.style.width = b.offsetWidth + 'px'; ink.style.transform = `translateX(${b.offsetLeft}px)`; }
  }
  window.addEventListener('resize', moveInk);
  $$('.modes button').forEach(b => b.onclick = () => b.dataset.mode !== mode && setMode(b.dataset.mode));
  const content = html => { $('#content').innerHTML = html; $('#content').classList.remove('enter'); void $('#content').offsetWidth; $('#content').classList.add('enter'); };

  /* ============================================================ AKADEMİSYEN → FİRMA */
  let acTimer = null, acCurrent = null;
  function academicSide() {
    $('#side').innerHTML = `<div class="side-head"><span class="step">01</span><h2>Akademisyen ara</h2></div>
      <form id="ac-form" class="search"><input id="ac-q" type="search" minlength="3" maxlength="120" placeholder="Ad soyad — ör. İsmail Avcıbaş" required><button class="primary" type="submit">YÖK'te ara</button></form>
      <div id="ac-people" class="list"></div>
      <div class="side-head"><span class="step">02</span><h2>Çıkarılan profiller</h2></div>
      <div id="ac-saved" class="list">${skeleton(2)}</div>`;
    content(empty('⌕', 'Bir akademisyen seçin', 'Profil YÖK, OpenAlex, Crossref, ORCID, Scholar, TR Dizin, OpenAIRE, Tez Merkezi ve EPO\'dan toplanır.'));
    $('#ac-form').onsubmit = async e => {
      e.preventDefault();
      $('#ac-people').innerHTML = skeleton(3);
      try {
        const d = await api('/api/academics/search?q=' + encodeURIComponent($('#ac-q').value.trim()));
        $('#ac-people').innerHTML = d.items.length ? d.items.slice(0, 30).map(p => `<button type="button" class="row">${logo('person', p, 'sm')}<span><strong>${esc(p.name)}</strong><small>${esc([p.title, p.university].filter(Boolean).join(' · '))}</small><small class="muted">${esc(p.department || p.faculty || '')}</small></span></button>`).join('') : '<p class="muted pad">Kimse bulunamadı.</p>';
        $$('#ac-people .row').forEach((b, i) => b.onclick = () => startProfile(d.items[i]));
        if (!d.items.length) toast('info', 'Sonuç yok', 'YÖK\'te bu adla akademisyen bulunamadı.');
      } catch (err) { $('#ac-people').innerHTML = ''; toast('error', 'YÖK araması', err.message); }
    };
    loadSaved();
  }
  async function loadSaved() {
    try {
      const d = await api('/api/academics');
      if (!$('#ac-saved')) return;
      $('#ac-saved').innerHTML = d.items.length ? d.items.map(p => `<button type="button" class="row">${logo('person', p, 'sm')}<span><strong>${esc(p.name)}</strong><small>${esc(p.institution || '')}</small><small class="muted">${p.papers ?? 0} yayın${p.patents ? ` · <span class="pat-link" role="button" tabindex="0">${p.patents} patent ›</span>` : ''}</small></span></button>`).join('') : '<p class="muted pad">Henüz profil yok.</p>';
      $$('#ac-saved .row').forEach((b, i) => b.onclick = async e => {
        if (!e.target.closest('.pat-link')) return openProfile(d.items[i].id);
        e.stopPropagation();
        try { showPatents(d.items[i].name, await api(`/api/academics/${d.items[i].id}/patents`)); } catch (err) { toast('error', 'Patentler', err.message); }
      });
    } catch { /* boş kalır */ }
  }
  async function startProfile(p) {
    try {
      const j = await api('/api/academics/jobs', {name: p.name, yok_url: p.url, university: p.university || '', department: p.department || p.faculty || '', email: p.email || ''});
      toast('info', 'Profil çıkarılıyor', `${p.name} için kaynaklar taranıyor.`);
      openProfile(j.id);
    } catch (err) { toast('error', 'Başlatılamadı', err.message); }
  }
  async function openProfile(id, first = true) {
    acCurrent = id; clearTimeout(acTimer);
    let d;
    try { d = await api('/api/academics/jobs/' + id); } catch (err) { toast('error', 'Profil', err.message); return; }
    if (acCurrent !== id || mode !== 'academic') return;
    if (!d.done) {
      const last = d.events.at(-1);
      if (first || !$('#ac-progress')) content(`<div class="progress" id="ac-progress"><div class="progress-head"><span class="spinner"></span><strong id="ac-msg"></strong></div><div class="bar"><i></i></div><ol id="ac-log" class="steps"></ol></div>`);
      $('#ac-msg').textContent = last ? last.message : 'Profil çıkarılıyor…';
      $('#ac-log').innerHTML = d.events.slice(-10).map(e => `<li class="${esc(e.status)}"><span>${esc(e.t)} sn</span>${esc(e.message)}</li>`).join('');
      acTimer = setTimeout(() => openProfile(id, false), 1400); return;
    }
    if (d.error || !d.result) { toast('error', 'Profil çıkarılamadı', d.error || ''); content(empty('!', 'Profil çıkarılamadı', esc(d.error))); return; }
    if (!first) toast('success', 'Profil hazır', `${d.result.profile?.name || ''}: ${d.result.unique_count} yayın, ${(d.result.patents?.items || []).length} patent.`);
    renderProfile(d.result); loadSaved();
  }
  function renderProfile(r) {
    const p = r.profile || {}, pubs = r.publications || [], pats = r.patents || {items: []};
    const subject = {kind: 'academic', id: r.id, name: p.name};
    content(`<div class="entity" id="subject">${logo('person', p, 'xl')}<div class="entity-main"><p class="eyebrow">${esc(p.title || 'Akademisyen')}</p><h2>${esc(p.name)}</h2>
        <p class="muted">${esc([p.institution, p.department].filter(Boolean).join(' · '))}</p>
        <div class="chips">${chips(p.interests)}</div>
        <div class="entity-links">${link(p.links?.yok, 'YÖK')}${p.orcid ? link('https://orcid.org/' + p.orcid, 'ORCID') : ''}${link(p.source_url, 'Kurum sayfası')}</div></div>
        <div class="kpis"><div><strong>${r.unique_count ?? pubs.length}</strong><span>yayın</span></div><button type="button" id="pat-btn" class="kpi-btn"><strong>${(pats.items || []).length}</strong><span>patent ›</span></button><div><strong>${(r.industry || []).length}</strong><span>firma bağı</span></div></div></div>
      <details class="pubs"><summary>Son yayınlar <span class="muted">(${pubs.length})</span></summary><ul>${pubs.slice(0, 25).map(x => `<li><span class="pat-year">${esc(x.year || '')}</span>${esc(x.title)} <span class="muted">${esc(x.venue || '')}</span></li>`).join('')}</ul></details>
      <div class="filters"><div class="filters-title"><span class="step">03</span><h3>Firma önerisi</h3></div>${pickerHTML('ac-city', 'İl', 'İl ekle…')}${pickerHTML('ac-firms', 'Sizin önerdiğiniz firmalar — sonuçlara eklenir', 'Firma adı yaz, ekle…')}<label class="grow kw"><span>Arama anahtarları — boş bırakılırsa profilin yayın ve patent terimleri kullanılır</span><input id="ac-kw" type="search" maxlength="300" placeholder="ör. adli bilişim, hukuk, siber güvenlik"></label>${sourceChips('ac-src')}<div class="basis-row">${basisChips('ac-basis', 'Akademisyenin hangi çalışmalarına göre', ACAD_BASIS)}${basisChips('ac-fields', 'Firmanın hangi bilgilerine göre', FIRM_FIELDS)}</div><button type="button" class="primary" id="ac-go">Firma öner</button></div>
      <div id="ac-results"></div>`);
    $('#pat-btn').onclick = () => showPatents(p.name, pats);
    picker('ac-city', SRC.city); picker('ac-firms', SRC.firm('ac-city'));
    $('#ac-kw').onkeydown = e => { if (e.key === 'Enter') $('#ac-go').click(); };
    $('#ac-go').onclick = () => suggestFirms(`/api/academics/${r.id}/suggest?sources=${pickedSources('ac-src')}&city=${pickIds('ac-city')}&firms=${pickIds('ac-firms')}&q=${encodeURIComponent($('#ac-kw').value.trim())}${basisQS('ac-basis', 'ac-fields')}`, subject, '#ac-results');
  }

  /* ------------------------------------------------------------ firma kartları (gruplu) */
  async function suggestFirms(url, subject, target) {
    const box = $(target); const my = seq;
    box.innerHTML = skeleton(5);
    try {
      const d = await api(url);
      if (my !== seq) return;
      if (!d.total) { box.innerHTML = empty('∅', 'Uygun firma bulunamadı', esc(d.note || 'İl, kaynak ya da öneri temeli süzgecini genişletin.')); toast('warn', 'Sonuç yok', 'Bu süzgeçlerle eşleşen firma çıkmadı.'); return; }
      box.innerHTML = `<div class="result-meta"><span><b>${d.total.toLocaleString('tr')}</b> firma eşleşti · havuz ${d.pool?.toLocaleString('tr') || ''}</span><span class="terms">${url.includes('&q=') && !url.endsWith('&q=') ? 'Arama anahtarları' : 'Profil terimleri'}: ${chips((d.terms || []).slice(0, 10), 'ghost')}</span></div>${filterBox('Önerilen firmalarda ada göre ara…')}` +
        d.groups.map(g => `<section class="tier tier-${g.tier}"><header><span class="tier-icon">${TIER_ICON[g.tier]}</span><h3>${esc(g.label)}</h3><span class="count">${g.total}</span></header>
          <div class="cards">${g.items.map((f, i) => firmCard(f, `data-g="${g.tier}" data-i="${i}"`)).join('')}</div></section>`).join('');
      attachFilter(box);
      bindCards(box, el => { const f = d.groups.find(g => g.tier == el.dataset.g).items[el.dataset.i]; return f; }, f => ({kind: 'firm', id: f.id, name: f.name}), subject, 'firm');
      toast('success', 'Öneriler hazır', `${d.total} firma, ${d.groups.length} grupta.`);
    } catch (err) { box.innerHTML = ''; toast('error', 'Öneri alınamadı', err.message); }
  }
  function firmCard(f, attrs) {
    return `<article class="card" ${attrs} style="--d:${Math.min(+(attrs.match(/data-i="(\d+)"/) || [0, 0])[1], 12) * 35}ms">
      ${logo('firm', f, 'md')}
      <div class="card-main"><h4>${esc(f.name)}</h4>
        <p class="meta">${esc([...(f.cities || []).slice(0, 2), ...(f.parks || []).slice(0, 1)].join(' · '))}</p>
        <div class="badges">${(f.sources || []).map(s => `<span class="badge">${esc(s)}</span>`).join('')}${f.coauthor ? '<span class="badge gold">Yayın ortağı</span>' : ''}</div>
        ${f.summary ? `<p class="summary">${esc(f.summary.slice(0, 180))}${f.summary.length > 180 ? '…' : ''}</p>` : ''}
        ${(f.matched || []).length ? `<div class="chips">${chips(f.matched.slice(0, 6), 'hit')}</div>` : ''}
        ${(f.evidence || []).length ? `<p class="evidence">${esc(f.evidence[0])}</p>` : ''}
        ${(f.topics || []).length ? `<p class="evidence">Yayın konusu: ${esc(f.topics.join(' · '))}</p>` : ''}
        ${(f.patents || []).length ? `<button type="button" class="link-btn pats">Eşleşen ${f.patents.length} patent ›</button>` : ''}
      </div>${f.id || f.kind ? scoreBtn(f.score, '') : ''}</article>`;
  }
  /** Kartlardaki puan düğmesi benzerlik ölçümünü, patent düğmesi patent çekmecesini açar. */
  function bindCards(box, getItem, toSide, subject, kind) {
    $$('.card', box).forEach(el => {
      const item = getItem(el);
      const s = el.querySelector('.score');
      if (s) s.onclick = () => measure(subject, toSide(item), $('#subject .logo'), el.querySelector('.logo'), kind === 'person' ? {kind: 'person', name: item.name} : {kind, ...item});
      const pb = el.querySelector('.pats');
      if (pb) pb.onclick = () => showPatents(item.name, {items: item.patents || item.patent || []});
    });
  }

  /* ============================================================ FİRMA ARAMA (2 ve 3. mod) */
  function firmSide() {
    $('#side').innerHTML = `<div class="side-head"><span class="step">01</span><h2>Firma bul</h2></div>
      <form id="fm-form" class="search"><input id="fm-q" type="search" maxlength="120" placeholder="Firma adı — ör. Havelsan">${citySelect('fm-city')}<button class="primary" type="submit">Ara</button></form>
      <p class="hint">Yalnız il seçerek o ildeki firmaları öncelik sırasıyla listeleyebilirsiniz.</p>
      <div id="fm-firms" class="list"></div>`;
    content(empty('▦', 'Bir firma seçin', mode === 'firm' ? 'Firmanın alanına göre akademisyen önerilir.' : 'Firmanın alanına göre üniversiteler sıralanır.'));
    $('#fm-form').onsubmit = async e => {
      e.preventDefault();
      const q = $('#fm-q').value.trim(), city = $('#fm-city').value;
      if (q.length < 2 && !city) { toast('warn', 'Arama', 'En az 2 harf yazın ya da bir il seçin.'); return; }
      $('#fm-firms').innerHTML = skeleton(4);
      try {
        const d = await api(`/api/firms/search?q=${encodeURIComponent(q)}&city=${encodeURIComponent(city)}`);
        let lastTier = -1;
        $('#fm-firms').innerHTML = d.items.length ? d.items.map((f, i) => {
          const head = !q && f.tier !== lastTier ? `<p class="list-sep">${TIER_ICON[f.tier]} ${['Ar-Ge / Tasarım Merkezleri', 'TSKGV', 'Teknopark firmaları', 'Park yönetimleri', 'AB projesi yapmış kuruluşlar', 'Elle eklenen firmalar'][f.tier]}</p>` : '';
          lastTier = f.tier;
          return `${head}<button type="button" class="row" data-i="${i}">${logo('firm', f, 'sm')}<span><strong>${esc(f.name)}</strong><small>${esc(f.sources.join(' · '))}</small><small class="muted">${esc(f.cities.slice(0, 2).join(', '))}</small></span></button>`;
        }).join('') : '<p class="muted pad">Firma bulunamadı.</p>';
        $$('#fm-firms .row').forEach(b => b.onclick = () => { $$('#fm-firms .row').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); openFirm(d.items[b.dataset.i].id); });
      } catch (err) { $('#fm-firms').innerHTML = ''; toast('error', 'Firma araması', err.message); }
    };
  }
  const fieldNote = f => { const have = FIRM_FIELDS.filter(([k]) => f.fields?.[k]).map(([, l]) => l); return have.length ? `Bu firmada olan: ${have.join(', ')}` : 'Bu firmanın tanım metni yok; yalnız adı kullanılır.'; };
  async function openFirm(id) {
    const my = ++seq;
    content(skeleton(3));
    let f;
    try { f = await api('/api/firms/' + id); } catch (err) { toast('error', 'Firma', err.message); return; }
    if (my !== seq) return;
    const subject = {kind: 'firm', id: f.id, name: f.name};
    content(`<div class="entity" id="subject">${logo('firm', f, 'xl')}<div class="entity-main"><p class="eyebrow">${esc(f.sources.join(' · '))}</p><h2>${esc(f.name)}</h2>
        <p class="muted">${esc([...f.cities, ...f.parks].join(' · '))}</p>
        <div class="chips">${chips(f.sectors)}</div>
        ${f.summary ? `<p class="summary">${esc(f.summary)}</p>` : ''}
        <div class="entity-links">${link(f.website, host(f.website) || 'Web sitesi')}${link(f.links?.directory, 'Teknopark kaydı')}<button type="button" class="link-btn" id="fp-btn">EPO patentleri ›</button></div></div></div>
      <div class="filters">${mode === 'firm'
        ? `<div class="filters-title"><span class="step">02</span><h3>Akademisyen önerisi</h3></div>${pickerHTML('fa-city', 'İl — akademisyenin kurumu', 'İl ekle…')}${pickerHTML('fa-unis', 'Üniversite', 'Üniversite adı yaz, ekle…')}<label class="grow"><span>Konu terimleri (İngilizce, virgülle)</span><input id="fq" value="${esc(f.query)}" maxlength="300"></label><div class="basis-row">${basisChips('fa-basis', 'Akademisyenlerin hangi çalışmalarına göre', [['patent', 'Patent'], ['article', 'Makale'], ['proceeding', 'Bildiri'], ['book', 'Kitap'], ['thesis', 'Tez'], ['coauthor', 'Firmayla ortak yayın']])}${basisChips('ff-fields', 'Firmanın hangi bilgilerine göre', FIRM_FIELDS, fieldNote(f))}</div><button type="button" class="primary" id="go">Akademisyen öner</button>`
        : `<div class="filters-title"><span class="step">02</span><h3>Üniversite önerisi</h3></div>${pickerHTML('fu-city', 'İl', 'İl ekle…')}${pickerHTML('fu-unis', 'Sizin önerdiğiniz üniversiteler — sonuçlara eklenir', 'Üniversite adı yaz, ekle…')}<label class="grow"><span>Konu terimleri</span><input id="fq" value="${esc(f.query)}" maxlength="300"></label><div class="basis-row">${basisChips('fu-basis', 'Üniversitelerin', [['patent', 'Patentleri'], ['publication', 'Yayın hacmi']])}${basisChips('ff-fields', 'Firmanın hangi bilgilerine göre', FIRM_FIELDS, fieldNote(f))}</div><button type="button" class="primary" id="go">Üniversite öner</button>`}</div>
      <div id="f-results"></div><section class="opps" id="opps" aria-labelledby="opps-h"></section>`);
    opportunities(f, my);
    if (mode === 'firm') { picker('fa-city', SRC.city); picker('fa-unis', SRC.uni('fa-city')); }
    else { picker('fu-city', SRC.city, f.cities[0] ? [{id: f.cities[0], name: f.cities[0]}] : []); picker('fu-unis', SRC.uni('fu-city')); }
    $('#fp-btn').onclick = async () => {
      toast('info', 'EPO', 'Patentler alınıyor…', 2000);
      try { showPatents(f.name, await api(`/api/firms/${f.id}/patents`)); } catch (err) { toast('error', 'EPO', err.message); }
    };
    $('#go').onclick = () => mode === 'firm' ? firmAcademics(f, subject) : firmUniversities(f, subject);
    // Firma alanı seçimi değişince önerilen konu terimleri yeniden hesaplanır
    $$('#ff-fields input').forEach(i => i.onchange = async () => {
      try { const d = await api(`/api/firms/${f.id}?fields=${picked('ff-fields')}`); $('#fq').value = d.query; } catch { /* eski terimler kalır */ }
    });
  }
  async function firmAcademics(f, subject) {
    const box = $('#f-results'), my = seq;
    box.innerHTML = skeleton(5);
    try {
      const d = await api(`/api/firms/${f.id}/academics?q=${encodeURIComponent($('#fq').value)}&city=${pickIds('fa-city')}&unis=${pickIds('fa-unis')}${basisQS('fa-basis', 'ff-fields')}`);
      if (my !== seq) return;
      (d.notes || []).forEach(n => toast('warn', 'Not', n, 6000));
      const people = d.people || [];
      box.innerHTML = filterBox('Akademisyenlerde ada göre ara…') + (d.saved?.length ? `<section class="tier tier-0"><header><span class="tier-icon">◆</span><h3>Profili çıkarılmış akademisyenler</h3><span class="count">${d.saved.length}</span></header><div class="cards">${d.saved.map((p, i) => personCard(p, `data-s="${i}" data-i="${i}"`, true)).join('')}</div></section>` : '') +
        (people.length ? `<section class="tier tier-1"><header><span class="tier-icon">★</span><h3>OpenAlex ve EPO'dan öneriler</h3><span class="count">${people.length}</span></header><div class="cards">${people.map((p, i) => personCard(p, `data-p="${i}" data-i="${i}"`)).join('')}</div></section>` : '') ||
        empty('∅', 'Akademisyen bulunamadı', picks('fa-city').length || picks('fa-unis').length ? 'Seçilen il ya da üniversitede eşleşen akademisyen yok; süzgeci genişletin.' : 'Konu terimlerini değiştirip tekrar deneyin.');
      attachFilter(box);
      $$('.card', box).forEach(el => {
        const saved = el.dataset.s !== undefined, p = saved ? d.saved[el.dataset.s] : people[el.dataset.p];
        const side = saved ? {kind: 'academic', id: p.id, name: p.name} : {kind: 'author', id: p.openalex || ('pat:' + p.name), name: p.name, institution: p.institution};
        el.querySelector('.score').onclick = () => measure(subject, side, $('#subject .logo'), el.querySelector('.logo'), {kind: 'person', name: p.name});
        const pb = el.querySelector('.pats'); if (pb) pb.onclick = () => showPatents(p.name, {items: p.patent});
      });
      toast('success', 'Öneriler hazır', `${people.length + (d.saved?.length || 0)} akademisyen.`);
    } catch (err) { box.innerHTML = ''; toast('error', 'Öneri alınamadı', err.message); }
  }
  function personCard(p, attrs, saved = false) {
    const reasons = saved ? `<span class="badge">Profil: ${p.papers ?? 0} yayın</span>` :
      `${p.coauthor?.length ? `<span class="badge gold">Ortak yayın ${p.coauthor.length}</span>` : ''}${p.topic?.length ? `<span class="badge">Konu yayını ${p.topic.length}</span>` : ''}${p.patent?.length ? `<span class="badge teal">Patent ${p.patent.length}</span>` : ''}`;
    const works = saved ? '' : [...(p.coauthor || []), ...(p.topic || [])].slice(0, 2).map(w => `<li>${esc(w.title)} <span class="muted">${esc(w.year || '')}</span></li>`).join('');
    return `<article class="card" ${attrs} style="--d:${Math.min(+(attrs.match(/data-i="(\d+)"/) || [0, 0])[1], 12) * 35}ms">${logo('person', p, 'md')}
      <div class="card-main"><h4>${esc(p.name)}</h4><p class="meta">${esc([p.title, p.institution].filter(Boolean).join(' · '))}</p>
      <div class="badges">${reasons}</div>${(p.matched || []).length ? `<div class="chips">${chips(p.matched.slice(0, 6), 'hit')}</div>` : ''}
      ${works ? `<ul class="works">${works}</ul>` : ''}
      ${p.patent?.length ? `<button type="button" class="link-btn pats">${p.patent.length} ilgili patent ›</button>` : ''}
      <div class="entity-links">${link(p.openalex, 'OpenAlex')}${p.orcid ? link(p.orcid.startsWith('http') ? p.orcid : 'https://orcid.org/' + p.orcid, 'ORCID') : ''}</div></div>
      ${scoreBtn(p.score / (saved ? 1 : 3), '')}</article>`;
  }
  async function firmUniversities(f, subject) {
    const box = $('#f-results'), my = seq, city = picks('fu-city').map(x => x.id).join(', '), unis = picks('fu-unis');
    box.innerHTML = `<div class="progress inline"><div class="progress-head"><span class="spinner"></span><strong>${unis.length ? 'Seçilen üniversitelerin patentleri alınıyor…' : city ? `${esc(city)} üniversitelerinin patentleri EPO'dan alınıyor…` : 'Üniversiteler puanlanıyor…'}</strong></div><div class="bar"><i></i></div></div>`;
    try {
      const d = await api(`/api/firms/${f.id}/universities?city=${pickIds('fu-city')}&unis=${pickIds('fu-unis')}&q=${encodeURIComponent($('#fq').value)}${basisQS('fu-basis', 'ff-fields')}`);
      if (my !== seq) return;
      (d.notes || []).forEach(n => toast('warn', 'Not', n, 6000));
      const mine = d.picked || [], all = [...mine, ...d.items];
      if (!all.length) { box.innerHTML = empty('∅', 'Üniversite bulunamadı', 'Başka bir il deneyin.'); return; }
      const sec = (cls, icon, title, list, off) => list.length ? `<section class="tier ${cls}"><header><span class="tier-icon">${icon}</span><h3>${title}</h3><span class="count">${list.length}</span></header><div class="cards">${list.map((u, i) => uniCard(u, `data-i="${i + off}"`)).join('')}</div></section>` : '';
      box.innerHTML = `<div class="result-meta"><span><b>${d.total}</b> üniversite · patent ve yayın uyumuna göre${mine.length ? ` · ${mine.length} sizin önerdiğiniz` : ''}</span></div>${filterBox('Üniversitelerde ada göre ara…')}` +
        sec('tier-user', '✚', 'Sizin önerdikleriniz', mine, 0) + (mine.length ? sec('tier-1', '★', 'Sistemin önerdikleri', d.items, mine.length) : `<div class="cards">${d.items.map((u, i) => uniCard(u, `data-i="${i}"`)).join('')}</div>`);
      attachFilter(box);
      bindCards(box, el => all[el.dataset.i], u => ({kind: 'university', id: u.id, name: u.name}), subject, 'university');
      $$('.card .wks', box).forEach(b => { const u = all[b.closest('.card').dataset.i]; b.onclick = () => openDrawer(u.name, `${u.works.length} eşleşen yayın · OpenAlex · son 8 yıl`, `<ul class="works">${u.works.map(w => `<li>${link(w.url, w.title)} <span class="muted">${esc(w.year || '')}${w.authors?.length ? ' · ' + esc(w.authors.join(', ')) : ''}</span></li>`).join('')}</ul><p class="muted">Kaynak: OpenAlex · ${new Date().toLocaleDateString('tr')}</p>`); });
      toast('success', 'Öneriler hazır', `${d.items.length} üniversite${mine.length ? ` + ${mine.length} sizin` : ''}.`);
    } catch (err) { box.innerHTML = ''; toast('error', 'Öneri alınamadı', err.message); }
  }
  function uniCard(u, attrs) {
    return `<article class="card" ${attrs} style="--d:${Math.min(+(attrs.match(/data-i="(\d+)"/) || [0, 0])[1], 12) * 35}ms">${logo('university', u, 'md')}
      <div class="card-main"><h4>${esc(u.name)}</h4><p class="meta">${esc(u.city)} · ${esc(u.kind)}</p>
      <div class="badges"><span class="badge teal">${u.patent_total ?? '?'} patent</span>${u.publications ? `<span class="badge">${u.publications} konu yayını</span>` : ''}</div>
      ${(u.matched || []).length ? `<div class="chips">${chips(u.matched.slice(0, 6), 'hit')}</div>` : ''}
      ${(u.works || []).length ? `<p class="ev-h">Yayın</p><ul class="works">${u.works.slice(0, 2).map(w => `<li>${link(w.url, w.title)} <span class="muted">${esc(w.year || '')}${w.authors?.length ? ' · ' + esc(w.authors.join(', ')) : ''}</span></li>`).join('')}</ul>${u.works.length > 2 ? `<button type="button" class="link-btn wks">Eşleşen ${u.works.length} yayın ›</button>` : ''}` : ''}
      ${(u.patents || []).length ? `<p class="ev-h">Patent</p><ul class="works">${u.patents.slice(0, 2).map(p => `<li>${esc(p.title)} <span class="muted">${esc(p.year)}</span></li>`).join('')}</ul><button type="button" class="link-btn pats">Eşleşen ${u.patents.length} patent ›</button>` : ''}
      </div>${scoreBtn(u.score, '')}</article>`;
  }

  /* ============================================================ ÜNİVERSİTE → FİRMA */
  function uniSide() {
    $('#side').innerHTML = `<div class="side-head"><span class="step">01</span><h2>Üniversite seç</h2></div>
      <form id="un-form" class="search"><input id="un-q" type="search" maxlength="120" placeholder="Ad — ör. Orta Doğu Teknik">${citySelect('un-city')}</form>
      <div id="un-list" class="list">${skeleton(5)}</div>`;
    content(empty('🏛', 'Bir üniversite seçin', 'Üniversitenin patentleri EPO\'dan alınır; konularına uyan firmalar önerilir.'));
    let t;
    const load = async () => {
      try {
        const d = await api(`/api/universities?q=${encodeURIComponent($('#un-q').value)}&city=${encodeURIComponent($('#un-city').value)}`);
        $('#un-list').innerHTML = d.items.length ? d.items.map((u, i) => `<button type="button" class="row" data-i="${i}">${logo('university', u, 'sm')}<span><strong>${esc(u.name)}</strong><small>${esc(u.city)} · ${esc(u.kind)}</small><small class="muted">${u.patents === null ? 'Patentler henüz alınmadı' : `${u.patents} patent`}</small></span></button>`).join('') : '<p class="muted pad">Üniversite bulunamadı.</p>';
        $$('#un-list .row').forEach(b => b.onclick = () => { $$('#un-list .row').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); openUni(d.items[b.dataset.i]); });
      } catch (err) { toast('error', 'Liste', err.message); }
    };
    $('#un-form').onsubmit = e => { e.preventDefault(); load(); };
    $('#un-q').oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
    $('#un-city').onchange = load;
    load();
  }
  async function openUni(u0) {
    const my = ++seq;
    content(`<div class="progress inline"><div class="progress-head"><span class="spinner"></span><strong>${esc(u0.name)} patentleri EPO'dan okunuyor…</strong></div><div class="bar"><i></i></div></div>`);
    let u;
    try { u = await api('/api/universities/' + u0.id); } catch (err) { toast('error', 'EPO', err.message); content(empty('!', 'Patentler alınamadı', esc(err.message))); return; }
    if (my !== seq) return;
    const subject = {kind: 'university', id: u.id, name: u.name};
    content(`<div class="entity" id="subject">${logo('university', u, 'xl')}<div class="entity-main"><p class="eyebrow">${esc(u.kind)} üniversite · ${esc(u.city)}</p><h2>${esc(u.name)}</h2>
        <p class="muted">Patent konu profili (başlık, özet ve IPC sınıflarından):</p><div class="chips">${chips(u.terms.slice(0, 14), 'ghost')}</div>
        <div class="entity-links">${link(u.website, host(u.website) || 'Web sitesi')}</div></div>
        <div class="kpis"><button type="button" class="kpi-btn" id="up-btn"><strong>${u.patents.total}</strong><span>patent ›</span></button></div></div>
      <div class="filters"><div class="filters-title"><span class="step">02</span><h3>Firma önerisi</h3></div>${pickerHTML('uf-city', 'İl', 'İl ekle…')}${pickerHTML('uf-firms', 'Sizin önerdiğiniz firmalar — sonuçlara eklenir', 'Firma adı yaz, ekle…')}<label class="grow kw"><span>Arama anahtarları — boş bırakılırsa patent ve yayın konuları kullanılır</span><input id="uf-kw" type="search" maxlength="300" placeholder="ör. adli bilişim, hukuk, siber güvenlik"></label>${sourceChips('uf-src')}<div class="basis-row">${fixedBasis('Üniversitenin', 'Patentleri ve yayın konuları')}${basisChips('uf-fields', 'Firmanın hangi bilgilerine göre', FIRM_FIELDS)}</div><button type="button" class="primary" id="uf-go">Firma öner</button></div>
      <div id="uf-results"></div>`);
    $('#up-btn').onclick = () => showPatents(u.name, u.patents);
    picker('uf-city', SRC.city, u.city ? [{id: u.city, name: u.city}] : []); picker('uf-firms', SRC.firm('uf-city'));
    if (!u.patents.total) toast('info', 'Patent yok', `${u.name}: öneriler yayın konularından (OpenAlex) çıkarılıyor.`, 4000);
    const go = () => suggestFirms(`/api/universities/${u.id}/firms?sources=${pickedSources('uf-src')}&city=${pickIds('uf-city')}&firms=${pickIds('uf-firms')}&q=${encodeURIComponent($('#uf-kw').value.trim())}${basisQS('', 'uf-fields')}`, subject, '#uf-results');
    $('#uf-go').onclick = go;
    $('#uf-kw').onkeydown = e => { if (e.key === 'Enter') go(); };
    go();
  }

  /* ============================================================ BENZERLİK ÖLÇÜMÜ */
  const PHASES = ['Dosyalar hazırlanıyor', 'Yayınlar okunuyor', 'Patentler karşılaştırılıyor', 'Ortak temalar aranıyor', 'Gemini analiz ediyor', 'Kanıtlar doğrulanıyor'];
  function idCard(kind, side, extra) {
    const k = kind === 'academic' || kind === 'author' || kind === 'person' ? 'person' : kind;
    const label = {person: 'Akademisyen', firm: 'Firma', university: 'Üniversite'}[k];
    return `<div class="idcard ${k}">${logo(k, {...extra, name: side.name}, 'xl')}<div class="id-text"><small>${label}</small><strong>${esc(side.name || extra.name || '')}</strong></div><i class="scanline"></i><i class="grid"></i></div>`;
  }
  async function measure(sideA, sideB, logoA, logoB, extraB) {
    const sim = $('#sim');
    const imgA = logoA?.querySelector('img')?.src, imgB = logoB?.querySelector('img')?.src;
    sim.innerHTML = `<div class="sim-back"></div>
      <div class="sim-stage"><div class="sim-cards"><div class="slot a">${idCard(sideA.kind, sideA, {})}</div>
        <div class="beam"><i></i><i></i><i></i><span class="beam-core"></span></div>
        <div class="slot b">${idCard(extraB.kind, sideB, extraB)}</div></div>
        <div class="sim-status"><span class="spinner light"></span><strong id="sim-phase">${PHASES[0]}</strong><small>${S.gemini ? 'Gemini ile kanıta dayalı analiz' : 'Yerel terim analizi'}</small></div>
      </div>
      <div class="sim-modal" role="dialog" aria-modal="true" aria-label="Benzerlik analizi"><button type="button" class="icon-btn sim-close" aria-label="Kapat">×</button><div class="sim-body" id="sim-body"></div></div>`;
    // Kartlardaki gerçek logo görsellerini kimlik kartlarına taşı
    [['.slot.a', imgA], ['.slot.b', imgB]].forEach(([s, src]) => { const l = $(`${s} .logo`, sim); if (src && !l.querySelector('img')) { l.insertAdjacentHTML('beforeend', `<img src="${esc(src)}" alt="">`); } });
    sim.hidden = false; document.body.classList.add('noscroll');
    // FLIP: kartlar sayfadaki logolarının yerinden fırlayıp ortaya gelir
    [['.slot.a .idcard', logoA], ['.slot.b .idcard', logoB]].forEach(([s, from]) => {
      const card = $(s, sim); if (!from) return;
      const a = from.getBoundingClientRect(), b = card.getBoundingClientRect();
      const dx = a.left + a.width / 2 - (b.left + b.width / 2), dy = a.top + a.height / 2 - (b.top + b.height / 2);
      card.animate([{transform: `translate(${dx}px,${dy}px) scale(${Math.max(a.width / b.width, .15)}) rotate(-8deg)`, opacity: .4},
        {transform: 'translate(0,-30px) scale(1.06) rotate(2deg)', opacity: 1, offset: .7}, {transform: 'none', opacity: 1}],
        {duration: 820, easing: 'cubic-bezier(.2,.8,.2,1)'});
    });
    from_ripple(logoA); from_ripple(logoB);
    requestAnimationFrame(() => sim.classList.add('scanning'));
    let ph = 0; const phTimer = setInterval(() => { ph = Math.min(ph + 1, PHASES.length - 1); const e = $('#sim-phase'); if (e) e.textContent = PHASES[ph]; }, 1700);
    const close = () => { clearInterval(phTimer); sim.classList.add('closing'); setTimeout(() => { sim.hidden = true; sim.className = 'sim'; sim.innerHTML = ''; document.body.classList.remove('noscroll'); }, 260); };
    $('.sim-close', sim).onclick = close; $('.sim-back', sim).onclick = close;
    document.addEventListener('keydown', function onKey(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } });
    const run = async refresh => {
      const t0 = performance.now();
      try {
        const [d] = await Promise.all([api('/api/similarity', {a: sideA, b: sideB, refresh}), sleep(refresh ? 600 : 2600)]);
        clearInterval(phTimer);
        if (sim.hidden) return;
        sim.classList.remove('scanning'); sim.classList.add('done');
        renderAnalysis(d, (performance.now() - t0) / 1000, () => { sim.classList.remove('done'); sim.classList.add('scanning'); run(true); });
        if (d.note) toast('warn', 'Analiz', d.note, 7000); else toast('success', 'Analiz tamamlandı', `Uyum puanı ${d.analysis.score}/100`);
      } catch (err) { clearInterval(phTimer); toast('error', 'Benzerlik ölçülemedi', err.message); close(); }
    };
    run(false);
  }
  function from_ripple(el) { if (!el) return; el.classList.add('lift'); setTimeout(() => el.classList.remove('lift'), 900); }

  const counts = s => [s.publications ? `${s.publications} yayın` : '', s.patents ? `${s.patents} patent` : ''].filter(Boolean).join(' · ') || 'Tanım metni';
  function renderAnalysis(d, secs, again) {
    const A = d.analysis, a = d.a, b = d.b;
    const all = Object.fromEntries([...a.items.map(x => ['A:' + x.id, x]), ...b.items.map(x => ['B:' + x.id, x])]);
    const R = 52, C = 2 * Math.PI * R;
    const tone = A.score >= 70 ? 'high' : A.score >= 45 ? 'mid' : 'low';
    const ev = (side, ids) => ids.map(i => `<button type="button" class="ev ${side === 'A' ? 'ev-a' : 'ev-b'}" data-k="${side}:${esc(i)}">${esc(i)}</button>`).join('');
    const ICON_T = {patent: '⚙', 'yayın': '❐', 'açıklama': '≡'};
    const work = (side, id) => { const x = all[side + ':' + id]; if (!x) return '';
      return `<button type="button" class="work ${side === 'A' ? 'w-a' : 'w-b'}" data-k="${side}:${esc(id)}" title="${esc(x.title)}"><span class="w-id">${esc(id)}</span><span class="w-ic">${ICON_T[x.type] || '•'}</span><span class="w-t">${esc(x.title)}</span>${x.year ? `<span class="w-y">${esc(x.year)}</span>` : ''}</button>`; };
    const works = t => { const wa = t.evidence_a.map(i => work('A', i)).join(''), wb = t.evidence_b.map(i => work('B', i)).join('');
      return wa || wb ? `<div class="works2">${wa ? `<div><small>${esc(a.name)}</small>${wa}</div>` : ''}${wb ? `<div><small>${esc(b.name)}</small>${wb}</div>` : ''}</div>` : ''; };
    // Metindeki [A-P3], [B-T10], [T1, T14] atıfları tıklanabilir rozet olur
    const cite = txt => esc(txt).replace(/\[([^\]]{1,60})\]/g, (m, inner) => {
      const parts = inner.split(/\s*,\s*/).map(raw => { const r = raw.match(/^(?:([AB])\s*[-:]\s*)?([PTD]\d{1,3})$/); if (!r) return null;
        const side = r[1] || (all['A:' + r[2]] && !all['B:' + r[2]] ? 'A' : all['B:' + r[2]] ? 'B' : 'A');
        return all[side + ':' + r[2]] ? `<button type="button" class="ev ${side === 'A' ? 'ev-a' : 'ev-b'} inline" data-k="${side}:${r[2]}">${r[2]}</button>` : null; });
      return parts.every(Boolean) ? parts.join('') : m; });
    $('#sim-body').innerHTML = `
      <header class="an-head">
        <div class="an-side">${$('#sim .slot.a .logo').outerHTML}<div><small>${esc(a.subtitle || '')}</small><strong>${esc(a.name)}</strong><span>${counts(a)}</span></div></div>
        <div class="gauge ${tone}"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="${R}" class="track"/><circle cx="60" cy="60" r="${R}" class="val" style="stroke-dasharray:${C};stroke-dashoffset:${C}" data-off="${C * (1 - A.score / 100)}"/></svg><div class="gauge-num"><b id="g-num">0</b><small>/100</small></div></div>
        <div class="an-side right"><div><small>${esc(b.subtitle || '')}</small><strong>${esc(b.name)}</strong><span>${counts(b)}</span></div>${$('#sim .slot.b .logo').outerHTML}</div>
      </header>
      <div class="verdict ${tone}"><strong>${esc(A.verdict)}</strong><p>${cite(A.summary)}</p></div>
      <div class="an-grid">
        <section class="an-themes"><h3>Ortak temalar</h3>${(A.themes || []).map((t, i) => `<article class="theme" style="--d:${i * 90}ms"><div class="theme-top"><h4>${esc(t.title)}</h4><span>${t.strength}</span></div><div class="strength"><i style="--w:${t.strength}%"></i></div><p>${cite(t.explanation)}</p>${works(t)}</article>`).join('') || '<p class="muted">Ortak tema bulunamadı.</p>'}</section>
        <aside class="an-aside">
          <div class="ev-detail" id="ev-detail"><p class="muted">Bir çalışmaya tıklayın: patentler özgün belgesiyle açılır, yayınların künyesi burada görünür.</p></div>
          ${(A.ideas || []).length ? `<h3>Proje fikirleri</h3>${A.ideas.map(x => `<div class="idea"><strong>${esc(x.title)}</strong><p>${cite(x.description)}</p></div>`).join('')}` : ''}
          ${(A.caveats || []).length ? `<h3>Çekinceler</h3><ul class="caveats">${A.caveats.map(c => `<li>${cite(c)}</li>`).join('')}</ul>` : ''}
        </aside>
      </div>
      <details class="dossiers"><summary>İncelenen kalemler <span class="muted">(${a.items.length} + ${b.items.length})</span></summary><div class="dossier-cols">
        ${[['A', a], ['B', b]].map(([k, s]) => `<div><h4>${esc(s.name)}</h4>${s.items.map(x => `<button type="button" class="dos-item" data-k="${k}:${esc(x.id)}"><span class="ev ${k === 'A' ? 'ev-a' : 'ev-b'}">${esc(x.id)}</span>${esc(x.title)}</button>`).join('')}</div>`).join('')}</div></details>
      <footer class="an-foot"><span class="engine ${d.engine}">${d.engine === 'gemini' ? `✦ ${esc(d.model)}` : 'Yerel terim analizi'}</span><span class="muted">${d.cached ? 'Önbellekten' : `${(d.elapsed ?? secs).toFixed ? (d.elapsed ?? secs).toFixed(1) : d.elapsed} sn`}</span><button type="button" class="ghost-btn" id="an-again">Yeniden analiz et</button></footer>`;
    requestAnimationFrame(() => { const v = $('#sim .gauge .val'); v.style.strokeDashoffset = v.dataset.off; });
    const num = $('#g-num'); let n = 0; const step = () => { n = Math.min(A.score, n + Math.max(1, Math.ceil(A.score / 40))); num.textContent = n; if (n < A.score) requestAnimationFrame(step); }; step();
    $$('#sim-body [data-k]').forEach(btn => btn.onclick = () => {
      const x = all[btn.dataset.k]; if (!x) return;
      if (x.type === 'patent') { $$('#sim-body [data-k]').forEach(o => o.classList.toggle('on', o.dataset.k === btn.dataset.k)); openPatent(x); return; }
      const side = btn.dataset.k[0] === 'A' ? a : b;
      $('#ev-detail').innerHTML = `<div class="ev-card"><span class="ev ${btn.dataset.k[0] === 'A' ? 'ev-a' : 'ev-b'}">${esc(x.id)}</span><small>${esc(side.name)} · ${esc(x.type)} ${esc(x.year || '')}</small><h4>${esc(x.title)}</h4>${x.text ? `<p>${esc(x.text)}</p>` : ''}
        ${x.type === 'patent' ? `<dl><div><dt>Patentin sahibi</dt><dd>${esc((x.applicants || []).join(', '))}</dd></div><div><dt>Buluş sahipleri</dt><dd>${esc((x.inventors || []).join(', '))}</dd></div></dl><div class="chips">${chips(x.ipc, 'ipc')}</div>` : ''}
        ${link(x.url, x.type === 'patent' ? 'Espacenet' : 'Kaynak')}</div>`;
      $('#ev-detail').classList.remove('flash'); void $('#ev-detail').offsetWidth; $('#ev-detail').classList.add('flash');
      $$('#sim-body [data-k]').forEach(o => o.classList.toggle('on', o.dataset.k === btn.dataset.k));
    });
    $('#an-again').onclick = again;
  }

  /* ============================================================ EŞLEŞTİR (metin → akademisyen · firma) */
  const GX_LAND = (() => {
    const E = [[48, -100, 22, 32], [18, -95, 8, 10], [63, -150, 7, 14], [72, -40, 9, 14], [-8, -58, 14, 16], [-35, -65, 18, 8], [52, 15, 10, 22], [64, 18, 7, 10],
      [20, 10, 12, 26], [-12, 25, 22, 13], [48, 90, 20, 55], [20, 78, 10, 8], [12, 105, 10, 10], [24, 45, 8, 10], [39, 35, 3, 9], [-25, 134, 10, 18]];
    const out = [];
    for (let lat = -80; lat <= 80; lat += 4) for (let lon = -180; lon < 180; lon += 4)
      if (lat < -72 || E.some(([a, o, ra, ro]) => ((lat - a) / ra) ** 2 + ((lon - o) / ro) ** 2 <= 1)) out.push([lat, lon]);
    return out;
  })();
  const GX_TR = [[26, 40.7], [27.5, 42], [29, 41.2], [31.5, 41.3], [33.5, 42], [35.2, 42], [36.8, 41.3], [38.5, 40.9], [40.5, 41], [41.5, 41.5], [42.8, 41.5], [43.6, 41.1], [44.8, 39.7], [44.2, 39], [44.5, 37.8], [44.8, 37.2],
    [42.4, 37.2], [40.8, 37.1], [38.8, 36.7], [37, 36.7], [36.2, 35.9], [36, 36.6], [35, 36.6], [33.9, 36.2], [32.6, 36.1], [30.6, 36.6], [29.6, 36.2], [28.2, 36.7], [27.3, 37], [27.3, 38.4], [26.3, 38.5], [26.8, 39.4], [26.1, 39.5], [26, 40.7]];
  /** Tarama sahnesi: saydam dünya hızla döner; sonuç gelince Türkiye'ye kilitlenir ve eşleşen iller işaretlenir. */
  function gxStart(stage, terms) {
    stage.innerHTML = `<canvas></canvas><div class="gx-hud gx-tl"><b>EŞLEŞTİRME TARAMASI</b><span>OPENALEX · KAYITLI PROFİLLER · FİRMA HAVUZU</span></div>
      <div class="gx-hud gx-tr"><span data-gx-clock>00.0 sn</span></div><div class="gx-hud gx-bl"><span data-gx-term></span><span data-gx-state>YAYINLAR TARANIYOR</span></div>
      <div class="gx-hud gx-br" data-gx-sum></div><i class="gx-corner a"></i><i class="gx-corner b"></i><i class="gx-corner c"></i><i class="gx-corner d"></i>`;
    const canvas = $('canvas', stage), ctx = canvas.getContext('2d'), D = Math.PI / 180, t0 = performance.now();
    let W = 0, H = 0, last = t0, yaw = 0, tilt = .32, zoom = .36, lockAt = 0, points = [], alive = true;
    const size = () => { const r = stage.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height; canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size(); const ro = new ResizeObserver(size); ro.observe(stage);
    const proj = (lat, lon, R, cx, cy) => {
      const p = lat * D, l = lon * D + yaw, x = Math.cos(p) * Math.sin(l), y = Math.sin(p), z = Math.cos(p) * Math.cos(l);
      return [cx + R * x, cy - R * (y * Math.cos(tilt) - z * Math.sin(tilt)), y * Math.sin(tilt) + z * Math.cos(tilt)];
    };
    const frame = now => {
      if (!alive || !stage.isConnected) { ro.disconnect(); return; }
      now = Math.max(now, last); const dt = Math.min(.05, (now - last) / 1000), t = Math.max(0, (now - t0) / 1000); last = now;
      const k = lockAt ? Math.min(1, (now - lockAt) / 1600) : 0, e = 1 - (1 - k) ** 3;
      if (lockAt) { const target = -35 * D, d = Math.atan2(Math.sin(target - yaw), Math.cos(target - yaw)); yaw += d * Math.min(1, dt * 3); tilt += (39 * D - tilt) * Math.min(1, dt * 2.5); zoom += (2.2 - zoom) * Math.min(1, dt * 1.8); }
      else yaw += dt * 2.4;
      const R = Math.min(W, H) * zoom, cx = W / 2, cy = H / 2;
      ctx.clearRect(0, 0, W, H);
      const glow = ctx.createRadialGradient(cx, cy, R * .2, cx, cy, R * 1.25); glow.addColorStop(0, 'rgba(56,189,248,.16)'); glow.addColorStop(1, 'rgba(56,189,248,0)');
      ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H); ctx.lineWidth = 1;
      const line = pts => { for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i]; ctx.strokeStyle = `rgba(125,211,252,${(a[2] + b[2]) / 2 > 0 ? .34 : .08})`; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); } };
      for (let lon = -180; lon < 180; lon += 20) { const pts = []; for (let lat = -90; lat <= 90; lat += 6) pts.push(proj(lat, lon, R, cx, cy)); line(pts); }
      for (let lat = -60; lat <= 60; lat += 20) { const pts = []; for (let lon = -180; lon <= 180; lon += 6) pts.push(proj(lat, lon, R, cx, cy)); line(pts); }
      for (const [lat, lon] of GX_LAND) { const p = proj(lat, lon, R, cx, cy), s = p[2] > 0 ? 1.5 + zoom : 1; ctx.fillStyle = p[2] > 0 ? 'rgba(186,230,253,.85)' : 'rgba(125,211,252,.13)'; ctx.fillRect(p[0] - s / 2, p[1] - s / 2, s, s); }
      ctx.strokeStyle = 'rgba(125,211,252,.55)'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();
      if (!lockAt || k < 1) {
        const a = t * 3.2; ctx.save(); ctx.globalAlpha = 1 - e; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, R * 1.18, a - .7, a); ctx.closePath();
        const sw = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.18); sw.addColorStop(0, 'rgba(34,211,238,0)'); sw.addColorStop(1, 'rgba(34,211,238,.28)'); ctx.fillStyle = sw; ctx.fill();
        ctx.strokeStyle = 'rgba(103,232,249,.9)'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R * 1.18, cy + Math.sin(a) * R * 1.18); ctx.stroke();
        const sy = cy + Math.sin(t * 2.1) * R, half = Math.sqrt(Math.max(0, R * R - (sy - cy) ** 2)); ctx.strokeStyle = 'rgba(165,243,252,.8)'; ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = 12; ctx.beginPath(); ctx.moveTo(cx - half, sy); ctx.lineTo(cx + half, sy); ctx.stroke(); ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(125,211,252,.35)'; ctx.setLineDash([2, 9]); ctx.beginPath(); ctx.arc(cx, cy, R * 1.32, -t * .8, -t * .8 + 6.283); ctx.stroke();
        ctx.setLineDash([26, 14]); ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, t * .5, t * .5 + 6.283); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = 'center';
        terms.forEach((term, i) => { const ang = t * .45 + i * 6.283 / terms.length; ctx.fillStyle = `rgba(186,230,253,${.55 + .4 * Math.sin(t * 3 + i)})`; ctx.fillText(term.toUpperCase(), cx + Math.cos(ang) * R * 1.52, cy + Math.sin(ang) * R * 1.12); });
        ctx.restore();
      }
      if (lockAt) {
        ctx.save(); ctx.globalAlpha = e; ctx.strokeStyle = 'rgba(103,232,249,.95)'; ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = 10; ctx.lineWidth = 1.6; ctx.beginPath();
        GX_TR.forEach(([lon, lat], i) => { const p = proj(lat, lon, R, cx, cy); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.stroke(); ctx.shadowBlur = 0;
        ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = 'left';
        points.forEach((pt, i) => {
          const q = Math.max(0, Math.min(1, (now - lockAt - 900 - i * 260) / 520)); if (!q) return;
          const p = proj(pt.lat, pt.lon, R, cx, cy), s = 34 - 22 * (1 - (1 - q) ** 3), c = s * .38;
          ctx.strokeStyle = `rgba(251,191,36,${q})`; ctx.lineWidth = 1.6; ctx.beginPath();
          for (const [sx, sy2] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ctx.moveTo(p[0] + sx * s / 2, p[1] + sy2 * (s / 2 - c)); ctx.lineTo(p[0] + sx * s / 2, p[1] + sy2 * s / 2); ctx.lineTo(p[0] + sx * (s / 2 - c), p[1] + sy2 * s / 2); }
          ctx.stroke(); ctx.fillStyle = `rgba(251,191,36,${q})`; ctx.beginPath(); ctx.arc(p[0], p[1], 2.4, 0, 7); ctx.fill();
          if (q === 1) { const left = i % 2 === 1, up = i % 4 < 2; ctx.textAlign = left ? 'right' : 'left'; ctx.fillStyle = 'rgba(254,243,199,.95)'; ctx.fillText(`${pt.city.toLocaleUpperCase('tr')} · ${pt.count}`, p[0] + (left ? -16 : 16), p[1] + (up ? -12 : 20)); }
        });
        ctx.restore();
      }
      const clock = $('[data-gx-clock]', stage); if (clock) clock.textContent = `${t.toFixed(1).padStart(4, '0')} sn`;
      const term = $('[data-gx-term]', stage); if (term && !lockAt && terms.length) { const i = Math.floor(t * 2.5) % terms.length; term.textContent = `TERİM ${String(i + 1).padStart(2, '0')}/${String(terms.length).padStart(2, '0')} · ${terms[i].toUpperCase()}`; }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return {
      lock(pts, summary, insights = []) {
        const panel = document.createElement('div'); panel.className = 'gx-insights'; stage.appendChild(panel);
        insights.forEach((line, i) => setTimeout(() => { if (!stage.isConnected) return; const el = document.createElement('div'); el.className = 'gx-line'; el.innerHTML = line; panel.appendChild(el); }, 1500 + i * 850));
        const hint = document.createElement('div'); hint.className = 'gx-skip'; hint.textContent = 'SONUÇLARA GEÇMEK İÇİN TIKLAYIN'; stage.appendChild(hint);
        points = pts || []; lockAt = performance.now(); stage.classList.add('locked');
        $('[data-gx-state]', stage).textContent = 'HEDEF KİLİTLENDİ'; $('[data-gx-term]', stage).textContent = 'TÜRKİYE · 39°K 35°D'; $('[data-gx-sum]', stage).innerHTML = summary;
        return new Promise(res => { const t = setTimeout(res, 4200 + insights.length * 850 + points.length * 130); stage.onclick = () => { clearTimeout(t); res(); }; });
      },
      stop() { alive = false; },
    };
  }
  const MX = {mode: 'problem', terms: [], text: '', call: null};
  function matchSide() {
    $('#side').innerHTML = `<div class="side-head"><span class="step">01</span><h2>Metni yapıştır</h2></div>
      <div class="mx-mode"><button type="button" data-mx="problem">Sorun</button><button type="button" data-mx="call">Çağrı</button></div>
      <div id="mx-calls-box" hidden><p class="hint" style="margin:0 0 6px">Güncel çağrılar — birini seçin ya da kendi metninizi yapıştırın:</p><div class="mx-mode mx-src"><button type="button" data-src="" class="on">Tümü</button><button type="button" data-src="TÜBİTAK">TÜBİTAK</button><button type="button" data-src="Horizon Europe">Horizon</button></div><div id="mx-calls" class="list mx-calls">${skeleton(2)}</div></div>
      <textarea id="mx-text" class="mx-text" maxlength="20000" rows="9"></textarea>
      <div class="mx-row"><small class="muted" id="mx-count"></small><button type="button" class="primary" id="mx-extract">Terimleri çıkar</button></div>
      <div class="side-head"><span class="step">02</span><h2>Terimler</h2></div>
      <div class="mx-terms" id="mx-terms"></div>
      <div id="mx-firm-filters" hidden><p class="hint">Firma tarafı için kaynak ve il:</p>${sourceChips('mx-sources')}<div class="search" style="margin-top:8px">${citySelect('mx-city')}</div></div>
      <button type="button" class="primary mx-go" id="mx-run">Eşleştir</button>`;
    content(empty('◎', 'Metni yapıştırın', 'Firma sorununu ya da çağrı metnini soldaki kutuya yapıştırın, terimleri çıkarın ve eşleştirin.'));
    const text = $('#mx-text'); text.value = MX.text;
    const drawMode = () => {
      $$('.mx-mode button').forEach(b => b.classList.toggle('on', b.dataset.mx === MX.mode));
      text.placeholder = MX.mode === 'call' ? 'Çağrı metnini yapıştırın: kapsam, öncelikli alanlar, beklenen çıktılar…' : 'Sorunu yazın — ör. Alüminyum enjeksiyon dökümde gözenek oluşumunu azaltmak ve parça ömrünü artırmak istiyoruz.';
      $('#mx-firm-filters').hidden = false;
      $('#mx-calls-box').hidden = MX.mode !== 'call';
      if (MX.mode === 'call' && !$('#mx-calls').dataset.loaded) loadCalls();
    };
    const extract = async () => {
      if (text.value.trim().length < 20) { toast('warn', 'Metin kısa', 'En az 20 karakterlik bir metin yazın.'); return; }
      const btn = $('#mx-extract'); btn.disabled = true;
      try { MX.terms = (await api('/api/match/terms', {text: text.value})).terms || []; drawTerms(); MX.terms.length ? toast('success', 'Terimler çıkarıldı', `${MX.terms.length} terim; silebilir ya da ekleyebilirsiniz.`) : toast('warn', 'Terim çıkmadı', 'Terimleri elle ekleyebilirsiniz.'); }
      catch (err) { toast('error', 'Terimler', err.message); } finally { btn.disabled = false; }
    };
    async function loadCalls() {
      const box = $('#mx-calls'); box.dataset.loaded = '1';
      try {
        const d = await api('/api/match/calls');
        if (!box.isConnected) return;
        box.innerHTML = d.items.length ? d.items.map((c, i) => `<button type="button" class="row ${MX.call?.id === c.id ? 'sel' : ''}" data-i="${i}" data-source="${esc(c.source)}"><span class="mx-call-ic ${c.source === 'Horizon Europe' ? 'eu' : ''}">${c.source === 'Horizon Europe' ? '★' : '◎'}</span><span><strong>${esc(c.title)}</strong><small class="muted">${esc([c.source, c.code, c.date].filter(Boolean).join(' · '))}</small></span></button>`).join('') : '<p class="muted pad">Şu an akışta çağrı duyurusu yok.</p>';
        $$('.mx-src button').forEach(b => b.onclick = () => { $$('.mx-src button').forEach(x => x.classList.toggle('on', x === b)); $$('.row', box).forEach(r => { r.hidden = !!b.dataset.src && r.dataset.source !== b.dataset.src; }); });
        $$('.row', box).forEach(b => b.onclick = () => {
          const c = d.items[b.dataset.i]; MX.call = {id: c.id, title: c.title, url: c.url, source: c.source};
          $$('.row', box).forEach(x => x.classList.toggle('sel', x === b));
          text.value = MX.text = c.text; drawCount(); extract();
        });
      } catch (err) { delete box.dataset.loaded; box.innerHTML = `<p class="muted pad">${esc(err.message)}</p>`; }
    }
    const drawCount = () => { $('#mx-count').textContent = `${text.value.length.toLocaleString('tr')} / 20.000`; };
    const drawTerms = () => {
      $('#mx-terms').innerHTML = MX.terms.map((t, i) => `<span class="mx-term">${esc(t)}<button type="button" data-del="${i}" aria-label="${esc(t)} terimini sil">×</button></span>`).join('')
        + (MX.terms.length < 10 ? '<input id="mx-add" maxlength="60" placeholder="+ terim ekle (Enter)" aria-label="Terim ekle">' : '');
      $$('#mx-terms [data-del]').forEach(b => b.onclick = () => { MX.terms.splice(+b.dataset.del, 1); drawTerms(); });
      const add = $('#mx-add');
      if (add) add.onkeydown = e => { if (e.key !== 'Enter' && e.key !== ',') return; e.preventDefault(); const v = add.value.trim(); if (v && !MX.terms.includes(v)) { MX.terms.push(v); drawTerms(); $('#mx-add')?.focus(); } };
      $('#mx-run').disabled = !MX.terms.length;
    };
    $$('.mx-mode button').forEach(b => b.onclick = () => { MX.mode = b.dataset.mx; drawMode(); });
    text.oninput = () => { MX.text = text.value; MX.call = null; $$('#mx-calls .row').forEach(x => x.classList.remove('sel')); drawCount(); };
    $('#mx-extract').onclick = extract;
    $('#mx-run').onclick = () => runMatch();
    drawMode(); drawCount(); drawTerms();
  }
  /** İki sütun arasında kollar: aynı terimde buluşan akademisyen ve firma kartlarını eğriyle bağlar; kartın üzerine gelince yalnız onun bağları kalır. */
  function linkColumns(cols, peopleList, firmList) {
    if (!cols) return;
    const low = a => (a || []).map(x => String(x).toLocaleLowerCase('tr'));
    const same = (a, b) => a === b || (a.length > 4 && b.length > 4 && (a.startsWith(b.slice(0, 5)) || b.startsWith(a.slice(0, 5))));
    const links = [];
    firmList.forEach((f, fi) => { const ft = low(f.matched); peopleList.forEach((p, pi) => { const shared = low(p.matched).filter(t => ft.some(x => same(x, t))); if (shared.length) links.push({fi, pi, shared}); }); });
    if (!links.length) return;
    links.sort((a, b) => b.shared.length - a.shared.length || a.fi + a.pi - b.fi - b.pi);
    const usedF = new Set(), usedP = new Set(), main = [];
    for (const l of links) { if (usedF.has(l.fi) || usedP.has(l.pi)) continue; usedF.add(l.fi); usedP.add(l.pi); main.push(l); if (main.length >= 8) break; }
    cols.insertAdjacentHTML('afterbegin', '<svg class="mx-arms" aria-hidden="true"></svg>');
    const svg = $('.mx-arms', cols);
    const cardP = i => $(`[data-mxp="${i}"]`, cols), cardF = i => $(`[data-mxf="${i}"]`, cols);
    const draw = (list, strong) => {
      const box = cols.getBoundingClientRect();
      svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`); svg.style.height = box.height + 'px';
      svg.innerHTML = list.map((l, n) => {
        const a = cardP(l.pi), b = cardF(l.fi); if (!a || !b || a.hidden || b.hidden) return '';
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        if (rb.left < ra.right) return '';  // dar ekranda sütunlar alt alta: kol çizilmez
        const x1 = ra.right - box.left, y1 = ra.top + Math.min(ra.height / 2, 60) - box.top, x2 = rb.left - box.left, y2 = rb.top + Math.min(rb.height / 2, 60) - box.top, mx = (x1 + x2) / 2;
        return `<path class="${strong ? 'on' : ''}" style="--n:${n}" d="M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}"/><circle cx="${x1}" cy="${y1}" r="4"/><circle cx="${x2}" cy="${y2}" r="4"/>`
          + (strong || Math.abs(y2 - y1) < 400 ? `<text x="${mx}" y="${(y1 + y2) / 2 - 6}" text-anchor="middle">${esc(l.shared.slice(0, 2).join(' · '))}</text>` : '');
      }).join('');
    };
    const mark = set => $$('.card', cols).forEach(c => c.classList.toggle('mx-dim', !!set && !set.has(c)));
    const idle = () => { mark(null); draw(main, false); main.forEach(l => { cardP(l.pi)?.classList.add('mx-linked'); cardF(l.fi)?.classList.add('mx-linked'); }); };
    $$('.card', cols).forEach(c => {
      c.onmouseenter = () => {
        const mine = links.filter(l => c.dataset.mxp !== undefined ? l.pi == c.dataset.mxp : l.fi == c.dataset.mxf).slice(0, 6);
        if (!mine.length) return;
        mark(new Set([c, ...mine.map(l => c.dataset.mxp !== undefined ? cardF(l.fi) : cardP(l.pi))])); draw(mine, true);
      };
      c.onmouseleave = idle;
    });
    const ro = new ResizeObserver(() => { if (!cols.isConnected) { ro.disconnect(); return; } idle(); }); ro.observe(cols);
    idle();
  }
  /** Sonuçtan dört yönlü ilişkiler: ortak terimi olan akademisyen, üniversite ve firmalar. */
  function mxRelations(d) {
    const low = a => (a || []).map(x => String(x).toLocaleLowerCase('tr'));
    const same = (a, b) => a === b || (a.length > 4 && b.length > 4 && (a.startsWith(b.slice(0, 5)) || b.startsWith(a.slice(0, 5))));
    const shared = (a, b) => { const lb = low(b); return low(a).filter(t => lb.some(x => same(x, t))); };
    const people = [...(d.saved || []).map(p => ({...p, saved: true})), ...(d.people || [])];
    const firms = (d.firms?.groups || []).flatMap(g => g.items).slice(0, 120);
    const map = new Map();
    people.forEach(p => { const n = p.institution || ''; if (!n) return; const u = map.get(n) || {name: n, people: [], matched: [], keys: []}; u.people.push(p); low(p.matched).forEach(t => u.matched.includes(t) || u.matched.push(t)); low(p.keys || p.matched).forEach(t => u.keys.includes(t) || u.keys.push(t)); map.set(n, u); });
    const unis = [...map.values()].sort((a, b) => b.keys.length - a.keys.length || b.people.length - a.people.length);
    // Ortak terimi olanlar önce. Ortak terim yoksa aynı ildekiler, o da yoksa sırayla dağıtılmış farklı kayıtlar (herkese aynı üçlü gösterilmez).
    const fold = t => String(t || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
    const sameCity = (a, b) => { const [f, o] = a.cities ? [a, b] : [b, a]; const name = fold(o.institution || o.name); return (f.cities || []).some(c => fold(c).length > 3 && name.includes(fold(c))); };
    // Uyum oranı: ortak terimlerin iki tarafın terimlerine oranı (yarı) + iki tarafın metindeki terimleri karşılama oranı (yarı).
    const T = Math.max(1, new Set(low(d.terms).map(t => t)).size), keysOf = x => x.keys || x.matched || [];
    const cov = x => Math.min(1, keysOf(x).length / T);
    const rate = (a, b, sh, why) => Math.round(100 * (sh.length ? .5 * sh.length / Math.max(1, Math.min(keysOf(a).length, keysOf(b).length)) + .5 * (cov(a) + cov(b)) / 2 : (why === 'aynı il' ? .1 : 0) + .4 * (cov(a) + cov(b)) / 2));
    const pair = (A, B) => A.map((a, n) => { const hit = B.map(b => { const sh = shared(keysOf(a), keysOf(b)); return {b, sh, pct: rate(a, b, sh)}; }).filter(x => x.sh.length).sort((x, y) => y.pct - x.pct).slice(0, 5);
      if (hit.length) return {a, direct: true, items: hit, best: hit[0].pct};
      const local = B.filter(b => sameCity(a, b)).slice(0, 3).map(b => ({b, sh: [], why: 'aynı il', pct: rate(a, b, [], 'aynı il')}));
      const rest = B.length ? [0, 1, 2].map(k => B[(n * 3 + k) % B.length]).filter((b, k, arr) => arr.indexOf(b) === k && !local.some(x => x.b === b)).map(b => ({b, sh: [], why: 'aynı metin', pct: rate(a, b, [], '')})) : [];
      const items = [...local, ...rest].slice(0, 3).sort((x, y) => y.pct - x.pct);
      return {a, direct: false, items, best: items[0]?.pct || 0}; }).filter(r => r.items.length).sort((x, y) => y.direct - x.direct || y.best - x.best).slice(0, 60);
    return {people, firms, unis, fu: pair(firms, unis), uf: pair(unis, firms), af: pair(people, firms), fa: pair(firms, people)};
  }
  async function runMatch() {
    if (!MX.terms.length) return;
    const my = ++seq, calm = matchMedia('(prefers-reduced-motion: reduce)').matches, btn = $('#mx-run');
    btn.disabled = true;
    let gx = null, ov = null;
    content(skeleton(5));
    if (!calm) { ov = document.createElement('div'); ov.className = 'gx full'; document.body.appendChild(ov); document.body.classList.add('noscroll'); gx = gxStart(ov, MX.terms); }
    const closeStage = async () => { if (!ov) return; gx.stop(); await ov.animate([{opacity: 1}, {opacity: 0}], {duration: 500, fill: 'forwards'}).finished.catch(() => {}); ov.remove(); ov = null; document.body.classList.remove('noscroll'); };
    try {
      const [d] = await Promise.all([api('/api/match', {terms: MX.terms, mode: MX.mode, sources: pickedSources('mx-sources'), city: $('#mx-city').value, fields: ''}), sleep(calm ? 0 : 4200)]);
      if (my !== seq) { await closeStage(); return; }
      const R = mxRelations(d), firmTotal = d.firms?.total || 0;
      if (gx) {
        const top = R.fa[0], topU = R.uf[0];
        const insights = [
          `<small>TARANAN</small><b>${R.people.length}</b> akademisyen · <b>${R.unis.length}</b> üniversite · <b>${firmTotal}</b> firma`,
          top ? `<small>EN GÜÇLÜ FİRMA–AKADEMİSYEN</small><b>${esc(top.a.name)}</b> ↔ <b>${esc(top.items[0].b.name)}</b><em>${esc(top.items[0].sh.slice(0, 3).join(' · '))}</em>` : '',
          topU ? `<small>EN UYGUN ÜNİVERSİTE</small><b>${esc(topU.a.name)}</b> · ${topU.a.people.length} akademisyen, ${topU.items.length} firma ile ortak terim` : '',
          d.points?.[0] ? `<small>YOĞUNLUK</small><b>${esc(d.points[0].city)}</b> · ${d.points.slice(0, 3).map(x => `${esc(x.city)} ${x.count}`).join(' · ')}` : '',
        ].filter(Boolean);
        await gx.lock(d.points, `<b>${R.people.length}</b> AKADEMİSYEN · <b>${R.unis.length}</b> ÜNİVERSİTE · <b>${firmTotal}</b> FİRMA`, insights);
        await closeStage(); if (my !== seq) return;
      }
      (d.notes || []).forEach(n => toast('warn', 'Not', n, 6000));
      const subjectTitle = MX.call?.title || MX.text.trim().slice(0, 140) + (MX.text.trim().length > 140 ? '…' : '');
      const ent = (x, kind, size) => kind === 'firm' ? [logo('firm', x, size), x.name, (x.cities || []).slice(0, 2).join(', ') || (x.sources || []).join(' · ')]
        : kind === 'uni' ? [logo('university', x, size), x.name, `${x.people.length} akademisyen: ${x.people.slice(0, 2).map(p => p.name).join(', ')}${x.people.length > 2 ? '…' : ''}`]
        : [logo('person', x, size), x.name, [x.title, x.institution].filter(Boolean).join(' · ')];
      const row = (r, ka, kb, n) => { const [lg, name, meta] = ent(r.a, ka, 'md');
        return `<article class="mx-rel" style="--d:${Math.min(n, 12) * 40}ms"><div class="mx-rel-main">${lg}<div><h4>${esc(name)}</h4><p class="meta">${esc(meta)}</p><div class="chips">${chips((r.a.keys || r.a.matched || []).slice(0, 5), 'hit')}</div>${ka === 'person' && r.a.topic?.[0] ? `<p class="evidence">${esc(r.a.topic[0].title)}</p>` : ''}</div></div>
          <div class="mx-rel-arm ${r.direct ? '' : 'weak'}"><i></i><span title="En yüksek uyum">%${r.best}</span><i></i></div>
          <div class="mx-rel-list">${r.items.map(x => { const [l2, n2, m2] = ent(x.b, kb, 'sm'); return `<div class="mx-rel-item">${l2}<span><strong>${esc(n2)}</strong><small class="muted">${esc(m2)}</small></span><b class="mx-pct ${x.sh.length ? '' : 'weak'}" title="Uyum oranı">%${x.pct}</b><span class="mx-rel-sh">${x.sh.length ? chips(x.sh.slice(0, 2), 'ghost') : `<span class="chip ${x.why === 'aynı il' ? 'hit' : 'ghost'}">${x.why || 'aynı metin'}</span>`}</span></div>`; }).join('')}</div></article>`; };
      const TABS = [['fu', 'Firma → Üniversite', 'firm', 'uni'], ['uf', 'Üniversite → Firma', 'uni', 'firm'], ['af', 'Akademisyen → Firma', 'person', 'firm'], ['fa', 'Firma → Akademisyen', 'firm', 'person']];
      content(`<div class="mx-subject"><span class="mx-subject-ic">${d.mode === 'call' ? '◎' : '?'}</span><div><p class="eyebrow">${d.mode === 'call' ? `ÇAĞRI${MX.call ? ' · ' + esc(MX.call.source) : ''}` : 'FİRMA SORUNU'}</p><h2>${esc(subjectTitle)}</h2>
          <p class="muted">Bu ${d.mode === 'call' ? 'çağrıya' : 'soruna'} uygun <b>${R.people.length}</b> akademisyen, <b>${R.unis.length}</b> üniversite ve <b>${firmTotal}</b> firma bulundu. ${MX.call ? link(MX.call.url, 'Çağrı duyurusu') : ''}</p>
          <div class="chips">${chips(d.terms, 'ghost')}</div></div></div>
        <div class="mx-tabs" role="tablist">${TABS.map(([k, l], i) => `<button type="button" role="tab" data-tab="${k}" class="${i ? '' : 'on'}">${l}<span>${R[k].length}</span></button>`).join('')}</div>
        <div id="mx-tab-body"></div>`);
      const show = k => {
        const [, label, ka, kb] = TABS.find(t => t[0] === k);
        $$('.mx-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === k));
        $('#mx-tab-body').innerHTML = R[k].length ? `<p class="hint" style="margin:0 0 12px">${label}: uyum oranına göre sıralı. Soldaki her kayıt için en uyumlu eşleşmeler sağda; ortak terim yoksa aynı metinle bulunan en uygun kayıtlar gösterilir.</p>${R[k].map((r, n) => row(r, ka, kb, n)).join('')}` : empty('∅', 'Eşleşme yok', 'Bu yönde ortak terimi olan kayıt bulunamadı; terimleri genelleştirin.');
      };
      $$('.mx-tabs button').forEach(b => b.onclick = () => show(b.dataset.tab));
      show('fu');
      toast('success', 'Eşleştirme hazır', `${R.people.length} akademisyen, ${R.unis.length} üniversite, ${firmTotal} firma.`);
    } catch (err) { await closeStage(); if (my === seq) content(empty('!', 'Eşleştirilemedi', esc(err.message))); toast('error', 'Eşleştir', err.message); }
    finally { if ($('#mx-run')) $('#mx-run').disabled = !MX.terms.length; }
  }

  /* ============================================================ FIRSATLAR (firma sonuç ekranı) */
  /* Hareket kuralları: yalnız transform/opacity, 150–400 ms, en çok 40 ms kademe, aynı anda en çok 12 öğe.
     Veri hareketi beklemeden yerine yazılır; hareket yalnız süslemedir. prefers-reduced-motion'da hiç oynatılmaz. */
  const calmMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const OEASE = 'cubic-bezier(.2,.8,.2,1)', BOUNCE = 'cubic-bezier(.34,1.56,.64,1)';
  /** Fareyi izleyen 3B eğim (yalnız fareli cihazda, azaltılmış harekette kapalı). */
  function tilt(els, max = 5) {
    if (calmMotion() || !matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    els.forEach(el => {
      el.classList.add('tilt');
      el.addEventListener('pointermove', e => {
        if (el.classList.contains('zoomed')) return;
        const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        el.style.transform = `perspective(1000px) rotateX(${(-y * max).toFixed(2)}deg) rotateY(${(x * max).toFixed(2)}deg)`;
      });
      el.addEventListener('pointerleave', () => { el.style.transform = ''; });
    });
  }
  /** Sahneyi yerinden büyüterek tam ekrana açar (FLIP); Esc, arka plan ya da düğme küçültür. */
  const ICON_GROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
  const ICON_SHRINK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>';
  function zoomable(stage, label) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'zoom-btn'; btn.setAttribute('aria-pressed', 'false');
    const paint = on => { btn.innerHTML = `${on ? ICON_SHRINK : ICON_GROW}<span>${on ? 'Küçült' : 'Büyüt'}</span>`; btn.setAttribute('aria-label', `${label}: ${on ? 'küçült' : 'büyüt'}`); btn.setAttribute('aria-pressed', on); };
    paint(false); stage.appendChild(btn);
    let ph = null, back = null;
    const key = e => { if (e.key === 'Escape' && !$('#drawer.open')) toggle(false); };
    function toggle(on) {
      if (on === stage.classList.contains('zoomed')) return;
      const r0 = stage.getBoundingClientRect();
      stage.style.transform = '';
      if (on) {
        ph = document.createElement('div'); ph.className = 'zoom-ph'; ph.style.height = r0.height + 'px'; stage.before(ph);
        back = document.createElement('div'); back.className = 'zoom-back'; back.onclick = () => toggle(false); document.body.appendChild(back);
        stage.classList.add('zoomed'); document.addEventListener('keydown', key); document.body.classList.add('noscroll');
        toast('info', label, 'Büyük görünüm. Esc ya da arka plana tıkla: küçült.', 2600);
      } else {
        stage.classList.remove('zoomed'); ph?.remove(); back?.remove(); ph = back = null;
        document.removeEventListener('keydown', key); document.body.classList.remove('noscroll');
      }
      paint(on);
      if (calmMotion()) return;
      const r1 = stage.getBoundingClientRect();
      stage.animate([{transformOrigin: 'top left', transform: `translate(${r0.left - r1.left}px, ${r0.top - r1.top}px) scale(${r0.width / r1.width}, ${r0.height / r1.height})`},
        {transformOrigin: 'top left', transform: 'none'}], {duration: on ? 420 : 300, easing: on ? BOUNCE : OEASE});
      if (back) back.animate([{opacity: 0}, {opacity: 1}], {duration: 260});
    }
    btn.onclick = e => { e.stopPropagation(); toggle(!stage.classList.contains('zoomed')); };
    stage.addEventListener('click', e => { if (!stage.classList.contains('zoomed') && !e.target.closest('[data-city],.cs-node,button,a,.cs-hud')) toggle(true); });
    return toggle;
  }
  /** Çekmece içeriği yaylanarak kayar. */
  const drawerIn = () => play($$('#drawer .drawer-body > div > *').slice(0, 10), [{transform: 'translateX(26px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, step: 35, delay: 60, easing: BOUNCE});
  const MQ = [];  // planlanmış hareketlerin [başlangıç, bitiş] aralıkları; aynı anda 12'den fazlası çakışmaz
  function play(els, frames, {dur = 300, step = 32, delay = 0, easing = OEASE} = {}) {
    if (calmMotion()) return;
    dur = Math.min(400, Math.max(150, dur)); step = Math.min(40, Math.max(0, step));
    const now = performance.now();
    for (let k = MQ.length - 1; k >= 0; k--) if (MQ[k][1] <= now) MQ.splice(k, 1);
    els.filter(Boolean).forEach((el, i) => {
      let at = now + delay + i * step;
      for (;;) { const over = MQ.filter(([a, b]) => a < at + dur && b > at); if (over.length < 12) break; at = Math.min(...over.map(o => o[1])); }
      MQ.push([at, at + dur]);
      el.animate(typeof frames === 'function' ? frames(el, i) : frames, {duration: dur, delay: at - now, easing, fill: 'backwards'});
    });
  }
  const trDate = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : ''; };
  const srcLine = items => `<p class="op-src"><span>Kaynak:</span> ${items.filter(Boolean).map(s => `${s.url ? link(s.url, s.label) : esc(s.label)}${s.date ? ` · alınma ${esc(trDate(s.date))}` : ' · alınma tarihi kayıtlı değil'}`).join(' &nbsp;·&nbsp; ')}</p>`;

  /* ------------------------------------------------------------ Ar-Ge haritası (3B sütunlu il haritası, SVG) */
  // İl merkezleri [enlem, boylam]; Türkiye sınırı Eşleştir sahnesindeki GX_TR ile aynıdır.
  const TR_XY = {'Adana': [37.0, 35.32], 'Adıyaman': [37.76, 38.28], 'Afyonkarahisar': [38.76, 30.54], 'Ağrı': [39.72, 43.05], 'Aksaray': [38.37, 34.03],
    'Amasya': [40.65, 35.83], 'Ankara': [39.93, 32.86], 'Antalya': [36.89, 30.71], 'Ardahan': [41.11, 42.7], 'Artvin': [41.18, 41.82], 'Aydın': [37.85, 27.85],
    'Balıkesir': [39.65, 27.89], 'Bartın': [41.64, 32.34], 'Batman': [37.88, 41.13], 'Bayburt': [40.26, 40.23], 'Bilecik': [40.14, 29.98], 'Bingöl': [38.88, 40.5],
    'Bitlis': [38.4, 42.11], 'Bolu': [40.74, 31.61], 'Burdur': [37.72, 30.29], 'Bursa': [40.19, 29.06], 'Çanakkale': [40.15, 26.41], 'Çankırı': [40.6, 33.62],
    'Çorum': [40.55, 34.95], 'Denizli': [37.78, 29.09], 'Diyarbakır': [37.91, 40.23], 'Düzce': [40.84, 31.16], 'Edirne': [41.68, 26.56], 'Elazığ': [38.67, 39.22],
    'Erzincan': [39.75, 39.49], 'Erzurum': [39.9, 41.27], 'Eskişehir': [39.78, 30.52], 'Gaziantep': [37.07, 37.38], 'Giresun': [40.91, 38.39], 'Gümüşhane': [40.46, 39.48],
    'Hakkari': [37.58, 43.74], 'Hatay': [36.4, 36.2], 'Iğdır': [39.92, 44.04], 'Isparta': [37.76, 30.55], 'İstanbul': [41.01, 28.98], 'İzmir': [38.42, 27.14],
    'Kahramanmaraş': [37.58, 36.94], 'Karabük': [41.2, 32.62], 'Karaman': [37.18, 33.22], 'Kars': [40.6, 43.1], 'Kastamonu': [41.38, 33.78], 'Kayseri': [38.72, 35.49],
    'Kırıkkale': [39.85, 33.51], 'Kırklareli': [41.73, 27.22], 'Kırşehir': [39.15, 34.16], 'Kilis': [36.72, 37.12], 'Kocaeli': [40.77, 29.94], 'Konya': [37.87, 32.48],
    'Kütahya': [39.42, 29.98], 'Malatya': [38.35, 38.31], 'Manisa': [38.61, 27.43], 'Mardin': [37.31, 40.74], 'Mersin': [36.81, 34.64], 'Muğla': [37.22, 28.36],
    'Muş': [38.74, 41.49], 'Nevşehir': [38.62, 34.71], 'Niğde': [37.97, 34.68], 'Ordu': [40.98, 37.88], 'Osmaniye': [37.07, 36.25], 'Rize': [41.02, 40.52],
    'Sakarya': [40.77, 30.4], 'Samsun': [41.29, 36.33], 'Siirt': [37.93, 41.94], 'Sinop': [41.95, 35.1], 'Sivas': [39.75, 37.02], 'Şanlıurfa': [37.16, 38.79],
    'Şırnak': [37.52, 42.46], 'Tekirdağ': [40.98, 27.51], 'Tokat': [40.31, 36.55], 'Trabzon': [41.0, 39.72], 'Tunceli': [39.11, 39.55], 'Uşak': [38.68, 29.41],
    'Van': [38.49, 43.38], 'Yalova': [40.65, 29.27], 'Yozgat': [39.82, 34.81], 'Zonguldak': [41.45, 31.79]};
  const foldTr = t => String(t || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');
  const PROV = Object.keys(TR_XY).map(k => [foldTr(k), k]).sort((a, b) => b[0].length - a[0].length);
  /** CORDIS/YÖK il yazımı ("Cankaya Ankara", "ISTANBUL") → il adı. */
  const province = raw => { const f = foldTr(raw); return (PROV.find(([k]) => new RegExp(`(^|[^a-z])${k}([^a-z]|$)`).test(f)) || [])[1] || ''; };
  const MAP = {W: 760, top: 196, kx: 36.6, ky: 19.5, lon0: 25.7, lat0: 42.2, depth: 14};
  const mapXY = (lat, lon) => [20 + (lon - MAP.lon0) * MAP.kx, MAP.top + (MAP.lat0 - lat) * MAP.ky];
  let ARGE = null;  // harita verisi (sayfa başına bir kez)

  function argeMapHTML(d) {
    const max = d.cities[0]?.count || 1, rank = Object.fromEntries(d.cities.map((c, i) => [c.city, i]));
    const outline = GX_TR.map(([lon, lat]) => mapXY(lat, lon).map(v => v.toFixed(1)).join(',')).join(' ');
    const side = GX_TR.map(([lon, lat]) => { const [x, y] = mapXY(lat, lon); return `${x.toFixed(1)},${(y + MAP.depth).toFixed(1)}`; }).join(' ');
    const cols = Object.entries(TR_XY).map(([city, [lat, lon]]) => ({city, x: mapXY(lat, lon)[0], y: mapXY(lat, lon)[1], n: (d.cities.find(c => c.city === city) || {}).count || 0}))
      .sort((a, b) => a.y - b.y);
    const col = c => {
      if (!c.n) return `<ellipse class="am-dot" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" rx="2.6" ry="1.4"><title>${esc(c.city)}: Ar-Ge/tasarım merkezi yok</title></ellipse>`;
      const h = 5 + 168 * c.n / max, r = 5.4, ry = 2.5, k = rank[c.city], tone = k === 0 ? 'top1' : k < 5 ? 'top' : 'base';
      return `<g class="am-col ${tone}" data-city="${esc(c.city)}" tabindex="0" role="button" aria-label="${esc(c.city)}: ${c.n} firma. Firmalarını aç.">
        <title>${esc(c.city)} · ${c.n} firma</title>
        <g class="am-body" style="transform-origin:${c.x.toFixed(1)}px ${c.y.toFixed(1)}px">
          <ellipse class="am-shadow" cx="${(c.x + 3).toFixed(1)}" cy="${(c.y + 1).toFixed(1)}" rx="${r + 2}" ry="${ry + 1}"/>
          <rect class="am-side" x="${(c.x - r).toFixed(1)}" y="${(c.y - h).toFixed(1)}" width="${2 * r}" height="${h.toFixed(1)}"/>
          <ellipse class="am-side" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" rx="${r}" ry="${ry}"/>
          <ellipse class="am-cap" cx="${c.x.toFixed(1)}" cy="${(c.y - h).toFixed(1)}" rx="${r}" ry="${ry}"/></g></g>`;
    };
    const placed = [];
    const tags = d.cities.slice(0, 5).map(c => { const [lat, lon] = TR_XY[c.city] || []; if (lat === undefined) return null; const [x, y] = mapXY(lat, lon), h = 5 + 168 * c.count / max;
      return {c, x, base: y - h, w: `${c.city} ${c.count.toLocaleString('tr')}`.length * 6.4 + 20}; }).filter(Boolean)
      .sort((a, b) => b.base - a.base).map(t => {
        let top = t.base - 30;
        for (let moved = true; moved;) { moved = false; for (const o of placed) if (Math.abs(o.x - t.x) < (o.w + t.w) / 2 + 4 && Math.abs(o.top - top) < 22) { top = o.top - 23; moved = true; } }
        placed.push({x: t.x, w: t.w, top});
        const lead = top + 19 < t.base - 2 ? `<line class="am-lead-line" x1="${t.x.toFixed(1)}" y1="${(top + 19).toFixed(1)}" x2="${t.x.toFixed(1)}" y2="${(t.base - 2).toFixed(1)}"/>` : '';
        return `<g class="am-tag" style="transform-origin:${t.x.toFixed(1)}px ${(top + 19).toFixed(1)}px">${lead}<rect x="${(t.x - t.w / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${t.w.toFixed(1)}" height="19" rx="9.5"/><text x="${t.x.toFixed(1)}" y="${(top + 13).toFixed(1)}">${esc(t.c.city)} <tspan>${t.c.count.toLocaleString('tr')}</tspan></text></g>`;
      }).join('');
    const list = (rows, cls = '') => rows.map(c => `<li class="${cls}"><button type="button" data-city="${esc(c.city)}"><span>${esc(c.city)}</span><b>${c.count.toLocaleString('tr')}</b><i style="--w:${(c.count / max).toFixed(3)}"></i></button></li>`).join('');
    return `<div class="am-info"><h4>Ar-Ge'nin haritası</h4>
        <p class="am-lead"><b>${d.total.toLocaleString('tr')}</b> firma, ${d.cities.length} ilde Ar-Ge ya da tasarım merkezi işletiyor.</p>
        <ol class="am-list">${list(d.cities.slice(0, 7))}${list(d.cities.slice(7), 'more')}</ol>
        ${d.cities.length > 7 ? `<button type="button" class="link-btn am-more" aria-expanded="false">Tüm iller (${d.cities.length}) ›</button>` : ''}
        <p class="am-note">${esc(d.note)} Bir ile tıkla, firmalarını aç.</p>
        ${srcLine([{label: d.source, date: d.date}])}</div>
      <div class="am-stage"><svg viewBox="0 -30 ${MAP.W} 390" role="group" aria-label="Türkiye: il başına Ar-Ge ve tasarım merkezi işleten firma sayısı">
        <defs><linearGradient id="amTeal" x1="0" x2="1"><stop offset="0" stop-color="#2fb7a6"/><stop offset=".45" stop-color="#5fd0c0"/><stop offset="1" stop-color="#14897b"/></linearGradient>
          <linearGradient id="amBlue" x1="0" x2="1"><stop offset="0" stop-color="#2f74b8"/><stop offset=".45" stop-color="#5f9fd8"/><stop offset="1" stop-color="#245d98"/></linearGradient>
          <linearGradient id="amIndigo" x1="0" x2="1"><stop offset="0" stop-color="#2a2fc9"/><stop offset=".45" stop-color="#5157f0"/><stop offset="1" stop-color="#1e22a0"/></linearGradient>
          <radialGradient id="amGlow"><stop offset="0" stop-color="#22d3ee" stop-opacity=".22"/><stop offset="1" stop-color="#22d3ee" stop-opacity="0"/></radialGradient>
          <pattern id="amGrid" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#7dd3fc" fill-opacity=".18"/></pattern></defs>
        <rect x="-40" y="-30" width="${MAP.W + 80}" height="420" fill="url(#amGrid)"/>
        <ellipse cx="380" cy="${MAP.top + 70}" rx="400" ry="130" fill="url(#amGlow)"/>
        <polygon class="am-slab-side" points="${side}"/><polygon class="am-slab" points="${outline}"/>
        <g class="am-cols">${cols.map(col).join('')}</g><g class="am-rings"></g><g class="am-tags">${tags}</g><g class="am-tip" aria-hidden="true"></g></svg></div>`;
  }
  async function argeMap(box) {
    try { ARGE = ARGE || await api('/api/opportunities/map'); } catch (err) { box.innerHTML = `<p class="muted pad">Harita okunamadı: ${esc(err.message)}</p>`; return; }
    if (!box.isConnected) return;
    box.innerHTML = argeMapHTML(ARGE);
    const open = c => openCity(c);
    $$('[data-city]', box).forEach(el => {
      el.addEventListener('click', () => open(el.dataset.city));
      el.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && el.tagName !== 'BUTTON') { e.preventDefault(); open(el.dataset.city); } });
    });
    const more = $('.am-more', box);
    if (more) more.onclick = () => { const on = box.classList.toggle('all'); more.setAttribute('aria-expanded', on); more.textContent = on ? 'Daha az ›' : `Tüm iller (${ARGE.cities.length}) ›`; };
    // Sütunlar tabandan büyür (büyükten küçüğe), çubuklar soldan dolar, etiketler en son belirir
    const bodies = $$('.am-col', box).sort((a, b) => (ARGE.cities.findIndex(c => c.city === a.dataset.city)) - (ARGE.cities.findIndex(c => c.city === b.dataset.city))).map(g => $('.am-body', g));
    // Harita 3B eğimle yere iner; sütunlar yaylanarak yükselir; çubuklar dolar; etiketler zıplar
    play([$('.am-stage svg', box)], [{transform: 'perspective(1100px) rotateX(42deg) scale(.9)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 400, easing: BOUNCE});
    play(bodies, [{transform: 'scaleY(0)', opacity: 0}, {transform: 'scaleY(1)', opacity: 1}], {dur: 400, step: 24, delay: 120, easing: BOUNCE});
    play($$('.am-list li:not(.more)', box), [{transform: 'translateX(-18px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, step: 35, easing: BOUNCE});
    play($$('.am-list li:not(.more) i', box), el => [{transform: 'scaleX(0)'}, {transform: `scaleX(${el.style.getPropertyValue('--w')})`}], {dur: 400, step: 40, delay: 120, easing: BOUNCE});
    play($$('.am-tag', box), [{transform: 'translateY(10px) scale(.6)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 360, step: 40, delay: 520, easing: BOUNCE});
    tilt([$('.am-stage', box)], 8);
    zoomable($('.am-stage', box), "Ar-Ge haritası");
    // Sütunun üstüne gelince il ve sayı balonu; listedeki satır da yanar
    const tip = $('.am-tip', box), byCity = Object.fromEntries(ARGE.cities.map(c => [c.city, c.count]));
    const hover = city => {
      $$('.am-list button', box).forEach(b => b.classList.toggle('lit', b.dataset.city === city));
      if (!city || !TR_XY[city]) { tip.innerHTML = ''; return; }
      const [x, y] = mapXY(...TR_XY[city]), h = 5 + 168 * (byCity[city] || 0) / (ARGE.cities[0]?.count || 1), txt = `${city} · ${(byCity[city] || 0).toLocaleString('tr')} firma · tıkla`, w = txt.length * 6.6 + 22;
      tip.innerHTML = `<g style="transform-origin:${x.toFixed(1)}px ${(y - h - 8).toFixed(1)}px"><rect x="${(x - w / 2).toFixed(1)}" y="${(y - h - 36).toFixed(1)}" width="${w.toFixed(1)}" height="24" rx="12"/><text x="${x.toFixed(1)}" y="${(y - h - 20).toFixed(1)}">${esc(txt)}</text></g>`;
      play([tip.firstChild], [{transform: 'translateY(8px) scale(.5)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 260, easing: BOUNCE});
    };
    $$('.am-col', box).forEach(g => { g.addEventListener('pointerenter', () => hover(g.dataset.city)); g.addEventListener('focus', () => hover(g.dataset.city)); g.addEventListener('pointerleave', () => hover(null)); g.addEventListener('blur', () => hover(null)); });
    $$('.am-list button', box).forEach(b => { b.addEventListener('pointerenter', () => hover(b.dataset.city)); b.addEventListener('pointerleave', () => hover(null)); });
  }
  /** Haritada illeri yakar (konsorsiyum düğümü, tamamlayıcı üniversite). */
  function mapHot(cities) {
    const g = $('#argemap .am-rings'); if (!g) return;
    $$('#argemap .am-col.hot').forEach(c => c.classList.remove('hot'));
    const list = [...new Set((cities || []).map(province).filter(Boolean))];
    g.innerHTML = list.map(c => { const [x, y] = mapXY(...TR_XY[c]); return `<g class="am-ring" style="transform-origin:${x.toFixed(1)}px ${y.toFixed(1)}px"><ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="13" ry="6"/></g>`; }).join('');
    list.forEach(c => $(`#argemap .am-col[data-city="${CSS.escape(c)}"]`)?.classList.add('hot'));
    play($$('.am-ring', g), [{transform: 'scale(.2)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 360, step: 40, easing: BOUNCE});
    const live = $('#opps-live'); if (live) live.textContent = list.length ? `Haritada vurgulanan il: ${list.join(', ')}` : '';
  }
  async function openCity(city) {
    openDrawer(city, 'AR-GE / TASARIM MERKEZİ OLAN FİRMALAR', skeleton(5));
    let d; try { d = await api('/api/opportunities/map/' + encodeURIComponent(city)); } catch (err) { $('#drawer .drawer-body').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const body = $('#drawer .drawer-body'); if (!body) return;
    body.innerHTML = `${srcLine([{label: d.source, date: d.date}])}<div class="list">${d.items.map((f, i) => `<button type="button" class="row" data-i="${i}">${logo('firm', f, 'sm')}<span><strong>${esc(f.name)}</strong><small>${esc(f.sources.join(' · '))}</small><small class="muted">${esc(f.sectors.join(', '))}</small></span></button>`).join('') || '<p class="muted">Bulunamadı.</p>'}</div>`;
    $$('.row', body).forEach(b => b.onclick = () => { closeDrawer(); openFirm(d.items[b.dataset.i].id); window.scrollTo({top: 0, behavior: calmMotion() ? 'auto' : 'smooth'}); });
    play($$('.row', body).slice(0, 12), [{transform: 'translateX(24px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, step: 30, easing: BOUNCE});
  }

  /* ------------------------------------------------------------ bölüm iskeleti ve segmentli seçici */
  const OPP_TABS = [['consortium', 'Konsorsiyum'], ['complement', 'Tamamlayıcı firma'], ['lab', 'Akredite laboratuvar'], ['regulation', 'Regülasyon']];
  function opportunities(f, my) {
    const box = $('#opps'); if (!box) return;
    const cache = {};
    box.innerHTML = `<div class="opps-head"><span class="step">03</span><h3 id="opps-h">Fırsatlar</h3><span class="muted small">Kural ve terim ağırlığıyla; yalnız indirilmiş açık veri dosyalarından.</span></div>
      <div class="argemap" id="argemap">${skeleton(2)}</div>
      <div class="seg" role="tablist" aria-label="Fırsat türü">${OPP_TABS.map(([k, l], i) => `<button type="button" role="tab" id="seg-${k}" data-k="${k}" aria-selected="${!i}" aria-controls="opp-body" tabindex="${i ? -1 : 0}">${l}</button>`).join('')}<i class="seg-ink" aria-hidden="true"></i></div>
      <div id="opp-body" class="opp-body" role="tabpanel" aria-labelledby="seg-consortium" tabindex="-1"></div><p class="sr-only" id="opps-live" aria-live="polite"></p>`;
    argeMap($('#argemap'));
    const tabs = $$('.seg [role=tab]', box), ink = $('.seg-ink', box);
    let shown = 0;
    const moveInk = b => { ink.style.height = b.offsetHeight + 'px'; ink.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px) scaleX(${b.offsetWidth / 100})`; };
    const show = async (k, focus = false) => {
      const b = tabs.find(t => t.dataset.k === k);
      tabs.forEach(t => { const on = t === b; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; });
      if (focus) b.focus();
      moveInk(b);
      const body = $('#opp-body'); body.setAttribute('aria-labelledby', b.id);
      if (shown++) MQ.length = 0;  // önceki sekmenin planlı hareketleri yenilerini bekletmesin
      mapHot([]);
      if (k === 'lab' && cache.lab?.missing) { body.innerHTML = labHTML(f); bindLab(body); play([body.firstElementChild], [{transform: 'scale(.92)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, easing: BOUNCE}); return; }
      const fresh = !cache[k];
      if (!cache[k]) {
        body.innerHTML = skeleton(4);
        try { cache[k] = await api(`/api/firms/${f.id}/opportunities/${k}`); }
        catch (err) { if (b.getAttribute('aria-selected') === 'true') body.innerHTML = empty('!', 'Okunamadı', esc(err.message)); return; }
      }
      if (my !== seq || b.getAttribute('aria-selected') !== 'true') return;
      if (k === 'lab' && cache.lab.missing) { show('lab'); return; }
      ({consortium: renderConsortium, complement: renderComplement, regulation: renderRegulation, lab: renderLabs})[k](body, cache[k], f);
      play([body], [{transform: 'translateY(12px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 280, easing: BOUNCE});
      if (fresh) {
        const c = cache[k], msg = {consortium: () => c.projects.length ? `${c.projects.length} benzer AB projesi, ${c.nodes.length} kurum bulundu.` : 'Benzer AB projesi bulunamadı.',
          complement: () => c.items.length ? `${c.items.length} firma–üniversite üçlüsü bulundu.` : 'Tamamlayıcı firma bulunamadı.',
          regulation: () => c.matched ? `${c.matched} düzenleme firmanla eşleşti.` : 'Eşleşen düzenleme yok; tümü listelendi.',
          lab: () => c.items.length ? `${c.items.length} akredite laboratuvar eşleşti.` : 'Eşleşen akredite laboratuvar bulunamadı.'}[k]();
        toast(/bulunamad|yok/.test(msg) ? 'warn' : 'success', b.textContent, msg, 2600);
      }
    };
    tabs.forEach((t, i) => {
      t.onclick = () => show(t.dataset.k);
      t.onkeydown = e => {
        const j = {ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1}[e.key];
        if (j === undefined) return;
        e.preventDefault(); show(tabs[(j + tabs.length) % tabs.length].dataset.k, true);
      };
    });
    requestAnimationFrame(() => { moveInk(tabs[0]); ink.classList.add('ready'); });
    show('consortium');
  }
  const ASIST = 'https://asist.turkak.org.tr/tr/accreditation/accreditationagencysearch';
  const labHTML = f => {
    const kws = f.lab_keywords || [];
    return `<div class="op-empty lab-box"><span class="empty-icon">⚗</span><h4>Akredite laboratuvarı TÜRKAK'ta ara</h4>
    <p>TÜRKAK listeyi indirilebilir vermiyor; arama yalnız ASİST ekranında. Firmanın konu kelimesine tıkla: kelime kopyalanır, ASİST açılır — <b>Anahtar Kelime</b> kutusuna yapıştır, <b>Kuruluş Türü</b>nde Deney ya da Kalibrasyon seç.</p>
    ${kws.length ? `<div class="lab-kws">${kws.map(k => `<button type="button" class="chip lab-kw" data-k="${esc(k)}">${esc(k)} <span aria-hidden="true">↗</span></button>`).join('')}</div>`
      : '<p class="muted">Bu firmanın metninde sözlükte bulunan konu kelimesi yok; ASİST\'te ürün ya da deney adıyla arayın.</p>'}
    <p class="muted small">Kaynak: ${link(ASIST, 'TÜRKAK ASİST — Akredite Kuruluş Arama')} · kelimeler firmanın kendi metninden, kural tabanlı.</p></div>`;
  };
  function renderLabs(body, d, f) {
    const card = (x, i) => `<article class="lab ${x.own ? 'own' : ''}" style="--d:${Math.min(i, 12) * 35}ms">
      <header><span class="badge ${x.type === 'Kalibrasyon' ? 'teal' : ''}">${esc(x.type)}</span>${x.own ? '<span class="badge gold">Firmanın kendi laboratuvarı</span>' : ''}<span class="muted small">${esc(x.code)} · ${esc(x.city)}</span></header>
      <h4>${esc(x.name)}</h4>
      ${x.matched.length ? `<div class="chips">${chips(x.matched, 'hit')}</div>` : ''}
      ${x.scope_hits.length ? `<ul class="works">${x.scope_hits.map(s => `<li>${esc(s.slice(0, 180))}</li>`).join('')}</ul>` : x.has_scope ? '' : '<p class="muted small">Kapsam metni alınamadı; ad üzerinden eşleşti.</p>'}
      <footer class="muted small">${esc(x.standard)}${x.validity ? ` · geçerlilik ${esc(x.validity)}` : ''} ${link(x.cert, 'Sertifika ve kapsam')} ${x.website ? link(/^https?:/.test(x.website) ? x.website : 'https://' + x.website, 'Web') : ''}</footer></article>`;
    body.innerHTML = (d.items.length ? `<p class="hint op-hint">${d.total.toLocaleString('tr')} akredite laboratuvar içinde, ${esc(f.name)} konusuyla eşleşenler. Kalibrasyon ve deney kapsamı TÜRKAK sertifikasından.</p><div class="labs">${d.items.map(card).join('')}</div>`
      : `<div class="op-empty"><span class="empty-icon">⚗</span><h4>${esc(d.note)}</h4></div>${labHTML(f)}`) +
      srcLine([d.source]);
    bindLab(body);
  }
  function bindLab(body) {
    $$('.lab-kw', body).forEach(b => b.onclick = async () => {
      const k = b.dataset.k;
      try { await navigator.clipboard.writeText(k); toast('success', 'Kopyalandı', `"${k}" — ASİST'te Anahtar Kelime kutusuna yapıştır.`, 3500); }
      catch { toast('info', 'ASİST', `Anahtar Kelime kutusuna "${k}" yaz.`, 3500); }
      window.open(ASIST, '_blank', 'noopener');
    });
  }

  /* ------------------------------------------------------------ A2 Konsorsiyum (CORDIS) */
  const progName = p => p.programme === 'HORIZON' ? 'Horizon Europe' : 'H2020';
  const yrs = p => `${(p.start || '').slice(0, 4)}–${(p.end || '').slice(0, 4)}`;
  const ROLE = {coordinator: 'Koordinatör', participant: 'Ortak', partner: 'Ortak', thirdparty: 'Üçüncü taraf', associatedpartner: 'İlişkili ortak'};
  const OTYPE = {HES: 'Üniversite', REC: 'Araştırma kurumu', PRC: 'Firma', PUB: 'Kamu', OTH: 'Diğer'};
  /** Proje ayrıntısı: özet, konu etiketleri, tüm katılımcılar (CORDIS). */
  function openProject(p, d) {
    const orgs = p.orgs || [], tr = orgs.filter(o => o.country === 'TR'), other = orgs.filter(o => o.country !== 'TR');
    const org = o => `<li class="pd-org ${o.country === 'TR' ? 'tr' : ''}"><span class="pd-cc">${esc(o.country || '—')}</span><span><b>${esc(o.name)}</b><small>${esc([OTYPE[o.type] || o.type, o.city].filter(Boolean).join(' · '))}</small></span>${o.role === 'coordinator' ? '<span class="badge gold">Koordinatör</span>' : `<span class="muted small">${esc(ROLE[o.role] || o.role || '')}</span>`}</li>`;
    openDrawer(p.acronym || p.id, `${progName(p)} · ${yrs(p)}`, `<div class="pd">
      <p class="pd-title">${esc(p.title)}</p>
      <div class="pd-meta"><span class="badge">${progName(p)}</span>${p.status ? `<span class="badge ${p.status === 'SIGNED' ? 'teal' : ''}">${p.status === 'SIGNED' ? 'Sürüyor' : p.status === 'CLOSED' ? 'Bitti' : esc(p.status)}</span>` : ''}${p.firm_in ? '<span class="badge gold">Bu firma yer aldı</span>' : ''}<span class="muted small">${esc(trDate(p.start))} – ${esc(trDate(p.end))}</span></div>
      ${p.matched.length ? `<section><h5>Neden çıktı?</h5><p class="small">Firmanın terimleri bu projede geçiyor:</p><div class="chips">${chips(p.matched, 'hit')}</div></section>` : ''}
      <section><h5>Özet</h5><p class="small pd-obj">${p.objective ? esc(p.objective) + (p.objective.length >= 500 ? '…' : '') : '<span class="muted">CORDIS kaydında özet yok.</span>'}</p>${p.objective?.length >= 500 ? '<p class="muted small">CORDIS özetinin ilk 500 karakteri; tamamı kaynakta.</p>' : ''}</section>
      ${p.scivoc?.length ? `<section><h5>Konu etiketleri (EuroSciVoc)</h5><div class="chips">${chips(p.scivoc, 'ghost')}</div></section>` : ''}
      <section><h5>Türk katılımcılar <span class="count">${tr.length}</span></h5><ul class="pd-orgs">${tr.map(org).join('') || '<li class="muted small">Bulunamadı.</li>'}</ul></section>
      <section><h5>Yabancı ortaklar <span class="count">${other.length}</span></h5><ul class="pd-orgs">${other.map(org).join('') || '<li class="muted small">Bulunamadı.</li>'}</ul>${orgs.length >= 40 ? '<p class="muted small">İlk 40 katılımcı; tamamı kaynakta.</p>' : ''}</section>
      ${srcLine([{label: 'CORDIS proje sayfası', url: p.url, date: d.source.date}])}</div>`);
    drawerIn();
  }
  function renderConsortium(body, d, f) {
    if (!d.projects.length) { body.innerHTML = `<div class="op-empty"><h4>Bulunamadı</h4><p>${esc(d.note)}</p></div>`; return; }
    // Geniş tuval: etiketler kenarda kesilmez. Düğümler yarım adım kaydırılır; tepede/dipte üst üste binmez.
    const W = 1000, H = 560, cx = W / 2, cy = H / 2 - 8, R = 196, N = d.nodes.length;
    const P = Object.fromEntries(d.projects.map(p => [p.id, p]));
    const nodes = d.nodes.map((n, i) => { const a = -Math.PI / 2 + 2 * Math.PI * (i + .5) / N; return {...n, a, px: cx + Math.cos(a) * R, py: cy + Math.sin(a) * R}; });
    const short = (s, n = 24) => s.length > n ? s.slice(0, n - 1) + '…' : s;
    const edge = (n, i) => { const len = Math.ceil(Math.hypot(n.px - cx, n.py - cy)); return `<line class="cs-edge ${n.kind}" data-i="${i}" x1="${cx}" y1="${cy}" x2="${n.px.toFixed(1)}" y2="${n.py.toFixed(1)}" data-len="${len}" style="stroke-dasharray:${len}px"/>`; };
    const node = (n, i) => {
      const r = 7 + Math.min(n.projects.length, 6) * 1.6, c = Math.cos(n.a), s = Math.sin(n.a);
      const side = c > .3 ? 'start' : c < -.3 ? 'end' : 'middle';
      const lx = n.px + c * (r + 7), ly = n.py + s * (r + (side === 'middle' ? 13 : 7)) + 4;
      return `<g class="cs-node ${n.kind}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(n.name)}, ${n.kind === 'tr' ? esc(n.city || 'Türkiye') : esc(n.country)}: ${n.projects.length} proje. Projeleri aç." style="transform-origin:${n.px.toFixed(1)}px ${n.py.toFixed(1)}px">
        <title>${esc(n.name)} · ${n.projects.length} proje</title><circle class="cs-halo" cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${(r + 6).toFixed(1)}"/><circle cx="${n.px.toFixed(1)}" cy="${n.py.toFixed(1)}" r="${r.toFixed(1)}"/>
        <text x="${n.px.toFixed(1)}" y="${(n.py + 3.5).toFixed(1)}" class="cs-n">${n.projects.length}</text>
        <text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${side}" class="cs-label">${esc(short(n.name))}${n.kind === 'eu' ? ` · ${esc(n.country)}` : ''}</text></g>`;
    };
    const projCard = (p, i) => `<article class="cs-proj" data-id="${esc(p.id)}" style="--i:${i}"><header><b>${esc(p.acronym || p.id)}</b><span class="badge">${progName(p)}</span><span class="muted small">${esc(yrs(p))}</span>${p.firm_in ? '<span class="badge gold">Bu firma yer aldı</span>' : ''}</header>
      <p>${esc(p.title)}</p>${p.matched.length ? `<div class="chips">${chips(p.matched, 'hit')}</div>` : ''}
      <p class="muted small">${p.tr.length ? `${esc(p.tr.slice(0, 3).join(', '))}${p.partners.length ? ` ve ${esc(p.partners.slice(0, 3).join(', '))}` : ''} bu projede birlikte çalışmış.` : ''}</p>
      <footer>${srcLine([{label: 'CORDIS', url: p.url, date: d.source.date}])}<button type="button" class="more-btn" aria-label="${esc(p.acronym || p.id)} ayrıntısı">Ayrıntı <span aria-hidden="true">›</span></button></footer></article>`;
    const wireCards = root => $$('.cs-proj', root).forEach(a => {
      const go = () => openProject(P[a.dataset.id], d);
      $('.more-btn', a).onclick = e => { e.stopPropagation(); go(); };
      a.onclick = e => { if (!e.target.closest('a,button')) go(); };
    });
    body.innerHTML = `${d.own.length ? `<p class="op-flag">Bu firma ${esc(d.own.slice(0, 3).join(', '))} projesinde yer aldı.</p>` : ''}
      <div class="cs-grid"><div class="cs-stage"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Firma ortada; benzer AB projelerindeki Türk üniversiteleri ve yabancı ortaklar halkada">
          <defs><radialGradient id="csCore" cx=".35" cy=".3"><stop offset="0" stop-color="#6f8cff"/><stop offset="1" stop-color="#1c34b0"/></radialGradient>
            <radialGradient id="csTr" cx=".35" cy=".3"><stop offset="0" stop-color="#5fe0cf"/><stop offset="1" stop-color="#0b7f72"/></radialGradient>
            <radialGradient id="csEu" cx=".35" cy=".3"><stop offset="0" stop-color="#9ab0ff"/><stop offset="1" stop-color="#3a52c9"/></radialGradient></defs>
          <ellipse class="cs-floor" cx="${cx}" cy="${cy + R + 28}" rx="${R * 1.05}" ry="18"/>
          <circle class="cs-orbit" cx="${cx}" cy="${cy}" r="${R}"/><circle class="cs-orbit in" cx="${cx}" cy="${cy}" r="${R * .55}"/>${nodes.map(edge).join('')}
          <g class="cs-core" style="transform-origin:${cx}px ${cy}px"><circle cx="${cx}" cy="${cy}" r="40"/><text x="${cx}" y="${cy + 4}">${esc(short(f.name, 14))}</text></g>
          ${nodes.map(node).join('')}</svg>
          <div class="cs-hud" aria-live="polite"><b>${esc(f.name)}</b><span>${d.projects.length} benzer AB projesi · ${nodes.filter(n => n.kind === 'tr').length} Türk üniversitesi · ${nodes.filter(n => n.kind === 'eu').length} yabancı ortak</span><small>Bir kuruma tıkla</small></div>
          <p class="cs-legend"><span class="tr"></span>Türk üniversitesi <span class="eu"></span>Yabancı ortak <span class="muted">· içindeki sayı = eşleşen proje · tıkla, projelerini aç</span></p></div>
        <aside class="cs-side" aria-live="polite"><h4>Firma terimleriyle eşleşen projeler <span class="count">${d.projects.length}</span></h4><div class="cs-list">${d.projects.map(projCard).join('')}</div></aside></div>
      <p class="op-src muted">Açık çağrı önerilmez; geçmiş ve süren H2020 / Horizon Europe projeleri gösterilir. ${srcLine([{label: d.source.label, url: 'https://cordis.europa.eu/projects', date: d.source.date}, d.source.license?.url ? {label: 'Lisans: ' + d.source.license.name, url: d.source.license.url, date: d.source.date} : null])}</p>`;
    const side = $('.cs-side', body), svg = $('svg', body), stage = $('.cs-stage', body), hud = $('.cs-hud', body);
    wireCards(side);
    const light = i => { svg.classList.toggle('hovering', i !== null); $$('.cs-edge', svg).forEach(l => l.classList.toggle('lit', +l.dataset.i === i)); };
    const select = i => {
      const n = nodes[i];
      $$('.cs-node', svg).forEach(g => g.classList.toggle('on', +g.dataset.i === i));
      const shared = new Set(nodes.filter((m, j) => j !== i && m.projects.some(p => n.projects.includes(p))).map(m => m.name));
      $$('.cs-node', svg).forEach(g => g.classList.toggle('dim', +g.dataset.i !== i && !shared.has(nodes[+g.dataset.i].name)));
      side.innerHTML = `<button type="button" class="link-btn cs-back">‹ Tüm projeler</button><h4>${esc(n.name)} <span class="count">${n.projects.length}</span></h4>
        <p class="muted small">${n.kind === 'tr' ? esc(n.city || 'Türkiye') : esc(n.city ? `${n.city}, ${n.country}` : n.country)}${shared.size ? ` · Birlikte çalıştıkları: ${esc([...shared].slice(0, 5).join(', '))}` : ''}</p>
        <div class="cs-list">${n.projects.map(id => P[id]).filter(Boolean).map(projCard).join('')}</div>`;
      wireCards(side);
      $('.cs-back', side).onclick = () => { renderConsortium(body, d, f); };
      play([side], [{transform: 'translateX(28px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, easing: BOUNCE});
      play($$('.cs-proj', side).slice(0, 8), [{transform: 'translateY(14px) scale(.96)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 300, step: 35, delay: 60, easing: BOUNCE});
      play([$(`.cs-node[data-i="${i}"]`, svg)], [{transform: 'scale(1)'}, {transform: 'scale(1.35)'}, {transform: 'scale(1)'}], {dur: 360, easing: BOUNCE});
      if (n.kind === 'tr') mapHot([n.city]); else mapHot([]);
      hud.innerHTML = `<b>${esc(n.name)}</b><span>${esc(n.kind === 'tr' ? n.city || 'Türkiye' : [n.city, n.country].filter(Boolean).join(', '))} · ${n.projects.length} proje${shared.size ? ` · ${shared.size} ortakla` : ''}</span><button type="button" class="more-btn">Projelerini gör <span aria-hidden="true">↓</span></button>`;
      $('button', hud).onclick = () => { if (stage.classList.contains('zoomed')) zoom(false); side.scrollIntoView({behavior: calmMotion() ? 'auto' : 'smooth', block: 'start'}); };
      play([hud], [{transform: 'translateY(-10px) scale(.9)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, easing: BOUNCE});
      toast('success', n.name, `${n.projects.length} proje listelendi.`, 2200);
    };
    $$('.cs-node', svg).forEach(g => {
      const i = +g.dataset.i;
      g.addEventListener('click', () => select(i));
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(i); } });
      g.addEventListener('pointerenter', () => light(i)); g.addEventListener('pointerleave', () => light(null));
      g.addEventListener('focus', () => light(i)); g.addEventListener('blur', () => light(null));
    });
    // Sahne 3B eğimle iner; firma ortada zıplar; kenarlar merkezden çizilir; düğümler yaylanarak belirir.
    play([svg], [{transform: 'perspective(900px) rotateX(38deg) scale(.9)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 400, easing: BOUNCE});
    play([$('.cs-core', svg)], [{transform: 'scale(.3)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 380, delay: 80, easing: BOUNCE});
    play($$('.cs-edge', svg), el => [{strokeDashoffset: `${el.dataset.len}px`}, {strokeDashoffset: '0px'}], {dur: 360, step: 24, delay: 160});
    play($$('.cs-node', svg), [{transform: 'scale(0)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 360, step: 26, delay: 260, easing: BOUNCE});
    play($$('.cs-proj', side).slice(0, 6), [{transform: 'perspective(700px) rotateX(-24deg) translateY(12px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 340, step: 40, delay: 120, easing: BOUNCE});
    tilt([stage], 5);
    const zoom = zoomable(stage, 'Konsorsiyum ağı');
    play([hud], [{transform: 'translateY(-10px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, delay: 300, easing: BOUNCE});
    mapHot(nodes.filter(n => n.kind === 'tr').map(n => n.city));
  }

  /* ------------------------------------------------------------ A1 Tamamlayıcı firma */
  /** Üçlü ayrıntısı: A'nın terimleri, üniversitenin patent/proje kanıtı, B firması. */
  function openTrio(x, d) {
    const e = x.evidence, u = x.university, b = x.b;
    const pat = p => `<li><span class="pat-year">${esc(p.year || '')}</span><span>${link(p.url, p.title || 'Patent')}${p.inventors?.length ? `<small>Buluş sahipleri: ${esc(p.inventors.join(', '))}</small>` : ''}${p.hit?.length ? `<span class="chips">${chips(p.hit, 'hit')}</span>` : ''}</span></li>`;
    const prj = p => `<li><span class="pat-year">${esc((p.start || '').slice(0, 4))}</span><span>${link(p.url, p.acronym || 'CORDIS')} <small>${esc(p.title)}</small>${p.hit?.length ? `<span class="chips">${chips(p.hit, 'hit')}</span>` : ''}</span></li>`;
    openDrawer(`${d.a.name} + ${b.name}`, `ORTAK ÜNİVERSİTE: ${u.name}`, `<div class="td">
      <ol class="td-chain">
        <li class="td-a"><b>A</b><div><strong>${esc(d.a.name)}</strong><small>${esc(d.a.sectors.join(', ') || d.a.sources.join(' · '))}</small><p class="small">Üniversiteyle ortak terimleri:</p><div class="chips">${chips(x.a_terms, 'hit')}</div></div></li>
        <li class="td-u"><b>Ü</b><div><strong>${esc(u.name)}</strong><small>${esc(u.city || '')}</small>${u.website ? `<p class="small">${link(u.website, 'Web sitesi')}</p>` : ''}
          ${e.teacher ? `<p class="small"><span class="muted">Konuya en yakın buluş sahibi:</span> <b>${esc(e.teacher)}</b></p>` : ''}
          ${(e.patents || []).length ? `<h5>Patentleri</h5><ul class="td-list">${e.patents.map(pat).join('')}</ul>` : e.patent ? `<h5>Patenti</h5><ul class="td-list">${pat(e.patent)}</ul>` : ''}
          ${e.projects.length ? `<h5>AB projeleri</h5><ul class="td-list">${e.projects.map(prj).join('')}</ul>` : ''}
          ${!e.patent && !e.projects.length ? '<p class="muted small">Patent ya da proje kanıtı bulunamadı.</p>' : ''}</div></li>
        <li class="td-b"><b>B</b><div><strong>${esc(b.name)}</strong><small>${esc([b.sectors.join(', '), b.cities.slice(0, 3).join(', ')].filter(Boolean).join(' · '))}</small>
          ${b.summary ? `<p class="small">${esc(b.summary)}</p>` : ''}${b.website ? `<p class="small">${link(b.website, 'Web sitesi')}</p>` : ''}
          <p class="small">Üniversiteyle ortak terimleri:</p><div class="chips">${chips(x.b_terms, 'hit')}${x.same_city ? '<span class="badge teal">Aynı il</span>' : ''}</div>
          <button type="button" class="btn td-open">${esc(b.name)} sayfasını aç ›</button></div></li></ol>
      <section><h5>Neden bu üçlü?</h5><p class="small">A ve B farklı sektörde; ikisi de bu üniversitenin patent ve proje terimleriyle örtüşüyor. ${x.shared.length ? 'Üçünde de geçen terimler:' : ''}</p>${x.shared.length ? `<div class="chips">${chips(x.shared, 'ghost')}</div>` : ''}</section>
      ${srcLine([...b.sources_info, ...e.sources])}</div>`);
    $('#drawer .td-open').onclick = () => { closeDrawer(); openFirm(b.id); window.scrollTo({top: 0, behavior: calmMotion() ? 'auto' : 'smooth'}); };
    drawerIn();
    play($$('#drawer .td-chain > li > b'), [{transform: 'scale(0) rotate(-90deg)'}, {transform: 'none'}], {dur: 380, step: 40, delay: 120, easing: BOUNCE});
    mapHot([u.city, ...b.cities.slice(0, 1)]);
  }
  function renderComplement(body, d, f) {
    if (!d.items.length) { body.innerHTML = `<div class="op-empty"><h4>Bulunamadı</h4><p>${esc(d.note)}</p></div>`; return; }
    const ev = x => { const e = x.evidence; return `${e.teacher ? `<p class="tr-teacher"><span>Buluş sahibi</span> ${esc(e.teacher)}</p>` : ''}
      ${e.patent ? `<p class="small"><span class="pat-year">${esc(e.patent.year || '')}</span>${esc(e.patent.title || 'Patent')}</p>` : ''}
      ${e.projects.slice(0, 1).map(p => `<p class="small"><b>${esc(p.acronym || 'CORDIS')}</b> <span class="muted">${esc(p.title)}</span></p>`).join('')}`; };
    body.innerHTML = `<p class="hint op-hint">Farklı sektörden, aynı üniversite profiline uyan firmalar: A (bu firma) — üniversite — B. Aynı ildekiler önce; puan ortak terimlerin ağırlığıyla. Karta tıkla, ayrıntıyı aç.</p>
      <div class="trios">${d.items.map((x, i) => `<article class="trio" data-i="${i}">
        <div class="trio-end trio-a">${logo('firm', d.a, 'sm')}<div><strong>${esc(d.a.name)}</strong><small>${esc(d.a.sectors.join(', ') || d.a.sources.join(' · '))}</small><div class="chips">${chips(x.a_terms.slice(0, 3), 'hit')}</div></div></div>
        <div class="trio-mid">${logo('university', x.university, 'sm')}<div><strong>${esc(x.university.name)}</strong><small>${esc(x.university.city)}</small>${ev(x)}</div></div>
        <div class="trio-end trio-b">${logo('firm', x.b, 'sm')}<div><strong>${esc(x.b.name)}</strong><small>${esc([x.b.sectors.join(', '), x.b.cities.slice(0, 2).join(', ')].filter(Boolean).join(' · '))}</small><div class="chips">${chips(x.b_terms.slice(0, 3), 'hit')}${x.same_city ? '<span class="badge teal">Aynı il</span>' : ''}</div></div></div>
        <footer><span>Gerekçe:</span> ${x.shared.length ? `ortak terimler ${chips(x.shared, 'ghost')}` : `A ↔ üniversite: ${esc(x.a_terms.slice(0, 3).join(', '))} · B ↔ üniversite: ${esc(x.b_terms.slice(0, 3).join(', '))}`}
          <button type="button" class="more-btn" aria-label="${esc(x.b.name)} üçlüsünün ayrıntısı">Ayrıntı <span aria-hidden="true">›</span></button></footer></article>`).join('')}</div>`;
    $$('.trio', body).forEach(t => {
      const x = d.items[t.dataset.i], go = () => { $$('.trio', body).forEach(o => o.classList.toggle('on', o === t)); openTrio(x, d); };
      $('.more-btn', t).onclick = e => { e.stopPropagation(); go(); };
      t.onclick = e => { if (!e.target.closest('a,button')) go(); };
      t.addEventListener('pointerenter', () => mapHot([x.university.city, ...x.b.cities.slice(0, 1)]));
    });
    // A ve B üniversiteye doğru yaylanarak kayar; ortadaki üniversite zıplayarak belirir
    const trios = $$('.trio', body).slice(0, 8);
    play(trios, [{transform: 'perspective(800px) rotateX(-20deg) translateY(16px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 360, step: 40, easing: BOUNCE});
    play(trios.map(t => $('.trio-a', t)), [{transform: 'translateX(-40px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 380, step: 40, delay: 80, easing: BOUNCE});
    play(trios.map(t => $('.trio-b', t)), [{transform: 'translateX(40px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 380, step: 40, delay: 80, easing: BOUNCE});
    play(trios.map(t => $('.trio-mid', t)), [{transform: 'scale(.6)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 380, step: 40, delay: 160, easing: BOUNCE});
    tilt($$('.trio', body), 4);
  }

  /* ------------------------------------------------------------ A4 Regülasyon radarı */
  const DAY = 864e5, todayMs = () => new Date(new Date().toISOString().slice(0, 10)).getTime(), dms = s => new Date(s + 'T00:00:00Z').getTime();
  const left = v => { const n = Math.ceil((v - todayMs()) / DAY); return n > 0 ? `${n.toLocaleString('tr')} gün kaldı` : n === 0 ? 'bugün' : 'yürürlükte'; };
  /** Düzenleme ayrıntısı: tüm tarihler, neden eşleşti, kaynak. */
  function openReg(r, d) {
    const today = todayMs();
    const ms = r.milestones.map(m => ({...m, v: m.date ? dms(m.date) : null})).sort((a, b) => (a.v ?? 9e15) - (b.v ?? 9e15));
    const why = r.match
      ? `${r.matched_sectors.length ? `Firmanın sektörü: <b>${esc(r.matched_sectors.join(', '))}</b>. ` : ''}${r.matched_terms.length ? `Firma metninde geçen tetikleyici terimler: ${chips(r.matched_terms, 'hit')}` : ''}`
      : 'Firmanın sektörü ya da terimleri bu düzenlemeyle eşleşmedi; genel bilgi olarak listeleniyor.';
    openDrawer(r.short, r.act, `<div class="rd">
      <p class="pd-title">${esc(r.title)}</p>
      <section><h5>Ne istiyor?</h5><p class="small">${esc(r.summary)}</p></section>
      <section><h5>Neden size?</h5><p class="small">${why}</p></section>
      <section><h5>Tarihler</h5><ol class="rd-ms">${ms.map(m => `<li class="${m.v === null ? 'nodate' : m.v < today ? 'past' : 'next'}"><i aria-hidden="true"></i><div>${m.v !== null ? `<time datetime="${esc(m.date)}">${esc(trDate(m.date))}</time><span class="rd-left">${left(m.v)}</span>` : m.text ? `<time>${esc(m.text)}</time>` : '<em>tarih doğrulanamadı</em>'}<p>${esc(m.label)}</p></div></li>`).join('')}</ol></section>
      ${r.sectors?.length ? `<section><h5>İlgili sektörler</h5><div class="chips">${chips(r.sectors, 'ghost')}</div></section>` : ''}
      <p class="op-legal" role="note">${esc(d.disclaimer)}</p>
      <p class="small">${link(r.url, 'Düzenleme metni (EUR-Lex)')}</p>
      ${srcLine([{label: 'Resmî kaynak', url: r.source, date: d.checked}])}
      <button type="button" class="btn rd-go">Terimleri ${mode === 'firm' ? 'akademisyen' : 'üniversite'} aramasına aktar ›</button></div>`);
    $('#drawer .rd-go').onclick = () => { closeDrawer(); sendReg(r); };
    drawerIn();
    play($$('#drawer .rd-ms li > i'), [{transform: 'scale(0)'}, {transform: 'none'}], {dur: 340, step: 40, delay: 140, easing: BOUNCE});
  }
  function sendReg(r) {
    const q = $('#fq'); if (!q) return;
    q.value = r.terms; $('#go')?.click();
    $('#f-results')?.scrollIntoView({behavior: calmMotion() ? 'auto' : 'smooth', block: 'start'});
    toast('info', r.short, 'Terimler aramaya aktarıldı.', 2400);
  }
  function renderRegulation(body, d) {
    const today = todayMs();
    const dated = d.items.flatMap(r => r.milestones.filter(m => m.date).map(m => dms(m.date)));
    const lo = Math.min(today, ...dated) - 90 * DAY, hi = Math.max(today, ...dated) + 120 * DAY, pos = v => ((v - lo) / (hi - lo) * 100).toFixed(2);
    const years = []; for (let y = new Date(lo).getUTCFullYear() + 1; y <= new Date(hi).getUTCFullYear(); y++) years.push(y);
    const row = (r, i) => {
      const ms = r.milestones.filter(m => m.date).map(m => ({...m, v: dms(m.date)})).sort((a, b) => a.v - b.v);
      const next = ms.find(m => m.v >= today), prev = [...ms].reverse().find(m => m.v < today);
      const from = prev ? prev.v : next ? next.v - 730 * DAY : 0, frac = next ? Math.min(1, Math.max(0, (today - from) / (next.v - from))) : 1;
      const undated = r.milestones.filter(m => !m.date);
      return `<article class="reg ${r.match ? 'hit' : 'dim'}" data-i="${i}">
        <header><b class="reg-short">${esc(r.short)}</b><div><h4>${esc(r.title)}</h4><p class="muted small">${link(r.url, r.act)}</p></div>
          <div class="reg-why">${r.matched_sectors.map(s => `<span class="badge teal">Sektör: ${esc(s)}</span>`).join('')}${chips(r.matched_terms.slice(0, 4), 'hit')}</div></header>
        <p class="small reg-sum">${esc(r.summary)}</p>
        <div class="reg-track"><i class="reg-line" aria-hidden="true"></i><i class="reg-today" aria-hidden="true" style="left:${pos(today)}%"></i>${ms.map(m => `<span class="reg-dot ${m.v < today ? 'past' : ''}" style="left:${pos(m.v)}%" title="${esc(trDate(m.date))} · ${esc(m.label)}"><span class="sr-only">${esc(trDate(m.date))} ${esc(m.label)}</span></span>`).join('')}</div>
        <ol class="reg-ms">${ms.map(m => `<li class="${m.v < today ? 'past' : ''}"><time datetime="${esc(m.date)}">${esc(trDate(m.date))}</time> ${esc(m.label)}</li>`).join('')}
          ${undated.map(m => `<li class="nodate">${m.text ? `<time>${esc(m.text)}</time>` : '<em>tarih doğrulanamadı</em>'} ${esc(m.label)}</li>`).join('')}</ol>
        ${next ? `<div class="reg-next"><p>Yaklaşan: <strong>${esc(next.label)}</strong> · ${esc(trDate(next.date))} · ${Math.ceil((next.v - today) / DAY).toLocaleString('tr')} gün</p><i class="reg-bar"><b style="--f:${frac.toFixed(3)}"></b></i></div>` : ''}
        <footer>${srcLine([{label: 'Resmî kaynak', url: r.source, date: d.checked}])}<span class="reg-acts"><button type="button" class="link-btn reg-go">Terimleri ${mode === 'firm' ? 'akademisyen' : 'üniversite'} aramasına aktar ›</button><button type="button" class="more-btn" aria-label="${esc(r.short)} ayrıntısı">Ayrıntı <span aria-hidden="true">›</span></button></span></footer></article>`;
    };
    body.innerHTML = `<p class="op-legal" role="note">${esc(d.disclaimer)}</p>${d.note ? `<p class="hint op-hint">${esc(d.note)}</p>` : ''}
      <div class="reg-years" aria-hidden="true">${years.map(y => `<span style="left:${pos(Date.UTC(y, 0, 1))}%">${y}</span>`).join('')}<i class="reg-today" style="left:${pos(today)}%"><em>bugün</em></i></div>
      <div class="regs">${d.items.map(row).join('')}</div>`;
    $$('.reg', body).forEach(a => {
      const r = d.items[a.dataset.i];
      $('.reg-go', a).onclick = e => { e.stopPropagation(); sendReg(r); };
      $('.more-btn', a).onclick = e => { e.stopPropagation(); openReg(r, d); };
      a.onclick = e => { if (!e.target.closest('a,button')) openReg(r, d); };
    });
    // Kartlar 3B dönerek iner; çizgi soldan açılır; tarih noktaları zıplar; ilerleme çubuğu dolar
    const regs = $$('.reg', body).slice(0, 8);
    play(regs, [{transform: 'perspective(800px) rotateX(-22deg) translateY(14px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 360, step: 40, easing: BOUNCE});
    play(regs.map(r => $('.reg-line', r)), [{transform: 'scaleX(0)'}, {transform: 'scaleX(1)'}], {dur: 400, step: 40, delay: 80});
    play($$('.reg-dot', body).slice(0, 24), [{transform: 'translateY(-10px) scale(0)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 340, step: 20, delay: 200, easing: BOUNCE});
    play($$('.reg-bar b', body).slice(0, 8), el => [{transform: 'scaleX(0)'}, {transform: `scaleX(${el.style.getPropertyValue('--f')})`}], {dur: 400, step: 40, delay: 260});
    tilt($$('.reg', body), 3);
  }


  /* ------------------------------------------------------------ çoklu seçim: il → üniversite / firma */
  const PICK = {};  // seçici kimliği → seçilenler [{id, name}]
  const pickerHTML = (id, label, hint) => `<div class="picker" id="${id}"><span class="picker-label" id="${id}-l">${esc(label)}</span>
    <div class="picker-box"><span class="picker-chips"></span><input type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-list" aria-labelledby="${id}-l" placeholder="${esc(hint)}"></div>
    <div class="picker-list" id="${id}-list" role="listbox" hidden></div></div>`;
  const picks = id => PICK[id] || [];
  const pickIds = id => encodeURIComponent(picks(id).map(x => x.id).join(','));
  /** Yazdıkça öneri listesi açılır; seçilen çip olur. Enter ilkini seçer, boşken Backspace sonuncuyu siler. */
  function picker(id, source, preset = []) {
    const box = $('#' + id); if (!box) return;
    const input = $('input', box), list = $('.picker-list', box), chipsEl = $('.picker-chips', box);
    PICK[id] = preset.filter(Boolean);
    let t, items = [];
    const changed = () => box.dispatchEvent(new Event('change'));
    const paint = (fresh = false) => {
      chipsEl.innerHTML = PICK[id].map((x, i) => `<button type="button" class="pchip" data-i="${i}" aria-label="${esc(x.name)}: seçimi kaldır">${esc(x.name)}<span aria-hidden="true">×</span></button>`).join('');
      $$('.pchip', chipsEl).forEach(b => b.onclick = () => { PICK[id].splice(+b.dataset.i, 1); paint(); changed(); input.focus(); });
      if (fresh) play($$('.pchip', chipsEl).slice(-1), [{transform: 'scale(.4)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 300, easing: BOUNCE});
    };
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    const add = x => { if (!PICK[id].some(y => y.id === x.id)) PICK[id].push(x); input.value = ''; close(); paint(true); changed(); input.focus(); };
    const show = async () => {
      const q = input.value.trim();
      try { items = (await source(q)).filter(x => !PICK[id].some(y => y.id === x.id)).slice(0, 12); } catch { items = []; }
      if (document.activeElement !== input && !box.contains(document.activeElement)) return;
      list.innerHTML = items.length ? items.map((x, i) => `<button type="button" role="option" data-i="${i}"><b>${esc(x.name)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</button>`).join('')
        : `<p class="muted small">${source.min && q.length < source.min ? `En az ${source.min} harf yazın.` : 'Bulunamadı.'}</p>`;
      $$('button', list).forEach(b => b.onclick = () => add(items[b.dataset.i]));
      list.hidden = false; input.setAttribute('aria-expanded', 'true');
    };
    input.oninput = () => { clearTimeout(t); t = setTimeout(show, 200); };
    input.onfocus = show;
    input.onkeydown = e => {
      if (e.key === 'Enter') { e.preventDefault(); if (items[0] && !list.hidden) add(items[0]); }
      else if (e.key === 'Backspace' && !input.value && PICK[id].length) { PICK[id].pop(); paint(); changed(); }
      else if (e.key === 'Escape') close();
      else if (e.key === 'ArrowDown' && !list.hidden) { e.preventDefault(); $('button', list)?.focus(); }
    };
    list.onkeydown = e => {
      const bs = $$('button', list), i = bs.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); bs[Math.min(i + 1, bs.length - 1)]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (i <= 0 ? input : bs[i - 1]).focus(); }
      else if (e.key === 'Escape') { close(); input.focus(); }
    };
    box.addEventListener('focusout', e => { if (!box.contains(e.relatedTarget)) close(); });
    paint();
  }
  const cityOf = id => new Set(picks(id).map(x => x.id));
  const SRC = {
    city: q => S.cities.filter(c => !q || foldTr(c).includes(foldTr(q))).map(c => ({id: c, name: c})),
    /** Üniversiteler: il seçiliyse yalnız o illerdekiler. */
    uni: cityId => async q => {
      const d = await api(`/api/universities?q=${encodeURIComponent(q)}`), cs = cityOf(cityId);
      return d.items.filter(u => !cs.size || cs.has(u.city)).map(u => ({id: u.id, name: u.name, sub: `${u.city} · ${u.kind}`}));
    },
    /** Firmalar: il seçiliyse yalnız o illerdekiler; ad yazılmadan il seçiliyse ildeki firmalar. */
    firm: cityId => Object.assign(async q => {
      const cs = [...cityOf(cityId)];
      if (q.length < 2 && !cs.length) return [];
      const d = await api(`/api/firms/search?q=${encodeURIComponent(q)}&city=${encodeURIComponent(q.length < 2 ? cs[0] : '')}`);
      return d.items.filter(f => !cs.length || f.cities.some(c => cs.includes(c)))
        .map(f => ({id: f.id, name: f.name, sub: [f.cities.slice(0, 2).join(', '), f.sources.join(' · ')].filter(Boolean).join(' · ')}));
    }, {min: 2}),
  };

  /* ------------------------------------------------------------ başlangıç */
  session().then(() => setMode('academic')).catch(() => toast('error', 'Sunucu', 'Oturum açılamadı; sayfayı yenileyin.'));
})();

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
  const pLogo = (kind, e, size) => logo(kind, e, size).replace(' loading="lazy"', '');
  function logo(kind, e, size = '') {
    const name = e.name || '';
    const mono = `<span class="mono" style="--h:${hue(name)}">${esc(initials(name))}</span>`;
    let src = '';
    if (kind === 'university' && e.logo) src = e.logo;
    else if (kind === 'firm' && safe(e.logo)) src = safe(e.logo);  // elle eklenen firmanın LinkedIn/site logosu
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
      $$('.card, .list .row', box).forEach(c => { const h = c.querySelector('h4, strong'); const ok = !q || fold(h ? h.textContent : c.textContent).includes(q); c.hidden = !ok; if (ok) { shown++; c.style.animation = 'none'; c.style.opacity = 1; } });
      $$('.tier', box).forEach(t => { if (t.dataset.wait) return; const n = $$('.card:not([hidden]), .list .row:not([hidden])', t).length; t.hidden = !n; const c = $('.count', t); if (c) c.textContent = n; });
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
    firms: {eyebrow: 'FİRMALAR', title: 'Firmayı seç.<span> Akademisyen ya da üniversite öner.</span>',
      lead: 'Firmayı listeden seçin; sonra firmaya akademisyen mi üniversite mi önerileceğini seçin. Listede olmayan firmayı "Firma ekle" ile ekleyebilirsiniz.'},
    settings: {eyebrow: 'AYARLAR', title: 'Ayarlar.<span> Anahtarlar, Gemini ve WhatsApp.</span>',
      lead: 'OpenAlex, EPO patent ve Serper.dev arama anahtarları; benzerlik analizinde kullanılan Gemini anahtarı ve modeli; WhatsApp\'ta kendinize @asf yazarak firma, üniversite ve akademisyen önerisi.'},
    match: {eyebrow: 'METİN → AKADEMİSYEN · FİRMA', title: 'Sorunu ya da çağrıyı yapıştır.<span> Doğru kişileri ve firmaları bul.</span>',
      lead: 'Metinden arama terimleri çıkarılır; terimleri düzenleyin, uygun akademisyenler ve firmalar eşleşen terimler ve kanıt yayınlarla gelsin.'},
    firmadd: {eyebrow: 'FİRMA EKLE', title: 'Listede olmayan firmayı ekle.<span> LinkedIn, site ve Vikipedi\'den.</span>',
      lead: 'Ad ve il yazın; LinkedIn şirket sayfalarında firma aranır (ilanı olmasa da bulunur). Site linki verirseniz tanım siteden de okunur. Önizlemeyi düzeltip kaydedin; firma hemen eşleştirmeye girer.'},
    forms: {eyebrow: 'İŞ BİRLİĞİ FORMU · UİF-01', title: 'Formu sistem doldursun.<span> Ekranda tamamla, Excel olarak gönder.</span>',
      lead: 'Üniversite İş Birliği Başvuru / Ön Değerlendirme Formu: üniversite, birim, yürütücü, ORCID, e-posta ve firma konuları sistemden gelir. Kalanını ekranda doldurun, şablondaki Excel biçimiyle indirin; geri gelen formu içe aktarıp durumunu izleyin.'},
    unis: {eyebrow: 'ÜNİVERSİTELER', title: 'Üniversiteyi seç.<span> Firma öner ya da akademisyenine geç.</span>',
      lead: 'Üniversiteyi listeden seçin; patentlerine uyan firmaları görün ya da üniversitenin bir akademisyenini seçip ona firma önerin.'},
  };
  let mode = 'academic', seq = 0;
  // Bu 4 menüde üstte, atlas yerine açık renkli 3B sütun haritası durur; sonuç gelince sonuçların il dağılımını gösterir.
  const MAP_MODES = new Set(['academic', 'firms', 'unis']);
  const NAV_OF = {firmadd: 'firms'};  // Firma ekle sayfası Firmalar menüsünün altında
  let firmGoal = '';  // Firmalar: 'academic' | 'university'
  function setMode(m, opts = {}) {
    mode = m; seq++; firmGoal = '';
    $$('.modes button').forEach(b => b.classList.toggle('active', b.dataset.mode === (NAV_OF[m] || m)));
    moveInk();
    const M = MODES[m];
    $('#hero-eyebrow').textContent = M.eyebrow; $('#hero-title').innerHTML = M.title; $('#hero-lead').textContent = M.lead;
    $('#hero-stats').innerHTML = `<div><strong>${S.firms.toLocaleString('tr')}</strong><span>firma</span></div><div><strong>${S.universities}</strong><span>üniversite</span></div><div><strong>${S.cities.length}</strong><span>il</span></div>`;
    document.body.dataset.mode = m;
    const atlas = $('#atlas'); if (atlas) atlas.hidden = true;  // Eşleştir ve 4 eşleştirme menüsünde atlas yok
    const mm = $('#modemap'); if (mm) { mm.hidden = !MAP_MODES.has(m); if (!mm.hidden) modeMapDefault(); }
    ({academic: academicSide, firms: firmSide, unis: uniSide, match: matchSide, firmadd: firmAddSide, settings: settingsSide, forms: formsSide})[m](opts);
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
    if (acCurrent !== id || (mode !== 'academic' && mode !== 'unis')) return;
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
  async function suggestFirms(url, subject, target, mapOn = false) {
    const box = $(target); const my = seq;
    box.innerHTML = skeleton(5);
    try {
      const d = await api(url);
      if (my !== seq) return;
      if (!d.total) { box.innerHTML = empty('∅', 'Uygun firma bulunamadı', esc(d.note || 'İl, kaynak ya da öneri temeli süzgecini genişletin.')); toast('warn', 'Sonuç yok', 'Bu süzgeçlerle eşleşen firma çıkmadı.'); return; }
      box.innerHTML = `<div class="result-meta"><span><b>${d.total.toLocaleString('tr')}</b> firma eşleşti · havuz ${d.pool?.toLocaleString('tr') || ''}</span><span class="terms">${url.includes('&q=') && !url.endsWith('&q=') ? 'Arama anahtarları' : 'Profil terimleri'}: ${chips((d.terms || []).slice(0, 10), 'ghost')}</span></div>${filterBox('Önerilen firmalarda ada göre ara…')}` +
        d.groups.map(g => `<section class="tier tier-${g.tier}"><header><span class="tier-icon">${TIER_ICON[g.tier]}</span><h3>${esc(g.label)}</h3><span class="count">${g.total}</span></header>
          <div class="cards">${g.items.map((f, i) => firmCard(f, `data-g="${g.tier}" data-i="${i}"${cityAttr(f.cities)}`)).join('')}</div></section>`).join('');
      attachFilter(box);
      resultMap(box, d.groups.flatMap(g => g.items), {title: 'Önerilen firmaların haritası', unit: 'firma', firms: true});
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
        ${f.id ? '<button type="button" class="link-btn uif-btn">İş birliği formu ›</button>' : ''}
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
      const ub = el.querySelector('.uif-btn');
      if (ub) ub.onclick = () => openUif(uifPair(subject, toSide(item)));
    });
  }

  /* ============================================================ FİRMA ARAMA (2 ve 3. mod) */
  function firmSide() {
    $('#side').innerHTML = `<div class="side-head"><span class="step">01</span><h2>Firma bul</h2></div>
      <form id="fm-form" class="search"><input id="fm-q" type="search" maxlength="120" placeholder="Firma adı — ör. Havelsan">${citySelect('fm-city')}<button class="primary" type="submit">Ara</button></form>
      <button type="button" class="fx-add" id="fm-add"><b>＋</b><span><strong>Firma ekle</strong><small>Listede yoksa LinkedIn, site ve Vikipedi'den</small></span></button>
      <div id="fm-firms" class="list"></div>`;
    $('#fm-add').onclick = () => setMode('firmadd', {prefill: {name: $('#fm-q').value.trim(), city: $('#fm-city').value}});
    content(empty('▦', 'Bir firma seçin', 'Seçtikten sonra firmaya akademisyen mi üniversite mi önerileceğini seçersiniz.'));
    let ft;
    $('#fm-q').oninput = () => { clearTimeout(ft); ft = setTimeout(() => { if ($('#fm-q').value.trim().length !== 1) $('#fm-form').requestSubmit(); }, 300); };
    $('#fm-city').onchange = () => $('#fm-form').requestSubmit();
    $('#fm-form').onsubmit = async e => {
      e.preventDefault();
      const q = $('#fm-q').value.trim(), city = $('#fm-city').value;
      if (q.length === 1 && !city) { toast('warn', 'Arama', 'En az 2 harf yazın.'); return; }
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
    $('#fm-form').requestSubmit();  // açılışta tüm firmalar öncelik sırasıyla listelenir
  }
  /** Sistemin firmayı hangi veriyle gördüğü: hangi alanlar var, hangi terimlerle aranıyor; veri zayıfsa uyarı. */
  const focusBox = f => {
    const have = FIRM_FIELDS.map(([k, l]) => [l, !!f.fields?.[k]]), rich = have.filter(([, ok]) => ok).length;
    const thin = f.thin ?? (!f.fields?.area && !f.fields?.about && !f.fields?.project);  // sunucu: alan yalnız adı/adresi tekrarlıyorsa da boş sayılır
    return `<div class="focus-box ${thin ? 'thin' : ''}"><div class="focus-head"><b>Sistem bu firmayı nasıl görüyor?</b><span class="muted small">${rich}/${have.length} bilgi alanı dolu</span></div>
      <div class="focus-fields">${have.map(([l, ok]) => `<span class="ff ${ok ? 'ok' : 'no'}">${ok ? '✓' : '—'} ${esc(l)}</span>`).join('')}</div>
      <p class="small">Eşleştirme terimleri: ${chips((f.query || '').split(',').map(t => t.trim()).filter(Boolean), 'ghost')}</p>
      ${f.collected ? `<p class="muted small">✓ Tanıtım metni sistem tarafından toplandı (${esc(trDate(f.collected))}; LinkedIn / site / Vikipedi / web). 60 gün sonra yenilenir.</p>` : ''}
      ${thin ? `<p class="focus-warn">△ Kaynaklarda bu firmanın tanıtımı bulunamadı; öneriler sektöre göre (genel) çıkar. Öneri adımında konu terimlerini kendiniz yazabilir ya da <button type="button" class="link-btn" data-focus-fx>Bilgi topla ›</button> ile site linkini vererek yeniden deneyebilirsiniz. Üniversite seçerseniz bölüm/program adı eşleşen hocalar da gelir.</p>` : ''}</div>`;
  };
  const fieldNote = f => { const have = FIRM_FIELDS.filter(([k]) => f.fields?.[k]).map(([, l]) => l); return have.length ? `Bu firmada olan: ${have.join(', ')}` : 'Bu firmanın tanım metni yok; yalnız adı kullanılır.'; };
  async function openFirm(id) {
    const my = ++seq;
    firmGoal = ''; modeMapDefault();  // yeni firma: harita firma havuzuna döner
    content(skeleton(3));
    let f;
    try { f = await api('/api/firms/' + id); } catch (err) { toast('error', 'Firma', err.message); return; }
    if (my !== seq) return;
    // Tanıtım metni yoksa sistem bilgiyi kendisi toplar (LinkedIn, site, Vikipedi, web); sonra firma yeniden okunur
    if (f.collect === 'due') {
      content(`<div class="progress inline"><div class="progress-head"><span class="spinner"></span><strong>${esc(f.name)}: tanıtım metni yok; LinkedIn, resmî site, Vikipedi ve web aramasından bilgi toplanıyor…</strong></div><div class="bar"><i></i></div><p class="muted small">Toplanan metin eşleştirmeye katılır ve 60 gün saklanır.</p></div>`);
      try {
        const r = await api(`/api/firms/${f.id}/collect`, {});
        if (my !== seq) return;
        f = r.firm;
        toast(r.found ? 'success' : 'warn', 'Firma bilgisi', r.found ? 'Tanıtım metni toplandı; öneriler artık firmanın gerçek işine göre.' : 'Kaynaklarda tanıtım bulunamadı; öneriler sektöre göre kalır.', 5000);
      } catch (err) { if (my !== seq) return; toast('warn', 'Firma bilgisi', err.message); }
    }
    const subject = {kind: 'firm', id: f.id, name: f.name};
    content(`<div class="entity" id="subject">${logo('firm', f, 'xl')}<div class="entity-main"><p class="eyebrow">${esc(f.sources.join(' · '))}</p><h2>${esc(f.name)}</h2>
        <p class="muted">${esc([...f.cities, ...f.parks].join(' · '))}</p>
        <div class="chips">${chips(f.sectors)}</div>
        ${f.summary ? `<p class="summary">${esc(f.summary)}</p>` : ''}
        <div class="entity-links">${link(f.website, host(f.website) || 'Web sitesi')}${link(f.links?.directory, 'Teknopark kaydı')}<button type="button" class="link-btn" id="fp-btn">EPO patentleri ›</button><button type="button" class="link-btn" id="fx-btn" title="LinkedIn ilanları, resmî site ve Vikipedi'den tanım topla; düzeltip kaydedin">Bilgi topla ›</button><button type="button" class="link-btn" id="uif-btn" title="Üniversite İş Birliği Formu (UİF-01): firma bilgileri sistemden gelir">İş birliği formu ›</button><button type="button" class="pdf-btn main" id="exec-btn" title="Üst yönetim için tek sayfa: kiminle çalışılmalı, hangi patentler, hangi üniversite, fırsatlar">⤓ Yönetici özeti</button></div></div></div>
      ${focusBox(f)}
      <div class="goal-pick" role="group" aria-label="Öneri türü"><div class="filters-title"><span class="step">02</span><h3>Bu firmaya akademisyen mi üniversite mi önermek istiyorsunuz?</h3></div>
        <div class="goal-btns"><button type="button" class="goal" data-goal="academic" aria-pressed="false"><b>Akademisyen öner</b><span>Firmanın alanında yayını, ortak yayını ya da patenti olan akademisyenler</span></button>
        <button type="button" class="goal" data-goal="university" aria-pressed="false"><b>Üniversite öner</b><span>Patentleri ve yayın hacmi firmanın alanına uyan üniversiteler</span></button></div></div>
      <div class="filters" id="f-filters" hidden></div>
      <div id="f-results"></div><section class="opps" id="opps" aria-labelledby="opps-h"></section>`);
    opportunities(f, my);
    $('#fp-btn').onclick = async () => {
      toast('info', 'EPO', 'Patentler alınıyor…', 2000);
      try { showPatents(f.name, await api(`/api/firms/${f.id}/patents`)); } catch (err) { toast('error', 'EPO', err.message); }
    };
    $$('[data-focus-fx]').forEach(b => b.onclick = () => $('#fx-btn').click());
    $('#exec-btn').onclick = () => exportExec(f, LAST_ACAD[f.id] || null);
    $('#uif-btn').onclick = () => openUif({firm_id: f.id});
    $('#fx-btn').onclick = () => setMode('firmadd', {prefill: {name: f.name, city: f.cities[0] || '', website: f.website || ''}, auto: true});
    const FILTERS = {academic: () => `<div class="filters-title"><span class="step">03</span><h3>Akademisyen önerisi</h3></div>${pickerHTML('fa-city', 'İl — akademisyenin kurumu', 'İl ekle…')}${pickerHTML('fa-unis', 'Üniversite', 'Üniversite adı yaz, ekle…')}<label class="grow"><span>Konu terimleri — sistem firmayı bu odakla arar; değiştirebilirsiniz (İngilizce yayın terimleri; üniversite seçiliyse Türkçe bölüm kelimeleri de: taşıt, kalite, üretim, yazılım)</span><input id="fq" value="${esc(f.query)}" maxlength="300"></label><div class="basis-row">${basisChips('fa-basis', 'Akademisyenlerin hangi çalışmalarına göre', [['patent', 'Patent'], ['article', 'Makale'], ['proceeding', 'Bildiri'], ['book', 'Kitap'], ['thesis', 'Tez'], ['coauthor', 'Firmayla ortak yayın']])}${basisChips('ff-fields', 'Firmanın hangi bilgilerine göre', FIRM_FIELDS, fieldNote(f))}</div><button type="button" class="primary" id="go">Akademisyen öner</button>`,
      university: () => `<div class="filters-title"><span class="step">03</span><h3>Üniversite önerisi</h3></div>${pickerHTML('fu-city', 'İl', 'İl ekle…')}${pickerHTML('fu-unis', 'Sizin önerdiğiniz üniversiteler — sonuçlara eklenir', 'Üniversite adı yaz, ekle…')}<label class="grow"><span>Konu terimleri</span><input id="fq" value="${esc(f.query)}" maxlength="300"></label><div class="basis-row">${basisChips('fu-basis', 'Üniversitelerin', [['patent', 'Patentleri'], ['publication', 'Yayın hacmi']])}${basisChips('ff-fields', 'Firmanın hangi bilgilerine göre', FIRM_FIELDS, fieldNote(f))}</div><button type="button" class="primary" id="go">Üniversite öner</button>`};
    const pickGoal = g => {
      firmGoal = g;
      $$('.goal-pick .goal').forEach(b => { b.classList.toggle('on', b.dataset.goal === g); b.setAttribute('aria-pressed', String(b.dataset.goal === g)); });
      const box = $('#f-filters'); box.hidden = false; box.innerHTML = FILTERS[g]();
      $('#f-results').innerHTML = '';
      if (g === 'academic') { picker('fa-city', SRC.city); picker('fa-unis', SRC.uni('fa-city')); }
      else { picker('fu-city', SRC.city, f.cities[0] ? [{id: f.cities[0], name: f.cities[0]}] : []); picker('fu-unis', SRC.uni('fu-city')); }
      $('#go').onclick = () => firmGoal === 'academic' ? firmAcademics(f, subject) : firmUniversities(f, subject);
      // Firma alanı seçimi değişince önerilen konu terimleri yeniden hesaplanır
      $$('#ff-fields input').forEach(i => i.onchange = async () => {
        try { const d = await api(`/api/firms/${f.id}?fields=${picked('ff-fields')}`); $('#fq').value = d.query; } catch { /* eski terimler kalır */ }
      });
      modeMapDefault();
      play([box], [{transform: 'translateY(-8px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 280, easing: BOUNCE});
    };
    $$('.goal-pick .goal').forEach(b => b.onclick = () => pickGoal(b.dataset.goal));
  }
  async function firmAcademics(f, subject) {
    const box = $('#f-results'), my = seq;
    box.innerHTML = skeleton(5);
    try {
      const q = $('#fq').value, unis = pickIds('fa-unis'), wantDept = picks('fa-unis').length > 0;
      const d = await api(`/api/firms/${f.id}/academics?q=${encodeURIComponent(q)}&city=${pickIds('fa-city')}&unis=${unis}${basisQS('fa-basis', 'ff-fields')}&nodept=1`);
      if (my !== seq) return;
      (d.notes || []).forEach(n => toast('warn', 'Not', n, 6000));
      const people = d.people || [];
      const body = (d.saved?.length ? `<section class="tier tier-0"><header><span class="tier-icon">◆</span><h3>Profili çıkarılmış akademisyenler</h3><span class="count">${d.saved.length}</span></header><div class="cards">${d.saved.map((p, i) => personCard(p, `data-s="${i}" data-i="${i}"${cityAttr([p.city])}`, true)).join('')}</div></section>` : '') +
        (people.length ? `<section class="tier tier-1"><header><span class="tier-icon">★</span><h3>OpenAlex ve EPO'dan öneriler</h3><span class="count">${people.length}</span></header><div class="cards">${people.map((p, i) => personCard(p, `data-p="${i}" data-i="${i}"${cityAttr([p.city])}`)).join('')}</div></section>` : '');
      // YÖK bölüm kadrosu ayrıca yüklenir: yayın önerileri onu beklemeden görünür
      const deptWait = wantDept ? `<section class="tier tier-2" id="dept-sec" data-wait="1"><header><span class="tier-icon">▲</span><h3>Bölümü / programı firmanın alanında (YÖK kadrosu)</h3></header><p class="hint"><span class="spinner"></span> Seçilen üniversitenin bölüm ve program adları YÖK kurum dizininden okunuyor…</p></section>` : '';
      const ctx = {q, city: picks('fa-city').map(x => x.name), unis: picks('fa-unis').map(x => x.name), saved: d.saved || [], people, dept: null};
      LAST_ACAD[f.id] = ctx;
      box.innerHTML = body || deptWait ? `<div class="result-meta"><span><b>${people.length + ctx.saved.length}</b> akademisyen önerisi</span><span class="opps-pdf"><button type="button" class="pdf-btn main" id="fa-exec" title="Üst yönetim için tek sayfa">⤓ Yönetici özeti</button><button type="button" class="pdf-btn" id="fa-pdf" title="Önerilen akademisyenler; yayınları, patentleri ve bölüm kadrosuyla">⤓ Ayrıntılı rapor</button></span></div>` + filterBox('Akademisyenlerde ada göre ara…') + deptWait + body
        : empty('∅', 'Akademisyen bulunamadı', picks('fa-city').length ? 'Seçilen ilde eşleşen akademisyen yok; süzgeci genişletin.' : 'Konu terimlerini değiştirip tekrar deneyin.');
      attachFilter(box);
      const pdf = $('#fa-pdf', box); if (pdf) pdf.onclick = () => exportAcademics(f, ctx);
      const ex = $('#fa-exec', box); if (ex) ex.onclick = () => exportExec(f, ctx);
      const everyone = [...(d.saved || []), ...people];
      resultMap(box, everyone.map(p => ({cities: [p.city]})), {title: 'Önerilen akademisyenlerin haritası', unit: 'akademisyen'});
      $$('.card', box).forEach(el => {
        const saved = el.dataset.s !== undefined, p = saved ? d.saved[el.dataset.s] : people[el.dataset.p];
        const side = saved ? {kind: 'academic', id: p.id, name: p.name} : {kind: 'author', id: p.openalex || ('pat:' + p.name), name: p.name, institution: p.institution};
        el.querySelector('.score').onclick = () => measure(subject, side, $('#subject .logo'), el.querySelector('.logo'), {kind: 'person', name: p.name});
        const pb = el.querySelector('.pats'); if (pb) pb.onclick = () => showPatents(p.name, {items: p.patent});
        el.querySelector('.uif-btn').onclick = () => openUif(saved ? {firm_id: f.id, job_id: p.id} : {firm_id: f.id, person: {name: p.name, university: p.institution || '', orcid: p.orcid || '', src: p.openalex ? 'OpenAlex' : 'EPO patenti'}});
      });
      toast('success', 'Öneriler hazır', `${people.length + (d.saved?.length || 0)} akademisyen${wantDept ? '; bölüm kadrosu okunuyor…' : '.'}`);
      if (wantDept) loadDept(f, q, unis, box, my, ctx);
    } catch (err) { box.innerHTML = ''; toast('error', 'Öneri alınamadı', err.message); }
  }
  /** Akademisyen önerileri → A4 rapor (yazdırma penceresinde "PDF olarak kaydet"); ekrandaki sonuçların hepsi, kanıtlarıyla. */
  async function exportAcademics(f, c) {
    const today = new Date().toISOString().slice(0, 10), title = `${f.name} – Akademisyen önerileri – ${today}`;
    const work = w => `<li><span class="yr">${esc(w.year || '')}</span>${rLink(w.url, w.title || 'Kayıt')}${w.matched?.length ? `<small>Eşleşen: ${esc(w.matched.join(', '))}</small>` : ''}</li>`;
    const why = p => [p.coauthor?.length && `ortak yayın ${p.coauthor.length}`, p.topic?.length && `konu yayını ${p.topic.length}`, p.patent?.length && `patent ${p.patent.length}`, p.papers && `profil: ${p.papers} yayın`].filter(Boolean).join(' · ');
    const card = (p, i) => `<article class="card"><h3><span class="no">${i + 1}</span>${esc(p.name)} <small>— ${esc([p.title, p.institution].filter(Boolean).join(' · '))}</small>${p.coauthor?.length ? '<span class="tag gold">Firmayla ortak yayın</span>' : ''}${p.patent?.length ? '<span class="tag teal">Patent</span>' : ''}</h3>
      ${p.matched?.length ? `<p>Eşleşen terimler: ${rChips(p.matched.slice(0, 10), 'hit')}</p>` : ''}
      ${p.coauthor?.length ? `<h5>Firmayla ortak yayınlar</h5><ul class="ev">${p.coauthor.map(work).join('')}</ul>` : ''}
      ${p.topic?.length ? `<h5>Firmanın konusundaki yayınları</h5><ul class="ev">${p.topic.map(work).join('')}</ul>` : ''}
      ${p.patent?.length ? `<h5>İlgili patentleri (EPO)</h5><ul class="ev">${p.patent.map(work).join('')}</ul>` : ''}
      <p>${[p.openalex && rLink(p.openalex, 'OpenAlex profili'), p.orcid && rLink(p.orcid.startsWith('http') ? p.orcid : 'https://orcid.org/' + p.orcid, 'ORCID')].filter(Boolean).join(' &nbsp;·&nbsp; ')}</p></article>`;
    const all = [...c.saved, ...c.people], dept = c.dept || [];
    const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(title)}</title>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"><style>${REPORT_CSS.replace('Fırsat raporu', 'Akademisyen önerileri')}</style></head><body>
      <div class="cover"><div><p class="eyebrow">AKADEMİSYEN ÖNERİLERİ</p><h1>${esc(f.name)}</h1>
        <p class="who">${esc([(f.sectors || []).join(', '), (f.cities || []).slice(0, 3).join(', ')].filter(Boolean).join(' · '))}</p></div>
        <div class="kp"><div><b>${c.people.length}</b><span>OpenAlex ve EPO önerisi</span></div><div><b>${c.saved.length}</b><span>profili çıkarılmış akademisyen</span></div><div><b>${c.dept ? dept.length : '—'}</b><span>bölümü eşleşen hoca (YÖK)</span></div></div>
        <div class="meta">Hazırlanma: ${esc(trDate(today))}<br>Konu terimleri: ${esc(c.q || '—')}<br>${c.city.length ? `İl: ${esc(c.city.join(', '))}<br>` : ''}${c.unis.length ? `Üniversite: ${esc(c.unis.join(', '))}<br>` : ''}
          Kaynaklar: OpenAlex (yayın), EPO (üniversite patentleri), YÖK Akademik kurum dizini (bölüm kadrosu). Sıra, firmanın terimleriyle örtüşme puanına göre.</div></div>
      <section class="part"><h2><span>01</span>Özet</h2>
        <table class="sum"><thead><tr><th>#</th><th>Akademisyen</th><th>Kurum</th><th>Neden önerildi</th></tr></thead><tbody>
        ${all.map((p, i) => `<tr><td>${i + 1}</td><td><b>${esc(p.name)}</b>${p.title ? `<small>${esc(p.title)}</small>` : ''}</td><td>${esc(p.institution || '')}</td><td>${esc(why(p))}${p.matched?.length ? `<small>${esc(p.matched.slice(0, 5).join(', '))}</small>` : ''}</td></tr>`).join('')}</tbody></table></section>
      <section class="part"><h2><span>02</span>Ayrıntılar</h2>${all.map(card).join('')}</section>
      ${dept.length ? `<section class="part"><h2><span>03</span>Bölümü / programı firmanın alanında (YÖK kadrosu)</h2><p class="lead">Yayını olmasa da bölüm ya da program adı firmanın konusuyla eşleşen hocalar.</p>
        <table class="sum"><thead><tr><th>#</th><th>Ad</th><th>Üniversite</th><th>Fakülte · bölüm · program</th><th>Eşleşen</th></tr></thead><tbody>
        ${dept.map((p, i) => `<tr><td>${i + 1}</td><td><b>${rLink(p.url, p.name)}</b>${p.title ? `<small>${esc(p.title)}</small>` : ''}</td><td>${esc(p.university || '')}</td><td>${esc([p.faculty, p.department, p.program].filter(Boolean).join(' · '))}</td><td>${esc((p.hit || []).join(', '))}</td></tr>`).join('')}</tbody></table></section>` : ''}
      </body></html>`;
    await printHTML(html, title);
  }
  /** Yönetici özeti: tek A4 sayfa pano. Akademisyen, üniversite ve fırsat sonuçları gerekirse burada alınır. */
  const EXEC_CSS = `@page{size:A4;margin:11mm 12mm}*{box-sizing:border-box}body{margin:0;font:9.6px/1.45 Inter,-apple-system,"Segoe UI",sans-serif;color:#0d1b2e;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    a{color:#2446d8;text-decoration:none}h1,h2,h3{margin:0;line-height:1.2}.muted{color:#6b7a90}
    .top{display:flex;justify-content:space-between;align-items:flex-end;padding:12px 14px;border-radius:12px;color:#fff;background:linear-gradient(120deg,#0b1f4a,#2446d8)}
    .top .eb{font-size:8.5px;letter-spacing:.18em;color:#7dd3fc;font-weight:700}.top h1{font-size:20px;font-weight:800;margin:3px 0 2px}.top p{margin:0;color:#cfe3ff;font-size:9.5px}.top .dt{text-align:right;font-size:9px;color:#cfe3ff}
    .kp{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin:8px 0 4px}.kp div{border:1px solid #e3e8ef;border-radius:10px;padding:7px 9px;background:#f7f9fc}.kp b{display:block;font-size:20px;font-weight:800;color:#2446d8;line-height:1.1}.kp span{font-size:8.5px;color:#4a5b73}
    h2{font-size:11.5px;font-weight:800;margin:10px 0 4px;padding-bottom:3px;border-bottom:2px solid #2446d8;display:flex;gap:6px;align-items:baseline}h2 span{color:#2446d8;font-size:9px}
    table{width:100%;border-collapse:collapse}th{text-align:left;font-size:8px;letter-spacing:.05em;text-transform:uppercase;color:#1e3a8a;background:#eef2ff;padding:3px 6px}td{padding:4px 6px;border-bottom:1px solid #eef2f6;vertical-align:top}
    td.n{width:18px;font-weight:800;color:#2446d8}td small{display:block;color:#6b7a90;font-size:8.3px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
    .opp{border:1px solid #e3e8ef;border-radius:9px;padding:6px 9px;margin-top:5px}.opp b{font-size:10px}.tag{font-size:7.8px;font-weight:700;padding:1px 6px;border-radius:999px;background:#e6f7f4;color:#0b6b60;margin-left:4px}
    .logo{position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;overflow:hidden;background:#fff;border:1px solid #e3e8ef}.logo .mono{font-weight:800;color:#fff;background:hsl(var(--h) 55% 45%);width:100%;height:100%;display:flex;align-items:center;justify-content:center}.logo img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#fff;padding:3px}
    .logo.xl{width:54px;height:54px;border-radius:12px;font-size:17px;border:0}.logo.sm{width:26px;height:26px;border-radius:7px;font-size:9px}.top .who{display:flex;gap:12px;align-items:center}.un{display:flex;gap:8px;align-items:flex-start}
    .foot{margin-top:10px;padding-top:5px;border-top:1px solid #e3e8ef;font-size:8px;color:#6b7a90}.empty{color:#6b7a90;font-style:italic}`;
  const LAST_ACAD = {};  // ekranda son gösterilen akademisyen sonucu (il/üniversite süzgeciyle), firma kimliğine göre
  async function exportExec(f, ctx = null) {
    toast('info', 'Yönetici özeti', 'Akademisyen, üniversite ve fırsat sonuçları toplanıyor…', 4000);
    const q = ctx?.q || $('#fq')?.value || f.query || '';
    const [acad, uni, cons, reg] = await Promise.allSettled([
      ctx ? Promise.resolve({people: ctx.people, saved: ctx.saved}) : api(`/api/firms/${f.id}/academics?q=${encodeURIComponent(q)}&nodept=1`),
      api(`/api/firms/${f.id}/universities?q=${encodeURIComponent(q)}`),
      api(`/api/firms/${f.id}/opportunities/consortium`), api(`/api/firms/${f.id}/opportunities/regulation`)]);
    const ok = r => r.status === 'fulfilled' ? r.value : null;
    const A = ok(acad) || {}, U = ok(uni) || {}, C = ok(cons), R = ok(reg);
    if (!ok(acad) && !ok(uni)) { toast('error', 'Yönetici özeti', 'Sonuçlar alınamadı; biraz sonra tekrar deneyin.'); return; }
    const main = A.people || [], saved = A.saved || [], people = [...main, ...saved], unis = [...(U.picked || []), ...(U.items || [])];
    // patentler: önce önerilen hocalarınki (buluş sahibiyle), sonra üniversitelerinki; aynı başlık bir kez
    const pats = [], seen = new Set();
    for (const p of people) for (const w of p.patent || []) if (w.title && !seen.has(w.title)) { seen.add(w.title); pats.push({...w, who: p.name, inst: p.institution}); }
    for (const u of unis) for (const w of u.patents || []) if (w.title && !seen.has(w.title)) { seen.add(w.title); pats.push({...w, inst: u.name}); }
    const terms = p => [...new Set([...(p.matched || []), ...['coauthor', 'topic', 'patent'].flatMap(k => (p[k] || []).flatMap(w => w.matched || []))])];
    const why = p => [terms(p).slice(0, 3).join(', '), p.coauthor?.length && `firmayla ${p.coauthor.length} ortak yayın`, p.topic?.length && `${p.topic.length} konu yayını`, p.patent?.length && `${p.patent.length} patent`].filter(Boolean).join(' · ');
    const today = new Date().toISOString().slice(0, 10), title = `${f.name} – Yönetici özeti – ${today}`;
    const opps = [];
    if (C?.projects?.length) C.projects.slice(0, 2).forEach(p => opps.push(`<div class="opp"><b>AB projesi · ${esc(p.acronym || p.id)}</b>${p.status === 'SIGNED' ? '<span class="tag">Sürüyor</span>' : ''}<br>${esc(p.title)}<br><span class="muted">${(p.orgs || []).filter(o => o.country === 'TR').length} Türk kurumu · eşleşen: ${esc((p.matched || []).slice(0, 4).join(', '))}</span></div>`));
    const regs = (R?.items || []).filter(r => r.match);
    if (regs.length) { const r = regs[0], next = (r.milestones || []).filter(m => m.date && dms(m.date) >= todayMs()).sort((a, b) => dms(a.date) - dms(b.date))[0];
      opps.splice(1, 0, `<div class="opp"><b>Düzenleme · ${esc(r.short)}</b><span class="tag">Firmayla eşleşti</span><br>${esc(r.title)}${next ? `<br><span class="muted">Yaklaşan tarih: ${esc(trDate(next.date))} — ${esc(next.label)}</span>` : ''}</div>`); }
    const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(title)}</title>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap"><style>${EXEC_CSS}</style></head><body>
      <div class="top"><div class="who">${pLogo('firm', f, 'xl')}<div><p class="eb">YÖNETİCİ ÖZETİ · ÜNİVERSİTE–SANAYİ İŞ BİRLİĞİ</p><h1>${esc(f.name)}</h1><p>${esc([(f.sectors || []).join(', '), (f.cities || []).slice(0, 2).join(', ')].filter(Boolean).join(' · '))}</p></div></div>
        <div class="dt">${esc(trDate(today))}<br>Odak: ${esc(q.split(',').slice(0, 4).join(', '))}</div></div>
      <div class="kp"><div><b>${main.length}</b><span>önerilen akademisyen${saved.length ? ` (+${saved.length} kayıtlı profil)` : ''}</span></div><div><b>${pats.length}</b><span>ilgili patent</span></div><div><b>${U.total ?? unis.length}</b><span>uygun üniversite</span></div><div><b>${C?.projects?.length ?? '—'}</b><span>benzer AB projesi</span></div></div>
      <h2><span>1</span>Kiminle çalışılmalı</h2>
      ${main.length ? `<table><thead><tr><th></th><th>Akademisyen</th><th>Kurum</th><th>Neden</th></tr></thead><tbody>${main.slice(0, 5).map((p, i) => `<tr><td class="n">${i + 1}</td><td><b>${esc(p.name)}</b>${p.title ? `<small>${esc(p.title)}</small>` : ''}</td><td>${esc(p.institution || '')}</td><td>${esc(why(p))}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">Eşleşen akademisyen bulunamadı.</p>'}
      <div class="grid"><div><h2><span>2</span>Hangi patentler</h2>
        ${pats.length ? `<table><tbody>${pats.slice(0, 3).map((w, i) => `<tr><td class="n">${i + 1}</td><td>${rLink(w.url, w.title)}<small>${esc([w.inst, w.year, w.who && 'buluş sahibi: ' + w.who].filter(Boolean).join(' · '))}</small></td></tr>`).join('')}</tbody></table>` : '<p class="empty">Konuya yakın üniversite patenti bulunamadı.</p>'}</div>
        <div><h2><span>3</span>Hangi üniversite</h2>
        ${unis.length ? `<table><tbody>${unis.slice(0, 2).map((u, i) => `<tr><td class="n">${i + 1}</td><td><div class="un">${pLogo('university', u, 'sm')}<div><b>${esc(u.name)}</b> <span class="muted">${esc(u.city || '')}</span><small>${esc([u.patent_total != null && `${u.patent_total} patent`, u.publications && `${u.publications} konu yayını`, (u.matched || []).slice(0, 4).join(', ')].filter(Boolean).join(' · '))}</small></div></div></td></tr>`).join('')}</tbody></table>` : '<p class="empty">Uygun üniversite bulunamadı.</p>'}</div></div>
      <h2><span>4</span>Fırsatlar</h2>${opps.length ? opps.slice(0, 2).join('') : '<p class="empty">Eşleşen AB projesi ya da düzenleme bulunamadı.</p>'}
      <p class="foot">Ayrıntılar (tüm hocalar, yayınlar, patentler, konsorsiyum ve düzenlemeler) ayrıntılı raporda. Kaynaklar: OpenAlex, EPO, YÖK, CORDIS, EUR-Lex. Eşleşmeler firmanın odak terimleriyle yapıldı.</p>
      </body></html>`;
    await printHTML(html, title);
  }
  async function loadDept(f, q, unis, box, my, ctx = {}) {
    const sec = $('#dept-sec', box);
    const head = n => `<header><span class="tier-icon">▲</span><h3>Bölümü / programı firmanın alanında (YÖK kadrosu)</h3><span class="count">${n}</span></header>`;
    try {
      const r = await api(`/api/firms/${f.id}/dept?unis=${unis}&q=${encodeURIComponent(q)}`);
      if (my !== seq || !sec?.isConnected) return;
      (r.notes || []).forEach(n => toast('warn', 'YÖK bölüm kadrosu', n, 7000));
      const dept = r.dept || [];
      ctx.dept = dept;
      delete sec.dataset.wait;
      if (!dept.length) {
        sec.innerHTML = head(0) + `<p class="hint">Seçilen üniversitede bölüm ya da program adı firmanın alanıyla eşleşen kadro bulunamadı${r.keys?.length ? ` (aranan: ${esc(r.keys.join(', '))})` : ''}.</p>`;
        return;
      }
      sec.innerHTML = head(dept.length) + `<p class="hint">Yayını olmasa da bu hocaların bölüm ya da program adı firmanın konusuyla eşleşiyor (ör. Hibrit ve Elektrikli Taşıtlar, Üretimde Kalite Kontrol). Eşleşen kök: kalın.</p>
        <div class="list ua-people">${dept.map(p => `<a class="row" href="${esc(safe(p.url) || '#')}" target="_blank" rel="noopener noreferrer">${logo('person', p, 'sm')}<span><strong>${esc(p.name)}</strong><small>${esc([p.title, p.university].filter(Boolean).join(' · '))}</small><small class="muted">${esc([p.faculty, p.department, p.program].filter(Boolean).join(' · '))} · <b>${esc(p.hit.join(', '))}</b></small></span></a>`).join('')}</div>`;
      toast('success', 'Bölüm kadrosu', `${dept.length} hocanın bölüm/program adı firmanın alanıyla eşleşti.`);
    } catch (err) {
      if (my === seq && sec?.isConnected) { delete sec.dataset.wait; sec.innerHTML = head(0) + `<p class="hint">YÖK bölüm kadrosu okunamadı (${esc(err.message)}); yayın önerileri yukarıda.</p>`; }
    }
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
      <div class="entity-links">${link(p.openalex, 'OpenAlex')}${p.orcid ? link(p.orcid.startsWith('http') ? p.orcid : 'https://orcid.org/' + p.orcid, 'ORCID') : ''}<button type="button" class="link-btn uif-btn">İş birliği formu ›</button></div></div>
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
      const sec = (cls, icon, title, list, off) => list.length ? `<section class="tier ${cls}"><header><span class="tier-icon">${icon}</span><h3>${title}</h3><span class="count">${list.length}</span></header><div class="cards">${list.map((u, i) => uniCard(u, `data-i="${i + off}"${cityAttr([u.city])}`)).join('')}</div></section>` : '';
      box.innerHTML = `<div class="result-meta"><span><b>${d.total}</b> üniversite · patent ve yayın uyumuna göre${mine.length ? ` · ${mine.length} sizin önerdiğiniz` : ''}</span></div>${filterBox('Üniversitelerde ada göre ara…')}` +
        sec('tier-user', '✚', 'Sizin önerdikleriniz', mine, 0) + (mine.length ? sec('tier-1', '★', 'Sistemin önerdikleri', d.items, mine.length) : `<div class="cards">${d.items.map((u, i) => uniCard(u, `data-i="${i}"${cityAttr([u.city])}`)).join('')}</div>`);
      attachFilter(box);
      resultMap(box, all.map(u => ({cities: [u.city]})), {title: 'Önerilen üniversitelerin haritası', unit: 'üniversite'});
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
      <button type="button" class="link-btn uif-btn">İş birliği formu ›</button></div>${scoreBtn(u.score, '')}</article>`;
  }

  /* ============================================================ ÜNİVERSİTE → FİRMA */
  function uniSide() {
    $('#side').innerHTML = `<div class="side-head"><span class="step">01</span><h2>Akademisyeni adıyla bul</h2></div>
      <form id="ya-form" class="search"><input id="ya-q" type="search" minlength="3" maxlength="120" placeholder="Ad soyad — üniversitesini bilmeseniz de" required><button class="primary" type="submit">YÖK'te ara</button></form>
      <div id="ya-people" class="list"></div>
      <div class="side-head"><span class="step">02</span><h2>ya da üniversite seç</h2></div>
      <form id="un-form" class="search"><input id="un-q" type="search" maxlength="120" placeholder="Ad — ör. Orta Doğu Teknik">${citySelect('un-city')}</form>
      <div id="un-list" class="list">${skeleton(5)}</div>`;
    content(empty('🏛', 'Bir üniversite seçin', 'Sonra firma önerisi alabilir ya da üniversitenin bir akademisyenini seçip ona firma önerebilirsiniz.'));
    let t;
    const load = async () => {
      try {
        const d = await api(`/api/universities?q=${encodeURIComponent($('#un-q').value)}&city=${encodeURIComponent($('#un-city').value)}`);
        $('#un-list').innerHTML = d.items.length ? d.items.map((u, i) => `<button type="button" class="row" data-i="${i}">${logo('university', u, 'sm')}<span><strong>${esc(u.name)}</strong><small>${esc(u.city)} · ${esc(u.kind)}</small><small class="muted">${u.patents === null ? 'Patentler henüz alınmadı' : `${u.patents} patent`}</small></span></button>`).join('') : '<p class="muted pad">Üniversite bulunamadı.</p>';
        $$('#un-list .row').forEach(b => b.onclick = () => { $$('#un-list .row').forEach(x => x.classList.remove('sel')); b.classList.add('sel'); openUni(d.items[b.dataset.i]); });
      } catch (err) { toast('error', 'Liste', err.message); }
    };
    $('#un-form').onsubmit = e => { e.preventDefault(); load(); };
    $('#ya-form').onsubmit = async e => {
      e.preventDefault();
      $('#ya-people').innerHTML = skeleton(3);
      try {
        const d = await api('/api/academics/search?q=' + encodeURIComponent($('#ya-q').value.trim()));
        $('#ya-people').innerHTML = d.items.length ? d.items.slice(0, 30).map((p, i) => `<button type="button" class="row" data-i="${i}">${logo('person', p, 'sm')}<span><strong>${esc(p.name)}</strong><small>${esc([p.title, p.university].filter(Boolean).join(' · '))}</small><small class="muted">${esc(p.department || p.faculty || '')}</small></span></button>`).join('') : '<p class="muted pad">YÖK\'te bu adla akademisyen bulunamadı.</p>';
        $$('#ya-people .row').forEach(b => b.onclick = () => { $$('#ya-people .row').forEach(x => x.classList.toggle('sel', x === b)); startProfile(d.items[b.dataset.i]); });
      } catch (err) { $('#ya-people').innerHTML = ''; toast('error', 'YÖK araması', err.message); }
    };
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
      <div class="goal-pick" role="group" aria-label="Sonraki adım"><div class="filters-title"><span class="step">02</span><h3>Ne yapmak istiyorsunuz?</h3></div>
        <div class="goal-btns"><button type="button" class="goal on" data-goal="firm" aria-pressed="true"><b>Firma öner</b><span>Üniversitenin patent ve yayın konularına uyan firmalar</span></button>
        <button type="button" class="goal" data-goal="academic" aria-pressed="false"><b>Akademisyen seç</b><span>Bu üniversiteden bir akademisyen seçin; profili çıkarılır ve ona firma önerilir</span></button></div></div>
      <div class="filters" id="uni-acad" hidden><div class="filters-title"><span class="step">03</span><h3>${esc(u.name)} akademisyeni</h3></div>
        <form id="ua-form" class="search"><input id="ua-q" type="search" minlength="3" maxlength="120" placeholder="Ad soyad ile YÖK'te ara — ör. Kadir Aydın" required><button class="primary" type="submit">YÖK'te ara</button></form>
        <p class="hint">ya da fakülteden seçin (YÖK Akademik kurum dizini):</p>
        <div id="ua-facs" class="ua-facs"></div><div id="ua-deps" class="ua-facs"></div>
        <input id="ua-filter" class="ua-filter" type="search" placeholder="Listede ada göre süz…" hidden>
        <div id="ua-people" class="list ua-people"></div></div>
      <div class="filters" id="uni-firm"><div class="filters-title"><span class="step">03</span><h3>Firma önerisi</h3></div>${pickerHTML('uf-city', 'İl', 'İl ekle…')}${pickerHTML('uf-firms', 'Sizin önerdiğiniz firmalar — sonuçlara eklenir', 'Firma adı yaz, ekle…')}<label class="grow kw"><span>Arama anahtarları — boş bırakılırsa patent ve yayın konuları kullanılır</span><input id="uf-kw" type="search" maxlength="300" placeholder="ör. adli bilişim, hukuk, siber güvenlik"></label>${sourceChips('uf-src')}<div class="basis-row">${fixedBasis('Üniversitenin', 'Patentleri ve yayın konuları')}${basisChips('uf-fields', 'Firmanın hangi bilgilerine göre', FIRM_FIELDS)}</div><button type="button" class="primary" id="uf-go">Firma öner</button></div>
      <div id="uf-results"></div>`);
    $('#up-btn').onclick = () => showPatents(u.name, u.patents);
    picker('uf-city', SRC.city, u.city ? [{id: u.city, name: u.city}] : []); picker('uf-firms', SRC.firm('uf-city'));
    if (!u.patents.total) toast('info', 'Patent yok', `${u.name}: öneriler yayın konularından (OpenAlex) çıkarılıyor.`, 4000);
    const go = () => suggestFirms(`/api/universities/${u.id}/firms?sources=${pickedSources('uf-src')}&city=${pickIds('uf-city')}&firms=${pickIds('uf-firms')}&q=${encodeURIComponent($('#uf-kw').value.trim())}${basisQS('', 'uf-fields')}`, subject, '#uf-results', true);
    $('#uf-go').onclick = go;
    $('#uf-kw').onkeydown = e => { if (e.key === 'Enter') go(); };
    uniAcademics(u);
    go();
  }
  /** Üniversiteler → Akademisyen seç: YÖK'te ad araması (bu üniversiteyle süzülür) ya da fakülte → bölüm → kişi. */
  function uniAcademics(u) {
    let rows = [], facsLoaded = false, yokId = '';
    const short = foldTr(u.name).replace(/\s*universitesi$/, '');
    const draw = (list, note = '') => {
      const q = foldTr($('#ua-filter').value);
      const shown = list.filter(p => !q || foldTr(p.name).includes(q));
      $('#ua-people').innerHTML = note + (shown.length ? shown.slice(0, 300).map((p, i) => `<button type="button" class="row" data-i="${list.indexOf(p)}">${logo('person', p, 'sm')}<span><strong>${esc(p.name)}</strong><small>${esc([p.title, p.university].filter(Boolean).join(' · '))}</small><small class="muted">${esc([p.faculty, p.department].filter(Boolean).join(' · '))}</small></span></button>`).join('') : '<p class="muted pad">Kimse yok.</p>');
      $$('#ua-people .row').forEach(b => b.onclick = () => startProfile(list[b.dataset.i]));
    };
    $('#ua-filter').oninput = () => draw(rows);
    const loadFacs = async () => {
      if (facsLoaded) return; facsLoaded = true;
      $('#ua-facs').innerHTML = '<p class="muted small">Fakülteler YÖK\'ten okunuyor…</p>';
      try {
        const d = await api('/api/yok/university?name=' + encodeURIComponent(u.name));
        yokId = d.id;
        $('#ua-facs').innerHTML = d.items.length ? d.items.map((x, i) => `<button type="button" class="chip-btn" data-i="${i}">${esc(x.name)}</button>`).join('') : '<p class="muted small">YÖK\'te fakülte listesi bulunamadı; ad ile arayın.</p>';
        $$('#ua-facs .chip-btn').forEach(b => b.onclick = async () => {
          $$('#ua-facs .chip-btn').forEach(x => x.classList.toggle('on', x === b));
          $('#ua-deps').innerHTML = ''; $('#ua-people').innerHTML = skeleton(4);
          try {
            const f = await api(`/api/yok/faculty?uid=${encodeURIComponent(yokId)}&faculty=${encodeURIComponent(d.items[b.dataset.i].raw)}`);
            const all = f.people || [];
            $('#ua-deps').innerHTML = f.departments.length > 1 ? `<button type="button" class="chip-btn on" data-k="*">Tümü (${all.length})</button>` + f.departments.map((x, i) => `<button type="button" class="chip-btn" data-k="${i}">${esc(x.name)} (${x.count})</button>`).join('') : '';
            $$('#ua-deps .chip-btn').forEach(c => c.onclick = () => {
              $$('#ua-deps .chip-btn').forEach(x => x.classList.toggle('on', x === c));
              rows = c.dataset.k === '*' ? all : all.filter(p => p.department === f.departments[c.dataset.k].key); draw(rows);
            });
            rows = all; $('#ua-filter').hidden = false; draw(rows);
          } catch (err) { $('#ua-people').innerHTML = ''; toast('error', 'YÖK kadrosu', err.message); }
        });
      } catch (err) { facsLoaded = false; $('#ua-facs').innerHTML = ''; toast('error', 'YÖK fakülteleri', err.message); }
    };
    $$('.goal-pick .goal').forEach(b => b.onclick = () => {
      $$('.goal-pick .goal').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      const acad = b.dataset.goal === 'academic';
      $('#uni-acad').hidden = !acad; $('#uni-firm').hidden = acad; $('#uf-results').hidden = acad;
      if (acad) { loadFacs(); $('#ua-q').focus(); }
    });
    $('#ua-form').onsubmit = async e => {
      e.preventDefault();
      $('#ua-people').innerHTML = skeleton(3);
      try {
        const d = await api('/api/academics/search?q=' + encodeURIComponent($('#ua-q').value.trim()));
        const mine = d.items.filter(p => foldTr(p.university || '').includes(short));
        rows = mine.length ? mine : d.items; $('#ua-filter').hidden = rows.length < 8;
        draw(rows, mine.length || !d.items.length ? '' : `<p class="hint">△ Bu adla ${esc(u.name)} kadrosunda kimse çıkmadı; YÖK'teki tüm sonuçlar gösteriliyor.</p>`);
      } catch (err) { $('#ua-people').innerHTML = ''; toast('error', 'YÖK araması', err.message); }
    };
  }

  /* ============================================================ AYARLAR (Gemini · WhatsApp) */
  let waTimer = null;
  function settingsSide() {
    $('#side').innerHTML = `<div class="side-head"><span class="step">01</span><h2>Ayarlar</h2></div>
      <p class="hint">Anahtarlar bu bilgisayarda <code>.runtime/settings.json</code> dosyasında durur; ekrana ve kayıtlara yazılmaz.</p>
      <p class="hint">WhatsApp yalnız siz "Bağlan" deyince açılır. Kendinize <b>@asf</b> yazınca bot ne önermek istediğinizi sorar.</p>`;
    content(`<div class="set-grid">
      <section class="set-card" id="set-keys"><h3>Servis anahtarları</h3><p class="muted small">Hepsi ücretsiz alınır ve isteğe bağlıdır; girilince yeniden başlatmadan kullanılır.</p><div id="keys-body">${skeleton(1)}</div></section>
      <section class="set-card" id="set-gem"><h3>Gemini</h3><p class="muted small">Benzerlik analizinde kullanılır.</p><div id="gem-body">${skeleton(1)}</div></section>
      <section class="set-card" id="set-wa"><h3>WhatsApp</h3><p class="muted small">Telefonunuzdan, kendi numaranıza ("Kendine mesaj" sohbeti) yazarak öneri alın.</p><div id="wa-body">${skeleton(1)}</div>
        <div class="wa-guide"><h4>Nasıl kullanılır?</h4><ol>
          <li><b>Bağlan</b>'a basın; çıkan QR kodunu telefonda <i>WhatsApp → Ayarlar → Bağlı cihazlar → Cihaz bağla</i> ile okutun. (Bir kez yeterli.)</li>
          <li>WhatsApp'ta <b>kendi adınızla olan sohbeti</b> ("Kendine mesaj") açın.</li>
          <li><code>@asf</code> yazın; sonra hep <b>numara</b> ile ilerlersiniz: <b>1</b> Firma → Akademisyen · <b>2</b> Firma → Üniversite · <b>3</b> Üniversite → Firma · <b>4</b> Akademisyen → Firma.</li>
          <li>Adı yazın (ör. <i>MAN</i>). Bot "MAN Türkiye A.Ş. mi?" diye sorar: <b>1</b> evet, <b>2</b> hayır.</li>
          <li>Bot sorar: belirli bir üniversiteden mi / tüm Türkiye mi; firmanın ili mi / tüm Türkiye mi / kendi önerinizi eklemek mi. Numarayla seçin; öneriler arayüzdekiyle aynı hesaplanır (patent + yayın).</li>
          <li>Sonuçtan sonra: <b>1</b> ayrıntılı PDF (künye, öneriler, tamamlayıcı firma, konsorsiyum, düzenleme, laboratuvar) · hoca seçip <b>hocanın PDF\'i</b> · <b>2</b> firmaya diğer öneri (akademisyen ↔ üniversite) · <b>3</b> yeni arama.</li>
          <li><code>iptal</code> kapatır, <code>@asf yardım</code> tüm adımları yazar.</li></ol>
          <p class="muted small">Bot yalnız <b>@asf</b> ile başlayan konuşmaya cevap verir; diğer notlarınızı okumaz. 30 dk yazmazsanız konuşma kapanır. Akademisyenin profili daha önce çıkarılmadıysa birkaç dakika sürer, bitince haber verir.</p></div></section></div>`);
    loadKeys(); loadGemini(); loadWa();
  }
  // Her servis ayrı kaydedilir, ayrı denenir, ayrı silinir.
  const KEY_GROUPS = [
    ['openalex', 'OpenAlex', [['openalex_key', 'API anahtarı']], 'Yayın aramalarında kişisel kota (anahtarsız ortak günlük kota kullanılır).', 'https://openalex.org/settings/api'],
    ['epo', 'EPO patentleri', [['epo_key', 'Consumer Key'], ['epo_secret', 'Consumer Secret']], 'developers.epo.org → My Apps → uygulama ekle; Key ve Secret birlikte gerekir.', 'https://developers.epo.org/'],
    ['serper', 'Serper.dev', [['serper_key', 'API anahtarı']], 'Google sonuçları; kurum sitesinde akademisyen ararken kullanılır.', 'https://serper.dev/api-keys'],
  ];
  async function loadKeys() {
    let d; try { d = await api('/api/settings'); } catch (err) { $('#keys-body').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const k = d.keys || {};
    $('#keys-body').innerHTML = KEY_GROUPS.map(([svc, title, fields, hint, url]) => {
      const saved = fields.every(([id]) => k[id]), own = fields.some(([id]) => k[id] === 'file');
      return `<form class="set-form key-group" data-svc="${svc}" autocomplete="off">
        <h4>${title} · <b>${saved ? 'kayıtlı ✓' : 'yok'}</b>${saved && !own ? ' <span class="muted">(.env)</span>' : ''}</h4>
        ${fields.map(([id, label]) => `<label><span>${label}</span><input data-key="${id}" type="password" autocomplete="new-password" maxlength="300" placeholder="${k[id] ? 'Kayıtlı; değiştirmek için yazın' : 'Anahtarı yapıştırın'}"></label>`).join('')}
        <small class="muted">${hint} <a href="${url}" target="_blank" rel="noopener">Anahtar al</a></small>
        <div class="set-acts"><button class="primary" type="submit">Kaydet</button><button type="button" class="btn" data-key-test>Bağlantıyı dene</button>${own ? '<button type="button" class="btn danger" data-key-del>Sil</button>' : ''}</div>
        <p class="muted small" data-key-status role="status"></p></form>`;
    }).join('');
    $$('#keys-body .key-group').forEach(form => {
      const svc = form.dataset.svc, ids = KEY_GROUPS.find(g => g[0] === svc)[2].map(f => f[0]);
      const status = t => { $('[data-key-status]', form).textContent = t; };
      form.onsubmit = async e => {
        e.preventDefault();
        const keys = Object.fromEntries($$('[data-key]', form).map(i => [i.dataset.key, i.value.trim()]).filter(([, v]) => v));
        if (!Object.keys(keys).length) return status('Anahtarı yazın.');
        if (svc === 'epo' && Object.keys(keys).length < 2 && !ids.every(id => k[id])) return status('Consumer Key ve Consumer Secret ikisi de gerekli.');
        status('Kaydediliyor…');
        try { await api('/api/settings/keys', {keys}); await session(); toast('success', 'Anahtarlar', 'Kaydedildi.'); loadKeys(); } catch (err) { status(err.message); }
      };
      $('[data-key-test]', form).onclick = async e => {
        const btn = e.currentTarget; btn.disabled = true; status('Deneniyor…');
        try { const r = await api('/api/settings/keys/test', {service: svc}); status((r.ok ? '✓ ' : '✗ ') + r.message); } catch (err) { status(err.message); }
        finally { btn.disabled = false; }
      };
      const del = $('[data-key-del]', form);
      if (del) del.onclick = async () => { try { await api('/api/settings/keys', {clear: ids}); await session(); toast('info', 'Anahtarlar', 'Anahtar silindi.'); loadKeys(); } catch (err) { status(err.message); } };
    });
  }
  async function loadGemini() {
    let d; try { d = await api('/api/settings'); } catch (err) { $('#gem-body').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    $('#gem-body').innerHTML = `<form id="gem-form" class="set-form">
      <p class="small">Anahtar: <b>${d.gemini_key ? 'kayıtlı ✓' : 'yok'}</b>${d.gemini_source === 'env' ? ' <span class="muted">(.env dosyasından)</span>' : ''}</p>
      <label><span>Yeni API anahtarı</span><input id="gem-key" type="password" autocomplete="off" maxlength="200" placeholder="${d.gemini_key ? 'Değiştirmek için yazın' : 'AIza…'}"></label>
      <label><span>Model</span><input id="gem-model" list="gem-models" maxlength="80" value="${esc(d.gemini_model)}"><datalist id="gem-models">${(d.models || []).map(m => `<option value="${esc(m)}">`).join('')}</datalist></label>
      <div class="set-acts"><button class="primary" type="submit">Kaydet</button>${d.gemini_key && d.gemini_source === 'file' ? '<button type="button" class="btn danger" id="gem-del">Anahtarı sil</button>' : ''}</div></form>`;
    $('#gem-form').onsubmit = async e => {
      e.preventDefault();
      try { await api('/api/settings/gemini', {key: $('#gem-key').value.trim(), model: $('#gem-model').value.trim()}); await session(); toast('success', 'Gemini', 'Ayar kaydedildi.'); loadGemini(); }
      catch (err) { toast('error', 'Gemini', err.message); }
    };
    const del = $('#gem-del'); if (del) del.onclick = async () => { try { await api('/api/settings/gemini', {key: '', model: $('#gem-model').value.trim(), clear: true}); await session(); toast('info', 'Gemini', 'Anahtar silindi.'); loadGemini(); } catch (err) { toast('error', 'Gemini', err.message); } };
  }
  async function loadWa() {
    clearTimeout(waTimer);
    if (mode !== 'settings' || !$('#wa-body')) return;
    let d; try { d = await api('/api/wa/status'); } catch (err) { $('#wa-body').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const st = {missing: 'Kütüphane kurulu değil', off: 'Bağlı değil', connecting: 'Bağlanıyor…', qr: 'QR kodu okutun', on: 'Bağlı ✓'}[d.state] || d.state;
    $('#wa-body').innerHTML = `<p class="small">Durum: <b>${esc(st)}</b>${d.error ? ` <span class="muted">· ${esc(d.error)}</span>` : ''}</p>
      ${d.state === 'off' && d.paired ? `<p class="wa-warn">Sunucu yeniden başlatılınca WhatsApp bağlantısı kapanır; bu yüzden bot şu an cevap vermez. <b>Bağlan</b>'a basın (oturum kayıtlı, QR gerekmez) ya da aşağıdan otomatik bağlanmayı açın.</p>` : ''}
      ${d.state === 'missing' ? `<p class="small">Terminalde şunu çalıştırıp sunucuyu yeniden başlatın:</p><pre class="set-code">pip install neonize segno</pre>` : ''}
      ${d.qr ? `<div class="wa-qr"><img src="${esc(d.qr)}" alt="WhatsApp bağlantı QR kodu"></div><p class="muted small">WhatsApp → Ayarlar → Bağlı cihazlar → Cihaz bağla</p>` : ''}
      <label class="set-check"><input type="checkbox" id="wa-auto" ${d.auto ? 'checked' : ''}> Sunucu açılınca otomatik bağlan</label>
      <div class="set-acts">${d.state === 'off' ? '<button type="button" class="primary" id="wa-on">Bağlan</button>' : ''}${d.state === 'on' || d.state === 'qr' || d.state === 'connecting' ? '<button type="button" class="btn danger" id="wa-off">Bağlantıyı kes</button>' : ''}${d.state === 'on' ? '<button type="button" class="btn" id="wa-test">Kendime deneme mesajı</button>' : ''}</div>`;
    const bind = (id, path, body = {}) => { const b = $(id); if (b) b.onclick = async () => { try { await api(path, body); } catch (err) { toast('error', 'WhatsApp', err.message); } loadWa(); }; };
    bind('#wa-on', '/api/wa/connect'); bind('#wa-off', '/api/wa/logout'); bind('#wa-test', '/api/wa/test');
    $('#wa-auto').onchange = async e => { try { await api('/api/settings/wa', {auto: e.target.checked}); } catch (err) { toast('error', 'WhatsApp', err.message); } };
    if (d.state === 'qr' || d.state === 'connecting') waTimer = setTimeout(loadWa, 2500);
  }

  /* ============================================================ FİRMA EKLE (LinkedIn ilanları · resmî site · Vikipedi) */
  const shortUrl = u => { try { const x = new URL(u); return x.hostname.replace(/^www\./, '') + (x.pathname.length > 1 ? decodeURI(x.pathname) : ''); } catch { return u; } };
  function firmAddSide(opts = {}) {
    const pre = opts.prefill || {};
    $('#side').innerHTML = `<div class="side-head"><span class="step">01</span><h2>Firma ekle</h2></div>
      <form id="fx-form" class="search">
        <input id="fx-name" type="search" minlength="2" maxlength="160" placeholder="Firma adı — ör. Eko Kaynak" required value="${esc(pre.name || '')}">
        ${citySelect('fx-city', pre.city || '', 'İl (isteğe bağlı)')}
        <input id="fx-site" inputmode="url" maxlength="300" placeholder="Site linki (isteğe bağlı) — ör. ekokaynak.com" value="${esc(pre.website || '')}">
        <button class="primary" type="submit">Ara</button></form>
      <p class="hint">Firma LinkedIn şirket sayfalarında aranır; ilanı olmasa da bulunur. Site linki verilirse "Hakkımızda", "Ürünler", "Hizmetler" gibi sayfalar da okunur; Vikipedi kaydı varsa künye eklenir. Kaydetmeden önce her şeyi düzeltebilirsiniz.</p>`;
    content(empty('✚', 'Listede olmayan firmayı ekleyin', 'Ad ve il yazıp <b>Ara</b>\'ya basın. Önizlemeyi düzeltip kaydedince firma eşleştirme havuzuna girer.'));
    const values = () => ({name: $('#fx-name').value.trim(), city: $('#fx-city').value, website: $('#fx-site').value.trim()});
    $('#fx-form').onsubmit = async e => {
      e.preventDefault();
      const q = values(), my = ++seq;
      if (q.name.length < 2) { toast('warn', 'Firma adı', 'En az 2 harf yazın.'); return; }
      content(`<div class="progress inline"><div class="progress-head"><span class="spinner"></span><strong>LinkedIn'de "${esc(q.name)}"${q.city ? ` · ${esc(q.city)}` : ''} ilanları aranıyor…</strong></div><div class="bar"><i></i></div></div>`);
      let d;
      try { d = await api(`/api/intake/linkedin?name=${encodeURIComponent(q.name)}&city=${encodeURIComponent(q.city)}`); }
      catch (err) { if (my === seq) { content(''); toast('error', 'LinkedIn araması', err.message); } return; }
      if (my === seq) intakeCandidates(d, q);
    };
    if (opts.auto && pre.name) intakePreview({...values(), auto: true});
  }
  function intakeCandidates(d, q) {
    const items = d.items || [], others = d.others || [], all = [...items, ...others];
    const card = (g, i) => `<article class="card" data-i="${i}" style="--d:${Math.min(i, 12) * 35}ms">
          <span class="logo md"><span class="mono" style="--h:${hue(g.company)}">${esc(initials(g.company))}</span>${safe(g.logo) ? `<img src="${esc(safe(g.logo))}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>
          <div class="card-main"><h4>${esc(g.company)}</h4><p class="meta">${esc([g.industry, ...g.locations.slice(0, 3)].filter(Boolean).join(' · '))}</p>
            <div class="badges">${g.jobs.length ? `<span class="badge">${g.jobs.length} açık ilan</span>` : ''}${g.from_search ? '<span class="badge">LinkedIn şirket sayfası</span>' : ''}${g.match ? '<span class="badge teal">Ad uyuşuyor</span>' : '<span class="badge gold">Ad tam uymuyor</span>'}</div>
            ${g.about ? `<p class="meta">${esc(g.about)}</p>` : ''}<ul class="works">${g.jobs.slice(0, 3).map(j => `<li>${link(j.url, j.title)} <span class="muted">${esc(j.location)}</span></li>`).join('')}</ul>
            <div class="entity-links">${link(g.linkedin_url, 'LinkedIn sayfası')}<button type="button" class="primary sm fx-pick">Bu firma</button></div></div></article>`;
    content(`<div class="filters-title"><span class="step">02</span><h3>LinkedIn'de bulunan firmalar</h3></div>
      ${d.error ? `<p class="hint">△ ${esc(d.error)}</p>` : ''}
      ${items.length ? `<div class="cards">${items.map(card).join('')}</div>` : ''}
      ${others.length ? `<details class="fx-others"><summary>Ad uymayan sonuçlar (${others.length})</summary><div class="cards">${others.map((g, k) => card(g, items.length + k)).join('')}</div></details>` : ''}
      <div class="fx-none"><button type="button" class="link-btn" id="fx-skip">${items.length ? 'Hiçbiri değil · ' : ''}LinkedIn olmadan devam et (site ve Vikipedi) ›</button>${link(d.search_url, "Aramayı LinkedIn'de aç")}</div>`);
    $$('.fx-pick').forEach(b => b.onclick = () => { const g = all[b.closest('.card').dataset.i]; intakePreview({...q, company: g.company, linkedin_url: g.linkedin_url, jobs: g.jobs, about: g.about || '', industry: g.industry || '', logo: g.logo || ''}); });
    $('#fx-skip').onclick = () => intakePreview(q);
  }
  async function intakePreview(q) {
    const my = ++seq;
    const what = [q.linkedin_url || q.auto ? 'LinkedIn şirket sayfası' : '', q.website ? 'resmî site' : '', 'Vikipedi'].filter(Boolean).join(', ');
    content(`<div class="progress inline"><div class="progress-head"><span class="spinner"></span><strong>Bilgiler toplanıyor: ${esc(what)}…</strong></div><div class="bar"><i></i></div><p class="hint">İlanlar arasında kısa beklemeler var; 10–40 saniye sürebilir.</p></div>`);
    let d;
    try {
      d = await api('/api/intake/preview', {name: q.name, city: q.city || '', website: q.website || '', company: q.company || '', linkedin_url: q.linkedin_url || '',
        jobs: (q.jobs || []).map(j => ({id: j.id, title: (j.title || '').slice(0, 200), location: (j.location || '').slice(0, 160), url: (j.url || '').slice(0, 300)})), auto_linkedin: !!q.auto,
        about: (q.about || '').slice(0, 600), industry: (q.industry || '').slice(0, 160), logo: (q.logo || '').slice(0, 600)});
    } catch (err) { if (my === seq) content(empty('!', 'Bilgi toplanamadı', esc(err.message))); return; }
    if (my === seq) intakeEditor(d);
  }
  function intakeEditor(d) {
    const r = d.record, P = d.parts || {}, li = P.linkedin || {}, site = P.site || {}, wiki = P.wiki || {};
    const part = (title, body) => `<details class="fx-part"><summary>${esc(title)}</summary>${body}</details>`;
    const facts = [['Sektör', wiki.industry], ['Ürünler', wiki.products], ['Kuruluş', wiki.founded], ['Çalışan', wiki.employees], ['Merkez', wiki.hq]].filter(([, v]) => v);
    content(`<div class="filters-title"><span class="step">03</span><h3>Önizle ve kaydet</h3></div>
      ${(d.existing || []).length ? `<div class="fx-warn"><b>Bu ad listede var:</b> ${d.existing.map(f => `<button type="button" class="link-btn" data-open="${esc(f.id)}">${esc(f.name)}</button> <span class="muted small">(${esc(f.sources.join(', '))})</span>`).join(' · ')}<br><span class="muted small">Kaydederseniz bu bilgiler aynı adlı firmayla birleşir, tanımı zenginleşir.</span></div>` : ''}
      ${(d.notes || []).map(n => `<p class="hint">△ ${esc(n)}</p>`).join('')}
      <form id="fx-save" class="fx-form">
        <label class="grow"><span>Firma adı</span><span class="fx-name">${logo('firm', {name: r.name, logo: r.logo, website: r.website}, 'md')}<input name="name" maxlength="160" required value="${esc(r.name)}"></span><input type="hidden" name="logo" value="${esc(r.logo || '')}"></label>
        ${citySelect('fx-scity', r.city, 'İl belirtilmemiş')}
        <label class="grow"><span>Site</span><input name="website" inputmode="url" maxlength="300" value="${esc(r.website)}"></label>
        <label class="grow"><span>LinkedIn şirket sayfası</span><input name="linkedin" inputmode="url" maxlength="300" value="${esc(r.linkedin)}"></label>
        <label class="grow full"><span>Sektör</span><input name="sector" maxlength="120" value="${esc(r.sector)}"></label>
        <label class="grow full"><span>Tanım · eşleştirme bu metinle yapılır (<em id="fx-len">${r.text.length.toLocaleString('tr')}</em> karakter)</span><textarea name="text" rows="10" maxlength="20000">${esc(r.text)}</textarea></label>
        <div class="full fx-src"><span class="basis-title">Kaynaklar</span> ${r.sources.map(x => link(x.url, x.label)).join(' · ') || '<span class="muted">Kaynak bulunamadı; tanımı ve sektörü elle yazın.</span>'}</div>
        <div class="full">
          ${li.jobs ? part(`LinkedIn · ${li.jobs} ilan okundu`, `${[...(li.industries || []), ...(li.functions || [])].length ? `<div class="chips">${chips([...(li.industries || []), ...(li.functions || [])])}</div>` : ''}<ul class="works">${(li.titles || []).map(t => `<li>${esc(t)}</li>`).join('')}</ul>`) : ''}
          ${(site.pages || []).length ? part(`Resmî site · ${site.pages.length} sayfa okundu`, `<ul class="works">${site.pages.map(u => `<li>${link(u, shortUrl(u))}</li>`).join('')}</ul>`) : ''}
          ${wiki.url ? part('Vikipedi künyesi', `${facts.length ? `<dl class="fx-dl">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}${wiki.summary ? `<p class="small">${esc(wiki.summary)}</p>` : ''}${link(wiki.url, 'Vikipedi sayfası')}`) : ''}
        </div>
        <div class="full fx-actions"><button class="primary" type="submit">Kaydet</button><span class="muted small">data/ozel_firmalar.json dosyasına kaynak ve tarihle yazılır; firma hemen eşleştirmeye girer.</span></div>
      </form>`);
    $$('[data-open]').forEach(b => b.onclick = () => { setMode('firms'); openFirm(b.dataset.open); });
    const ta = $('#fx-save textarea');
    ta.oninput = () => { $('#fx-len').textContent = ta.value.length.toLocaleString('tr'); };
    $('#fx-save').onsubmit = async e => {
      e.preventDefault();
      const F = new FormData(e.target), btn = $('#fx-save button[type=submit]');
      btn.disabled = true;
      try {
        const out = await api('/api/intake/save', {name: F.get('name'), city: $('#fx-scity').value, website: F.get('website'), linkedin: F.get('linkedin'), logo: F.get('logo') || '',
          sector: F.get('sector'), text: F.get('text'), sources: r.sources});
        await session();
        $('#hero-stats strong').textContent = S.firms.toLocaleString('tr');
        toast('success', 'Firma kaydedildi', `${out.entry.name} eşleştirme havuzunda.`);
        content(empty('✓', `${out.entry.name} kaydedildi`, `Firma havuzu güncellendi: ${S.firms.toLocaleString('tr')} firma.`) +
          (out.firm ? `<p class="fx-done"><button type="button" class="primary" id="fx-open">Firmayı aç</button></p>` : ''));
        if (out.firm) $('#fx-open').onclick = () => { setMode('firms'); openFirm(out.firm.id); };
      } catch (err) { btn.disabled = false; toast('error', 'Kaydedilemedi', err.message); }
    };
  }

  /* ============================================================ İŞ BİRLİĞİ FORMU (UİF-01) */
  // Şablondaki bölümler: [alan, etiket, tür, seçenekler]. Tür: '' metin · full · long (çok satır) · num · sel · ths · list (öneri listesi) · yn / vy (Evet-Hayır / Var-Yok grubu)
  const THS = ['Temel ilkeler gözlendi ve raporlandı', 'Teknoloji konsepti / uygulaması formüle edildi', 'Kritik işlev veya özellik analitik/deneysel olarak kanıtlandı',
    'Bileşenler entegre edildi; laboratuvar prototipi doğrulandı', 'Prototip, ilgili çevresel koşulları temsil eden ortamda doğrulandı', 'Sistem/alt sistem prototipi ilgili çevresel ortamda gösterildi',
    'Prototip gerçek operasyonel ortamda gösterildi', 'Sistem tamamlandı; test, gösterim ve üretim hazırlıkları doğrulandı', 'Sistem gerçek kullanımda doğrulandı ve ürün/ticarileşme aşamasına ulaştı'];
  const THS_SETS = ['Genel/ Mühendislik /Sistem Geliştirme', 'Yazılım', 'Tıbbi Cihaz', 'İlaç ve Tedavi', 'Tanı/Tanı Kiti', 'Tarla-Bahçe Biyoteknolojisi', 'Bitki Koruma / Toprak Besleme', 'Hayvan Yetiştirme/Besleme'];
  const UIF = [
    ['Kurum ve proje bilgileri', [['unit', 'Üniversite / Fakülte / Birim', 'full'], ['project', 'Proje / teknoloji adı'], ['lead', 'Proje yürütücüsü / ORCID'], ['contact', 'E-posta / telefon'],
      ['area', 'Teknoloji / uygulama alanı'], ['privacy', 'Gizlilik durumu', 'sel', ['Açık', 'Gizli', 'NDA gerekli']], ['funding', 'Başvuru / çağrı / fon bilgisi (açık çağrılardan seçebilirsiniz)', 'list']]],
    ['Proje özeti', [['aim', 'Amaç: çözülmek istenen problem ve temel amaç (2-3 cümle)', 'long'], ['scope', 'Kapsam: temel faaliyetler, dahil / hariç unsurlar ve kullanım senaryosu', 'long'],
      ['output', 'Beklenen çıktı: prototip, yazılım, yöntem, test sonucu, rapor vb.', 'long']]],
    ['İş-zaman planı', null],
    ['Proje ekibi ve Ar-Ge merkezinden talep', [['uni_people', 'Üniversite kişi sayısı', 'num'], ['firm_people', 'Ar-Ge kişi sayısı', 'num'], ['expertise', 'Gerekli uzmanlıklar / roller', 'full'],
      ['constraint', 'Kritik kişi / kaynak kısıtı', 'full'],
      ['support', 'Talep edilen destek türleri', 'yn', ['Teknik uzmanlık / danışmanlık', 'Altyapı / cihaz / laboratuvar', 'Veri / saha / kullanım senaryosu', 'Yazılım / yapay zekâ geliştirme', 'Prototipleme / entegrasyon', 'Test / doğrulama / sertifikasyon', 'Fon / çağrı / proje yazımı', 'Ticarileşme / iş geliştirme']],
      ['request', 'Talebin kısa açıklaması: beklenen katkı, erişim ve sorumluluklar', 'long']]],
    ['Teknoloji hazırlık seviyesi (THS)', [['ths_set', 'TÜBİTAK soru seti (listede yoksa yazın)', 'list'], ['ths_start', 'Başlangıç THS', 'ths'], ['ths_target', 'Hedef THS', 'ths']]],
    ['Fikri mülkiyet ve kalite / sertifikasyon', [['ip', 'Fikri mülkiyet hakları', 'yn', ['Patent tescili var', 'Patent başvurusu var', 'Faydalı model / tasarım', 'Yazılım / telif', 'Know-how / ticari sır', 'Başvuru / tescil yok']],
      ['quality', 'Kalite / sertifikasyon durumu', 'yn', ['Tamamlandı', 'Devam ediyor', 'Planlandı', 'Başlanmadı', 'Uygulanamaz']],
      ['ip_owner', 'Hak sahipliği / üçüncü taraf yükümlülüğü: kurum, oran ve kısıtlar', 'full'], ['standard', 'Standart / sertifika / test adı (ör. ISO, CE, MIL-STD, akreditasyon)', 'full']]],
    ['Final çıktı, ticarileşme ve pazar', [['out', 'Final çıktı türleri', 'yn', ['Prototip', 'Ürün', 'Yazılım', 'Yöntem / süreç', 'Test / doğrulama', 'Patent / FMH', 'Rapor / yayın']],
      ['market', 'Ticarileşme / ürün / pazar potansiyeli: hedef kullanıcı, değer önerisi, rekabet avantajı, ölçeklenebilirlik, pazara çıkış süresi', 'long']]],
    ['Ekler ve onay', [['attach', 'İsteğe bağlı ek dokümanlar', 'vy', ['Prototip / demo / görsel', 'Gantt / iş-zaman planı', 'İş paketleri / adam-gün', 'Tahmini bütçe / kaynak', 'Teknik rapor / test sonucu', 'Patent / yayın / literatür', 'Pazar / rakip analizi', 'Diğer']],
      ['rep_name', 'Üniversite temsilcisi: ad soyad / unvan'], ['rep_date', 'İmza tarihi (gg.aa.yyyy)']]],
    ['Değerlendirme (Ar-Ge merkezi kullanımı)', [['eval_result', 'Değerlendirme sonucu', 'sel', ['Görüşmeye alınsın', 'Teknik inceleme', 'Revizyon talebi', 'Uygun değil']], ['evaluator', 'Değerlendiren'],
      ['eval_date', 'Tarih (gg.aa.yyyy)'], ['eval_note', 'Kısa not', 'long']]],
  ];
  const UIF_STATUS = {'Taslak': '', 'Gönderildi': 'gold', 'Yanıt geldi': 'teal', 'Değerlendirildi': 'ok'};
  let UIF_CUR = null;  // açık form: {id, firm, person, sources, dirty}
  const openUif = q => setMode('forms', {prefill: q});
  // Kartın iki tarafı → ön doldurma isteği (firma, kayıtlı akademisyen profili, üniversite)
  const uifPair = (...sides) => Object.fromEntries(sides.map(s => [{firm: 'firm_id', academic: 'job_id', university: 'uni_id'}[s?.kind], s?.id]).filter(([k, v]) => k && v));
  const uifIntro = () => content(empty('▤', 'Üniversite İş Birliği Formu (UİF-01)', 'Firma sayfasındaki ya da akademisyen / üniversite kartlarındaki <b>İş birliği formu ›</b> düğmesi formu sistemdeki verilerle doldurur: üniversite ve birim, yürütücü ve ORCID, e-posta, uygulama alanı, firma konuları. Kalanını burada tamamlayın, kaydedin ve şablondaki Excel biçimiyle indirin. Doldurulup geri gelen formu <b>Excel\'den içe aktar</b> ile okuyun.'));
  // Kaydedilmemiş değişiklik varsa ilk tıklama uyarır, ikinci tıklama bırakır
  const uifLeave = () => { if (!UIF_CUR?.dirty) return true; UIF_CUR.dirty = false; toast('warn', 'Kaydedilmemiş değişiklik', 'Açık formda kaydedilmemiş değişiklik var. Kaydet\'e basın ya da bırakmak için yeniden tıklayın.', 5000); return false; };
  function uifField([k, label, type = '', opts]) {
    if (type === 'yn' || type === 'vy') {
      const vals = type === 'yn' ? ['Evet', 'Hayır'] : ['Var', 'Yok'];
      return `<fieldset class="full ib-group"><legend>${esc(label)}</legend>${opts.map((l, i) => `<label class="ib-yn"><span>${esc(l)}</span><select name="${k}${i + 1}"><option value="">—</option>${vals.map(v => `<option>${v}</option>`).join('')}</select></label>`).join('')}</fieldset>`;
    }
    const choice = type === 'sel' ? opts.map(o => [o, o]) : type === 'ths' ? THS.map((t, i) => [i + 1, `${i + 1} · ${t}`]) : null;
    const input = type === 'long' ? `<textarea name="${k}" rows="3" maxlength="4000"></textarea>`
      : choice ? `<select name="${k}"><option value="">Seçiniz</option>${choice.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>`
      : `<input name="${k}" maxlength="${type === 'num' ? 5 : 600}"${type === 'num' ? ' inputmode="numeric"' : ''}${type === 'list' ? ` list="ib-${k}" autocomplete="off"` : ''}>`;
    return `<label class="grow${type === 'long' || type === 'full' ? ' full' : ''}"><span>${esc(label)}</span>${input}</label>`;
  }
  const uifPlan = () => `<div class="full ib-table-wrap"><table class="ib-table"><thead><tr><th>İş paketi</th><th>Kısa faaliyet / kilometre taşı</th><th>Süre (ay)</th><th>Üniversite rolü</th><th>Ar-Ge merkezi rolü</th></tr></thead>
    <tbody>${[1, 2, 3, 4].map(i => `<tr><td><input name="wp${i}_name" maxlength="40" placeholder="İP-${i}" aria-label="İş paketi ${i}: ad"></td><td><input name="wp${i}_task" maxlength="600" aria-label="İş paketi ${i}: faaliyet"></td><td><input name="wp${i}_months" maxlength="2" inputmode="numeric" aria-label="İş paketi ${i}: süre (ay)"></td><td><input name="wp${i}_uni" maxlength="600" aria-label="İş paketi ${i}: üniversite rolü"></td><td><input name="wp${i}_firm" maxlength="600" aria-label="İş paketi ${i}: Ar-Ge merkezi rolü"></td></tr>`).join('')}</tbody></table></div>
    ${uifField(['total_months', 'Toplam tahmini süre (ay)', 'num'])}${uifField(['workload', 'Öngörülen çalışma yükü (kişi-gün)', 'num'])}`;
  function uifFill(form, f) {
    for (const [k, v] of Object.entries(f)) {
      const el = form.elements[k];
      if (!el || el instanceof RadioNodeList) continue;
      if (el.tagName === 'SELECT' && ![...el.options].some(o => o.value === String(v))) el.add(new Option(v, v));  // içe aktarılan, listede olmayan değer
      el.value = v;
    }
  }
  function formsSide(opts = {}) {
    $('#side').innerHTML = `<div class="side-head"><span class="step">01</span><h2>İş birliği formları</h2></div>
      <div class="ib-acts"><button type="button" class="fx-add" id="ib-new"><b>＋</b><span><strong>Yeni form</strong><small>Boş UİF-01; alanları siz doldurursunuz</small></span></button>
      <button type="button" class="fx-add" id="ib-import"><b>⤒</b><span><strong>Excel'den içe aktar</strong><small>Doldurulup geri gelen formu okur</small></span></button></div>
      <p class="hint">Formu sistem verisiyle doldurmak için firma sayfasındaki ya da öneri kartlarındaki <b>İş birliği formu ›</b> düğmesini kullanın. <button type="button" class="link-btn" id="ib-blank">Boş şablonu indir ›</button></p>
      <div id="ib-list" class="list">${skeleton(3)}</div>`;
    $('#ib-new').onclick = () => uifLeave() && uifEditor({status: 'Taslak', fields: {form_date: new Date().toLocaleDateString('tr-TR')}});
    $('#ib-import').onclick = async () => {
      if (!uifLeave()) return;
      try { const f = await uifPick(); if (f) uifEditor({status: 'Yanıt geldi', firm: {name: f.org || ''}, person: {name: (f.lead || '').split('/')[0].trim()}, fields: f}, true); }
      catch (err) { toast('error', 'İçe aktarma', err.message); }
    };
    $('#ib-blank').onclick = () => uifDownload('bos').catch(err => toast('error', 'Excel', err.message));
    UIF_CUR = null;
    uifList();
    if (opts.prefill) uifPrefill(opts.prefill); else uifIntro();
  }
  async function uifList() {
    let d;
    try { d = await api('/api/forms'); } catch (err) { const b = $('#ib-list'); if (b) b.innerHTML = `<p class="muted pad">${esc(err.message)}</p>`; return; }
    const box = $('#ib-list'); if (!box) return;
    box.innerHTML = d.items.length ? d.items.map(x => `<button type="button" class="row${x.id === UIF_CUR?.id ? ' sel' : ''}" data-id="${esc(x.id)}">${logo('firm', {name: x.firm || x.person || 'UİF'}, 'sm')}<span><strong>${esc([x.firm, x.person].filter(Boolean).join(' × ') || 'Adsız form')}</strong><small>${esc(x.project || x.unit || '')}</small><small><span class="badge ${UIF_STATUS[x.status] ?? ''}">${esc(x.status)}</span> ${esc([x.result, x.updated].filter(Boolean).join(' · '))}</small></span></button>`).join('') : '<p class="muted pad">Henüz kayıtlı form yok.</p>';
    $$('.row', box).forEach(b => b.onclick = async () => {
      if (b.dataset.id === UIF_CUR?.id || !uifLeave()) return;
      try { uifEditor(await api('/api/forms/' + b.dataset.id)); } catch (err) { toast('error', 'Form', err.message); }
    });
  }
  async function uifPrefill(q) {
    const my = seq;
    content(skeleton(4));
    try {
      const d = await api('/api/forms/prefill', q);
      if (my !== seq) return;
      uifEditor({status: 'Taslak', ...d});
      toast('success', 'Form hazır', `${Object.keys(d.fields).length} alan sistem verisiyle dolduruldu; kalanını tamamlayıp kaydedin.`, 5000);
    } catch (err) { if (my === seq) { uifIntro(); toast('error', 'Form hazırlanamadı', err.message); } }
  }
  /** Masaüstü penceresinde dosya sunucuda İndirilenler'e yazılıp açılır; tarayıcıda normal indirme. */
  async function uifDownload(id) {
    if (window.pywebview) {
      const r = await api(`/api/forms/${id}/export`, {});
      toast('success', 'Excel', `İndirilenler klasörüne kaydedildi: ${r.name}`, 5000);
      return;
    }
    const a = Object.assign(document.createElement('a'), {href: `/api/forms/${encodeURIComponent(id)}/xlsx`, download: ''});
    document.body.append(a); a.click(); a.remove();
    toast('success', 'Excel', 'Form şablondaki biçimiyle indirildi.');
  }
  /** Seçilen dolu UİF-01 dosyası sunucuda okunur; şablondaki ipucu metinleri boş sayılır. */
  async function uifPick() {
    const inp = Object.assign(document.createElement('input'), {type: 'file', accept: '.xlsx', hidden: true});
    document.body.append(inp);
    const file = await new Promise(res => { inp.onchange = () => res(inp.files[0]); inp.oncancel = () => res(null); inp.click(); });
    inp.remove();
    if (!file) return null;
    if (file.size > 5e6) throw new Error('Dosya 5 MB\'tan büyük; UİF-01 formu olmayabilir.');
    const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('Dosya okunamadı.')); r.readAsDataURL(file); });
    return (await api('/api/forms/import', {data})).fields;
  }
  function uifEditor(rec, dirty = false) {
    const cur = UIF_CUR = {id: rec.id || '', firm: rec.firm || {}, person: rec.person || {}, sources: {...(rec.sources || {})}, dirty};
    const who = [cur.firm.name, cur.person.name].filter(Boolean).join(' × ');
    content(`<form id="ib-form" novalidate>
      <div class="entity" id="ib-editor">${logo('firm', {name: cur.firm.name || cur.person.name || 'UİF'}, 'xl')}<div class="entity-main"><p class="eyebrow">UİF-01 · Üniversite İş Birliği Başvuru / Ön Değerlendirme Formu</p><h2>${esc(who || 'Yeni form')}</h2>
        <p class="muted small"><span id="ib-when">${rec.updated ? `Son kayıt ${esc(rec.updated)}` : 'Henüz kaydedilmedi'}</span>${cur.firm.id ? ' · <button type="button" class="link-btn" id="ib-back">Firmaya dön ›</button>' : ''}</p></div></div>
      ${(rec.notes || []).map(n => `<p class="hint">△ ${esc(n)}</p>`).join('')}
      ${Object.keys(cur.sources).length ? '<p class="hint"><span class="ib-swatch"></span>Yeşil zeminli alanları sistem doldurdu; kaynağı üzerine gelince görünür. Değiştirdiğiniz alan sizin olur.</p>' : ''}
      <div class="fx-form ib-grid"><label class="grow"><span>Formu alan kurum (Excel başlığındaki ad)</span><input name="org" maxlength="120" placeholder="ASELSANNET"></label>
        <label class="grow"><span>Form tarihi</span><input name="form_date" maxlength="10" placeholder="gg.aa.yyyy"></label>
        <label class="grow"><span>Durum</span><select name="status">${Object.keys(UIF_STATUS).map(s => `<option>${s}</option>`).join('')}</select></label></div>
      ${UIF.map(([title, items], i) => `<section class="ib-sec"><div class="filters-title"><span class="step">${String(i + 1).padStart(2, '0')}</span><h3>${esc(title)}</h3></div><div class="fx-form ib-grid"${items ? '' : ' id="ib-wp"'}>${items ? items.map(uifField).join('') : uifPlan()}</div></section>`).join('')}
      <datalist id="ib-ths_set">${THS_SETS.map(s => `<option value="${esc(s)}">`).join('')}</datalist><datalist id="ib-funding"></datalist>
      <div class="ib-bar"><button type="submit" class="primary">Kaydet</button><button type="button" class="btn" id="ib-xlsx">⤓ Excel indir</button><button type="button" class="btn" id="ib-reply" title="Doldurulup geri gelen UİF-01 Excel dosyasındaki değerleri bu forma işler">⤒ Yanıtı içe aktar</button><button type="button" class="btn danger" id="ib-del"${cur.id ? '' : ' hidden'}>Sil</button></div>
    </form>`);
    const form = $('#ib-form');
    uifFill(form, rec.fields || {});
    form.elements.status.value = rec.status || 'Taslak';
    for (const [k, s] of Object.entries(cur.sources)) { const el = form.elements[k]; if (el?.value) { el.classList.add('ib-auto'); el.title = 'Sistemden: ' + s; } }
    $$('#ib-list .row').forEach(b => b.classList.toggle('sel', b.dataset.id === cur.id));
    const mine = el => { if (el.classList?.contains('ib-auto')) { el.classList.remove('ib-auto'); el.title = ''; delete cur.sources[el.name]; } };
    form.addEventListener('input', e => { cur.dirty = true; mine(e.target); });
    const save = async (quiet = false) => {
      const out = {};
      for (const [k, v] of new FormData(form)) { const t = String(v).trim(); if (t) out[k] = t; }
      const {status = 'Taslak', ...fields} = out;
      const r = await api('/api/forms', {id: cur.id, status, firm: cur.firm, person: cur.person, fields, sources: cur.sources});
      cur.id = r.id; cur.dirty = false;
      $('#ib-when').textContent = `Son kayıt ${r.updated}`; $('#ib-del').hidden = false;
      if (!quiet) toast('success', 'Form kaydedildi', who || 'UİF-01');
      uifList();
      return r;
    };
    form.onsubmit = async e => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]'); btn.disabled = true;
      try { await save(); } catch (err) { toast('error', 'Kaydedilemedi', err.message); } finally { btn.disabled = false; }
    };
    $('#ib-xlsx').onclick = async () => { try { await uifDownload((await save(true)).id); } catch (err) { toast('error', 'Excel', err.message); } };
    $('#ib-reply').onclick = async () => {
      try {
        const f = await uifPick(); if (!f) return;
        Object.keys(f).forEach(k => { const el = form.elements[k]; if (el && !(el instanceof RadioNodeList) && el.value !== f[k]) mine(el); });
        uifFill(form, f); form.elements.status.value = 'Yanıt geldi'; cur.dirty = true;
        toast('success', 'Yanıt içe aktarıldı', `${Object.keys(f).length} alan forma işlendi; kontrol edip kaydedin.`, 5000);
      } catch (err) { toast('error', 'İçe aktarma', err.message); }
    };
    const del = $('#ib-del');
    del.onclick = async () => {
      if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Silmek için tekrar basın'; setTimeout(() => { delete del.dataset.sure; del.textContent = 'Sil'; }, 4000); return; }
      try { await api(`/api/forms/${cur.id}/delete`, {}); toast('success', 'Form silindi'); UIF_CUR = null; uifIntro(); uifList(); }
      catch (err) { toast('error', 'Silinemedi', err.message); }
    };
    const back = $('#ib-back'); if (back) back.onclick = () => { if (uifLeave()) { setMode('firms'); openFirm(cur.firm.id); } };
    api('/api/match/calls').then(d => {  // TÜBİTAK ve Horizon Europe açık çağrıları (Eşleştir'deki liste)
      const dl = $('#ib-funding'); if (dl) dl.innerHTML = (d.items || []).map(c => `<option value="${esc(`${c.source}: ${c.code ? c.code + ' · ' : ''}${c.title}${c.date ? ` (${c.date})` : ''}`)}">`).join('');
    }).catch(() => { /* öneri listesi olmadan da yazılır */ });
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
      <footer class="an-foot"><span class="engine ${d.engine}">${d.engine === 'gemini' ? `✦ ${esc(d.model)}` : 'Yerel terim analizi'}</span><span class="muted">${d.cached ? 'Önbellekten' : `${(d.elapsed ?? secs).toFixed ? (d.elapsed ?? secs).toFixed(1) : d.elapsed} sn`}</span><button type="button" class="ghost-btn" id="an-pdf">PDF çıktı</button><button type="button" class="ghost-btn" id="an-again">Yeniden analiz et</button></footer>`;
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
    $('#an-pdf').onclick = () => exportAnalysis(d);
  }
  /** Benzerlik analizi (Gemini ya da yerel) → A4 rapor; yazdırma penceresinde "PDF olarak kaydet". */
  const AN_CSS = `@page{size:A4;margin:16mm 14mm 18mm;@bottom-right{content:counter(page) " / " counter(pages);font:9px Inter,sans-serif;color:#6b7a90}@bottom-left{content:"Academic Sector Matcher · Benzerlik analizi";font:9px Inter,sans-serif;color:#6b7a90}}
    *{box-sizing:border-box}body{font:10.5px/1.55 Inter,system-ui,sans-serif;color:#0f172a;margin:0}
    .eyebrow{font-size:9px;font-weight:700;letter-spacing:.12em;color:#4f46e5;margin:0 0 6px}
    .head{display:grid;grid-template-columns:1fr 110px 1fr;gap:16px;align-items:center;padding:18px 20px;border:1px solid #e2e8f0;border-radius:14px;background:linear-gradient(135deg,#eef2ff,#f8fafc)}
    .side small{display:block;color:#5b6475;font-size:9px;text-transform:uppercase;letter-spacing:.06em}.side b{display:block;font-size:15px;line-height:1.25}.side span{color:#5b6475;font-size:9.5px}.side.r{text-align:right}
    .score{width:110px;height:110px;border-radius:50%;display:grid;place-items:center;background:conic-gradient(var(--c) calc(var(--p)*1%),#e2e8f0 0);position:relative}
    .score::before{content:"";position:absolute;inset:10px;border-radius:50%;background:#fff}.score b{position:relative;font-size:30px;line-height:1}.score small{position:relative;display:block;font-size:8.5px;color:#5b6475;text-align:center;margin-top:-18px}
    .verdict{margin:14px 0;padding:12px 16px;border-left:4px solid var(--c);background:#f8fafc;border-radius:0 10px 10px 0}.verdict b{font-size:13px}.verdict p{margin:4px 0 0}
    h2{font-size:13px;margin:18px 0 8px;padding-bottom:4px;border-bottom:1.5px solid #4f46e5}
    .theme{break-inside:avoid;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px;margin:0 0 8px}.theme-top{display:flex;justify-content:space-between;gap:8px}.theme h4{margin:0;font-size:11.5px}
    .bar{height:5px;background:#e2e8f0;border-radius:3px;margin:6px 0}.bar i{display:block;height:100%;border-radius:3px;background:#4f46e5}
    .theme p{margin:4px 0}.refs{font-size:9px;color:#5b6475}
    .idea{break-inside:avoid;border:1px solid #e2e8f0;border-radius:10px;padding:9px 12px;margin:0 0 7px;background:#fafaff}.idea b{display:block}
    ul{margin:0;padding-left:16px}li{margin:2px 0}
    table{width:100%;border-collapse:collapse;font-size:9.5px}th,td{text-align:left;padding:4px 6px;border-bottom:1px solid #e2e8f0;vertical-align:top}th{font-size:8.5px;color:#5b6475;text-transform:uppercase}
    .id{font-weight:700;color:#4f46e5;white-space:nowrap}.foot{margin-top:16px;font-size:9px;color:#5b6475}`;
  async function exportAnalysis(d) {
    const A = d.analysis, a = d.a, b = d.b, today = new Date().toISOString().slice(0, 10);
    const color = A.score >= 70 ? '#059669' : A.score >= 45 ? '#d97706' : '#dc2626';
    const all = Object.fromEntries([...a.items.map(x => ['A:' + x.id, x]), ...b.items.map(x => ['B:' + x.id, x])]);
    const refs = (side, ids) => (ids || []).map(i => { const x = all[side + ':' + i]; return x ? `[${esc(i)}] ${esc(x.title)}` : esc(i); }).join(' · ');
    const items = (s, k) => s.items.map(x => `<tr><td class="id">${esc(x.id)}</td><td>${esc(x.type || '')}</td><td>${esc(x.title)}</td><td>${esc(x.year || '')}</td></tr>`).join('');
    const title = `${a.name} – ${b.name} – Benzerlik analizi – ${today}`;
    const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(title)}</title>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"><style>${AN_CSS}</style></head><body style="--c:${color}">
      <p class="eyebrow">BENZERLİK ANALİZİ · ${d.engine === 'gemini' ? 'GEMINI ' + esc((d.model || '').toUpperCase()) : 'YEREL TERİM ANALİZİ'}</p>
      <div class="head"><div class="side"><small>${esc(a.subtitle || '')}</small><b>${esc(a.name)}</b><span>${esc(counts(a))}</span></div>
        <div class="score" style="--p:${A.score}"><div><b>${A.score}</b></div></div>
        <div class="side r"><small>${esc(b.subtitle || '')}</small><b>${esc(b.name)}</b><span>${esc(counts(b))}</span></div></div>
      <div class="verdict"><b>${esc(A.verdict)}</b><p>${esc(A.summary)}</p></div>
      ${(A.themes || []).length ? `<h2>Ortak temalar</h2>${A.themes.map(t => `<div class="theme"><div class="theme-top"><h4>${esc(t.title)}</h4><b>${t.strength}</b></div><div class="bar"><i style="width:${Math.max(0, Math.min(100, t.strength))}%"></i></div>${t.explanation || t.description ? `<p>${esc(t.explanation || t.description)}</p>` : ''}
        ${(t.evidence_a || []).length ? `<p class="refs"><b>${esc(a.name)}:</b> ${refs('A', t.evidence_a)}</p>` : ''}${(t.evidence_b || []).length ? `<p class="refs"><b>${esc(b.name)}:</b> ${refs('B', t.evidence_b)}</p>` : ''}</div>`).join('')}` : ''}
      ${(A.ideas || []).length ? `<h2>Proje fikirleri</h2>${A.ideas.map(x => `<div class="idea"><b>${esc(x.title)}</b>${esc(x.description)}</div>`).join('')}` : ''}
      ${(A.caveats || []).length ? `<h2>Çekinceler</h2><ul>${A.caveats.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
      <h2>İncelenen kalemler</h2>${[a, b].map((s, i) => `<p><b>${esc(s.name)}</b> (${s.items.length})</p><table><thead><tr><th>No</th><th>Tür</th><th>Başlık</th><th>Yıl</th></tr></thead><tbody>${items(s, i ? 'B' : 'A')}</tbody></table>`).join('')}
      <p class="foot">Hazırlanma: ${esc(trDate(today))} · ${d.engine === 'gemini' ? 'Analiz Gemini ile, yalnız listelenen kalemler kanıt gösterilerek yapıldı.' : 'Gemini anahtarı olmadığı için yerel terim analizi.'}</p>
      </body></html>`;
    await printHTML(html, title);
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
        // Oklar: üstteki SORUN/ÇAĞRI noktasından kalkar, havada kavis çizip eşleşen ile iner (yükseklik uzaklıkla artar).
        const O = proj(43.4, 35.2, R, cx, cy), ARC0 = 700, ARC_STEP = 220, ARC_DUR = 800;
        const pulse = (now / 1000) % 1.6 / 1.6;
        ctx.globalAlpha = e; ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.arc(O[0], O[1], 5, 0, 7); ctx.fill();
        ctx.strokeStyle = `rgba(251,191,36,${(1 - pulse) * .9})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(O[0], O[1], 5 + pulse * 16, 0, 7); ctx.stroke();
        ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(254,243,199,.95)';
        ctx.fillText(MX.mode === 'call' ? 'ÇAĞRI' : 'SORUN', O[0], O[1] - 14);
        points.forEach((pt, i) => {
          const qa = Math.max(0, Math.min(1, (now - lockAt - ARC0 - i * ARC_STEP) / ARC_DUR)); if (!qa) return;
          const P = proj(pt.lat, pt.lon, R, cx, cy), dist = Math.hypot(P[0] - O[0], P[1] - O[1]);
          const C = [(O[0] + P[0]) / 2, Math.min(O[1], P[1]) - 40 - dist * .35];
          const at = t => [(1 - t) ** 2 * O[0] + 2 * (1 - t) * t * C[0] + t * t * P[0], (1 - t) ** 2 * O[1] + 2 * (1 - t) * t * C[1] + t * t * P[1]];
          const ease = 1 - (1 - qa) ** 3, N = 28;
          ctx.save(); ctx.lineCap = 'round'; ctx.lineWidth = 2; ctx.shadowColor = '#f59e0b'; ctx.shadowBlur = qa < 1 ? 8 : 0;
          ctx.strokeStyle = `rgba(245,158,11,${qa < 1 ? .95 : .6})`; ctx.beginPath();
          for (let k = 0; k <= N; k++) { const [x, y] = at(ease * k / N); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
          ctx.stroke(); ctx.shadowBlur = 0;
          const [hx, hy] = at(ease), [bx, by] = at(Math.max(0, ease - .02)), ang = Math.atan2(hy - by, hx - bx);  // ok ucu, eğrinin yönünde
          ctx.fillStyle = '#fbbf24'; ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx - 10 * Math.cos(ang - .45), hy - 10 * Math.sin(ang - .45)); ctx.lineTo(hx - 10 * Math.cos(ang + .45), hy - 10 * Math.sin(ang + .45)); ctx.closePath(); ctx.fill();
          ctx.restore();
        });
        points.forEach((pt, i) => {
          const q = Math.max(0, Math.min(1, (now - lockAt - ARC0 - i * ARC_STEP - ARC_DUR) / 520)); if (!q) return;
          const p = proj(pt.lat, pt.lon, R, cx, cy), s = 34 - 22 * (1 - (1 - q) ** 3), c = s * .38;
          ctx.strokeStyle = `rgba(251,191,36,${q})`; ctx.lineWidth = 1.6; ctx.beginPath();
          for (const [sx, sy2] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { ctx.moveTo(p[0] + sx * s / 2, p[1] + sy2 * (s / 2 - c)); ctx.lineTo(p[0] + sx * s / 2, p[1] + sy2 * s / 2); ctx.lineTo(p[0] + sx * (s / 2 - c), p[1] + sy2 * s / 2); }
          ctx.stroke(); ctx.fillStyle = `rgba(251,191,36,${q})`; ctx.beginPath(); ctx.arc(p[0], p[1], 2.4, 0, 7); ctx.fill();
          if (q === 1) { const left = i % 2 === 1, up = i % 4 < 2; ctx.font = '700 12.5px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = left ? 'right' : 'left'; ctx.fillStyle = '#fef3c7'; ctx.fillText(`${pt.city.toLocaleUpperCase('tr')} · ${pt.count}`, p[0] + (left ? -16 : 16), p[1] + (up ? -12 : 20)); }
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
        return new Promise(res => { const t = setTimeout(res, 4200 + insights.length * 850 + points.length * 220); stage.onclick = () => { clearTimeout(t); res(); }; });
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

  /** Harita geometrisi. view yoksa eski sabit izdüşüm (ana sayfa Ar-Ge haritası); view = {yaw, pitch, zoom} ise
      Türkiye tablası merkez etrafında döner (yaw), eğilir (pitch) ve yakınlaşır (zoom): gerçek 3B bakış. */
  const VIEW0 = {yaw: 0, pitch: 25, zoom: 1};
  function mapGeo(view) {
    if (!view) return {P: mapXY, hs: 1, depth: MAP.depth, r: 5.4, ry: 2.5};
    const D = Math.PI / 180, cy = Math.cos(view.yaw * D), sy = Math.sin(view.yaw * D), sp = Math.sin(view.pitch * D), cp = Math.cos(view.pitch * D), z = view.zoom;
    const KX = 36.6, KY = 36.6 / Math.cos(39 * D);
    const P = (lat, lon) => { const dx = (lon - 35.4) * KX, dy = (39 - lat) * KY, rx = dx * cy - dy * sy, ry = dx * sy + dy * cy; return [378 + rx * z, 258 + ry * sp * z]; };
    const r = 5.4 * Math.min(z, 1.8);
    return {P, hs: cp * z / Math.cos(25 * D), depth: 15 * cp * z, r, ry: Math.max(.8, r * sp * 1.1)};
  }
  /** SVG'nin içi (tabla, sütunlar, etiketler). Döndürürken yalnız bu yeniden çizilir. */
  function mapSVGInner(d, o, view) {
    const g = mapGeo(view), max = d.cities[0]?.count || 1, rank = Object.fromEntries(d.cities.map((c, i) => [c.city, i]));
    const outline = GX_TR.map(([lon, lat]) => g.P(lat, lon).map(v => v.toFixed(1)).join(',')).join(' ');
    const side = GX_TR.map(([lon, lat]) => { const [x, y] = g.P(lat, lon); return `${x.toFixed(1)},${(y + g.depth).toFixed(1)}`; }).join(' ');
    const byCity = Object.fromEntries(d.cities.map(c => [c.city, c.count]));
    const H = n => (5 + 168 * n / max) * g.hs;
    const cols = Object.entries(TR_XY).map(([city, [lat, lon]]) => { const [x, y] = g.P(lat, lon); return {city, x, y, n: byCity[city] || 0}; }).sort((a, b) => a.y - b.y);
    const col = c => {
      if (!c.n) return `<ellipse class="am-dot" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" rx="${(g.r * .48).toFixed(1)}" ry="${(g.ry * .56).toFixed(1)}"><title>${esc(c.city)}: ${esc(o.none)}</title></ellipse>`;
      const h = H(c.n), r = g.r, ry = g.ry, k = rank[c.city], tone = k === 0 ? 'top1' : k < 5 ? 'top' : 'base';
      return `<g class="am-col ${tone}" data-city="${esc(c.city)}" tabindex="0" role="button" aria-label="${esc(c.city)}: ${c.n} ${esc(o.unit)}. ${esc(o.act)}">
        <title>${esc(c.city)} · ${c.n} ${esc(o.unit)}</title>
        <g class="am-body" style="transform-origin:${c.x.toFixed(1)}px ${c.y.toFixed(1)}px">
          <ellipse class="am-shadow" cx="${(c.x + 3).toFixed(1)}" cy="${(c.y + 1).toFixed(1)}" rx="${(r + 2).toFixed(1)}" ry="${(ry + 1).toFixed(1)}"/>
          <rect class="am-side" x="${(c.x - r).toFixed(1)}" y="${(c.y - h).toFixed(1)}" width="${(2 * r).toFixed(1)}" height="${h.toFixed(1)}"/>
          <ellipse class="am-side" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" rx="${r.toFixed(1)}" ry="${ry.toFixed(1)}"/>
          <ellipse class="am-cap" cx="${c.x.toFixed(1)}" cy="${(c.y - h).toFixed(1)}" rx="${r.toFixed(1)}" ry="${ry.toFixed(1)}"/></g></g>`;
    };
    const placed = [];
    const tags = d.cities.slice(0, 5).map(c => { const [lat, lon] = TR_XY[c.city] || []; if (lat === undefined) return null; const [x, y] = g.P(lat, lon);
      return {c, x, base: y - H(c.count), w: `${c.city} ${c.count.toLocaleString('tr')}`.length * 6.4 + 20}; }).filter(Boolean)
      .sort((a, b) => b.base - a.base).map(t => {
        let top = t.base - 30;
        for (let moved = true; moved;) { moved = false; for (const p of placed) if (Math.abs(p.x - t.x) < (p.w + t.w) / 2 + 4 && Math.abs(p.top - top) < 22) { top = p.top - 23; moved = true; } }
        placed.push({x: t.x, w: t.w, top});
        const lead = top + 19 < t.base - 2 ? `<line class="am-lead-line" x1="${t.x.toFixed(1)}" y1="${(top + 19).toFixed(1)}" x2="${t.x.toFixed(1)}" y2="${(t.base - 2).toFixed(1)}"/>` : '';
        return `<g class="am-tag" style="transform-origin:${t.x.toFixed(1)}px ${(top + 19).toFixed(1)}px">${lead}<rect x="${(t.x - t.w / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${t.w.toFixed(1)}" height="19" rx="9.5"/><text x="${t.x.toFixed(1)}" y="${(top + 13).toFixed(1)}">${esc(t.c.city)} <tspan>${t.c.count.toLocaleString('tr')}</tspan></text></g>`;
      }).join('');
    return `<defs><linearGradient id="amTeal" x1="0" x2="1"><stop offset="0" stop-color="#2fb7a6"/><stop offset=".45" stop-color="#5fd0c0"/><stop offset="1" stop-color="#14897b"/></linearGradient>
          <linearGradient id="amBlue" x1="0" x2="1"><stop offset="0" stop-color="#2f74b8"/><stop offset=".45" stop-color="#5f9fd8"/><stop offset="1" stop-color="#245d98"/></linearGradient>
          <linearGradient id="amIndigo" x1="0" x2="1"><stop offset="0" stop-color="#2a2fc9"/><stop offset=".45" stop-color="#5157f0"/><stop offset="1" stop-color="#1e22a0"/></linearGradient>
          <radialGradient id="amGlow"><stop offset="0" stop-color="#22d3ee" stop-opacity=".22"/><stop offset="1" stop-color="#22d3ee" stop-opacity="0"/></radialGradient>
          <pattern id="amGrid" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#7dd3fc" fill-opacity=".18"/></pattern></defs>
        <rect x="-40" y="-30" width="${MAP.W + 80}" height="420" fill="url(#amGrid)"/>
        <ellipse cx="380" cy="${MAP.top + 70}" rx="400" ry="130" fill="url(#amGlow)"/>
        <polygon class="am-slab-side" points="${side}"/><polygon class="am-slab" points="${outline}"/>
        <g class="am-cols">${cols.map(col).join('')}</g><g class="am-rings"></g><g class="am-tags">${tags}</g><g class="am-tip" aria-hidden="true"></g>`;
  }
  /** İl başına sayı haritası (3B sütunlar). d = {cities: [{city, count}] (çoktan aza), total}; o = metinler ve birim; view: 3B bakış (isteğe bağlı). */
  function countMapHTML(d, o, view = null) {
    const max = d.cities[0]?.count || 1;
    const list = (rows, cls = '') => rows.map(c => `<li class="${cls}"><button type="button" data-city="${esc(c.city)}"><span>${esc(c.city)}</span><b>${c.count.toLocaleString('tr')}</b><i style="--w:${(c.count / max).toFixed(3)}"></i></button></li>`).join('');
    const ctl = view ? `<div class="mm-ctl"><button type="button" data-z="in" aria-label="Yakınlaş">+</button><button type="button" data-z="out" aria-label="Uzaklaş">−</button><button type="button" data-z="reset" aria-label="Görünümü sıfırla">⟲</button></div><p class="mm-hint">Sürükle: döndür / eğ · Ctrl/⌘ + tekerlek: yakınlaş · İle tıkla: süz</p>` : '';
    return `<div class="am-info"><h4>${esc(o.title)}</h4>
        <p class="am-lead">${o.lead}</p>
        <ol class="am-list">${list(d.cities.slice(0, 7))}${list(d.cities.slice(7), 'more')}</ol>
        ${d.cities.length > 7 ? `<button type="button" class="link-btn am-more" aria-expanded="false">Tüm iller (${d.cities.length}) ›</button>` : ''}
        ${d.cities.length ? '' : `<p class="muted small">Bu sekmede ili bilinen kayıt yok.</p>`}
        <p class="am-note">${esc(o.note)}</p>
        ${o.src || ''}${o.extra || ''}</div>
      <div class="am-stage${view ? ' mm-3d' : ''}"><svg viewBox="0 -30 ${MAP.W} 390" role="group" aria-label="${esc(o.label)}">${mapSVGInner(d, o, view)}</svg>${ctl}</div>`;
  }
  const argeMapHTML = d => countMapHTML(d, {title: "Ar-Ge'nin haritası", unit: 'firma', none: 'Ar-Ge/tasarım merkezi yok', act: 'Firmalarını aç.',
    lead: `<b>${d.total.toLocaleString('tr')}</b> firma, ${d.cities.length} ilde Ar-Ge ya da tasarım merkezi işletiyor.`,
    note: `${d.note} Bir ile tıkla, firmalarını aç.`, src: srcLine([{label: d.source, date: d.date}]),
    label: 'Türkiye: il başına Ar-Ge ve tasarım merkezi işleten firma sayısı'});
  async function argeMap(box) {
    try { ARGE = ARGE || await api('/api/opportunities/map'); } catch (err) { box.innerHTML = `<p class="muted pad">Harita okunamadı: ${esc(err.message)}</p>`; return; }
    if (!box.isConnected) return;
    box.innerHTML = argeMapHTML(ARGE);
    mountCountMap(box, ARGE, {unit: 'firma', onCity: openCity, zoom: 'Ar-Ge haritası'});
  }
  /** Haritayı canlandırır: sütunlar, liste, etiketler, üstüne gelince balon; ile tıklayınca o.onCity(il).
      o.interactive: sürükleyerek döndür/eğ, Ctrl/⌘ + tekerlek ya da +/− ile yakınlaş (box._view, box._map gerekir). */
  function mountCountMap(box, D, o) {
    const open = c => o.onCity(c);
    const svg = $('.am-stage svg', box);
    $$('.am-list [data-city]', box).forEach(el => el.addEventListener('click', () => open(el.dataset.city)));
    // Sütunlar yeniden çizilebildiği için olaylar SVG'ye bağlanır
    svg.addEventListener('click', e => { const g = e.target.closest('.am-col'); if (g) open(g.dataset.city); });
    svg.addEventListener('keydown', e => { const g = e.target.closest('.am-col'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(g.dataset.city); } });
    const more = $('.am-more', box);
    if (more) more.onclick = () => { const on = box.classList.toggle('all'); more.setAttribute('aria-expanded', on); more.textContent = on ? 'Daha az ›' : `Tüm iller (${D.cities.length}) ›`; };
    const bodies = $$('.am-col', box).sort((a, b) => (D.cities.findIndex(c => c.city === a.dataset.city)) - (D.cities.findIndex(c => c.city === b.dataset.city))).map(g => $('.am-body', g));
    play([svg], [{transform: 'perspective(1100px) rotateX(42deg) scale(.9)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 400, easing: BOUNCE});
    play(bodies, [{transform: 'scaleY(0)', opacity: 0}, {transform: 'scaleY(1)', opacity: 1}], {dur: 400, step: 24, delay: 120, easing: BOUNCE});
    play($$('.am-list li:not(.more)', box), [{transform: 'translateX(-18px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, step: 35, easing: BOUNCE});
    play($$('.am-list li:not(.more) i', box), el => [{transform: 'scaleX(0)'}, {transform: `scaleX(${el.style.getPropertyValue('--w')})`}], {dur: 400, step: 40, delay: 120, easing: BOUNCE});
    play($$('.am-tag', box), [{transform: 'translateY(10px) scale(.6)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 360, step: 40, delay: 520, easing: BOUNCE});
    if (!o.interactive) tilt([$('.am-stage', box)], 8);
    zoomable($('.am-stage', box), o.zoom);
    const byCity = Object.fromEntries(D.cities.map(c => [c.city, c.count]));
    let lit = null;
    const hover = city => {
      lit = city;
      $$('.am-list button', box).forEach(b => b.classList.toggle('lit', b.dataset.city === city));
      const tip = $('.am-tip', box); if (!tip) return;
      if (!city || !TR_XY[city]) { tip.innerHTML = ''; return; }
      const g = mapGeo(o.interactive ? box._view : null), [x, y] = g.P(...TR_XY[city]), h = (5 + 168 * (byCity[city] || 0) / (D.cities[0]?.count || 1)) * g.hs;
      const txt = `${city} · ${(byCity[city] || 0).toLocaleString('tr')} ${o.unit} · tıkla`, w = txt.length * 6.6 + 22;
      tip.innerHTML = `<g style="transform-origin:${x.toFixed(1)}px ${(y - h - 8).toFixed(1)}px"><rect x="${(x - w / 2).toFixed(1)}" y="${(y - h - 36).toFixed(1)}" width="${w.toFixed(1)}" height="24" rx="12"/><text x="${x.toFixed(1)}" y="${(y - h - 20).toFixed(1)}">${esc(txt)}</text></g>`;
      play([tip.firstChild], [{transform: 'translateY(8px) scale(.5)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 260, easing: BOUNCE});
    };
    svg.addEventListener('pointerover', e => { const g = e.target.closest('.am-col'); if (g && g.dataset.city !== lit && !box._dragging) hover(g.dataset.city); });
    svg.addEventListener('pointerout', e => { const g = e.target.closest('.am-col'); if (g && !g.contains(e.relatedTarget)) hover(null); });
    svg.addEventListener('focusin', e => { const g = e.target.closest('.am-col'); if (g) hover(g.dataset.city); });
    svg.addEventListener('focusout', () => hover(null));
    $$('.am-list button', box).forEach(b => { b.addEventListener('pointerenter', () => hover(b.dataset.city)); b.addEventListener('pointerleave', () => hover(null)); });
    if (o.interactive) spinMap(box, () => { lit = null; });
  }
  /** Döndürülebilir harita: yalnız SVG'nin içi yeni bakışla yeniden çizilir; seçili il sarı kalır. */
  function redrawMap(box) {
    const svg = $('.am-stage svg', box); if (!svg || !box._map) return;
    svg.innerHTML = mapSVGInner(box._map.data, box._map.opts, box._view);
    if (box._hot) $(`.am-col[data-city="${CSS.escape(box._hot)}"]`, svg)?.classList.add('hot');
  }
  function spinMap(box, onRedraw) {
    const stage = $('.am-stage', box), svg = $('svg', stage), v = box._view;
    let drag = null, raf = 0;
    const redraw = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; redrawMap(box); onRedraw(); }); };
    const move = e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
      if (drag.moved < 4) return;
      box._dragging = true; stage.classList.add('dragging');
      v.yaw = drag.yaw + dx * .35; v.pitch = Math.max(12, Math.min(78, drag.pitch - dy * .22)); redraw();
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      stage._dragged = !!drag && drag.moved >= 4; drag = null; box._dragging = false; stage.classList.remove('dragging');
      setTimeout(() => { stage._dragged = false; }, 0);
    };
    svg.addEventListener('pointerdown', e => {
      if (e.button) return;
      drag = {x: e.clientX, y: e.clientY, yaw: v.yaw, pitch: v.pitch, moved: 0};
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    });
    svg.style.touchAction = 'none';
    // Sürükleme bitince gelen tıklama ne ili süzer ne de sahneyi büyütür
    stage.addEventListener('click', e => { if (stage._dragged) { e.stopPropagation(); e.preventDefault(); } }, true);
    const zoom = f => { v.zoom = Math.max(.7, Math.min(2.6, v.zoom * f)); redraw(); };
    stage.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(Math.exp(-e.deltaY * .004)); }, {passive: false});
    $$('.mm-ctl button', stage).forEach(b => b.onclick = e => { e.stopPropagation(); if (b.dataset.z === 'reset') { Object.assign(v, VIEW0); redraw(); } else zoom(b.dataset.z === 'in' ? 1.2 : 1 / 1.2); });
  }
  /* ------------------------------------------------------------ 4 menünün üst haritası (atlas yerine, döndürülebilir 3B) */
  const cityAttr = list => ` data-cities="${esc([...new Set((list || []).map(province).filter(Boolean))].join('|'))}"`;
  const tally = list => {
    const counts = {}; let known = 0;
    list.forEach(x => { const set = new Set((x.cities || []).map(province).filter(Boolean)); if (set.size) known++; set.forEach(c => { counts[c] = (counts[c] || 0) + 1; }); });
    return {cities: Object.entries(counts).map(([city, count]) => ({city, count})).sort((a, b) => b.count - a.count), known};
  };
  /** host'a sekmeli, döndürülebilir harita çizer. tabs: [{label}], tab: seçili sekme, onTab(i), onCity(il). */
  function drawModeMap(host, {cities, title, unit, lead, note, extra = '', none, act, tabs, tab = 0, onTab, onCity, onClear}) {
    const tabsHTML = tabs && tabs.length > 1 ? `<div class="mm-tabs" role="tablist" aria-label="Harita türü">${tabs.map((x, i) => `<button type="button" role="tab" data-t="${i}" aria-selected="${i === tab}">${esc(x.label)}</button>`).join('')}</div>` : '';
    const data = {cities}, opts = {title, unit, none, act, lead, note, extra, label: `Türkiye: il başına ${unit} sayısı`};
    host._view = host._view || {...VIEW0};
    host._map = {data, opts};
    host.innerHTML = tabsHTML + countMapHTML(data, opts, host._view);  // sekmeler haritanın üstünde, tam genişlikte
    mountCountMap(host, data, {unit, onCity, zoom: title, interactive: true});
    if (host._hot) $(`.am-col[data-city="${CSS.escape(host._hot)}"]`, host)?.classList.add('hot');
    host.onclick = e => {
      const tb = e.target.closest('.mm-tabs [data-t]'); if (tb) { if (+tb.dataset.t !== tab) onTab(+tb.dataset.t); return; }
      if (e.target.closest('.rm-clear')) onClear?.();
    };
  }
  // Firma sekmeleri: kaynak anahtarlarına göre (sunucudaki /api/firms/citymap ile aynı gruplar)
  const FIRM_TABS = [['all', 'Tümü', null], ['arge', 'Ar-Ge', ['arge']], ['tasarim', 'Tasarım', ['tasarim']], ['savunma', 'Savunma', ['tskgv']], ['teknopark', 'Teknopark', ['teknopark', 'yonetim']]];
  /** items: [{cities: [il…]}] → il başına sayı. Haritada ile tıklayınca kartlar o ile süzülür; aynı ile tekrar tıklayınca kalkar.
      o.tabs: [{label, title?, unit?, items?}] (items yoksa ana liste). o.firms: firma listesi → kaynak sekmeleri kendiliğinden. */
  function resultMap(box, items, o, tab = 0) {
    const host = $('#modemap'); if (!host || !MAP_MODES.has(mode)) return;
    let tabs = o.tabs;
    if (!tabs && o.firms) tabs = FIRM_TABS.map(([, label, keys]) => ({label, items: keys ? items.filter(f => (f.source_keys || []).some(k => keys.includes(k))) : items})).filter((t, i) => !i || t.items.length);
    const t = tabs?.[tab] || {}, list = t.items || items, title = t.title || o.title, unit = t.unit || o.unit;
    const {cities, known} = tally(list);
    if (!cities.length && !tab) { modeMapDefault(); return; }
    host.dataset.kind = 'result';
    drawModeMap(host, {cities, title, unit, tabs, tab, none: `önerilen ${unit} yok`, act: 'Bu ildekileri göster.',
      lead: `<b>${known.toLocaleString('tr')}</b> ${esc(unit)}, ${cities.length} ilde.${list.length > known ? ` ${list.length - known} tanesinin ili bilinmiyor.` : ''}`,
      note: 'Bir ile tıkla: aşağıdaki kartlar o ile süzülür. Aynı ile tekrar tıkla: süzgeç kalkar.', extra: '<p class="rm-pick" aria-live="polite"></p>',
      onTab: i => { box.dataset.cityPick = ''; cityFilter(box, ''); resultMap(box, items, o, i); },
      onCity: c => cityFilter(box, c), onClear: () => cityFilter(box, box.dataset.cityPick || '')});
    if (box.dataset.cityPick) { const c = box.dataset.cityPick; box.dataset.cityPick = ''; cityFilter(box, c); }
  }
  /** 4 menünün varsayılan haritası (sonuç gelene kadar): havuzdaki firmalar, Tümü · Ar-Ge · Tasarım · Savunma · Teknopark. */
  let FIRMMAP = null;
  async function modeMapDefault(tab = 0, force = false) {
    const host = $('#modemap'); if (!host) return;
    // Firma→Akademisyen ve Firma→Üniversite: harita akademisyen ve üniversiteye göre; diğer iki menü: firma havuzu
    // Üniversiteler ve "Üniversite öner": üniversite haritası; "Akademisyen öner": akademisyen haritası; yoksa firma havuzu
    if (mode === 'unis' || (mode === 'firms' && firmGoal === 'university')) return peopleMapDefault(host, tab, force);
    if (mode === 'firms' && firmGoal === 'academic') return academicCountMap(host, force);
    if (host.dataset.kind === 'pool' && !force) return;
    host.dataset.kind = 'pool'; host._hot = '';
    if (!FIRMMAP) {
      host.onclick = null; host.innerHTML = '<p class="muted pad">Harita yükleniyor…</p>';
      try { FIRMMAP = await api('/api/firms/citymap'); } catch (err) { host.innerHTML = `<p class="muted pad">Harita okunamadı: ${esc(err.message)}</p>`; return; }
      if (host.dataset.kind !== 'pool') return;  // bu arada sonuç haritası geldiyse ezme
    }
    const [key, label] = FIRM_TABS[tab], g = FIRMMAP.groups[key] || {cities: [], total: 0};
    const cities = g.cities.map(c => ({city: province(c.city), count: c.count})).filter(c => c.city)
      .reduce((m, c) => { const x = m.find(y => y.city === c.city); x ? x.count += c.count : m.push({...c}); return m; }, []).sort((a, b) => b.count - a.count);
    drawModeMap(host, {cities, title: tab ? `${label} firmalarının haritası` : 'Firma havuzunun haritası', unit: 'firma', tabs: FIRM_TABS.map(([, l]) => ({label: l})), tab,
      none: 'kayıtlı firma yok', act: 'Firmalarını aç.',
      lead: `<b>${g.total.toLocaleString('tr')}</b> ${tab ? esc(label) + ' ' : ''}firma, ${cities.length} ilde.`,
      note: 'Kaynaklar: Ar-Ge ve Tasarım Merkezleri (Sanayi ve Teknoloji Bakanlığı), TSKGV, teknopark firma dizinleri. Bir firma birden çok sekmede olabilir. Bir ile tıkla: o ildeki firmalar.',
      onTab: i => modeMapDefault(i, true), onCity: c => poolCity(c, key, label)});
  }
  let UNIS = null, SAVED = null;
  /** Kurum adı → il (üniversite listesinden; en uzun eşleşen ad). */
  const uniCity = inst => { const f = foldTr(inst); if (!f || !UNIS) return ''; let best = null;
    for (const u of UNIS) { const n = foldTr(u.name); if (n && (f.includes(n) || n.includes(f)) && (!best || n.length > foldTr(best.name).length)) best = u; }
    return best?.city || ''; };
  /** Firma→Akademisyen: Akademisyen (profili çıkarılmış) · Üniversite. Firma→Üniversite: Tümü · Devlet · Vakıf üniversiteleri. */
  /** Firma→Akademisyen varsayılan haritası: Türkiye'deki tüm akademisyenlerin il dağılımı (OpenAlex yazar kayıtları × YÖK listesi). */
  let ACMAP = null;
  async function academicCountMap(host, force) {
    if (host.dataset.kind === 'acmap' && !force) return;
    host.dataset.kind = 'acmap'; host._hot = '';
    if (!ACMAP) {
      host.onclick = null; host.innerHTML = '<p class="muted pad">Akademisyen sayıları yükleniyor… (ilk açılışta OpenAlex\'ten alınır, sonra 60 gün saklanır)</p>';
      try { ACMAP = await api('/api/academics/citymap'); } catch (err) { host.innerHTML = `<p class="muted pad">Akademisyen haritası okunamadı: ${esc(err.message)}</p>`; return; }
      if (host.dataset.kind !== 'acmap') return;
    }
    const cities = ACMAP.cities.map(c => ({city: province(c.city), count: c.count})).filter(c => c.city);
    drawModeMap(host, {cities, unit: 'akademisyen', title: 'Akademisyenlerin haritası', none: 'kayıtlı akademisyen yok', act: 'Üniversitelerini aç.',
      lead: `<b>${ACMAP.total.toLocaleString('tr')}</b> akademisyen, ${cities.length} ilde.`,
      note: `Sütun: o ildeki üniversitelerde son kurumu kayıtlı akademisyen (yazar) sayısı. Kaynak: ${ACMAP.source} · alınma ${trDate(ACMAP.date)}. Firma seçip öneri alınca harita önerilen akademisyenlere göre yeniden kurulur. Bir ile tıkla: üniversiteler.`,
      onCity: c => {
        const rows = ACMAP.universities.filter(u => province(u.city) === c);
        openDrawer(c, 'ÜNİVERSİTELERE GÖRE AKADEMİSYEN', `<p class="small"><b>${rows.reduce((n, u) => n + u.count, 0).toLocaleString('tr')}</b> akademisyen · ${rows.length} üniversite</p>
          <ul class="ad-list rows">${rows.map(u => `<li><b>${esc(u.name)}</b><small>${u.count.toLocaleString('tr')} akademisyen${u.kind ? ' · ' + esc(u.kind) : ''}</small></li>`).join('') || '<li class="muted">Kayıt yok.</li>'}</ul>`);
        drawerIn();
      }});
  }
  async function peopleMapDefault(host, tab, force) {
    const kind = 'people-' + mode;
    if (host.dataset.kind === kind && !force) return;
    host.dataset.kind = kind; host._hot = '';
    if (!UNIS) {
      host.onclick = null; host.innerHTML = '<p class="muted pad">Harita yükleniyor…</p>';
      try {
        UNIS = UNIS || (await api('/api/universities')).items || [];
      } catch (err) { host.innerHTML = `<p class="muted pad">Harita okunamadı: ${esc(err.message)}</p>`; return; }
      if (host.dataset.kind !== kind) return;  // bu arada sonuç haritası ya da başka menü geldiyse ezme
    }
    const kindOf = u => foldTr(u.kind).startsWith('vakif') ? 'Vakıf' : 'Devlet';
    const tabs = [{label: 'Tümü', unit: 'üniversite', rows: UNIS.map(u => ({cities: [u.city], u}))},
         {label: 'Devlet', unit: 'devlet üniversitesi', rows: UNIS.filter(u => kindOf(u) === 'Devlet').map(u => ({cities: [u.city], u}))},
         {label: 'Vakıf', unit: 'vakıf üniversitesi', rows: UNIS.filter(u => kindOf(u) === 'Vakıf').map(u => ({cities: [u.city], u}))}];
    const t = tabs[tab] || tabs[0], {cities, known} = tally(t.rows);
    const people = t.unit === 'akademisyen';
    drawModeMap(host, {cities, unit: t.unit, tabs, tab, none: `${t.unit} yok`, act: 'Listesini aç.',
      title: people ? 'Akademisyenlerin haritası' : 'Üniversitelerin haritası',
      lead: people ? (known ? `Profili çıkarılmış <b>${known}</b> akademisyen, ${cities.length} ilde.` : 'Henüz profili çıkarılmış akademisyen yok.')
                   : `<b>${known.toLocaleString('tr')}</b> ${esc(t.unit)}, ${cities.length} ilde.`,
      note: people ? 'Akademisyen ekranında profili çıkarılanlar, kurumlarının iline göre. Firma seçip öneri alınca harita önerilen akademisyenlere göre yeniden kurulur. Bir ile tıkla: liste.'
                   : `Kaynak: YÖK üniversite listesi. ${mode === 'unis' ? 'Üniversite seçip öneri alınca harita önerilen firmalara' : 'Öneri alınca harita önerilen üniversitelere'} göre yeniden kurulur. Bir ile tıkla: liste.`,
      onTab: i => peopleMapDefault(host, i, true),
      onCity: c => {
        const rows = t.rows.filter(r => r.cities.includes(c));
        openDrawer(c, people ? 'PROFİLİ ÇIKARILMIŞ AKADEMİSYENLER' : t.unit.toLocaleUpperCase('tr'),
          `<p class="small"><b>${rows.length}</b> ${esc(t.unit)}</p><ul class="ad-list rows">${rows.map(r => people
            ? `<li><b>${esc(r.p.name || '')}</b><small>${esc([r.p.title, r.p.institution, r.p.department].filter(Boolean).join(' · '))}</small></li>`
            : `<li><b>${r.u.website ? link(r.u.website, r.u.name) : esc(r.u.name)}</b><small>${esc(r.u.kind || '')}</small></li>`).join('') || '<li class="muted">Kayıt yok.</li>'}</ul>`);
        drawerIn();
      }});
  }
  async function poolCity(city, key, label) {
    openDrawer(city, `${key === 'all' ? 'HAVUZDAKİ' : label.toLocaleUpperCase('tr')} FİRMALAR`, skeleton(5));
    let d; try { d = await api(`/api/firms/citymap/${encodeURIComponent(city)}?group=${key}`); } catch (err) { $('#drawer .drawer-body').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const body = $('#drawer .drawer-body'); if (!body) return;
    body.innerHTML = `<p class="small"><b>${d.total.toLocaleString('tr')}</b> firma${d.total > d.items.length ? ` · ilk ${d.items.length}` : ''}</p><div class="list">${d.items.map((f, i) => `<button type="button" class="row" data-i="${i}">${logo('firm', f, 'sm')}<span><strong>${esc(f.name)}</strong><small>${esc(f.sources.join(' · '))}</small><small class="muted">${esc((f.sectors || []).join(', '))}</small></span></button>`).join('') || '<p class="muted">Bulunamadı.</p>'}</div>`;
    $$('.row', body).forEach(b => b.onclick = () => { closeDrawer(); openFirm(d.items[b.dataset.i].id); window.scrollTo({top: 0, behavior: calmMotion() ? 'auto' : 'smooth'}); });
    drawerIn();
  }
  function cityFilter(box, city) {
    const on = box.dataset.cityPick === city ? '' : city;
    box.dataset.cityPick = on;
    const name = $('.res-filter input', box); if (name && name.value) { name.value = ''; $('.res-filter em', box).textContent = ''; }
    $$('.card', box).forEach(c => { c.hidden = !!on && !(c.dataset.cities || '').split('|').includes(on); if (!c.hidden) { c.style.animation = 'none'; c.style.opacity = 1; } });
    $$('.tier', box).forEach(t => { const n = $$('.card:not([hidden])', t).length; t.hidden = !n; const k = $('.count', t); if (k) k.textContent = n; });
    const mm = $('#modemap'); if (mm) mm._hot = on;
    $$('#modemap .am-col').forEach(g => g.classList.toggle('hot', g.dataset.city === on));
    const shown = $$('.card:not([hidden])', box).length, pick = $('#modemap .rm-pick');
    if (pick) pick.innerHTML = on ? `<b>${esc(on)}</b>: ${shown} sonuç gösteriliyor · <button type="button" class="link-btn rm-clear">Süzgeci kaldır</button>` : '';
  }
  /** Fırsatlar harita vurgusu kaldırıldı; çağrılar zararsız kalsın diye boş. */
  function mapHot() {}  // Fırsatlar harita vurgusu kaldırıldı (çağrılar zararsız kalsın)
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
    box.innerHTML = `<div class="opps-head"><span class="step">03</span><h3 id="opps-h">Fırsatlar</h3><span class="muted small">Kural ve terim ağırlığıyla; yalnız indirilmiş açık veri dosyalarından.</span>
        <span class="opps-pdf"><button type="button" class="pdf-btn" id="pdf-tab" title="Seçili sekmenin sonuçları, ayrıntılarıyla">⤓ Bu sekme (PDF)</button><button type="button" class="pdf-btn main" id="pdf-all" title="Tamamlayıcı firmalar, konsorsiyum ve regülasyonlar tek raporda">⤓ Tam rapor (PDF)</button></span></div>
      <div class="seg" role="tablist" aria-label="Fırsat türü">${OPP_TABS.map(([k, l], i) => `<button type="button" role="tab" id="seg-${k}" data-k="${k}" aria-selected="${!i}" aria-controls="opp-body" tabindex="${i ? -1 : 0}">${l}</button>`).join('')}<i class="seg-ink" aria-hidden="true"></i></div>
      <div id="opp-body" class="opp-body" role="tabpanel" aria-labelledby="seg-consortium" tabindex="-1"></div><p class="sr-only" id="opps-live" aria-live="polite"></p>`;
    const tabs = $$('.seg [role=tab]', box), ink = $('.seg-ink', box);
    $('#pdf-tab', box).onclick = () => exportReport(f, cache, [tabs.find(t => t.getAttribute('aria-selected') === 'true')?.dataset.k || 'consortium']);
    $('#pdf-all', box).onclick = () => exportReport(f, cache, ['complement', 'consortium', 'regulation']);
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
      <button type="button" class="btn rd-go">Terimleri ${firmGoal === 'university' ? 'üniversite' : firmGoal ? 'akademisyen' : 'öneri'} aramasına aktar ›</button></div>`);
    $('#drawer .rd-go').onclick = () => { closeDrawer(); sendReg(r); };
    drawerIn();
    play($$('#drawer .rd-ms li > i'), [{transform: 'scale(0)'}, {transform: 'none'}], {dur: 340, step: 40, delay: 140, easing: BOUNCE});
  }
  function sendReg(r) {
    const q = $('#fq');
    if (!q) { $('.goal-pick')?.scrollIntoView({behavior: 'smooth', block: 'center'}); toast('info', r.short, 'Önce "Akademisyen öner" ya da "Üniversite öner"i seçin; sonra terimleri aktarın.', 4200); return; }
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
        <footer>${srcLine([{label: 'Resmî kaynak', url: r.source, date: d.checked}])}<span class="reg-acts"><button type="button" class="link-btn reg-go">Terimleri ${firmGoal === 'university' ? 'üniversite' : firmGoal ? 'akademisyen' : 'öneri'} aramasına aktar ›</button><button type="button" class="more-btn" aria-label="${esc(r.short)} ayrıntısı">Ayrıntı <span aria-hidden="true">›</span></button></span></footer></article>`;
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


  /* ------------------------------------------------------------ PDF raporu (yazdırma → "PDF olarak kaydet") */
  /* Sonuçlar ekrandaki veriden, ayrıntılarıyla tek belgeye dökülür; kaynak ve alınma tarihleri her bölümde yazar. */
  const REPORT_KINDS = [['complement', 'Tamamlayıcı firmalar'], ['consortium', 'Konsorsiyum (AB projeleri)'], ['regulation', 'Regülasyonlar'], ['lab', 'Akredite laboratuvarlar']];
  const rUrl = u => safe(u) || (u && safe('https://' + u)) || '';
  const rLink = (u, label) => rUrl(u) ? `<a href="${esc(rUrl(u))}">${esc(label)}</a>` : esc(label || '');
  const rChips = (arr, cls = '') => (arr || []).length ? `<span class="chips">${arr.map(t => `<span class="chip ${cls}">${esc(t)}</span>`).join('')}</span>` : '';
  const rSrc = items => `<p class="src"><b>Kaynak:</b> ${items.filter(Boolean).map(s => `${rLink(s.url, s.label)}${s.date ? ` · alınma ${esc(trDate(s.date))}` : ' · alınma tarihi kayıtlı değil'}`).join(' &nbsp;·&nbsp; ')}</p>`;
  const rDl = rows => `<dl>${rows.filter(r => r[1]).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;

  function reportComplement(d) {
    if (!d.items.length) return `<p class="muted">${esc(d.note || 'Tamamlayıcı firma bulunamadı.')}</p>`;
    const pat = p => `<li><span class="yr">${esc(p.year || '')}</span>${rLink(p.url, p.title || 'Patent')}${p.inventors?.length ? `<small>Buluş sahipleri: ${esc(p.inventors.join(', '))}</small>` : ''}${p.hit?.length ? `<small>Eşleşen: ${esc(p.hit.join(', '))}</small>` : ''}</li>`;
    const prj = p => `<li><span class="yr">${esc((p.start || '').slice(0, 4))}</span>${rLink(p.url, p.acronym || 'CORDIS')} — ${esc(p.title)}${p.hit?.length ? `<small>Eşleşen: ${esc(p.hit.join(', '))}</small>` : ''}</li>`;
    return `<p class="lead">Farklı sektörden, aynı üniversitenin patent ve proje profiline uyan firmalar. Zincir: <b>A</b> (bu firma) — <b>Üniversite</b> — <b>B</b>. Aynı ildekiler önce; puan ortak terimlerin ağırlığıyla.</p>
      <table class="sum"><thead><tr><th>#</th><th>B firması</th><th>Ortak üniversite</th><th>Ortak terimler</th></tr></thead><tbody>
      ${d.items.map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.b.name)}</b><small>${esc([x.b.sectors.join(', '), x.b.cities.slice(0, 2).join(', ')].filter(Boolean).join(' · '))}</small></td><td>${esc(x.university.name)}<small>${esc(x.university.city || '')}</small></td><td>${esc((x.shared.length ? x.shared : [...x.a_terms.slice(0, 2), ...x.b_terms.slice(0, 2)]).join(', '))}</td></tr>`).join('')}</tbody></table>
      ${d.items.map((x, i) => { const e = x.evidence, pats = e.patents?.length ? e.patents : e.patent ? [e.patent] : [];
        return `<article class="card"><h3><span class="no">${i + 1}</span>${esc(x.b.name)} <small>— ${esc(x.university.name)}</small>${x.same_city ? '<span class="tag teal">Aynı il</span>' : ''}</h3>
        <div class="chain"><div><h4>A · ${esc(d.a.name)}</h4><p class="muted">${esc(d.a.sectors.join(', ') || d.a.sources.join(' · '))}</p><p>Üniversiteyle ortak terimleri:</p>${rChips(x.a_terms, 'hit')}</div>
          <div><h4>Ü · ${esc(x.university.name)}</h4><p class="muted">${esc(x.university.city || '')}${x.university.website ? ` · ${rLink(x.university.website, 'web')}` : ''}</p>${e.teacher ? `<p>Konuya en yakın buluş sahibi: <b>${esc(e.teacher)}</b></p>` : ''}</div>
          <div><h4>B · ${esc(x.b.name)}</h4><p class="muted">${esc([x.b.sectors.join(', '), x.b.cities.slice(0, 3).join(', ')].filter(Boolean).join(' · '))}${x.b.website ? ` · ${rLink(x.b.website, 'web')}` : ''}</p>${x.b.summary ? `<p>${esc(x.b.summary)}</p>` : ''}<p>Üniversiteyle ortak terimleri:</p>${rChips(x.b_terms, 'hit')}</div></div>
        <p><b>Neden bu üçlü?</b> A ve B farklı sektörde; ikisi de bu üniversitenin patent ve proje terimleriyle örtüşüyor.${x.shared.length ? ` Üçünde de geçen terimler: ${esc(x.shared.join(', '))}.` : ''}</p>
        ${pats.length ? `<h5>Üniversitenin ilgili patentleri</h5><ul class="ev">${pats.map(pat).join('')}</ul>` : ''}
        ${e.projects?.length ? `<h5>Üniversitenin ilgili AB projeleri</h5><ul class="ev">${e.projects.map(prj).join('')}</ul>` : ''}
        ${rSrc([...(x.b.sources_info || []), ...(e.sources || [])])}</article>`; }).join('')}`;
  }
  function reportConsortium(d) {
    if (!d.projects.length) return `<p class="muted">${esc(d.note || 'Benzer AB projesi bulunamadı.')}</p>`;
    const tr = d.nodes.filter(n => n.kind === 'tr'), eu = d.nodes.filter(n => n.kind === 'eu');
    const org = o => `<tr><td>${esc(o.name)}</td><td>${esc(OTYPE[o.type] || o.type || '')}</td><td>${esc([o.city, o.country !== 'TR' ? o.country : ''].filter(Boolean).join(', '))}</td><td>${o.role === 'coordinator' ? '<b>Koordinatör</b>' : esc(ROLE[o.role] || o.role || '')}</td></tr>`;
    return `<p class="lead">Firmanın terimleriyle eşleşen geçmiş ve süren H2020 / Horizon Europe projeleri ve bu projelerde yer alan kurumlar. Açık çağrı önerilmez.</p>
      ${d.own.length ? `<p class="flag">Bu firma ${esc(d.own.join(', '))} projesinde yer aldı.</p>` : ''}
      <div class="kpis"><div><b>${d.projects.length}</b><span>benzer proje</span></div><div><b>${tr.length}</b><span>Türk kurumu</span></div><div><b>${eu.length}</b><span>yabancı ortak</span></div></div>
      <h3 class="sub">Konsorsiyum adayları</h3>
      <table class="sum"><thead><tr><th>Kurum</th><th>Yer</th><th>Eşleşen proje</th></tr></thead><tbody>
      ${d.nodes.slice().sort((a, b) => b.projects.length - a.projects.length).map(n => `<tr><td><b>${esc(n.name)}</b><small>${n.kind === 'tr' ? 'Türk üniversitesi / kurumu' : 'Yabancı ortak'}</small></td><td>${esc(n.kind === 'tr' ? n.city || 'Türkiye' : [n.city, n.country].filter(Boolean).join(', '))}</td><td>${n.projects.length} · ${esc(n.projects.map(id => d.projects.find(p => p.id === id)?.acronym || id).slice(0, 6).join(', '))}</td></tr>`).join('')}</tbody></table>
      <h3 class="sub">Proje ayrıntıları</h3>
      ${d.projects.map((p, i) => { const orgs = p.orgs || [], ot = orgs.filter(o => o.country === 'TR'), oo = orgs.filter(o => o.country !== 'TR');
        return `<article class="card"><h3><span class="no">${i + 1}</span>${esc(p.acronym || p.id)} <small>— ${progName(p)} · ${esc(trDate(p.start))} – ${esc(trDate(p.end))}</small>${p.status ? `<span class="tag ${p.status === 'SIGNED' ? 'teal' : ''}">${p.status === 'SIGNED' ? 'Sürüyor' : p.status === 'CLOSED' ? 'Bitti' : esc(p.status)}</span>` : ''}${p.firm_in ? '<span class="tag gold">Bu firma yer aldı</span>' : ''}</h3>
        <p class="ptitle">${esc(p.title)}</p>
        ${p.matched.length ? `<p><b>Neden çıktı?</b> Firmanın terimleri bu projede geçiyor: ${rChips(p.matched, 'hit')}</p>` : ''}
        ${p.objective ? `<h5>Özet</h5><p class="obj">${esc(p.objective)}${p.objective.length >= 500 ? '… <span class="muted">(CORDIS özetinin ilk 500 karakteri)</span>' : ''}</p>` : ''}
        ${p.scivoc?.length ? `<h5>Konu etiketleri (EuroSciVoc)</h5>${rChips(p.scivoc)}` : ''}
        <h5>Türk katılımcılar (${ot.length})</h5>${ot.length ? `<table class="orgs"><thead><tr><th>Kurum</th><th>Tür</th><th>Yer</th><th>Rol</th></tr></thead><tbody>${ot.map(org).join('')}</tbody></table>` : '<p class="muted">Yok.</p>'}
        <h5>Yabancı ortaklar (${oo.length})</h5>${oo.length ? `<table class="orgs"><thead><tr><th>Kurum</th><th>Tür</th><th>Ülke / şehir</th><th>Rol</th></tr></thead><tbody>${oo.map(org).join('')}</tbody></table>${orgs.length >= 40 ? '<p class="muted">İlk 40 katılımcı; tamamı kaynakta.</p>' : ''}` : '<p class="muted">Yok.</p>'}
        ${rSrc([{label: 'CORDIS proje sayfası', url: p.url, date: d.source.date}])}</article>`; }).join('')}
      ${rSrc([{label: d.source.label, url: 'https://cordis.europa.eu/projects', date: d.source.date}, d.source.license?.url ? {label: 'Lisans: ' + d.source.license.name, url: d.source.license.url, date: d.source.date} : null])}`;
  }
  function reportRegulation(d) {
    const today = todayMs(), items = [...d.items].sort((a, b) => (b.match ? 1 : 0) - (a.match ? 1 : 0));
    return `<p class="lead">AB düzenlemeleri ve önemli tarihleri. Firmanın sektörü ya da metnindeki tetikleyici terimlerle eşleşenler önce.</p>
      <p class="legal">${esc(d.disclaimer)}</p>
      <table class="sum"><thead><tr><th>Düzenleme</th><th>Eşleşme</th><th>Yaklaşan tarih</th></tr></thead><tbody>
      ${items.map(r => { const next = r.milestones.filter(m => m.date && dms(m.date) >= today).sort((a, b) => dms(a.date) - dms(b.date))[0];
        return `<tr><td><b>${esc(r.short)}</b><small>${esc(r.title)}</small></td><td>${r.match ? `<span class="tag teal">Eşleşti</span>` : '<span class="muted">Genel bilgi</span>'}</td><td>${next ? `${esc(trDate(next.date))}<small>${esc(next.label)} · ${esc(left(dms(next.date)))}</small>` : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</tbody></table>
      ${items.map((r, i) => { const ms = r.milestones.map(m => ({...m, v: m.date ? dms(m.date) : null})).sort((a, b) => (a.v ?? 9e15) - (b.v ?? 9e15));
        return `<article class="card ${r.match ? '' : 'dim'}"><h3><span class="no">${i + 1}</span>${esc(r.short)} <small>— ${esc(r.act)}</small>${r.match ? '<span class="tag teal">Firmanızla eşleşti</span>' : ''}</h3>
        <p class="ptitle">${esc(r.title)}</p>
        <h5>Ne istiyor?</h5><p>${esc(r.summary)}</p>
        <h5>Neden size?</h5><p>${r.match ? `${r.matched_sectors.length ? `Firmanın sektörü: <b>${esc(r.matched_sectors.join(', '))}</b>. ` : ''}${r.matched_terms.length ? `Firma metninde geçen tetikleyici terimler: ${esc(r.matched_terms.join(', '))}.` : ''}` : 'Firmanın sektörü ya da terimleri bu düzenlemeyle eşleşmedi; genel bilgi olarak listeleniyor.'}</p>
        <h5>Tarihler</h5><table class="orgs"><thead><tr><th>Tarih</th><th>Durum</th><th>Adım</th></tr></thead><tbody>${ms.map(m => `<tr class="${m.v !== null && m.v < today ? 'past' : ''}"><td>${m.v !== null ? esc(trDate(m.date)) : esc(m.text || 'tarih doğrulanamadı')}</td><td>${m.v !== null ? esc(left(m.v)) : '—'}</td><td>${esc(m.label)}</td></tr>`).join('')}</tbody></table>
        ${r.sectors?.length ? `<h5>İlgili sektörler</h5>${rChips(r.sectors)}` : ''}
        <p>${rLink(r.url, 'Düzenleme metni (EUR-Lex)')}</p>${rSrc([{label: 'Resmî kaynak', url: r.source, date: d.checked}])}</article>`; }).join('')}`;
  }
  function reportLab(d, f) {
    if (d.missing) return '<p class="muted">Akredite laboratuvar verisi (data/akredite.json) yok.</p>';
    if (!d.items.length) return `<p class="muted">${esc(d.note || 'Eşleşen akredite laboratuvar yok.')}</p>`;
    return `<p class="lead">${d.total.toLocaleString('tr')} akredite laboratuvar içinde ${esc(f.name)} konusuyla eşleşenler. Kapsam TÜRKAK sertifikasından.</p>
      ${d.items.map((x, i) => `<article class="card"><h3><span class="no">${i + 1}</span>${esc(x.name)}<span class="tag ${x.type === 'Kalibrasyon' ? 'teal' : ''}">${esc(x.type)}</span>${x.own ? '<span class="tag gold">Firmanın kendi laboratuvarı</span>' : ''}</h3>
        ${rDl([['Akreditasyon no', esc(x.code)], ['İl', esc(x.city)], ['Standart', esc(x.standard)], ['Geçerlilik', esc(x.validity)], ['Eşleşen konular', esc(x.matched.join(', '))], ['Sertifika', rLink(x.cert, 'Sertifika ve kapsam')], ['Web', x.website ? rLink(x.website, x.website) : '']])}
        ${x.scope_hits.length ? `<h5>Kapsamdan eşleşen satırlar</h5><ul class="ev">${x.scope_hits.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}</article>`).join('')}
      ${rSrc([d.source])}`;
  }
  const REPORT_CSS = `@page{size:A4;margin:16mm 14mm 18mm;@bottom-right{content:counter(page) " / " counter(pages);font:9px Inter,sans-serif;color:#6b7a90}@bottom-left{content:"Academic Sector Matcher · Fırsat raporu";font:9px Inter,sans-serif;color:#6b7a90}}
    *{box-sizing:border-box}body{margin:0;font:10.5px/1.55 Inter,-apple-system,"Segoe UI",sans-serif;color:#0d1b2e;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    a{color:#2446d8;text-decoration:none}h1,h2,h3,h4,h5{margin:0;line-height:1.25}small{display:block;color:#6b7a90;font-size:9px}.muted{color:#6b7a90}
    .cover{height:247mm;display:flex;flex-direction:column;justify-content:space-between;padding:14mm 12mm;border-radius:14px;color:#fff;break-after:page;
      background:radial-gradient(120% 80% at 80% 0%,#2446d8 0%,#0b1f4a 55%,#06122b 100%);position:relative;overflow:hidden}
    .cover:after{content:"";position:absolute;inset:0;background-image:radial-gradient(rgba(125,211,252,.25) 1px,transparent 1.2px);background-size:9px 9px;opacity:.55;mask:radial-gradient(70% 60% at 70% 45%,#000 30%,transparent 75%)}
    .cover>*{position:relative;z-index:1}.cover .eyebrow{letter-spacing:.2em;font-size:10px;color:#7dd3fc;font-weight:700}.cover h1{font-size:34px;font-weight:800;margin:10px 0 6px}
    .cover .who{font-size:13px;color:#cfe3ff}.cover .kp{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.cover .kp div{border:1px solid rgba(125,211,252,.35);border-radius:12px;padding:12px;background:rgba(6,18,43,.45)}
    .cover .kp b{display:block;font-size:26px;font-weight:800;color:#fff}.cover .kp span{color:#bcd6ff;font-size:10px}.cover .meta{font-size:9.5px;color:#bcd6ff;line-height:1.7}
    .toc{margin:0 0 14px;padding:12px 14px;border:1px solid #e3e8ef;border-radius:10px;background:#f5f7fa}.toc ol{margin:6px 0 0;padding-left:18px}
    section.part{break-before:page}section.part:first-of-type{break-before:auto}
    .part>h2{font-size:20px;font-weight:800;padding-bottom:6px;margin-bottom:8px;border-bottom:3px solid #2446d8;display:flex;align-items:baseline;gap:8px}.part>h2 span{font-size:11px;color:#2446d8;font-weight:700;letter-spacing:.1em}
    .lead{font-size:11px;color:#33445c}.flag{background:#fdf5e6;border-left:3px solid #b7791f;padding:6px 10px;border-radius:6px}.legal{background:#fff7ed;border:1px solid #fed7aa;padding:7px 10px;border-radius:8px;font-size:9.5px;color:#7c2d12}
    h3.sub{font-size:13px;margin:14px 0 6px;color:#2446d8}
    table{width:100%;border-collapse:collapse;margin:6px 0 10px}th{background:#eef2ff;color:#1e3a8a;text-align:left;font-size:9px;letter-spacing:.04em;text-transform:uppercase;padding:5px 6px}
    td{border-bottom:1px solid #eef2f6;padding:5px 6px;vertical-align:top}tr{break-inside:avoid}table.orgs td,table.orgs th{font-size:9px;padding:3px 6px}tr.past td{color:#6b7a90}
    .card{border:1px solid #e3e8ef;border-radius:10px;padding:10px 12px;margin:10px 0;break-inside:avoid-page}.card.dim{opacity:.85}
    .card h3{font-size:13px;display:flex;align-items:center;flex-wrap:wrap;gap:6px}.card h3 small{display:inline;font-size:10px;font-weight:500}
    .no{display:inline-grid;place-items:center;min-width:20px;height:20px;border-radius:6px;background:#2446d8;color:#fff;font-size:10px;font-weight:800}
    .card h5{font-size:9.5px;letter-spacing:.06em;text-transform:uppercase;color:#6b7a90;margin:9px 0 3px}.ptitle{font-weight:600;font-size:11px;margin:4px 0}.obj{color:#33445c}
    .chain{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:8px 0}.chain>div{border:1px solid #eef2f6;border-radius:8px;padding:7px 8px;background:#fbfcfe}.chain h4{font-size:10.5px;margin-bottom:2px}
    .chips{display:inline-flex;flex-wrap:wrap;gap:3px}.chip{display:inline-block;border:1px solid #e3e8ef;border-radius:999px;padding:0 7px;font-size:9px;background:#fff}.chip.hit{background:#e6f7f4;border-color:#bfe9e2;color:#0b6b60}
    .tag{font-size:8.5px;font-weight:700;padding:1px 7px;border-radius:999px;background:#eef2ff;color:#2446d8}.tag.teal{background:#e6f7f4;color:#0b6b60}.tag.gold{background:#fdf5e6;color:#8a5a12}
    ul.ev{margin:2px 0;padding-left:0;list-style:none}ul.ev li{padding:3px 0;border-bottom:1px dashed #eef2f6}.yr{display:inline-block;min-width:34px;font-weight:700;color:#2446d8}
    .kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:8px 0}.kpis div{border:1px solid #e3e8ef;border-radius:10px;padding:8px 10px}.kpis b{display:block;font-size:20px;color:#2446d8}
    dl{display:grid;grid-template-columns:120px 1fr;gap:2px 10px;margin:6px 0}dt{color:#6b7a90}dd{margin:0}
    .src{font-size:8.5px;color:#6b7a90;margin-top:8px;border-top:1px solid #eef2f6;padding-top:5px}`;
  async function exportReport(f, cache, kinds) {
    toast('info', 'PDF hazırlanıyor', 'Sonuçlar toplanıyor…', 2400);
    try {
      for (const k of kinds) if (!cache[k]) cache[k] = await api(`/api/firms/${f.id}/opportunities/${k}`);
    } catch (err) { toast('error', 'PDF', err.message); return; }
    const today = new Date().toISOString().slice(0, 10), name = REPORT_KINDS.filter(([k]) => kinds.includes(k));
    const count = {complement: d => [d.items.length, 'tamamlayıcı firma'], consortium: d => [d.projects.length, `benzer AB projesi · ${d.nodes.length} kurum`],
      regulation: d => [d.matched, `eşleşen düzenleme / ${d.items.length}`], lab: d => [d.missing ? 0 : d.items.length, 'akredite laboratuvar']};
    const part = {complement: reportComplement, consortium: reportConsortium, regulation: reportRegulation, lab: d => reportLab(d, f)};
    const title = `${f.name} – Fırsat raporu – ${today}`;
    const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(title)}</title>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap"><style>${REPORT_CSS}</style></head><body>
      <div class="cover"><div><p class="eyebrow">FIRSAT RAPORU · KURAL TABANLI</p><h1>${esc(f.name)}</h1>
        <p class="who">${esc([(f.sectors || []).join(', '), (f.cities || []).slice(0, 3).join(', ')].filter(Boolean).join(' · '))}</p></div>
        <div class="kp">${name.slice(0, 3).map(([k]) => { const [n, l] = count[k](cache[k]); return `<div><b>${n}</b><span>${esc(l)}</span></div>`; }).join('')}</div>
        <div class="meta">Hazırlanma: ${esc(trDate(today))}<br>Bölümler: ${esc(name.map(n => n[1]).join(' · '))}<br>
          Yapay zekâ kullanılmadı: eşleşmeler terim ağırlığı ve kurallarla yapıldı; yalnız indirilmiş açık veri dosyaları okundu. Her bölümde kaynak ve alınma tarihi yazar.</div></div>
      ${name.length > 1 ? `<div class="toc"><b>İçindekiler</b><ol>${name.map(([, l]) => `<li>${esc(l)}</li>`).join('')}</ol></div>` : ''}
      ${name.map(([k, l], i) => `<section class="part"><h2><span>${String(i + 1).padStart(2, '0')}</span>${esc(l)}</h2>${part[k](cache[k])}</section>`).join('')}
      </body></html>`;
    await printHTML(html, title);
  }
  async function printHTML(html, title) {
    if (window.pywebview) {  // masaüstü penceresinde yazdırma penceresi yok: PDF sunucuda üretilir
      toast('info', 'PDF', 'PDF hazırlanıyor…', 3000);
      try { const r = await api('/api/pdf', {html, title}); toast('success', 'PDF', `İndirilenler klasörüne kaydedildi: ${r.name}`, 5000); }
      catch (err) { toast('error', 'PDF', err.message); }
      return;
    }
    const frame = document.createElement('iframe');
    frame.className = 'print-frame'; frame.setAttribute('aria-hidden', 'true'); frame.title = title;
    document.body.appendChild(frame);
    const doc = frame.contentDocument; doc.open(); doc.write(html); doc.close();
    const w = frame.contentWindow, prevTitle = document.title;
    const done = () => { document.title = prevTitle; setTimeout(() => frame.remove(), 500); };
    w.addEventListener('afterprint', done);
    try { await Promise.race([w.document.fonts.ready, sleep(2500)]); } catch { /* yazı tipi gelmezse sistem yazı tipiyle */ }
    await Promise.race([Promise.all([...w.document.images].map(i => i.complete ? 0 : new Promise(r => { i.addEventListener('load', r); i.addEventListener('error', r); }))), sleep(3000)]);
    await sleep(150);
    document.title = title;  // bazı tarayıcılar PDF adını üst belgeden alır
    w.focus(); w.print();
    setTimeout(done, 60000);
    toast('success', 'PDF', 'Yazdırma penceresinde "PDF olarak kaydet"i seç.', 3600);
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
    // Safari/WebKit butona tıklayınca odak vermez: liste kapanmasın diye tıklama girişten odağı almaz
    list.onmousedown = e => e.preventDefault();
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

  /* ============================================================ ATLAS — ana sayfa: Ar-Ge · TGB · Teknoloji (3B küre, tuval) */
  /* Küre Türkiye'ye iner, sütunlar il il yükselir, iller arası yaylar çizilir ve üzerinde ışık akar. Sürükle: döndür;
     Ctrl/⌘ + tekerlek ya da +/−: yakınlaş; ile tıkla: ayrıntı. Azaltılmış harekette giriş ve akış oynatılmaz. */
  const ATLAS_TABS = [['arge', 'Ar-Ge haritası'], ['tgb', 'TGB haritası'], ['tech', 'Teknoloji haritası']];
  const inPoly = (x, y, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const TR_DOTS = (() => { const out = []; for (let lat = 35.8; lat <= 42.2; lat += .16) for (let lon = 25.9; lon <= 44.9; lon += .2) if (inPoly(lon, lat, GX_TR)) out.push([lat, lon]); return out; })();

  function atlasGlobe(stage, hooks) {
    const canvas = $('canvas', stage), ctx = canvas.getContext('2d'), D = Math.PI / 180, calm = calmMotion();
    const T = {lon: 35.3, pitch: 27, R: 2.7};  // durağan bakış: Türkiye ortada, eğik
    const st = calm ? {...T} : {lon: -30, pitch: 12, R: .42};
    const goal = {...T};
    let W = 0, H = 0, last = performance.now(), cols = [], arcs = [], max = 1, born = 0, hot = null, drag = null, idle = performance.now(), anchor = T.lon, alive = true, seen = true, dirty = true;
    const size = () => { const r = stage.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1); W = r.width; H = r.height; canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); dirty = true; };
    size(); const ro = new ResizeObserver(size); ro.observe(stage);
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; dirty = true; }); io.observe(stage);
    let Rpx = 0, cx = 0, cy = 0, s0 = 0, c0 = 0;
    const view = () => { Rpx = Math.min(W, H) * st.R; const lat0 = (39 - st.pitch) * D; s0 = Math.sin(lat0); c0 = Math.cos(lat0); cx = W / 2; cy = H * .56 + Rpx * Math.sin(st.pitch * D) * Math.min(1, st.R / 1.6); };
    const proj = (lat, lon, h = 0) => {
      const p = lat * D, l = (lon - st.lon) * D, cp = Math.cos(p), sp = Math.sin(p), cl = Math.cos(l);
      const x = cp * Math.sin(l), y = c0 * sp - s0 * cp * cl, z = s0 * sp + c0 * cp * cl, k = Rpx * (1 + h);
      return [cx + k * x, cy - k * y, z];
    };
    const vec = (lat, lon) => [Math.cos(lat * D) * Math.cos(lon * D), Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D)];
    const slerp = (a, b, t) => {
      const w = Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) || 1e-6, s = Math.sin(w), ka = Math.sin((1 - t) * w) / s, kb = Math.sin(t * w) / s;
      const v = [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
      return [Math.asin(v[2]) / D, Math.atan2(v[1], v[0]) / D, w];
    };
    const ease = q => 1 - (1 - Math.max(0, Math.min(1, q))) ** 3;
    const pill = (x, y, text, strong) => {
      ctx.font = '700 11px Inter, system-ui, sans-serif'; const w = ctx.measureText(text).width + 18;
      ctx.fillStyle = strong ? 'rgba(251,146,60,.95)' : 'rgba(8,20,45,.82)'; ctx.strokeStyle = strong ? 'rgba(254,215,170,.9)' : 'rgba(125,211,252,.45)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(x - w / 2, y - 20, w, 19, 9.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = strong ? '#1c0d02' : '#e0f2fe'; ctx.textAlign = 'center'; ctx.fillText(text, x, y - 6.5);
    };
    function draw(now) {
      view(); ctx.clearRect(0, 0, W, H);
      const halo = ctx.createRadialGradient(cx, cy, Rpx * .9, cx, cy, Rpx * 1.12); halo.addColorStop(0, 'rgba(56,189,248,0)'); halo.addColorStop(.6, 'rgba(56,189,248,.16)'); halo.addColorStop(1, 'rgba(56,189,248,0)');
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, Rpx * 1.12, 0, 7); ctx.fill();
      const body = ctx.createRadialGradient(cx - Rpx * .3, cy - Rpx * .4, Rpx * .1, cx, cy, Rpx); body.addColorStop(0, 'rgba(30,64,120,.55)'); body.addColorStop(1, 'rgba(6,16,38,.9)');
      ctx.fillStyle = body; ctx.beginPath(); ctx.arc(cx, cy, Rpx, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(125,211,252,.35)'; ctx.lineWidth = 1.2; ctx.stroke();
      // enlem-boylam ızgarası
      ctx.lineWidth = .6;
      const gl = pts => { ctx.beginPath(); let on = false; for (const p of pts) { if (p[2] > 0) { on ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); on = true; } else on = false; } ctx.stroke(); };
      ctx.strokeStyle = 'rgba(125,211,252,.10)';
      for (let lon = -180; lon < 180; lon += 10) { const pts = []; for (let lat = -80; lat <= 80; lat += 2) pts.push(proj(lat, lon)); gl(pts); }
      for (let lat = -60; lat <= 70; lat += 10) { const pts = []; for (let lon = -180; lon <= 180; lon += 2) pts.push(proj(lat, lon)); gl(pts); }
      // dünya noktaları (sönük) ve Türkiye noktaları (parlak)
      const s1 = Math.max(1, Math.min(2.4, Rpx / 520));
      for (const [lat, lon] of GX_LAND) { const p = proj(lat, lon); if (p[2] > 0) { ctx.fillStyle = `rgba(148,197,255,${.10 + .2 * p[2]})`; ctx.fillRect(p[0] - s1 / 2, p[1] - s1 / 2, s1, s1); } }
      const s2 = Math.max(1, Math.min(2.6, Rpx / 640));
      for (const [lat, lon] of TR_DOTS) { const p = proj(lat, lon); if (p[2] > 0) { ctx.fillStyle = `rgba(186,224,255,${.25 + .55 * p[2]})`; ctx.fillRect(p[0] - s2 / 2, p[1] - s2 / 2, s2, s2); } }
      ctx.save(); ctx.strokeStyle = 'rgba(103,232,249,.55)'; ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = 8; ctx.lineWidth = 1.1; ctx.beginPath();
      GX_TR.forEach(([lon, lat], i) => { const p = proj(lat, lon); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }); ctx.stroke(); ctx.restore();
      // yaylar: büyük daire üzerinde, uzaklıkla yükselen kavis; çizildikten sonra üzerinde ışık akar
      const t = (now - born) / 1000;
      arcs.forEach((a, i) => {
        const q = calm ? 1 : ease((now - born - 420 - i * 70) / 400); if (q <= 0) return;
        const A = vec(...a.a), B = vec(...a.b), N = 40, w = Math.acos(Math.min(1, A[0] * B[0] + A[1] * B[1] + A[2] * B[2])), lift = .006 + w * .42;
        const pts = []; for (let k = 0; k <= N * q; k++) { const [la, lo] = slerp(A, B, k / N); pts.push(proj(la, lo, lift * Math.sin(Math.PI * k / N))); }
        if (pts.length < 2 || pts.every(p => p[2] < -.05)) return;
        const lit = hot && (a.ca === hot || a.cb === hot);
        ctx.save(); ctx.lineCap = 'round'; ctx.shadowColor = '#fb923c'; ctx.shadowBlur = lit ? 14 : 8;
        ctx.strokeStyle = lit ? 'rgba(254,215,170,.95)' : `rgba(251,146,60,${hot ? .25 : .75})`; ctx.lineWidth = (lit ? 1.6 : 1) * (1 + Math.min(2, a.w * 2));
        ctx.beginPath(); pts.forEach((p, k) => k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke();
        if (q === 1 && !calm) {  // akan ışık
          const u = (t * .32 + i * .19) % 1, [la, lo] = slerp(A, B, u), p = proj(la, lo, lift * Math.sin(Math.PI * u));
          if (p[2] > -.05) { ctx.fillStyle = '#fff7ed'; ctx.shadowColor = '#fdba74'; ctx.shadowBlur = 16; ctx.beginPath(); ctx.arc(p[0], p[1], 2.4, 0, 7); ctx.fill(); }
        }
        ctx.restore();
      });
      // sütunlar: arkadakiler önce
      const shown = cols.map((c, i) => ({c, i, b: proj(c.lat, c.lon)})).filter(o => o.b[2] > 0).sort((x, y) => x.b[2] - y.b[2]);
      const tops = [];
      for (const {c, i, b} of shown) {
        const g = calm ? 1 : ease((now - born - 120 - c.rank * 22) / 380), h = (.003 + .085 * c.v / max) * g, tp = proj(c.lat, c.lon, h), on = hot === c.city;
        const tone = on ? [251, 191, 36] : c.rank === 0 ? [251, 146, 60] : c.rank < 5 ? [56, 189, 248] : [94, 234, 212];
        if (c.v <= 0) { ctx.strokeStyle = 'rgba(125,211,252,.45)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(b[0], b[1], 3, 1.6, 0, 0, 7); ctx.stroke(); tops.push({c, x: b[0], y: b[1], bx: b[0], by: b[1]}); continue; }
        const wd = Math.max(2, Math.min(7, Rpx / 360)) * (on ? 1.4 : 1);
        ctx.save();
        ctx.fillStyle = `rgba(${tone},.18)`; ctx.beginPath(); ctx.ellipse(b[0], b[1], wd * 2.2, wd, 0, 0, 7); ctx.fill();
        const gr = ctx.createLinearGradient(b[0], b[1], tp[0], tp[1]); gr.addColorStop(0, `rgba(${tone},.25)`); gr.addColorStop(1, `rgba(${tone},.95)`);
        ctx.strokeStyle = gr; ctx.lineWidth = wd; ctx.lineCap = 'round'; ctx.shadowColor = `rgb(${tone})`; ctx.shadowBlur = on ? 18 : 10;
        ctx.beginPath(); ctx.moveTo(b[0], b[1]); ctx.lineTo(tp[0], tp[1]); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(tp[0], tp[1], wd * .55 + 1, 0, 7); ctx.fill();
        if (on && !calm) { const r = 8 + (now / 40 % 18); ctx.strokeStyle = `rgba(251,191,36,${1 - (r - 8) / 18})`; ctx.lineWidth = 1.4; ctx.shadowBlur = 0; ctx.beginPath(); ctx.ellipse(b[0], b[1], r * 1.6, r * .7, 0, 0, 7); ctx.stroke(); }
        ctx.restore();
        tops.push({c, i, x: tp[0], y: tp[1], bx: b[0], by: b[1]});
      }
      // etiketler: ilk 5 il ve imlecin altındaki il
      const placed = [];
      tops.filter(o => o.c.rank < 5 || o.c.city === hot).sort((x, y) => x.c.rank - y.c.rank).forEach(o => {
        let y = o.y - 8; const txt = `${o.c.city.toLocaleUpperCase('tr')} ${o.c.v.toLocaleString('tr')}`, w = txt.length * 7 + 18;
        for (let moved = true; moved;) { moved = false; for (const p of placed) if (Math.abs(p.x - o.x) < (p.w + w) / 2 && Math.abs(p.y - y) < 21) { y = p.y - 22; moved = true; } }
        placed.push({x: o.x, y, w}); pill(o.x, y, txt, o.c.city === hot);
      });
      stage._tops = tops;
    }
    function frame(now) {
      if (!alive || !stage.isConnected) { ro.disconnect(); io.disconnect(); return; }
      const dt = Math.min(.05, Math.max(0, now - last) / 1000); last = now;
      if (!drag && !calm && now - idle > 5000) goal.lon = anchor + 5 * Math.sin((now - idle - 5000) / 7000);
      const k = calm ? 1 : Math.min(1, dt * 2.6), moved = Math.abs(goal.lon - st.lon) + Math.abs(goal.pitch - st.pitch) + Math.abs(goal.R - st.R) > 1e-3;
      st.lon += (goal.lon - st.lon) * k; st.pitch += (goal.pitch - st.pitch) * k; st.R += (goal.R - st.R) * k;
      if (seen && (!calm || dirty || moved)) { draw(now); dirty = false; }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    // etkileşim
    const pick = (x, y) => { let best = null, bd = 18; for (const o of stage._tops || []) { const d = Math.min(Math.hypot(o.x - x, o.y - y), Math.hypot(o.bx - x, o.by - y), Math.abs(o.x - x) < 8 && y > o.y && y < o.by ? 0 : 1e9); if (d < bd) { bd = d; best = o; } } return best; };
    const local = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', e => { drag = {x: e.clientX, y: e.clientY, lon: goal.lon, pitch: goal.pitch, moved: 0}; canvas.setPointerCapture(e.pointerId); idle = performance.now(); });
    canvas.addEventListener('pointermove', e => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = Math.max(drag.moved, Math.hypot(dx, dy));
        goal.lon = drag.lon - dx * 18 / Math.max(Rpx, 1); goal.pitch = Math.max(6, Math.min(60, drag.pitch - dy * .12)); anchor = goal.lon; idle = performance.now(); dirty = true; return;
      }
      const o = pick(...local(e)); canvas.style.cursor = o ? 'pointer' : 'grab'; setHot(o ? o.c.city : null, o);
    });
    canvas.addEventListener('pointerup', e => {
      const was = drag; drag = null; idle = performance.now();
      if (was && was.moved < 5) { const o = pick(...local(e)); if (o) hooks.pick(o.c.city); }
    });
    canvas.addEventListener('pointerleave', () => { if (!drag) setHot(null); });
    canvas.addEventListener('wheel', e => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoomBy(Math.exp(-e.deltaY * .004)); }, {passive: false});
    function zoomBy(f) { goal.R = Math.max(.9, Math.min(7, goal.R * f)); idle = performance.now(); dirty = true; }
    function setHot(city, o) {
      if (city === hot) return; hot = city; dirty = true; hooks.hover(city, o);
    }
    return {
      set(list, links, m) {
        max = m || 1;
        const order = [...list].sort((a, b) => b.v - a.v);
        cols = order.map((c, rank) => ({...c, rank: c.v > 0 ? rank : 99}));
        arcs = (links || []).map(l => ({...l, w: l.n / Math.max(1, links[0]?.n || 1)}));
        born = performance.now(); dirty = true;
      },
      hot(city) { setHot(city); },
      focus(city) { const c = cols.find(x => x.city === city); if (!c) return; goal.lon = anchor = c.lon; goal.R = Math.max(goal.R, 3.4); idle = performance.now(); setHot(city); },
      reset() { Object.assign(goal, T); anchor = T.lon; idle = performance.now(); dirty = true; },
      zoomBy,
      stop() { alive = false; },
    };
  }

  let ATLAS = null;
  async function atlasInit() {
    const box = $('#atlas'); if (!box) return;
    const hidden = localStorage.getItem('atlas-hidden') === '1';
    box.innerHTML = `<div class="atlas-wrap">
      <div class="atlas-head">
        <div class="atlas-title"><p class="eyebrow">TÜRKİYE · AÇIK VERİ ATLASI</p><h2><b data-count>0</b> <span data-unit></span></h2><p class="atlas-sub" data-sub></p></div>
        <div class="atlas-tabs" role="tablist" aria-label="Harita türü">${ATLAS_TABS.map(([k, l], i) => `<button type="button" role="tab" data-k="${k}" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${l}</button>`).join('')}</div>
        <button type="button" class="atlas-hide" aria-expanded="${!hidden}">${hidden ? 'Haritayı göster' : 'Gizle'}</button></div>
      <div class="atlas-body" ${hidden ? 'hidden' : ''}>
        <div class="atlas-stage"><canvas role="img" aria-label="Türkiye haritası, il başına sütunlar"></canvas><div class="atlas-tip" aria-hidden="true"></div>
          <div class="atlas-ctl"><button type="button" data-z="in" aria-label="Yakınlaş">+</button><button type="button" data-z="out" aria-label="Uzaklaş">−</button><button type="button" data-z="reset" aria-label="Görünümü sıfırla">⟲</button></div>
          <p class="atlas-hint">Sürükle: döndür · Ctrl/⌘ + tekerlek: yakınlaş · İle tıkla: ayrıntı</p></div>
        <aside class="atlas-side"><div class="atlas-sectors" hidden></div><ol class="atlas-list"></ol><p class="atlas-note"></p><div class="atlas-src"></div></aside></div></div>`;
    const body = $('.atlas-body', box), hide = $('.atlas-hide', box);
    let globe = null;
    hide.onclick = () => {
      const off = !body.hidden; body.hidden = off; localStorage.setItem('atlas-hidden', off ? '1' : '0');
      hide.textContent = off ? 'Haritayı göster' : 'Gizle'; hide.setAttribute('aria-expanded', !off);
      if (!off) { play([body], [{transform: 'translateY(-12px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, easing: BOUNCE}); globe?.reset(); }
    };
    try { ATLAS = ATLAS || await api('/api/atlas'); } catch (err) { $('.atlas-list', box).innerHTML = `<li class="muted">Atlas okunamadı: ${esc(err.message)}</li>`; return; }
    const stage = $('.atlas-stage', box), tip = $('.atlas-tip', box);
    let kind = 'arge', sector = '';
    globe = atlasGlobe(stage, {
      pick: city => atlasCity(kind, city, sector),
      hover: (city, o) => {
        $$('.atlas-list button', box).forEach(b => b.classList.toggle('lit', b.dataset.city === city));
        if (!city || !o) { tip.classList.remove('on'); return; }
        const c = cur().find(x => x.city === city) || {};
        tip.innerHTML = `<b>${esc(city)}</b><span>${(c.v || 0).toLocaleString('tr')} ${esc(unit())}${kind === 'tgb' && c.parks ? ` · ${c.parks} TGB` : ''}</span><small>Tıkla: ayrıntı</small>`;
        tip.style.transform = `translate(${Math.round(o.x)}px, ${Math.round(o.y - 14)}px) translate(-50%, -100%)`; tip.classList.add('on');
      },
    });
    $$('.atlas-ctl button', box).forEach(b => b.onclick = () => b.dataset.z === 'reset' ? globe.reset() : globe.zoomBy(b.dataset.z === 'in' ? 1.25 : .8));
    const unit = () => ATLAS[kind].unit;
    const cur = () => {
      const d = ATLAS[kind];
      return d.cities.filter(c => TR_XY[c.city]).map(c => ({city: c.city, lat: TR_XY[c.city][0], lon: TR_XY[c.city][1], parks: c.parks || 0,
        v: kind === 'tech' && sector ? (c.by?.[sector] || 0) : c.count}));
    };
    const countUp = (el, to) => {
      if (calmMotion()) { el.textContent = to.toLocaleString('tr'); return; }
      const t0 = performance.now(), from = 0, step = now => { const q = Math.min(1, (now - t0) / 900), v = Math.round(from + (to - from) * (1 - (1 - q) ** 3)); el.textContent = v.toLocaleString('tr'); if (q < 1 && el.isConnected) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    };
    function render() {
      const d = ATLAS[kind], rows = cur().filter(c => c.v > 0).sort((a, b) => b.v - a.v), max = rows[0]?.v || 1;
      const total = kind === 'tech' && sector ? (d.sectors.find(s => s.name === sector)?.count || 0) : d.total;
      countUp($('[data-count]', box), total);
      $('[data-unit]', box).textContent = kind === 'tgb' ? 'teknopark firması' : kind === 'tech' ? (sector ? `${sector} merkezi` : 'Ar-Ge / tasarım merkezi') : 'Ar-Ge yapan firma';
      $('[data-sub]', box).textContent = kind === 'tgb' ? `${d.parks} teknoloji geliştirme bölgesi · ${rows.length} il` : `${rows.length} il${kind === 'tech' ? ` · ${d.sectors.length} sektör` : ''}`;
      const secBox = $('.atlas-sectors', box); secBox.hidden = kind !== 'tech';
      if (kind === 'tech') {
        secBox.innerHTML = `<label class="select"><span>Sektör</span><select><option value="">Tüm sektörler</option>${d.sectors.map(s => `<option value="${esc(s.name)}" ${s.name === sector ? 'selected' : ''}>${esc(s.name)} (${s.count})</option>`).join('')}</select></label>`;
        $('select', secBox).onchange = e => { sector = e.target.value; render(); };
      }
      $('.atlas-list', box).innerHTML = rows.slice(0, 10).map((c, i) => `<li><button type="button" data-city="${esc(c.city)}"><span class="rk">${i + 1}</span><span>${esc(c.city)}</span><b>${c.v.toLocaleString('tr')}</b><i style="--w:${(c.v / max).toFixed(3)}"></i></button></li>`).join('') || '<li class="muted small">Bu sektörde kayıt yok.</li>';
      const links = kind === 'tech' ? (sector ? d.pairs[sector] || [] : []) : d.pairs;
      $('.atlas-note', box).textContent = d.note + (kind === 'tech' && !sector ? ' Yaylar sektör seçilince çıkar.' : '');
      $('.atlas-src', box).innerHTML = srcLine(d.sources);
      globe.set(cur(), links.filter(l => TR_XY[l.a] && TR_XY[l.b]).map(l => ({a: TR_XY[l.a], b: TR_XY[l.b], ca: l.a, cb: l.b, n: l.n})), max);
      $$('.atlas-list button', box).forEach(b => {
        b.onclick = () => { globe.focus(b.dataset.city); atlasCity(kind, b.dataset.city, sector); };
        b.onpointerenter = () => globe.hot(b.dataset.city); b.onpointerleave = () => globe.hot(null);
        b.onfocus = () => globe.hot(b.dataset.city); b.onblur = () => globe.hot(null);
      });
      play($$('.atlas-list li', box), [{transform: 'translateX(-16px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, step: 35, easing: BOUNCE});
      play($$('.atlas-list i', box), el => [{transform: 'scaleX(0)'}, {transform: `scaleX(${el.style.getPropertyValue('--w')})`}], {dur: 400, step: 35, delay: 120, easing: BOUNCE});
      play([$('.atlas-title h2', box)], [{transform: 'translateY(10px)', opacity: 0}, {transform: 'none', opacity: 1}], {dur: 320, easing: BOUNCE});
    }
    const tabs = $$('.atlas-tabs [role=tab]', box);
    tabs.forEach((t, i) => {
      t.onclick = () => { tabs.forEach(o => { const on = o === t; o.setAttribute('aria-selected', on); o.tabIndex = on ? 0 : -1; }); kind = t.dataset.k; sector = ''; render(); };
      t.onkeydown = e => { const j = {ArrowRight: i + 1, ArrowLeft: i - 1}[e.key]; if (j === undefined) return; e.preventDefault(); const n = tabs[(j + tabs.length) % tabs.length]; n.focus(); n.click(); };
    });
    render();
  }
  async function atlasCity(kind, city, sector) {
    if (kind === 'arge') { openCity(city); return; }
    openDrawer(city, kind === 'tgb' ? 'TEKNOLOJİ GELİŞTİRME BÖLGELERİ' : `AR-GE / TASARIM MERKEZLERİ${sector ? ' · ' + sector.toLocaleUpperCase('tr') : ''}`, skeleton(5));
    let d; try { d = await api(`/api/atlas/${kind}/${encodeURIComponent(city)}${sector ? '?sector=' + encodeURIComponent(sector) : ''}`); }
    catch (err) { $('#drawer .drawer-body').innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    const body = $('#drawer .drawer-body'); if (!body) return;
    if (kind === 'tgb') {
      const groups = {}; d.items.forEach(x => (groups[x.park || 'Park belirtilmemiş'] ||= []).push(x));
      body.innerHTML = `<div class="ad">${srcLine(d.sources)}<p class="small"><b>${d.items.length.toLocaleString('tr')}</b> firma · <b>${d.parks.length}</b> teknoloji geliştirme bölgesi</p>
        ${d.parks.length ? `<section><h5>Bu ildeki TGB'ler</h5><ul class="ad-list">${d.parks.map(p => `<li>${p.website ? link(p.website, p.name) : esc(p.name)}</li>`).join('')}</ul></section>` : ''}
        ${Object.entries(groups).map(([park, rows]) => `<section><h5>${esc(park)} <span class="count">${rows.length}</span></h5><ul class="ad-list">${rows.slice(0, 200).map(x => `<li>${x.website ? link(x.website, x.name) : esc(x.name)}</li>`).join('')}</ul>${rows.length > 200 ? `<p class="muted small">İlk 200 firma; tamamı ${link(rows[0].url, 'park dizininde')}.</p>` : ''}</section>`).join('') || '<p class="muted">Bu ilde kayıtlı teknopark firması yok.</p>'}</div>`;
    } else {
      const by = {}; d.items.forEach(x => { by[x.sector || 'Diğer'] = (by[x.sector || 'Diğer'] || 0) + 1; });
      body.innerHTML = `<div class="ad">${srcLine(d.sources)}<p class="small"><b>${d.items.length}</b> Ar-Ge / tasarım merkezi${sector ? ` · ${esc(sector)}` : ''}</p>
        ${!sector ? `<section><h5>Sektörler</h5><div class="chips">${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([s, n]) => `<span class="chip ghost">${esc(s)} · ${n}</span>`).join('')}</div></section>` : ''}
        <section><h5>Merkezler</h5><ul class="ad-list rows">${d.items.map(x => `<li><b>${esc(x.name)}</b><small>${esc([x.center, x.sector, x.since ? 'tescil ' + trDate(x.since) : ''].filter(Boolean).join(' · '))}</small></li>`).join('') || '<li class="muted">Kayıt yok.</li>'}</ul></section></div>`;
    }
    drawerIn();
  }

  /* ------------------------------------------------------------ başlangıç */
  session().then(() => { setMode('firms'); atlasInit(); }).catch(() => toast('error', 'Sunucu', 'Oturum açılamadı; sayfayı yenileyin.'));
})();

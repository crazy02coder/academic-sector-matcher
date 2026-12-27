'use strict';
/* Browsable catalogues of firms and universities, the university page and the extra blocks of the firm page. */
(() => {
  const A = window.ASM, Sc = window.SCENES, {esc, $, $$, pic, logo, api, link, host, chips, empty} = A;
  const n = x => x === null || x === undefined ? '—' : Number(x).toLocaleString('tr'), en = encodeURIComponent;
  const F = {q: '', cities: [], sectors: [], sources: [], parks: [], sort: 'oncelik', page: 1}, U = {q: '', city: [], kind: '', sort: 'yayin'};
  const cut = (s, k) => (s || '').length > k ? s.slice(0, k).replace(/\s+\S*$/, '') + '…' : s || '';
  const option = (all, rows) => `<option value="">${all}</option>` + rows.map(r => `<option value="${esc(r.name)}">${esc(r.name)} (${n(r.count)})</option>`).join('');
  const ghost = k => `<div class="cat-grid">${'<div class="cat-card cat-ghost"><i></i><b></b><b></b><b></b></div>'.repeat(k)}</div>`;

  /* ------------------------------------------------------------ firms */
  A.screens.firms = (o = {}) => {
    if (o.city) Object.assign(F, {q: '', cities: [o.city], sectors: [], sources: [], parks: [], page: 1});
    if (o.q !== undefined) Object.assign(F, {q: o.q, page: 1});
    const my = A.now(), root = $('#content');
    root.innerHTML = `<div class="cat"><header class="cat-head"><div><h1>Firmalar</h1><p id="cat-sum" aria-live="polite">Liste hazırlanıyor</p></div><button type="button" class="btn" id="cat-add">Firma ekle</button></header>
      <form class="cat-bar" id="fm-form"><label class="cat-q"><span class="sr">Firma ara</span><input id="fm-q" type="search" maxlength="120" placeholder="Firma adı yazın" value="${esc(F.q)}"></label>
        <select data-f="cities" aria-label="İl"></select><select data-f="sectors" aria-label="Sektör"></select><select data-f="parks" aria-label="Teknopark"></select>
        <select id="cat-sort" aria-label="Sıralama"><option value="oncelik">Ar-Ge merkezleri önce</option><option value="ab">AB projesi yapanlar önce</option><option value="ad">Ada göre</option></select></form>
      <div class="cat-src" id="cat-src"></div><div class="cat-on" id="cat-on"></div><div id="cat-list">${ghost(9)}</div><nav class="pager" id="cat-pages" aria-label="Sayfalar"></nav></div>`;
    $('#cat-add').onclick = () => A.setMode('firmadd', {prefill: {name: $('#fm-q').value.trim(), city: F.cities[0] || ''}});
    $('#cat-sort').value = F.sort; let call = 0, t;
    const load = async (top = false) => {
      const me = ++call; $('#cat-list').classList.add('wait');
      try {
        const d = await api(`/api/catalog/firms?q=${en(F.q)}&cities=${en(F.cities.join(','))}&sectors=${en(F.sectors.join(','))}&sources=${en(F.sources.join(','))}&parks=${en(F.parks.join(','))}&sort=${F.sort}&page=${F.page}`);
        if (!A.live(my) || me !== call) return;
        F.page = d.page; $('#cat-sum').textContent = `${n(d.total)} firma${d.pages > 1 ? `, sayfa ${d.page} / ${n(d.pages)}` : ''}`;
        [['cities', 'Bütün iller'], ['sectors', 'Bütün sektörler'], ['parks', 'Bütün teknoparklar']].forEach(([k, all]) => { $(`[data-f="${k}"]`).innerHTML = option(all, d.facets[k].filter(r => !F[k].includes(r.name)).slice(0, 200)); });
        $('#cat-src').innerHTML = d.facets.sources.map(s => `<button type="button" data-s="${s.name}" aria-pressed="${F.sources.includes(s.name)}" class="${F.sources.includes(s.name) ? 'on' : ''}">${esc(s.label)}<b>${n(s.count)}</b></button>`).join('');
        $$('#cat-src button').forEach(b => b.onclick = () => { const i = F.sources.indexOf(b.dataset.s); i < 0 ? F.sources.push(b.dataset.s) : F.sources.splice(i, 1); F.page = 1; load(); });
        const on = ['cities', 'sectors', 'parks'].flatMap(k => F[k].map(v => [k, v]));
        $('#cat-on').innerHTML = on.map(([k, v]) => `<button type="button" class="pchip" data-k="${k}" data-v="${esc(v)}" aria-label="${esc(v)} süzgecini kaldır">${esc(v)}<span aria-hidden="true">×</span></button>`).join('') + (on.length > 1 ? '<button type="button" class="link-btn" data-clear>Hepsini kaldır</button>' : '');
        $$('#cat-on .pchip').forEach(b => b.onclick = () => { F[b.dataset.k] = F[b.dataset.k].filter(v => v !== b.dataset.v); F.page = 1; load(); });
        const clear = $('[data-clear]'); if (clear) clear.onclick = () => { F.cities = []; F.sectors = []; F.parks = []; F.page = 1; load(); };
        $('#cat-list').innerHTML = d.items.length ? `<div class="cat-grid" id="fm-firms">${d.items.map((f, i) => `<button type="button" class="cat-card" data-go="firm:${f.id}" style="--d:${Math.min(i, 12) * 25}ms">${logo('firm', f, 'lg')}<strong>${esc(f.name)}</strong><small>${esc([...f.cities.slice(0, 2), f.sectors[0]].filter(Boolean).join(', '))}</small>${f.summary ? `<p>${esc(cut(f.summary, 150))}</p>` : ''}<span class="cat-tags">${f.sources.slice(0, 3).map(s => `<em>${esc(s)}</em>`).join('')}</span></button>`).join('')}</div>`
          : empty('∅', 'Bu seçimle firma yok', 'Süzgeçlerden birini kaldırın ya da aradığınız firmayı “Firma ekle” ile ekleyin.');
        $('#cat-list').classList.remove('wait'); pager(d); if (top) window.scrollTo({top: 0, behavior: A.calmMotion() ? 'auto' : 'smooth'});
      } catch (err) { if (A.live(my) && me === call) { $('#cat-list').classList.remove('wait'); $('#cat-list').innerHTML = empty('!', 'Liste okunamadı', esc(err.message)); } }
    };
    const pager = d => {
      const P = [...new Set([1, d.page - 1, d.page, d.page + 1, d.pages])].filter(p => p >= 1 && p <= d.pages).sort((a, b) => a - b);
      $('#cat-pages').innerHTML = d.pages < 2 ? '' : `<button type="button" data-p="${d.page - 1}" ${d.page < 2 ? 'disabled' : ''}>Önceki</button>${P.map((p, i) => `${i && p - P[i - 1] > 1 ? '<span>…</span>' : ''}<button type="button" data-p="${p}" ${p === d.page ? 'class="on" aria-current="page"' : ''}>${n(p)}</button>`).join('')}<button type="button" data-p="${d.page + 1}" ${d.page >= d.pages ? 'disabled' : ''}>Sonraki</button>`;
      $$('#cat-pages button').forEach(b => b.onclick = () => { F.page = +b.dataset.p; load(true); });
    };
    $('#fm-form').onsubmit = e => { e.preventDefault(); clearTimeout(t); F.q = $('#fm-q').value.trim(); F.page = 1; load(); };
    $('#fm-q').oninput = () => { clearTimeout(t); t = setTimeout(() => $('#fm-form')?.requestSubmit(), 300); };
    $$('#fm-form [data-f]').forEach(s => s.onchange = () => { if (s.value) { F[s.dataset.f].push(s.value); F.page = 1; load(); } });
    $('#cat-sort').onchange = e => { F.sort = e.target.value; F.page = 1; load(); };
    load();
  };

  /* ------------------------------------------------------------ firm page: web file and past partners */
  A.firmMore = async (f, my) => {
    const box = $('#firm-more'); if (!box) return;
    box.innerHTML = '<div id="fm-past"></div><div id="fm-file"></div>';
    api(`/api/firms/${f.id}/partners`).then(d => {
      if (!A.live(my) || !d.items.length) return;
      $('#fm-past').innerHTML = `<h3>Daha önce birlikte çalıştığı üniversiteler</h3><div class="past-list">${d.items.slice(0, 12).map(u => `<div class="past-i">${pic('university', u, 'md', 'uni:' + u.id)}<div><strong>${esc(u.name)}</strong><small>${u.projects.slice(0, 3).map(p => link(p.url, `${p.title} ${p.year}`) || esc(p.title)).join(', ')}</small></div><button type="button" class="deck solo" data-bridge="${A.hold({a: {kind: 'university', id: u.id, name: u.name, logo: u.logo}, b: f})}" title="Neden eşleşti?" aria-label="${esc(u.name)} bağının ayrıntısı"><b>${u.count}</b><i></i></button></div>`).join('')}</div>`;
    }).catch(() => {});
    const file = async refresh => {
      const el = $('#fm-file'); Sc.dossier(el, 'Firma dosyası hazırlanıyor', 'Ürünler, müşteriler, projeler, belgeler ve haberler açık webde aranıyor');
      try {
        const d = await api(`/api/firms/${f.id}/file${refresh ? '?refresh=1' : ''}`); if (!A.live(my)) return;
        const id = d.known?.identity || {}, facts = Object.keys(LABEL).map(k => [k, id[k]]).filter(([, v]) => ['string', 'number'].includes(typeof v) && String(v).trim());
        el.innerHTML = d.summary || d.fields.length || d.results.length ? `<div class="ff-head"><h3>Webden firma dosyası</h3><button type="button" class="link-btn" id="ff-re">Yeniden tara</button></div>${d.summary ? `<p class="ff-sum">${esc(d.summary)}</p>` : ''}
          ${facts.length ? `<dl class="ff-facts">${facts.map(([k, v]) => `<div><dt>${esc(LABEL[k])}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
          ${d.fields.length ? `<div class="ff-grid">${d.fields.map(g => `<section><h4>${esc(g.label)}</h4><ul>${g.items.map(x => `<li>${esc(x.text)} ${link(x.url, x.site)}</li>`).join('')}</ul></section>`).join('')}</div>` : `<ul class="ff-raw">${d.results.map(x => `<li>${link(x.url, x.title)}<span>${esc(x.snippet)}</span></li>`).join('')}</ul>`}<p class="hint">${esc(A.trDate(d.at) || d.at)} tarihinde ${d.checked} sonuç okundu. Bilgiler kaynak sitelerin yazdığıdır.</p>`
          : `<h3>Webden firma dosyası</h3><p class="muted">Bu firmanın adıyla açık webde güvenilir bir sonuç bulunamadı. <button type="button" class="link-btn" id="ff-re">Yeniden tara</button></p>`;
        $('#ff-re').onclick = () => file(true);
      } catch (err) { if (A.live(my)) { el.innerHTML = `<h3>Webden firma dosyası</h3><p class="muted">${esc(err.message)} <button type="button" class="link-btn" id="ff-re">Yeniden dene</button></p>`; $('#ff-re').onclick = () => file(false); } }
    };
    file(false);
  };
  const LABEL = {founded: 'Kuruluş', hq: 'Merkez', industry: 'Sektör', products: 'Ürünler', type: 'Tür', employees: 'Çalışan', owner: 'Sahibi', founder: 'Kurucu', address: 'Adres'};

  /* ------------------------------------------------------------ universities */
  A.screens.unis = (o = {}) => {
    if (o.city) Object.assign(U, {q: '', city: [o.city], kind: ''});
    const my = A.now(), root = $('#content');
    root.innerHTML = `<div class="cat"><header class="cat-head"><div><h1>Üniversiteler</h1><p id="cat-sum" aria-live="polite">Liste hazırlanıyor</p></div>
        <form id="ya-form" class="cat-person"><label class="sr" for="ya-q">Akademisyen adı</label><input id="ya-q" type="search" minlength="3" maxlength="120" placeholder="Akademisyen adı soyadı" required><button class="btn" type="submit">Hocayı bul</button></form></header>
      <form class="cat-bar" id="un-form"><label class="cat-q"><span class="sr">Üniversite ara</span><input id="un-q" type="search" maxlength="120" placeholder="Üniversite adı yazın" value="${esc(U.q)}"></label><select id="un-city" aria-label="İl"></select><select id="un-kind" aria-label="Tür"></select>
        <select id="un-sort" aria-label="Sıralama"><option value="yayin">Yayın hacmine göre</option><option value="ortak">Firma ortaklığına göre</option><option value="patent">Patente göre</option><option value="ad">Ada göre</option></select></form>
      <div class="cat-on" id="cat-on"></div><div id="un-list">${ghost(9)}</div></div>`;
    $('#un-sort').value = U.sort; let call = 0, t;
    $('#ya-form').onsubmit = e => { e.preventDefault(); A.findPerson($('#ya-q').value.trim()); };
    const load = async () => {
      const me = ++call; $('#un-list').classList.add('wait');
      try {
        const d = await api(`/api/catalog/universities?q=${en(U.q)}&city=${en(U.city.join(','))}&kind=${en(U.kind)}&sort=${U.sort}`); if (!A.live(my) || me !== call) return;
        const max = Math.max(1, ...d.items.map(u => u.publications || 0)); $('#cat-sum').textContent = `${n(d.total)} üniversite`;
        $('#un-city').innerHTML = option('Bütün iller', d.facets.cities.filter(c => !U.city.includes(c.name))); $('#un-kind').innerHTML = option('Devlet ve vakıf', d.facets.kinds); $('#un-kind').value = U.kind;
        $('#cat-on').innerHTML = U.city.map(c => `<button type="button" class="pchip" data-v="${esc(c)}">${esc(c)}<span aria-hidden="true">×</span></button>`).join(''); $$('#cat-on .pchip').forEach(b => b.onclick = () => { U.city = U.city.filter(c => c !== b.dataset.v); load(); });
        $('#un-list').innerHTML = d.items.length ? `<div class="cat-grid unis">${d.items.map((u, i) => `<button type="button" class="cat-card uni" data-go="uni:${u.id}" style="--d:${Math.min(i, 12) * 25}ms">${logo('university', u, 'lg')}<strong>${esc(u.name)}</strong><small>${esc(u.city)}, ${esc(u.kind)}</small><span class="vol" title="Son 8 yıldaki yayın"><i style="--w:${(100 * Math.sqrt((u.publications || 0) / max)).toFixed(1)}%"></i></span><span class="cat-nums"><span><b>${n(u.publications)}</b> yayın</span><span><b>${n(u.partners)}</b> ortak firma</span><span><b>${n(u.patents)}</b> patent</span></span></button>`).join('')}</div><p class="hint">Yayın: son 8 yıl, OpenAlex. Ortak firma: aynı AB projesinde yer alan Türk kuruluşlar. “—” henüz okunmadı demektir.</p>` : empty('∅', 'Üniversite bulunamadı', 'Adı kısaltın ya da il seçimini kaldırın.');
      } catch (err) { if (A.live(my) && me === call) $('#un-list').innerHTML = empty('!', 'Liste okunamadı', esc(err.message)); }
      $('#un-list')?.classList.remove('wait');
    };
    $('#un-form').onsubmit = e => { e.preventDefault(); clearTimeout(t); U.q = $('#un-q').value.trim(); load(); };
    $('#un-q').oninput = () => { clearTimeout(t); t = setTimeout(() => $('#un-form')?.requestSubmit(), 250); };
    $('#un-city').onchange = e => { if (e.target.value) { U.city.push(e.target.value); load(); } }; $('#un-kind').onchange = e => { U.kind = e.target.value; load(); }; $('#un-sort').onchange = e => { U.sort = e.target.value; load(); };
    load();
  };

  /* ------------------------------------------------------------ one university */
  const kpi = (v, l) => `<div><b>${n(v)}</b><span>${l}</span></div>`;
  A.openUni = async (id, tab = 'firms') => {
    const my = A.detail('unis', 'uni/' + id), root = $('#content');
    Sc.unis(root, 'Üniversite dosyası açılıyor', 'Yayın hacmi, çalışma alanları, projeler ve geçmiş ortaklar okunuyor');
    let u; try { u = await api('/api/campus/' + id); } catch (err) { if (A.live(my)) root.innerHTML = empty('!', 'Üniversite açılamadı', esc(err.message)); return; }
    if (!A.live(my)) return;
    const v = u.volume || {}, trend = (v.trend || []).filter(x => x.year && x.works !== undefined).slice(-12), tm = Math.max(1, ...trend.map(x => x.works)), topM = Math.max(1, ...u.topics.map(t => t.count)), subject = {kind: 'university', id: u.id, name: u.name, logo: u.logo};
    root.innerHTML = `<button type="button" class="back" data-go="mode:unis">Üniversitelere dön</button><div class="uni-top"><div class="entity" id="subject">${logo('university', u, 'xl')}<div class="entity-main"><h2>${esc(u.name)}</h2><p class="muted">${esc(u.city)}, ${esc(u.kind)}</p><div class="entity-links">${link(u.website, host(u.website) || 'Web sitesi')}<button type="button" class="link-btn" id="up-btn">Patentleri göster</button></div></div></div>
        <div class="nums">${kpi(v.works, 'yayın')}${kpi(v.citations, 'atıf')}${kpi(v.h_index, 'h-indeksi')}${kpi(u.projects.length, 'AB projesi')}${kpi(u.partners.length, 'ortak kuruluş')}</div></div>
      <div class="uni-facts">${trend.length > 2 ? `<section><h3>Yıllara göre yayın</h3><div class="trend">${trend.map(x => `<div title="${x.year}: ${n(x.works)} yayın"><i style="--h:${(100 * x.works / tm).toFixed(1)}%"></i><span>${String(x.year).slice(2)}</span></div>`).join('')}</div></section>` : ''}${u.topics.length ? `<section><h3>En çok çalıştığı alanlar</h3><ul class="bars">${u.topics.slice(0, 8).map(t => `<li><span>${esc(t.name)}</span><i style="--w:${(100 * t.count / topM).toFixed(1)}%"></i><b>${n(t.count)}</b></li>`).join('')}</ul></section>` : ''}</div>
      <div class="tabs" role="tablist">${[['firms', 'Firma öner'], ['staff', 'Akademisyenler'], ['past', 'İş yaptığı kurumlar']].map(([k, l]) => `<button type="button" role="tab" data-t="${k}">${l}</button>`).join('')}</div>
      <div id="t-firms" class="tab-p"><div class="filters">${A.pickerHTML('uf-city', 'İl', 'İl ekle…')}${A.pickerHTML('uf-firms', 'Sonuçta mutlaka görmek istediğiniz firmalar', 'Firma adı yaz, ekle…')}<label class="grow kw"><span>Konu (boş bırakılırsa üniversitenin yayın alanları, patentleri, AB projeleri ve geçmiş ortakları kullanılır)</span><input id="uf-kw" type="search" maxlength="300" placeholder="Örneğin adli bilişim, siber güvenlik"></label>${A.sourceChips('uf-src')}<button type="button" class="primary" id="uf-go">Firma bul</button></div><div id="uf-results"></div></div>
      <div id="t-staff" class="tab-p" hidden></div>
      <div id="t-past" class="tab-p" hidden>${u.partners.length ? `<h3>Aynı AB projesinde yer aldığı kuruluşlar</h3><div class="past-list">${u.partners.map(p => { const e = {name: p.name}; return `<div class="past-i">${pic('firm', e, 'md', p.id && 'firm:' + p.id)}<div><strong>${esc(p.name)}</strong><small>${p.projects.slice(0, 3).map(x => link(x.url, `${x.title} ${x.year}`) || esc(x.title)).join(', ')}</small></div>${p.id ? `<button type="button" class="deck solo" data-bridge="${A.hold({a: subject, b: {id: p.id, name: p.name}})}" title="Neden eşleşti?" aria-label="${esc(p.name)} bağının ayrıntısı"><b>${p.count}</b><i></i></button>` : ''}</div>`; }).join('')}</div>` : '<p class="muted">CORDIS kayıtlarında bu üniversitenin Türk kuruluşlarla ortak projesi yok.</p>'}
        ${u.projects.length ? `<h3>AB projeleri</h3><ul class="plain">${u.projects.map(p => `<li><b>${esc(p.year)}</b><span>${link(p.url, p.acronym || p.title)} ${p.acronym ? esc(p.title) : ''}</span></li>`).join('')}</ul>` : ''}</div>`;
    const show = k => { $$('.tabs [data-t]').forEach(b => { b.classList.toggle('on', b.dataset.t === k); b.setAttribute('aria-selected', String(b.dataset.t === k)); }); $$('.tab-p').forEach(p => { p.hidden = p.id !== 't-' + k; }); if (k === 'staff' && !$('#t-staff').firstChild) A.staff($('#t-staff'), u, my); };
    $$('.tabs [data-t]').forEach(b => b.onclick = () => show(b.dataset.t)); show(tab);
    A.picker('uf-city', A.SRC.city); A.picker('uf-firms', A.SRC.firm('uf-city'));
    $('#uf-go').onclick = () => { const kw = $('#uf-kw').value.trim(); A.suggestFirms(`/api/universities/${u.id}/firms?sources=${A.pickedSources('uf-src')}&city=${A.pickIds('uf-city')}&firms=${A.pickIds('uf-firms')}&q=${en(kw)}`, subject, '#uf-results', kw ? kw.split(',').map(x => x.trim()) : u.topics.slice(0, 6).map(t => t.name)); };
    $('#uf-kw').onkeydown = e => { if (e.key === 'Enter') $('#uf-go').click(); };
    $('#up-btn').onclick = async () => { A.toast('info', 'EPO', 'Patentler alınıyor…', 2000); try { A.showPatents(u.name, (await api('/api/universities/' + u.id)).patents); } catch (err) { A.toast('error', 'Patentler', err.message); } };
  };
})();

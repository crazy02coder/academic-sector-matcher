'use strict';
/* Search by topic (firms, universities, academics, ready teams) and the drawer that explains a link between two sides. */
(() => {
  const A = window.ASM, Sc = window.SCENES, {esc, $, $$, pic, logo, api, link, chips, empty, hold} = A;
  const n = x => Number(x || 0).toLocaleString('tr'), en = encodeURIComponent, T = {q: '', kind: 'firms'};
  const KINDS = [['firms', 'Firmalar', 'Bu konuda iş yapan firmalar'], ['academics', 'Akademisyenler', 'Bu konuda yayını olan hocalar'], ['universities', 'Üniversiteler', 'Konunun güçlü olduğu üniversiteler'], ['team', 'Hazır ekip', 'Firma, hoca ve üniversite birlikte']];
  const side = p => p.saved_id || /^[0-9a-f]{12}([0-9a-f]{12})?$/.test(p.id || '') ? {kind: 'academic', id: p.saved_id || p.id, name: p.name, institution: p.institution, photo: p.photo} : {kind: 'author', id: p.openalex || 'pat:' + p.name, name: p.name, institution: p.institution};
  const works = (list, k = 2) => list?.length ? `<ul class="works">${list.slice(0, k).map(w => `<li>${link(w.url, w.title) || esc(w.title)} <span class="muted">${esc(w.year || '')}</span></li>`).join('')}</ul>` : '';

  A.screens.topic = (o = {}) => {
    const my = A.now(), root = $('#content'); if (o.q !== undefined) T.q = o.q;
    root.innerHTML = `<div class="topic"><header class="cat-head"><div><h1>Konudan ara</h1><p>Teknolojiyi, sorunu ya da çalışma alanını yazın. Birden çok konuyu virgülle ayırın.</p></div></header>
      <form id="tp-form"><div class="tp-box"><label class="sr" for="tp-q">Konu</label><input id="tp-q" type="search" maxlength="600" placeholder="Örneğin batarya yönetim sistemi" value="${esc(T.q)}"><button class="primary" type="submit">Ara</button></div>
      <div class="tp-kinds" role="group" aria-label="Ne aranacak">${KINDS.map(([k, l, s]) => `<button type="button" data-k="${k}"><strong>${l}</strong><span>${s}</span></button>`).join('')}</div>
      <div class="tp-where">${A.pickerHTML('tp-city', 'İl (boşsa bütün Türkiye)', 'İl ekle…')}<div id="tp-uni-w">${A.pickerHTML('tp-uni', 'Belirli bir üniversiteden', 'Üniversite adı yaz, ekle…')}</div></div></form><div id="tp-out"></div></div>`;
    A.picker('tp-city', A.SRC.city); A.picker('tp-uni', A.SRC.uni('tp-city'));
    const mark = () => { $$('.tp-kinds button').forEach(b => { b.classList.toggle('on', b.dataset.k === T.kind); b.setAttribute('aria-pressed', String(b.dataset.k === T.kind)); }); $('#tp-uni-w').hidden = !['academics', 'team'].includes(T.kind); };
    let call = 0;
    const run = async () => {
      T.q = $('#tp-q').value.trim(); const out = $('#tp-out'), me = ++call; if (A.foldTr(T.q).length < 3) { $('#tp-q').focus(); return; }
      const words = T.q.length < 70 ? T.q.split(',').map(x => x.trim()).filter(Boolean) : [], kind = T.kind; let gx = null;
      const url = `/api/topic/${kind}?q=${en(T.q)}&cities=${A.pickIds('tp-city')}${['academics', 'team'].includes(kind) ? `&unis=${A.pickIds('tp-uni')}` : ''}`;
      if (kind === 'firms' && !Sc.calm()) { out.innerHTML = '<div class="gx"></div>'; gx = A.gxStart(out.firstChild, words.slice(0, 8), 'KONU'); }
      else if (kind === 'team') Sc.trio(out, 'Ekip kuruluyor', 'Firmalar, akademisyenler ve üniversiteler aynı konu üzerinden birleştiriliyor');
      else if (kind === 'academics') Sc.people(out, 'Akademisyenler aranıyor', 'Konuda yayını olanlar ve profili incelenmiş hocalar okunuyor', words);
      else Sc.prism(out, 'Konu ayrıştırılıyor', 'Üniversitelerin yayınları ve patentleri bu konuya göre okunuyor');
      try {
        const [d] = await Promise.all([api(url), A.sleep(Sc.calm() ? 0 : 1600)]); const ok = () => A.live(my) && me === call; if (!ok()) { gx?.stop(); return; }
        if (gx) { const spots = A.tally(d.items).cities.filter(c => A.TR_XY[c.city]).slice(0, 8).map(c => ({...c, lat: A.TR_XY[c.city][0], lon: A.TR_XY[c.city][1]})); if (spots.length) await gx.lock(spots, `<b>${n(d.total)}</b> FİRMA`, []); gx.stop(); if (!ok()) return; }
        draw(out, d, kind);
      } catch (err) { gx?.stop(); if (A.live(my) && me === call) out.innerHTML = empty('!', 'Arama tamamlanamadı', esc(err.message)); }
    };
    $('#tp-form').onsubmit = e => { e.preventDefault(); run(); };
    $$('.tp-kinds button').forEach(b => b.onclick = () => { T.kind = b.dataset.k; mark(); if ($('#tp-q').value.trim()) run(); }); mark(); if (o.q) run();
  };
  function draw(out, d, kind) {
    const notes = [d.note, ...(d.notes || [])].filter(Boolean), terms = (d.terms || []).map(t => t.tr), other = (k, l) => `<button type="button" class="btn" data-k2="${k}">${l}</button>`;
    const head = (count, what) => `<div class="result-meta"><span><b>${n(count)}</b> ${what}</span><span class="terms">${chips(terms, 'ghost')}</span></div>${notes.map(x => `<p class="near-note">${esc(x)}</p>`).join('')}`;
    const none = (t, s) => empty('∅', t, s) + `<div class="tp-next">${[['firms', 'Firmalarda ara'], ['academics', 'Akademisyenlerde ara'], ['universities', 'Üniversitelerde ara']].filter(x => x[0] !== kind).map(x => other(...x)).join('')}</div>`;
    if (kind === 'firms') out.innerHTML = d.items.length ? head(d.total, 'firma') + `<div class="cards">${d.items.map(f => `<article class="card">${pic('firm', f, 'md', 'firm:' + f.id)}<div class="card-main"><h4><button type="button" class="name-btn" data-go="firm:${f.id}">${esc(f.name)}</button></h4><p class="meta">${esc([...f.cities.slice(0, 2), f.sectors?.[0]].filter(Boolean).join(', '))}</p><div class="badges">${(f.sources || []).map(s => `<span class="badge">${esc(s)}</span>`).join('')}${f.partial ? '<span class="badge">Konunun bir bölümü</span>' : ''}</div>${f.why || f.summary ? `<p class="summary">${esc((f.why || f.summary).slice(0, 240))}</p>` : ''}<div class="chips">${chips((f.matched || []).slice(0, 6), 'hit')}</div></div></article>`).join('')}</div>` : head(0, 'firma') + none('Bu konuda çalışan firma çıkmadı', 'Havuzdaki firmaların tanıtımlarında bu konu geçmiyor. Konuyu daha genel yazın ya da aynı konuyu başka tarafta arayın.');
    else if (kind === 'universities') out.innerHTML = d.items.length ? head(d.total, 'üniversite') + `<div class="cards">${d.items.map(u => `<article class="card">${pic('university', u, 'md', 'uni:' + u.id)}<div class="card-main"><h4><button type="button" class="name-btn" data-go="uni:${u.id}">${esc(u.name)}</button></h4><p class="meta">${esc(u.city)}, ${esc(u.kind || '')}</p><div class="badges">${u.publications ? `<span class="badge">${n(u.publications)} konu yayını</span>` : ''}${(u.patents || []).length ? `<span class="badge teal">${u.patents.length} ilgili patent</span>` : ''}</div>${works(u.works)}${works(u.patents, 1)}</div></article>`).join('')}</div>` : head(0, 'üniversite') + none('Üniversite çıkmadı', 'İl seçimini kaldırın ya da konuyu daha genel yazın.');
    else if (kind === 'academics') {
      const card = p => `<article class="card">${pic('person', p, 'md', A.goPerson(p))}<div class="card-main"><h4><button type="button" class="name-btn" data-go="${A.goPerson(p)}">${esc(p.name)}</button></h4><p class="meta">${esc([p.title, p.institution].filter(Boolean).join(', '))}</p>${p.saved_id ? '<div class="badges"><span class="badge teal">Profili hazır</span></div>' : ''}<div class="chips">${chips((p.matched || []).slice(0, 6), 'hit')}</div>${works(p.works || p.topic, 3)}</div></article>`;
      out.innerHTML = d.items.length || d.saved.length ? head(d.total, 'akademisyen') + (d.saved.length ? `<h3 class="grp">Profili incelenmiş hocalar</h3><div class="cards">${d.saved.map(card).join('')}</div>` : '') + (d.items.length ? `<h3 class="grp">Yayınlardan bulunan hocalar</h3><div class="cards">${d.items.map(card).join('')}</div>` : '') : head(0, 'akademisyen') + none('Akademisyen çıkmadı', 'İl ya da üniversite seçimini kaldırın; konuyu daha genel yazmak da işe yarar.');
    } else out.innerHTML = d.items.length ? head(d.items.length, 'ekip önerisi') + `<div class="teams">${d.items.map(team).join('')}</div>` : head(0, 'ekip') + none('Ekip kurulamadı', `Bu konuda ${n(d.counts?.firms)} firma, ${n(d.counts?.people)} akademisyen ve ${n(d.counts?.universities)} üniversite bulundu; üçü bir araya gelmedi. Tarafları ayrı ayrı görebilirsiniz.`);
    $$('[data-k2]', out).forEach(b => b.onclick = () => $(`.tp-kinds [data-k="${b.dataset.k2}"]`).click());
  }
  const team = t => { const {firm: f, person: p, university: u} = t; return `<article class="team"><div class="team-row">
      <div class="team-m firm">${pic('firm', f, 'lg', 'firm:' + f.id)}<strong>${esc(f.name)}</strong><small>${esc((f.cities || []).slice(0, 2).join(', '))}</small></div>
      <button type="button" class="deck solo" data-bridge="${hold({a: side(p), b: f})}" aria-label="${esc(p.name)} ve ${esc(f.name)}: neden eşleşti?"><b>Neden?</b><i></i></button>
      <div class="team-m man2">${pic('person', p, 'lg', A.goPerson(p))}<strong>${esc(p.name)}</strong><small>${esc(p.title || 'Akademisyen')}</small></div><span class="team-tie" aria-hidden="true"></span>
      <div class="team-m uni">${pic('university', u, 'lg', 'uni:' + u.id)}<strong>${esc(u.name)}</strong><small>${esc([u.city, u.publications ? `${n(u.publications)} konu yayını` : ''].filter(Boolean).join(', '))}</small></div></div>
    <div class="chips">${chips([...new Set([...(f.matched || []), ...(p.matched || [])])].slice(0, 8), 'hit')}</div>${t.ties.length ? `<ul class="ties">${t.ties.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${works(p.works || p.topic, 2)}</article>`; };

  /* ------------------------------------------------------------ the bridge: why they match, then the idea and the first message */
  const group = (title, rows) => rows.length ? `<section class="br-ev"><h3>${title} <b>${rows.length}</b></h3><ul class="plain">${rows.map(x => `<li><b>${esc(x.year || '')}</b><span>${link(x.url, x.title) || `<strong>${esc(x.title)}</strong>`}${x.detail ? `<em>${esc(x.detail)}</em>` : ''}</span></li>`).join('')}</ul></section>` : '';
  A.bridge = async (x, y) => {
    const [a, f] = x.kind === 'firm' || !x.kind ? [y, x] : [x, y], kind = a.kind;
    if (String(a.id).startsWith('pat:')) { A.measure({kind, id: a.id, name: a.name, institution: a.institution}, {kind: 'firm', id: f.id, name: f.name}, null, null, {kind: 'firm', ...f}); return; }
    const isUni = kind === 'university', body = {a: {kind, id: String(a.id), name: a.name || '', institution: a.institution || ''}, firm: f.id};
    A.openDrawer('Neden eşleşti?', `${a.name} ve ${f.name}`, '<div class="br"></div>'); const root = $('#drawer .br'), here = () => root.isConnected;
    const head = (w, done) => `<div class="br-top">${Sc.bridge(done)}<div class="br-ends"><div>${pic(isUni ? 'university' : 'person', {name: a.name, photo: a.photo, logo: w ? isUni && w.a.logo : a.logo}, 'lg', isUni ? 'uni:' + a.id : kind === 'academic' ? 'person:' + a.id : '')}<strong>${esc(a.name)}</strong><small>${esc(isUni ? '' : w?.a.institution || a.institution || '')}</small></div><div>${pic('firm', {name: f.name, website: w?.firm.website || f.website, logo: w?.firm.logo || f.logo}, 'lg', 'firm:' + f.id)}<strong>${esc(f.name)}</strong></div></div></div>`;
    root.innerHTML = head(null, false) + '<p class="br-state" role="status">Ortak yayın, patent ve projeler aranıyor</p>';
    let w; try { w = await api('/api/bridge/why', body); } catch (err) { if (here()) root.innerHTML = head(null, true) + empty('!', 'Kanıtlar okunamadı', esc(err.message)); return; }
    if (!here()) return;
    const none = !w.publications.length && !w.patents.length && !w.projects.length && !w.themes.length;
    root.innerHTML = head(w, true) + `<p class="br-state done">${esc(w.strength)}</p><div class="br-ai" id="br-ai"></div>${group('Ortak yayınlar', w.publications)}${group('Ortak patentler', w.patents)}${group('Ortak projeler', w.projects)}
      ${w.themes.length ? `<section class="br-ev"><h3>Aynı konular</h3>${w.themes.map(t => `<div class="br-theme"><strong>${esc(t.topic)}</strong><small>${t.count} çalışmasında geçiyor</small><ul class="plain">${t.items.map(z => `<li><b>${esc(z.year || '')}</b><span>${link(z.url, z.title) || esc(z.title)}</span></li>`).join('')}</ul>${t.firm ? `<blockquote><small>Firmanın tanıtımında</small>${esc(t.firm)}</blockquote>` : ''}</div>`).join('')}</section>` : ''}
      ${none ? '<p class="muted">İki tarafın kayıtlarında ortak bir iz bulunamadı. Bu, birlikte çalışamayacakları anlamına gelmez; elimizdeki kayıtlarda kanıt yok demektir.</p>' : ''}<button type="button" class="btn" id="br-measure">Ayrıntılı benzerlik ölçümü</button>`;
    $('#br-measure').onclick = () => { const s = {kind, id: a.id, name: a.name, institution: a.institution || ''}; A.closeDrawer(); A.measure(s, {kind: 'firm', id: f.id, name: f.name}, null, null, {kind: 'firm', name: f.name, website: w.firm.website, logo: w.firm.logo}); };
    if (none) return;
    const ai = async refresh => {
      const box = $('#br-ai'); box.innerHTML = '<div class="br-wait"><i></i><i></i><i></i><span>Kanıtlardan yorum, proje fikri ve görüşme metni yazılıyor</span></div>';
      let d; try { d = await api('/api/bridge/draft', {...body, refresh}); } catch (err) { d = {engine: 'none', note: err.message}; } if (!here()) return;
      if (d.engine === 'none') { box.innerHTML = `<p class="near-note">${esc(d.note)}</p>`; return; }
      const i = d.idea || {};
      box.innerHTML = `<p class="br-com">${esc(d.comment)}</p><section class="br-idea"><h3>${esc(i.title)}</h3><dl><dt>Sorun</dt><dd>${esc(i.problem)}</dd><dt>Yaklaşım</dt><dd>${esc(i.approach)}</dd><dt>Akademik taraf</dt><dd>${esc(i.academic_role)}</dd><dt>Firma</dt><dd>${esc(i.firm_role)}</dd>${d.risk ? `<dt>Dikkat</dt><dd>${esc(d.risk)}</dd>` : ''}</dl>${(i.steps || []).length ? `<ol>${i.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}${(i.evidence || []).length ? `<p class="hint">Dayandığı kayıtlar: ${i.evidence.map(e => `${link(e.url, e.title) || esc(e.title)}${e.year ? ` (${esc(e.year)})` : ''}`).join('; ')}</p>` : ''}</section>
        <section class="mail"><h3>İlk görüşme metni taslağı</h3><label>Konu<input id="ml-s" value="${esc(d.subject)}"></label><label>Metin<textarea id="ml-t" rows="10">${esc(d.message)}</textarea></label><div><button type="button" class="primary" id="ml-c">Metni kopyala</button><button type="button" class="btn" id="ml-r">Yeniden yaz</button></div></section><p class="hint">Yapay zekâ taslağıdır; göndermeden önce okuyun. Site kimseye ileti göndermez.</p>`;
      $('#ml-c').onclick = async () => { try { await navigator.clipboard.writeText(`${$('#ml-s').value}\n\n${$('#ml-t').value}`); A.toast('success', 'Metin kopyalandı'); } catch { $('#ml-t').select(); A.toast('info', 'Kopyalanamadı', 'Metin seçildi; Cmd+C ile kopyalayın.'); } };
      $('#ml-r').onclick = () => ai(true);
    };
    ai(false);
  };
})();

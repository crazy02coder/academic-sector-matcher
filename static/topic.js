'use strict';
/* Search by topic (firms, universities, academics, ready teams) and the drawer that explains a link between two sides. */
(() => {
  const A = window.ASM, Sc = window.SCENES, {esc, $, $$, pic, logo, api, link, chips, empty, hold} = A;
  const n = x => Number(x || 0).toLocaleString('tr'), en = encodeURIComponent, T = {q: '', kind: 'firms'};
  const KINDS = [['firms', 'Firmalar', 'Doğrudan ve yakın alanda çalışanlar'], ['academics', 'Akademisyenler', 'Bu konuda yayını olan hocalar'], ['universities', 'Üniversiteler', 'Konunun güçlü olduğu üniversiteler'], ['team', 'Hazır ekip', 'Firma, hoca ve üniversite birlikte']];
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
    const run = async (exact = 0) => {
      T.q = $('#tp-q').value.trim(); const out = $('#tp-out'), me = ++call; if (A.foldTr(T.q).length < 3) { $('#tp-q').focus(); return; }
      const words = T.q.length < 70 ? T.q.split(',').map(x => x.trim()).filter(Boolean) : [], kind = T.kind, base = `q=${en(T.q)}&exact=${exact}`, ok = () => A.live(my) && me === call; let gx = null;
      const where = `&cities=${A.pickIds('tp-city')}${['academics', 'team'].includes(kind) ? `&unis=${A.pickIds('tp-uni')}` : ''}`, main = read(kind, base + where);
      const more = {calls: read('calls', base), ...(kind === 'firms' ? {teydeb: read('teydeb', base), web: read('web', base)} : kind === 'academics' ? {ardeb: read('ardeb', base)} : {})};
      Object.values(more).forEach(p => p.catch(() => {}));
      if (kind === 'firms' && !Sc.calm()) { out.innerHTML = '<div class="gx"></div>'; gx = A.gxStart(out.firstChild, words.slice(0, 8), 'KONU'); }
      else if (kind === 'team') { Sc.trio(out, 'Ekip kuruluyor', 'Konu çözümleniyor'); Sc.tell(out, ['Konu çözümleniyor', 'Firmaların işi ve TÜBİTAK projeleri okunuyor', 'Hocaların yayınları okunuyor', 'Üniversitelerin gücü ölçülüyor', 'Üçlüler geçmiş bağlarına göre sıralanıyor']); }
      else if (kind === 'academics') { Sc.people(out, 'Akademisyenler aranıyor', 'Konu çözümleniyor', words); Sc.tell(out, ['Konu çözümleniyor', 'Başlığında bu konu geçen yayınlar okunuyor', 'Yakın konulardaki yayınlar okunuyor', 'Yazarlar üniversiteleriyle eşleştiriliyor']); }
      else { Sc.unis(out, 'Üniversiteler ölçülüyor', 'Konu çözümleniyor'); Sc.tell(out, ['Konu çözümleniyor', 'Üniversitelerin konu yayınları sayılıyor', 'Patentler konuya göre taranıyor', 'Örnek yayınlar getiriliyor']); }
      try {
        const d = await A.staged(main, out, kind === 'firms' ? 3400 : 4400); if (!ok()) { gx?.stop(); return; }
        if (gx) { const spots = A.tally(d.items).cities.filter(c => A.TR_XY[c.city]).slice(0, 8).map(c => ({...c, lat: A.TR_XY[c.city][0], lon: A.TR_XY[c.city][1]})); if (spots.length) await gx.lock(spots, `<b>${n(d.total)}</b> FİRMA`, []); gx.stop(); if (!ok()) return; }
        draw(out, d, kind, more, ok, run);
      } catch (err) { gx?.stop(); if (ok()) out.innerHTML = empty('!', 'Arama tamamlanamadı', esc(err.message)) + '<div class="tp-next"><button type="button" class="btn" data-again>Yeniden dene</button></div>'; const b = $('[data-again]', out); if (b) b.onclick = () => run(exact); }
    };
    $('#tp-form').onsubmit = e => { e.preventDefault(); run(); };
    $$('.tp-kinds button').forEach(b => b.onclick = () => { T.kind = b.dataset.k; mark(); if ($('#tp-q').value.trim()) run(); }); if (o.kind) T.kind = o.kind; mark(); if (o.q) run();
  };
  /* The same question is asked once: switching between firms and academics keeps what was already read. */
  const SEEN = new Map();
  const read = (kind, qs) => { const k = kind + '?' + qs; if (!SEEN.has(k)) { if (SEEN.size > 60) SEEN.clear(); const p = api('/api/topic/' + k); SEEN.set(k, p); p.catch(() => SEEN.delete(k)); } return SEEN.get(k); };

  /** The topic as a small map: the typed words in the middle, the same things around it, the neighbouring fields outside. */
  function conceptMap(d) {
    const mid = (d.terms || []).map(t => t.tr).slice(0, 3), ring = (rows, rx, ry, turn, cls) => rows.map((t, i, a) => { const g = turn + i * 2 * Math.PI / a.length; return {tr: t.tr, x: 50 + Math.cos(g) * rx, y: 50 + Math.sin(g) * ry, cls, i}; });
    const N = [...ring((d.same || []).slice(0, 4), 25, 25, -.9, 'same'), ...ring((d.near || []).slice(0, 8), 40, 41, -1.35, 'near')];
    return `<div class="cm"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${N.map(p => `<line class="${p.cls}" pathLength="1" x1="50" y1="50" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" style="--d:${300 + p.i * 90}ms"/>`).join('')}</svg><strong>${esc(mid.join(', '))}</strong>${N.map(p => `<button type="button" class="${p.cls}" data-topic="${esc(p.tr)}" style="left:${p.x.toFixed(1)}%;top:${p.y.toFixed(1)}%;--d:${400 + p.i * 90}ms" title="Bu konuyu ara">${esc(p.tr)}</button>`).join('')}</div>`;
  }
  const act = (...b) => `<div class="acts">${b.join('')}</div>`, tag = f => (f.cities || [])[0] || '';
  const uniOf = p => p.logo ? `<span class="with">${logo('university', {name: p.institution, logo: p.logo}, 'xs')}</span>` : '';

  function draw(out, d, kind, more, ok, run) {
    const topic = (d.terms || []).map(t => t.tr).join(', '), notes = [d.note, ...(d.notes || [])].filter(Boolean), c = d.counts || {};
    const NUM = {firms: [['direct', c.direct || 0, 'doğrudan çalışan firma'], ['near', c.near || 0, 'yakın alanda firma'], ['proj', null, 'TÜBİTAK sanayi projesi'], ['calls', null, 'ilgili açık çağrı']],
      academics: [['people', d.total, 'akademisyen'], ['unis', new Set((d.items || []).map(p => p.uni_id).filter(Boolean)).size, 'üniversite'], ['proj', null, 'TÜBİTAK akademik projesi'], ['calls', null, 'ilgili açık çağrı']],
      universities: [['unis', d.total, 'üniversite'], ['pub', (d.items || []).reduce((a, u) => a + (u.publications || 0), 0), 'konu yayını'], ['pat', (d.items || []).reduce((a, u) => a + (u.patent_hits || 0), 0), 'ilgili patent'], ['calls', null, 'ilgili açık çağrı']],
      team: [['team', (d.items || []).length, 'hazır ekip'], ['firms', c.firms || 0, 'taranan firma'], ['people', c.people || 0, 'taranan akademisyen'], ['calls', null, 'ilgili açık çağrı']]}[kind];
    out.innerHTML = `${(d.fixed || []).length ? `<p class="spell">${d.fixed.map(x => `“${esc(x.from)}” yerine <b>“${esc(x.to)}”</b> arandı.`).join(' ')} <button type="button" class="link-btn" data-exact>Yazdığım gibi ara</button></p>` : ''}
      <section class="ov">${conceptMap(d)}<div class="ov-side"><h2>${esc(topic)}</h2><p>${(d.near || []).length ? 'Haritadaki bir alana basın, arama o alana kayar.' : 'Konu, firma ve yayın kayıtlarında arandı.'}</p><div class="ov-nums">${NUM.map(([k, v, l]) => `<div data-num="${k}"><b ${v === null ? 'class="wait"' : `data-n="${v}"`}></b><span>${l}</span></div>`).join('')}</div>
        <div class="ov-next">${[['firms', 'Firma bul'], ['academics', 'Hoca bul'], ['team', 'Hazır ekip kur']].filter(x => x[0] !== kind).map(([k, l]) => `<button type="button" data-k2="${k}">${l}</button>`).join('')}</div></div></section>
      ${notes.map(x => `<p class="near-note">${esc(x)}</p>`).join('')}<div id="tp-main"></div><section class="tp-sec" id="tp-calls"></section>`;
    A.count(out); const box = $('#tp-main', out), set = (k, v) => { const b = $(`[data-num="${k}"] b`, out); if (!b) return; b.classList.remove('wait'); if (v === null) b.textContent = '—'; else { b.dataset.n = v; A.count(out); } };
    if (kind === 'firms') firmsView(box, d, more, topic, ok, set); else if (kind === 'academics') peopleView(box, d, more, topic, ok, set); else if (kind === 'universities') unisView(box, d, topic);
    else { box.innerHTML = d.items.length ? `<h3 class="grp">Önerilen ekipler</h3><div class="teams">${d.items.map(team).join('')}</div>` : empty('∅', 'Ekip kurulamadı', `${n(c.firms)} firma ve ${n(c.people)} akademisyen bulundu ama bir araya gelmedi. Yukarıdan tarafları ayrı ayrı açın.`); }
    callsView($('#tp-calls', out), more.calls, ok, set);
    $$('[data-k2]', out).forEach(b => b.onclick = () => $(`.tp-kinds [data-k="${b.dataset.k2}"]`).click());
    $$('[data-topic]', out).forEach(b => b.onclick = () => { $('#tp-q').value = b.dataset.topic; run(); window.scrollTo({top: 0, behavior: Sc.calm() ? 'auto' : 'smooth'}); });
    const ex = $('[data-exact]', out); if (ex) ex.onclick = () => run(1);
  }

  /* ------------------------------------------------------------ firms: proven, direct, near, outside our list */
  const firmHTML = (f, topic, i = 0, body = '') => `<article class="card" data-city="${esc(tag(f))}" style="--d:${Math.min(i, 12) * 45}ms">${pic('firm', f, 'md', f.id && 'firm:' + f.id)}<div class="card-main"><h4>${f.id ? `<button type="button" class="name-btn" data-go="firm:${f.id}">${esc(f.name)}</button>` : esc(f.name)}</h4><p class="meta">${esc([...(f.cities || []).slice(0, 2), f.sectors?.[0]].filter(Boolean).join(', '))}</p>
      ${(f.sources || []).length ? `<div class="badges">${f.sources.map(s => `<span class="badge">${esc(s)}</span>`).join('')}</div>` : ''}${body || `${f.why || f.summary ? `<p class="summary">${esc((f.why || f.summary).slice(0, 220))}</p>` : ''}<div class="chips">${chips((f.matched || []).slice(0, 6), 'hit')}</div>`}
      ${act(f.id ? A.nextBtn({kind: 'firm', id: f.id, goal: 'academic', q: topic}, 'Bu konuda hoca bul', true) : A.nextBtn({mode: 'firmadd', opts: {prefill: {name: f.name, city: tag(f)}}}, 'Listeye ekle ve eşleştir', true), f.id ? A.nextBtn({kind: 'firm', id: f.id}, 'Firma dosyası') : '')}</div></article>`;
  const sec = (id, title, text, items, count) => `<section class="tp-sec" id="${id}"><header><h3>${title}</h3>${count === undefined ? '' : `<span class="count">${n(count)}</span>`}<p>${text}</p></header>${items}</section>`;
  const grid = (list, k = 12) => `<div class="cards">${list.map((x, i) => i < k ? x : x.replace('<article class="card"', '<article hidden class="card"')).join('')}</div>${list.length > k ? `<button type="button" class="btn more-b">${n(list.length - k)} tane daha göster</button>` : ''}`;
  const openMore = root => $$('.more-b', root).forEach(b => b.onclick = () => { $$('.card[hidden]', b.previousElementSibling).forEach(x => { x.hidden = false; }); b.remove(); });
  const mini = text => `<div class="mini"><span class="mini-bar"><i></i><i></i><i></i><i></i><i></i></span><span>${text}</span></div>`;
  function firmsView(box, d, more, topic, ok, set) {
    const by = k => d.items.filter(f => f.kind === k), direct = by('direct'), near = by('near'), sector = by('sector'), c = d.counts || {};
    box.innerHTML = `${(d.cities || []).length > 1 ? `<div class="city-f" role="group" aria-label="Sonuçları ile göre süz"><button type="button" class="on" data-c="">Bütün iller</button>${d.cities.map(([x, k]) => `<button type="button" data-c="${esc(x)}">${esc(x)}<b>${k}</b></button>`).join('')}</div>` : ''}
      ${sec('tp-proof', 'TÜBİTAK projesiyle kanıtlı firmalar', 'Bu konuda TEYDEB destekli sanayi projesi tamamlamış firmalar.', mini('TÜBİTAK proje kayıtları okunuyor, 20 saniye kadar sürebilir'))}
      ${direct.length ? sec('tp-direct', 'Doğrudan bu konuda çalışanlar', 'Konu, firmanın kendi tanıtımında ya da projesinde geçiyor.', grid(direct.map((f, i) => firmHTML(f, topic, i))), c.direct) : ''}
      ${near.length ? sec('tp-near', 'Yakın alanda çalışanlar', 'Konuyu ürününde ya da üretiminde kullanması beklenen firmalar. Etiketler hangi yakın alandan geldiğini gösterir.', grid(near.map((f, i) => firmHTML(f, topic, i)), 9), c.near) : ''}
      ${sec('tp-web', 'Listemizde olmayan firmalar', 'Web\'de ve LinkedIn şirket sayfalarında bu konuyla bulunanlar. Henüz doğrulanmadı; eklerseniz eşleştirmeye girer.', mini('Şirket sayfaları aranıyor'))}
      ${sector.length ? `<details class="focus-fold"><summary>Yalnız sektörü yakın olan ${n(c.sector)} firma</summary>${grid(sector.map((f, i) => firmHTML(f, topic, i)))}</details>` : ''}`;
    openMore(box);
    const filter = () => { const v = $('.city-f .on', box)?.dataset.c || ''; $$('.card[data-city]', box).forEach(x => x.classList.toggle('off', !!v && !!x.dataset.city && x.dataset.city !== v)); };
    $$('.city-f button', box).forEach(b => b.onclick = () => { $$('.city-f button', box).forEach(x => x.classList.toggle('on', x === b)); $$('.more-b', box).forEach(x => x.click()); filter(); });
    const late = async (id, p, fill, fail) => { const el = $('#' + id, box); try { const x = await p; if (!ok()) return; fill(el, x); openMore(el); filter(); } catch (err) { if (ok()) { fail?.(); const m = $('.mini', el); if (m) m.outerHTML = `<p class="hint">${esc(err.message)}</p>`; } } };
    late('tp-proof', more.teydeb, (el, x) => {
      set('proj', x.projects);
      if (!x.items.length) { el.outerHTML = `<p class="hint">TÜBİTAK sanayi projelerinde “${esc((x.asked || []).join(', '))}” başlıklı kayıt yok.</p>`; return; }
      const max = Math.max(1, ...x.years.map(y => y[1]));
      el.innerHTML = `<header><h3>TÜBİTAK projesiyle kanıtlı firmalar</h3><span class="count">${n(x.firms)}</span><p>${n(x.projects)} tamamlanmış sanayi projesi, aranan: ${esc(x.asked.join(', '))}. Listemizde olmayanları tek düğmeyle ekleyebilirsiniz.</p>${x.years.length > 2 ? `<div class="spark" aria-hidden="true">${x.years.map(([y, k]) => `<i style="--h:${(100 * k / max).toFixed(0)}%" title="${y}: ${k} proje"></i>`).join('')}<span>${x.years[0][0]}</span><span>${x.years.at(-1)[0]}</span></div>` : ''}</header>${grid(x.items.map((f, i) => firmHTML(f, topic, i, `<ul class="works proof">${f.projects.slice(0, 3).map(p => `<li>${esc(p.title.toLocaleLowerCase('tr').replace(/^./, m => m.toLocaleUpperCase('tr')))} <span class="muted">${esc(p.year || '')}</span></li>`).join('')}</ul>${f.count > 3 ? `<p class="muted small">ve ${f.count - 3} proje daha</p>` : ''}`)))}`;
    }, () => set('proj', null));
    late('tp-web', more.web, (el, x) => {
      const list = x.items.filter(w => !w.id); if (!list.length) { el.remove(); return; }
      $('.mini', el).outerHTML = grid(list.map((w, i) => `<article class="card" style="--d:${Math.min(i, 12) * 45}ms">${logo('firm', {name: w.name, website: w.website}, 'md')}<div class="card-main"><h4>${esc(w.name)}</h4><div class="badges"><span class="badge">${w.linkedin ? 'LinkedIn şirket sayfası' : 'Kendi sitesi'}</span></div><p class="summary">${esc(w.text)}</p>${act(A.nextBtn({mode: 'firmadd', opts: {prefill: {name: w.name.replace(/\.(com|net|org)(\.tr)?$/, ''), city: '', website: w.website}, auto: true}}, 'Listeye ekle ve eşleştir', true), link(w.url, 'Sayfayı aç'))}</div></article>`), 9);
    });
  }

  /* ------------------------------------------------------------ academics and universities */
  const personHTML = (p, topic, i) => { const w = p.works || p.topic || []; return `<article class="card" style="--d:${Math.min(i, 12) * 45}ms"><span class="duo">${pic('person', p, 'md', A.goPerson(p))}${uniOf(p)}</span><div class="card-main"><h4><button type="button" class="name-btn" data-go="${A.goPerson(p)}">${esc(p.name)}</button></h4><p class="meta">${esc([p.title, p.institution].filter(Boolean).join(', '))}</p>
      <div class="badges">${p.saved_id || p.works && p.papers !== undefined ? '<span class="badge teal">Profili hazır</span>' : ''}<span class="badge">${n(w.length)} konu yayını</span></div>${(p.matched || []).length ? `<div class="chips">${chips(p.matched.slice(0, 5), 'hit')}</div>` : '<p class="muted small">Konu yayının özetinde geçiyor.</p>'}${works(w, 2)}
      ${act(A.goPerson(p).startsWith('person:') ? A.nextBtn({kind: 'person', id: A.goPerson(p).slice(7), name: p.name, q: topic}, 'Bu konuda firma bul', true) : `<button type="button" class="nx main" data-go="${A.goPerson(p)}">Profilini aç ve firma bul</button>`)}</div></article>`; };
  function peopleView(box, d, more, topic, ok, set) {
    const direct = d.items.filter(p => p.kind !== 'near'), near = d.items.filter(p => p.kind === 'near'), P = (l, off = 0) => grid(l.map((p, i) => personHTML(p, topic, i + off)), 18);
    box.innerHTML = d.items.length || d.saved.length ? `${d.saved.length ? sec('', 'Profili incelenmiş hocalar', 'Bütün yayın, proje ve patentleri elimizde.', P(d.saved), d.saved.length) : ''}${direct.length ? sec('', 'Bu konuda yayını olan hocalar', 'Konu, yayının başlığında ya da özetinde geçiyor.', P(direct), direct.length) : ''}${near.length ? sec('', 'Yakın konuda çalışan hocalar', 'Etiketler hangi yakın alandan geldiğini gösterir.', P(near), near.length) : ''}` : empty('∅', 'Akademisyen çıkmadı', 'İl ya da üniversite seçimini kaldırın; konuyu daha genel yazmak da işe yarar.');
    box.insertAdjacentHTML('beforeend', sec('tp-ardeb', 'TÜBİTAK akademik projeleri', 'Bu konuda desteklenmiş projeler ve ekipleri.', mini('TR Dizin proje kayıtları okunuyor'))); openMore(box);
    more.ardeb.then(x => { if (!ok()) return; set('proj', x.items.length); const el = $('#tp-ardeb', box); if (!x.items.length) { el.remove(); return; } $('.mini', el).outerHTML = `<ul class="plain">${x.items.slice(0, 30).map(p => `<li><b>${esc(p.year || '')}</b><span>${link(p.url, p.title) || esc(p.title)}<em>${esc((p.team || []).map(t => typeof t === 'string' ? t : [t.name, t.institution].filter(Boolean).join(', ')).slice(0, 3).join('; '))}</em></span></li>`).join('')}</ul>`; }).catch(err => { if (ok()) { set('proj', null); const m = $('#tp-ardeb .mini', box); if (m) m.outerHTML = `<p class="hint">${esc(err.message)}</p>`; } });
  }
  function unisView(box, d, topic) {
    const max = Math.max(1, ...d.items.map(u => u.publications || 0));
    box.innerHTML = d.items.length ? sec('', 'Bu konuda en güçlü üniversiteler', 'Son 8 yılın konu yayınları ve patentleri.', grid(d.items.map((u, i) => `<article class="card" style="--d:${Math.min(i, 12) * 45}ms">${pic('university', u, 'md', 'uni:' + u.id)}<div class="card-main"><h4><button type="button" class="name-btn" data-go="uni:${u.id}">${esc(u.name)}</button></h4><p class="meta">${esc(u.city)}, ${esc(u.kind || '')}</p><span class="vol"><i style="--w:${(100 * Math.sqrt((u.publications || 0) / max)).toFixed(1)}%"></i></span><div class="badges">${u.publications ? `<span class="badge">${n(u.publications)} konu yayını</span>` : ''}${u.patent_hits ? `<span class="badge teal">${n(u.patent_hits)} ilgili patent</span>` : ''}</div>${works(u.works)}${works(u.patents, 1)}${act(A.nextBtn({kind: 'uni', id: u.id, q: topic}, 'Bu konuda firma bul', true), A.nextBtn({kind: 'uni', id: u.id, tab: 'works', q: topic}, 'Yayınlarını gör'))}</div></article>`), 18), d.total) : empty('∅', 'Üniversite çıkmadı', 'İl seçimini kaldırın ya da konuyu daha genel yazın.');
    openMore(box);
  }

  /* ------------------------------------------------------------ open calls */
  A.callCards = (items, extra = () => '') => { const top = Math.max(.01, ...items.map(c => c.score)); return `<div class="calls">${items.map((c, i) => `<article style="--d:${i * 70}ms"><div><small>${esc([c.source, c.code].filter(Boolean).join(', '))}</small><h4>${link(c.url, c.title) || esc(c.title)}</h4><p class="muted">${esc(c.date || 'Tarih duyuruda yazmıyor')}</p><div class="chips">${chips(c.matched, 'hit')}</div>${extra(c)}</div><i class="fit" title="Listedeki en yakın çağrıya göre konu yakınlığı"><b style="--h:${(100 * c.score / top).toFixed(0)}%"></b></i></article>`).join('')}</div>`; };
  async function callsView(el, work, ok, set) {
    el.innerHTML = '<header><h3>Bu konuya uyan açık çağrılar</h3><p>TÜBİTAK, HAMLE ve Horizon Europe duyuruları.</p></header><div class="calls-box"></div>'; const box = $('.calls-box', el);
    let near = false; new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { near = true; o.disconnect(); wake?.(); } }).observe(el); let wake;
    Sc.calls(box, 'Açık çağrılar okunuyor', 'Çağrı metinleri konuyla karşılaştırılıyor'); Sc.tell(box, ['Çağrı metinleri konuyla karşılaştırılıyor', 'Son başvuru tarihleri okunuyor', 'Uyan çağrılar ayrılıyor']);
    try {
      const x = await work; if (!ok()) return; set('calls', x.items.length);
      if (!near && !Sc.calm()) await new Promise(r => { wake = r; }); if (!ok()) return;
      await A.staged(Promise.resolve(x), box, 3400); if (!ok()) return;
      box.innerHTML = x.items.length ? A.callCards(x.items, c => act(A.nextBtn({mode: 'topic', opts: {q: c.matched.slice(0, 3).join(', '), kind: 'team'}}, 'Bu çağrıya ekip kur', true))) : `<p class="hint">${n(x.checked)} açık çağrının içinde bu konu geçmiyor.</p>`;
    } catch (err) { if (ok()) { set('calls', null); box.innerHTML = `<p class="hint">${esc(err.message)}</p>`; } }
  }
  const team = t => { const {firm: f, person: p, university: u} = t; return `<article class="team"><div class="team-row">
      <div class="team-m firm">${pic('firm', f, 'lg', 'firm:' + f.id)}<strong>${esc(f.name)}</strong><small>${esc((f.cities || []).slice(0, 2).join(', '))}</small></div>
      <button type="button" class="deck solo" data-bridge="${hold({a: side(p), b: f})}" aria-label="${esc(p.name)} ve ${esc(f.name)}: neden eşleşti?"><b>Neden?</b><i></i></button>
      <div class="team-m man2">${pic('person', p, 'lg', A.goPerson(p))}<strong>${esc(p.name)}</strong><small>${esc(p.title || 'Akademisyen')}</small></div><span class="team-tie" aria-hidden="true"></span>
      <div class="team-m uni">${pic('university', u, 'lg', 'uni:' + u.id)}<strong>${esc(u.name)}</strong><small>${esc([u.city, u.publications ? `${n(u.publications)} konu yayını` : ''].filter(Boolean).join(', '))}</small></div></div>
    <div class="chips">${chips([...new Set([...(f.matched || []), ...(p.matched || [])])].slice(0, 8), 'hit')}</div>${t.ties.length ? `<ul class="ties">${t.ties.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${f.why ? `<p class="summary">${esc(f.why.slice(0, 200))}</p>` : ''}${works(p.works || p.topic, 2)}<div class="acts"><button type="button" class="nx main" data-bridge="${hold({a: side(p), b: f})}">Proje fikri ve görüşme metni hazırla</button></div></article>`; };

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

'use strict';
/* Academics: search in YÖK, whole departments, collecting profiles through AkademikIz, and the profile page. */
(() => {
  const A = window.ASM, Sc = window.SCENES, {esc, $, $$, pic, logo, api, link, chips, empty, sleep, toast} = A;
  const n = x => x === null || x === undefined ? '—' : Number(x).toLocaleString('tr'), en = encodeURIComponent;
  const job = p => ({name: p.name, yok_url: p.url, university: p.university || '', department: p.department || p.faculty || '', email: p.email || ''});
  const personRow = p => `<button type="button" class="man">${logo('person', p, 'md')}<span><strong>${esc(p.name)}</strong><small>${esc(p.title || '')}</small><small class="muted">${esc([p.university, p.department || p.faculty].filter(Boolean).join(', '))}</small></span></button>`;

  /** Opens the profile; when it is not collected yet the same job as in AkademikIz runs (local, then Git, then the sources). */
  A.startProfile = async p => {
    if (!p.url) { toast('warn', 'YÖK bağlantısı yok', 'Bu kişi YÖK Akademik\'te doğrulanamadı.'); return; }
    try { const j = await api('/api/academics/jobs', job(p)); A.openPerson(j.id, p.name); } catch (err) { toast('error', 'Profil açılamadı', err.message, 7000); }
  };

  A.findPerson = async (q, note = '') => {
    if (q.length < 3) return;
    A.openDrawer(q, 'YÖK Akademik araması', '<div class="skel-list"><div class="skel"><i></i><div><b></b><b></b></div></div></div>'); const body = $('#drawer .drawer-body');
    try {
      const d = await api('/api/academics/search?q=' + en(q)); if (!body.isConnected) return;
      body.innerHTML = (note ? `<p class="hint">${esc(note)}</p>` : '') + (d.items.length ? `<div class="men one">${d.items.slice(0, 40).map(personRow).join('')}</div>` : empty('∅', 'Kimse bulunamadı', 'YÖK Akademik\'te bu adla kayıt yok. Adı ve soyadı birlikte yazıp yeniden deneyin.'));
      $$('.man', body).forEach((b, i) => b.onclick = () => { A.closeDrawer(); A.startProfile(d.items[i]); });
    } catch (err) { if (body.isConnected) body.innerHTML = empty('!', 'Arama yapılamadı', esc(err.message)); }
  };

  /** Somebody known only from publications: what is known, and the way to the verified profile. */
  A.author = p => {
    const works = [...(p.coauthor || []), ...(p.works || p.topic || [])];
    A.openDrawer(p.name, 'Yayınlardan bulunan akademisyen', `<div class="au"><p>${esc([p.title, p.institution].filter(Boolean).join(', ') || 'Kurum bilgisi yok')}</p><div class="entity-links">${link(p.openalex, 'OpenAlex')}${p.orcid ? link(p.orcid.startsWith('http') ? p.orcid : 'https://orcid.org/' + p.orcid, 'ORCID') : ''}</div>
      <button type="button" class="primary" id="au-go">YÖK profilini bul ve aç</button><p class="hint">Aynı adı taşıyan başka kişiler olabilir; açılan listeden doğru kişiyi siz seçersiniz.</p>
      ${works.length ? `<h3>Bu konudaki yayınları</h3><ul class="plain">${works.slice(0, 20).map(w => `<li><b>${esc(w.year || '')}</b><span>${link(w.url, w.title) || esc(w.title)}</span></li>`).join('')}</ul>` : ''}</div>`);
    $('#au-go').onclick = () => A.findPerson(p.name, p.institution ? `Yayınlarda kurumu ${p.institution} görünüyor.` : '');
  };

  /* ------------------------------------------------------------ university: faculty, department, everybody */
  A.staff = async (box, u, my) => {
    box.innerHTML = `<form class="find-bar" id="st-find"><input type="search" minlength="3" maxlength="120" placeholder="Hocanın adını yazın; fakülte seçmeniz gerekmez" aria-label="Hocanın adı" required><button class="primary" type="submit">Hocayı bul</button></form><div id="st-found"></div><div class="staff"><div class="staff-nav"><label class="sr" for="st-fac">Fakülte ya da birim</label><select id="st-fac"><option value="">Fakülteler okunuyor…</option></select><div id="st-deps" class="st-deps"></div></div><div id="st-list">${empty('⌂', 'Fakülte seçin', 'Sonra bölümü seçin; o bölümün YÖK Akademik\'teki bütün hocaları listelenir.')}</div></div>`;
    let turn = 0; $('#st-find').onsubmit = async e => {
      e.preventDefault(); const q = $('#st-find input').value.trim(), out = $('#st-found'), t = ++turn; if (q.length < 3) return;
      Sc.people(out, `${q} aranıyor`, `${u.name} kadrosu ve YÖK Akademik okunuyor`, [u.name]);
      try {
        const d = await A.staged(api(`/api/academics/search?q=${en(q)}&uni=${en(u.name)}`), out, 1800); if (!A.live(my) || t !== turn) return;
        const same = p => A.foldTr(p.university || '') === A.foldTr(u.name), here = d.in_uni ? d.items : d.items.filter(same), rest = d.in_uni ? [] : d.items.filter(p => !same(p)), all = [...here, ...rest].slice(0, 40);
        out.innerHTML = all.length ? `${here.length ? `<h3 class="grp">${esc(u.name)} içinde bulunanlar</h3><div class="men">${here.slice(0, 40).map(personRow).join('')}</div>` : `<p class="near-note">${esc(u.name)} kadrosunda “${esc(q)}” bulunamadı.</p>`}${rest.length && all.length > here.length ? `<h3 class="grp">Başka üniversitelerde aynı ada yakın kişiler</h3><div class="men">${rest.slice(0, 40 - Math.min(40, here.length)).map(personRow).join('')}</div>` : ''}` : empty('∅', 'Kimse bulunamadı', 'Adı ve soyadı birlikte yazıp yeniden deneyin.');
        $$('.man', out).forEach((b, i) => b.onclick = () => A.startProfile(all[i]));
      } catch (err) { if (A.live(my) && t === turn) out.innerHTML = empty('!', 'Arama yapılamadı', esc(err.message)); }
    };
    let fac; try { fac = await api(`/api/campus/${u.id}/faculties`); } catch (err) { if (A.live(my)) { $('#st-fac').innerHTML = '<option>Okunamadı</option>'; $('#st-list').innerHTML = empty('!', 'Fakülteler okunamadı', esc(err.message)); } return; }
    if (!A.live(my)) return;
    const sel = $('#st-fac'); let call = 0;
    sel.innerHTML = fac.items.length ? `<option value="">Fakülte ya da birim seçin (${fac.items.length})</option>` + fac.items.map((f, i) => `<option value="${i}">${esc(f.name)}</option>`).join('') : '<option value="">YÖK\'te birim listesi bulunamadı</option>';
    sel.onchange = async () => {
      if (sel.value === '') return; const me = ++call, f = fac.items[sel.value], deps = $('#st-deps'); deps.innerHTML = '';
      Sc.campus($('#st-list'), f.name, 'Bölümler okunuyor');
      try {
        const d = await api(`/api/campus/${u.id}/departments?yok=${en(fac.uid)}&faculty=${en(f.raw)}`); if (!A.live(my) || me !== call) return;
        deps.innerHTML = d.items.map((x, i) => `<button type="button" data-i="${i}">${esc(x.name)}${x.count ? `<b>${x.count}</b>` : ''}</button>`).join('');
        $('#st-list').innerHTML = d.items.length ? empty('⌂', 'Bölüm seçin', `${esc(f.name)} içinde ${d.items.length} bölüm var.`) : empty('∅', 'Bölüm bulunamadı', 'YÖK bu birim için bölüm göstermiyor.');
        $$('button', deps).forEach(b => b.onclick = () => { $$('button', deps).forEach(x => x.classList.toggle('on', x === b)); people(f, d.items[b.dataset.i], ++call); });
        if (d.items.length === 1) $('button', deps).click();
      } catch (err) { if (A.live(my) && me === call) $('#st-list').innerHTML = empty('!', 'Bölümler okunamadı', esc(err.message)); }
    };
    async function people(f, dep, me) {
      const list = $('#st-list'); Sc.campus(list, dep.name, 'Bölümün bütün akademisyenleri okunuyor');
      try {
        const d = await api(`/api/campus/${u.id}/staff?yok=${en(fac.uid)}&faculty=${en(f.raw)}&department=${en(dep.key)}`); if (!A.live(my) || me !== call) return;
        list.innerHTML = `<div class="staff-head"><h3>${esc(dep.name)}</h3><p>${d.people.length} akademisyen</p><input type="search" placeholder="Ada göre süz" aria-label="Ada göre süz">${d.people.length ? '<button type="button" class="btn" id="st-all">Bölümün profillerini topla</button>' : ''}</div>${d.people.length ? `<div class="men">${d.people.map(personRow).join('')}</div>` : empty('∅', 'Bu bölümde kayıt yok', 'YÖK Akademik bu bölüm için kimse göstermiyor.')}`;
        $$('.man', list).forEach((b, i) => b.onclick = () => A.startProfile(d.people[i]));
        $('input', list).oninput = e => { const q = A.foldTr(e.target.value); $$('.man', list).forEach((b, i) => { b.hidden = !!q && !A.foldTr(d.people[i].name).includes(q); }); };
        const all = $('#st-all'); if (all) all.onclick = () => collect(d.people, `${u.name}, ${dep.name}`);
      } catch (err) { if (A.live(my) && me === call) list.innerHTML = empty('!', 'Kadro okunamadı', esc(err.message)); }
    }
  };

  /* One profile at a time, started and stopped by the user; goes on while other pages are open. */
  let Q = null;
  async function collect(people, title) {
    if (Q) { toast('info', 'Toplama sürüyor', `Önce “${Q.title}” bitsin ya da durdurun.`); return; }
    const todo = people.filter(p => p.url); Q = {title, stop: false};
    const dock = document.createElement('div'); dock.className = 'dock'; dock.setAttribute('role', 'status'); document.body.appendChild(dock);
    dock.innerHTML = `<div><strong>${esc(title)}</strong><span></span><i><b></b></i></div><button type="button" class="btn">Durdur</button>`; $('button', dock).onclick = () => { Q.stop = true; $('button', dock).disabled = true; $('span', dock).textContent = 'Bu kişi bitince duracak'; };
    let done = 0, bad = 0;
    for (const p of todo) {
      if (Q.stop) break;
      $('span', dock).textContent = `${done + bad + 1} / ${todo.length}: ${p.name}`; $('i b', dock).style.width = 100 * (done + bad) / todo.length + '%';
      try {
        const j = await api('/api/academics/jobs', {...job(p), bulk: true}); let s, miss = 0;
        do { await sleep(2500); try { s = await api('/api/academics/jobs/' + j.id); miss = 0; } catch (err) { if (++miss > 5) throw err; s = {done: false}; } } while (!s.done);
        s.error ? bad++ : done++;
      } catch { bad++; }
    }
    const left = todo.length - done - bad; dock.remove(); Q = null;
    toast(bad ? 'warn' : 'success', left ? 'Toplama durduruldu' : 'Bölüm tamamlandı', `${done} profil hazır${bad ? `, ${bad} kişi okunamadı` : ''}${left ? `, ${left} kişi kaldı` : ''}.`, 8000);
  }

  /* ------------------------------------------------------------ profile */
  A.openPerson = async (id, name = '', opts = {}) => {
    const my = A.detail('unis', 'person/' + id), root = $('#content'); let scene = null, d, miss = 0; root.innerHTML = A.skeleton(3);
    for (;;) {
      try { d = await api('/api/academics/jobs/' + id); miss = 0; } catch (err) { if (!A.live(my)) return; if (++miss < 4 && scene) { await sleep(2500); continue; } scene?.stop(); root.innerHTML = empty('!', 'Profil açılamadı', esc(err.message)); return; }
      if (!A.live(my)) { scene?.stop(); return; }
      if (d.done) break;
      scene = scene || Sc.harvest(root, name || 'Profil hazırlanıyor'); scene.feed(d.events || []); await sleep(1400); if (!A.live(my)) { scene.stop(); return; }
    }
    scene?.stop();
    if (d.error || !d.result) { root.innerHTML = empty('!', 'Profil çıkarılamadı', esc(d.error || 'Kaynaklardan kayıt dönmedi.')); return; }
    if (d.id && d.id !== id) history.replaceState(null, '', '#/person/' + d.id);
    render(d.result, my); if (opts.q) A.onAsk({q: opts.q});
  };
  function render(r, my) {
    const p = r.profile || {}, pubs = [...(r.publications || [])].sort((a, b) => (b.year || 0) - (a.year || 0)), projects = r.projects || [], root = $('#content'), subject = {kind: 'academic', id: r.id, name: p.name, institution: p.institution, photo: p.photo};
    const L = p.links || {}, words = [...new Set([...(p.interests || []), ...(r.analysis?.areas || [])])].slice(0, 24), subjects = (p.subjects || []).filter(x => !words.includes(x));
    root.innerHTML = `<button type="button" class="back" data-back>Geri dön</button><div class="uni-top"><div class="entity" id="subject">${logo('person', p, 'xl')}<div class="entity-main"><p class="muted">${esc(p.title || '')}</p><h2>${esc(p.name)}</h2><p class="muted">${esc([p.institution, p.faculty, p.department].filter(Boolean).join(', '))}</p>
          ${words.length ? `<div class="area-ch">${words.map((w, i) => `<button type="button" data-ask="${A.hold({q: w})}" title="Bu alana göre firma öner"${i > 11 ? ' hidden' : ''}>${esc(w)}</button>`).join('')}${words.length > 12 ? `<button type="button" class="area-more">${words.length - 12} alan daha</button>` : ''}</div><p class="hint">Bir alana basın, o alanda çalışan firmalar gelsin.</p>` : ''}<div class="entity-links">${link(L.yok || p.source_url, 'YÖK Akademik')}${p.orcid ? link(String(p.orcid).startsWith('http') ? p.orcid : 'https://orcid.org/' + p.orcid, 'ORCID') : ''}${link(L.scholar, 'Google Akademik')}<button type="button" class="link-btn" id="pr-re">Yenile</button>${r.refreshed_at ? `<span class="muted">Son güncelleme ${esc(A.trDate(String(r.refreshed_at).slice(0, 10)) || '')}</span>` : ''}</div></div></div>
        <div class="nums"><div><b>${n(r.unique_count ?? pubs.length)}</b><span>yayın</span></div><div><b>${n(projects.length)}</b><span>proje</span></div><div><b id="pr-pat">${r.patents ? n(r.patents.items.length) : '…'}</b><span>patent</span></div><div><b>${n((r.industry || []).length)}</b><span>firma bağı</span></div></div></div>
      ${r.analysis?.summary ? `<p class="ff-sum">${esc(r.analysis.summary)}</p>` : ''}
      <div class="tabs" role="tablist">${[['firms', 'Firma öner'], ['calls', 'Açık çağrılar'], ['pubs', 'Yayınlar'], ['proj', 'Projeler'], ['pats', 'Patentler'], ['ind', 'Çalıştığı firmalar']].map(([k, l]) => `<button type="button" role="tab" data-t="${k}">${l}</button>`).join('')}</div>
      <div id="t-firms" class="tab-p"><div class="filters">${A.topicHTML('ac-kw', 'Hangi konularda aransın? Boş bırakılırsa bütün yayın, proje ve patentleri kullanılır')}${A.pickerHTML('ac-city', 'İl', 'İl ekle…')}${A.pickerHTML('ac-firms', 'Sonuçta mutlaka görmek istediğiniz firmalar', 'Firma adı yaz, ekle…')}${A.sourceChips('ac-src')}<details class="more-set"><summary>Ayrıntılı ayar</summary><div class="basis-row">${A.basisChips('ac-basis', 'Akademisyenin hangi çalışmalarına göre', A.ACAD_BASIS)}${A.basisChips('ac-fields', 'Firmanın hangi bilgilerine göre', A.FIRM_FIELDS)}</div></details><button type="button" class="primary" id="ac-go">Firma bul</button></div><div id="ac-results"></div></div>
      <div id="t-calls" class="tab-p" hidden></div>
      <div id="t-pubs" class="tab-p" hidden><input type="search" class="pub-q" placeholder="Yayınlarda ara" aria-label="Yayınlarda ara"><ul class="plain pubs2"></ul><button type="button" class="btn" id="pub-more">Daha fazla göster</button></div>
      <div id="t-proj" class="tab-p" hidden><div id="pr-tub"></div>${projects.length ? `<h3>Profildeki projeler</h3><ul class="plain">${projects.map(x => `<li><b>${esc(x.period || '')}</b><span>${link(x.url, x.title) || `<strong>${esc(x.title)}</strong>`} ${esc(x.detail || '')} <em>${esc(x.source || '')}</em>${A.askBtn(x.title, 'Bu projeye firma öner')}</span></li>`).join('')}</ul>` : '<p class="muted">Profilde proje kaydı yok.</p>'}</div>
      <div id="t-ind" class="tab-p" hidden>${(r.industry || []).length ? `<div class="past-list">${r.industry.map(x => `<div class="past-i">${logo('firm', {name: x.name, website: x.website}, 'md')}<div><strong>${esc(x.name)}</strong><small>${esc([(x.evidence || []).length ? `${x.evidence.length} ortak kayıt` : '', x.detail || x.evidence?.[0]?.title || (typeof x.evidence?.[0] === 'string' ? x.evidence[0] : '')].filter(Boolean).join(', '))}</small></div></div>`).join('')}</div>` : '<p class="muted">Yayın, proje ve patentlerinde firma ortağı görünmüyor.</p>'}</div>
      <div id="t-pats" class="tab-p" hidden></div>`;
    const more = $('.area-more', root); if (more) more.onclick = () => { $$('.area-ch [hidden]', root).forEach(b => { b.hidden = false; }); more.remove(); };
    $('[data-back]', root).onclick = () => history.length > 1 ? history.back() : A.setMode('unis');
    const loaded = {}, tab = k => { $$('.tabs [data-t]').forEach(b => { b.classList.toggle('on', b.dataset.t === k); b.setAttribute('aria-selected', String(b.dataset.t === k)); }); $$('.tab-p').forEach(x => { x.hidden = x.id !== 't-' + k; }); if (k === 'calls' && !loaded.calls) { loaded.calls = 1; calls(); } };
    $$('.tabs [data-t]').forEach(b => b.onclick = () => tab(b.dataset.t)); tab('firms');
    A.onAsk = async h => { tab('firms'); $('.tabs').scrollIntoView({behavior: A.calmMotion() ? 'auto' : 'smooth', block: 'start'}); const q = await A.topicsOf(h); if (!A.live(my)) return; $('#ac-kw').value = q; $('#ac-go').click(); };
    tubitak();
    A.topicBox('ac-kw', [...words, ...subjects], '', () => $('#ac-go').click());
    A.picker('ac-city', A.SRC.city); A.picker('ac-firms', A.SRC.firm('ac-city'));
    $('#ac-go').onclick = () => { const kw = $('#ac-kw').value.trim(); A.suggestFirms(`/api/academics/${r.id}/suggest?sources=${A.pickedSources('ac-src')}&city=${A.pickIds('ac-city')}&firms=${A.pickIds('ac-firms')}&q=${en(kw)}${A.basisQS('ac-basis', 'ac-fields')}`, subject, '#ac-results', kw ? kw.split(',').map(x => x.trim()) : words); };
    $('#pr-re').onclick = async e => { e.target.disabled = true; try { const j = await api(`/api/academics/${r.id}/refresh`, {}); if (A.live(my)) A.openPerson(j.id, p.name); } catch (err) { e.target.disabled = false; toast('error', 'Yenilenemedi', err.message, 7000); } };
    // publications
    let shown = 30, q = ''; const drawPubs = () => { const hit = pubs.filter(x => !q || A.foldTr(`${x.title} ${x.venue} ${(x.keywords || []).join(' ')}`).includes(q)); $('.pubs2', root).innerHTML = hit.length ? hit.slice(0, shown).map(x => `<li><b>${esc(x.year || '')}</b><span>${link(x.url || (x.doi ? 'https://doi.org/' + x.doi : ''), x.title) || `<strong>${esc(x.title)}</strong>`}<em>${esc([x.venue, x.quartile, x.citations ? `${x.citations} atıf` : ''].filter(Boolean).join(', '))}</em>${(x.keywords || []).length ? `<span class="chips">${chips(x.keywords.slice(0, 5), 'ghost')}</span>` : ''}${A.askBtn((x.keywords || []).slice(0, 4).join(', ') || x.title, 'Buna göre firma öner', !(x.keywords || []).length)}</span></li>`).join('') : '<li class="muted">Bu aramayla yayın yok.</li>'; $('#pub-more').hidden = hit.length <= shown; };
    $('.pub-q', root).oninput = e => { q = A.foldTr(e.target.value.trim()); shown = 30; drawPubs(); }; $('#pub-more').onclick = () => { shown += 60; drawPubs(); }; drawPubs();
    // patents arrive from EPO on their own
    api(`/api/academics/${r.id}/patents`).then(x => { if (!A.live(my)) return; $('#pr-pat').textContent = n(x.items.length); $('#t-pats').innerHTML = x.items.length ? `<ul class="plain">${x.items.map(y => `<li><b>${esc(y.year || '')}</b><span>${link(y.url, y.title) || esc(y.title)}<em>${esc((y.applicants || []).slice(0, 3).join(', '))}</em>${A.askBtn(y.title_en || y.title, 'Buna göre firma öner')}</span></li>`).join('')}</ul>` : '<p class="muted">EPO\'da bu kişiye ait doğrulanmış patent yok.</p>'; }).catch(err => { if (A.live(my)) { $('#pr-pat').textContent = '—'; $('#t-pats').innerHTML = `<p class="muted">Patentler okunamadı: ${esc(err.message)}</p>`; } });
    async function tubitak() {
      const el = $('#pr-tub'); try { const d = await api(`/api/academics/${r.id}/tubitak`); if (!A.live(my) || !d.items.length) return;
        el.innerHTML = `<h3>TÜBİTAK projeleri <span class="count">${d.items.length}</span></h3><ul class="plain">${d.items.map(p => `<li><b>${esc(p.year || '')}</b><span>${link(p.url, p.title) || esc(p.title)}<em>${esc([p.role, p.group, p.number].filter(Boolean).join(', '))}</em>${A.askBtn(p.title, 'Bu projeye firma öner')}</span></li>`).join('')}</ul>`;
      } catch (err) { if (A.live(my)) el.innerHTML = `<p class="hint">${esc(err.message)}</p>`; }
    }
    async function calls() {
      const box = $('#t-calls'); Sc.calls(box, 'Açık çağrılar okunuyor', 'TÜBİTAK duyuruları okunuyor'); Sc.tell(box, ['TÜBİTAK duyuruları okunuyor', 'HAMLE çağrıları okunuyor', 'Horizon Europe konuları okunuyor', 'Hocanın yayınlarıyla karşılaştırılıyor']);
      try { const x = await A.staged(api(`/api/academics/${r.id}/calls`), box, 4600); if (!A.live(my)) return;
        box.innerHTML = x.items.length ? `<p class="hint">${x.checked} açık çağrıdan ${x.items.length} tanesi bu hocanın konularıyla örtüşüyor (${esc(x.at)}).</p>${A.callCards(x.items, c => `<div class="acts">${A.askBtn(c.matched.slice(0, 4).join(', '), 'Bu çağrıya firma bul', false)}</div>`)}` : empty('∅', 'Uyan açık çağrı yok', esc(x.note || ''));
        box.insertAdjacentHTML('beforeend', A.programsHTML(x, ''));
      } catch (err) { if (A.live(my)) { loaded.calls = 0; box.innerHTML = empty('!', 'Çağrılar okunamadı', esc(err.message)); } }
    }
  }
})();

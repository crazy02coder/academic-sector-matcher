'use strict';
/* A new piece of work with a past partner, and the programmes and contests a topic can go to. */
(() => {
  const A = window.ASM, {$, $$, api, esc, link, pic, empty, hold, chips, toast} = A, Sc = window.SCENES;
  const n = x => Number(x || 0).toLocaleString('tr');

  /* ------------------------------------------------------------ idea and first message, shared by the match panel and the new work panel */
  A.ideaHTML = (d, first = 'Akademik taraf', second = 'Firma') => { const i = d.idea || {}; return `<p class="br-com">${esc(d.comment)}</p><section class="br-idea"><h3>${esc(i.title)}</h3><dl><dt>Sorun</dt><dd>${esc(i.problem)}</dd><dt>Yaklaşım</dt><dd>${esc(i.approach)}</dd><dt>${esc(first)}</dt><dd>${esc(i.academic_role)}</dd><dt>${esc(second)}</dt><dd>${esc(i.firm_role)}</dd>${d.risk ? `<dt>Dikkat</dt><dd>${esc(d.risk)}</dd>` : ''}</dl>${(i.steps || []).length ? `<ol>${i.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}${(i.evidence || []).length ? `<p class="hint">Dayandığı kayıtlar: ${i.evidence.map(e => `${link(e.url, e.title) || esc(e.title)}${e.year ? ` (${esc(e.year)})` : ''}`).join('; ')}</p>` : ''}</section>`; };
  A.mailHTML = d => `<section class="mail"><h3>İlk görüşme metni taslağı</h3><label>Konu<input id="ml-s" value="${esc(d.subject)}"></label><label>Metin<textarea id="ml-t" rows="10">${esc(d.message)}</textarea></label><div><button type="button" class="primary" id="ml-c">Metni kopyala</button><button type="button" class="btn" id="ml-r">Yeniden yaz</button></div></section><p class="hint">Yapay zekâ taslağıdır; göndermeden önce okuyun. Site kimseye ileti göndermez.</p>`;
  A.bindMail = again => {
    $('#ml-c').onclick = async () => { try { await navigator.clipboard.writeText(`${$('#ml-s').value}\n\n${$('#ml-t').value}`); toast('success', 'Metin kopyalandı'); } catch { $('#ml-t').select(); toast('info', 'Kopyalanamadı', 'Metin seçildi; Cmd+C ile kopyalayın.'); } };
    $('#ml-r').onclick = again;
  };

  /* ------------------------------------------------------------ programmes that take any topic, and TEKNOFEST contests */
  const FOR = {student: 'Öğrenci ekibi', joint: 'Firma ve üniversite', firm: 'Firma'};
  const state = p => `<span class="pg-st ${p.state}">${p.state === 'open' ? 'Başvuru açık' : 'Yeni çağrı bekleniyor'}</span>`;
  A.programsHTML = (d, topic, bare = false) => {
    const team = topic ? A.nextBtn({mode: 'topic', opts: {q: topic, kind: 'team'}}, 'Bu konuya ekip kur', true) : '';
    const P = d.programs || [], C = d.contests || [];
    return `${C.length ? `<section class="pg"><header><h3>TEKNOFEST yarışmaları</h3><p>Konu başlıkları bu konuyla örtüşen yarışmalar. Seviye ve şartlar yarışmanın kendi sayfasında.</p></header><div class="pg-grid">${C.map((c, i) => `<article class="pg-c tkf" style="--d:${i * 50}ms">${state(c)}<h4>${link(c.url, c.title) || esc(c.title)}</h4><p>${esc(c.date)}</p><div class="chips">${chips(c.matched, 'hit')}</div></article>`).join('')}</div></section>` : ''}
      ${P.length ? `<section class="pg">${bare ? '' : '<header><h3>Her konuya açık programlar</h3><p>Konu sınırı olmayan destekler; öğrenci ekibi, firma ya da ikisi birlikte başvurur.</p></header>'}<div class="pg-grid">${P.map((p, i) => `<article class="pg-c ${p.for}" style="--d:${i * 50}ms"><div class="pg-top"><b>${esc(p.code)}</b><span>${FOR[p.for] || ''}</span></div>${state(p)}<h4>${link(p.url, p.title) || esc(p.title)}</h4><p>${esc(p.date)}</p><dl><dt>Kim</dt><dd>${esc(p.who)}</dd>${p.support ? `<dt>Destek</dt><dd>${esc(p.support)}</dd>` : ''}${p.firm ? `<dt>Firma şartı</dt><dd>${esc(p.firm)}</dd>` : ''}</dl></article>`).join('')}</div>${team ? `<div class="acts">${team}</div>` : ''}</section>` : ''}`;
  };

  /* ------------------------------------------------------------ new work with a partner */
  const MAX = 4;
  A.newWork = async (a, b) => {
    A.openDrawer('Yeni çalışma yap', `${a.name} ve ${b.name}`, '<div class="nw"></div>');
    const root = $('#drawer .nw'), here = () => root.isConnected, body = {a: side(a), b: side(b)}, picked = new Map(); let tab = 0, q = '', D = null;
    const face = s => `<div>${pic(s.kind === 'university' ? 'university' : s.kind === 'academic' ? 'person' : 'firm', s, 'lg', s.id && s.kind !== 'other' ? `${s.kind === 'university' ? 'uni' : s.kind === 'academic' ? 'person' : 'firm'}:${s.id}` : '')}<strong>${esc(s.name)}</strong></div>`;
    const top = done => `<div class="br-top">${Sc.bridge(done)}<div class="br-ends">${face(a)}${face(b)}</div></div>`;
    root.innerHTML = top(false) + '<p class="br-state" role="status">Yayın ve patentler okunuyor</p>';
    try { D = await api('/api/bridge/material', body); } catch (err) { if (here()) root.innerHTML = top(true) + empty('!', 'Kayıtlar okunamadı', esc(err.message)); return; }
    if (!here()) return;
    root.innerHTML = `${top(true)}<section class="nw-pick"><h3>Konu nereden çıksın?</h3><p class="hint">Bir ya da birkaç yayın, patent veya proje seçin; isterseniz konuyu kendiniz yazın.</p>
      ${D.note ? `<p class="near-note">${esc(D.note)}</p>` : ''}
      <label class="nw-own"><span>Kendi konunuz</span><input id="nw-topic" maxlength="200" placeholder="Örneğin mıknatıslı motor soğutması"></label>
      ${D.groups.length ? `<div class="nw-tabs" role="tablist">${D.groups.map((g, i) => `<button type="button" role="tab" data-t="${i}">${esc(g.label)} <b>${n(g.items.length)}</b></button>`).join('')}</div><input class="nw-find" id="nw-find" placeholder="Listede ara" aria-label="Listede ara"><div class="nw-list" id="nw-list"></div>` : '<p class="muted">İki tarafın yayın ya da patent kaydı bulunamadı.</p>'}
      </section><div class="nw-bar"><span id="nw-n"></span><button type="button" class="primary" id="nw-go">Yeni çalışma öner</button></div><div id="nw-out"></div>`;
    const topic = $('#nw-topic', root), go = $('#nw-go', root);
    const ready = () => { go.disabled = !picked.size && topic.value.trim().length < 3; $('#nw-n', root).textContent = picked.size ? `${picked.size} kayıt seçili` : ''; };
    const draw = () => {
      if (!D.groups.length) return;
      $$('.nw-tabs button', root).forEach((x, i) => { x.classList.toggle('on', i === tab); x.setAttribute('aria-selected', i === tab); });
      const rows = D.groups[tab].items.filter(x => !q || A.foldTr(x.title).includes(q));
      $('#nw-list', root).innerHTML = rows.map(x => `<div class="nw-row ${picked.has(x.id) ? 'on' : ''}"><button type="button" data-p="${x.id}" aria-pressed="${picked.has(x.id)}"><i></i><span>${esc(x.title)}</span><b>${esc(x.year)}</b></button>${link(x.url, 'Aç')}</div>`).join('') || '<p class="muted">Bu aramayla kayıt yok.</p>';
      $$('#nw-list [data-p]', root).forEach(el => el.onclick = () => {
        const x = D.groups[tab].items.find(r => r.id === el.dataset.p);
        if (picked.has(x.id)) picked.delete(x.id); else if (picked.size >= MAX) { toast('info', `En fazla ${MAX} kayıt`, 'Önce birini bırakın.'); return; } else picked.set(x.id, x);
        el.parentNode.classList.toggle('on', picked.has(x.id)); el.setAttribute('aria-pressed', picked.has(x.id)); ready();
      });
    };
    $$('.nw-tabs button', root).forEach(x => x.onclick = () => { tab = +x.dataset.t; draw(); });
    if ($('#nw-find', root)) $('#nw-find', root).oninput = e => { q = A.foldTr(e.target.value.trim()); draw(); };
    topic.oninput = ready; draw(); ready();
    const run = async refresh => {
      const out = $('#nw-out', root); go.disabled = true; out.innerHTML = '<div class="br-wait"><i></i><i></i><i></i><span>Seçtiklerinizden yeni bir çalışma tasarlanıyor</span></div>'; out.scrollIntoView({behavior: Sc.calm() ? 'auto' : 'smooth', block: 'nearest'});
      let d; try { d = await api('/api/bridge/new', {...body, topic: topic.value.trim(), picks: [...picked.keys()], refresh}); } catch (err) { d = {engine: 'none', note: err.message}; }
      if (!here()) return; ready();
      if (d.engine === 'none') { out.innerHTML = `<p class="near-note">${esc(d.note)}</p>`; return; }
      const about = topic.value.trim() || d.idea?.title || '';
      out.innerHTML = `${A.ideaHTML(d, D.a.name, D.b.name)}${(d.programs || []).length ? `<h3 class="nw-h">Uygun başvuru yolları</h3>${A.programsHTML({programs: d.programs}, '', true)}` : ''}
        <div class="acts">${A.nextBtn({mode: 'topic', opts: {q: about, kind: 'team'}}, 'Bu konuya ekip kur', true)}${A.nextBtn({mode: 'topic', opts: {q: about, kind: 'firms'}}, 'Bu konuda firma bul')}</div>${A.mailHTML(d)}`;
      A.bindMail(() => run(true));
    };
    go.onclick = () => run(false);
  };
  const side = s => ({kind: s.kind, id: String(s.id || ''), name: s.name || '', oa: s.oa || ''});
  document.addEventListener('click', e => {
    const row = e.target.closest('[data-work]'); if (!row) return;
    const inner = e.target.closest('a,button,[data-go]'); if (inner && inner !== row && row.contains(inner) && !inner.matches('.nw-open')) return;
    const w = A.held(row.dataset.work); if (w) A.newWork(w.a, w.b);
  });
})();

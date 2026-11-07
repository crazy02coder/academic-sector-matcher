'use strict';
(() => {
  const el = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safe = u => { try { const x = new URL(u); return ['http:','https:'].includes(x.protocol) ? x.href : ''; } catch { return ''; } };
  const out = (u, label) => safe(u) ? `<a href="${esc(safe(u))}" target="_blank" rel="noopener noreferrer">${esc(label)} ↗</a>` : '';
  let token = '', current = null, timer = null;
  const SOURCES = [['arge','Ar-Ge Merkezi'],['tasarim','Tasarım Merkezi'],['tskgv','TSKGV'],['teknopark','Teknopark firmaları'],['yonetim','Teknopark yönetimleri']];
  async function api(path, body) {
    if (!token) token = (await (await fetch('/api/session')).json()).session_token;
    const r = await fetch(path, body === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json','X-Session-Token':token}, body:JSON.stringify(body)});
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(typeof d.detail === 'string' ? d.detail : 'İstek tamamlanamadı.');
    return d;
  }
  const fail = m => { el('ac-error').textContent = m || ''; el('ac-error').hidden = !m; };
  function mode(academic) {
    el('firm-main').hidden = academic; el('academic-main').hidden = !academic;
    el('mode-firm').classList.toggle('active', !academic); el('mode-academic').classList.toggle('active', academic);
    if (academic) loadSaved();
  }
  el('mode-firm').onclick = () => mode(false);
  el('mode-academic').onclick = () => mode(true);
  window.akademikAc = id => { mode(true); open(id); };
  const person = p => `<button type="button" class="ac-person"><strong>${esc(p.name)}</strong><span>${esc([p.title, p.university || p.institution].filter(Boolean).join(' · '))}</span><span class="muted">${esc(p.department || p.faculty || '')}</span></button>`;
  el('ac-form').onsubmit = async e => {
    e.preventDefault(); fail(''); el('ac-people').innerHTML = '<p class="muted">YÖK’te aranıyor…</p>';
    try {
      const d = await api('/api/academics/search?q=' + encodeURIComponent(el('ac-q').value.trim()));
      el('ac-people').innerHTML = d.items.length ? d.items.slice(0, 30).map(person).join('') : '<p class="muted">Kimse bulunamadı.</p>';
      [...el('ac-people').children].forEach((b, i) => { if (b.tagName === 'BUTTON') b.onclick = () => start(d.items[i]); });
    } catch (err) { el('ac-people').innerHTML = ''; fail(err.message); }
  };
  async function loadSaved() {
    try {
      const d = await api('/api/academics');
      if (!d.items.length) return;
      el('ac-saved').innerHTML = d.items.map(p => `<button type="button" class="ac-person"><strong>${esc(p.name)}</strong><span>${esc(p.institution || '')}</span><span class="muted">${p.papers ?? 0} yayın</span></button>`).join('');
      [...el('ac-saved').children].forEach((b, i) => b.onclick = () => open(d.items[i].id));
    } catch { /* liste boş kalır */ }
  }
  async function start(p) {
    fail(''); clearTimeout(timer);
    try {
      const j = await api('/api/academics/jobs', {name:p.name, yok_url:p.url, university:p.university || '', department:p.department || p.faculty || '', email:p.email || ''});
      open(j.id);
    } catch (err) { fail(err.message); }
  }
  async function open(id) {
    current = id; clearTimeout(timer);
    el('ac-empty').hidden = true; el('ac-profile').hidden = true; el('ac-suggest').hidden = true;
    let d;
    try { d = await api('/api/academics/jobs/' + id); } catch (err) { fail(err.message); return; }
    if (current !== id) return;
    el('ac-progress').hidden = d.done;
    el('ac-log').innerHTML = d.events.slice(-12).map(e => `<li class="${esc(e.status)}">${esc(e.message)}</li>`).join('');
    el('ac-progress-msg').textContent = d.events.length ? d.events[d.events.length - 1].message : 'Profil çıkarılıyor…';
    if (!d.done) { timer = setTimeout(() => open(id), 1500); return; }
    if (d.error || !d.result) { fail(d.error || 'Profil çıkarılamadı.'); return; }
    profile(d.result); loadSaved();
  }
  function profile(r) {
    const p = r.profile || {}, pubs = (r.publications || []).slice().sort((a, b) => (b.year || 0) - (a.year || 0));
    const co = (r.industry || []).map(e => `<span class="chip">${esc(e.name)}</span>`).join('');
    el('ac-profile').innerHTML = `<div class="content-heading"><div><p class="eyebrow">${esc(p.title || 'AKADEMİSYEN')}</p><h2>${esc(p.name)}</h2><p class="muted">${esc([p.institution, p.department].filter(Boolean).join(' · '))}</p></div><span class="badge">${r.unique_count} yayın</span></div>
      ${(p.interests || []).length ? `<p><b>İlgi alanları:</b> ${(p.interests || []).map(esc).join(', ')}</p>` : ''}
      ${co ? `<p><b>Yayınlarda geçen firmalar:</b> <span class="chips">${co}</span></p>` : ''}
      <details><summary>Yayınlar (${pubs.length})</summary><ul class="ac-pubs">${pubs.slice(0, 80).map(x => `<li>${esc(x.title)} <span class="muted">${esc(x.year || '')} · ${esc(x.venue || '')}</span></li>`).join('')}</ul></details>
      <div class="ac-filters"><span>Kaynaklar:</span>${SOURCES.map(([k, l]) => `<label><input type="checkbox" value="${k}" checked> ${l}</label>`).join('')}<input id="ac-city" placeholder="İl (isteğe bağlı)" maxlength="50"></div>
      <button id="ac-suggest-btn" class="primary" type="button">Firma öner <span>↗</span></button>`;
    el('ac-profile').hidden = false;
    el('ac-suggest-btn').onclick = () => suggest(r.id);
  }
  async function suggest(id) {
    const sources = [...el('ac-profile').querySelectorAll('.ac-filters input[type=checkbox]:checked')].map(i => i.value).join(',');
    el('ac-suggest').hidden = false; el('ac-suggest').innerHTML = '<p class="muted">Firmalar puanlanıyor…</p>';
    try {
      const d = await api(`/api/academics/${id}/suggest?sources=${sources}&city=${encodeURIComponent(el('ac-city').value.trim())}`);
      el('ac-suggest').innerHTML = `<h3>${d.total} uygun firma <span class="muted">(${d.pool} firma içinde)</span></h3>
        <p class="muted">Akademisyenin öne çıkan terimleri: ${d.terms.map(esc).join(', ')}</p>
        ${d.items.map(f => `<article class="result-card"><div class="result-top"><h3>${esc(f.name)}</h3><span class="result-status">${f.coauthor ? 'Ortak yayın var' : 'Puan ' + f.score}</span></div>
          <p class="chips">${f.sources.map(s => `<span class="chip">${esc(s)}</span>`).join('')}${(f.sectors || []).map(s => `<span class="chip soft">${esc(s)}</span>`).join('')}<span class="muted">${esc([...f.cities, ...f.parks].join(' · '))}</span></p>
          ${f.summary ? `<blockquote>${esc(f.summary)}</blockquote>` : ''}
          ${f.matched.length ? `<p class="muted">Eşleşen terimler: ${f.matched.map(esc).join(', ')}</p>` : ''}
          ${f.evidence.length ? `<p class="muted">Yayın kanıtı: ${f.evidence.map(esc).join(' · ')}</p>` : ''}
          <div class="result-links">${out(f.links.website, 'Firma sitesi')}${out(f.links.directory, 'Teknopark kaydı')}</div></article>`).join('')}
        <p class="list-note">Öneri kelime eşleşmesine dayanır, yapay zekâ kullanılmaz. Açıklaması olmayan firmalar yalnızca adı ve sektörüyle değerlendirilir.</p>`;
    } catch (err) { el('ac-suggest').innerHTML = ''; fail(err.message); }
  }

  // ---------------------------------------------------------------- Firma → akademisyen
  const fFail = m => { el('fm-error').textContent = m || ''; el('fm-error').hidden = !m; };
  const firmCard = f => `<button type="button" class="ac-person"><strong>${esc(f.name)}</strong><span>${esc([...f.sources, ...(f.sectors || [])].join(' · '))}</span><span class="muted">${esc([...f.cities, ...f.parks].join(' · '))}</span></button>`;
  el('fm-form').onsubmit = async e => {
    e.preventDefault(); fFail(''); el('fm-firms').innerHTML = '<p class="muted">Aranıyor…</p>';
    try {
      const d = await api('/api/firms/search?q=' + encodeURIComponent(el('fm-q').value.trim()));
      el('fm-firms').innerHTML = d.items.length ? d.items.map(firmCard).join('') : '<p class="muted">Firma bulunamadı.</p>';
      [...el('fm-firms').children].forEach((b, i) => { if (b.tagName === 'BUTTON') b.onclick = () => pickFirm(d.items[i]); });
    } catch (err) { el('fm-firms').innerHTML = ''; fFail(err.message); }
  };
  async function pickFirm(f) {
    fFail(''); el('fm-empty').hidden = true; el('fm-result').hidden = true;
    let d;
    try { d = await api('/api/firms/' + f.id); } catch (err) { fFail(err.message); return; }
    el('fm-detail').innerHTML = `<div class="content-heading"><div><p class="eyebrow">${esc(f.sources.join(' · '))}</p><h2>${esc(f.name)}</h2><p class="muted">${esc([...f.cities, ...(f.sectors || []), ...f.parks].join(' · '))}</p></div></div>
      ${f.summary ? `<blockquote>${esc(f.summary)}</blockquote>` : ''}
      <div class="result-links">${out(f.links.website, 'Firma sitesi')}${out(f.links.directory, 'Teknopark kaydı')}</div>
      <label for="fm-query">Arama terimleri <small class="muted">İngilizce, virgülle ayır; değiştirebilirsin</small></label>
      <input id="fm-query" class="fm-query" maxlength="300" value="${esc(d.query)}" placeholder="ör. radar, signal processing">
      <button id="fm-go" class="primary" type="button">Akademisyen öner <span>↗</span></button>`;
    el('fm-detail').hidden = false;
    el('fm-go').onclick = () => academics(f.id);
  }
  const work = w => `<li>${safe(w.url) ? `<a href="${esc(safe(w.url))}" target="_blank" rel="noopener noreferrer">${esc(w.title)}</a>` : esc(w.title)} <span class="muted">${esc(w.year || '')}</span></li>`;
  async function academics(id) {
    el('fm-result').hidden = false; el('fm-result').innerHTML = '<p class="muted">OpenAlex taranıyor…</p>';
    try {
      const d = await api(`/api/firms/${id}/academics?q=${encodeURIComponent(el('fm-query').value.trim())}`);
      const saved = d.saved.length ? `<h3>Burada profili çıkarılmış akademisyenler</h3>${d.saved.map(p => `<article class="result-card"><div class="result-top"><h3>${esc(p.name)}</h3><span class="result-status">Puan ${p.score}</span></div><p class="muted">${esc(p.institution || '')}</p><p class="muted">Eşleşen terimler: ${p.matched.map(esc).join(', ')}</p><button type="button" class="secondary" data-open="${esc(p.id)}">Profili aç</button></article>`).join('')}` : '';
      const people = d.people.map(p => `<article class="result-card"><div class="result-top"><h3>${esc(p.name)}</h3><span class="result-status">${p.coauthor.length ? 'Firmayla ortak yayın' : p.topic.length + ' ilgili yayın'}</span></div>
        <p class="muted">${esc(p.institution)}</p>
        ${p.coauthor.length ? `<p><b>Firmayla ortak yayınlar</b></p><ul class="ac-pubs">${p.coauthor.map(work).join('')}</ul>` : ''}
        ${p.topic.length ? `<p><b>Konuyla ilgili yayınlar</b></p><ul class="ac-pubs">${p.topic.map(work).join('')}</ul>` : ''}
        <div class="result-links">${out(p.openalex, 'OpenAlex')}${p.orcid ? out(p.orcid, 'ORCID') : ''}<button type="button" class="text-button" data-yok="${esc(p.name)}">YÖK'te ara ve profil çıkar</button></div></article>`).join('');
      el('fm-result').innerHTML = `${(d.notes || []).map(n => `<p class="coverage-warning">${esc(n)}</p>`).join('')}${saved}
        <h3>${d.people.length} akademisyen <span class="muted">(OpenAlex, Türkiye'deki üniversiteler, son 8 yıl)</span></h3>${people || '<p class="muted">Bu terimlerle sonuç çıkmadı; terimleri değiştirip tekrar dene.</p>'}
        <p class="list-note">Öneriler yayın verisine dayanır, yapay zekâ kullanılmaz. Aynı ada sahip farklı kişiler olabilir; profili çıkarmadan önce YÖK'te doğrula.</p>`;
      el('fm-result').querySelectorAll('[data-open]').forEach(b => b.onclick = () => window.akademikAc(b.dataset.open));
      el('fm-result').querySelectorAll('[data-yok]').forEach(b => b.onclick = () => { mode(true); el('ac-q').value = b.dataset.yok; el('ac-form').requestSubmit(); });
    } catch (err) { el('fm-result').innerHTML = ''; fFail(err.message); }
  }
  api('/api/session').catch(() => null);
  fetch('/api/session').then(r => r.json()).then(d => { el('fm-total').textContent = d.firms.toLocaleString('tr-TR'); }).catch(() => {});
  loadSaved();
})();

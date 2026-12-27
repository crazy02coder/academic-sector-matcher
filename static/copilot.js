'use strict';
/* The general assistant: the "Asistan" button above "Rehber" and its side panel. app/akademik/copilot.py streams steps, cards,
   actions and a closing text; this file draws them and carries the actions out (opens a firm, starts a match, opens the new work
   panel). Every card keeps its own search and open rows. Buttons inside cards run a tool directly, without the model. */
(() => {
  const A = window.ASM, {$, $$, esc, safe, api, toast} = A, V = window.AsmVoice, root = document.documentElement;
  const STORE = 'asm-chat', OPENED = 'asm-chat-open', KEEP = 40, KEEP_CARDS = 8, wide = matchMedia('(min-width: 1360px)'), views = new WeakMap();
  let messages = [], focus = {}, before = null, request = null, voice = null, drawn = false, drawnFor = '', cfg = null, calling = false;
  let fab, panel, log, input, strip, live;
  const ICO = {send: '<path d="m4 12 16-8-6 16-2.5-6.5L4 12Z"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>', out: '<path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    chev: '<path d="m9 6 6 6-6 6"/>', find: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>', firm: '<path d="M4 20V9l5 3V9l5 3V5h6v15H4Z"/><path d="M8 16h.01M12 16h.01M16 16h.01"/>', uni: '<path d="m3 9 9-5 9 5-9 5-9-5Z"/><path d="M7 11.5V16c3 2.5 7 2.5 10 0v-4.5"/>',
    person: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.6-3.8 3.4-6 7-6s6.4 2.2 7 6"/>', team: '<circle cx="9" cy="9" r="3"/><path d="M3.5 19c.5-3 2.7-5 5.5-5s5 2 5.5 5M15.5 6.5a3 3 0 0 1 0 5.5M17.5 14.5c1.7.8 2.7 2.4 3 4.5"/>',
    call: '<path d="M4 10v4h3l6 4V6L7 10H4Z"/><path d="M17 9a4.5 4.5 0 0 1 0 6"/>', idea: '<path d="M9 17h6M10 20h4M8 14a5.5 5.5 0 1 1 8 0c-.7.8-1 1.7-1 3H9c0-1.3-.3-2.2-1-3Z"/>', doc: '<path d="M7 3h7l4 4v14H7V3Z"/><path d="M10 12h5M10 16h5"/>', link: '<path d="M4 16c4 0 4-8 8-8s4 8 8 8"/><circle cx="4" cy="16" r="1.5"/><circle cx="20" cy="16" r="1.5"/>'};
  const icon = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[k]}</svg>`;
  const call = (tool, args = {}) => ({tool, ...args}), n = x => Number(x || 0).toLocaleString('tr'), calm = () => A.calmMotion(), el = (tag, cls, html = '') => Object.assign(document.createElement(tag), {className: cls, innerHTML: html});
  const hit = (q, ...texts) => { const hay = A.foldTr(texts.join(' ')); return A.foldTr(q).split(' ').every(w => hay.includes(w)); };

  /** Answer text to HTML: paragraphs, lists, bold and links; everything else is escaped. */
  function rich(text) {
    const inline = s => esc(s).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    const out = []; let list = ''; const end = () => { if (list) out.push(`</${list}>`); list = ''; };
    for (const raw of String(text || '').split(/\r?\n/)) {
      const s = raw.trim(); if (!s) continue;
      const dot = s.match(/^[-*•]\s+(.*)/), num = s.match(/^(\d+)[.)]\s+(.*)/), kind = dot ? 'ul' : num ? 'ol' : '';
      if (kind !== list) { end(); if (kind) out.push(`<${kind}>`); list = kind; }
      out.push(dot ? `<li>${inline(dot[1])}</li>` : num ? `<li value="${num[1]}">${inline(num[2])}</li>` : `<p>${inline(s.replace(/^#+\s*/, ''))}</p>`);
    }
    end(); return out.join('');
  }
  /** Writes the text out quickly, by the clock. */
  function write(box, text) {
    clearInterval(box._t); if (calm() || document.hidden || text.length < 12) { box.innerHTML = rich(text); return; }
    const t0 = performance.now(), ms = Math.min(1100, 240 + text.length * 4);
    const tick = () => { const k = Math.ceil(text.length * Math.min(1, (performance.now() - t0) / ms)); let part = text; if (k < text.length) { part = text.slice(0, k).replace(/\*+$/, ''); if ((part.match(/\*\*/g) || []).length % 2) part += '**'; } else clearInterval(box._t); box.innerHTML = rich(part); };
    box._t = setInterval(tick, 32); tick();
  }

  /* ------------------------------------------------------------ the open page */
  function place() {
    const [kind, raw = ''] = location.hash.replace(/^#\/?/, '').split('/'), key = {firm: 'firm', uni: 'university', person: 'person'}[kind], out = {route: A.mode()};
    if (key && raw) { const name = $('#subject h2')?.textContent.trim(); out[key] = {id: decodeURIComponent(raw), name: name || ''}; }
    return out;
  }
  const here = () => { const p = place(); return p.firm || p.university || p.person; };
  /** Quick actions for the open page: [icon, label, call] or [icon, label, text to complete]. */
  function wishes() {
    const p = place();
    if (p.firm?.name) { const a = {name: p.firm.name}; return [['person', 'Uygun hocaları bul', call('firm_matches', {...a, kind: 'hoca'})], ['uni', 'Uygun üniversiteleri bul', call('firm_matches', {...a, kind: 'universite'})], ['doc', 'Patentlerini getir', call('firm_info', {...a, section: 'patent'})],
      ['link', 'Kimlerle çalışmış?', call('firm_info', {...a, section: 'universite'})], ['call', 'Hangi çağrıya başvurabilir?', call('open_calls')]]; }
    if (p.university?.name) { const a = {name: p.university.name}; return [['firm', 'Uygun firmaları bul', call('university_info', {...a, section: 'firma'})], ['link', 'Çalıştığı firmalar', call('university_info', {...a, section: 'ortak'})], ['doc', 'TÜBİTAK projeleri', call('university_info', {...a, section: 'proje'})], ['uni', 'Özetini çıkar', call('university_info', a)]]; }
    if (p.person?.name) { const a = {name: p.person.name}; return [['firm', 'Uygun firmaları bul', call('person_info', {...a, section: 'firma'})], ['call', 'Uyan çağrıları bul', call('person_info', {...a, section: 'cagri'})], ['doc', 'En çok atıf alan yayınları', call('person_info', {...a, section: 'yayin', sort: 'atif'})], ['person', 'Özetini çıkar', call('person_info', a)]]; }
    return [['firm', 'Bir konuda firma bul', '[mıknatıs] konusunda firma bul'], ['person', 'Bir firmaya hoca bul', '[Aselsan] için uygun hoca bul'], ['team', 'Hazır ekip kur', '[batarya yönetimi] için ekip kur'], ['call', 'Uyan çağrıları bul', '[görüntü işleme] için çağrı bul'], ['idea', 'Destek programları', call('open_calls')]];
  }
  function wish([ic, label, what]) { const b = el('button', '', `${icon(ic)}<span>${esc(label)}</span>`); b.type = 'button'; b.onclick = () => typeof what === 'string' ? fill(what) : ask(label, what); return b; }
  /** Puts a half-ready request into the box and selects the part in brackets. */
  function fill(text) { const a = text.indexOf('['), b = text.indexOf(']'); input.value = text.replace('[', '').replace(']', ''); grow(); busy(); input.focus(); if (a >= 0) input.setSelectionRange(a, b - 1); }
  function refresh() {
    if (!panel || panel.hidden) return;
    const h = here(), now = `${Boolean(messages.length)}|${A.mode()}|${h?.id || ''}|${h?.name || ''}`; if (now === drawnFor) return; drawnFor = now;
    $('.cp-place', panel).textContent = h ? h.name ? `${h.name} açık` : 'Sayfa açılıyor' : 'Sorun, ben yapayım'; input.placeholder = h?.name ? 'Bu sayfa için bir şey isteyin' : 'Örneğin mıknatıs konusunda firma bul';
    if (!messages.length) hello(); strip.replaceChildren(...(messages.length ? wishes().map(wish) : []));
    if (voice?.ws?.readyState === 1) voice.ws.send(JSON.stringify({type: 'page', page: place(), focus}));
  }
  function hello() {
    const name = here()?.name, box = el('div', 'cp-hello', `<h2>Ne yapalım?</h2><p>${name ? `<b>${esc(name)}</b> için ne isterseniz yazın.` : 'Firma, hoca, üniversite ya da konu yazın.'} Sayfayı ben açarım, bilgiyi ben getiririm.</p>
      <button type="button" class="cp-talk"><span class="cp-orb" aria-hidden="true"></span><span><b>Sesli konuş</b><small>Sizi karşılarım, sonra ne istediğinizi söylersiniz.</small></span>${V.svg('mic')}</button><div class="cp-starters"></div>`);
    $('.cp-talk', box).onclick = talk; $('.cp-starters', box).append(...wishes().map(wish));
    if (before?.messages.length) { const b = el('button', 'cp-link', 'Önceki sohbete dön'); b.type = 'button'; b.onclick = () => { ({messages, focus} = before); before = null; redraw(); save(); }; box.append(b); }
    log.replaceChildren(box);
  }

  /* ------------------------------------------------------------ what the assistant does in the page */
  const DO = {
    mode: a => A.setMode(a.mode, a.opts || {}), firm: a => A.openFirm(a.id), uni: a => A.openUni(a.id, a.tab || 'firms'), person: a => A.openPerson(a.id, a.name || ''), profile: a => A.startProfile(a.person), find: a => A.findPerson(a.name),
    bridge: a => A.bridge(a.a, {kind: 'firm', ...a.b}), work: a => A.newWork(a.a, a.b), guide: () => { close(); window.SectorMatcherRehber?.open(); },
  };
  async function run(a) { panel.classList.add('cp-away'); try { await DO[a.type]?.(a); } catch (err) { console.error(err); toast('error', 'Sayfa açılamadı', err.message); } }

  /* ------------------------------------------------------------ messages */
  const seen = m => m.seen || (m.cards || []).map(c => c.brief).filter(Boolean).join(' | ').slice(0, 1200);
  function save() {
    const kept = messages.filter(m => m.text || m.error || m.cards?.length), from = kept.length - KEEP_CARDS;
    const pack = cards => JSON.stringify({focus, messages: kept.map((m, i) => ({role: m.role, text: m.text || m.error || '', chips: m.chips, seen: seen(m), ...(cards && i >= from ? {cards: m.cards} : {})})).slice(-KEEP)}, (k, v) => k === 'email' ? undefined : v);
    try { localStorage.setItem(STORE, pack(true)); } catch { try { localStorage.setItem(STORE, pack(false)); } catch { /* storage is full or closed */ } }
  }
  function show(m, fresh = true) {
    const v = {el: el('div', `cp-msg ${m.role === 'user' ? 'cp-user' : 'cp-bot'}`)};
    if (m.role === 'user') v.el.textContent = m.text;
    else {
      v.el.innerHTML = '<div class="cp-text"></div><div class="cp-cards"></div><div class="cp-steps"></div><div class="cp-chips"></div>'; ['text', 'cards', 'steps', 'chips'].forEach(k => { v[k] = $(`.cp-${k}`, v.el); });
      m.cards ||= []; if (fresh && m.text) write(v.text, m.text); else v.text.innerHTML = rich(m.text); v.cards.append(...m.cards.map(c => cardView(c, fresh)));
    }
    views.set(m, v); log.append(v.el); if (m.role !== 'user') tips(m); return v;
  }
  function add(m) { if (!messages.length) log.replaceChildren(); messages.push(m); const v = show(m); if (messages.length === 1) refresh(); return v; }
  const follow = () => log.scrollTo({top: log.scrollHeight, behavior: 'auto'});
  const announce = text => { live.textContent = String(text || '').replace(/\*\*/g, ''); if (panel.hidden) fab.classList.add('news'); };
  function say(m, text) { text = String(text || '').trim(); if (!text || m.text === text) return; m.text = text; write(views.get(m).text, text); }
  function tips(m) { views.get(m).chips.replaceChildren(...(m.chips || []).map(c => { const label = typeof c === 'string' ? c : c.label, b = el('button', ''); b.type = 'button'; b.textContent = label; b.onclick = () => ask(label, c.call || null); return b; })); }
  function step(v, s) {
    let row = v.steps.querySelector(`[data-step="${CSS.escape(s.id)}"]`); if (s.state !== 'run') { row?.remove(); return; }
    if (!row) { row = el('div', 'cp-step', '<i class="cp-spin"></i><span></span>'); row.dataset.step = s.id; v.steps.append(row); }
    if (s.text) row.lastElementChild.textContent = s.text;
  }
  function fail(m, text, again) {
    const v = views.get(m), box = el('div', 'cp-error', `<span>${esc(text)}</span>`); m.error = text;
    if (again) { const b = el('button', 'cp-btn', 'Yeniden dene'); b.type = 'button'; b.onclick = () => ask(again.text, again.call); box.append(b); }
    v.el.insertBefore(box, v.steps);
  }
  /** One event from the server, for the chat and for the voice. */
  function receive(m, ev) {
    const v = views.get(m);
    if (ev.step) step(v, ev.step); else if (ev.say) say(m, ev.say); else if (ev.focus) focus = ev.focus;
    else if (ev.card) { m.cards.push(ev.card); v.cards.append(cardView(ev.card)); }
    else if (ev.action) run(ev.action); else if ('answer' in ev) { say(m, ev.answer); m.chips = ev.chips || []; tips(m); } else if (ev.error) fail(m, ev.error);
  }
  function busy() {
    panel.classList.toggle('busy', Boolean(request)); const b = $('.cp-send', panel), on = Boolean(request) && !input.value.trim();
    b.innerHTML = on ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>' : icon('send'); b.setAttribute('aria-label', on ? 'Durdur' : 'Gönder'); b.title = on ? 'Durdur' : 'Gönder';
  }
  const fresh = async () => (await (await fetch('/api/session')).json()).session_token;  // the token changes when the server restarts
  async function send(body, signal) {
    const post = token => fetch('/api/copilot/chat', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Session-Token': token}, signal, body: JSON.stringify(body)});
    let r = await post(A.state().token || await fresh()); if (r.status === 403) r = await post(await fresh());
    if (r.status === 404 || r.status === 405) throw new Error('Asistan sunucuda henüz yok. Uygulamayı bir kez yeniden başlatın.');
    if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(typeof d.detail === 'string' ? d.detail : `İstek tamamlanamadı (${r.status}).`); }
    return r;
  }
  async function events(r, each) {
    const reader = r.body.getReader(), dec = new TextDecoder(); let buf = '';
    for (;;) {
      const {value, done} = await reader.read(); if (done) return false; buf += dec.decode(value, {stream: true});
      for (let i; (i = buf.indexOf('\n\n')) >= 0;) { const part = buf.slice(0, i); buf = buf.slice(i + 2); if (!part.startsWith('data: ')) continue; const ev = JSON.parse(part.slice(6)); if (ev.done) return true; each(ev); }
    }
  }
  async function ask(text, what = null) {
    text = String(text || '').trim(); if (!text && !what) return; open(false); request?.abort();  // a new request replaces the running one
    const history = messages.slice(-12).map(m => ({role: m.role === 'user' ? 'user' : 'assistant', text: (m.text || '').slice(0, 900), seen: seen(m)}));
    const asked = add({role: 'user', text}), m = {role: 'assistant', text: '', cards: [], chips: []}, v = add(m);
    // The question goes to the top and the answer fills the space below it: nothing jumps while cards arrive.
    $$('.cp-msg', log).forEach(x => { x.style.minHeight = ''; }); v.el.style.minHeight = `${Math.max(0, log.clientHeight - asked.el.offsetHeight - 44)}px`;
    log.scrollTo({top: asked.el.offsetTop - 14, behavior: calm() ? 'auto' : 'smooth'}); v.el.classList.add('busy');
    const ctl = request = new AbortController(); busy(); save();
    try { const r = await send({message: text, history, page: place(), focus, call: what}, ctl.signal), done = await events(r, ev => receive(m, ev)); if (!done && !ctl.signal.aborted) throw new Error('Bağlantı yarıda kesildi.'); }
    catch (err) { if (!ctl.signal.aborted) fail(m, err instanceof TypeError ? 'Sunucuya ulaşılamıyor.' : err.message, {text, call: what}); }
    v.el.classList.remove('busy'); v.steps.replaceChildren(); if (ctl.signal.aborted && !m.text && !m.cards.length) say(m, 'Durdurdum.');
    if (request === ctl) { request = null; busy(); announce(m.text || m.error); } save();
  }

  /* ------------------------------------------------------------ cards */
  // Two zones, head ("h") and list ("b"): typing in the search box redraws the list only.
  const on = (v, fn) => { v[v.zone].push(fn); return `data-cp="${v.zone}${v[v.zone].length - 1}"`; };
  const btn = (v, label, fn, cls = 'cp-btn') => `<button type="button" class="${cls}" ${on(v, fn)}>${esc(label)}</button>`;
  const ext = (url, label) => safe(url) ? `<a class="cp-btn" href="${esc(safe(url))}" target="_blank" rel="noopener">${icon('out')}${esc(label)}</a>` : '';
  const face = f => f ? A.logo(f.kind, f, 'sm') : '';
  const acts = (v, x) => (x.acts || []).map(a => btn(v, a.label, () => a.go ? run(a.go) : ask(x.title && a.call ? `${x.title}: ${a.label.toLocaleLowerCase('tr')}` : a.label, a.call))).join('');
  const heading = v => { const c = v.card, k = c.total || c.items?.filter(x => !x.head).length || 0; return `${c.face ? face(c.face) : ''}<div class="cp-title"><b>${esc(c.title)}${c.kind === 'list' && k > 1 ? `<em>${n(k)}</em>` : ''}</b>${c.sub ? `<small>${esc(c.sub)}</small>` : ''}</div>${c.go ? btn(v, 'Sayfada aç', () => run(c.go), 'cp-link') : ''}`; };
  function row(v, x) {
    if (x.head) return `<h5>${esc(x.head)}</h5>`;
    const key = v.card.items.indexOf(x), main = x.call ? () => ask(x.title, x.call) : x.go ? () => run(x.go) : null, extra = x.more || x.tags?.length || x.links?.length || x.acts?.length, opened = v.open.has(key);
    const flip = () => { if (!v.open.delete(key)) v.open.add(key); v.list(); $(`[data-row="${key}"] .cp-flip`, v.el)?.focus({preventScroll: true}); }, tag = main || extra ? 'button' : safe(x.url) ? 'a' : 'div';
    const attrs = tag === 'button' ? `type="button" ${on(v, main || flip)}` : tag === 'a' ? `href="${esc(safe(x.url))}" target="_blank" rel="noopener"` : '';
    return `<div class="cp-row${opened ? ' open' : ''}" data-row="${key}"><div class="cp-line"><${tag} class="cp-main" ${attrs}>${face(x.face)}<span class="cp-what"><b>${esc(x.title)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span>${x.badge ? `<span class="cp-badge">${esc(x.badge)}</span>` : ''}${x.num ? `<span class="cp-num"><b>${esc(x.num[0])}</b><small>${esc(x.num[1])}</small></span>` : ''}</${tag}>
      ${extra ? `<button type="button" class="cp-flip" aria-expanded="${opened}" aria-label="${esc(x.title)}: ayrıntı" ${on(v, flip)}>${icon('chev')}</button>` : ''}</div>
      ${opened ? `<div class="cp-more">${x.more ? `<p>${esc(x.more)}</p>` : ''}${x.tags?.length ? `<div class="cp-tags">${x.tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}${x.links?.length ? `<ul>${x.links.map(l => `<li>${safe(l.url) ? `<a href="${esc(safe(l.url))}" target="_blank" rel="noopener">${esc(l.title)}</a>` : esc(l.title)}${l.year ? ` <span class="cp-dim">${esc(l.year)}</span>` : ''}</li>`).join('')}</ul>` : ''}<div class="cp-acts">${ext(x.url, 'Kaynağı aç')}${acts(v, x)}</div></div>` : ''}</div>`;
  }
  const CARDS = {
    list: {
      tools: v => {
        const plain = v.card.items.filter(x => !x.head), sorts = [['', 'Sıra'], ...(plain.some(x => x.year) ? [['yil', 'Yeni']] : []), ...(plain.some(x => x.cites) ? [['atif', 'Atıf']] : []), ...(plain.some(x => x.face) ? [['ad', 'Ad']] : [])];
        return plain.length < 7 ? '' : `<label class="cp-find">${icon('find')}<input type="search" data-cpq placeholder="Listede ara" aria-label="Listede ara" autocomplete="off"></label>${sorts.length > 1 ? `<div class="cp-seg" role="group" aria-label="Sırala">${sorts.map(([k, l]) => `<button type="button" aria-pressed="${v.sort === k}" ${on(v, () => { const q = v.q; v.sort = k; v.more = 0; v.head(); const i = $('[data-cpq]', v.el); if (i) i.value = q; v.list(); })}>${l}</button>`).join('')}</div>` : ''}`;
      },
      body: v => {
        let rows = v.card.items.filter(x => x.head ? !v.q && !v.sort : !v.q || hit(v.q, x.title, x.sub, (x.tags || []).join(' ')));
        if (v.sort === 'ad') rows = [...rows].sort((a, b) => a.title.localeCompare(b.title, 'tr')); if (v.sort === 'yil') rows = [...rows].sort((a, b) => (+b.year || 0) - (+a.year || 0)); if (v.sort === 'atif') rows = [...rows].sort((a, b) => (b.cites || 0) - (a.cites || 0));
        const k = 7 + v.more * 24; return (rows.length ? rows.slice(0, k).map(x => row(v, x)).join('') : '<p class="cp-none">Eşleşen kayıt yok.</p>') + (rows.length > k ? `<button type="button" class="cp-rest" ${on(v, () => { v.more++; v.list(); })}>${n(rows.length - k)} tane daha göster</button>` : '');
      },
    },
    facts: {body: v => { const c = v.card; return `${c.about ? `<p class="cp-about">${esc(c.about)}</p>` : ''}<dl class="cp-dl">${c.rows.map(([k, x]) => `<div><dt>${esc(k)}</dt><dd>${esc(x)}</dd></div>`).join('')}</dl>
      ${c.tags?.length ? `<div class="cp-tags">${c.tags.map(t => `<button type="button" title="Bu konuda firma ve hoca bul" ${on(v, () => ask(`${t} konusunda kimler çalışıyor?`, call('search_topic', {query: t, kind: 'ekip'})))}>${esc(t)}</button>`).join('')}</div>` : ''}<div class="cp-acts">${acts(v, c)}${ext(c.url, 'Web sitesi')}</div>`; }},
  };
  function cardView(card, isNew = true) {
    const kind = CARDS[card.kind], box = el('article', `cp-card cp-k-${card.kind}${isNew ? ' cp-new' : ''}`, '<header class="cp-top"></header><div class="cp-tools"></div><div class="cp-body"></div>'); if (!kind) { box.hidden = true; return box; }
    const [top, tools, body] = box.children, v = {card, el: box, q: '', sort: '', more: 0, open: new Set(), h: [], b: [], zone: 'h'};
    v.head = () => { v.zone = 'h'; v.h = []; top.innerHTML = heading(v); tools.innerHTML = kind.tools?.(v) || ''; tools.hidden = !tools.innerHTML; };
    v.list = () => { v.zone = 'b'; v.b = []; body.innerHTML = kind.body(v) + (card.note ? `<p class="cp-foot">${esc(card.note)}</p>` : ''); };
    box.addEventListener('click', e => { const t = e.target.closest('[data-cp]'); if (t) v[t.dataset.cp[0]][+t.dataset.cp.slice(1)]?.(); });
    box.addEventListener('input', e => { if (e.target.matches('[data-cpq]')) { v.q = e.target.value.trim(); v.more = 0; v.list(); } });
    try { v.head(); v.list(); } catch (err) { console.error('Assistant card failed', err); box.hidden = true; }  // one broken card must not stop the chat
    return box;
  }

  /* ------------------------------------------------------------ voice: the same tools through /ws/assistant */
  class Talk extends V.Assistant {
    render() {  // runs inside the constructor of Assistant
      this.messages = messages.filter(m => m.text).slice(-24).map(m => ({speaker: m.role === 'user' ? 'user' : 'assistant', text: m.text.slice(0, 600)}));
      this.root.innerHTML = `<canvas class="va-orb" aria-hidden="true"></canvas><div class="va-id"><b class="va-name">${esc(cfg?.name || 'Asistan')}</b><span class="va-status" role="status"></span></div>
        <button type="button" class="cp-icon va-mic" aria-label="Mikrofonu kapat ya da aç" title="Mikrofonu kapat ya da aç" hidden>${V.svg('mic')}</button><button type="button" class="cp-icon va-end" aria-label="Sesli konuşmayı bitir" title="Sesli konuşmayı bitir" hidden>${V.svg('stop')}</button>`;
      $('.va-mic', this.root).onclick = () => this.setMuted(!this.muted); $('.va-end', this.root).onclick = () => this.stop();
    }
    async hello() { return {token: await fresh(), page: place(), focus}; }
    turn() { if (!this.reply) { this.reply = {role: 'assistant', text: '', cards: [], chips: []}; add(this.reply); } return this.reply; }
    onMessage(e) { if (!/^\{"type":\s*"copilot"/.test(e.data)) { super.onMessage(e); return; } receive(this.turn(), JSON.parse(e.data)); follow(); }
    bubble(speaker, text, partial) {
      if (!text) return; const user = speaker === 'user';
      if (user && !this.heard) { this.reply = null; this.heard = {role: 'user', text}; add(this.heard); }
      const m = user ? this.heard : this.turn(); m.text = text; if (user) views.get(m).el.textContent = text; else { clearInterval(views.get(m).text._t); views.get(m).text.innerHTML = rich(text); } follow();
      if (partial) return; this.messages.push({speaker: user ? 'user' : 'assistant', text}); if (user) this.heard = null; else this.reply = null; save();
    }
    addNote(text, error, once) { if (once && log.lastElementChild?.textContent === text) return; const p = el('p', `cp-note${error ? ' err' : ''}`); p.textContent = text; log.append(p); follow(); }
    stop() { super.stop(); if (voice !== this) return; voice = null; this.root.remove(); panel.classList.remove('talking'); }
  }
  async function talk() {
    if (voice) { voice.stop(); return; } if (calling) return; calling = true;  // a second click must not open a second session
    try {
      try { cfg = await api('/api/settings/assistant'); } catch { /* the server answers when the session opens */ }
      if (cfg && !cfg.ready) { toast('warn', 'Gemini anahtarı gerekli', 'Sesli konuşmak için Ayarlar sayfasında Gemini anahtarı girin.', 7000); return; }
      if (panel.hidden) return;
      const box = el('div', 'cp-voice'); box.dataset.state = 'idle'; $('.cp-form', panel).prepend(box); panel.classList.add('talking'); voice = new Talk(box); voice.orb.paint(cfg?.color); voice.start(true);
    } finally { calling = false; }
  }

  /* ------------------------------------------------------------ panel */
  const grow = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 150)}px`; };
  function submit() { const text = input.value.trim(); if (!text) { request?.abort(); return; } input.value = ''; grow(); busy(); if (voice?.ws?.readyState === 1) voice.ws.send(JSON.stringify({type: 'text', text})); else ask(text); }
  function redraw() { drawn = true; drawnFor = ''; log.replaceChildren(); messages.forEach(m => show(m, false)); refresh(); log.scrollTop = log.scrollHeight; }
  const layout = () => window.dispatchEvent(new Event('resize'));  // the map and the scenes measure themselves again
  function open(type = true) {
    if (root.classList.contains('tour-on')) return;  // the guide is running
    if (panel.hidden) {
      $('#guidePanel')?.setAttribute('hidden', ''); $('#guideFab')?.setAttribute('aria-expanded', 'false');
      panel.hidden = false; root.classList.add('cp-open'); fab.setAttribute('aria-expanded', 'true'); fab.classList.remove('news'); try { sessionStorage.setItem(OPENED, '1'); } catch { /* not remembered */ }
      if (drawn) refresh(); else redraw(); layout();
    }
    panel.classList.remove('cp-away'); if (type && matchMedia('(pointer: fine)').matches) input.focus({preventScroll: true});
  }
  function close() {
    if (panel.hidden) return; const inside = panel.contains(document.activeElement); voice?.stop();
    panel.hidden = true; root.classList.remove('cp-open'); fab.setAttribute('aria-expanded', 'false'); try { sessionStorage.removeItem(OPENED); } catch { /* not remembered */ } layout(); if (inside) fab.focus({preventScroll: true});
  }
  function mount() {
    fab = el('button', 'copilot-fab', '<span class="cp-orb" aria-hidden="true"></span><span>Asistan</span>'); fab.id = 'copilotFab'; fab.type = 'button'; fab.setAttribute('aria-controls', 'copilot'); fab.setAttribute('aria-expanded', 'false');
    panel = el('aside', 'copilot', `<header class="cp-head"><span class="cp-orb" aria-hidden="true"></span><div><b>Asistan</b><small class="cp-place"></small></div><button type="button" class="cp-icon" data-cp-new title="Yeni sohbet" aria-label="Yeni sohbet">${icon('plus')}</button><button type="button" class="cp-icon" data-cp-close title="Kapat" aria-label="Asistanı kapat">${icon('x')}</button></header>
      <div class="cp-log" tabindex="-1"></div><button type="button" class="cp-peek">Açılan sayfayı göster</button><div class="cp-strip" role="group" aria-label="Bu sayfa için öneriler"></div>
      <form class="cp-form"><div class="cp-box"><textarea rows="1" maxlength="4000" aria-label="Asistana yaz"></textarea><button type="button" class="cp-icon cp-mic" title="Sesli konuş" aria-label="Sesli konuş">${V.svg('mic')}</button><button type="submit" class="cp-send"></button></div></form><p class="sr-only" role="status"></p>`);
    panel.id = 'copilot'; panel.hidden = true; panel.setAttribute('aria-label', 'Asistan'); document.body.append(fab, panel);
    log = $('.cp-log', panel); strip = $('.cp-strip', panel); input = $('textarea', panel); live = $('.sr-only', panel); busy();
    fab.onclick = () => open(); $('[data-cp-close]', panel).onclick = close; $('.cp-peek', panel).onclick = close; $('.cp-mic', panel).onclick = talk;
    $('[data-cp-new]', panel).onclick = () => { request?.abort(); voice?.stop(); if (messages.length) before = {messages, focus}; messages = []; focus = {}; redraw(); save(); input.focus(); };
    $('.cp-form', panel).onsubmit = e => { e.preventDefault(); submit(); }; input.addEventListener('input', () => { grow(); busy(); });
    input.addEventListener('keydown', e => {
      if (e.isComposing) return; if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
      if (e.key === 'ArrowUp' && !input.value) { const last = messages.findLast?.(m => m.role === 'user'); if (last) { e.preventDefault(); input.value = last.text; grow(); busy(); } }
    });
    panel.addEventListener('keydown', e => { if (e.key !== 'Escape') return; e.stopPropagation(); if (e.target.matches('[data-cpq]') && e.target.value) return; if (request) request.abort(); else close(); });
    let t = 0; const later = () => { t ||= setTimeout(() => { t = 0; refresh(); }, 160); };  // at most a few times a second while a scene draws addEventListener('popstate', later);
    new MutationObserver(later).observe($('#content'), {childList: true, subtree: true});  // pages change without a hashchange event
    try { const d = JSON.parse(localStorage.getItem(STORE) || '{}'); messages = Array.isArray(d.messages) ? d.messages : []; focus = d.focus || {}; } catch { messages = []; }
    let again = false; try { again = sessionStorage.getItem(OPENED) === '1'; } catch { /* starts closed */ } if (again && wide.matches) open(false);
  }

  /* ------------------------------------------------------------ settings card */
  const TONE = {samimi: 'Samimi', resmi: 'Resmî', 'neşeli': 'Neşeli', sakin: 'Sakin'}, SHADE = {mavi: 'Mavi', turkuaz: 'Turkuaz', mor: 'Mor', turuncu: 'Turuncu', 'yeşil': 'Yeşil', gece: 'Gece'};
  A.assistantCard = async box => {
    try { cfg = await api('/api/settings/assistant'); } catch (err) { if (box.isConnected) box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; return; }
    if (!box.isConnected) return; const group = (g, label) => `<optgroup label="${label}">${cfg.voices.filter(v => v.gender === g).map(v => `<option value="${v.id}" ${v.id === cfg.voice ? 'selected' : ''}>${esc(v.label)}, ${esc(v.style)}</option>`).join('')}</optgroup>`;
    box.innerHTML = `<form class="set-form as-form" autocomplete="off"><label><span>Adı</span><input name="name" maxlength="40" value="${esc(cfg.name)}"></label>
      <label><span>Sesi</span><select name="voice">${group('kadın', 'Kadın sesleri')}${group('erkek', 'Erkek sesleri')}</select></label>
      <label><span>Konuşma tonu</span><select name="tone">${cfg.tones.map(t => `<option value="${esc(t)}" ${t === cfg.tone ? 'selected' : ''}>${esc(TONE[t] || t)}</option>`).join('')}</select></label>
      <label><span>Hitap</span><select name="address"><option value="siz" ${cfg.address === 'siz' ? 'selected' : ''}>Siz</option><option value="sen" ${cfg.address === 'sen' ? 'selected' : ''}>Sen</option></select></label>
      <fieldset class="as-colors"><legend>Rengi</legend>${cfg.colors.map(c => `<label title="${esc(SHADE[c] || c)}"><input type="radio" name="color" value="${esc(c)}" aria-label="${esc(SHADE[c] || c)}" ${c === cfg.color ? 'checked' : ''}><i style="--h:${V.HUES[c]};--l:${c === 'gece' ? 30 : 52}%"></i></label>`).join('')}</fieldset>
      <label class="as-wide"><span>Ek istek (isteğe bağlı)</span><input name="extra" maxlength="600" value="${esc(cfg.extra)}" placeholder="Örneğin önce Ankara'daki firmaları öner"></label>
      <div class="set-acts as-wide"><button class="primary" type="submit">Kaydet</button><button type="button" class="btn" data-as-play ${cfg.ready ? '' : 'disabled'}>Sesi dene</button></div>
      <p class="muted small as-wide" data-as-status role="status">${cfg.ready ? '' : 'Sesli konuşma için Gemini anahtarı gerekir.'}</p></form>`;
    const form = $('form', box), status = t => { $('[data-as-status]', box).textContent = t; }, play = $('[data-as-play]', box), read = () => Object.fromEntries(new FormData(form)); let player = null;
    form.onsubmit = async e => { e.preventDefault(); status('Kaydediliyor…'); try { cfg = await api('/api/settings/assistant', read()); status('Kaydedildi. Yeni konuşmalarda geçerli.'); } catch (err) { status(err.message); } };
    play.onclick = async () => {
      if (player && !player.paused) { player.pause(); play.textContent = 'Sesi dene'; return; } play.disabled = true; status('Ses hazırlanıyor…');
      try {
        const r = await fetch('/api/settings/assistant/preview', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Session-Token': await fresh()}, body: JSON.stringify(read())});
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || 'Ses örneği alınamadı.'); if (player) URL.revokeObjectURL(player.src);
        player = new Audio(URL.createObjectURL(await r.blob())); player.onended = () => { play.textContent = 'Sesi dene'; status(''); }; await player.play(); play.textContent = 'Durdur'; status('Kaydetmeden önce başka ses ve tonları deneyebilirsiniz.');
      } catch (err) { status(err.message || 'Ses örneği alınamadı.'); } finally { play.disabled = false; }
    };
  };
  window.SectorMatcherAsistan = {open: () => open(), close, ask}; mount();
  const set = $('#asst-body'); if (set) A.assistantCard(set);
})();

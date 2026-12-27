'use strict';
/* Every <select> of the site gets the same list: a button, and a panel with search, counts and a tick on the chosen row.
   The native select stays in the page and keeps the value, so the code that reads or listens to it does not change.
   New selects are found by themselves; nothing has to be called. */
(() => {
  const fold = s => String(s ?? '').toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const VALUE = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>', TICK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>', GLASS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>';
  let open = null, n = 0;

  /** "Ankara (1.204)" is shown as a name with its count at the end of the row. */
  const read = o => { const m = o.textContent.trim().match(/^(.*\S)\s+\((\d[\d.]*)\)$/); return {o, text: m ? m[1] : o.textContent.trim(), count: m ? m[2] : '', group: o.parentElement.tagName === 'OPTGROUP' ? o.parentElement.label : ''}; };

  function dress(sel) {
    if (sel._dressed || sel.multiple || sel.size > 1) return;
    sel._dressed = true;
    const box = document.createElement('x-select'), btn = document.createElement('button'), label = sel.closest('label')?.querySelector('span')?.textContent.trim() || '';
    btn.type = 'button'; btn.className = 'xs-btn'; btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = `<b></b>${ARROW}`;
    sel.before(box); box.append(btn, sel);
    sel.classList.add('xs-native'); sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');
    const paint = () => {
      const cur = sel.selectedOptions[0], name = sel.getAttribute('aria-label') || label, text = cur ? read(cur).text : '—';
      btn.firstChild.textContent = text; btn.disabled = sel.disabled; btn.classList.toggle('set', Boolean(VALUE.get.call(sel)));
      btn.setAttribute('aria-label', name ? `${name}: ${text}` : text);
    };
    Object.defineProperty(sel, 'value', {configurable: true, get() { return VALUE.get.call(sel); }, set(v) { VALUE.set.call(sel, v); paint(); }});
    sel.addEventListener('change', paint); sel.form?.addEventListener('reset', () => setTimeout(paint));
    new MutationObserver(paint).observe(sel, {childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'label', 'selected']});
    btn.onclick = e => { e.preventDefault(); e.stopPropagation(); open?.sel === sel ? close() : show(sel, btn); };
    btn.onkeydown = e => { if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); show(sel, btn); } };
    paint();
  }

  function show(sel, btn) {
    close(false);
    const rows = [...sel.options].filter(o => !o.hidden).map(read), find = rows.length > 10, id = `xs${++n}`, pop = document.createElement('div');
    pop.className = `xs-pop${sel.closest('.atlas-side') ? ' dark' : ''}`;
    pop.innerHTML = `${find ? `<label class="xs-find">${GLASS}<input type="text" autocomplete="off" spellcheck="false" placeholder="Yazarak süzün" aria-label="Listede ara" role="combobox" aria-expanded="true" aria-controls="${id}"></label>` : ''}<div class="xs-list" id="${id}" role="listbox" tabindex="-1"></div>`;
    document.body.append(pop);
    const list = pop.querySelector('.xs-list'), input = pop.querySelector('input'), keys = input || list;
    let shown = [], at = -1, typed = '', typedAt = 0;
    const mark = (i, scroll = true) => {
      list.children.length && list.querySelector('.at')?.classList.remove('at'); at = i;
      const el = list.querySelector(`[data-i="${i}"]`);
      if (el) { el.classList.add('at'); keys.setAttribute('aria-activedescendant', el.id); if (scroll) el.scrollIntoView({block: 'nearest'}); }
    };
    const draw = q => {
      const w = fold(q).trim(); let group = '';
      shown = rows.filter(r => !w || fold(r.text).split(/\s+/).some(x => x.startsWith(w)) || fold(r.text).includes(w));
      list.innerHTML = shown.map((r, i) => {
        const head = r.group && r.group !== group ? `<p>${esc(group = r.group)}</p>` : '', on = r.o.selected;
        return `${head}<div role="option" id="${id}-${i}" data-i="${i}" aria-selected="${on}"${r.o.disabled ? ' aria-disabled="true"' : ''}><span>${esc(r.text)}</span>${r.count ? `<em>${esc(r.count)}</em>` : ''}${on ? TICK : ''}</div>`;
      }).join('') || '<p class="none">Eşleşen seçenek yok</p>';
      const cur = shown.findIndex(r => r.o.selected);
      mark(w || cur < 0 ? 0 : cur);
    };
    const place = () => {
      const r = btn.getBoundingClientRect(), w = Math.min(innerWidth - 16, Math.max(r.width, find ? 260 : 200)), below = innerHeight - r.bottom - 14, above = r.top - 14, up = below < 260 && above > below;
      pop.style.width = `${w}px`; pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`; pop.style.maxHeight = `${Math.min(380, up ? above : below)}px`;
      pop.style.top = up ? '' : `${r.bottom + 6}px`; pop.style.bottom = up ? `${innerHeight - r.top + 6}px` : ''; pop.classList.toggle('up', up);
    };
    const pick = i => {
      const r = shown[i]; if (!r || r.o.disabled) return;
      const changed = !r.o.selected; r.o.selected = true; close();
      if (changed) { sel.dispatchEvent(new Event('input', {bubbles: true})); sel.dispatchEvent(new Event('change', {bubbles: true})); }
    };
    pop.onkeydown = e => {
      const last = shown.length - 1, go = {ArrowDown: Math.min(last, at + 1), ArrowUp: Math.max(0, at - 1), PageDown: Math.min(last, at + 8), PageUp: Math.max(0, at - 8), ...(input ? {} : {Home: 0, End: last})}[e.key];
      if (go !== undefined) { e.preventDefault(); mark(go); }
      else if (e.key === 'Enter' || e.key === ' ' && !input) { e.preventDefault(); e.stopPropagation(); pick(at); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') close();
      else if (!input && e.key.length === 1) { typed = Date.now() - typedAt > 900 ? e.key : typed + e.key; typedAt = Date.now(); const i = shown.findIndex(r => fold(r.text).startsWith(fold(typed))); if (i >= 0) mark(i); }
    };
    if (input) input.oninput = () => draw(input.value);
    list.onpointermove = e => { const el = e.target.closest('[data-i]'); if (el && +el.dataset.i !== at) mark(+el.dataset.i, false); };
    list.onclick = e => { const el = e.target.closest('[data-i]'); if (el) pick(+el.dataset.i); };
    open = {sel, btn, pop, place}; btn.setAttribute('aria-expanded', 'true'); btn.classList.add('open');
    draw(''); place(); keys.focus({preventScroll: true});
    list.querySelector('.at')?.scrollIntoView({block: 'center'});
  }
  function close(focus = true) {
    if (!open) return;
    const {btn, pop} = open; open = null;
    btn.setAttribute('aria-expanded', 'false'); btn.classList.remove('open');
    pop.classList.add('out'); setTimeout(() => pop.remove(), 120);
    if (focus && btn.isConnected) btn.focus({preventScroll: true});
  }
  document.addEventListener('pointerdown', e => { if (open && !open.pop.contains(e.target) && !open.btn.contains(e.target)) close(false); }, true);
  window.addEventListener('scroll', e => { if (!open || open.pop.contains(e.target)) return; if (open.btn.isConnected) open.place(); else close(false); }, true);
  window.addEventListener('resize', () => close(false));

  const all = root => root.querySelectorAll?.('select').forEach(dress);
  new MutationObserver(list => { list.forEach(m => m.addedNodes.forEach(x => { if (x.nodeType === 1) x.tagName === 'SELECT' ? dress(x) : all(x); })); if (open && !open.btn.isConnected) close(false); })
    .observe(document.documentElement, {childList: true, subtree: true});
  all(document);
})();

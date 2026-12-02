/* TÜRKAK ASİST — akredite Deney (T) ve Kalibrasyon (K) laboratuvarları → akredite.json
 *
 * Kullanım (elle, bir kez):
 *   1. Chrome'da https://asist.turkak.org.tr/tr/accreditation/accreditationagencysearch aç.
 *   2. F12 → Console → bu dosyanın tamamını yapıştır → Enter.
 *   3. Bitince akredite.json iner (birkaç dakika); dosyayı projede data/akredite.json olarak koy.
 *   4. Kapsam için: .venv/bin/python scripts/turkak_scope.py  (sertifika PDF'lerini indirip metnini ekler).
 *   Ara kayıt: konsolda tkSave() yazarsan o ana kadar toplananlar iner. Durdurmak: tkStop().
 *
 * Kaynak: TÜRKAK ASİST "Akredite Kuruluş Arama" (herkese açık). Siteyi yormamak için istekler arasında bekler,
 * kapsam sayfaları en çok 3'er 3'er açılır. Arama 401/403 verirse: Network → Search isteği → sağ tık →
 * Copy as fetch → içindeki "headers" nesnesini aşağıdaki H'ye yapıştırıp yeniden çalıştır.
 */
(async () => {
  const API = 'https://api.turkak.org.tr/Accreditation/api/v1/AccreditationAgencySearch';
  const PREVIEW = id => `https://asist.turkak.org.tr/tr/accreditation/accreditation-certificate/search/${id}`;
  const H = {'Content-Type': 'application/json'};
  const TYPES = ['T', 'K'];              // T = Deney, K = Kalibrasyon
  const WAIT = 350, PARALLEL = 3, SCOPE_CHARS = 6000;
  const SCOPE = false;                   // true = kapsamı sertifika sayfasından oku (çok yavaş). Varsayılan: kapsamı
                                         // scripts/turkak_scope.py PDF'lerden doldurur (hızlı)
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let stop = false;
  window.tkStop = () => { stop = true; console.log('Duruyor…'); };
  const out = {source: 'TÜRKAK ASİST — Akredite Kuruluş Arama', url: 'https://asist.turkak.org.tr/tr/accreditation/accreditationagencysearch',
               fetched: new Date().toISOString().slice(0, 10), types: TYPES, labs: []};
  window.tkSave = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], {type: 'application/json'}));
    a.download = 'akredite.json'; a.click();
  };
  const post = async (url, body) => {
    for (let i = 0; i < 3; i++) {
      const r = await fetch(url, {method: 'POST', headers: H, body: JSON.stringify(body)});
      if (r.ok) return r.json();
      if (r.status === 401 || r.status === 403) throw new Error(`HTTP ${r.status}: başlıkları (H) Network'teki istekten kopyala`);
      await sleep(2000 * (i + 1));
    }
    throw new Error('3 denemede yanıt yok: ' + url);
  };
  // Yanıt biçimi belgelenmemiş: içinde ID taşıyan ilk diziyi bul
  const rowsOf = d => Array.isArray(d) ? d : Object.values(d || {}).map(rowsOf).find(a => a?.length && a[0]?.ID) || [];

  // 1) Liste (sayfa sayfa)
  const seen = new Map();
  for (let skip = 0; !stop; ) {
    const d = await post(`${API}/Search`, {InstitutionTypes: TYPES, SubInstitution: [], LangCode: 'tr', InstitutionName: '', Keyword: '', Skip: skip});
    const rows = rowsOf(d).filter(r => !seen.has(r.ID));
    if (!rows.length) break;
    rows.forEach(r => seen.set(r.ID, r));
    skip += 1;  // Skip = sayfa numarası (sayfa başına 20 kayıt), kayıt sayısı değil
    console.log(`Liste: ${seen.size}`);
    await sleep(WAIT);
  }
  const active = [...seen.values()].filter(r => /aktif/i.test(r.StatusName || '') || r.AccreditationStatusType === 1);
  console.log(`Toplam ${seen.size}, aktif ${active.length}. Ayrıntı ve kapsam alınıyor…`);

  // 2) Kapsam: sertifika önizlemesi aynı sitede; gizli iframe'de açılıp metni okunur
  const scopeOf = (id, code) => new Promise(resolve => {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:-9999px;width:1200px;height:900px';
    f.src = PREVIEW(id);
    document.body.appendChild(f);
    const t0 = Date.now();
    const tick = setInterval(() => {
      let text = '';
      try { text = f.contentDocument?.body?.innerText || ''; } catch { /* yükleniyor */ }
      const ready = text.length > 400 && text.split(code).length > 2;  // kod ikinci kez = Ek (kapsam) başladı
      if (ready || Date.now() - t0 > 25000) {
        clearInterval(tick);
        setTimeout(() => {  // tablo tam dolsun
          try { text = f.contentDocument?.body?.innerText || text; } catch { /* */ }
          f.remove();
          const ek = text.split(code).slice(2).join(' ');
          const lines = [...new Set(ek.split('\n').map(s => s.replace(/\s+/g, ' ').trim())
            .filter(s => /[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/.test(s) && !/^(Laboratuvarda|Açıklamalar|Ölçüm|Genişletilmiş)/.test(s)))];
          resolve(lines.join(' | ').slice(0, SCOPE_CHARS));
        }, ready ? 800 : 0);
      }
    }, 500);
  });

  // 3) Her laboratuvar: ayrıntı (il, standart, geçerlilik) + kapsam
  let next = 0, done = 0;
  const worker = async () => {
    while (!stop && next < active.length) {
      const r = active[next++];
      let det = {};
      try { det = (await post(`${API}/DetailService/tr`, r)).Detail || {}; } catch (e) { console.warn(r.Code, e.message); }
      const scope = SCOPE ? await scopeOf(r.ID, r.Code) : '';
      out.labs.push({id: r.ID, code: r.Code, name: r.DisplayTitle, status: r.StatusName, decision: r.DecisionDate,
        type: /-K$/.test(r.Code) ? 'Kalibrasyon' : 'Deney', city: det.CityName || '', address: det.FullAddress || '',
        standard: det.StandardCode || '', validity: det.ValidityDateString || '', website: (det.Website || '').replace(/^\[([^\]]+)\].*$/, '$1'),
        email: det.EMail || '', cert: det.HTMLPreviewLink || PREVIEW(r.ID),
        esign: (det.ShowTRCert || '').split('/').pop(), scope});
      if (++done % 25 === 0) console.log(`Kapsam: ${done}/${active.length}`);
      await sleep(WAIT);
    }
  };
  await Promise.all(Array.from({length: PARALLEL}, worker));
  console.log(`Bitti: ${out.labs.length} laboratuvar (${out.labs.filter(l => l.scope).length} tanesinde kapsam var).`);
  window.tkSave();
})().catch(e => console.error('TÜRKAK:', e.message));

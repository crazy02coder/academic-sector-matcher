/* Rehber: uygulamayı adım adım anlatan turlar (driver.js üzerinde; Akademik İz rehberiyle aynı düzen).
 *
 * Her adım ekrandaki bir bölümü öne çıkarır, gerisini karartır ve yanında kısa bir açıklama gösterir. Tur menüler
 * arasında kendisi dolaşır; kullanıcı yalnız "İleri" ve "Geri" düğmelerine basar.
 *
 * Bir adımın biçimi:
 *   { sel, title, text, side?, pre?, wait?, must? }
 *     sel   : öne çıkarılacak öğe (CSS seçici ya da seçici listesi). Yoksa açıklama ortada görünür.
 *     pre   : adımdan önce yapılacak iş (menüyü aç, firmayı seç). Tur bunu kendisi çalıştırır.
 *     wait  : öğenin ekrana gelmesi için en çok bekleme (ms). Öğe gelmezse adım sessizce atlanır.
 *     must  : true ise atlanmaz, açıklama ekranın ortasında gösterilir.
 * Arayüzde bir bölümün adı ya da yeri değişirse ilgili adımın `sel` değeri güncellenir.
 */
(function () {
  "use strict";
  const makeDriver = window.driver && window.driver.js && window.driver.js.driver;
  if (!makeDriver) return;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shown = (el) => Boolean(el && el.isConnected && el.getClientRects().length);

  // ------------------------------------------------------------------ adım öncesi işler
  const mode = (m) => async () => {
    const b = $(`.modes button[data-mode="${m}"]`);
    if (b && !b.classList.contains("active")) { b.click(); await sleep(700); }
  };
  const click = (sel, pause = 700) => async () => { const el = $$(sel).find(shown); if (el) { el.click(); await sleep(pause); } };
  // Firmalar menüsünde örnek firmayı (HAVELSAN) arar ve açar.
  const openFirm = async () => {
    await mode("firms")();
    if ($("#subject")) return;
    const q = $("#fm-q");
    if (!q) return;
    q.value = "havelsan";
    $("#fm-form").requestSubmit();
    const until = Date.now() + 8000;
    let row;
    while (!(row = $("#fm-firms .row")) && Date.now() < until) await sleep(200);
    if (row) { row.click(); await sleep(1200); }
  };

  // ------------------------------------------------------------------ turlar
  const home = () => [
    { pre: mode("firms"), must: true, title: "Academic Sector Matcher'a hoş geldiniz",
      text: "Bu rehber uygulamayı adım adım anlatır. Her adımda ekranın bir bölümü aydınlatılır, gerisi kararır. Siz yalnızca <b>İleri</b> düğmesine basın; menüler arasında rehber kendisi dolaşır. İstediğiniz an sağ üstteki çarpıyla çıkabilirsiniz." },
    { must: true, title: "Bu uygulama ne yapar?",
      text: "Üniversite ile sanayiyi eşleştirir: <b>firmaya</b> uygun akademisyen ve üniversite, <b>akademisyene</b> uygun firma önerir. Her öneri gerekçesiyle gelir: eşleşen terimler, ortak yayınlar, patentler, kaynak bağlantıları. Puanlama kurallıdır; aynı girdi her seferinde aynı sonucu verir." },
    { sel: ".topbar .brand", side: "bottom", title: "Logo", text: "Bu logoya basınca uygulama baştan açılır." },
    { sel: ".modes", side: "bottom", title: "Ana menü", text: "Beş bölüm: <b>Firmalar</b>, <b>Üniversiteler</b>, <b>Eşleştir</b>, <b>Formlar</b> ve <b>Ayarlar</b>. Her birini sırayla anlatacağız." },
    { sel: "#top-status", side: "bottom", title: "Durum göstergesi", text: "Gemini (benzerlik analizi) ve EPO (patentler) anahtarlarının hazır olup olmadığını gösterir. Yeşil nokta hazır demektir; anahtarlar Ayarlar'dan girilir." },
    { sel: ".hero", side: "bottom", title: "Başlık ve sayılar", text: "Bulunduğunuz bölümün kısa tanıtımı; sağda havuzdaki firma, üniversite ve il sayısı." },
    { sel: "#modemap:not([hidden])", side: "bottom", wait: 4000, title: "Türkiye haritası", text: "İl başına sütunlar. Önce firma havuzunun dağılımını gösterir; öneri gelince önerilenlerin hangi illerde olduğunu gösterir. Bir ile basınca o ile süzülür." },
    { sel: "#side", side: "right", title: "Sol panel", text: "Arama ve seçim burada yapılır: firma, üniversite ya da akademisyen seçersiniz." },
    { sel: "#content", side: "left", title: "Sonuç alanı", text: "Seçtiğiniz kaydın künyesi ve öneriler burada açılır." },
  ];

  const firms = () => [
    { pre: mode("firms"), sel: "#fm-form", must: true, side: "right", title: "Firma bul", text: "Firmanın adından birkaç harf yazın; liste yazdıkça daralır. Yanındaki kutudan il seçerek yalnız o ildeki firmaları görebilirsiniz." },
    { sel: "#fm-firms", side: "right", wait: 8000, title: "Firma listesi", text: "Firmalar öncelik sırasıyla gelir: Ar-Ge ve Tasarım Merkezleri, TSKGV şirketleri, teknopark firmaları, park yönetimleri, AB projesi yapmış kuruluşlar ve elle eklenenler." },
    { sel: "#fm-add", side: "right", title: "Firma ekle", text: "Aradığınız firma listede yoksa buradan eklenir. Rehberin ilerleyen bölümünde ayrıca anlatılacak." },
    { pre: openFirm, sel: "#subject", must: true, wait: 9000, side: "bottom", title: "Firma sayfası: HAVELSAN", text: "Örnek olarak HAVELSAN'ı açtık. Üstte firmanın logosu, kaynağı (hangi listede olduğu), ili, sektörü ve tanıtım metni yer alır." },
    { sel: "#fp-btn", side: "bottom", title: "EPO patentleri", text: "Firmanın başvuru sahibi olduğu patentler (Avrupa Patent Ofisi verisi). Ayarlar'da EPO anahtarı girilmiş olmalıdır." },
    { sel: "#fx-btn", side: "bottom", title: "Bilgi topla", text: "Firmanın tanıtımı zayıfsa LinkedIn, resmî site ve Vikipedi'den bilgi toplar; toplanan metin eşleştirmeye katılır." },
    { sel: "#uif-btn", side: "bottom", title: "İş birliği formu", text: "Bu firma için Üniversite İş Birliği Formu'nu (UİF-01) açar; firma bilgileri sistemden gelir. Akademisyen ve üniversite kartlarındaki aynı düğme karşı tarafın bilgilerini de doldurur." },
    { sel: ".focus-box", side: "bottom", title: "Sistem bu firmayı nasıl görüyor?", text: "Eşleştirmede kullanılan bilgi alanları ve arama terimleri. Alanlar boşsa öneriler sektöre göre genel kalır; uyarı da burada çıkar." },
    { sel: ".goal-pick", side: "top", title: "Ne önerilsin?", text: "<b>Akademisyen öner</b>: firmanın alanında yayını, firmayla ortak yayını ya da patenti olan akademisyenler. <b>Üniversite öner</b>: patentleri ve yayın hacmi firmanın alanına uyan üniversiteler. Seçince süzgeçler ve öneriler açılır." },
    { sel: "#opps", side: "top", wait: 6000, title: "Fırsatlar", text: "Firma için ek fırsatlar: tamamlayıcı firmalar, konsorsiyum ortakları, ilgili düzenlemeler ve akredite laboratuvarlar." },
  ];

  const unis = () => [
    { pre: mode("unis"), sel: "#ya-form", must: true, side: "right", title: "Akademisyeni adıyla bul", text: "Akademisyenin adını yazıp <b>YÖK'te ara</b>'ya basın; üniversitesini bilmeseniz de bulunur. Kişiyi seçince profili açık kaynaklardan çıkarılır ve ona uygun firmalar önerilir." },
    { sel: "#un-form", side: "right", title: "Üniversite seç", text: "Üniversitenin adından birkaç harf yazın ya da il seçin." },
    { sel: "#un-list", side: "right", wait: 8000, title: "Üniversite listesi", text: "Bir üniversiteye basınca patentlerine uyan firmaları görebilir ya da fakülte ve bölümlerinden bir akademisyen seçip ona firma önerebilirsiniz." },
    { must: true, title: "Akademisyene firma önerisi nasıl hesaplanır?", text: "Akademisyenin ilgi alanları, son yıllardaki yayın başlıkları, anahtar kelimeleri ve bölümü terimlere dönüşür. Firmanın adı, sektörü ve tanıtım metniyle karşılaştırılır; nadir ortak terimler daha çok puan getirir. Akademisyenin <b>ortak yayın</b> yaptığı ya da <b>YÖK'te çalıştığı</b> firma en üste çıkar." },
  ];

  const match = () => [
    { pre: mode("match"), sel: ".mx-mode", must: true, side: "right", title: "Sorun mu, çağrı mı?", text: "<b>Sorun</b>: firmanın teknik sorununu yazarsınız, çözebilecek akademisyenler gelir. <b>Çağrı</b>: bir proje çağrısının metnini yapıştırırsınız, uygun akademisyenler ve firmalar gelir. Çağrı modunda güncel TÜBİTAK ve AB çağrılarından biri de seçilebilir." },
    { sel: "#mx-text", side: "right", title: "Metin", text: "Sorunu ya da çağrı metnini buraya yazın veya yapıştırın." },
    { sel: "#mx-extract", side: "right", title: "Terimleri çıkar", text: "Metinden arama terimleri çıkarılır (dil modeli kullanılmaz)." },
    { sel: "#mx-terms", side: "right", title: "Terimler", text: "Çıkan terimleri silebilir ya da yenisini ekleyebilirsiniz. Eşleştirme bu terimlerle yapılır." },
    { sel: "#mx-run", side: "right", title: "Eşleştir", text: "Uygun akademisyenler ve firmalar eşleşen terimler ve kanıt yayınlarla sağda listelenir." },
  ];

  const firmadd = () => [
    { pre: async () => { await mode("firms")(); await click("#fm-add")(); }, sel: "#fx-form", must: true, side: "right", title: "Firma ekle", text: "Firmanın adını ve ilini yazın; LinkedIn şirket sayfalarında aranır. Site linki verirseniz tanım siteden de okunur." },
    { must: true, title: "Önizle ve kaydet", text: "Bulunan bilgiler (tanım, sektör, ilanlar, Vikipedi) önizlemede gösterilir. Düzeltip kaydedince firma hemen eşleştirmeye girer ve listede <b>Elle eklenen firmalar</b> altında görünür." },
  ];

  const forms = () => [
    { pre: mode("forms"), sel: "#ib-list", must: true, wait: 6000, side: "right", title: "İş birliği formları", text: "Üniversite İş Birliği Başvuru / Ön Değerlendirme Formu (UİF-01). Kaydedilen formlar durumlarıyla burada listelenir: <b>Taslak</b>, <b>Gönderildi</b>, <b>Yanıt geldi</b>, <b>Değerlendirildi</b>." },
    { sel: "#ib-new", side: "right", title: "Yeni form", text: "Boş form açar; alanları ekranda siz doldurursunuz." },
    { sel: "#ib-import", side: "right", title: "Excel'den içe aktar", text: "Üniversitenin doldurup geri gönderdiği UİF-01 Excel dosyasını seçin; değerler forma işlenir, durum <b>Yanıt geldi</b> olur." },
    { sel: "#ib-blank", side: "right", title: "Boş şablon", text: "Şablonu boş hâliyle indirir." },
    { must: true, title: "Formu sistem doldurur", text: "Firma sayfasındaki ve akademisyen / üniversite kartlarındaki <b>İş birliği formu ›</b> düğmesi formu açar ve sistemdeki verilerle doldurur: üniversite ve birim, yürütücü ve ORCID, e-posta, uygulama alanı, firma konuları. Sistemin doldurduğu alanlar yeşil zeminlidir. Kalanını tamamlayıp <b>Kaydet</b>'e, sonra <b>Excel indir</b>'e basın; dosya şablondaki biçimiyle iner." },
  ];

  const settings = () => [
    { pre: mode("settings"), sel: "#set-keys", must: true, wait: 6000, side: "bottom", title: "Servis anahtarları", text: "OpenAlex, EPO ve Serper.dev anahtarları. Hepsi ücretsiz alınır ve isteğe bağlıdır. Her servisin kendi <b>Kaydet</b>, <b>Bağlantıyı dene</b> ve <b>Sil</b> düğmesi vardır; <b>Anahtar al</b> bağlantısı ilgili siteye gider. Anahtarlar yalnızca bu bilgisayarda saklanır." },
    { sel: '[data-key="openalex_key"]', side: "bottom", title: "OpenAlex", text: "Yayın aramalarında kişisel kota sağlar. Girilmezse ortak günlük kota kullanılır; yoğun kullanımda kota dolabilir." },
    { sel: '[data-key="epo_key"]', side: "bottom", title: "EPO", text: "Patentler için Consumer Key ve Secret birlikte gerekir (developers.epo.org → My Apps)." },
    { sel: '[data-key="serper_key"]', side: "bottom", title: "Serper.dev", text: "Google sonuçlarını verir; akademisyeni kurum sitesinde ararken kullanılır." },
    { sel: "#set-gem", side: "top", wait: 6000, title: "Gemini", text: "Benzerlik analizinde kullanılan yapay zekâ anahtarı ve modeli. Öneriler bu anahtar olmadan da çalışır." },
    { sel: "#set-wa", side: "top", wait: 6000, title: "WhatsApp botu", text: "Telefonu bağlı cihaz olarak ekleyip kendinize <b>@asf</b> yazarak aynı önerileri WhatsApp'tan alabilirsiniz; sonuçlar PDF olarak da gelir." },
    { must: true, title: "Rehber tamamlandı", text: "Uygulamanın bütün bölümlerini gördünüz. Rehberi istediğiniz zaman sağ alttaki <b>Rehber</b> düğmesinden yeniden açabilirsiniz." },
  ];

  const TOURS = [
    { id: "home", title: "Ana ekran ve menü", sub: "Düzen, menü, durum, harita", build: home },
    { id: "firms", title: "Firmalar: HAVELSAN", sub: "Firma bulma, künye, öneri türü, fırsatlar", build: firms },
    { id: "unis", title: "Üniversiteler ve akademisyenler", sub: "Üniversite seçme, akademisyene firma önerisi", build: unis },
    { id: "match", title: "Eşleştir", sub: "Sorun ya da çağrı metninden eşleştirme", build: match },
    { id: "firmadd", title: "Firma ekle", sub: "LinkedIn, site ve Vikipedi'den", build: firmadd },
    { id: "forms", title: "Formlar: iş birliği başvurusu", sub: "UİF-01: otomatik doldurma, Excel indir ve içe aktar", build: forms },
    { id: "settings", title: "Ayarlar", sub: "OpenAlex, EPO, Serper, Gemini, WhatsApp", build: settings },
  ];

  // ------------------------------------------------------------------ çalıştırıcı
  const store = {
    get() { try { return JSON.parse(localStorage.getItem("guide-done") || "[]"); } catch { return []; } },
    add(id) { try { localStorage.setItem("guide-done", JSON.stringify([...new Set([...this.get(), id])])); } catch { /* yalnız bu oturum */ } },
    clear() { try { localStorage.removeItem("guide-done"); } catch { /* yok */ } },
  };
  let running = null;

  function find(spec) {
    if (!spec.sel) return null;
    for (const part of spec.sel.split(/,\s*(?![^\[]*\])/)) {
      const el = $$(part).find(shown);
      if (el) return el;
    }
    return null;
  }

  async function start(ids) {
    if (running) return;
    panel(false);
    const specs = ids.flatMap((id) => TOURS.find((t) => t.id === id).build().map((s) => ({ ...s, tour: id })));
    const state = running = { cancelled: false, busy: false };

    // from konumundan dir yönünde gösterilebilecek ilk adım: önce hazırlık, sonra öğenin gelmesi beklenir.
    async function reach(from, dir) {
      for (let i = from; i >= 0 && i < specs.length; i += dir) {
        const spec = specs[i];
        if (state.cancelled) return -1;
        try { if (spec.pre) await spec.pre(); } catch { /* hazırlık yapılamadıysa adım yine denenir */ }
        if (!spec.sel) return i;
        const until = Date.now() + (spec.wait || 3500);
        let el = find(spec);
        while (!el && Date.now() < until && !state.cancelled) { await sleep(150); el = find(spec); }
        spec.el = el;
        if (el || spec.must) return i;
      }
      return -1;
    }

    const busy = (on) => { state.busy = on; document.documentElement.classList.toggle("tour-busy", on); };
    const move = async (dir) => {
      if (state.busy) return;
      busy(true);
      const now = tour.getActiveIndex() ?? 0;
      const next = await reach(now + dir, dir);
      busy(false);
      if (state.cancelled) return;
      if (next < 0) { if (dir > 0) { state.finished = true; tour.destroy(); } return; }
      if (dir > 0 && specs[next].tour !== specs[now].tour) store.add(specs[now].tour);
      tour.moveTo(next);
    };

    const tour = makeDriver({
      animate: true, smoothScroll: true, allowClose: true, overlayClickBehavior: "none",
      overlayColor: "#05070c", overlayOpacity: 0.68, stagePadding: 8, stageRadius: 14, popoverOffset: 14,
      disableActiveInteraction: true, allowKeyboardControl: true, popoverClass: "guide-popover",
      showProgress: true, progressText: "{{current}} / {{total}}",
      nextBtnText: "İleri →", prevBtnText: "← Geri", doneBtnText: "Bitir", closeBtnLabel: "Rehberi kapat",
      steps: specs.map((spec) => ({
        element: () => (spec.el && spec.el.isConnected ? spec.el : find(spec)) || undefined,
        popover: { title: spec.title, description: spec.text, side: spec.side || "bottom", align: spec.align || "start" },
      })),
      onNextClick: () => { move(1); },
      onPrevClick: () => { move(-1); },
      onDestroyed: () => {
        state.cancelled = true;
        document.documentElement.classList.remove("tour-busy", "tour-on");
        if (state.finished) store.add(specs[specs.length - 1].tour);
        running = null;
        panel(true);
      },
    });
    document.documentElement.classList.add("tour-on");
    busy(true);
    const first = await reach(0, 1);
    busy(false);
    if (first < 0 || state.cancelled) { running = null; document.documentElement.classList.remove("tour-on"); panel(true); return; }
    tour.drive(first);
  }

  // ------------------------------------------------------------------ Rehber düğmesi ve bölüm listesi
  const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  const PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="7 4 20 12 7 20"/></svg>';
  const COMPASS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><polygon points="15.6 8.4 13.6 13.6 8.4 15.6 10.4 10.4"/></svg>';

  function panel(open) {
    const box = $("#guidePanel");
    if (!box) return;
    if (open) {
      const done = store.get().filter((id) => TOURS.some((t) => t.id === id));
      $(".guide-progress b", box).style.width = `${Math.round(done.length / TOURS.length * 100)}%`;
      $(".guide-progress-text", box).textContent = `${done.length} / ${TOURS.length} bölüm tamamlandı`;
      $$("[data-guide]", box).forEach((row) => row.classList.toggle("done", done.includes(row.dataset.guide)));
    }
    box.hidden = !open;
    $("#guideFab").setAttribute("aria-expanded", String(open));
  }

  function mount() {
    if ($("#guideFab")) return;
    const fab = document.createElement("button");
    fab.id = "guideFab"; fab.type = "button"; fab.className = "guide-fab";
    fab.setAttribute("aria-controls", "guidePanel"); fab.setAttribute("aria-expanded", "false");
    fab.innerHTML = `${COMPASS}<span>Rehber</span>`;
    const box = document.createElement("section");
    box.id = "guidePanel"; box.className = "guide-panel"; box.hidden = true;
    box.setAttribute("aria-label", "Rehber");
    box.innerHTML = `<header><div><small>ACADEMIC SECTOR MATCHER</small><h2>Rehber</h2></div><button type="button" class="guide-x" aria-label="Kapat">×</button></header>
      <p class="guide-lead">Uygulamayı adım adım anlatır. Siz yalnızca <b>İleri</b> düğmesine basarsınız; menüleri rehber açar.</p>
      <button type="button" class="guide-all" data-guide-all>${PLAY}<span><b>Baştan sona anlat</b><small>Bütün bölümler sırayla · yaklaşık 7 dakika</small></span></button>
      <div class="guide-progress"><b></b></div><p class="guide-progress-text"></p>
      <ol class="guide-list">${TOURS.map((t, i) => `<li><button type="button" data-guide="${t.id}"><i>${i + 1}</i><span><b>${t.title}</b><small>${t.sub}</small></span><em>${CHECK}</em></button></li>`).join("")}</ol>
      <button type="button" class="guide-reset" data-guide-reset>İlerlemeyi sıfırla</button>`;
    document.body.append(fab, box);
    fab.addEventListener("click", () => panel(box.hidden));
    $(".guide-x", box).addEventListener("click", () => panel(false));
    $("[data-guide-all]", box).addEventListener("click", () => start(TOURS.map((t) => t.id)));
    $("[data-guide-reset]", box).addEventListener("click", () => { store.clear(); panel(true); });
    $$("[data-guide]", box).forEach((row) => row.addEventListener("click", () => start([row.dataset.guide])));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !box.hidden && !running) panel(false); });
    // İlk açılışta rehber kendini bir kez tanıtır.
    let seen = true;
    try { seen = Boolean(localStorage.getItem("guide-seen")); localStorage.setItem("guide-seen", "1"); } catch { /* tanıtım atlanır */ }
    if (!seen) setTimeout(() => { if (!running) panel(true); }, 1400);
  }

  window.SectorMatcherRehber = { start: (id) => start(id ? [id] : TOURS.map((t) => t.id)), open: () => panel(true) };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();

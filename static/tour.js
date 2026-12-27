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
  const firmPage = async () => {  // the example firm: found by name in the catalogue, then opened
    await mode("firms")();
    const q = $("#fm-q");
    if (!q) return;
    q.value = "havelsan";
    $("#fm-form").requestSubmit();
    await sleep(900);
    const until = Date.now() + 8000;
    let card;
    while (!(card = $$("#fm-firms .cat-card").find((x) => /havelsan/i.test(x.textContent))) && Date.now() < until) await sleep(200);
    if (card) { card.click(); await sleep(1200); }
  };

  const uniTab = (tab) => async () => {  // the example university, on the wanted tab
    if (!$("#subject") || !/orta do/i.test($("#subject").textContent)) {
      await mode("unis")();
      const q = $("#un-q");
      if (!q) return;
      q.value = "orta doğu teknik"; q.dispatchEvent(new Event("input", { bubbles: true }));
      $("#un-form").requestSubmit?.();
      const until = Date.now() + 8000;
      let card;
      while (!(card = $$("#un-list *").find((x) => x.matches("[data-go^='uni:'], .cat-card, .uni-card") && /orta do/i.test((x.getAttribute("aria-label") || "") + x.textContent))) && Date.now() < until) await sleep(200);
      if (card) { card.click(); await sleep(1500); }
    }
    const t = $$('.tabs [data-t]').find((x) => x.dataset.t === tab && shown(x));
    if (t) { t.click(); await sleep(900); }
  };
  const drop = (key) => async () => { await mode("match")(); const b = $(`.mx-mode [data-mx="${key}"]`); if (b) { b.click(); await sleep(900); } };

  // ------------------------------------------------------------------ turlar
  const home = () => [
    { pre: mode("home"), must: true, title: "Academic Sector Matcher'a hoş geldiniz",
      text: "Bu rehber uygulamayı adım adım anlatır. Siz yalnızca <b>İleri</b> düğmesine basın; menüler arasında rehber kendisi dolaşır. İstediğiniz an sağ üstteki çarpıyla çıkabilirsiniz." },
    { sel: ".film", side: "left", title: "Nasıl çalışır?", text: "Kendi kendine oynayan bu film bütün işi anlatır: yayınlar toplanır, konular çıkarılır, firmalar taranır, kanıtlardan köprü kurulur, ilk görüşme metni yazılır." },
    { sel: ".h-search", side: "bottom", title: "Konu araması", text: "Bir teknoloji ya da sorun yazarak doğrudan başlayabilirsiniz." },
{ sel: ".pm", side: "top", wait: 9000, title: "3B il haritası", text: "İllerin yüksekliği firma ya da üniversite sayısını gösterir. Haritayı sürükleyip çevirin, bir ile basın: oradaki firma ve üniversiteler ile birlikte çalıştığı iller yanda açılır." },
    { sel: ".pm-tools", side: "left", title: "Haritada ne görünsün?", text: "Firma ve üniversite arasında geçiş yapın ya da ili listeden seçin." },
    { sel: ".lm", side: "top", wait: 4000, title: "Kurulmuş bağlar", text: "Üniversitelerle firmaların aynı AB projesinde yer aldığı gerçek kayıtlar (CORDIS)." },
    { sel: ".modes", side: "bottom", title: "Ana menü", text: "<b>Firmalar</b>, <b>Üniversiteler</b>, <b>Konudan ara</b>, <b>Eşleştir</b> ve <b>Ayarlar</b>. Her birini sırayla anlatacağız." },
    { sel: "#copilotFab", side: "left", title: "Asistan", text: "Ne istediğinizi yazın ya da mikrofona basıp söyleyin: <i>mıknatıs konusunda firma bul</i>, <i>Aselsan'ı aç</i>. Sayfayı o açar, sonucu o getirir." },
    { sel: "#top-status", side: "bottom", title: "Durum göstergesi", text: "Gemini (yapay zekâ yorumu) ve EPO (patentler) anahtarlarının hazır olup olmadığını gösterir. Yeşil nokta hazır demektir; anahtarlar Ayarlar'dan girilir." },
  ];

  const firms = () => [
    { pre: mode("firms"), sel: "#fm-form", must: true, side: "bottom", title: "Firma bul", text: "Ad yazın ya da il, sektör ve teknopark seçin. Açılan listelerde arama kutusu ve firma sayıları vardır; birden çok seçim yapabilirsiniz." },
    { sel: "#cat-src", side: "bottom", wait: 8000, title: "Kaynaklar", text: "Ar-Ge ve Tasarım Merkezleri, TSKGV, teknopark firmaları, AB projesi yapanlar ve elle eklenenler. Yanındaki sayı kaç firma kaldığını gösterir." },
    { sel: "#cat-add", side: "bottom", title: "Firma ekle", text: "Aradığınız firma listede yoksa buradan eklenir." },
    { pre: firmPage, sel: "#subject", must: true, wait: 9000, side: "bottom", title: "Firma sayfası: HAVELSAN", text: "Örnek olarak HAVELSAN'ı açtık: logosu, kaynağı, ili, sektörü ve tanıtımı." },
    { sel: ".goal-pick", side: "top", title: "Hoca ya da üniversite bul", text: "<b>Hoca bul</b>: firmanın işine uygun akademisyenler, kanıt yayınlarıyla. <b>Üniversite bul</b>: konuda yayını, patenti ya da geçmiş ortaklığı olan üniversiteler. Karttaki <b>Neden eşleşti?</b> düğmesi kanıtları ve yapay zekâ yorumunu açar." },
    { sel: ".score", side: "left", wait: 1500, title: "Eşleşme puanı", text: "Kartta önce konu yakınlığı görünür. <b>Ayrıntılı ölçüm</b> yapılınca kart da ölçülen puanı gösterir; iki yerde tek sayı olur." },
    { sel: "#fm-tey, #fm-ard, #fm-past, #fm-links", side: "top", wait: 5000, title: "Geçmişi", text: "TÜBİTAK sanayi projeleri, AB projeleri ve birlikte yayın yaptığı üniversiteler. Bir üniversiteye basınca <b>Yeni çalışma yap</b> açılır." },
    { sel: "#opps", side: "top", wait: 6000, title: "Fırsatlar", text: "Tamamlayıcı firmalar, konsorsiyum ortakları, ilgili düzenlemeler ve akredite laboratuvarlar." },
  ];

  const unis = () => [
    { pre: mode("unis"), sel: "#un-form", must: true, side: "bottom", title: "Üniversite seç", text: "Ada, ile ya da türe göre süzün; yayın hacmine, firma ortaklığına ya da patente göre sıralayın." },
    { sel: "#ya-form", side: "bottom", title: "Hocayı adıyla bul", text: "Üniversitesini bilmeseniz de adıyla YÖK Akademik'te aranır." },
    { sel: "#un-list", side: "top", wait: 8000, title: "Üniversite sayfası", text: "Bir üniversiteye basınca yayın hacmi, çalıştığı alanlar ve ortakları açılır. <b>Akademisyenler</b> sekmesinde fakülte ve bölüm seçince o bölümün bütün hocaları listelenir." },
    { pre: uniTab("staff"), sel: ".tabs", must: true, wait: 9000, side: "bottom", title: "Akademisyenler", text: "Örnek olarak ODTÜ'yü açtık. Fakülte ve bölüm seçince o bölümün bütün hocaları YÖK Akademik'ten listelenir." },
    { pre: uniTab("tub"), sel: "#t-tub", side: "top", wait: 7000, title: "TÜBİTAK projeleri", text: "Üniversitenin projeleri; konuya göre aranır, özeti ve ekibi görünür." },
    { pre: uniTab("past"), sel: "#t-past", side: "top", wait: 7000, title: "Çalıştığı kurumlar", text: "Ortak yayın ve AB projesi yaptığı firmalar. Bir firmaya basınca <b>Yeni çalışma yap</b> açılır: konuyu yayın, patent ya da projelerden seçersiniz; proje fikri ve ilk görüşme metni çıkar." },
    { must: true, title: "Akademisyen sayfası", text: "Fotoğraf, ilgi alanları, yayınlar, projeler ve patentler tek sayfada durur. Oradan firma önerisi alınır; <b>Açık çağrılar</b> sekmesinde uyan çağrılar, TEKNOFEST yarışmaları ve 2209, 1505 gibi programlar görülür." },
  ];

  const topic = () => [
    { pre: mode("topic"), sel: ".tp-box", must: true, side: "bottom", title: "Konudan ara", text: "Teknolojiyi, sorunu ya da çalışma alanını yazın. Bulunan konu terimleri kutunun içinde etiket olur; birden çok seçebilir, silebilir ya da ekleyebilirsiniz." },
    { sel: ".tp-kinds", side: "bottom", title: "Kimi arıyorsunuz?", text: "Firma, akademisyen ya da üniversite. <b>Hazır ekip</b> üçünü birlikte önerir ve aralarındaki gerçek bağı yazar." },
    { sel: ".tp-where", side: "bottom", title: "Nerede?", text: "İl seçebilir, akademisyenleri belirli bir üniversiteyle sınırlayabilirsiniz." },
    { must: true, title: "Çağrı ve yarışmalar", text: "Sonuçların altında konuya uyan TÜBİTAK, HAMLE ve Horizon çağrıları, TEKNOFEST yarışmaları ve her konuya açık programlar (2209-A, 2209-B, 1505 ve diğerleri) listelenir." },
  ];

  const match = () => [
    { pre: drop("problem"), sel: ".mx-mode", must: true, side: "bottom", title: "Sorun mu, çağrı mı?", text: "<b>Firma sorunu</b>: teknik sorunu kendi sözlerinizle yazarsınız. <b>Proje çağrısı</b>: güncel çağrılardan birini seçer ya da metnini yapıştırırsınız." },
    { sel: "#mx-text", side: "right", title: "Metin", text: "Sorunu ya da çağrı metnini buraya yazın." },
    { sel: "#mx-extract", side: "top", title: "Konuları çıkar", text: "Metindeki teknik konular ayıklanır. Gemini anahtarı varsa yapay zekâ, yoksa kurallar çalışır." },
    { sel: ".mx-topics", side: "top", title: "Aranacak konular", text: "Çıkan konuları silebilir ya da yenisini ekleyebilirsiniz." },
    { pre: drop("call"), sel: "#mx-calls-box", side: "left", wait: 6000, title: "Güncel çağrılar", text: "HAMLE, TÜBİTAK, Horizon ve TEKNOFEST. Birine basınca metni ve konuları hazır gelir." },
    { pre: drop("problem"), sel: "#mx-run", side: "top", title: "Eşleştir", text: "Uyan hocalar, üniversiteler ve firmalar yan yana gelir. Köprüye basınca kanıtlar, proje fikri ve ilk görüşme metni açılır." },
  ];

  const firmadd = () => [
    { pre: async () => { await mode("firms")(); await click("#cat-add")(); }, sel: "#fx-form", must: true, side: "right", title: "Firma ekle", text: "Firmanın adını ve ilini yazın; LinkedIn şirket sayfalarında aranır. Site linki verirseniz tanım siteden de okunur." },
    { must: true, title: "Önizle ve kaydet", text: "Bulunan bilgiler (tanım, sektör, ilanlar, Vikipedi) önizlemede gösterilir. Düzeltip kaydedince firma hemen eşleştirmeye girer ve listede <b>Elle eklenen firmalar</b> altında görünür." },
  ];

  const settings = () => [
    { pre: mode("settings"), sel: "#set-keys", must: true, wait: 6000, side: "bottom", title: "Servis anahtarları", text: "OpenAlex, EPO ve Serper.dev anahtarları. Hepsi ücretsiz alınır ve isteğe bağlıdır. Her servisin kendi <b>Kaydet</b>, <b>Bağlantıyı dene</b> ve <b>Sil</b> düğmesi vardır; <b>Anahtar al</b> bağlantısı ilgili siteye gider. Anahtarlar sunucuda saklanır, ekranda gösterilmez." },
    { sel: '[data-key="openalex_key"]', side: "bottom", title: "OpenAlex", text: "Yayın aramalarında kişisel kota sağlar. Girilmezse ortak günlük kota kullanılır; yoğun kullanımda kota dolabilir." },
    { sel: '[data-key="epo_key"]', side: "bottom", title: "EPO", text: "Patentler için Consumer Key ve Secret birlikte gerekir (developers.epo.org → My Apps)." },
    { sel: '[data-key="serper_key"]', side: "bottom", title: "Serper.dev", text: "Google sonuçlarını verir; akademisyeni kurum sitesinde ararken kullanılır." },
    { sel: "#set-gem", side: "top", wait: 6000, title: "Gemini", text: "Eşleşme yorumu, proje fikri, konu çıkarma ve firma dosyasında kullanılan yapay zekâ anahtarı ve modeli. Öneriler bu anahtar olmadan da çalışır." },
    { sel: "#set-asst", side: "top", wait: 6000, title: "Asistan", text: "Asistanın adını, sesini (kadın ya da erkek), konuşma tonunu, hitabını ve rengini seçin. <b>Sesi dene</b> ile kaydetmeden önce dinleyebilirsiniz." },
    { sel: "#set-wa", side: "top", wait: 6000, title: "WhatsApp botu", text: "Telefonu bağlı cihaz olarak ekleyip kendinize <b>@asf</b> yazarak aynı önerileri WhatsApp'tan alabilirsiniz; sonuçlar PDF olarak da gelir." },
    { must: true, title: "Rehber tamamlandı", text: "Uygulamanın bütün bölümlerini gördünüz. Rehberi istediğiniz zaman sağ alttaki <b>Rehber</b> düğmesinden yeniden açabilirsiniz." },
  ];

  const TOURS = [
    { id: "home", title: "Ana sayfa", sub: "Film, 3B harita, asistan, menü", build: home },
    { id: "firms", title: "Firmalar: HAVELSAN", sub: "Katalog, hoca ve üniversite bulma, puan", build: firms },
    { id: "unis", title: "Üniversiteler ve akademisyenler", sub: "Kadro, projeler, yeni çalışma", build: unis },
    { id: "topic", title: "Konudan ara", sub: "Hazır ekip, çağrılar, TEKNOFEST", build: topic },
    { id: "match", title: "Eşleştir", sub: "Sorun ya da çağrı metninden eşleştirme", build: match },
    { id: "firmadd", title: "Firma ekle", sub: "LinkedIn, site ve Vikipedi'den", build: firmadd },
    { id: "settings", title: "Ayarlar", sub: "Anahtarlar, Gemini, asistan, WhatsApp", build: settings },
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
    window.SectorMatcherAsistan?.close();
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
      <button type="button" class="guide-all" data-guide-all>${PLAY}<span><b>Baştan sona anlat</b><small>Bütün bölümler sırayla · yaklaşık 9 dakika</small></span></button>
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

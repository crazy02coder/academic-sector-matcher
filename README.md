# Academic Sector Matcher

**Akademisyen ↔ sektör eşleştirici. Akademisyene uygun firmaları, firmaya uygun akademisyenleri bulan, yapay zekâ kullanmayan eşleştirme aracı.**

İki yönde çalışır. Akademisyenin adını yazarsın, YÖK'te bulunanlardan doğru kişiyi seçersin; sistem profilini açık
kaynaklardan çıkarır ve Ar-Ge/Tasarım Merkezleri, TSKGV şirketleri ve teknopark firmaları arasından öneri verir. Ya da
bir firma seçersin; firmayla ortak yayını olan ya da firmanın alanında yayın yapan akademisyenleri görürsün.

Her öneri gerekçesiyle gelir: eşleşen terimler, ortak yayınlar, kaynak bağlantıları. Dil modeli kullanılmaz; aynı
girdi her seferinde aynı sonucu verir. Tarama ve veri toplama senin bilgisayarında çalışır.

```
Scrapling · REA
YÖK Akademik · YÖK Tez Merkezi · TR Dizin · OpenAIRE (DergiPark, üniversite arşivleri)
OpenAlex · Crossref · ORCID · Google Scholar
Bakanlık Ar-Ge / Tasarım Merkezi listesi · TSKGV · Teknopark firma dizinleri · Bakanlık TGB listesi
```

---

## Hızlı başlangıç

```bash
bash run.sh
```

Windows'ta: `run.bat` (Git Bash ile `run.sh`'yi çalıştırır).

Ardından **http://127.0.0.1:8765** adresini aç.

`run.sh` ilk çalıştırmada her şeyi kurar: Python ortamı, Scrapling tarayıcıları, REA (npm). Sonraki çalıştırmalarda
yalnızca sunucuyu başlatır.

**Anahtar gerekmez.** İsteğe bağlı anahtarlar (OpenAlex, EPO, Serper.dev, Gemini) uygulamadaki **Ayarlar** sayfasından
girilir; yeniden başlatmadan kullanılır ve yalnız bu bilgisayarda (`.runtime/settings.json`) saklanır. `.env` de
çalışır; Ayarlar'da girilen değer `.env`'dekinin önüne geçer.

Port değiştirmek için: `PORT=9000 bash run.sh`

### Windows masaüstü uygulaması

Kurulum dosyası uygulamayı kendi penceresinde açar (Edge WebView2; tarayıcı gerekmez). Tarama için gereken Chromium ilk
açılışta bir kez iner. Üretmek için:

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt pyinstaller pywebview pillow
npm install
.venv\Scripts\python packaging\make_icon.py
.venv\Scripts\python -m PyInstaller packaging\academic-sector-matcher.spec --noconfirm --distpath dist --workpath build
& "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe" packaging\academic-sector-matcher.iss
```

Çıktı: `dist\AcademicSectorMatcher-Kurulum.exe`.

### Mac uygulaması (DMG)

Aynı başlatıcı Mac'te WKWebView penceresiyle açılır. Veri paketin içine değil `~/Library/Application Support/AcademicSectorMatcher`
klasörüne yazılır; yeni sürüm üstüne kurulunca kullanıcının eklediği firmalar ve önbellek korunur. Paket **sertifikayla
imzalanmaz** ve notarize edilmez (yalnız Apple Silicon'un zorunlu tuttuğu ad-hoc imza vardır). Üretmek için:

```bash
.venv/bin/python -m pip install -r requirements.txt pyinstaller pywebview pillow
npm install
bash packaging/build_mac.sh
```

Çıktı: `dist/AcademicSectorMatcher-<sürüm>-<mimari>.dmg` (derlendiği Mac'in mimarisi: arm64 ya da x86_64).
İlk açılışta macOS "doğrulanamadı" der: uygulamaya **sağ tık → Aç → Aç** (ya da Sistem Ayarları → Gizlilik ve
Güvenlik → **Yine de Aç**). Bir kez yeterlidir.

### Rehber

Sağ alttaki **Rehber** düğmesi uygulamayı adım adım anlatır (driver.js): ana ekran, Firmalar (örnek: HAVELSAN),
Üniversiteler, Eşleştir, Firma ekle ve Ayarlar. Rehber menüler arasında kendisi dolaşır; kullanıcı yalnız **İleri**'ye
basar. Turlar `static/tour.js` içindedir.

---

## Arayüz

Üstteki menüde iki bölüm var.

| Bölüm | Ne yapar |
|---|---|
| **Akademisyen → Firma** | YÖK'te ad araması → kişiyi seç → profil çıkar → **Firma öner** (kaynak ve il süzgeciyle). Çıkarılan profiller solda listelenir. |
| **Firma → Akademisyen** | Firma ara → seç → önerilen İngilizce arama terimlerini düzenle → **Akademisyen öner**. Önerilen kişiyi tek tıkla YÖK'te arayıp profilini çıkarabilirsin. |

---

## Nasıl çalışır

### Profil çıkarma

Akademik İz'in profil çıkarıcısının yapay zekâsız kopyasıdır (`app/akademik/`). Sayfa okuma, eksik alan tamamlama ve
TR/EN başlık hakemliği kapalıdır; yerlerine kural tabanlı yollar çalışır.

```
YÖK ad araması (tarayıcısız, REA'nın öğrendiği form isteği)
        │  kişi seçilir
        ▼
Kurum sitesi (Scrapling + REA, en çok 60 sn) ──┐
        │                                      │ aynı anda: Scholar, Tez Merkezi,
        ▼                                      │ TR Dizin ve OpenAIRE sayfaları
YÖK Akademik profili ve yayınları (ORCID)      │
        │                                      │
        ▼                                      ▼
OpenAlex · Crossref · ORCID  ──►  kişiyle eşleştirme (ad + ORCID)
        │
        ▼
OpenAlex DOI tamamlama → tekrar ayıklama (DOI, başlık, bulanık eşleşme) → doğrulama
        │
        ▼
Yayınlardaki firma ortaklıkları (ortak yazar adresleri, TÜBİTAK projeleri)
```

YÖK'ü beklemesi gerekmeyen kaynaklar YÖK'le aynı anda başlar; TR Dizin ve OpenAIRE sayfaları önceden çeker, kişiyle
eşleştirmeyi YÖK'ün netleştirdiği ad ve ORCID gelince yapar. YÖK sekmeleri sırayla okunur: YÖK bazı sayfaları oturumda
en son açılan profile göre üretir.

### Akademisyene firma önerisi

1. Akademisyenin terimleri: ilgi alanları (×3), yayın başlıkları ve anahtar kelimeleri (son 8 yıl ×1,5), bölüm (×1).
   Türkçe kökler TR↔EN sözlükle genişletilir; "with", "turkey", "university" gibi bilgi taşımayan kelimeler ve
   akademisyenin kendi kurumunun adı çıkarılır.
2. Firmanın terimleri: adı, sektörü, alanı, proje ve açıklama metni. Sektör adları akademik terimlere açılır
   (ör. "Savunma Sanayi" → radar, guidance, electronic warfare…).
3. Puan: ortak terimlerin akademisyendeki ağırlığı × firmalar arasındaki nadirliği (IDF).
4. Yayınlarında ortak yazar/adres olarak geçen firma en üste çıkar ("Ortak yayın var"); havuzda olmasa bile
   "Yayın ortağı" olarak gösterilir.

### Firmaya akademisyen önerisi (OpenAlex)

| Grup | Nasıl bulunur |
|---|---|
| Firmayla ortak yayın | Ham yazar adresinde firma adı geçen (üniversite adresi olmayan) yayınlardaki Türkiye'deki üniversite akademisyenleri. Tek kısa kelimelik markalar (soyadı/şehir olabilir) aranmaz. |
| Konu | Arama terimleriyle son 8 yılda Türkiye'den yayın yapan üniversite akademisyenleri. |
| Çıkarılmış profiller | Burada profili çıkarılan akademisyenlerin firma önerisindeki ölçüyle puanı. |

---

## Firma havuzu

Aynı firma birden çok listedeyse tek kayıtta birleşir (adın ilk iki ayırt edici kelimesi).

| Dosya | İçerik | Kaynak |
|---|---|---|
| `data/arge_merkezleri.json` | 1.709 Ar-Ge ve Tasarım Merkezi (sektör, il) | Sanayi ve Teknoloji Bakanlığı |
| `data/tskgv.json` | 14 TSKGV şirketi (6 bağlı ortaklık, 8 iştirak) | tskgv.org.tr |
| `data/teknopark_firma_bilgileri.json` | 7.556 teknopark firması; 3.790'ında alan/proje/açıklama | Teknopark firma dizinleri (2026-11-05 taraması) |
| `data/teknopark_yonetimleri.json` | 115 teknoloji geliştirme bölgesi (yönetici şirket olarak önerilir) | Bakanlık TGB listesi |

Açıklaması olmayan firma yalnızca adı ve sektörüyle değerlendirilir; önerilerde zayıf kalır. Bazı teknoparkların firma
listesi yok ya da açıklamasız (ör. ODTÜ Teknokent, Teknopark İstanbul, İTÜ ARI Teknokent).

---

## Proje yapısı

```
run.sh                       kurulum + sunucu
requirements.txt             Python bağımlılıkları
package.json                 REA (rea-agents) ve proje içi Node
app/
  main.py                    FastAPI: YÖK araması, profil işleri, öneri uç noktaları
  akademik/
    pipeline.py              profil akışı (yapay zekâsız)
    suggest.py               firma havuzu + akademisyene firma önerisi
    firm_academics.py        firmaya akademisyen önerisi (OpenAlex)
    yokdir.py                YÖK ad araması
    discover.py navigator.py spider.py websearch.py google_search.py search_worker.py
                             kurum sitesinde kişiyi bulma (Scrapling, REA, arama motorları)
    sources.py trsources.py  YÖK, OpenAlex, Crossref, ORCID, Scholar, TR Dizin, OpenAIRE, Tez Merkezi
    dedup.py consensus.py    tekrar ayıklama, kaynaklar arası doğrulama
    industry.py              yayınlardaki firma ortaklıkları
    net.py rea.py recipes.py ağ, REA köprüsü, öğrenilmiş site tarifleri
    config.py text.py        ayarlar, metin yardımcıları
static/
  index.html style.css app.js
data/                        firma havuzu (yukarıda)
.runtime/akademik/           çalışma verisi: profiles/, site tarifleri, YÖK arama önbelleği (git'e girmez)
```

---

## API

| Uç nokta | Açıklama |
|---|---|
| `GET /api/session` | Oturum anahtarı ve firma sayısı |
| `GET /api/academics/search?q=` | YÖK'te ad araması |
| `POST /api/academics/jobs` | Profil çıkarmayı başlatır: `{"name", "yok_url", "university", "department", "email"}` |
| `GET /api/academics/jobs/{id}` | İlerleme kayıtları ve bitince profil |
| `GET /api/academics` | Çıkarılmış profiller |
| `GET /api/academics/{id}/suggest?sources=arge,tasarim,tskgv,teknopark,yonetim&city=` | Akademisyene firma önerisi |
| `GET /api/firms/search?q=` | Firma araması |
| `GET /api/firms/{id}` | Firma ve önerilen arama terimleri |
| `GET /api/firms/{id}/academics?q=` | Firmaya akademisyen önerisi |

POST istekleri `X-Session-Token` başlığı ister (sayfa açılışta alır).

---

## Eşleştir

Menüdeki **Eşleştir** bölümüne bir firma sorunu ya da proje çağrısı metni yapıştırılır. Sistem metinden arama terimlerini çıkarır
(dil modeli kullanmaz), terimler düzenlenir, sonra uygun akademisyenler (Sorun modu) ve ayrıca firmalar (Çağrı modu) eşleşen terimler
ve kanıt yayınlarla listelenir. Puanlama diğer ekranlarla aynıdır.

- `POST /api/match/terms` gövde `{"text": "..."}` (20–20.000 karakter) → `{"terms": [...]}`
- `POST /api/match` gövde `{"terms": [...], "mode": "problem"|"call", "sources": "", "city": "", "fields": ""}`

## İş birliği formu (UİF-01)

Formu sistem doldurur; ekranda form açılmaz. Önerilen akademisyen ya da üniversite kartındaki (ve eşleşen firma
kartlarındaki) iki düğme seçilen ikilinin sistemdeki bilgisini yazar:

- **⤓ Formu doldur**: sistemdeki şablon `data/templates/universite-isbirligi-formu.xlsx` (Üniversite İş Birliği
  Başvuru / Ön Değerlendirme Formu) doldurulur: başlıktaki kurum adı, üniversite / fakülte / birim, yürütücü ve ORCID,
  e-posta, uygulama alanı, gerekli uzmanlıklar (firma konuları), üniversite temsilcisi, form tarihi. Biçim, açılır
  listeler ve formüller korunur.
- **⤒ Excel yükle, doldursun**: seçtiğiniz başka bir Excel formunda etiketler okunur (Adı Soyadı, Unvan, Yürütücü /
  Araştırmacı, Üniversite, Fakülte, Bölüm, E-posta, ORCID, Firma adı, Sektör, Uzmanlık, Tarih) ve etiketin sağındaki
  boş hücreye (başlık satırıysa altındaki hücreye) yazılır. Firma bölümündeki ad / e-posta alanlarına akademisyen
  bilgisi yazılmaz.

Dolu hücreye dokunulmaz; sistemde olmayan bilgi (telefon, proje adı, özet …) boş kalır. Masaüstü uygulamasında dosya
İndirilenler klasörüne kaydedilip açılır, tarayıcıda indirilir. Firma sayfasındaki **⤓ Formu doldur** yalnız firma
bilgisini yazar.

## Ayarlar

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `PORT` | `8765` | Sunucu portu (`run.sh`) |
| `OPENALEX_API_KEY` | — | İsteğe bağlı OpenAlex anahtarı (Ayarlar ya da `.env`) |
| `EPO_KEY`, `EPO_SECRET` | — | EPO patentleri (Ayarlar ya da `.env`) |
| `SERPER_API_KEY` | — | Serper.dev Google sonuçları (Ayarlar ya da `.env`) |
| `PAYLASIM_ALANLARI` | `.trycloudflare.com` | Yerel dışında kabul edilen alan adları (ör. Cloudflare Tunnel ile paylaşım) |
| `CRAWL_MAX_PAGES` | `90` | Kurum sitesinde en çok sayfa |
| `CRAWL_CONCURRENCY` | `8` | Eşzamanlı sayfa |

---

## Bilinen sınırlar

- Öneriler kelime ve yayın eşleşmesine dayanır; anlam benzerliği aramaz. Açıklaması olmayan firmalar zayıf eşleşir.
- Firma → Akademisyen konu araması terimlere bağlıdır; otomatik terimler genel kalırsa elle düzenlenmelidir.
- Aynı ada sahip farklı akademisyenler OpenAlex'te karışabilir; profil çıkarmadan önce YÖK'te doğrulanmalıdır.
- Firma adı eşleştirmesi ilk iki ayırt edici kelimeye dayanır; aynı kelimelerle başlayan farklı firmalar birleşebilir.

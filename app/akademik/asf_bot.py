"""WhatsApp @asf botu: kendi sohbetinizde ("Kendine mesaj") arayüzdeki önerilerin aynısı, numaralı adımlarla.

  @asf → 1 Firma→Akademisyen · 2 Firma→Üniversite · 3 Üniversite→Firma · 4 Akademisyen→Firma
  ad → "X mi? 1 Evet 2 Hayır" (birden çok eşleşmede numaralı liste)
  akışa göre seçenek (belirli üniversite / il / kendi öneriniz) → öneriler → 1 PDF · 2 diğer öneri · 3 yeni arama

Hesaplar arayüzdeki uç noktaların kendisidir (main.py `bind`); varsayılanlar da arayüzle aynı (ör. Firma→Üniversite'de
firmanın ili). Konuşma yalnız "@asf" ile açılır; açıkken cevaplar önek istemez. "iptal" kapatır, 30 dk sessizlikte kapanır.
"""
from __future__ import annotations

import asyncio
import logging
import time

from . import report_pdf, whatsapp
from .text import fold

log = logging.getLogger(__name__)
SERVICES: dict = {}
TIMEOUT = 30 * 60
TRIGGER = "@asf"
_S: dict = {"stage": "", "at": 0.0}
_LOCK = asyncio.Lock()
FLOWS = {"1": ("firm", "academic", "Firma → Akademisyen"), "2": ("firm", "university", "Firma → Üniversite"),
         "3": ("university", "firm", "Üniversite → Firma"), "4": ("academic", "firm", "Akademisyen → Firma")}
MENU = "\n".join(f"{k}) {v[2]}" for k, v in FLOWS.items())
ASK_NAME = {"firm": "Firma adını yazın (ör. MAN Türkiye).", "university": "Üniversite adını yazın (ör. Ostim Teknik).",
            "academic": "Akademisyenin adını soyadını yazın (üniversitesini bilmeniz gerekmez)."}
HELP = f"""*ASF · WhatsApp öneri botu*
Başlatmak için *@asf* yazın; sonra hep numara ile ilerlersiniz.

{MENU}

• Adı yazın → bot "X mi?" diye sorar: *1* evet, *2* hayır (yeniden yazın)
• Firma → Akademisyen: belirli bir üniversitenin akademisyenleri ya da tüm Türkiye
• Firma → Üniversite: firmanın ilindekiler, tüm Türkiye ya da kendi eklediğiniz üniversite
• Üniversite / Akademisyen → Firma: önerilere kendi firmanızı da ekleyebilirsiniz
• Sonuçtan sonra: *1* ayrıntılı PDF (künye + öneriler + tamamlayıcı firma, konsorsiyum, düzenleme, laboratuvar) · hoca seçip hocanın PDF'i · diğer öneri · yeni arama
• *iptal*: kapat · *@asf yardım*: bu mesaj
Akademisyen profili daha önce çıkarılmadıysa birkaç dakika sürer; bitince haber verilir."""


def bind(**services) -> None:
    SERVICES.update(services)
    whatsapp.HANDLER = handle


def _reset(**kw) -> None:
    _S.clear()
    _S.update({"stage": "", "at": time.time()} | kw)


async def _call(name: str, *args):
    return await asyncio.to_thread(SERVICES[name], *args)


async def say(text: str) -> None:
    await whatsapp.reply(text)


async def handle(text: str) -> None:
    async with _LOCK:
        try:
            await _step(text.strip())
        except Exception as exc:  # noqa: BLE001 — sohbet düşmesin, kullanıcı nedeni görsün
            log.exception("ASF botu")
            await say(f"Bir sorun oldu: {getattr(exc, 'detail', None) or type(exc).__name__}. Tekrar deneyin ya da *iptal* yazın.")


def _num(low: str) -> int:
    return int(low) if low.isdigit() else -1


async def _step(text: str) -> None:
    raw = text.strip()
    triggered = raw.lower().startswith(TRIGGER)
    if triggered:
        raw = raw[len(TRIGGER):].strip(" :,-")
    low = fold(raw)
    active = _S.get("stage") and time.time() - _S.get("at", 0) <= TIMEOUT
    if not triggered and not active:
        return  # @asf ile başlamayan mesajlar (notlar vb.) okunmaz
    _S["at"] = time.time()
    if low in ("yardim", "help", "komutlar", "?"):
        await say(HELP)
        return
    if (triggered and not low) or low in ("yeni", "menu", "basla"):
        _reset(stage="flow")
        await say(f"ASF · Ne yapmak istiyorsunuz? Numarasını yazın:\n{MENU}")
        return
    if low in ("iptal", "cik", "bitir", "kapat"):
        _reset()
        await say("Kapatıldı. Yeniden başlamak için @asf yazın.")
        return
    stage = _S.get("stage", "")
    handler = {"flow": _flow, "name": _name, "confirm": _confirm, "option": _option, "extra_name": _extra_name,
               "extra_confirm": _extra_confirm, "wait": _waiting, "focus": _focus, "done": _after, "person_pick": _person_pick,
               "person": _person}.get(stage)
    if handler:
        await handler(raw, low)


# ------------------------------------------------------------------ 1. akış ve ad
async def _flow(raw: str, low: str) -> None:
    f = FLOWS.get(low)
    if not f:
        await say(f"1 ile {len(FLOWS)} arasında bir numara yazın:\n{MENU}")
        return
    _S.update(stage="name", src=f[0], dst=f[1], results={}, own=[], unis=[], city="")
    await say(ASK_NAME[f[0]])


async def _find(kind: str, q: str) -> list[dict]:
    if len(fold(q)) < (3 if kind == "academic" else 2):
        return []
    svc = {"firm": "firm_search", "university": "uni_search", "academic": "academic_search"}[kind]
    return (await _call(svc, q[:120]))[:9]


def _label(kind: str, x: dict) -> str:
    if kind == "firm":
        return f"{x['name']} · {', '.join(x.get('cities', [])[:1])}"
    if kind == "university":
        return f"{x['name']} · {x.get('city', '')}"
    return f"{x['name']} · {' · '.join(v for v in (x.get('title'), x.get('university')) if v)}"


async def _offer(kind: str, items: list[dict], stage: str) -> None:
    """Tek eşleşme: "X mi? 1 Evet 2 Hayır". Çok eşleşme: numaralı liste, 0 = hiçbiri."""
    _S.update(stage=stage, options=items)
    if len(items) == 1:
        await say(f"*{_label(kind, items[0])}* mi?\n1) Evet\n2) Hayır, başka ad yazacağım")
    else:
        await say("Hangisi? Numarasını yazın:\n" + "\n".join(f"{i}) {_label(kind, x)}" for i, x in enumerate(items, 1)) +
                  "\n0) Hiçbiri, başka ad yazacağım")


def _chosen(low: str) -> tuple[dict | None, bool]:
    """(seçilen, yeniden ad istensin mi)"""
    opts, n = _S.get("options") or [], _num(low)
    if len(opts) == 1:
        return (opts[0], False) if n == 1 or low in ("evet", "e") else (None, n == 2 or low in ("hayir", "h"))
    if n == 0:
        return None, True
    return (opts[n - 1], False) if 1 <= n <= len(opts) else (None, False)


async def _name(raw: str, low: str) -> None:
    items = await _find(_S["src"], raw)
    if not items:
        await say("Bulunamadı; başka bir yazım deneyin.")
        return
    await _offer(_S["src"], items, "confirm")


async def _confirm(raw: str, low: str) -> None:
    if _num(low) < 0 and low not in ("evet", "e", "hayir", "h"):
        await _name(raw, low)  # numara yerine yeni ad yazıldı
        return
    pick, again = _chosen(low)
    if again:
        _S["stage"] = "name"
        await say(ASK_NAME[_S["src"]])
        return
    if not pick:
        await say("Listedeki numaralardan birini yazın.")
        return
    src = _S["src"]
    _S["subject"] = {"kind": src, "id": pick.get("id", ""), "name": pick["name"], "item": pick}
    if src == "academic":
        await _start_profile(pick)
        return
    if src == "firm":
        await _ask_focus()
        return
    await _ask_option()


async def _ask_focus() -> None:
    """Firmanın hangi odakla arandığı (arayüzdeki "Konu terimleri"): kullanıcı görür, isterse kendisi yazar."""
    d = await _call("firm_detail", _S["subject"]["id"])
    if d.get("collect") == "due":  # tanıtım metni yok: sistem kendisi toplar (arayüzdekiyle aynı)
        await say("Bu firmanın tanıtım metni yok; LinkedIn, resmî site, Vikipedi ve web aramasından bilgi toplanıyor…")
        try:
            r = await _call("firm_collect", _S["subject"]["id"])
            d = r.get("firm") or d
            await say("Tanıtım metni toplandı." if r.get("found") else "Kaynaklarda tanıtım bulunamadı; sektöre göre aranacak.")
        except Exception:  # noqa: BLE001
            log.exception("ASF firma bilgisi")
    _S["subject"]["detail"] = d
    _S["q"] = ""
    known = [x for x in (", ".join(d.get("sectors") or []), d.get("summary", "")[:160]) if x]
    _S["stage"] = "focus"
    await say(f"*{_S['subject']['name']}* şu odakla aranacak:\n_{d.get('query') or '—'}_\n"
              + (f"(Elimizdeki bilgi: {' · '.join(known)})\n" if known else "")
              + "\n1) Bu terimlerle devam\n2) Terimleri kendim yazacağım (ör. bus, truck, vehicle software, manufacturing quality; "
              "üniversite seçerseniz Türkçe bölüm kelimeleri de: taşıt, kalite, üretim, yazılım)")


async def _focus(raw: str, low: str) -> None:
    if _S.get("focus_typing"):
        _S["q"] = raw[:300]
        _S["focus_typing"] = False
        await say(f"Tamam, terimler: _{_S['q']}_")
        await _ask_option()
    elif _num(low) == 1:
        await _ask_option()
    elif _num(low) == 2:
        _S["focus_typing"] = True
        await say("Terimleri virgülle yazın:")
    else:
        await say("1 ya da 2 yazın.")


# ------------------------------------------------------------------ 2. akışa göre seçenek
def _home_city() -> str:
    it = _S["subject"]["item"]
    return (it.get("cities") or [""])[0] if _S["subject"]["kind"] == "firm" else it.get("city", "")


async def _ask_option() -> None:
    src, dst, name = _S["src"], _S["dst"], _S["subject"]["name"]
    _S["stage"] = "option"
    if dst == "report":
        await _report_only()
    elif dst == "academic":
        await say(f"*{name}* için akademisyenler:\n1) Tüm Türkiye\n2) Belirli bir üniversiteden (adını soracağım)")
    elif dst == "university":
        city = _home_city()
        await say(f"*{name}* için üniversiteler:\n1) {city or 'Firmanın ili'} (arayüzdeki varsayılan)\n2) Tüm Türkiye\n"
                  "3) Kendi önerdiğim üniversiteyi de ekleyeceğim")
    else:
        city = _home_city() if src == "university" else ""
        first = f"1) {city} firmaları (arayüzdeki varsayılan)\n2) Tüm Türkiye\n" if city else "1) Tüm Türkiye\n"
        await say(f"*{name}* için firmalar:\n{first}{3 if city else 2}) Kendi önerdiğim firmayı da ekleyeceğim")


async def _option(raw: str, low: str) -> None:
    dst, n = _S["dst"], _num(low)
    city = _home_city() if _S["subject"]["kind"] != "academic" else ""
    if dst == "academic":
        if n == 1:
            await _run()
        elif n == 2:
            _S.update(stage="extra_name", extra="university")
            await say("Üniversite adını yazın (ör. Ostim Teknik).")
        else:
            await say("1 ya da 2 yazın.")
        return
    if dst == "university" or city:
        if n == 1:
            _S["city"] = city
            await _run()
        elif n == 2:
            await _run()
        elif n == 3:
            _S.update(stage="extra_name", extra="university" if dst == "university" else "firm")
            await say("Eklemek istediğiniz " + ("üniversitenin" if dst == "university" else "firmanın") + " adını yazın.")
        else:
            await say("1, 2 ya da 3 yazın.")
        return
    if n == 1:
        await _run()
    elif n == 2:
        _S.update(stage="extra_name", extra="firm")
        await say("Eklemek istediğiniz firmanın adını yazın.")
    else:
        await say("1 ya da 2 yazın.")


async def _extra_name(raw: str, low: str) -> None:
    items = await _find(_S["extra"], raw)
    if not items:
        await say("Bulunamadı; başka bir yazım deneyin.")
        return
    await _offer(_S["extra"], items, "extra_confirm")


async def _extra_confirm(raw: str, low: str) -> None:
    if _num(low) < 0 and low not in ("evet", "e", "hayir", "h"):
        await _extra_name(raw, low)
        return
    pick, again = _chosen(low)
    if again:
        _S["stage"] = "extra_name"
        await say("Adı yeniden yazın.")
        return
    if not pick:
        await say("Listedeki numaralardan birini yazın.")
        return
    if _S["dst"] == "academic":
        _S["unis"] = [{"id": pick["id"], "name": pick["name"]}]   # akademisyenler bu üniversiteyle süzülür
    elif all(o["id"] != pick["id"] for o in _S["own"]):
        _S["own"].append({"id": pick["id"], "name": pick["name"]})  # önerilere eklenir
    await _run()


# ------------------------------------------------------------------ 3. akademisyen profili
async def _start_profile(p: dict) -> None:
    jid = await _call("academic_saved", p)
    if jid:
        await _profile_ready(jid)
        return
    _S["stage"] = "wait"
    await say(f"*{p['name']}* seçildi. Profil kaynaklardan çıkarılıyor (birkaç dakika); bitince devam edeceğim…")
    jid = await _call("academic_start", p)
    asyncio.create_task(_wait(jid))  # bekleme kilidin dışında: bu arada "iptal" yazılabilir


async def _profile_ready(jid: str) -> None:
    _S["subject"]["id"] = jid
    await _ask_option()


async def _waiting(raw: str, low: str) -> None:
    await say("Profil hâlâ çıkarılıyor; bitince devam edeceğim. *iptal* ile vazgeçebilirsiniz.")


async def _wait(jid: str) -> None:
    st: dict = {}
    for _ in range(240):  # en çok ~20 dk
        await asyncio.sleep(5)
        if _S.get("stage") != "wait":
            return
        try:
            st = await _call("academic_status", jid)
        except Exception:  # noqa: BLE001
            continue
        if st.get("done"):
            break
    async with _LOCK:
        if _S.get("stage") != "wait":
            return
        try:
            if not st.get("done"):
                _reset()
                await say("Profil çok uzun sürdü; arayüzden deneyin.")
            elif st.get("error") or not st.get("result"):
                _reset()
                await say(f"Profil çıkarılamadı: {st.get('error') or 'bilinmeyen hata'}. @asf ile yeniden deneyin.")
            else:
                await say("Profil hazır.")
                await _profile_ready(jid)
        except Exception as exc:  # noqa: BLE001
            log.exception("ASF botu")
            await say(f"Bir sorun oldu: {getattr(exc, 'detail', None) or type(exc).__name__}.")


# ------------------------------------------------------------------ 4. öneriler
def _ids(key: str) -> str:
    return ",".join(o["id"] for o in _S.get(key) or [])


async def _run() -> None:
    dst, subj = _S["dst"], _S["subject"]
    _S["stage"] = "done"
    if dst == "academic":
        where = f" ({_S['unis'][0]['name']})" if _S["unis"] else ""
        await say(f"Akademisyenler aranıyor{where}…")
        out = await _call("firm_academics", subj["id"], _ids("unis"), _S.get("q", ""))
        rows = [p | {"_saved": True} for p in out.get("saved") or []] + list(out.get("people") or [])
        dept = [p | {"institution": p.get("university", ""), "_dept": True} for p in out.get("dept") or []]
        _S["results"]["academics"] = rows + dept
        lines = [f"{i}) {p['name']} · {p.get('institution') or ''}" + (f" · {_evidence(p)}" if _evidence(p) else "")
                 for i, p in enumerate(rows[:15], 1)]
        if dept:
            lines.append(f"\n*Bölümü firmanın alanında ({len(dept)}, YÖK kadrosu):*")
            lines += [f"{i}) {p['name']} · {p.get('department') or p.get('faculty')} · _{', '.join(p['hit'])}_"
                      for i, p in enumerate(dept[:15], len(rows) + 1)]
        title = f"*{subj['name']}* için {len(rows)} akademisyen{where}" + (f" + bölümü eşleşen {len(dept)} hoca" if dept else "")
    elif dst == "university":
        await say("Üniversiteler puanlanıyor (patent + yayın)…")
        out = await _call("firm_universities", subj["id"], _S["city"], _ids("own"), _S.get("q", ""))
        mine = list(out.get("picked") or [])
        rows = mine + list(out.get("items") or [])
        _S["results"]["universities"] = rows
        lines = [f"{i}) {'✚ ' if i <= len(mine) else ''}{u['name']} · {u.get('city', '')} · {u.get('patent_total') or 0} patent"
                 f" · {u.get('publications') or 0} konu yayını" for i, u in enumerate(rows[:15], 1)]
        title = f"*{subj['name']}* için {len(rows)} üniversite" + (f" ({_S['city']})" if _S["city"] else " (tüm Türkiye)")
    else:
        await say("Uygun firmalar aranıyor…")
        svc = "uni_firms" if subj["kind"] == "university" else "academic_firms"
        out = await _call(svc, subj["id"], _S["city"], _ids("own"))
        own = {o["id"] for o in _S["own"]}
        rows = sorted((f for g in out.get("groups") or [] for f in g.get("items") or []), key=lambda f: f.get("id") not in own)
        _S["results"]["firms"] = rows
        lines = [f"{i}) {'✚ ' if f.get('id') in own else ''}{f['name']} · {', '.join((f.get('cities') or [])[:1])}"
                 + (f" · {', '.join((f.get('matched') or [])[:3])}" if f.get("matched") else "") for i, f in enumerate(rows[:15], 1)]
        title = f"*{subj['name']}* için {len(rows)} firma" + (f" ({_S['city']})" if _S["city"] else "")
    for n in (out.get("notes") or [])[:2]:
        lines.append(f"ℹ️ {n}")
    body = "\n".join(lines) if rows else "Sonuç çıkmadı."
    more = f" (ilk 15; tamamı PDF'te)" if len(rows) > 15 else ""
    await say(f"{title}{more}:\n{body}\n\n{_next_menu()}")


def _evidence(p: dict) -> str:
    if p.get("_dept"):
        return f"bölüm: {p.get('department', '')}"
    if p.get("_saved"):
        return "profili çıkarılmış"
    return " · ".join(f"{k} {len(p.get(f) or [])}" for k, f in (("ortak yayın", "coauthor"), ("konu yayını", "topic"), ("patent", "patent"))
                      if p.get(f))


def _actions() -> list[tuple[str, str]]:
    """Sonuçtan sonraki seçenekler (numaralar sıraya göre verilir)."""
    dst = _S["dst"]
    if dst == "report":
        return [("acad", "Bu firmaya akademisyen öner"), ("uni", "Bu firmaya üniversite öner"), ("new", "Yeni arama")]
    rows = [("pdf", "Ayrıntılı PDF (künye + öneriler + tamamlayıcı firma, konsorsiyum, düzenleme, laboratuvar)")]
    if dst == "academic" and _S["results"].get("academics"):
        rows.append(("person", "Bir hoca seç (detay, benzerlik analizi, hocanın PDF'i)"))
    if dst == "academic" and not _S.get("unis"):
        rows.append(("uni", "Bu firmaya üniversite de öner"))
    if dst == "university" and not _S.get("own"):
        rows.append(("acad", "Bu firmaya akademisyen de öner"))
    rows.append(("new", "Yeni arama"))
    return rows


def _next_menu() -> str:
    return "Ne yapalım?\n" + "\n".join(f"{i}) {t}" for i, (_, t) in enumerate(_actions(), 1))


async def _after(raw: str, low: str) -> None:
    acts, n = _actions(), _num(low)
    key = "pdf" if low == "pdf" else acts[n - 1][0] if 1 <= n <= len(acts) else ""
    if key == "pdf":
        await _pdf()
    elif key in ("acad", "uni"):
        _S.update(dst="academic" if key == "acad" else "university", own=[], unis=[], city="")
        await _ask_option()
    elif key == "person":
        rows = _S["results"]["academics"]
        _S["stage"] = "person_pick"
        await say(f"Hangi akademisyen? Listedeki numarasını yazın (1–{min(len(rows), 15)}; PDF'teki tüm liste için 1–{len(rows)}).")
    elif key == "new":
        _reset(stage="flow")
        await say(f"Ne yapmak istiyorsunuz?\n{MENU}")
    else:
        await say(_next_menu())


# ------------------------------------------------------------------ 5. akademisyen detayı → benzerlik / firma önerisi
def _person_text(p: dict) -> str:
    works = [*(p.get("coauthor") or []), *(p.get("topic") or [])]
    lines = [f"*{p['name']}*", " · ".join(x for x in (p.get("title"), p.get("institution"), p.get("city")) if x)]
    if p.get("matched"):
        lines.append("Eşleşen terimler: " + ", ".join(p["matched"][:8]))
    if _evidence(p):
        lines.append("Kanıt: " + _evidence(p))
    if works:
        lines.append("Yayınlar:\n" + "\n".join(f"• {w.get('title', '')} ({w.get('year', '')})" for w in works[:6] if isinstance(w, dict)))
    if p.get("patent"):
        lines.append("Patentler:\n" + "\n".join(f"• {x.get('title', '')} ({x.get('year', '')})" for x in p["patent"][:4] if isinstance(x, dict)))
    links = [x for x in (p.get("openalex"), ("https://orcid.org/" + p["orcid"]) if p.get("orcid") and not str(p["orcid"]).startswith("http") else p.get("orcid")) if x]
    if links:
        lines.append("Bağlantılar: " + " · ".join(links))
    return "\n".join(l for l in lines if l)


async def _person_pick(raw: str, low: str) -> None:
    rows, n = _S["results"]["academics"], _num(low)
    if not 1 <= n <= len(rows):
        await say(f"1 ile {len(rows)} arasında bir numara yazın.")
        return
    _S.update(stage="person", person=rows[n - 1], analysis=None)
    await say(_person_text(rows[n - 1]) + "\n\n" + _person_menu())


def _person_menu() -> str:
    done = " (analiz dahil)" if _S.get("analysis") else ""
    return (f"Ne yapalım?\n1) {_S['subject']['name']} ile benzerlik analizi (Gemini)\n2) Bu hocanın PDF'i{done}\n"
            "3) Bu hocaya firma öner\n4) Listeye dön")


async def _person(raw: str, low: str) -> None:
    n, p = _num(low), _S["person"]
    if n == 1:
        await say("Benzerlik analizi yapılıyor (yayınlar ve patentler karşılaştırılıyor)…")
        side = {"kind": "academic", "id": p["id"], "name": p["name"]} if p.get("_saved") else \
            {"kind": "author", "id": p.get("openalex") or ("pat:" + p["name"]), "name": p["name"], "institution": p.get("institution") or ""}
        firm = {"kind": "firm", "id": _S["subject"]["id"], "name": _S["subject"]["name"]}
        d = await _call("similarity", firm, side)
        _S["analysis"] = d
        A = d.get("analysis") or {}
        themes = "\n".join(f"• {t.get('title')} ({t.get('strength')})" for t in (A.get("themes") or [])[:4])
        ideas = "\n".join(f"• {x.get('title')}" for x in (A.get("ideas") or [])[:3])
        await say(f"*Uyum puanı: {A.get('score', '?')}/100* · {A.get('verdict', '')}\n{A.get('summary', '')}"
                  + (f"\n\n*Ortak temalar*\n{themes}" if themes else "") + (f"\n\n*Proje fikirleri*\n{ideas}" if ideas else "")
                  + f"\n\n({'Gemini ' + d.get('model', '') if d.get('engine') == 'gemini' else 'yerel terim analizi'})"
                  "\n\n" + _person_menu())
    elif n == 2:
        await say("Hocanın PDF'i hazırlanıyor…")
        data = await asyncio.to_thread(report_pdf.person, _S["subject"], p, _S.get("analysis"))
        name = "ASF-hoca-" + "".join(ch if ch.isalnum() else "-" for ch in fold(p["name"]))[:30].strip("-") + ".pdf"
        await whatsapp.send_file(data, name, f"{p['name']} · {_S['subject']['name']} için hoca raporu")
        await say(_person_menu())
    elif n == 3:
        if p.get("_saved"):
            _S.update(src="academic", dst="firm", own=[], unis=[], city="",
                      subject={"kind": "academic", "id": p["id"], "name": p["name"], "item": p}, results={})
            await _ask_option()
            return
        people = await _find("academic", p["name"])
        if not people:
            await say("Bu ad YÖK'te bulunamadı; firma önerisi için profil çıkarılamıyor.")
            return
        _S.update(src="academic", dst="firm", own=[], unis=[], city="", results={})
        await say("Firma önerisi için akademisyenin YÖK kaydını seçin:")
        await _offer("academic", people, "confirm")
    elif n == 4:
        _S["stage"] = "done"
        await say(_next_menu())
    else:
        await say("1, 2, 3 ya da 4 yazın.")


async def _detail() -> dict:
    subj = _S["subject"]
    try:
        return await _call({"firm": "firm_detail", "university": "uni_detail", "academic": "academic_detail"}[subj["kind"]], subj["id"])
    except Exception:  # noqa: BLE001 — künye alınamazsa listedeki bilgiler yeter
        return subj.get("item") or {}


async def _report_only() -> None:
    _S["stage"] = "done"
    _S["dst"] = "report"
    await _pdf()
    await say(_next_menu())


async def _pdf() -> None:
    subj, res = _S["subject"], _S.get("results") or {}
    await say("Ayrıntılı PDF hazırlanıyor…")
    detail = await _detail()
    opps = {}
    if subj["kind"] == "firm":  # arayüzdeki "Fırsat raporu"nun 4 bölümü
        for kind in ("complement", "consortium", "regulation", "lab"):
            try:
                opps[kind] = await _call("firm_opps", subj["id"], kind)
            except Exception:  # noqa: BLE001 — bir bölüm okunamazsa diğerleri yine yazılır
                log.exception("ASF fırsat bölümü: %s", kind)
    data = await asyncio.to_thread(report_pdf.suggestions, subj | {"detail": detail, "opps": opps}, res)
    name = "ASF-" + "".join(ch if ch.isalnum() else "-" for ch in fold(subj["name"]))[:40].strip("-") + ".pdf"
    await whatsapp.send_file(data, name, f"{subj['name']} · {'firma raporu' if not any(res.values()) else 'öneri raporu'}")

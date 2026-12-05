"""Öneri sonuçlarından PDF (reportlab): WhatsApp @asf botunun "pdf" çıktısı."""
from __future__ import annotations

import io
import time
from pathlib import Path
from xml.sax.saxutils import escape

INK, MUTED, ACCENT, LINE = "#0f172a", "#5b6475", "#4f46e5", "#e2e8f0"
# Türkçe harfler için sistem TTF'i (macOS / Windows / Linux); bulunamazsa Helvetica
FONTS = [("/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"),
         ("C:/Windows/Fonts/arial.ttf", "C:/Windows/Fonts/arialbd.ttf"),
         ("C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/segoeuib.ttf"),
         ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf")]
_FONT: dict = {}


def _fonts() -> tuple[str, str]:
    if _FONT:
        return _FONT["r"], _FONT["b"]
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    for reg, bold in FONTS:
        if Path(reg).exists() and Path(bold).exists():
            try:
                pdfmetrics.registerFont(TTFont("ASF", reg))
                pdfmetrics.registerFont(TTFont("ASF-B", bold))
                _FONT.update(r="ASF", b="ASF-B")
                return "ASF", "ASF-B"
            except Exception:  # noqa: BLE001
                continue
    _FONT.update(r="Helvetica", b="Helvetica-Bold")
    return "Helvetica", "Helvetica-Bold"


def _t(x) -> str:
    text = str(x or "").translate({0x2010: "-", 0x2011: "-", 0x2012: "-", 0x00AD: "", 0x200B: "", 0x202F: " "})  # Arial'da olmayan tireler
    return escape(text).replace("\n", "<br/>")


def suggestions(subject: dict, results: dict) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    reg, bold = _fonts()
    st = {
        "eyebrow": ParagraphStyle("e", fontName=bold, fontSize=8.5, textColor=colors.HexColor(ACCENT), spaceAfter=2),
        "h1": ParagraphStyle("h1", fontName=bold, fontSize=20, leading=24, textColor=colors.HexColor(INK), spaceAfter=4),
        "lead": ParagraphStyle("l", fontName=reg, fontSize=9.5, leading=13, textColor=colors.HexColor(MUTED), spaceAfter=10),
        "h2": ParagraphStyle("h2", fontName=bold, fontSize=13, leading=16, textColor=colors.HexColor(INK), spaceBefore=12, spaceAfter=6),
        "cell": ParagraphStyle("c", fontName=reg, fontSize=8.5, leading=11, textColor=colors.HexColor(INK)),
        "cellb": ParagraphStyle("cb", fontName=bold, fontSize=8.8, leading=11, textColor=colors.HexColor(INK)),
        "small": ParagraphStyle("s", fontName=reg, fontSize=8, leading=10.5, textColor=colors.HexColor(MUTED)),
        "h3": ParagraphStyle("h3", fontName=bold, fontSize=10.5, leading=13, textColor=colors.HexColor(INK), spaceBefore=8, spaceAfter=2),
    }
    kind = {"firm": "FİRMA", "university": "ÜNİVERSİTE", "academic": "AKADEMİSYEN"}.get(subject.get("kind"), "")
    any_res = any((results or {}).values())
    story = [Paragraph(f"ACADEMIC SECTOR MATCHER · {kind} {'ÖNERİ VE FIRSAT RAPORU' if any_res else 'FIRSAT RAPORU'}", st["eyebrow"]),
             Paragraph(_t(subject.get("name")), st["h1"]),
             Paragraph(f"Oluşturma: {time.strftime('%d.%m.%Y %H:%M')} · Öneriler yapay zekâsızdır: terim eşleşmesi, "
                       "ortak yayın, EPO patentleri ve yayın hacmi.", st["lead"])]
    # Künye: seçilen firma / üniversite / akademisyen hakkında bilinenler
    d = subject.get("detail") or {}
    links = d.get("links") if isinstance(d.get("links"), dict) else {}
    facts = {
        "firm": [("Kaynaklar", " · ".join(d.get("sources") or [])), ("İl", ", ".join(d.get("cities") or [])),
                 ("Teknopark", ", ".join(d.get("parks") or [])), ("Sektör", ", ".join(d.get("sectors") or [])),
                 ("Web sitesi", d.get("website") or links.get("website", "")), ("LinkedIn", links.get("linkedin", "")),
                 ("Eşleştirme terimleri", d.get("query", "")),
                 ("Türkçe anahtar kelimeler", ", ".join((d.get("lab_keywords") or [])[:15]))],
        "university": [("İl", d.get("city", "")), ("Tür", d.get("kind", "")), ("Web sitesi", d.get("website", "")),
                       ("Patent", str(d.get("patents") if d.get("patents") is not None else ""))],
        "academic": [("Unvan", d.get("title", "")), ("Kurum", " · ".join(x for x in (d.get("institution"), d.get("department")) if x)),
                     ("ORCID", d.get("orcid", "")), ("İlgi alanları", ", ".join(d.get("interests") or [])),
                     ("Yayın / patent", f"{d.get('publications_n') or 0} yayın · {d.get('patents_n') or 0} patent"),
                     ("Son yayınlar", " · ".join(x for x in (d.get("recent") or []) if x))],
    }.get(subject.get("kind"), [])
    facts = [(k, v) for k, v in facts if v and str(v).strip()]
    if facts or d.get("summary"):
        story.append(Paragraph("Künye", st["h2"]))
        if facts:
            kt = Table([[Paragraph(f"<b>{_t(k)}</b>", st["small"]), Paragraph(_t(v), st["cell"])] for k, v in facts],
                       colWidths=[38 * mm, 144 * mm])
            kt.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.HexColor(LINE)),
                                    ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
            story.append(kt)
        if d.get("summary"):
            story += [Spacer(1, 6), Paragraph("<b>Tanım</b>", st["small"]), Paragraph(_t(str(d["summary"])[:3000]), st["cell"])]

    def table(title, head, rows, widths):
        if not rows:
            return
        story.append(Paragraph(f"{_t(title)} <font color='{MUTED}' size='9'>({len(rows)})</font>", st["h2"]))
        data = [[Paragraph(f"<b>{_t(h)}</b>", st["small"]) for h in head]] + rows
        t = Table(data, colWidths=[w * mm for w in widths], repeatRows=1)
        t.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.HexColor(ACCENT)),
            ("LINEBELOW", (0, 1), (-1, -1), 0.4, colors.HexColor(LINE)),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
            ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        story.append(t)

    P = lambda x, s="cell": Paragraph(_t(x), st[s])  # noqa: E731
    table("Önerilen akademisyenler", ["#", "Akademisyen", "Kurum", "Eşleşen terimler", "Kanıt"],
          [[P(i), P(p.get("name"), "cellb"), P(" · ".join(x for x in (p.get("title"), p.get("institution"), p.get("city")) if x)),
            P(", ".join((p.get("matched") or [])[:6])),
            P(("Profil çıkarıldı. " if p.get("_saved") else "") + " · ".join(
                f"{k} {len(p.get(f) or [])}" for k, f in (("Ortak yayın", "coauthor"), ("Konu yayını", "topic"), ("Patent", "patent"))
                if p.get(f)) + "".join(f"\n• {w.get('title', '')} ({w.get('year', '')})" for w in
                                       [*(p.get("coauthor") or []), *(p.get("topic") or [])][:2] if isinstance(w, dict)), "small")]
           for i, p in enumerate((results.get("academics") or [])[:60], 1)], [8, 34, 40, 38, 62])
    table("Önerilen üniversiteler", ["#", "Üniversite", "İl · tür", "Eşleşen terimler", "Patent / yayın"],
          [[P(i), P(u.get("name"), "cellb"), P(" · ".join(x for x in (u.get("city"), u.get("kind")) if x)),
            P(", ".join((u.get("matched") or [])[:6])), P(f"{u.get('patent_total') or 0} patent · {u.get('publications') or 0} konu yayını" +
              "".join(f"\n• {w.get('title', '')}" for w in [*(u.get("works") or []), *(u.get("patents") or [])][:2] if isinstance(w, dict)), "small")]
           for i, u in enumerate((results.get("universities") or [])[:60], 1)], [8, 44, 30, 42, 58])
    table("Önerilen firmalar", ["#", "Firma", "İl · kaynak", "Eşleşen terimler", "Özet"],
          [[P(i), P(f.get("name"), "cellb"), P(" · ".join([*(f.get("cities") or [])[:2], *(f.get("sources") or [])[:2]])),
            P(", ".join((f.get("matched") or [])[:6])), P(((f.get("evidence") or [""])[0] or f.get("summary") or "")[:220], "small")]
           for i, f in enumerate((results.get("firms") or [])[:80], 1)], [8, 44, 38, 44, 48])

    if subject.get("opps"):
        story += _opp_story(st, subject["opps"], subject.get("name", ""))

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont(reg, 7.5)
        canvas.setFillColor(colors.HexColor(MUTED))
        canvas.drawString(14 * mm, 10 * mm, "Academic Sector Matcher · WhatsApp @asf")
        canvas.drawRightString(A4[0] - 14 * mm, 10 * mm, f"{doc.page}")
        canvas.restoreState()

    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=14 * mm, rightMargin=14 * mm, topMargin=16 * mm, bottomMargin=18 * mm,
                      title=f"{subject.get('name')} · öneri raporu").build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()


def _styles():
    from reportlab.lib import colors
    from reportlab.lib.styles import ParagraphStyle
    reg, bold = _fonts()
    c = lambda h: colors.HexColor(h)  # noqa: E731
    return reg, {
        "eyebrow": ParagraphStyle("e", fontName=bold, fontSize=8.5, textColor=c(ACCENT), spaceAfter=2),
        "h1": ParagraphStyle("h1", fontName=bold, fontSize=20, leading=24, textColor=c(INK), spaceAfter=4),
        "lead": ParagraphStyle("l", fontName=reg, fontSize=9.5, leading=13, textColor=c(MUTED), spaceAfter=10),
        "h2": ParagraphStyle("h2", fontName=bold, fontSize=13, leading=16, textColor=c(INK), spaceBefore=12, spaceAfter=6),
        "h3": ParagraphStyle("h3", fontName=bold, fontSize=10.5, leading=13, textColor=c(INK), spaceBefore=6, spaceAfter=2),
        "cell": ParagraphStyle("c", fontName=reg, fontSize=9, leading=12.5, textColor=c(INK)),
        "small": ParagraphStyle("s", fontName=reg, fontSize=8, leading=10.5, textColor=c(MUTED)),
        "score": ParagraphStyle("sc", fontName=bold, fontSize=26, leading=30, textColor=c(ACCENT)),
    }


def person(firm: dict, p: dict, analysis: dict | None = None) -> bytes:
    """Tek hoca raporu: firmaya göre kanıtlar (yayın, patent, terimler) ve varsa benzerlik analizi (Gemini)."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    reg, st = _styles()
    P = lambda x, s="cell": Paragraph(_t(x), st[s])  # noqa: E731
    story = [Paragraph("ACADEMIC SECTOR MATCHER · HOCA RAPORU", st["eyebrow"]), P(p.get("name"), "h1"),
             P(" · ".join(x for x in (p.get("title"), p.get("institution"), p.get("city")) if x), "lead"),
             P(f"{firm.get('name')} için önerildi · {time.strftime('%d.%m.%Y %H:%M')}", "small")]
    facts = [("Eşleşen terimler", ", ".join(p.get("matched") or [])),
             ("Kanıt", " · ".join(f"{k} {len(p.get(f) or [])}" for k, f in (("Firmayla ortak yayın", "coauthor"),
                                                                            ("Konu yayını", "topic"), ("Patent", "patent")) if p.get(f))),
             ("OpenAlex", p.get("openalex", "")), ("ORCID", p.get("orcid", ""))]
    facts = [(k, v) for k, v in facts if v]
    if facts:
        story.append(Paragraph("Künye", st["h2"]))
        t = Table([[P(k, "small"), P(v)] for k, v in facts], colWidths=[38 * mm, 144 * mm])
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.HexColor(LINE))]))
        story.append(t)
    for title, key in (("Firmayla ortak yayınlar", "coauthor"), ("Konuyla ilgili yayınlar", "topic"), ("İlgili patentler", "patent")):
        rows = [w for w in p.get(key) or [] if isinstance(w, dict)]
        if rows:
            story.append(Paragraph(f"{title} ({len(rows)})", st["h2"]))
            for w in rows[:30]:
                story.append(P(f"• {w.get('title', '')} ({w.get('year', '')})" + (f" · {w.get('venue')}" if w.get("venue") else "")))
    if analysis:
        A = analysis.get("analysis") or {}
        story += [Paragraph(f"Benzerlik analizi · {firm.get('name')}", st["h2"]),
                  Paragraph(f"{A.get('score', '?')}/100", st["score"]), P(A.get("verdict"), "h3"), P(A.get("summary")), Spacer(1, 6)]
        for t_ in A.get("themes") or []:
            story += [P(f"{t_.get('title')} · {t_.get('strength')}", "h3"), P(t_.get("explanation"))]
        if A.get("ideas"):
            story.append(Paragraph("Proje fikirleri", st["h2"]))
            for x in A["ideas"]:
                story += [P(x.get("title"), "h3"), P(x.get("description"))]
        if A.get("caveats"):
            story.append(Paragraph("Çekinceler", st["h2"]))
            story += [P(f"• {c}") for c in A["caveats"]]
        story.append(P("Analiz: " + ("Gemini " + str(analysis.get("model") or "") if analysis.get("engine") == "gemini" else "yerel terim analizi"), "small"))
    else:
        story.append(P("Benzerlik analizi bu raporda yok; WhatsApp'ta hocayı seçip 1) Benzerlik analizi'ni çalıştırırsanız eklenir.", "small"))

    def footer(canvas, doc):
        canvas.saveState(); canvas.setFont(reg, 7.5); canvas.setFillColor(colors.HexColor(MUTED))
        canvas.drawString(14 * mm, 10 * mm, "Academic Sector Matcher · hoca raporu")
        canvas.drawRightString(A4[0] - 14 * mm, 10 * mm, f"{doc.page}"); canvas.restoreState()

    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=14 * mm, rightMargin=14 * mm, topMargin=16 * mm, bottomMargin=18 * mm,
                      title=f"{p.get('name')} · hoca raporu").build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()


def _opp_story(st, opps: dict, firm_name: str) -> list:
    """Arayüzdeki "Fırsat raporu"nun bölümleri: tamamlayıcı firma, konsorsiyum (AB projeleri), düzenleme, laboratuvar."""
    from reportlab.lib import colors
    from reportlab.lib.units import mm
    from reportlab.platypus import KeepTogether, PageBreak, Paragraph, Table, TableStyle

    P = lambda x, s="cell": Paragraph(_t(x), st[s])  # noqa: E731
    out = []

    def table(head, rows, widths):
        t = Table([[Paragraph(f"<b>{_t(h)}</b>", st["small"]) for h in head]] + rows, colWidths=[w * mm for w in widths], repeatRows=1)
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.HexColor(ACCENT)),
                               ("LINEBELOW", (0, 1), (-1, -1), 0.4, colors.HexColor(LINE)),
                               ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")])]))
        return t

    def part(no, title):
        out.extend([PageBreak(), Paragraph(f"<font color='{ACCENT}' size='10'>{no:02d}</font>  {_t(title)}", st["h1"])])

    n = 0
    d = opps.get("complement")
    if d is not None:
        n += 1
        part(n, "Tamamlayıcı firmalar")
        items = d.get("items") or []
        if not items:
            out.append(P(d.get("note") or "Tamamlayıcı firma bulunamadı.", "small"))
        else:
            out.append(P("Farklı sektörden, aynı üniversitenin patent ve proje profiline uyan firmalar. Zincir: A (bu firma) — Üniversite — B.", "lead"))
            out.append(table(["#", "B firması", "Ortak üniversite", "Ortak terimler"],
                             [[P(i), P(f"{x['b']['name']}\n" + ", ".join(x['b'].get('sectors') or []), "cell"),
                               P(f"{x['university']['name']} · {x['university'].get('city', '')}"),
                               P(", ".join((x.get("shared") or x.get("a_terms") or [])[:6]), "small")]
                              for i, x in enumerate(items, 1)], [8, 60, 56, 58]))
            for i, x in enumerate(items, 1):
                e = x.get("evidence") or {}
                pats = e.get("patents") or ([e["patent"]] if e.get("patent") else [])
                block = [P(f"{i}. {x['b']['name']} — {x['university']['name']}" + (" · aynı il" if x.get("same_city") else ""), "h3"),
                         P(f"A · {firm_name}: üniversiteyle ortak terimler: {', '.join(x.get('a_terms') or [])}", "small"),
                         P(f"B · {x['b']['name']} ({', '.join(x['b'].get('cities') or [])}): {', '.join(x.get('b_terms') or [])}", "small")]
                if x["b"].get("summary"):
                    block.append(P(x["b"]["summary"][:600], "small"))
                if e.get("teacher"):
                    block.append(P(f"Konuya en yakın buluş sahibi: {e['teacher']}", "small"))
                block += [P(f"• Patent: {q.get('title', '')} ({q.get('year', '')})" + (f" — buluş sahipleri: {', '.join(q.get('inventors') or [])}" if q.get("inventors") else ""), "small") for q in pats[:4]]
                block += [P(f"• AB projesi: {q.get('acronym', '')} — {q.get('title', '')}", "small") for q in (e.get("projects") or [])[:4]]
                out.append(KeepTogether(block))

    d = opps.get("consortium")
    if d is not None:
        n += 1
        part(n, "Konsorsiyum adayları (AB projeleri)")
        projects = d.get("projects") or []
        if not projects:
            out.append(P(d.get("note") or "Benzer AB projesi bulunamadı.", "small"))
        else:
            nodes = d.get("nodes") or []
            out.append(P(f"Firmanın terimleriyle eşleşen H2020 / Horizon Europe projeleri: {len(projects)} proje, "
                         f"{sum(1 for x in nodes if x.get('kind') == 'tr')} Türk kurumu, {sum(1 for x in nodes if x.get('kind') == 'eu')} yabancı ortak. Açık çağrı önerilmez.", "lead"))
            if d.get("own"):
                out.append(P(f"Bu firma {', '.join(d['own'])} projesinde yer aldı.", "h3"))
            out.append(P("Konsorsiyum adayları", "h2"))
            out.append(table(["Kurum", "Yer", "Eşleşen proje"],
                             [[P(x.get("name"), "cell"), P(x.get("city") or "Türkiye" if x.get("kind") == "tr" else ", ".join(v for v in (x.get("city"), x.get("country")) if v)),
                               P(", ".join(str(v) for v in (x.get("projects") or [])[:4]), "small")]
                              for x in sorted(nodes, key=lambda x: -len(x.get("projects") or []))[:60]], [80, 44, 58]))
            out.append(P("Proje ayrıntıları", "h2"))
            for i, q in enumerate(projects, 1):
                orgs = q.get("orgs") or []
                tr = [o for o in orgs if o.get("country") == "TR"]
                block = [P(f"{i}. {q.get('acronym') or q.get('id')} · {q.get('start', '')[:10]} – {q.get('end', '')[:10]}"
                           + (" · sürüyor" if q.get("status") == "SIGNED" else " · bitti" if q.get("status") == "CLOSED" else ""), "h3"),
                         P(q.get("title"), "cell")]
                if q.get("matched"):
                    block.append(P("Neden çıktı? Firmanın terimleri: " + ", ".join(q["matched"]), "small"))
                if q.get("objective"):
                    block.append(P(q["objective"][:700], "small"))
                block.append(P("Türk katılımcılar: " + (", ".join(f"{o.get('name')}{' (koordinatör)' if o.get('role') == 'coordinator' else ''}" for o in tr) or "yok"), "small"))
                block.append(P(f"Yabancı ortaklar ({len(orgs) - len(tr)}): " + ", ".join(f"{o.get('name')} ({o.get('country', '')})" for o in orgs if o.get("country") != "TR")[:900], "small"))
                out.append(KeepTogether(block))

    d = opps.get("regulation")
    if d is not None:
        n += 1
        part(n, "Düzenlemeler ve tarihler")
        items = sorted(d.get("items") or [], key=lambda r: not r.get("match"))
        if d.get("disclaimer"):
            out.append(P(d["disclaimer"], "small"))
        today = time.strftime("%Y-%m-%d")
        def nxt(r):
            ms = sorted((m for m in r.get("milestones") or [] if m.get("date") and m["date"] >= today), key=lambda m: m["date"])
            return f"{ms[0]['date']} · {ms[0].get('label', '')}" if ms else "—"
        out.append(table(["Düzenleme", "Eşleşme", "Yaklaşan tarih"],
                         [[P(f"{r.get('short')}\n{r.get('title', '')}"), P("Eşleşti" if r.get("match") else "Genel bilgi", "small"), P(nxt(r), "small")]
                          for r in items], [100, 26, 56]))
        for i, r in enumerate(items, 1):
            why = (f"Sektör: {', '.join(r.get('matched_sectors') or [])}. " if r.get("matched_sectors") else "") + \
                  (f"Tetikleyici terimler: {', '.join(r.get('matched_terms') or [])}." if r.get("matched_terms") else "")
            block = [P(f"{i}. {r.get('short')} — {r.get('act', '')}", "h3"), P(r.get("summary"), "small"),
                     P("Neden size? " + (why or "Eşleşmedi; genel bilgi."), "small")]
            block += [P(f"• {m.get('date') or m.get('text') or 'tarih doğrulanamadı'} — {m.get('label', '')}", "small")
                      for m in sorted(r.get("milestones") or [], key=lambda m: m.get("date") or "9999")]
            out.append(KeepTogether(block))

    d = opps.get("lab")
    if d is not None:
        n += 1
        part(n, "Akredite laboratuvarlar")
        items = d.get("items") or []
        if d.get("missing"):
            out.append(P("Akredite laboratuvar verisi yok.", "small"))
        elif not items:
            out.append(P(d.get("note") or "Eşleşen akredite laboratuvar yok.", "small"))
        else:
            out.append(P(f"{d.get('total', '')} akredite laboratuvar içinde {firm_name} konusuyla eşleşenler (TÜRKAK).", "lead"))
            for i, x in enumerate(items, 1):
                block = [P(f"{i}. {x.get('name')} · {x.get('type', '')}" + (" · firmanın kendi laboratuvarı" if x.get("own") else ""), "h3"),
                         P(" · ".join(v for v in (x.get("code"), x.get("city"), x.get("standard"), x.get("validity")) if v), "small"),
                         P("Eşleşen konular: " + ", ".join(x.get("matched") or []), "small")]
                block += [P(f"• {h}", "small") for h in (x.get("scope_hits") or [])[:6]]
                out.append(KeepTogether(block))
    return out

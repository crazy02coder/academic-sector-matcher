"""Academic Sector Matcher — akademisyen ↔ firma ↔ üniversite eşleştirme.

Akademik veri AkademikIz'den gelir (app/akademik/iz.py). Puanlama kuralladır (terim ağırlıkları, ortak yayın, patent, AB projesi);
yapay zekâ yalnız metinden konu çıkarmada, firma dosyasında, proje fikri ve benzerlik yorumunda kullanılır.
Firma havuzu: Ar-Ge/Tasarım Merkezleri, TSKGV şirketleri ve teknopark firmaları (data/).
"""
import asyncio
import base64
import os
import sys
import secrets
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

import re

import httpx
import logging

# httpx her isteğin tam adresini INFO'da yazar (OpenAlex api_key dahil): anahtar terminale/loga düşmesin
for _name in ('httpx', 'httpcore'):
    logging.getLogger(_name).setLevel(logging.WARNING)
from fastapi import FastAPI, HTTPException, Query, Request, WebSocket
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .akademik import firm_academics as akademik_firm, pipeline as akademik_pipeline, suggest as akademik_suggest
from .akademik import ai as akademik_ai, patents as akademik_patents, similarity as akademik_similarity
from .akademik import universities as akademik_uni, yokdir as akademik_yok
from .akademik.text import fold as akademik_fold
from .akademik import text as akademik_text
from .akademik import match as akademik_match
from .akademik import opportunities as akademik_opps
from .akademik import firm_intake as akademik_intake
from .akademik import settings as akademik_settings, whatsapp as akademik_wa, asf_bot as akademik_asf
from .akademik import forms as akademik_forms
from .akademik import bridge as akademik_bridge, catalog as akademik_catalog
from .akademik import iz as akademik_iz, programs as akademik_programs, topic as akademik_topic
from .akademik import links as akademik_links, tubitak as akademik_tubitak
from .akademik import copilot as akademik_copilot, voice as akademik_voice
from typing import Annotated, Literal

ROOT = Path(__file__).resolve().parents[1]
TOKEN = secrets.token_urlsafe(32)
app = FastAPI(title='Academic Sector Matcher')


def _known_host(host: str) -> bool:
    shared = [h.strip() for h in os.getenv('PAYLASIM_ALANLARI', '.trycloudflare.com').split(',') if h.strip()]
    return host in ('127.0.0.1', 'localhost', '::1', 'testserver') or any(host.endswith(h) for h in shared)


@app.middleware('http')
async def local_requests(request: Request, call_next):
    if not _known_host(request.url.hostname or ''):
        return JSONResponse({'detail': 'Uygulama yerel bağlantı kabul ediyor.'}, status_code=400)
    if request.method in ('POST', 'PUT', 'DELETE', 'PATCH'):
        origin = request.headers.get('origin')
        if origin and urlsplit(origin).netloc != request.headers.get('host'):
            return JSONResponse({'detail': 'Kaynak adresi eşleşmiyor.'}, status_code=403)
        if request.headers.get('x-session-token') != TOKEN:
            return JSONResponse({'detail': 'Sayfayı yenileyerek tekrar deneyin.'}, status_code=403)
    response = await call_next(request)
    response.headers['X-Content-Type-Options'] = 'nosniff'
    if request.url.path.startswith('/api/'):
        response.headers['Cache-Control'] = 'no-store'
    return response


@app.get('/api/session')
def session():
    firms, _ = akademik_suggest.pool()
    cities = sorted({c for f in firms for c in f['cities'] if c} | set(akademik_uni.cities()), key=akademik_fold)
    return {'session_token': TOKEN, 'firms': len(firms), 'universities': len(akademik_uni.all_universities()),
            'cities': cities, 'gemini': akademik_ai.enabled(), 'epo': akademik_patents.enabled()}


def _fields(raw: str):
    return akademik_suggest.parse_set(raw, akademik_suggest.FIRM_FIELDS)


def _ids(raw: str, limit: int = 30) -> set[str] | None:
    """Kullanıcının seçtiği kimlikler (virgüllü); en çok `limit` tane."""
    ids = [x.strip()[:120] for x in (raw or '').split(',') if x.strip()][:limit]
    return set(ids) or None


def _sources(sources: str):
    return {s for s in sources.split(',') if s in akademik_suggest.SOURCE_LABELS} or None


# ------------------------------------------------------------------ Akademisyen → firma
ACADEMIC_JOBS = {}


class AcademicRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    yok_url: str = Field(min_length=10, max_length=600)
    university: str = Field(default='', max_length=200)
    department: str = Field(default='', max_length=200)
    email: str = Field(default='', max_length=200)
    bulk: bool = False


@app.get('/api/academics/search')
def academic_search(q: str = '', uni: str = ''):
    if len(akademik_fold(q)) < 3:
        raise HTTPException(422, 'En az 3 harf yazın.')
    if akademik_iz.available():
        try:
            d = akademik_iz.get('/api/people/search', timeout=60, q=q[:120], **({'uni': uni[:200]} if uni else {}))
            return {'items': [akademik_iz.person(p) for p in d.get('items') or []], 'notice': d.get('notice') or '', 'in_uni': bool(d.get('in_uni'))}
        except akademik_iz.IzError:
            pass  # own search below
    akademik_yok.URGENT.set(True)  # kullanıcı bekliyor: arka plan taramalarının önüne geçer
    try:
        rows = asyncio.run(akademik_yok.search_people(q[:120]))
        here = [p for p in rows if uni and akademik_fold(p.get('university') or '') == akademik_fold(uni)]
        return {'items': here or rows, 'in_uni': bool(here)}
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'YÖK araması yapılamadı ({type(exc).__name__}).') from exc


@app.post('/api/academics/jobs', status_code=202)
def academic_job(body: AcademicRequest):
    if not body.yok_url.startswith('https://akademik.yok.gov.tr/'):
        raise HTTPException(422, 'YÖK aramasından bir kişi seçin.')
    if akademik_iz.available():  # AkademikIz collects: same sources, same local -> Git -> live order, same store
        try:
            job = akademik_iz.call('POST', '/api/jobs', body={**body.model_dump(exclude={'bulk'}), 'wos': not body.bulk}, timeout=90)
            return {'id': job['id'], 'source': 'akademikiz'}
        except akademik_iz.IzError as exc:
            if exc.status == 422:
                raise HTTPException(422, str(exc)) from exc
    if sum(1 for j in ACADEMIC_JOBS.values() if not j['done']) >= 2:
        raise HTTPException(409, 'Aynı anda en fazla iki profil çıkarılabilir; birinin bitmesini bekleyin.')
    job = {'id': secrets.token_hex(12), 'events': [], 'done': False, 'result': None, 'error': '', 'started': time.time(),
           'name': body.name}
    ACADEMIC_JOBS[job['id']] = job
    threading.Thread(target=lambda: asyncio.run(akademik_pipeline.run(job, body.model_dump())), daemon=True,
                     name=f"akademik-{job['id']}").start()
    return {'id': job['id']}


def _academic_result(job_id: str):
    if akademik_iz.JOB_ID.fullmatch(job_id):
        return None, akademik_iz.load(job_id)
    if not all(c in '0123456789abcdef' for c in job_id) or len(job_id) != 24:
        raise HTTPException(404, 'Profil bulunamadı.')
    job = ACADEMIC_JOBS.get(job_id)
    result = job['result'] if job else akademik_pipeline.load(job_id)
    return job, result


@app.get('/api/academics/jobs/{job_id}')
def academic_status(job_id: str):
    if akademik_iz.JOB_ID.fullmatch(job_id):
        try:
            s = akademik_iz.call('GET', f'/api/jobs/{job_id}/status', timeout=20)
        except akademik_iz.IzError as exc:
            raise HTTPException(exc.status if exc.status == 404 else 502, str(exc)) from exc
        rid = s.get('result_id') or job_id
        if s['done'] and not s['error'] and s['events']:
            akademik_iz.forget(rid)
        result = akademik_iz.load(rid) if s['done'] and not s['error'] else None
        return {'id': rid, 'done': s['done'], 'error': s['error'], 'events': s['events'], 'result': result}
    job, result = _academic_result(job_id)
    if not job and not result:
        raise HTTPException(404, 'Profil bulunamadı.')
    return {'id': job_id, 'done': job['done'] if job else True, 'error': job['error'] if job else '',
            'events': job['events'] if job else [], 'result': result}


@app.get('/api/academics')
def academic_list():
    return {'items': akademik_pipeline.saved()}


@app.get('/api/academics/citymap')
def academics_citymap():
    from .akademik import academic_map
    try:
        return asyncio.run(academic_map.city_map())
    except Exception as exc:  # noqa: BLE001 — ağ/servis hatası haritada okunur bir not olarak gösterilir
        raise HTTPException(502, f'Akademisyen sayıları alınamadı ({type(exc).__name__}).')


@app.get('/api/academics/{job_id}/suggest')
def academic_suggest(job_id: str, sources: str = '', city: str = '', q: str = '', basis: str = '', fields: str = '',
                     firms: str = '', title: int = 0):
    _, result = _academic_result(job_id)
    if not result:
        raise HTTPException(404, 'Önce profili çıkarın.')
    if q.strip():  # a topic, a publication or a patent was picked: the same search as "Konudan ara"
        return asyncio.run(akademik_topic.grouped(q[:300], _sources(sources), city[:800], _fields(fields), _ids(firms), bool(title)))
    result = asyncio.run(akademik_pipeline.ensure_patents(result))
    return akademik_suggest.suggest(result, _sources(sources), city[:800], q[:300],
                                    akademik_suggest.parse_set(basis, akademik_suggest.WORK_BASIS), _fields(fields),
                                    _ids(firms))


def _source(work, name: str):
    """Runs a read of an outside source; its failure is told as such, never as "nothing found"."""
    try:
        return asyncio.run(work)
    except (httpx.HTTPError, ValueError, OSError) as exc:
        raise HTTPException(502, f'{name} şu an okunamadı ({type(exc).__name__}). Biraz sonra yeniden deneyin.') from exc


@app.get('/api/academics/{job_id}/tubitak')
def academic_tubitak(job_id: str):
    _, result = _academic_result(job_id)
    if not result:
        raise HTTPException(404, 'Önce profili çıkarın.')
    p = result.get('profile') or {}
    return {'items': _source(akademik_tubitak.person(p.get('name') or '', p.get('institution') or '', str(p.get('orcid') or '')), 'TR Dizin')}


@app.post('/api/academics/{job_id}/refresh', status_code=202)
def academic_refresh(job_id: str):
    """The refresh of AkademikIz: a newer shared copy is taken from Git, otherwise the sources are read again."""
    if not akademik_iz.JOB_ID.fullmatch(job_id):
        raise HTTPException(409, "Bu kayıt AkademikIz'den gelmiyor; akademisyeni yeniden arayıp açın.")
    try:
        return {'id': akademik_iz.call('POST', f'/api/jobs/{job_id}/refresh', timeout=60)['id']}
    except akademik_iz.IzError as exc:
        raise HTTPException(exc.status, str(exc)) from exc


@app.get('/api/academics/{job_id}/calls')
def academic_calls(job_id: str):
    _, result = _academic_result(job_id)
    if not result:
        raise HTTPException(404, 'Önce profili çıkarın.')
    return asyncio.run(akademik_topic.calls_for(result))


class Face(BaseModel):
    name: str = Field(min_length=3, max_length=200)
    uni: str = Field(default='', max_length=200)
    orcid: str = Field(default='', max_length=80)
    yok_id: str = Field(default='', max_length=64)


class Faces(BaseModel):
    people: list[Face] = Field(max_length=80)


@app.post('/api/people/photos')
def people_photos(body: Faces):
    """Portraits of the people on screen; AkademikIz links each to one YÖK record by ORCID, or by name and university."""
    if not akademik_iz.available():
        return {'items': [{'state': 'none', 'photo': ''} for _ in body.people]}
    ask = [{'name': p.name, 'university': (akademik_opps.match_university(p.uni) or {}).get('name') or p.uni, 'orcid': p.orcid, 'yok_id': p.yok_id} for p in body.people]
    try:
        rows = akademik_iz.call('POST', '/api/people/photos', body={'people': ask}, timeout=25)['items']
    except akademik_iz.IzError as exc:
        raise HTTPException(exc.status if hasattr(exc, 'status') else 502, str(exc)) from exc
    return {'items': [{'state': r['state'], 'photo': f"/api/iz/image?path=/api/yok-photo/{r['yok_id']}" if r['state'] == 'ready' else ''} for r in rows]}


@app.get('/api/iz/image')
def iz_image(path: str = ''):
    """Portraits and logos kept by AkademikIz, read through this site."""
    found = akademik_iz.image(path)
    if not found:
        return Response(status_code=404, headers={'Cache-Control': 'private, max-age=600'})
    return Response(found[0], media_type=found[1], headers={'Cache-Control': 'public, max-age=86400',
                                                            'Content-Security-Policy': "default-src 'none'; sandbox"})


@app.get('/api/academics/{job_id}/patents')
def academic_patents(job_id: str):
    _, result = _academic_result(job_id)
    if not result:
        raise HTTPException(404, 'Önce profili çıkarın.')
    return asyncio.run(akademik_pipeline.ensure_patents(result))['patents']


# ------------------------------------------------------------------ Ana sayfa · kataloglar · konu · ekip
@app.get('/api/home')
def home_numbers():
    return akademik_catalog.home()


@app.get('/api/catalog/firms')
def catalog_firms(q: str = '', cities: str = '', sectors: str = '', sources: str = '', parks: str = '', sort: str = 'oncelik', page: int = 1, per: int = 24):
    return akademik_catalog.firms(q[:120], cities[:800], sectors[:800], sources[:120], parks[:1500], sort[:12], page, per)


@app.get('/api/catalog/universities')
def catalog_universities(q: str = '', city: str = '', kind: str = '', sort: str = 'yayin'):
    return asyncio.run(akademik_catalog.unis(q[:120], city[:800], kind[:80], sort[:12]))


@app.get('/api/topic/{kind}')
def topic_find(kind: Literal['firms', 'universities', 'academics', 'team', 'teydeb', 'ardeb', 'web', 'calls', 'terms'], q: str = '', cities: str = '',
               unis: str = '', sources: str = '', exact: int = 0, title: int = 0):
    if len(akademik_fold(q)) < 3:
        raise HTTPException(422, 'Konuyu yazın (en az 3 harf).')
    q, cities, as_is = q[:600], cities[:800], bool(exact)
    if kind in ('teydeb', 'ardeb'):
        return _source(akademik_topic.projects(q, kind, as_is), 'TÜBİTAK proje listesi')
    work = {'terms': lambda: akademik_topic.understand(q, as_is, bool(title)), 'firms': lambda: akademik_topic.firms(q, cities, _sources(sources), exact=as_is), 'universities': lambda: akademik_topic.unis(q, cities, exact=as_is),
            'academics': lambda: akademik_topic.academics(q, cities, _ids(unis, 12), exact=as_is), 'web': lambda: akademik_topic.web(q, as_is),
            'team': lambda: akademik_topic.team(q, cities, _ids(unis, 12), exact=as_is), 'calls': lambda: akademik_topic.calls_near(q, as_is)}[kind]
    try:
        return asyncio.run(work())
    except Exception as exc:  # noqa: BLE001
        logging.getLogger('uvicorn.error').exception('topic %s', kind)
        raise HTTPException(502, f'Arama tamamlanamadı ({type(exc).__name__}).') from exc


class BridgeSide(BaseModel):
    kind: Literal['academic', 'author', 'university']
    id: str = Field(min_length=1, max_length=200)
    name: str = Field(default='', max_length=200)
    institution: str = Field(default='', max_length=200)


class BridgeRequest(BaseModel):
    a: BridgeSide
    firm: str = Field(pattern=r'^[0-9a-f]{12}$')
    refresh: bool = False


def _bridge(work):
    try:
        return asyncio.run(work)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'Kanıtlar okunamadı ({type(exc).__name__}).') from exc


@app.post('/api/bridge/why')
def bridge_why(body: BridgeRequest):
    return _bridge(akademik_bridge.why(body.a.model_dump(), body.firm))


@app.post('/api/bridge/draft')
def bridge_draft(body: BridgeRequest):
    return _bridge(akademik_bridge.draft(body.a.model_dump(), body.firm, body.refresh))


class PartnerSide(BaseModel):
    kind: Literal['academic', 'university', 'firm', 'other']
    id: str = Field(default='', max_length=80)
    name: str = Field(default='', max_length=200)
    oa: str = Field(default='', pattern=r'^(I\d{1,15})?$')


class NewWorkRequest(BaseModel):
    a: PartnerSide
    b: PartnerSide
    topic: str = Field(default='', max_length=200)
    picks: list[Annotated[str, Field(pattern=r'^[0-9a-f]{10}$')]] = Field(default=[], max_length=8)
    refresh: bool = False


@app.post('/api/bridge/material')
def bridge_material(body: NewWorkRequest):
    d = _bridge(akademik_bridge.material(body.a.model_dump(), body.b.model_dump()))
    return d | {'groups': [g | {'items': [{k: x[k] for k in ('id', 'title', 'year', 'url')} for x in g['items']]} for g in d['groups']]}


@app.post('/api/bridge/new')
def bridge_new(body: NewWorkRequest):
    return _bridge(akademik_bridge.new_work(body.a.model_dump(), body.b.model_dump(), body.topic, body.picks, body.refresh))


@app.get('/api/campus/{uid}')
def campus(uid: str):
    """Volume, areas and past partners of a university; the parts that cannot be read stay empty."""
    u = _uni(uid)
    past = akademik_uni.partners()[0].get(uid) or {}
    ids = {akademik_suggest._key(f['name']): f['id'] for f in akademik_suggest.pool()[0]} if past else {}

    async def both():
        return await asyncio.gather(akademik_uni.uni_volume(uid), akademik_uni.uni_topics(u))
    try:
        volume, topics = asyncio.run(both())
    except Exception:  # noqa: BLE001
        volume, topics = {}, []
    return u | {'volume': volume, 'topics': [{'name': n, 'count': c} for n, c, _ in topics[:18]],
                'projects': [{k: p[k] for k in ('title', 'acronym', 'year', 'url')} for p in akademik_uni.uni_projects(uid)[:60]],
                'partners': sorted(({'id': ids.get(k, ''), 'name': rows[0]['firm'], 'projects': rows[:6], 'count': len(rows)}
                                    for k, rows in past.items()), key=lambda x: -x['count'])[:40]}


@app.get('/api/campus/{uid}/links')
def campus_links(uid: str):
    return _source(akademik_links.university(_uni(uid)), 'OpenAlex')


@app.get('/api/campus/{uid}/tubitak')
def campus_tubitak(uid: str, q: str = '', page: int = 1):
    return _source(akademik_tubitak.university(_uni(uid), q[:120], max(1, min(page, 50))), 'TR Dizin')


@app.get('/api/campus/{uid}/works')
def campus_works(uid: str, q: str = '', page: int = 1):
    return _source(akademik_uni.works(_uni(uid), q[:120], max(1, min(page, 40))), 'OpenAlex')


@app.get('/api/uni-logo/{uid}')
def uni_logo(uid: str):
    """The university's logo from AkademikIz's store; the icon of its own site when there is none."""
    u = _uni(uid)
    found = None
    if akademik_iz.available():
        try:
            iid = akademik_iz.university_id(u['name'], uid)
            found = akademik_iz.image(f'/api/organization-logo/universities/{iid}') if iid else None
        except akademik_iz.IzError:
            pass
    if found:
        return Response(found[0], media_type=found[1], headers={'Cache-Control': 'public, max-age=604800', 'Content-Security-Policy': "default-src 'none'; sandbox"})
    site = urlsplit(u.get('website') or '').hostname or ''
    if not site:
        return Response(status_code=404, headers={'Cache-Control': 'private, max-age=600'})
    return RedirectResponse(f'https://www.google.com/s2/favicons?domain={site}&sz=128', headers={'Cache-Control': 'no-store'})


@app.get('/api/campus/{uid}/faculties')
def campus_faculties(uid: str):
    u = _uni(uid)
    if akademik_iz.available():
        try:
            iid = akademik_iz.university_id(u['name'], uid)
            if iid:
                d = akademik_iz.get(f'/api/universities/{iid}', timeout=60)
                return {'uid': iid, 'items': [{'name': f['name'], 'raw': f['raw']} for f in d.get('items') or []], 'source': 'akademikiz'}
        except akademik_iz.IzError:
            pass
    d = yok_university(u['name'])
    return {'uid': d['id'], 'items': [{'name': f['name'], 'raw': f['raw']} for f in d['items']], 'source': 'yok'}


@app.get('/api/campus/{uid}/departments')
def campus_departments(uid: str, yok: str = '', faculty: str = ''):
    _uni(uid)
    if akademik_iz.available():
        try:
            d = akademik_iz.get(f'/api/universities/{yok[:120]}/departments', timeout=90, faculty=faculty[:300])
            if d.get('departments'):
                return {'items': [{k: x.get(k) for k in ('name', 'key', 'count')} for x in d['departments']]}
        except akademik_iz.IzError:
            pass
    return {'items': [{k: x.get(k) for k in ('name', 'key', 'count')} for x in yok_faculty(yok, faculty)['departments']]}


@app.get('/api/campus/{uid}/staff')
def campus_staff(uid: str, yok: str = '', faculty: str = '', department: str = ''):
    """Everybody of the department in YÖK Akademik; the list is kept in AkademikIz's shared store."""
    _uni(uid)
    if akademik_iz.available():
        try:
            d = akademik_iz.get(f'/api/universities/{yok[:120]}/department-staff', timeout=150, faculty=faculty[:300], department=department[:300])
            return {'people': [akademik_iz.person(p) for p in d.get('people') or []]}
        except akademik_iz.IzError as exc:
            if exc.status == 404:
                raise HTTPException(404, str(exc)) from exc
    people = yok_faculty(yok, faculty)['people']
    return {'people': [akademik_iz.person(p) for p in people if not department or department in (p.get('department_raw'), p.get('department'))]}


# ------------------------------------------------------------------ Firma → akademisyen
@app.get('/api/firms/search')
def firm_search(q: str = '', city: str = ''):
    if not akademik_fold(q) and not city:  # Firmalar sayfası açılışı: tüm havuz öncelik sırasıyla
        return {'items': akademik_suggest.find_firms('', '', 200, list_all=True)}
    if len(akademik_fold(q)) < 2 and not city:
        raise HTTPException(422, 'En az 2 harf yazın ya da bir il seçin.')
    return {'items': akademik_suggest.find_firms(q[:120], city[:50], 60)}


# Firma haritası sekmeleri: kaynak anahtarlarından gruplar (havuzun kendisinden sayılır, ağ isteği yok).
_MAP_GROUPS = {'all': ('Tümü', None), 'arge': ('Ar-Ge', {'arge'}), 'tasarim': ('Tasarım', {'tasarim'}),
               'savunma': ('Savunma', {'tskgv'}), 'teknopark': ('Teknopark', {'teknopark', 'yonetim'})}


def _in_group(f: dict, group: str) -> bool:
    keys = _MAP_GROUPS.get(group, _MAP_GROUPS['all'])[1]
    return keys is None or bool(keys & set(f.get('sources') or []))


@app.get('/api/firms/citymap')
def firms_citymap():
    firms = akademik_suggest.pool()[0]
    out = {}
    for key, (label, _) in _MAP_GROUPS.items():
        counts, total = {}, 0
        for f in firms:
            if not _in_group(f, key):
                continue
            cities = {c for c in (f.get('cities') or []) if c}
            if cities:
                total += 1
            for c in cities:
                counts[c] = counts.get(c, 0) + 1
        out[key] = {'label': label, 'total': total,
                    'cities': [{'city': c, 'count': n} for c, n in sorted(counts.items(), key=lambda x: -x[1])]}
    return {'groups': out}


@app.get('/api/firms/citymap/{city}')
def firms_citymap_city(city: str, group: str = 'all'):
    want = akademik_fold(city[:50])
    rows = [akademik_suggest.firm_public(f) for f in akademik_suggest.pool()[0]
            if _in_group(f, group) and any(akademik_fold(c) == want for c in (f.get('cities') or []))]
    rows.sort(key=lambda f: (f['tier'], f['name']))
    return {'items': rows[:400], 'total': len(rows), 'group': _MAP_GROUPS.get(group, _MAP_GROUPS['all'])[0]}


@app.get('/api/firms/{firm_id}')
def firm_detail(firm_id: str, fields: str = ''):
    firm = akademik_suggest.firm_by_id(firm_id[:12])
    if not firm:
        raise HTTPException(404, 'Firma bulunamadı.')
    from app.akademik.concepts import turkish_keywords
    return akademik_suggest.firm_public(firm) | {'query': akademik_firm.default_query(firm, _fields(fields)),
                                                 'collect': akademik_intake.collect_state(firm),
                                                 'thin': akademik_suggest.thin(firm),
                                                 'collected': firm['links'].get('collected', ''),
                                                 'fields': {k: len(v) for k, v in firm['field_texts'].items()},
                                                 'lab_keywords': turkish_keywords([firm['name'], *firm.get('texts', [])])}


@app.post('/api/firms/{firm_id}/collect')
def firm_collect(firm_id: str):
    """Tanıtım metni olmayan firma: LinkedIn / site / Vikipedi / web aramasından bilgi topla ve eşleştirmeye kat."""
    firm = _firm(firm_id)
    try:
        out = asyncio.run(akademik_intake.collect(firm))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'Firma bilgisi toplanamadı ({type(exc).__name__}).') from exc
    return out | {'firm': firm_detail(firm_id)}


def _firm(firm_id: str):
    firm = akademik_suggest.firm_by_id(firm_id[:12])
    if not firm:
        raise HTTPException(404, 'Firma bulunamadı.')
    return firm


@app.get('/api/firms/{firm_id}/partners')
def firm_partners(firm_id: str):
    """Universities the firm has already worked with in EU projects."""
    firm = _firm(firm_id)
    rows = akademik_uni.partners()[1].get(akademik_suggest._key(firm['name'])) or {}
    out = [{**{k: u.get(k, '') for k in ('id', 'name', 'city', 'logo')}, 'projects': projects[:6], 'count': len(projects)}
           for uid, projects in rows.items() if (u := akademik_uni.by_id(uid))]
    return {'items': sorted(out, key=lambda x: -x['count'])}


@app.get('/api/firms/{firm_id}/links')
def firm_links(firm_id: str):
    return {'items': _source(akademik_links.firm(_firm(firm_id)), 'OpenAlex')}


@app.get('/api/firms/{firm_id}/tubitak')
def firm_tubitak(firm_id: str, part: Literal['teydeb', 'ardeb'] = 'teydeb'):
    read = akademik_tubitak.firm_teydeb if part == 'teydeb' else akademik_tubitak.firm_ardeb
    return {'items': _source(read(_firm(firm_id)), 'TÜBİTAK proje listesi')}


@app.get('/api/firms/{firm_id}/patents')
def firm_patents(firm_id: str):
    firm = _firm(firm_id)
    try:
        return asyncio.run(akademik_patents.cached_firm_patents(firm['id'], firm['name']))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'EPO okunamadı ({type(exc).__name__}).') from exc


@app.get('/api/firms/{firm_id}/universities')
def firm_universities(firm_id: str, city: str = '', q: str = '', basis: str = '', fields: str = '', unis: str = ''):
    firm = _firm(firm_id)
    return asyncio.run(akademik_uni.suggest_universities(
        firm, q[:300] or akademik_firm.default_query(firm, _fields(fields)), city[:800],
        basis=akademik_suggest.parse_set(basis, {'patent': 1, 'publication': 1}), fields=_fields(fields),
        only=_ids(unis, 12)))


@app.get('/api/firms/{firm_id}/academics')
def firm_academics(firm_id: str, q: str = '', basis: str = '', fields: str = '', city: str = '', unis: str = '', nodept: int = 0):
    firm = akademik_suggest.firm_by_id(firm_id[:12])
    if not firm:
        raise HTTPException(404, 'Firma bulunamadı.')
    allowed = {'coauthor': 1, 'article': 1, 'proceeding': 1, 'book': 1, 'thesis': 1, 'patent': 1}
    cities = akademik_suggest.split_list(city[:800])
    try:
        out = asyncio.run(akademik_firm.suggest(firm, q[:300] or akademik_firm.default_query(firm, _fields(fields)),
                                                basis=akademik_suggest.parse_set(basis, allowed), fields=_fields(fields),
                                                unis=_ids(unis), limit=200 if city or unis else 40,
                                                only=_keep_unis(cities, _ids(unis))))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'OpenAlex okunamadı ({type(exc).__name__}).') from exc
    out = _people_filter(out, cities, _ids(unis))
    dept = []
    if not nodept:  # arayüz bölüm kadrosunu ayrıca ister (/dept): yayın önerileri YÖK'ü beklemeden gelir
        d = firm_dept(firm_id, unis=unis, q=q)
        dept, out['notes'] = d['dept'], (out.get('notes') or []) + d['notes']
    return out | {'people': _with_city((out.get('people') or [])[:40]), 'saved': _with_city(out.get('saved') or []), 'dept': dept}


@app.get('/api/firms/{firm_id}/academics/{job_id}')
def firm_academic(firm_id: str, job_id: str, q: str = ''):
    """One academic the user looked up by name, scored for this firm."""
    firm = akademik_suggest.firm_by_id(firm_id[:12])
    if not firm or not (akademik_iz.JOB_ID.fullmatch(job_id) or re.fullmatch(r'[0-9a-f]{24}', job_id)):
        raise HTTPException(404, 'Kayıt bulunamadı.')
    row = akademik_firm.one(firm, job_id, q[:300] or akademik_firm.default_query(firm, None))
    if not row:
        raise HTTPException(404, 'Profil bulunamadı.')
    return _with_city([row])[0]


@app.get('/api/firms/{firm_id}/dept')
def firm_dept(firm_id: str, unis: str = '', q: str = ''):
    """Seçilen üniversitede bölüm/program adı firmanın alanında olan kadro (YÖK kurum dizini)."""
    firm = akademik_suggest.firm_by_id(firm_id[:12])
    if not firm:
        raise HTTPException(404, 'Firma bulunamadı.')
    picked = [u for u in (akademik_uni.by_id(x) for x in sorted(_ids(unis, 3) or [])) if u]
    if not picked:
        return {'dept': [], 'notes': [], 'keys': []}
    default = akademik_firm.default_query(firm, None)
    keys = _dept_keys(firm, q[:300] or default, default)
    try:
        dept, notes = asyncio.run(_dept_people([u['name'] for u in picked], keys))
    except Exception as exc:  # noqa: BLE001 — YÖK'e ulaşılamazsa yayın önerileri yine gelir
        dept, notes = [], [f'YÖK bölüm kadrosu okunamadı ({type(exc).__name__}).']
    return {'dept': [p | {'key': akademik_firm.person_key(p)} for p in dept], 'notes': notes, 'keys': keys}


# Firma terimi → YÖK bölüm/program adında aranacak Türkçe kök (ör. "Hibrit ve Elektrikli Taşıtlar", "Üretimde Kalite Kontrol")
DEPT_EN_TR = {'vehicle': ['tasit', 'arac'], 'automotive': ['otomotiv', 'tasit'], 'bus': ['tasit', 'otomotiv'], 'truck': ['tasit', 'otomotiv'],
              'electric': ['elektrik'], 'hybrid': ['hibrit'], 'powertrain': ['motor', 'tasit'], 'engine': ['motor'],
              'software': ['yazilim', 'bilgisayar'], 'quality': ['kalite'], 'manufacturing': ['uretim', 'imalat'], 'production': ['uretim', 'imalat'],
              'mechatronic': ['mekatronik'], 'machine': ['makine'], 'machinery': ['makine'], 'robot': ['robot', 'mekatronik'],
              'defense': ['savunma'], 'aviation': ['havacilik', 'ucak'], 'aerospace': ['havacilik', 'uzay'], 'energy': ['enerji'],
              'materials': ['malzeme'], 'welding': ['kaynak'], 'logistics': ['lojistik'], 'chemistry': ['kimya'], 'textile': ['tekstil'],
              'electronics': ['elektronik'], 'electronic': ['elektronik'], 'communication': ['haberlesme'], 'telecommunication': ['haberlesme'],
              'conveyor': ['makine'], 'transmission': ['makine'], 'mechanical': ['makine'], 'hydraulic': ['makine', 'hidrolik'],
              'pneumatic': ['makine'], 'automation': ['otomasyon'], 'mechatronics': ['mekatronik'], 'computer': ['bilgisayar'],
              'construction': ['insaat'], 'food': ['gida'], 'agriculture': ['tarim', 'ziraat'], 'medical': ['biyomedikal'],
              'biomedical': ['biyomedikal'], 'pharmaceutical': ['eczaci'], 'chemical': ['kimya'], 'casting': ['dokum', 'metal'],
              'steel': ['metal'], 'metallurgy': ['metalurji', 'metal'], 'polymer': ['polimer'], 'plastic': ['plastik', 'polimer'],
              'ceramic': ['seramik'], 'furniture': ['mobilya'], 'electric': ['elektrik'], 'electrical': ['elektrik'],
              'railway': ['rayli'], 'maritime': ['deniz'], 'shipbuilding': ['gemi'], 'optics': ['optik'], 'mapping': ['harita']}
DEPT_SKIP = {'bolum', 'bolumu', 'program', 'programi', 'teknoloji', 'teknolojisi', 'teknolojileri', 'muhendisligi', 'fakultesi',
             'meslek', 'yuksekokulu', 'anabilim', 'dali', 'bilimleri', 've', 'ile'}


# Firma metnindeki Türkçe sanayi kelimesi → YÖK bölüm/program adında aranacak kök (yalnız alan adları; dolgu kelime girmez)
TR_DEPT = {'otomotiv': 'otomotiv', 'otobus': 'tasit', 'kamyon': 'tasit', 'tasit': 'tasit', 'arac': 'arac', 'motor': 'motor',
           'elektrik': 'elektrik', 'elektrikli': 'elektrik', 'hibrit': 'hibrit', 'uretim': 'uretim', 'imalat': 'imalat',
           'kalite': 'kalite', 'yazilim': 'yazilim', 'bilgisayar': 'bilgisayar', 'mekatronik': 'mekatronik', 'makine': 'makine',
           'makina': 'makine', 'otomasyon': 'otomasyon', 'kontrol': 'kontrol', 'robot': 'robot', 'robotik': 'robot',
           'savunma': 'savunma', 'havacilik': 'havacilik', 'ucak': 'ucak', 'elektronik': 'elektronik', 'haberlesme': 'haberlesme',
           'enerji': 'enerji', 'malzeme': 'malzeme', 'metal': 'metal', 'metalurji': 'metalurji', 'dokum': 'dokum',
           'plastik': 'plastik', 'kompozit': 'kompozit', 'polimer': 'polimer', 'tekstil': 'tekstil', 'gida': 'gida',
           'kimya': 'kimya', 'ilac': 'eczaci', 'lojistik': 'lojistik', 'insaat': 'insaat', 'rayli': 'rayli',
           'denizcilik': 'deniz', 'gemi': 'gemi', 'biyomedikal': 'biyomedikal', 'medikal': 'biyomedikal',
           'biyoteknoloji': 'biyotekno', 'tarim': 'tarim', 'harita': 'harita', 'seramik': 'seramik', 'mobilya': 'mobilya',
           'iklimlendirme': 'iklimlendirme', 'sogutma': 'sogutma', 'optik': 'optik', 'telekom': 'haberlesme'}


def _tr_dept(word: str) -> str:
    """Ekli biçim de ("araçları", "üretiminde", "taşıtlar"); yalnız gerçek Türkçe ek atılır ("aracılık" araç olmaz)."""
    for sfx in ('', *akademik_firm.TR_SUFFIX):
        base = word[:len(word) - len(sfx)] if sfx else word
        if (not sfx or word.endswith(sfx)) and len(base) >= 3 and base in TR_DEPT:
            return TR_DEPT[base]
    return ''


def _dept_keys(firm: dict, q: str, default: str = '') -> list[str]:
    """Bölüm/program adında aranacak kökler: firmanın sektörü ve tanıtım metnindeki sanayi kelimeleri + konu terimleri
    (İngilizce terim Türkçe bölüm köküne çevrilir: vehicle → taşıt, araç; control → kontrol)."""
    q_words = akademik_fold(q or '').split()
    typed = set(q_words) - set(akademik_fold(default).split())  # kullanıcının kutuya kendi yazdığı kelimeler

    def keys(w: str) -> tuple[list[str], str]:
        tr = _tr_dept(w)
        return [x for x in DEPT_EN_TR.get(w, DEPT_EN_TR.get(w.rstrip('s'), [])) or ([tr] if tr else []) or
                ([_tr_dept(akademik_text.EN_TR[w])] if w in akademik_text.EN_TR else []) if x], tr

    # tanıtım metninde bir kez geçen kelime ("kontrollü büyüme") bölüm kökü olmaz; en az iki kez geçen olur
    seen: dict[str, int] = {}
    for w in (w for t in firm.get('texts') or [] for w in akademik_fold(t).split()):
        for x in keys(w)[0]:
            seen[x] = seen.get(x, 0) + 1
    words = {x for x, n in seen.items() if n >= 2}
    for w in [*(w for t in firm.get('sectors') or [] for w in akademik_fold(t).split()), *q_words]:
        found, tr = keys(w)
        words.update(found)
        if not tr and w in typed and w not in DEPT_EN_TR and w not in akademik_text.EN_TR and len(w) >= 4 \
                and w not in DEPT_SKIP and not re.fullmatch(r'[a-z]+(tion|ing|ics|ity|al|ery|ive|able|s)', w):
            words.add(w[:6] if len(w) > 6 else w)  # kullanıcının yazdığı Türkçe kelime olduğu gibi (hidrolik, kaynak…)
    return sorted(words)


# Bölüm taraması: YÖK'e yük bindirmemek için fakülteler sırayla okunur; önce önbellekte olanlar (istek yok), sonra adı
# firmanın alanına en yakın olanlar. Bir aramada en çok DEPT_MAX_NEW yeni fakülte okunur (7 gün önbellekte kalır,
# sonraki arama sıradakilerle devam eder). Sanayiyle ilgisi olmayan fakülteler (tıp, hukuk…) adı eşleşmedikçe okunmaz.
DEPT_MAX_NEW = 6
DEPT_FAC_GOOD = ('muhendislik', 'teknoloji', 'meslek yuksekokulu', 'teknik', 'fen fakultesi', 'mimarlik', 'uygulamali',
                 'havacilik', 'denizcilik', 'ziraat', 'tarim', 'orman', 'tasarim', 'iktisadi')
DEPT_FAC_SKIP = ('tip fakultesi', 'dis hekimligi', 'hukuk', 'ilahiyat', 'islami ilimler', 'egitim fakultesi', 'iletisim',
                 'spor bilimleri', 'edebiyat', 'dil ve tarih', 'konservatuvar', 'siyasal', 'enstitu', 'rektorluk',
                 'yabanci diller', 'veteriner', 'hemsirelik', 'turizm', 'guzel sanatlar', 'insan ve toplum')


def _fac_rank(fac_raw: str, keys: list[str], cached: bool) -> int:
    f = akademik_fold(fac_raw)
    named = any(k in f for k in keys)
    score = (20 if cached else 0) + (10 if named else 0) + (5 if any(g in f for g in DEPT_FAC_GOOD) else 0)
    return score - (30 if any(s in f for s in DEPT_FAC_SKIP) and not named else 0)


async def _dept_people(uni_names: list[str], keys: list[str]) -> tuple[list[dict], list[str]]:
    out, notes = [], []
    if not keys:
        return out, notes
    for name in uni_names:
        d = await _yok_university(name)
        if not d:
            continue
        facs = [(fac, akademik_yok.staff_cached(d['raw'], fac['raw'])) for fac in d['items']]
        facs.sort(key=lambda x: -_fac_rank(x[0]['raw'], keys, x[1]))
        new = left = miss = 0
        for fac, cached in facs:
            if not cached:
                if _fac_rank(fac['raw'], keys, False) < 0:
                    continue
                if new >= DEPT_MAX_NEW:
                    left += 1
                    continue
                new += 1
            try:
                fd = await akademik_yok.faculty_detail(d['id'], fac['raw'])
            except Exception:  # noqa: BLE001
                fd = None
            miss = miss + 1 if fd is None and not cached else 0
            if miss == 1:
                continue  # kadrosu boş birim olabilir: tek birim yüzünden tarama durmaz
            if miss:
                notes.append(f'{d["name"]}: YÖK kadrosu şu an okunamadı; bölüm eşleşmesi eksik olabilir.')
                break  # YÖK yanıt vermiyor: üst üste istek atılmaz
            for p in (fd or {}).get('people') or []:
                where = akademik_fold(' '.join((p.get('department_raw') or p.get('department') or '', p.get('program') or '')))
                hit = [k for k in keys if k in where]
                if hit:
                    out.append({k: p.get(k, '') for k in ('name', 'title', 'university', 'faculty', 'department', 'program',
                                                          'url', 'email', 'orcid')} | {'hit': hit})
        if left:
            notes.append(f'{d["name"]}: {left} fakülte daha var; bir sonraki aramada onlar da taranır.')
    out.sort(key=lambda p: -len(p['hit']))
    return out[:120], notes


def _with_city(rows: list[dict]) -> list[dict]:
    """Akademisyenin kurumunun ili (sonuç haritası için): kurum adı YÖK üniversitesine eşlenir; eşlenmezse boş."""
    return [p | {'city': (akademik_opps.match_university(p.get('institution') or '') or {}).get('city', ''), 'key': akademik_firm.person_key(p)} for p in rows]


def _keep_unis(cities: set[str], unis: set[str] | None) -> set[str] | None:
    """İl/üniversite süzgecinden geçen üniversite kimlikleri; süzgeç yoksa None."""
    if not cities and not unis:
        return None
    return {u['id'] for u in akademik_uni.all_universities() if (not cities or u['city'] in cities) and (not unis or u['id'] in unis)}


def _people_filter(out: dict, cities: set[str], unis: set[str] | None) -> dict:
    """Akademisyenler kurumlarına göre süzülür: kurum adı YÖK üniversitesine eşlenir (OpenAlex adı çoğu zaman İngilizce)."""
    keep = _keep_unis(cities, unis)
    if keep is None:
        return out
    ok = lambda p: (akademik_opps.match_university(p.get('institution') or '') or {}).get('id') in keep
    before = len(out.get('people') or []) + len(out.get('saved') or [])
    out = out | {'people': [p for p in out.get('people') or [] if ok(p)], 'saved': [p for p in out.get('saved') or [] if ok(p)]}
    after = len(out['people']) + len(out['saved'])
    if before > after:
        out['notes'] = (out.get('notes') or []) + [f'Kurum süzgeci: {before} akademisyenden {after} tanesi seçilen il/üniversitede.']
    return out


# ------------------------------------------------------------------ Firma ekle (LinkedIn ilanları · resmî site · Vikipedi)
class IntakeJob(BaseModel):
    id: str = Field(pattern=r'^\d{8,12}$')
    title: str = Field(default='', max_length=200)
    location: str = Field(default='', max_length=160)
    url: str = Field(default='', max_length=300)


class IntakePreview(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    city: str = Field(default='', max_length=60)
    website: str = Field(default='', max_length=300)
    company: str = Field(default='', max_length=160)
    linkedin_url: str = Field(default='', max_length=300)
    jobs: list[IntakeJob] = Field(default_factory=list, max_length=25)
    auto_linkedin: bool = False
    about: str = Field(default='', max_length=600)
    industry: str = Field(default='', max_length=160)
    logo: str = Field(default='', max_length=600)


class IntakeSource(BaseModel):
    label: str = Field(default='', max_length=80)
    url: str = Field(default='', max_length=600)


class IntakeSave(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    city: str = Field(default='', max_length=60)
    website: str = Field(default='', max_length=300)
    linkedin: str = Field(default='', max_length=300)
    logo: str = Field(default='', max_length=600)
    sector: str = Field(default='', max_length=120)
    text: str = Field(default='', max_length=20000)
    sources: list[IntakeSource] = Field(default_factory=list, max_length=10)


@app.get('/api/intake/linkedin')
def intake_linkedin(name: str = '', city: str = ''):
    if len(akademik_fold(name)) < 2:
        raise HTTPException(422, 'Firma adını yazın (en az 2 harf).')
    name = akademik_intake.short_name(name)  # ticaret unvanı ekleri ve "(Ar-Ge -1)" LinkedIn aramasına girmez
    return asyncio.run(akademik_intake.linkedin_candidates(name[:120], city[:60]))


@app.post('/api/intake/preview')
def intake_preview(body: IntakePreview):
    if body.website and not akademik_intake.normalize_site(body.website):
        raise HTTPException(422, 'Site adresi geçersiz.')
    return asyncio.run(akademik_intake.preview(body.name, body.city, body.website, body.company, body.linkedin_url,
                                               [j.model_dump() for j in body.jobs], body.auto_linkedin,
                                               about=body.about, industry=body.industry, logo=body.logo))


_INTAKE_LOCK = threading.Lock()


@app.post('/api/intake/save')
def intake_save(body: IntakeSave):
    try:
        with _INTAKE_LOCK:
            return akademik_intake.save(body.model_dump())
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


# ------------------------------------------------------------------ Fırsatlar (yalnız data/ dosyaları okunur)
@app.get('/api/opportunities/map')
def opportunities_map():
    return akademik_opps.arge_map()


@app.get('/api/opportunities/map/{city}')
def opportunities_city(city: str):
    return akademik_opps.city_firms(city[:50])


@app.get('/api/atlas')
def atlas_all():
    return akademik_opps.atlas()


@app.get('/api/atlas/{kind}/{city}')
def atlas_city(kind: Literal['arge', 'tgb', 'tech'], city: str, sector: str = ''):
    return akademik_opps.atlas_city(kind, city[:50], sector[:80])


OPPORTUNITY = {'complement': akademik_opps.complementary, 'consortium': akademik_opps.consortium,
               'regulation': akademik_opps.regulations, 'lab': akademik_opps.accredited_labs}


@app.get('/api/firms/{firm_id}/opportunities/{kind}')
def firm_opportunities(firm_id: str, kind: Literal['complement', 'consortium', 'regulation', 'lab']):
    return OPPORTUNITY[kind](_firm(firm_id))


# ------------------------------------------------------------------ Üniversite → firma
@app.get('/api/universities')
def university_list(q: str = '', city: str = ''):
    return {'items': akademik_uni.search(q[:120], city[:50])}


def _uni(uid: str):
    u = akademik_uni.by_id(uid[:120])
    if not u:
        raise HTTPException(404, 'Üniversite bulunamadı.')
    return u


@app.get('/api/universities/{uid}')
def university_detail(uid: str):
    u = _uni(uid)
    try:
        pats = asyncio.run(akademik_uni.uni_patents(u))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'EPO okunamadı ({type(exc).__name__}).') from exc
    return u | {'patents': pats, 'terms': akademik_suggest.readable([t for t, _ in akademik_uni.uni_terms(pats).most_common(50)], 16)}


@app.get('/api/universities/{uid}/firms')
def university_firms(uid: str, sources: str = '', city: str = '', q: str = '', fields: str = '', firms: str = '', title: int = 0):
    _uni(uid)
    try:
        return asyncio.run(akademik_uni.suggest_firms(uid, _sources(sources), city[:800], q[:300], _fields(fields), _ids(firms), bool(title)))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'Öneri hazırlanamadı ({type(exc).__name__}).') from exc


# ------------------------------------------------------------------ Patent görüntüleyici (EPO)
def _numbers(n: list[str]) -> list[str]:
    numbers = [x for x in n[:12] if re.fullmatch(r"[A-Z]{2}\d{4,14} ?[A-Z]\d?", x)]
    if not numbers:
        raise HTTPException(422, 'Geçersiz patent numarası.')
    if not akademik_patents.enabled():
        raise HTTPException(503, 'EPO anahtarı tanımlı değil.')
    return numbers


async def _epo(coro):
    try:
        return await coro
    except akademik_patents.PatentError as exc:
        raise HTTPException(404 if 'bulunamadı' in str(exc) else 503, str(exc)) from None
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"EPO'ya ulaşılamadı ({type(exc).__name__}).") from None


@app.get('/api/patents/description')
async def patent_description(n: list[str] = Query(default=[])):
    """Patent ailesinin açıklama metni (yalnız EP/WO yayınlarında tam metin var)."""
    return await _epo(akademik_patents.description(_numbers(n)))


@app.get('/api/patents/document')
async def patent_document(n: list[str] = Query(default=[])):
    """Özgün belgenin taranmış sayfa sayısı; sayfalar /api/patents/page/… ile gelir."""
    return await _epo(akademik_patents.document(_numbers(n)))


@app.get('/api/patents/page/{pub}/{n}.png')
async def patent_page(pub: str, n: int):
    if not re.fullmatch(r"[A-Z]{2}\d{4,14}[A-Z]\d?", pub) or not 1 <= n <= 500:
        raise HTTPException(422, 'Geçersiz sayfa.')
    if not akademik_patents.enabled():
        raise HTTPException(503, 'EPO anahtarı tanımlı değil.')
    png = await _epo(akademik_patents.page(pub, n))
    return Response(png, media_type='image/png', headers={'Cache-Control': 'public, max-age=604800'})


# ------------------------------------------------------------------ Benzerlik (Gemini)
class Side(BaseModel):
    kind: str = Field(pattern='^(academic|author|firm|university)$')
    id: str = Field(min_length=1, max_length=200)
    name: str = Field(default='', max_length=200)
    institution: str = Field(default='', max_length=200)


class SimilarityRequest(BaseModel):
    a: Side
    b: Side
    refresh: bool = False


@app.get('/api/similarity/scores')
def similarity_scores():
    return akademik_similarity.scores()


@app.post('/api/similarity')
def similarity(body: SimilarityRequest):
    try:
        return asyncio.run(akademik_similarity.analyse(body.a.model_dump(), body.b.model_dump(), body.refresh))
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'Benzerlik ölçülemedi ({type(exc).__name__}).') from exc


# ------------------------------------------------------------------ Eşleştir (metinden terim, terimden akademisyen ve firma)
class MatchText(BaseModel):
    text: str = Field(min_length=20, max_length=20000)


class MatchRequest(BaseModel):
    terms: list[Annotated[str, Field(min_length=1, max_length=60)]] = Field(min_length=1, max_length=10)
    mode: Literal['problem', 'call'] = 'problem'
    sources: str = Field(default='', max_length=80)
    city: str = Field(default='', max_length=50)
    fields: str = Field(default='', max_length=80)
    pairs: dict[str, str] = Field(default={}, max_length=12)


@app.get('/api/match/calls')
def match_calls():
    hamle = akademik_match.hamle_calls() + akademik_programs.contests()
    try:
        return {'items': hamle + asyncio.run(akademik_match.calls())}
    except Exception as exc:  # noqa: BLE001 — akış okunamazsa HAMLE çağrıları yine listelenir
        return {'items': hamle, 'note': f'TÜBİTAK duyuruları okunamadı ({type(exc).__name__}).'}


@app.post('/api/match/terms')
def match_terms(body: MatchText):
    return asyncio.run(akademik_match.extract(body.text))


@app.post('/api/match')
def match_run(body: MatchRequest):
    try:
        return asyncio.run(akademik_match.match(body.terms, body.mode, _sources(body.sources), body.city, _fields(body.fields),
                                                {k[:60]: v[:60] for k, v in body.pairs.items()}))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'OpenAlex okunamadı ({type(exc).__name__}).') from exc


# ------------------------------------------------------------------ Ayarlar (Gemini · WhatsApp)
class GeminiSettings(BaseModel):
    key: str = Field(default='', max_length=200)
    model: str = Field(default='', max_length=80, pattern=r'^[a-zA-Z0-9.\-]*$')
    clear: bool = False


class KeySettings(BaseModel):
    keys: dict[str, str] = {}
    clear: list[str] = []


class WaSettings(BaseModel):
    auto: bool = False


@app.get('/api/settings')
def settings_get():
    return akademik_settings.public()


@app.post('/api/settings/gemini')
def settings_gemini(body: GeminiSettings):
    change = {'gemini_model': body.model.strip()}
    if body.clear:
        change['gemini_key'] = None
    elif body.key.strip():
        change['gemini_key'] = body.key.strip()
    akademik_settings.save(**change)
    return akademik_settings.public()


@app.post('/api/settings/keys')
def settings_keys(body: KeySettings):
    change = {k: v.strip()[:300] for k, v in body.keys.items() if k in akademik_settings.KEYS and v.strip()}
    change |= {k: None for k in body.clear if k in akademik_settings.KEYS}
    akademik_settings.save(**change)
    if {'epo_key', 'epo_secret'} & set(change):
        akademik_patents._TOKEN.update(value='', exp=0)  # yeni anahtarla yeniden kimlik alınır
    return akademik_settings.public()


# ------------------------------------------------------------------ Assistant: written chat, voice and its settings
class AssistantSettings(BaseModel):
    name: str | None = Field(default=None, max_length=40)
    voice: str | None = Field(default=None, max_length=40)
    tone: str | None = Field(default=None, max_length=40)
    address: Literal['siz', 'sen'] | None = None
    extra: str | None = Field(default=None, max_length=600)
    color: str | None = Field(default=None, max_length=20)


@app.get('/api/settings/assistant')
def assistant_get():
    return akademik_voice.persona() | {'voices': [{'id': k, 'label': k, 'gender': g, 'style': s} for k, (g, s) in akademik_voice.VOICES.items()],
                                       'tones': list(akademik_voice.TONES), 'colors': list(akademik_voice.COLORS), 'ready': akademik_voice.ready()}


@app.post('/api/settings/assistant')
def assistant_save(body: AssistantSettings):
    for value, allowed in ((body.voice, akademik_voice.VOICES), (body.tone, akademik_voice.TONES), (body.color, akademik_voice.COLORS)):
        if value is not None and value not in allowed:
            raise HTTPException(422, 'Bu seçenek listede yok.')
    akademik_voice.save_persona(body.model_dump())
    return assistant_get()


@app.post('/api/settings/assistant/preview')
async def assistant_preview(body: AssistantSettings):
    """One spoken sentence with the chosen voice and tone, before it is saved."""
    p = akademik_voice.persona()
    try:
        wav = await akademik_voice.preview(body.name or p['name'], body.voice or p['voice'], body.tone or p['tone'])
    except PermissionError as exc:
        raise HTTPException(422, str(exc))
    except ImportError:
        raise HTTPException(503, 'Ses paketi (google-genai) sunucuda kurulu değil.')
    except Exception as exc:  # noqa: BLE001 -- the reason stays in the log, the key never leaves the server
        logging.getLogger('uvicorn.error').warning('Voice preview failed: %s', type(exc).__name__)
        raise HTTPException(502, 'Ses örneği alınamadı. Gemini anahtarının sesli modele erişimi olmayabilir ya da kullanım sınırı dolmuş olabilir.')
    return Response(wav, media_type='audio/wav')


@app.post('/api/copilot/chat')
async def copilot_chat(body: akademik_copilot.ChatIn):
    if not body.message.strip() and not body.call:
        raise HTTPException(422, 'Bir şey yazın.')
    return StreamingResponse(akademik_copilot.stream(body), media_type='text/event-stream', headers={'X-Accel-Buffering': 'no'})


@app.websocket('/ws/assistant')
async def assistant_socket(ws: WebSocket):
    """The HTTP middleware does not cover sockets: address and origin are checked here, the token in the first message."""
    origin = ws.headers.get('origin')
    if not _known_host(ws.url.hostname or '') or not origin or urlsplit(origin).netloc != ws.headers.get('host'):
        await ws.close(code=4403)
        return
    await akademik_voice.serve(ws, TOKEN)


class KeyTest(BaseModel):
    service: Literal['openalex', 'epo', 'serper']


@app.post('/api/settings/keys/test')
async def settings_keys_test(body: KeyTest):
    """Kayıtlı anahtarla küçük bir istek: anahtar geçerli mi."""
    from .akademik import config as akademik_config
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            if body.service == 'openalex':
                keyed = 'api_key' in akademik_config.OPENALEX_PARAMS
                r = await client.get('https://api.openalex.org/works', params={'per-page': 1, 'select': 'id', **akademik_config.OPENALEX_PARAMS})
                if r.status_code in (401, 403):
                    return {'ok': False, 'message': 'OpenAlex anahtarı geçersiz.'}
                if r.status_code == 429:
                    return {'ok': False, 'message': 'OpenAlex günlük istek sınırı doldu.'}
                if r.status_code != 200:
                    return {'ok': False, 'message': f'OpenAlex HTTP {r.status_code} döndürdü.'}
                return {'ok': True, 'message': 'Bağlantı başarılı; anahtar geçerli.' if keyed else 'Bağlantı başarılı; anahtar yok, ortak kota kullanılıyor.'}
            if body.service == 'epo':
                if not akademik_patents.enabled():
                    return {'ok': False, 'message': 'Consumer Key ve Consumer Secret ikisi de kayıtlı olmalı.'}
                akademik_patents._TOKEN.update(value='', exp=0)
                try:
                    await akademik_patents._token(client)
                except akademik_patents.PatentError as exc:
                    return {'ok': False, 'message': str(exc)}
                return {'ok': True, 'message': 'Bağlantı başarılı; EPO anahtarı geçerli.'}
            if not akademik_config.SERPER_API_KEY:
                return {'ok': False, 'message': 'Serper.dev anahtarı kayıtlı değil.'}
            r = await client.post('https://google.serper.dev/search', json={'q': 'ODTÜ', 'num': 1},
                                  headers={'X-API-KEY': akademik_config.SERPER_API_KEY})
            if r.status_code in (401, 403):
                return {'ok': False, 'message': 'Serper.dev anahtarı geçersiz ya da kredisi bitmiş.'}
            if r.status_code != 200:
                return {'ok': False, 'message': f'Serper.dev HTTP {r.status_code} döndürdü.'}
            return {'ok': True, 'message': 'Bağlantı başarılı; Serper.dev anahtarı geçerli.'}
    except httpx.HTTPError as exc:
        return {'ok': False, 'message': f'Servise ulaşılamadı ({type(exc).__name__}).'}


class PdfIn(BaseModel):
    html: str = Field(max_length=8_000_000)
    title: str = Field('rapor', max_length=200)


def _local_only(request: Request):
    """Dosya yazıp açan işler yalnız uygulamanın çalıştığı bilgisayardan (paylaşım bağlantısından değil)."""
    if (request.url.hostname or '') not in ('127.0.0.1', 'localhost', '::1'):
        raise HTTPException(403, 'Bu işlem yalnız uygulamanın çalıştığı bilgisayarda yapılabilir.')


def _download_path(title: str, ext: str) -> Path:
    name = re.sub(r'[\\/:*?"<>|\s]+', ' ', title).strip()[:120] or 'rapor'
    folder = Path.home() / 'Downloads'
    if not folder.is_dir():
        folder = Path.home()
    path, n = folder / f'{name}.{ext}', 1
    while path.exists():
        n += 1
        path = folder / f'{name} ({n}).{ext}'
    return path


def _open_file(path: Path):
    try:
        if os.name == 'nt':
            os.startfile(path)  # noqa: S606
        else:
            import subprocess
            subprocess.Popen(['open' if sys.platform == 'darwin' else 'xdg-open', str(path)])
    except OSError:
        pass


@app.post('/api/pdf')
async def make_pdf(body: PdfIn, request: Request):
    """Masaüstü penceresi (WebView2 / WebKit) yazdırma penceresi açamaz: rapor sunucuda başsız Chromium ile PDF'e
    çevrilir, İndirilenler klasörüne kaydedilip açılır. Tarayıcıda arayüz kendi yazdırma penceresini kullanır."""
    _local_only(request)
    from playwright.async_api import async_playwright
    html = re.sub(r'<head>', f'<head><base href="{request.base_url}">', body.html, count=1)  # logolar, /static
    path = _download_path(body.title, 'pdf')
    try:
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(headless=True)
            try:
                page = await browser.new_page()
                await page.set_content(html, wait_until='networkidle', timeout=30000)
                await page.pdf(path=str(path), print_background=True, prefer_css_page_size=True, format='A4')
            finally:
                await browser.close()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, f'PDF üretilemedi ({type(exc).__name__}). Tarama bileşenleri ilk açılışta iniyor olabilir; biraz sonra deneyin.')
    _open_file(path)
    return {'name': path.name, 'folder': str(path.parent)}


# ------------------------------------------------------------------ İş birliği formu: seçilen ikiliyle doldurma
class FormFill(BaseModel):
    firm_id: str = Field('', max_length=12)
    job_id: str = Field('', max_length=24)
    uni_id: str = Field('', max_length=120)
    person: dict[str, Annotated[str, Field(max_length=300)]] = Field(default_factory=dict, max_length=12)
    data: str = Field('', max_length=8_000_000)  # kullanıcının seçtiği .xlsx (base64); boşsa UİF-01 şablonu
    save: bool = False  # masaüstü penceresi: dosya İndirilenler'e yazılıp açılır


@app.post('/api/forms/fill')
def forms_fill(body: FormFill, request: Request):
    """Kartta seçilen firma × akademisyen / üniversite bilgisiyle formu doldurur; ekranda form açılmaz."""
    if body.save:
        _local_only(request)
    result = _academic_result(body.job_id)[1] if body.job_id else None
    firm = akademik_suggest.firm_by_id(body.firm_id) if body.firm_id else None
    uni = akademik_uni.by_id(body.uni_id) if body.uni_id else None
    try:
        data = base64.b64decode(body.data.split(',', 1)[-1]) if body.data else None
    except ValueError:
        raise HTTPException(422, 'Dosya okunamadı.') from None
    try:
        out, info = akademik_forms.make(data, firm, body.person, result, uni)
    except akademik_forms.FormError as exc:
        raise HTTPException(422, str(exc)) from exc
    if not body.save:
        return {**info, 'data': base64.b64encode(out).decode()}
    path = _download_path(info['name'], 'xlsx')
    path.write_bytes(out)
    _open_file(path)
    return {**info, 'name': path.name, 'folder': str(path.parent)}


@app.post('/api/settings/wa')
def settings_wa(body: WaSettings):
    akademik_settings.save(wa_auto=body.auto or None)
    return akademik_settings.public()


def _wa_status() -> dict:
    st = akademik_wa.status()
    state = 'missing' if not st['available'] else {'ready': 'on', 'error': 'off'}.get(st['state'], st['state'])
    return {'state': state, 'qr': st['qr'], 'error': st['error'] or (st['why'] if not st['available'] else ''),
            'auto': akademik_settings.public()['wa_auto'], 'paired': st['paired']}


# WhatsApp istemcisi uvicorn'un olay döngüsünde yaşar: bu uçlar async (asyncio.run ile her istekte kapanmaz)
@app.get('/api/wa/status')
async def wa_status():
    return _wa_status()


@app.post('/api/wa/connect')
async def wa_connect():
    await akademik_wa.connect()
    return _wa_status()


@app.post('/api/wa/logout')
async def wa_logout():
    await akademik_wa.logout()
    return _wa_status()


@app.post('/api/wa/test')
async def wa_test():
    try:
        await akademik_wa.reply('Academic Sector Matcher bağlı. Öneri için @asf yazın.')
    except RuntimeError as exc:
        raise HTTPException(409, str(exc)) from None
    return _wa_status()


@app.on_event('startup')
async def _readers():
    akademik_patents.start_reader()
    threading.Thread(target=akademik_topic._firm_concepts, daemon=True, name='firm-concepts').start()  # the first search should not wait for it


@app.on_event('startup')
async def _wa_auto():
    # Yalnız kullanıcı Ayarlar'da "otomatik bağlan"ı açtıysa ve daha önce QR okutulduysa
    if akademik_settings.public()['wa_auto'] and akademik_wa.available() and akademik_wa.paired():
        asyncio.create_task(akademik_wa.connect())


@app.on_event('shutdown')
async def _wa_stop():
    await akademik_wa.shutdown()


def _asf_saved(p: dict) -> str:
    """Bu YÖK kişisinin daha önce çıkarılmış profili (aynı ad ve kurum)."""
    name, uni = akademik_fold(p.get('name', '')), akademik_fold(p.get('university', ''))
    for x in akademik_pipeline.saved():
        if akademik_fold(x.get('name', '')) == name and (not uni or not x.get('institution') or
                                                       uni[:12] in akademik_fold(x['institution']) or akademik_fold(x['institution'])[:12] in uni):
            return x['id']
    return ''


def _asf_uni_detail(uid: str) -> dict:
    return _uni(uid)


def _asf_academic_detail(jid: str) -> dict:
    _, result = _academic_result(jid)
    p = (result or {}).get('profile') or {}
    return p | {'publications_n': (result or {}).get('unique_count'), 'patents_n': len(((result or {}).get('patents') or {}).get('items') or []),
                'recent': [x.get('title') for x in ((result or {}).get('publications') or [])[:8]]}


akademik_asf.bind(
    firm_search=lambda q: akademik_suggest.find_firms(q, '', 9),
    uni_search=lambda q: akademik_uni.search(q, '')[:9],
    academic_search=lambda q: asyncio.run(akademik_yok.search_people(q, 9)),
    firm_detail=lambda fid: firm_detail(fid),
    firm_collect=lambda fid: firm_collect(fid),
    uni_detail=_asf_uni_detail,
    academic_detail=_asf_academic_detail,
    # arayüzle aynı uç noktalar; boş parametre = arayüzdeki varsayılan (tüm temeller, firma alanlarının hepsi)
    firm_academics=lambda fid, unis='', q='': firm_academics(fid, q=q, unis=unis),
    firm_universities=lambda fid, city='', own='', q='': firm_universities(fid, city=city, q=q, unis=own),
    uni_firms=lambda uid, city='', own='': university_firms(uid, city=city, firms=own),
    similarity=lambda a, b: similarity(SimilarityRequest(a=Side(**a), b=Side(**b))),
    firm_opps=lambda fid, kind: firm_opportunities(fid, kind),
    academic_saved=_asf_saved,
    academic_start=lambda p: academic_job(AcademicRequest(name=p['name'], yok_url=p['url'], university=p.get('university') or '',
                                                          department=p.get('department') or p.get('faculty') or '',
                                                          email=p.get('email') or ''))['id'],
    academic_status=lambda jid: academic_status(jid),
    academic_firms=lambda jid, city='', own='': academic_suggest(jid, city=city, firms=own))


# ------------------------------------------------------------------ YÖK kurum dizini (Üniversiteler → akademisyen seç)
async def _yok_university(name: str):
    unis = await akademik_yok.university_list()
    if not unis:
        raise RuntimeError('YÖK üniversite listesi boş geldi')
    u = akademik_yok.match_university(unis, [name]) or akademik_yok.match_university(
        [x | {'name': x['raw']} for x in unis], [name])
    return await akademik_yok.university_detail(u['id']) if u else None


@app.get('/api/yok/university')
def yok_university(name: str = ''):
    if len(akademik_fold(name)) < 3:
        raise HTTPException(422, 'Üniversite adı eksik.')
    try:
        out = asyncio.run(_yok_university(name[:200]))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'YÖK kurum dizini okunamadı ({type(exc).__name__}).') from exc
    if not out:
        raise HTTPException(404, "Üniversite YÖK kurum dizininde eşleşmedi; ad ile arayın.")
    if not out['items'] and out.get('yok_error'):
        raise HTTPException(502, "YÖK Akademik'e şu an ulaşılamıyor; fakülte listesi alınamadı.")
    return out


@app.get('/api/yok/faculty')
def yok_faculty(uid: str = '', faculty: str = ''):
    akademik_yok.URGENT.set(True)
    try:
        out = asyncio.run(akademik_yok.faculty_detail(uid[:160], faculty[:300]))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'YÖK kadrosu okunamadı ({type(exc).__name__}).') from exc
    if not out:
        raise HTTPException(404, 'Bu fakültenin kadrosu YÖK\'te bulunamadı.')
    return out


@app.get('/')
def index():
    return FileResponse(ROOT / 'static/index.html')


app.mount('/static', StaticFiles(directory=ROOT / 'static'), name='static')

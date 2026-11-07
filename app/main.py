"""Academic Sector Matcher — akademisyen ↔ firma eşleştirme: YÖK'ten profil çıkarma, akademisyene firma ve firmaya akademisyen önerisi.

Yapay zekâ kullanılmaz. Firma havuzu: Ar-Ge/Tasarım Merkezleri, TSKGV şirketleri ve teknopark firmaları (data/).
"""
import asyncio
import os
import secrets
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .akademik import firm_academics as akademik_firm, pipeline as akademik_pipeline, suggest as akademik_suggest
from .akademik import yokdir as akademik_yok
from .akademik.text import fold as akademik_fold

ROOT = Path(__file__).resolve().parents[1]
TOKEN = secrets.token_urlsafe(32)
app = FastAPI(title='Academic Sector Matcher')


@app.middleware('http')
async def local_requests(request: Request, call_next):
    host = request.url.hostname or ''
    shared = [h.strip() for h in os.getenv('PAYLASIM_ALANLARI', '.trycloudflare.com').split(',') if h.strip()]
    if host not in ('127.0.0.1', 'localhost', '::1', 'testserver') and not any(host.endswith(h) for h in shared):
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
    return {'session_token': TOKEN, 'firms': len(firms)}


# ------------------------------------------------------------------ Akademisyen → firma
ACADEMIC_JOBS = {}


class AcademicRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    yok_url: str = Field(min_length=10, max_length=600)
    university: str = Field(default='', max_length=200)
    department: str = Field(default='', max_length=200)
    email: str = Field(default='', max_length=200)


@app.get('/api/academics/search')
def academic_search(q: str = ''):
    if len(akademik_fold(q)) < 3:
        raise HTTPException(422, 'En az 3 harf yazın.')
    try:
        return {'items': asyncio.run(akademik_yok.search_people(q[:120]))}
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'YÖK araması yapılamadı ({type(exc).__name__}).') from exc


@app.post('/api/academics/jobs', status_code=202)
def academic_job(body: AcademicRequest):
    if not body.yok_url.startswith('https://akademik.yok.gov.tr/'):
        raise HTTPException(422, 'YÖK aramasından bir kişi seçin.')
    if sum(1 for j in ACADEMIC_JOBS.values() if not j['done']) >= 2:
        raise HTTPException(409, 'Aynı anda en fazla iki profil çıkarılabilir; birinin bitmesini bekleyin.')
    job = {'id': secrets.token_hex(12), 'events': [], 'done': False, 'result': None, 'error': '', 'started': time.time(),
           'name': body.name}
    ACADEMIC_JOBS[job['id']] = job
    threading.Thread(target=lambda: asyncio.run(akademik_pipeline.run(job, body.model_dump())), daemon=True,
                     name=f"akademik-{job['id']}").start()
    return {'id': job['id']}


def _academic_result(job_id: str):
    if not all(c in '0123456789abcdef' for c in job_id) or len(job_id) != 24:
        raise HTTPException(404, 'Profil bulunamadı.')
    job = ACADEMIC_JOBS.get(job_id)
    result = job['result'] if job else akademik_pipeline.load(job_id)
    return job, result


@app.get('/api/academics/jobs/{job_id}')
def academic_status(job_id: str):
    job, result = _academic_result(job_id)
    if not job and not result:
        raise HTTPException(404, 'Profil bulunamadı.')
    return {'id': job_id, 'done': job['done'] if job else True, 'error': job['error'] if job else '',
            'events': job['events'] if job else [], 'result': result}


@app.get('/api/academics')
def academic_list():
    return {'items': akademik_pipeline.saved()}


@app.get('/api/academics/{job_id}/suggest')
def academic_suggest(job_id: str, sources: str = '', city: str = ''):
    _, result = _academic_result(job_id)
    if not result:
        raise HTTPException(404, 'Önce profili çıkarın.')
    wanted = {s for s in sources.split(',') if s in akademik_suggest.SOURCE_LABELS}
    return akademik_suggest.suggest(result, wanted or None, city[:50])


# ------------------------------------------------------------------ Firma → akademisyen
@app.get('/api/firms/search')
def firm_search(q: str = ''):
    if len(akademik_fold(q)) < 2:
        raise HTTPException(422, 'En az 2 harf yazın.')
    return {'items': akademik_suggest.find_firms(q[:120])}


@app.get('/api/firms/{firm_id}')
def firm_detail(firm_id: str):
    firm = akademik_suggest.firm_by_id(firm_id[:12])
    if not firm:
        raise HTTPException(404, 'Firma bulunamadı.')
    return {'id': firm['id'], 'name': firm['name'], 'query': akademik_firm.default_query(firm)}


@app.get('/api/firms/{firm_id}/academics')
def firm_academics(firm_id: str, q: str = ''):
    firm = akademik_suggest.firm_by_id(firm_id[:12])
    if not firm:
        raise HTTPException(404, 'Firma bulunamadı.')
    try:
        return asyncio.run(akademik_firm.suggest(firm, q[:300] or akademik_firm.default_query(firm)))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f'OpenAlex okunamadı ({type(exc).__name__}).') from exc


@app.get('/')
def index():
    return FileResponse(ROOT / 'static/index.html')


app.mount('/static', StaticFiles(directory=ROOT / 'static'), name='static')

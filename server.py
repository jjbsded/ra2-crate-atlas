"""Loopback-only demo server and bounded MP4 export jobs; Python stdlib only."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse
import hashlib
import html
import io
import json
import math
import mimetypes
import os
import re
import shutil
import subprocess
import threading
import uuid
import webbrowser
from urllib.parse import urlsplit, parse_qs, parse_qsl, urlencode
import original_resources as resource_store
import i18n_settings
from server_lifecycle import Lifecycle, StartupError, bind_or_reuse
from map_jobs import MapJobs, BusyError
from map_storage import singleflight

ROOT = Path(__file__).resolve().parent
# A newly extracted release must never silently reopen an older installation.
def instance_id():
    digest = hashlib.sha256(str(ROOT.resolve()).casefold().encode('utf8'))
    for source in sorted(ROOT.iterdir()):
        if source.is_file() and source.suffix in ('.py', '.js', '.html', '.css', '.cjs'):
            digest.update(source.name.encode('utf8')); digest.update(source.read_bytes())
    return digest.hexdigest()


INSTANCE_ID = instance_id()


def browser_page_url(base, page):
    # A fresh navigation must not reuse an old tab/document cached at maps.html.
    name = 'maps.html' if page == 'maps' else 'index.html'
    return base+'/'+name+'?'+urlencode({'build': INSTANCE_ID[:20], 'launch': uuid.uuid4().hex})


def frontend_html(data):
    # The first launch after upgrading must also bypass previously cached JS/CSS
    # whose old responses did not yet include our no-store policy.
    def version_asset(match):
        value = urlsplit(html.unescape(match[2]))
        if value.scheme or value.netloc or not value.path.lower().endswith(('.js', '.css')):
            return match[0]
        query = [(key, val) for key, val in parse_qsl(value.query, keep_blank_values=True) if key != 'build']
        query.append(('build', INSTANCE_ID[:20]))
        return match[1]+html.escape(value._replace(query=urlencode(query)).geturl(), quote=True)+match[3]
    return re.sub(r'((?:src|href)=[\"\x27])([^\"\x27]+)([\"\x27])', version_asset, data.decode('utf8')).encode('utf8')


JOBS = {}
VIDEO_HISTORY_LIMIT = 64
LOCK = threading.Lock()
MAPS = MapJobs()
PICKER_LOCK = threading.Lock()


@singleflight
def resource_status():
    from realmap_mod import status as mod_status
    from realmap_resources import THEATERS_BY_VERSION
    return {**resource_store.status(), 'mod':mod_status(), 'theatersByVersion':THEATERS_BY_VERSION}


class LocalServer(ThreadingHTTPServer):
    # Browser startup and preview workers open connections together. The stdlib
    # backlog of five can reject script requests before a handler accepts them.
    request_queue_size = 128
    # Windows SO_REUSEADDR allows two listeners to share the same port; requests
    # can then keep reaching an older process after restarting the application.
    allow_reuse_address = os.name != 'nt'

    def __init__(self, *args, **kwargs):
        # Load the OS MIME table once, before parallel script requests arrive.
        mimetypes.guess_type('maps.html')
        super().__init__(*args, **kwargs)
        self.lifecycle = Lifecycle(self, INSTANCE_ID, service_busy)


def clean_timing(value):
    if type(value) is not dict or type(value.get('phases', {})) is not dict:
        raise ValueError('播放参数及阶段参数必须是对象')
    def number(raw, label, maximum):
        if type(raw) not in [int, float] or not math.isfinite(raw) or not .1 <= raw <= maximum:
            raise ValueError(f'{label}必须是 0.1～{maximum} 的数值')
        return raw
    timing = {'speed': number(value.get('speed', 1), '整体速度', 10), 'phases': {}}
    for phase, entry in value.get('phases', {}).items():
        if phase not in ['origin', 'search', 'choose', 'put', 'retry', 'done', 'exhausted', 'heatmap'] or type(entry) is not dict:
            raise ValueError('无效播放阶段参数')
        clean = {'speed': number(entry.get('speed', 1), '阶段速度', 10)}
        if entry.get('seconds') is not None:
            clean['seconds'] = number(entry['seconds'], '停留秒数', 600)
        if phase == 'heatmap' and 'enabled' in entry:
            if type(entry['enabled']) is not bool:
                raise ValueError('概率总览启用状态必须是布尔值。')
            clean['enabled'] = entry['enabled']
        timing['phases'][phase] = clean
    return timing

def export(job, config):
    try:
        folder = ROOT / 'output' / job
        folder.mkdir(parents=True)
        cfg, progress = folder / 'config.json', folder / 'progress.json'
        cfg.write_text(json.dumps(config), encoding='utf-8')
        with LOCK:
            JOBS[job]['progress_file'] = progress
        node = str(ROOT/'runtime/node/node.exe') if (ROOT/'runtime/node/node.exe').is_file() else shutil.which('node')
        if not node:
            node = str(Path.home() / '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe')
        result = subprocess.run([node, str(ROOT / 'export.cjs'), str(cfg), str(folder / 'crate-demo.mp4'), str(progress)], cwd=ROOT, capture_output=True, encoding='utf-8', errors='replace', creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        if result.returncode:
            raise RuntimeError(result.stderr[-1200:] or '视频编码失败')
        with LOCK:
            JOBS[job].update(done=True, progress=100, url=f'/output/{job}/crate-demo.mp4')
    except Exception as error:
        with LOCK:
            JOBS[job]['error'] = str(error)

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        # Generated URLs are unique per run. The viewer already retains the active pixels.
        if re.match(r'^/output/map-[a-f0-9]{12}/', urlsplit(self.path).path):
            self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def send_head(self):
        from map_storage import storage_path, read_bytes, accepts_gzip, COMPRESSED_DOWNLOADS
        path = Path(self.translate_path(self.path)).resolve()
        if (path.is_relative_to(ROOT) and not path.is_relative_to(ROOT/'output') and
                path.suffix.lower() in ('.html', '.js', '.css') and path.is_file()):
            data = path.read_bytes()
            if path.suffix.lower() == '.html':
                data = frontend_html(data)
            # Always return current UI bytes, even when an old browser sends a
            # matching/future If-Modified-Since. Map imagery keeps normal caching.
            self.send_response(200)
            self.send_header('Content-Type', self.guess_type(str(path))+'; charset=utf-8')
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            return io.BytesIO(data)
        if path.name in COMPRESSED_DOWNLOADS and path.is_relative_to(ROOT/'output'):
            if ((path.name == 'result.json' or path.suffix == '.csv') and not storage_path(path).is_file()
                    and (path.parent/'range.json.gz').is_file()):
                from map_range import prepare_download
                prepare_download(path.parent, 'report' if path.name == 'result.json' else 'csv')
            stored = storage_path(path).resolve()
            if stored.is_relative_to(ROOT/'output') and stored.suffix == '.gz':
                try:
                    encoded = accepts_gzip(self.headers.get('Accept-Encoding', ''))
                    stream = stored.open('rb') if encoded else io.BytesIO(read_bytes(stored))
                    size = os.fstat(stream.fileno()).st_size if encoded else stream.getbuffer().nbytes
                except (OSError, ValueError, EOFError):
                    self.send_error(500, 'Compressed map data cannot be read')
                    return None
                self.send_response(200)
                self.send_header('Content-Type', self.guess_type(str(path)))
                self.send_header('Content-Length', str(size))
                if not re.match(r'^/output/map-[a-f0-9]{12}/', urlsplit(self.path).path):
                    self.send_header('Cache-Control', 'no-store')
                self.send_header('Vary', 'Accept-Encoding')
                if encoded:
                    self.send_header('Content-Encoding', 'gzip')
                self.end_headers()
                return stream
        return super().send_head()

    def copyfile(self, source, outputfile):
        if MAPS.output_cache:
            MAPS.output_cache.used(urlsplit(self.path).path)
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # Switching pages can cancel a map image while it is streaming.
            self.close_connection = True

    def json(self, value, code=200):
        data = json.dumps(value, ensure_ascii=False).encode('utf-8')
        try:
            self.send_response(code)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass  # A local viewer may close or change its 3D patch while loading.

    def do_GET(self):
        if urlsplit(self.path).path == '/api/server/identity':
            return self.server.lifecycle.control(self)
        if urlsplit(self.path).path.startswith(('/api/resources', '/api/maps/')) and urlsplit(self.path).path != '/api/maps/health':
            from realmap_mod import lookup_scope
            with lookup_scope():
                return self.server.lifecycle.dispatch(self, self.get_application)
        return self.server.lifecycle.dispatch(self, self.get_application)

    def get_application(self):
        route = urlsplit(self.path)
        if route.path == '/api/cache-stats':
            from cache_diagnostics import snapshot
            return self.json({'rows': snapshot(ROOT/'output')})
        if route.path == '/language-settings.js':
            data = ('globalThis.CrateLanguageSettings='+json.dumps(i18n_settings.settings(initialize=True))+';').encode('utf8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if route.path == '/':
            self.send_response(302)
            self.send_header('Location', '/maps.html'+('?' + route.query if route.query else ''))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if urlsplit(self.path).path == '/api/resources':
            try:
                return self.json(resource_status())
            except ValueError as error:
                return self.json({'error': str(error)}, 400)
        if route.path == '/api/maps/simulation-art':
            try:
                from simulation_art import preview
                from map_results import result_path, load_report
                query = parse_qs(route.query)
                path = result_path(query.get('result', [''])[0])
                report, _ = load_report(path)
                return self.json(preview(report, path, query.get('type', [''])[0].upper(),
                                         int(query.get('level', ['0'])[0]), query.get('color', [''])[0],
                                         slope=int(query.get('slope', ['0'])[0]), facing=int(query.get('facing', ['64'])[0]),
                                         frame=int(query.get('frame', ['0'])[0]), rubble=query.get('rubble', ['0'])[0]=='1',
                                         named=query.get('named', ['0'])[0]=='1', object_id=query.get('object', [''])[0], overlay_only=query.get('overlay', ['0'])[0]=='1',
                                         neutral=query.get('neutral', ['0'])[0]=='1'))
            except (ValueError, OSError, KeyError, IndexError) as error:
                return self.json({'error': str(error)}, 400)
        if route.path == '/api/maps/simulation-source':
            try:
                from map_results import simulation_source
                from map_results import result_path, load_report
                path = result_path(parse_qs(route.query).get('result', [''])[0])
                report, _ = load_report(path)
                return self.json(simulation_source(report, path))
            except (ValueError, OSError, KeyError, TypeError) as error:
                return self.json({'error': str(error)}, 400)
        if route.path == '/api/maps/region-navigation':
            try:
                from region_navigation import get
                return self.json(get(parse_qs(route.query).get('result', [''])[0]))
            except (ValueError, OSError, KeyError, TypeError) as error:
                return self.json({'error': str(error)}, 400)
        if route.path == '/api/maps/terrain3d':
            try:
                from realmap_3d import batch, patch, resource_revision
                query = parse_qs(route.query)
                if 'check' in query:
                    return self.json(dict(resourceRevision=resource_revision(query.get('result', [''])[0])))
                if 'chunks' in query:
                    points = [tuple(map(int, p.split(','))) for p in query['chunks'][0].split(';')]
                    known = query.get('known', [''])[0].split(',')[:160]
                    return self.json(batch(query.get('result', [''])[0], points, known))
                return self.json(patch(query.get('result', [''])[0], int(query.get('x', [''])[0]),
                                       int(query.get('y', [''])[0]), int(query.get('radius', ['10'])[0]), stream='stream' in query))
            except (ValueError, OSError, KeyError, TypeError) as error:
                return self.json({'error': str(error)}, 400)
        if route.path == '/api/maps/catalog':
            try:
                from official_maps import catalog
                return self.json(catalog())
            except (ValueError, OSError) as error:
                return self.json({'error': str(error)}, 400)
        if route.path == '/api/maps/official/preview':
            try:
                from official_maps import select, catalog
                from local_map_preview import picker_preview
                from realmap_mod import selected_configuration, primary_root
                query = parse_qs(route.query)
                version = query.get('version',['yr'])[0]
                raw, _, selected = select(query.get('id',[''])[0],version)
                entry = next(e for e in catalog()['maps'] if e['id']==selected['id'])
                resource = query.get('rules', [version])[0]
                if resource == 'directory':
                    resource = selected_configuration()
                    if not primary_root(resource): resource = None
                elif resource not in ('ra2','yr'): raise ValueError('未知游戏版本')
                return self.json(picker_preview(raw,resource,'multiplayer',entry['variants'][version]['players'],image_selection=version))
            except (ValueError, OSError, KeyError) as error:
                return self.json({'error':str(error)},400)
        if route.path in ('/api/maps/local','/api/maps/local/thumbnail','/api/maps/local/preview'):
            try:
                from local_game_maps import catalog, select
                from realmap_mod import selected_configuration, primary_root
                root = selected_configuration()
                if not primary_root(root): raise ValueError('请先选择并保存游戏目录')
                query = parse_qs(route.query)
                if route.path.endswith('/preview'):
                    from local_map_preview import picker_preview
                    raw, _, selected = select(root,query.get('id',[''])[0],query.get('catalog',[''])[0])
                    rules = query.get('rules', ['directory'])[0]
                    if rules not in ('directory', 'yr', 'ra2'): raise ValueError('未知游戏版本')
                    preview = picker_preview(raw,root if rules == 'directory' else rules,selected['kind'],selected['players'],image_selection=root)
                    if 'cncnetCrates' in selected: preview['cncnetCrates'] = selected['cncnetCrates']
                    return self.json(preview)
                if route.path.endswith('/thumbnail'):
                    from local_map_preview import thumbnail
                    raw, _, _ = select(root,query.get('id',[''])[0],query.get('catalog',[''])[0])
                    image = thumbnail(raw,root)
                    self.send_response(200)
                    self.send_header('Content-Type','image/png')
                    self.send_header('Content-Length',str(len(image)))
                    self.send_header('Cache-Control','no-store')
                    self.end_headers()
                    self.wfile.write(image)
                    return
                result = catalog(root,refresh=query.get('refresh') == ['1'])
                return self.json({'catalog':result['catalog']} if query.get('warm') == ['1'] else result)
            except (ConnectionAbortedError, BrokenPipeError, ConnectionResetError):
                return
            except (ValueError, OSError, KeyError) as error:
                return self.json({'error': str(error)}, 400)
        local = Path(self.translate_path(self.path)).resolve()
        if local.is_relative_to(ROOT/'assets/original') or any(local.is_relative_to(ROOT/name) for name in ('data','runtime','vendor','official-maps')):
            return self.send_error(404)
        if self.path == '/api/maps/health':
            return self.json({'feature': 'real-maps-v1', 'versions': ['yr', 'ra2'], 'instance': INSTANCE_ID})
        preview = re.fullmatch(r'/api/maps/preview/([0-9a-f]{12})/probability\.json', route.path)
        if preview:
            value = MAPS.probability(preview[1], preview=True)
            return self.json(value if value is not None else {'error': '概率快照已过期'}, 200 if value is not None else 404)
        if self.path.startswith('/api/maps/probability/'):
            value = MAPS.probability(self.path.rsplit('/', 1)[-1])
            return self.json(value if value else {'error': '概率快照已过期'}, 200 if value else 404)
        if self.path.startswith('/api/maps/job/'):
            job = MAPS.status(self.path.rsplit('/', 1)[-1])
            return self.json(job if job else {'error': '任务不存在'}, 200 if job else 404)
        if self.path.startswith('/api/job/'):
            with LOCK:
                job = JOBS.get(self.path.rsplit('/', 1)[-1], {}).copy()
            if not job:
                return self.json({'error': '任务不存在'}, 404)
            value = {k: v for k, v in job.items() if k != 'progress_file'}
            try:
                if not job.get('done'):
                    value.update(json.loads(job['progress_file'].read_text()))
            except (KeyError, OSError, ValueError):
                pass
            return self.json(value)
        if route.path == '/research':
            research = ROOT/('docs/random-crate-generation.en.md' if parse_qs(route.query).get('language') == ['en'] else 'docs/random-crate-generation.md')
            if not research.exists():
                research = ROOT.parent.parent/'docs/random-crate-generation.md'
            data = research.read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()

    def do_POST(self):
        if urlsplit(self.path).path == '/api/server/shutdown':
            return self.server.lifecycle.control(self, shutdown=True)
        if urlsplit(self.path).path.startswith(('/api/resources', '/api/maps/')):
            from realmap_mod import lookup_scope
            with lookup_scope():
                return self.server.lifecycle.dispatch(self, self.post_application)
        return self.server.lifecycle.dispatch(self, self.post_application)

    def post_application(self):
        route = urlsplit(self.path)
        if route.path == '/api/preferences/language':
            expected = f'http://{self.headers.get("Host", "")}'
            if self.headers.get('Origin', expected) != expected:
                return self.json({'error': 'Cross-origin preference requests are not accepted'}, 403)
            try:
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= 128:
                    raise ValueError('Invalid preference request length')
                payload = json.loads(self.rfile.read(size))
                if not isinstance(payload, dict) or not isinstance(payload.get('language'), str):
                    raise ValueError('Invalid language preference')
                return self.json(i18n_settings.save(payload['language']))
            except (OSError, ValueError) as error:
                return self.json({'error': str(error)}, 400)
        if route.path == '/api/maps/retain':
            if self.headers.get('Origin') != 'http://'+self.headers.get('Host', ''):
                return self.json({'error': 'Local viewer required'}, 403)
            try:
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= 1024:
                    raise ValueError('Invalid lease')
                value = json.loads(self.rfile.read(size))
                if MAPS.output_cache:
                    MAPS.output_cache.viewer(value['client'], value['urls'], value['sequence'])
                return self.json({})
            except (ValueError, TypeError, KeyError, OSError) as error:
                return self.json({'error': str(error)}, 400)
        live_routes = {'/api/maps/simulation-live/open': 'open',
                       '/api/maps/simulation-live/edit': 'edit',
                       '/api/maps/simulation-live/paint': 'paint',
                       '/api/maps/simulation-live/sources': 'sources',
                       '/api/maps/simulation-live/close': 'close'}
        if route.path in ('/api/maps/job/cancel', '/api/maps/range', '/api/maps/range/cancel', '/api/maps/minerals', '/api/maps/recompute', '/api/maps/lighting', '/api/maps/simulation', '/api/maps/simulation-patch', '/api/maps/simulation-art') or route.path in live_routes:
            expected = f'http://{self.headers.get("Host", "")}'
            if self.headers.get('Origin', expected) != expected:
                return self.json({'error': '不接受其他网页的分析请求'}, 403)
            try:
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= (8*1024*1024 if '/simulation' in route.path else 4096):
                    raise ValueError('无效请求长度')
                payload = json.loads(self.rfile.read(size))
                if not isinstance(payload, dict):
                    raise ValueError('无效请求')
                live_action = live_routes.get(route.path)
                if route.path == '/api/maps/simulation-art':
                    from simulation_art import preview_group
                    response = preview_group(payload)
                elif live_action:
                    from simulation_live import open_session, release_session, request
                    response = (open_session(payload) if live_action == 'open' else
                                release_session(payload) if live_action == 'close' else request(payload, live_action))
                else:
                    from simulation_visual import patch
                    action = {'/api/maps/job/cancel': MAPS.cancel, '/api/maps/range': MAPS.view_range, '/api/maps/range/cancel': MAPS.cancel_idle_range, '/api/maps/recompute': MAPS.recompute, '/api/maps/minerals': MAPS.minerals, '/api/maps/lighting': MAPS.relight,
                              '/api/maps/simulation': MAPS.simulate, '/api/maps/simulation-patch': patch}[route.path]
                    response = action(payload)
                return self.json(response, 202 if 'id' in response else 200)
            except BusyError as error:
                return self.json({'error': str(error)}, 409)
            except (ValueError, OSError, KeyError, TypeError) as error:
                return self.json({'error': str(error), **({key:getattr(error,key) for key in ('code','reason') if hasattr(error,key)})}, 400)
        if route.path in ('/api/resources/folders', '/api/resources/native-folder-picker'):
            port = self.server.server_address[1]
            host = self.headers.get('Host')
            if (self.client_address[0] != '127.0.0.1' or
                    host not in (f'127.0.0.1:{port}', f'localhost:{port}') or
                    self.headers.get('Origin') != f'http://{host}'):
                return self.json({'error': '不接受其他网页的目录选择请求'}, 403)
            try:
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= 16384:
                    raise ValueError('无效请求长度')
                payload = json.loads(self.rfile.read(size))
                if route.path == '/api/resources/native-folder-picker':
                    if not isinstance(payload, dict):
                        raise ValueError('无效目录选择请求')
                    marker, target, initial = (payload.get(key) for key in ('marker', 'target', 'initial'))
                    if (not isinstance(marker, str) or not re.fullmatch(r'\[Crate Atlas [a-f0-9-]{36}\]', marker)
                            or target not in ('mod', 'base') or not isinstance(initial, str) or '\0' in initial):
                        raise ValueError('无效目录选择请求')
                    if not PICKER_LOCK.acquire(blocking=False):
                        return self.json({'available': False})
                    try:
                        from directory_picker import choose_directory
                        return self.json(choose_directory(initial, target, marker))
                    finally:
                        PICKER_LOCK.release()
                from directory_picker import list_folders
                return self.json(list_folders(payload.get('path') if isinstance(payload, dict) else None))
            except (ValueError, OSError) as error:
                return self.json({'error': str(error)}, 400)
        if route.path == '/api/resources/mod':
            expected = f'http://{self.headers.get("Host", "")}'
            if self.headers.get('Origin', expected) != expected:
                return self.json({'error': '不接受其他网页的资源请求'}, 403)
            try:
                size = int(self.headers.get('Content-Length', 0))
                if not 0 < size <= 4096:
                    raise ValueError('无效请求长度')
                from realmap_mod import configure
                return self.json(configure(json.loads(self.rfile.read(size))))
            except (ValueError, OSError, KeyError, TypeError) as error:
                return self.json({'error': str(error)}, 400)
        if route.path in ['/api/maps/analyze', '/api/maps/heck', '/api/maps/official', '/api/maps/local/analyze', '/api/maps/compatibility']:
            expected = f'http://{self.headers.get("Host", "")}'
            if self.headers.get('Origin', expected) != expected:
                return self.json({'error': '不接受其他网页的分析请求'}, 403)
            try:
                query = parse_qs(route.query)
                checking = route.path == '/api/maps/compatibility'
                operation = route.path
                if checking:
                    operation = '/api/maps/local/analyze' if 'catalog' in query else '/api/maps/official' if 'id' in query else '/api/maps/analyze'
                default_version = 'directory' if checking or operation == '/api/maps/local/analyze' else 'yr'
                version = 'directory' if checking else query.get('version', [default_version])[0]
                if version not in ['yr', 'ra2', 'directory', 'shikong']:
                    raise ValueError('未知游戏版本')
                minerals = query.get('minerals', ['1'])[0]
                if minerals not in ('0', '1'):
                    raise ValueError('矿石状态必须是 0 或 1')
                lighting = query.get('lighting', ['1'])[0]
                if lighting not in ('0', '1'):
                    raise ValueError('地图光照状态必须是 0 或 1')
                resource_root = None
                if version in ('directory', 'shikong'):
                    from realmap_mod import selected_configuration, primary_root, discover
                    resource_root = selected_configuration()
                    if not primary_root(resource_root):
                        raise ValueError('请先选择并保存游戏目录')
                    directory_engine = discover(resource_root)['engineVersion']
                    version = 'directory'
                mix_paths = None if version == 'directory' else resource_store.resolve(version)
                size = int(self.headers.get('Content-Length', 0))
                if not 0 <= size <= 16*1024*1024:
                    raise ValueError('地图不能超过 16 MB')
                filename = query.get('filename', ['map.yrm'])[0]
                official = None
                if operation == '/api/maps/local/analyze':
                    from local_game_maps import select
                    from realmap_mod import selected_configuration
                    source_directory = resource_root if resource_root is not None else selected_configuration()
                    data,filename,official = select(source_directory, query.get('id',[''])[0], query.get('catalog',[''])[0])
                elif operation == '/api/maps/official':
                    from official_maps import select
                    source_version = query.get('sourceVersion', [directory_engine if version == 'directory' else version])[0]
                    data,filename,official = select(query.get('id',[''])[0],source_version)
                elif operation == '/api/maps/heck':
                    filename = 'mp32s8.map' if version == 'ra2' else 'xmp32s8.map'
                    data = (ROOT / 'examples' / filename).read_bytes()
                else:
                    if not size:
                        raise ValueError('没有收到地图文件')
                    if Path(filename).suffix.lower() not in ['.map', '.yrm', '.mpr']:
                        raise ValueError('请选择 .map／.yrm／.mpr 文本地图')
                    data = self.rfile.read(size)
                    if len(data) != size:
                        raise ValueError('地图上传不完整')
                    source_result = query.get('sourceResult', [''])[0]
                    if source_result:
                        from map_results import load_report, result_path
                        previous, _ = load_report(result_path(source_result))
                        metadata = previous['metadata']
                        if hashlib.sha256(data).hexdigest() != metadata['sourceSha256']:
                            raise ValueError('地图原文件与此前结果不一致，请重新导入地图')
                        official = metadata.get('localMap') or metadata.get('officialMap')
                if checking:
                    from local_map_preview import mod_compatibility
                    return self.json(mod_compatibility(data, resource_root))
                response = MAPS.submit(data, version, filename, mix_paths, official, minerals == '1', resource_root=resource_root,
                                       use_map_lighting=lighting == '1', cancellable=True)
                return self.json(response, 202)
            except BusyError as error:
                return self.json({'error': str(error)}, 409)
            except (ValueError, OSError) as error:
                return self.json({'error': str(error)}, 400)
        if self.path != '/api/export':
            return self.json({'error': '接口不存在'}, 404)
        # Export can only be requested by this page or a local CLI, not another site.
        expected = f'http://{self.headers.get("Host", "")}'
        if self.headers.get('Origin', expected) != expected:
            return self.json({'error': '不接受其他网页的导出请求'}, 403)
        try:
            size = int(self.headers.get('Content-Length', 0))
            if size < 1 or size > 4096:
                raise ValueError('无效请求长度')
            config = json.loads(self.rfile.read(size))
            options = config.get('options', {})
            start = options.get('start', [2, 3])
            if len(start) != 2 or any(type(v) is not int or not 1 <= v <= 13 for v in start):
                raise ValueError('坐标必须是 1～13 的整数')
            frame = options.get('frame', 600)
            if type(frame) is not int or not 0 <= frame <= 999999999:
                raise ValueError('逻辑帧必须是 0～999999999 的整数')
            preset = options.get('preset', 'outside')
            scene = options.get('scene')
            if scene is not None and scene not in ['land', 'coast', 'ocean', 'island']:
                raise ValueError('未知场景')
            if scene is None and preset not in ['outside', 'margin', 'building', 'terrain', 'unit', 'crate', 'empty', 'ore', 'water_margin', 'outside_water', 'outside_island']:
                raise ValueError('未知场景')
            retry_origin = options.get('retryOrigin')
            if retry_origin is not None and (type(retry_origin) is not list or len(retry_origin) != 2 or any(type(v) is not int or not 1 <= v <= 13 for v in retry_origin)):
                raise ValueError('重抽起点必须是 1～13 的整数坐标。')
            heatmap = config.get('heatmap', {})
            enabled, opacity, area = heatmap.get('enabled', True), heatmap.get('opacity', .55), heatmap.get('filter', 'all')
            if type(enabled) is not bool or type(opacity) not in [int, float] or not math.isfinite(opacity) or not 0 <= opacity <= 1 or area not in ['all', 'water', 'land']:
                raise ValueError('无效热力图选项')
            palette, minimum = heatmap.get('palette', 'warm'), heatmap.get('minMultiplier', 0)
            if palette not in ['multi', 'warm', 'cool'] or type(minimum) not in [int, float] or not math.isfinite(minimum) or not 0 <= minimum <= 169:
                raise ValueError('配色无效，或最低倍率不在 0～169 之间')
            language = config.get('language', i18n_settings.language())
            if language not in i18n_settings.LANGUAGES:
                raise ValueError('Unsupported export language')
            timing = clean_timing(config.get('timing', {}))
            clean_options = {'start': start, 'frame': frame}
            clean_options['scene' if scene is not None else 'preset'] = scene if scene is not None else preset
            if retry_origin is not None:
                clean_options['retryOrigin'] = retry_origin
            clean = {'all': config.get('all') is True, 'options': clean_options, 'timing': timing, 'heatmap': {'enabled': enabled, 'opacity': opacity, 'filter': area, 'palette': palette, 'minMultiplier': minimum, 'showBaselineValues': heatmap.get('showBaselineValues') is True, 'showBlocked': heatmap.get('showBlocked') is not False}, 'coords': config.get('coords') is True, 'heatmapValues': config.get('heatmapValues') is not False}
            clean['language'] = language
            with LOCK:
                if any(not j.get('done') and not j.get('error') for j in JOBS.values()):
                    return self.json({'error': '已有视频正在导出，请稍后再试'}, 409)
                while len(JOBS) >= VIDEO_HISTORY_LIMIT:
                    del JOBS[next(iter(JOBS))]
                job = uuid.uuid4().hex[:12]
                JOBS[job] = {'done': False, 'progress': 0}
            try:
                threading.Thread(target=export, args=(job, clean), daemon=True).start()
            except RuntimeError as error:
                with LOCK:
                    del JOBS[job]
                return self.json({'error': str(error)}, 503)
            return self.json({'id': job}, 202)
        except (ValueError, TypeError, AttributeError) as error:
            return self.json({'error': str(error)}, 400)

    def log_message(self, *args):
        pass

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=8767)
    parser.add_argument('--open', action='store_true')
    parser.add_argument('--page', choices=['demo','maps'], default='maps')
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error('--port must be between 1 and 65535')
    url = f'http://127.0.0.1:{args.port}'
    page_url = browser_page_url(url, args.page)
    def create_server():
        return LocalServer(('127.0.0.1', args.port), Handler)
    server = bind_or_reuse(create_server, args.port, INSTANCE_ID, ROOT,
                           english=i18n_settings.language() == 'en')
    if server is None:
        if args.open:
            webbrowser.open(page_url)
        print(f'Existing Crate Atlas: {url}', flush=True)
        return
    from map_output_cache import MapOutputCache
    from incremental_probability import trim_snapshots
    trim_snapshots(ROOT/'output/incremental-probability', drop_obsolete=True)
    MAPS.output_cache = MapOutputCache(ROOT/'output')
    print(f'Crate demo: {url}', flush=True)
    if args.open:
        webbrowser.open(page_url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        MAPS.output_cache.close()


def service_busy():
    with LOCK:
        exporting = any(not j.get('done') and not j.get('error') for j in JOBS.values())
    return exporting or not MAPS._idle()


if __name__ == '__main__':
    try:
        main()
    except (StartupError, OSError) as error:
        print(str(error), flush=True)
        raise SystemExit(1)

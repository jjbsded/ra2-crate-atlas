"""Map-analysis service, independent of HTTP and 3D presentation.

Foreground analyses and renders each run in submission order on one worker.
Speculative work yields to interactive requests. Only completed history is evicted.
"""
from cache_diagnostics import EntryLRU, watch, evict
from collections import OrderedDict
import json
import os
import threading
import uuid

import original_resources
from map_results import ROOT, load_report, result_path, resource_context, source_bytes
from map_storage import compress_downloads


class BusyError(ValueError):
    pass


class SupersededRender(Exception):
    pass


class MapJobs:
    def __init__(self, *, history_limit=64, analyzer=None):
        self.history_limit = max(2, history_limit)
        self._analyzer = analyzer
        self.output_cache = None
        self._jobs = OrderedDict()
        watch('service.jobs', self, lambda jobs: dict(entries=len(jobs._jobs), entryLimit=jobs.history_limit))
        self._lock = threading.RLock()
        self._completion = threading.Condition(self._lock)
        self._analysis_pending = OrderedDict()
        self._analysis_thread = None
        self._probabilities = EntryLRU('service.probabilities', 4)
        self._render_pending = OrderedDict()
        self._render_thread = None
        self._latest_simulation = {}

    def _idle(self):
        with self._lock:
            return not any(not job.get('done') and not job.get('error') for job in self._jobs.values())

    def status(self, job):
        with self._lock:
            value = self._jobs.get(job)
            return dict(value) if value is not None else None

    def probability(self, job, *, preview=False):
        with self._lock:
            entry = self._probabilities.get(job)
            return entry[1 if preview else 0] if entry else None

    def _update(self, job, **changes):
        with self._lock:
            self._jobs[job].update(changes)
            if changes.get('done') or changes.get('error'):
                self._completion.notify_all()
            if self.output_cache and (changes.get('done') or changes.get('error')):
                self.output_cache.end_job(job, changes.get('url'))
            if (changes.get('done') or changes.get('error')) and self._jobs[job].get('simulation'):
                for identity, latest in list(self._latest_simulation.items()):
                    if latest == job:
                        del self._latest_simulation[identity]

    def _supersede(self, job):
        entry = self._jobs[job]
        entry['cancelRequested'] = True
        if self._analysis_pending.pop(job, None) is not None or self._render_pending.pop(job, None) is not None:
            self._update(job, queued=False, done=True, superseded=True, message='任务已取消')

    def cancel(self, payload):
        job = payload.get('id')
        if not isinstance(job, str):
            raise ValueError('无效的任务编号')
        with self._lock:
            entry = self._jobs.get(job)
            if entry and entry.get('cancellable') and not entry.get('done') and not entry.get('error'):
                self._supersede(job)
        return {}

    def submit(self, data, version, filename, mix_paths, official=None,
               minerals_enabled=True, previous_result=None, resource_root=None, *, background=False, force_recompute=False, simulation=None, analysis_context=None, probability_base=None, base_revision=None, publish_preview=True, use_map_lighting=True, lighting_source=None, range_source=None, cancellable=False, viewer=None):
        with self._lock:
            active = [(key, value) for key, value in self._jobs.items()
                      if not value.get('done') and not value.get('error')]
            for key, value in active:
                if (previous_result and not value.get('cancelRequested') and value.get('mineralSource') == previous_result
                        and value.get('mineralEnabled') == minerals_enabled):
                    if not background:
                        value['background'] = False
                    return {'id': key}
            if background and active:
                raise BusyError('地图计算忙')
            simulation_key = (viewer, version, simulation['map']['sha256']) if simulation is not None and viewer else None
            for key, other in active:
                if other.get('background') or (simulation_key and self._latest_simulation.get(simulation_key) == key):
                    self._supersede(key)
            # Never evict a queued/running job. Limit only the polling history;
            # on-disk results have their own reader and job lifetimes.
            for key in list(self._jobs):
                if len(self._jobs) < self.history_limit:
                    break
                value = self._jobs[key]
                if value.get('done') or value.get('error'):
                    del self._jobs[key]
                    evict('service.jobs')
            job = uuid.uuid4().hex[:12]
            self._jobs[job] = dict(done=False, queued=True, progress=0, background=background, cancellable=cancellable,
                                  mineralSource=previous_result, mineralEnabled=minerals_enabled,
                                  simulation=simulation is not None, idleRange=background and range_source is not None,
                                  message='等待地图分析' if active else '准备读取地图')
            if simulation_key is not None:
                self._latest_simulation[simulation_key] = job
            args = (job, data, version, filename, mix_paths, official,
                    minerals_enabled, previous_result, resource_root, force_recompute, simulation, analysis_context, probability_base, base_revision, publish_preview, use_map_lighting, lighting_source, range_source)
            try:
                if self.output_cache:
                    from map_output_cache import RESULT
                    parents = [match[1] for url in (previous_result,) if url and (match := RESULT.fullmatch(url))]
                    for parent in (lighting_source, range_source):
                        if parent:
                            parents.append(parent.parent.name)
                    self.output_cache.start_job(job, parents, speculative=self._jobs[job]['idleRange'])
                self._analysis_pending[job] = args
                if self._analysis_thread is None:
                    self._analysis_thread = threading.Thread(target=self._analysis_loop, daemon=True)
                    self._analysis_thread.start()
            except Exception:
                if self.output_cache:
                    self.output_cache.end_job(job, False)
                self._analysis_pending.pop(job, None)
                if self._analysis_thread and not self._analysis_thread.is_alive():
                    self._analysis_thread = None
                if self._latest_simulation.get(simulation_key) == job:
                    del self._latest_simulation[simulation_key]
                del self._jobs[job]
                raise
            return {'id': job}

    def _analysis_loop(self):
        while True:
            with self._lock:
                if not self._analysis_pending:
                    self._analysis_thread = None
                    return
                job, args = self._analysis_pending.popitem(last=False)
                self._update(job, queued=False, message='准备读取地图')
            try:
                self._run(*args)
            except Exception as error:
                self._update(job, error=str(error) or type(error).__name__, message='计算未完成')
            finally:
                del args

    def _run(self, job, data, version, filename, mix_paths, official, enabled, previous, root, force_recompute,
             simulation=None, analysis_context=None, probability_base=None, base_revision=None, publish_preview=True, use_map_lighting=True, lighting_source=None, range_source=None):
        from realmap_mod import lookup_scope
        with lookup_scope():
            return self._run_scoped(job, data, version, filename, mix_paths, official, enabled, previous, root, force_recompute,
                                    simulation, analysis_context, probability_base, base_revision, publish_preview, use_map_lighting, lighting_source, range_source)

    def _run_scoped(self, job, data, version, filename, mix_paths, official, enabled, previous, root, force_recompute,
                    simulation=None, analysis_context=None, probability_base=None, base_revision=None, publish_preview=True, use_map_lighting=True, lighting_source=None, range_source=None):
        try:
            from realmap import analyze, PendingAnalysis
            folder = ROOT/'output'/('map-'+job)
            def progress(message, percent):
                with self._lock:
                    if self._jobs[job].get('cancelRequested'):
                        raise SupersededRender()
                    self._update(job, message=message, progress=percent)
            progress('准备读取地图', 0)
            options = dict(minerals_enabled=enabled, resource_root=root)
            if not use_map_lighting: options['use_map_lighting'] = False
            if simulation is not None: options['simulation'] = simulation
            if analysis_context is not None: options['analysis_context'] = analysis_context
            from official_render_cache import key, reuse
            cache_context=None
            if root and self._analyzer is None and simulation is None and range_source is None:
                from realmap_mod import ModResources
                folder.mkdir(parents=True,exist_ok=True);source=folder/'source.map';source.write_bytes(data)
                cache_context=ModResources(root,source);options['analysis_context']=cache_context
            identity = key(data, version, enabled, mix_paths, context=cache_context, use_map_lighting=use_map_lighting) if self._analyzer is None and simulation is None and lighting_source is None and range_source is None else None
            def use_existing(url, cells):
                self._update(job, done=True, progress=100, message='计算完成', url=url, cells=cells)
            result = reuse(identity, folder, filename, progress, context=cache_context, official=official,
                           on_match=use_existing if self.output_cache and not previous else None) if not force_recompute else None
            if isinstance(result, str):
                return
            if force_recompute: options['use_precomputed'] = False
            if range_source is not None:
                from map_range import project
                result = project(range_source, data, folder, progress)
                if self.status(job).get('idleRange'):
                    result = {'metadata': result['metadata']}
            if result is None and lighting_source is not None:
                from realmap_refresh import lighting_variant
                result = PendingAnalysis(lambda: lighting_variant(lighting_source, data, folder, use_map_lighting, progress,
                                                                   context=cache_context, mix_paths=mix_paths))
            if result is None:
                from incremental_probability import session
                def terrain_preview(cells, res, theater, tmps, metadata):
                    from map_preview import terrain
                    progress('正在准备地形预览', 36)
                    name=terrain(cells,res,theater,tmps,metadata,folder)
                    if name:self._update(job, previewUrl=f'/output/map-{job}/{name}')
                def publish(value):
                    if not publish_preview:
                        self._update(job, probabilityReady=True)
                        return
                    from probability_delta import snapshot, patch
                    value = snapshot(value, job)
                    packet = patch(value, probability_base, base_revision)
                    with self._lock:
                        self._probabilities[job] = value, packet
                        while len(self._probabilities) > 4: self._probabilities.popitem(last=False)
                    self._update(job, probabilityUrl=f'/api/maps/preview/{job}/probability.json',
                                 probabilityReady=True, changedCells=len(packet['cells']),
                                 probabilityPatch=bool(packet.get('probabilityPatch')))
                with session(force=force_recompute, publish=publish if simulation is not None else None,
                             defer_render=self._analyzer is None,
                             preview=terrain_preview if simulation is None and not self.status(job).get('background') else None):
                    result = (self._analyzer or analyze)(data, folder, version, filename, progress, mix_paths, **options)
            def finish():
                self._update(job, rendering=True)
                progress('正在更新地图画面', 86)
                value = result.finish() if isinstance(result, PendingAnalysis) else result
                progress('正在发布完整结果', 98)
                self._finish(job, value, folder, official, previous, enabled, identity,cache_context)
            if isinstance(result, PendingAnalysis):
                self._enqueue_render(job, finish)
                if simulation is None:
                    # Keep at most one full map's decoded scene waiting for the renderer.
                    with self._completion:
                        self._completion.wait_for(lambda: job not in self._jobs or self._jobs[job].get('done') or self._jobs[job].get('error'))
            else:
                finish()
        except SupersededRender:
            self._update(job, done=True, superseded=True, message='任务已取消')
        except Exception as error:
            self._update(job, error=str(error) or type(error).__name__, message='计算未完成')

    def _enqueue_render(self, job, finish):
        with self._lock:
            if self._jobs[job].get('cancelRequested'):
                raise SupersededRender()
            self._render_pending[job] = finish
            if self._render_thread is None:
                self._render_thread = threading.Thread(target=self._render_loop, daemon=True)
                self._render_thread.start()

    def _render_loop(self):
        while True:
            with self._lock:
                if not self._render_pending:
                    self._render_thread = None
                    return
                job, finish = self._render_pending.popitem(last=False)
            try:
                from realmap_mod import lookup_scope
                with lookup_scope():
                    finish()
            except SupersededRender:
                self._update(job, done=True, superseded=True, message='任务已取消')
            except Exception as error:
                self._update(job, error=str(error) or type(error).__name__, message='地图画面生成失败')
            finally:
                # Release the large completed render closure before waiting for
                # another edit; otherwise its teardown lands on the next job.
                finish = None

    def _finish(self, job, result, folder, official, previous, enabled, identity, cache_context=None):
        from official_render_cache import remember
        if official: result['metadata'].update(**{'localMap' if official.get('local') else 'officialMap':official}, displayName=official['label'])
        if previous: result['metadata']['mineralPreviousResult'] = previous
        if self.status(job).get('simulation'): result['probabilityRevision'] = job
        if (folder/'range.json.gz').is_file():
            from map_results import remember_projection
            if not self.status(job).get('idleRange'):
                remember_projection(folder/'result.json', result)
        else:
            from map_results import publish_report
            publish_report(folder/'result.json', result)
        if self.output_cache:
            from map_output_cache import SCRATCH
            for scratch in (*SCRATCH, 'loading-preview.jpg'):
                try:
                    (folder/scratch).unlink(missing_ok=True)
                except PermissionError:
                    pass  # A client may still be streaming the preview.
            self._update(job, previewUrl=None)
        compress_downloads(folder)
        url = f'/output/map-{job}/result.json'
        if previous: remember_pair(previous, url, enabled)
        remember(identity, folder, url,context=cache_context)
        meta = result['metadata']
        message = '计算完成'
        if meta.get('previewOnly'):
            message = '部分加载完成，请查看告警' if meta.get('partialAnalysis') else '外观预览完成'
        self._update(job, done=True, progress=100, message=message, url=url, cells=meta['cellCount'])
        # The initial images are already pixel-exact lossless files. Re-encoding
        # them immediately competed with first decode and live-editor warmup.

    def simulate(self, payload):
        from realmap_simulation import validate
        if not isinstance(payload, dict):
            raise ValueError('无效的模拟请求')
        path = result_path(payload.get('result'))
        report, _ = load_report(path)
        meta = report['metadata']; version = meta['version']
        if version not in ('ra2', 'yr', 'directory', 'shikong') or meta.get('previewOnly'):
            raise ValueError('当前结果没有可编辑的地图布局，请重新分析地图')
        data = source_bytes(report, path)
        viewer = payload.get('viewer')
        if viewer is not None and (not isinstance(viewer, str) or len(viewer) > 64):
            raise ValueError('Invalid simulation viewer')
        plan = validate(payload.get('plan'), data, version)
        force = payload.get('force', False)
        publish_preview = payload.get('publishPreview', True)
        if type(force) is not bool or type(publish_preview) is not bool:
            raise ValueError('Invalid simulation options')
        if not any(plan[field] for field in ('objects', 'overlays', 'placements')):
            if not force and matches_layout(meta, True) and not meta.get('simulationPlan'):
                return {'url': payload['result']}
            plan = None
        res, _ = resource_context(report, path)
        root = res.discovery['selection'] if version in ('directory', 'shikong') else None
        paths = None if root else original_resources.resolve(version)
        base_revision = payload.get('baseRevision', payload.get('result'))
        if not isinstance(base_revision, str) or len(base_revision) > 512:
            raise ValueError('Invalid probability revision')
        with self._lock:
            base = report if base_revision == payload.get('result') else self.probability(base_revision)
        if base is not None and any(base['metadata'].get(k) != meta.get(k) for k in ('sourceSha256','version','rulesSha256','resourceFingerprint')):
            base = None
        return self.submit(data, version, meta['filename'], paths,
                           meta.get('localMap') or meta.get('officialMap'), True, resource_root=root, force_recompute=force, simulation=plan,
                           analysis_context=res, probability_base=base, base_revision=base_revision, publish_preview=publish_preview,
                           use_map_lighting=meta.get('useMapLighting', True), cancellable=True, viewer=viewer)

    def cancel_idle_range(self, payload):
        with self._lock:
            entry = self._jobs.get(payload.get('id'))
            if entry and entry.get('idleRange') and not entry.get('done'):
                self._supersede(payload['id'])
        return {}

    def view_range(self, payload):
        from realmap_scenario import range_bytes
        background = payload.get('background') is True
        if background and not self._idle():
            raise BusyError('地图计算忙')
        path = result_path(payload.get('result'))
        report, _ = load_report(path)
        meta = report['metadata']
        index = payload.get('index')
        if type(index) is not int or not 0 <= index < len(meta.get('viewRanges', ())):
            raise ValueError('无效的地图范围')
        data = range_bytes(source_bytes(report, path), index)
        if meta.get('simulationPlan'):
            raise ValueError('请选择原始地图范围')
        ticket = self.submit(data, meta['version'], meta['filename'], None, meta.get('localMap') or meta.get('officialMap'),
                             meta.get('mineralsEnabled', True), use_map_lighting=meta.get('useMapLighting', True), range_source=path, background=background)
        if payload.get('wait') is True:
            with self._completion:
                job = self._jobs.get(ticket['id'])
                if job is not None:
                    self._completion.wait_for(lambda: job.get('done') or job.get('error'), timeout=4)
                    if job.get('done') and job.get('url'):
                        return {'url': job['url']}
        return ticket

    def recompute(self, payload):
        if not isinstance(payload, dict):
            raise ValueError('无效的重新计算请求')
        path = result_path(payload.get('result'))
        report, _ = load_report(path)
        meta = report['metadata']; version = meta['version']
        data = source_bytes(report, path)
        root = None
        if version in ('directory', 'shikong'):
            res, _ = resource_context(report, path)
            root = res.discovery['selection']
        paths = None if root is not None else original_resources.resolve(version)
        return self.submit(data, version, meta['filename'], paths, meta.get('localMap') or meta.get('officialMap'),
                           meta.get('mineralsEnabled', True), resource_root=root, force_recompute=True,
                           simulation=meta.get('simulationPlan'), use_map_lighting=meta.get('useMapLighting', True))

    def relight(self, payload):
        if not isinstance(payload, dict) or type(payload.get('useMapLighting')) is not bool:
            raise ValueError('无效的地图光照设置')
        url, use_map_lighting = payload.get('result'), payload['useMapLighting']
        path = result_path(url)
        report, _ = load_report(path)
        meta = report['metadata']
        if meta.get('useMapLighting', True) == use_map_lighting:
            from realmap_render import VERSION
            if report['rendering']['version'] == VERSION:
                return {'url': url}
        version = meta['version']
        data = source_bytes(report, path)
        root = None
        if version in ('directory', 'shikong'):
            res, _ = resource_context(report, path)
            root = res.discovery['selection']
        paths = None if root else original_resources.resolve(version)
        return self.submit(data, version, meta['filename'], paths, meta.get('localMap') or meta.get('officialMap'),
                           meta.get('mineralsEnabled', True), resource_root=root,
                           use_map_lighting=use_map_lighting, lighting_source=path)

    def minerals(self, payload):
        if not isinstance(payload, dict) or type(payload.get('enabled')) is not bool:
            raise ValueError('矿石状态必须是开或关')
        enabled, url = payload['enabled'], payload.get('result')
        background = payload.get('background', False)
        if type(background) is not bool:
            raise ValueError('无效的预加载参数')
        path = result_path(url)
        report, _ = load_report(path)
        meta = report['metadata']
        data = source_bytes(report, path)
        version = meta['version']
        if version not in ('yr', 'ra2', 'directory', 'shikong'):
            raise ValueError('未知游戏版本')
        root = None
        if version in ('directory', 'shikong'):
            res, _ = resource_context(report, path)
            root = res.discovery['selection']
        if matches_layout(meta, enabled):
            return {'url': url}
        # Disk links are sufficient; avoid a second unbounded process-local
        # index. The shared report reader caches by path/size/mtime.
        paths = None if root is not None else original_resources.resolve(version)
        for candidate in (mineral_links(path).get(str(enabled).lower()), meta.get('mineralPreviousResult')):
            if not candidate:
                continue
            try:
                cached, _ = load_report(result_path(candidate))
                if compatible_variant(report, cached, enabled):
                    return {'url': candidate}
            except (ValueError, OSError, KeyError, TypeError):
                pass
        return self.submit(data, version, meta['filename'], paths, meta.get('localMap') or meta.get('officialMap'),
                           enabled, url, root, background=background, use_map_lighting=meta.get('useMapLighting', True))


def compatible_variant(report, cached, enabled):
    meta, other = report['metadata'], cached['metadata']
    return (matches_layout(other, enabled) and
            cached.get('rendering', {}).get('version') == report.get('rendering', {}).get('version') and
            other.get('useMapLighting', True) == meta.get('useMapLighting', True) and
            all(other.get(key) == meta.get(key) for key in
                ('sourceSha256', 'version', 'rulesSha256', 'theaterSha256', 'probabilityQuality',
                 'resourceRoot', 'resourceFingerprint', 'artSha256', 'calculationModelSha256')))


def matches_layout(meta, enabled):
    # Old ore-only OFF reports cannot satisfy a combined OFF request. Original
    # ON reports are still valid: neither kind of object was removed there.
    return (meta.get('mineralsEnabled', True) == enabled and
            meta.get('treesEnabled', True) == enabled and
            (enabled or meta.get('terrainRemovalVersion') == 1))


def mineral_links(path):
    try:
        value = json.loads((path.parent/'mineral-variants.json').read_text('utf8'))
        return value if isinstance(value, dict) else {}
    except (ValueError, OSError):
        return {}


def remember_pair(previous, current, enabled):
    links = {str(enabled).lower(): current}
    try:
        previous_report, _ = load_report(result_path(previous))
        if matches_layout(previous_report['metadata'], not enabled):
            links[str(not enabled).lower()] = previous
    except (OSError, ValueError, KeyError):
        pass  # A previous report may have been removed during analysis.
    for url in (previous, current):
        try:
            target = result_path(url).parent/'mineral-variants.json'
            temp = target.with_suffix('.tmp')
            temp.write_text(json.dumps(links), encoding='utf8')
            os.replace(temp, target)
        except (OSError, ValueError):
            pass  # A cache-link failure must not discard a completed analysis.

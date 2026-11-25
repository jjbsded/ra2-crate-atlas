"""Exercise export polling and admission, including recovery from worker startup failure."""
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import server


class VideoJobs(unittest.TestCase):
    def test_history_and_retry(self):
        with tempfile.TemporaryDirectory() as work, patch.object(server, 'ROOT', Path(work)), patch.dict(server.JOBS, clear=True):
            service = server.LocalServer(('127.0.0.1', 0), server.Handler)
            runner = threading.Thread(target=service.serve_forever, daemon=True)
            runner.start()
            self.addCleanup(service.server_close)
            self.addCleanup(runner.join)
            self.addCleanup(service.shutdown)
            base = f'http://127.0.0.1:{service.server_port}'
            def request(path, body=None):
                req = Request(base+path, data=None if body is None else json.dumps(body).encode(), headers={'Content-Type':'application/json'})
                try:
                    res = urlopen(req, timeout=5)
                except HTTPError as error:
                    res = error
                with res:
                    return res.status, json.load(res)

            config = {'options':{'start':[2,3]}, 'language':'zh-CN'}
            with patch.object(server, 'VIDEO_HISTORY_LIMIT', 2):
                server.JOBS['first'] = {'done':True}
                server.JOBS['second'] = {'done':False,'error':'old failure'}
                # Fail only the export worker. Keep the real HTTP server threads alive.
                start = threading.Thread.start
                def fail_worker(thread):
                    if thread._target is server.export:
                        raise RuntimeError('worker unavailable')
                    return start(thread)
                with patch.object(threading.Thread, 'start', fail_worker):
                    self.assertEqual(request('/api/export',config)[0],503)
                self.assertFalse(server.service_busy())
                finished = threading.Event()
                def complete(job, config):
                    with server.LOCK:
                        server.JOBS[job].update(done=True, progress=100, url='/output/'+job+'/crate-demo.mp4')
                    finished.set()
                with patch.object(server, 'export', complete):
                    for _ in range(3):
                        finished.clear()
                        status, body = request('/api/export',config)
                        self.assertEqual(status,202)
                        self.assertTrue(finished.wait(5))
                        self.assertTrue(request('/api/job/'+body['id'])[1]['done'])
                self.assertEqual(len(server.JOBS),2)
                self.assertEqual(request('/api/job/first')[0],404)
                server.JOBS['busy'] = {'done':False}
                self.assertEqual(request('/api/export',config)[0],409)


if __name__ == '__main__':
    unittest.main()

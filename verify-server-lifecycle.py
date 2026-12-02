"""Exercise handover on temporary ports; never touch an existing user service."""
import errno
import hashlib
import io
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import server
import server_lifecycle as lifecycle

ROOT = Path(__file__).resolve().parent


class LifecycleChecks(unittest.TestCase):
    def test_cancelled_static_download(self):
        handler = object.__new__(server.Handler)
        for error in (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            with self.subTest(error=error):
                handler.close_connection = False
                target = io.BytesIO()
                with patch.object(target, 'write', side_effect=error()):
                    handler.copyfile(io.BytesIO(b'image'), target)
                self.assertTrue(handler.close_connection)
        source = io.BytesIO()
        with patch.object(source, 'read', side_effect=OSError('disk read failure')):
            with self.assertRaisesRegex(OSError, 'disk read failure'):
                handler.copyfile(source, io.BytesIO())

    def test_parallel_toy_script_connections(self):
        from concurrent.futures import ThreadPoolExecutor
        from functools import partial
        import importlib
        toy=importlib.import_module('serve-toy')
        class Handler(toy.StaticHandler):
            def log_message(self,*args):pass
        http=toy.StaticServer(('127.0.0.1',0),partial(Handler,directory=str(ROOT)))
        thread=threading.Thread(target=lambda:http.serve_forever(poll_interval=.01),daemon=True);thread.start()
        try:
            url=f'http://127.0.0.1:{http.server_port}/toy/crate-atlas/finite-retry.js'
            def script(_):
                with urlopen(url,timeout=5) as response:return response.status,b'CrateFiniteRetry' in response.read()
            with ThreadPoolExecutor(max_workers=64) as pool:self.assertEqual(list(pool.map(script,range(96))),[(200,True)]*96)
        finally:http.shutdown();thread.join();http.server_close()

    def test_parallel_script_connections(self):
        from concurrent.futures import ThreadPoolExecutor
        def script(_):
            with urlopen(self.url+'/finite-retry.js', timeout=5) as response:
                return response.status, b'CrateFiniteRetry' in response.read()
        with ThreadPoolExecutor(max_workers=64) as pool:
            self.assertEqual(list(pool.map(script, range(96))), [(200, True)]*96)

    def setUp(self):
        self.http = server.LocalServer(('127.0.0.1', 0), server.Handler)
        self.http.lifecycle.instance = 'previous-code'
        self.port = self.http.server_port
        self.url = f'http://127.0.0.1:{self.port}'
        self.thread = threading.Thread(target=self.run_server, daemon=True)
        self.thread.start()

    def run_server(self):
        try:
            self.http.serve_forever(poll_interval=.02)
        finally:
            self.http.server_close()

    def tearDown(self):
        self.http.shutdown()
        self.thread.join(3)
        self.http.server_close()

    def occupied(self):
        raise OSError(errno.EADDRINUSE, 'test listener')

    def test_same_instance_reuses_existing_server(self):
        self.assertIsNone(lifecycle.bind_or_reuse(self.occupied, self.port, server.INSTANCE_ID, ROOT))
        self.assertTrue(self.thread.is_alive())

    def test_control_requires_marker_origin_and_nonce(self):
        control = lifecycle.request(self.url, '/api/server/identity')
        self.assertEqual(control['instance'], 'previous-code')
        for headers in ({}, {lifecycle.CONTROL_HEADER: lifecycle.PROTOCOL, 'Origin': 'https://example.org'},
                        {lifecycle.CONTROL_HEADER: lifecycle.PROTOCOL, 'Host': 'rebind.example'}):
            with self.assertRaises(HTTPError) as error:
                urlopen(Request(self.url+'/api/server/identity', headers=headers))
            self.assertEqual(error.exception.code, 403)
        with self.assertRaises(HTTPError) as error:
            lifecycle.request(self.url, '/api/server/shutdown', token='wrong')
        self.assertEqual(error.exception.code, 403)
        self.assertFalse(self.http.lifecycle.closing)

    def test_busy_work_and_requests_are_not_interrupted(self):
        for busy, active in ((True, 0), (False, 1)):
            self.http.lifecycle.busy = lambda: busy
            self.http.lifecycle.active = active
            with self.assertRaises(HTTPError) as error:
                lifecycle.request(self.url, '/api/server/shutdown', token=self.http.lifecycle.token)
            self.assertEqual(error.exception.code, 409)
            self.assertFalse(self.http.lifecycle.closing)
        self.http.lifecycle.active = 0
        lifecycle.request(self.url, '/api/server/shutdown', token=self.http.lifecycle.token)
        self.thread.join(3)
        self.assertFalse(self.thread.is_alive())

    def test_closing_freezes_business_requests(self):
        self.http.lifecycle.closing = True
        for path, data in (('/maps.html', None), ('/api/maps/analyze', b'map')):
            with self.assertRaises(HTTPError) as error:
                urlopen(Request(self.url+path, data=data))
            self.assertEqual(error.exception.code, 503)
        self.assertEqual(lifecycle.request(self.url, '/api/server/identity')['instance'], 'previous-code')

    def test_replacement_waits_then_binds_same_port(self):
        self.http.lifecycle.instance = server.INSTANCE_ID
        until = time.monotonic()+.3
        self.http.lifecycle.busy = lambda: time.monotonic() < until
        fresh = lifecycle.bind_or_reuse(lambda: server.LocalServer(('127.0.0.1', self.port), server.Handler),
                                        self.port, 'updated-code', ROOT, wait_seconds=5)
        try:
            self.assertIsNotNone(fresh)
            self.thread.join(3)
            self.assertFalse(self.thread.is_alive())
        finally:
            fresh.server_close()

    def test_busy_timeout_leaves_old_service_available(self):
        self.http.lifecycle.instance = server.INSTANCE_ID
        self.http.lifecycle.busy = lambda: True
        with self.assertRaises(lifecycle.StartupError):
            lifecycle.bind_or_reuse(self.occupied, self.port, 'updated', ROOT, wait_seconds=.1)
        self.assertFalse(self.http.lifecycle.closing)
        self.assertEqual(lifecycle.health(self.url)['instance'], server.INSTANCE_ID)

    def test_unknown_service_or_wrong_control_never_kills_process(self):
        for payload in ({'feature': 'another-program'},
                        {'feature': 'real-maps-v1', 'instance': 'another-program'}):
            with patch.object(lifecycle, 'request', return_value=payload), \
                 patch.object(lifecycle, 'stop_legacy') as stop:
                with self.assertRaises(lifecycle.StartupError):
                    lifecycle.bind_or_reuse(self.occupied, self.port, 'new', ROOT)
                stop.assert_not_called()

    def test_non_port_bind_error_is_not_a_handover(self):
        def denied():
            raise PermissionError(errno.EACCES, 'denied')
        with patch.object(lifecycle, 'request') as request:
            with self.assertRaises(PermissionError):
                lifecycle.bind_or_reuse(denied, self.port, 'new', ROOT)
            request.assert_not_called()

    def test_winsock_access_denied_reports_bind_or_loopback_stage(self):
        denied = PermissionError(errno.EACCES, 'Access denied')
        denied.winerror = 10013
        def denied_bind():
            raise denied

        with patch.object(lifecycle, 'request') as request:
            with self.assertRaisesRegex(lifecycle.StartupError, '本机监听.*10013'):
                lifecycle.bind_or_reuse(denied_bind, self.port, 'new', ROOT)
            request.assert_not_called()

        with patch.object(lifecycle, 'request', side_effect=URLError(denied)) as request:
            with self.assertRaisesRegex(lifecycle.StartupError, '本机回环连接.*10013') as error:
                lifecycle.bind_or_reuse(self.occupied, self.port, 'new', ROOT, wait_seconds=0)
            self.assertIn(self.url, str(error.exception))
            request.assert_called_once_with(self.url, '/api/maps/health')

    def test_temporary_loopback_denial_can_still_reuse_service(self):
        with patch.object(lifecycle, 'request', side_effect=[
                URLError(OSError(10013, 'Access denied')),
                {'feature': 'real-maps-v1', 'instance': 'same'}]) as request:
            self.assertIsNone(lifecycle.bind_or_reuse(self.occupied, self.port, 'same', ROOT))
            self.assertEqual(request.call_count, 2)

    @unittest.skipUnless(os.name == 'nt', 'Windows command line')
    def test_legacy_command_validation(self):
        for command, allowed in ((r'"C:\中文 dir\python.exe" -B server.py --port 12345', True),
                                 (r'python.exe -m http.server 12345', False),
                                 (r'python.exe -c "server.py" --port 12345', False),
                                 (r'python.exe other.py --port 12345', False),
                                 (r'python.exe server.py --port 54321', False),
                                 (r'python.exe server.py --port', False)):
            self.assertEqual(lifecycle.is_server_command(lifecycle.windows_argv(command), 12345), allowed)


class LegacyProcessChecks(unittest.TestCase):
    @unittest.skipUnless(os.name == 'nt', 'Windows legacy migration')
    def test_verified_legacy_handover_and_unknown_source_refusal(self):
        # A deliberately tiny owned fixture exercises the actual Windows PID,
        # command-line, creation-time and handle checks without game resources.
        source = '''from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import sys,json
class H(SimpleHTTPRequestHandler):
 def do_GET(self):
  if self.path=='/api/maps/health':
   b=json.dumps(dict(feature='real-maps-v1',instance='legacy-test')).encode()
   self.send_response(200);self.send_header('Content-Length',str(len(b)));self.end_headers();self.wfile.write(b)
  else: super().do_GET()
 def log_message(self,*args): pass
ThreadingHTTPServer.allow_reuse_address=False
ThreadingHTTPServer(('127.0.0.1',int(sys.argv[-1])),H).serve_forever()
'''
        with tempfile.TemporaryDirectory(prefix='crate-legacy-') as folder:
            root = Path(folder)
            (root/'server.py').write_text(source, 'utf8')
            with socket.socket() as sock:
                sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]
            proc = subprocess.Popen([sys.executable, '-B', 'server.py', '--port', str(port)], cwd=root,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            url = f'http://127.0.0.1:{port}'
            try:
                for _ in range(80):
                    try:
                        existing = lifecycle.health(url); break
                    except OSError:
                        if proc.poll() is not None:
                            self.fail(proc.stderr.read().decode())
                        time.sleep(.05)
                else:
                    self.fail('Fixture did not start')
                with self.assertRaisesRegex(ValueError, 'source'):
                    lifecycle.stop_legacy(url, port, existing, ROOT)
                self.assertIsNone(proc.poll(), 'Unrecognized source must remain alive')
                with patch.object(lifecycle, 'LEGACY_SOURCES', {hashlib.sha256(source.encode()).hexdigest()}):
                    replacement = lifecycle.bind_or_reuse(
                        lambda: server.LocalServer(('127.0.0.1', port), server.Handler),
                        port, 'new-test', ROOT)
                replacement.server_close()
                self.assertEqual(proc.wait(5), 0)
            finally:
                if proc.poll() is None:
                    proc.terminate(); proc.wait(5)
                proc.stderr.close()


if __name__ == '__main__':
    unittest.main()

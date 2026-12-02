"""Source invalidation for the streamed terrain resource index."""
from concurrent.futures import ThreadPoolExecutor
from ctypes import wintypes
import ctypes
import os
from pathlib import Path


_watch_thread = ThreadPoolExecutor(max_workers=1, thread_name_prefix='terrain-source-watch')


class SourceWatch:
    """Arm Windows notifications before loading. Unsupported filesystems fail closed."""
    def __init__(self, folders):
        self.handles = []
        self.valid = False
        if os.name != 'nt':
            return
        # Windows can signal pending change notifications when the issuing thread
        # exits. HTTP request threads are short-lived; arm every watch on one owner.
        _watch_thread.submit(self._open, tuple(set(folders))).result()

    def _open(self, folders):
        self.kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        first = self.kernel.FindFirstChangeNotificationW
        first.argtypes = (wintypes.LPCWSTR, wintypes.BOOL, wintypes.DWORD)
        first.restype = wintypes.HANDLE
        self.kernel.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
        self.kernel.FindCloseChangeNotification.argtypes = (wintypes.HANDLE,)
        for folder in folders:
            handle = first(str(folder), True, 0x1f)  # name, directory, attributes, size, last write
            if handle in (None, ctypes.c_void_p(-1).value):
                return
            self.handles.append(handle)
        self.valid = bool(self.handles)

    def unchanged(self):
        return self.valid and all(self.kernel.WaitForSingleObject(h, 0) == 258 for h in self.handles)

    def rearm(self):
        if not self.valid:
            return False
        return _watch_thread.submit(self._rearm).result()

    def _rearm(self):
        self.kernel.FindNextChangeNotification.argtypes = (wintypes.HANDLE,)
        return self.valid and all(self.kernel.FindNextChangeNotification(h) for h in self.handles)

    def __del__(self):
        for handle in self.handles:
            self.kernel.FindCloseChangeNotification(handle)


def source_folders(meta):
    from runtime_bootstrap import ROOT
    from original_resources import DATA
    roots = {DATA, ROOT/'assets'/'urban-trees'}
    if meta.get('version') in ('directory', 'shikong'):
        selection = meta.get('resourceSelection') or {}
        if not isinstance(selection, dict):
            selection = {}
        roots.update(Path(p) for p in (meta.get('resourceRoot'), meta.get('resourceBaseRoot'),
                                      selection.get('root'), selection.get('baseRoot')) if p)
        if not meta.get('resourceRoot') and not selection.get('root'):
            return ()  # Legacy reports resolve the user's current configuration per request.
    return roots

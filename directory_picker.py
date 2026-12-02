"""The browser-owned Windows picker and its in-page directory fallback."""
from contextlib import contextmanager
import ctypes
from ctypes import wintypes as w
import os
from pathlib import Path
import re
import time
import uuid
from i18n_settings import language


class GUID(ctypes.Structure):
    _fields_ = [('data1', w.DWORD), ('data2', w.WORD), ('data3', w.WORD),
                ('data4', ctypes.c_ubyte*8)]

    @classmethod
    def parse(cls, value):
        return cls.from_buffer_copy(uuid.UUID(value).bytes_le)


def _method(pointer, index, *args):
    table = ctypes.cast(pointer, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    return ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *args)(table[index])


def _check(result):
    if result < 0:
        raise ValueError(f'系统目录选择框无法完成操作（0x{result & 0xffffffff:08X}），请手动输入目录')


def _release(pointer):
    if pointer:
        _method(pointer, 2)(pointer)


@contextmanager
def _picker_dpi(user):
    # The shell creates its windows on the request thread. Match the monitor
    # throughout the modal loop, including when the dialog changes monitors.
    set_context = getattr(user, 'SetThreadDpiAwarenessContext', None)
    previous = None
    if set_context is not None:
        set_context.argtypes = [ctypes.c_void_p]
        set_context.restype = ctypes.c_void_p
        previous = set_context(-4) or set_context(-3)  # Per-monitor v2, then v1.
    try:
        yield
    finally:
        if previous:
            set_context(previous)


@contextmanager
def _folder_dialog(initial, target):
    if os.name != 'nt':
        raise ValueError('当前系统不支持 Windows 目录选择框，请手动输入目录')
    ole = ctypes.WinDLL('ole32')
    ole.CoInitializeEx.argtypes = [ctypes.c_void_p, w.DWORD]
    ole.CoInitializeEx.restype = ctypes.c_long
    ole.CoCreateInstance.argtypes = [ctypes.POINTER(GUID), ctypes.c_void_p, w.DWORD,
                                    ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p)]
    ole.CoCreateInstance.restype = ctypes.c_long
    ole.CoTaskMemFree.argtypes = [ctypes.c_void_p]
    ole.CoTaskMemFree.restype = None
    ole.CoUninitialize.argtypes = []
    ole.CoUninitialize.restype = None
    _check(ole.CoInitializeEx(None, 2))  # The request thread owns an STA.
    dialog = ctypes.c_void_p()
    try:
        clsid = GUID.parse('DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7')
        iid = GUID.parse('D57C7288-D4AD-4768-BE02-9D969532D960')
        _check(ole.CoCreateInstance(ctypes.byref(clsid), None, 1, ctypes.byref(iid), ctypes.byref(dialog)))
        # IFileDialog slots from shobjidl_core.h: SetOptions=9, SetFolder=12,
        # SetTitle=17, SetOkButtonLabel=18, GetResult=20.
        # Pick existing filesystem folders, including hidden MOD directories.
        _check(_method(dialog, 9, w.DWORD)(dialog, 0x20 | 0x40 | 0x800 | 0x8 | 0x02000000 | 0x10000000))
        english = language() == 'en'
        english_title, chinese_title = (
            ('Choose base game directory', '选择本体目录') if target == 'base' else
            ('Choose game directory', '选择游戏目录'))
        _check(_method(dialog, 17, w.LPCWSTR)(dialog, english_title if english else chinese_title))
        _check(_method(dialog, 18, w.LPCWSTR)(dialog, 'Select this folder' if english else '选择此文件夹'))
        if initial.strip() and Path(initial).is_absolute() and Path(initial).is_dir():
            shell = ctypes.WinDLL('shell32')
            shell.SHCreateItemFromParsingName.argtypes = [w.LPCWSTR, ctypes.c_void_p,
                ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p)]
            shell.SHCreateItemFromParsingName.restype = ctypes.c_long
            item, item_iid = ctypes.c_void_p(), GUID.parse('43826D1E-E718-42EE-BC55-A1E261C37BFE')
            result = shell.SHCreateItemFromParsingName(str(Path(initial).resolve()), None, ctypes.byref(item_iid), ctypes.byref(item))
            try:
                if result >= 0:
                    _check(_method(dialog, 12, ctypes.c_void_p)(dialog, item))
            finally:
                _release(item)
        yield dialog, ole
    finally:
        _release(dialog)
        ole.CoUninitialize()


def _browser_owner(user, marker, timeout=0.35):
    """Identify the foreground tab that initiated this request via its temporary title."""
    deadline = time.monotonic() + timeout
    title = ctypes.create_unicode_buffer(1024)
    while True:
        owner = user.GetForegroundWindow()
        if owner and user.GetWindowTextW(owner, title, len(title)) and title.value.startswith(marker):
            return owner
        if time.monotonic() >= deadline:
            return None
        time.sleep(0.015)


def choose_directory(initial, target, marker):
    if os.name != 'nt':
        return {'available': False}
    user = ctypes.WinDLL('user32')
    user.GetForegroundWindow.argtypes = []
    user.GetForegroundWindow.restype = w.HWND
    user.GetWindowTextW.argtypes = [w.HWND, w.LPWSTR, ctypes.c_int]
    user.GetWindowTextW.restype = ctypes.c_int
    owner = _browser_owner(user, marker)
    if not owner:
        return {'available': False}
    with _picker_dpi(user), _folder_dialog(initial, target) as (dialog, ole):
        # A tab switch or foreground change during setup should not open an
        # unowned window or make another application modal.
        if _browser_owner(user, marker, timeout=0) != owner:
            return {'available': False}
        result = _method(dialog, 3, w.HWND)(dialog, owner)  # IModalWindow::Show
        if result & 0xffffffff == 0x800704C7:  # User cancelled.
            return {'available': True, 'path': None}
        _check(result)
        item, value = ctypes.c_void_p(), ctypes.c_void_p()
        try:
            _check(_method(dialog, 20, ctypes.POINTER(ctypes.c_void_p))(dialog, ctypes.byref(item)))
            # IShellItem::GetDisplayName(SIGDN_FILESYSPATH).
            _check(_method(item, 5, w.DWORD, ctypes.POINTER(ctypes.c_void_p))(item, 0x80058000, ctypes.byref(value)))
            path = ctypes.wstring_at(value)
            if not Path(path).is_dir():
                raise ValueError('所选文件夹已不可用，请重新选择')
            return {'available': True, 'path': path}
        finally:
            if value:
                ole.CoTaskMemFree(value)
            _release(item)


def list_folders(value):
    if not isinstance(value, str) or '\0' in value or len(value) > 32767:
        raise ValueError('Invalid directory path')
    value = value.strip()
    if not value:
        roots = os.listdrives() if os.name == 'nt' else ['/']
        return {'path': '', 'parent': None, 'folders': [
            {'name': root, 'path': root} for root in sorted(roots)]}

    path = Path(value)
    if not path.is_absolute() or (os.name == 'nt' and not re.fullmatch(r'[a-zA-Z]:', path.drive)):
        raise ValueError('A local absolute directory path is required')
    path = Path(os.path.normpath(path))
    folders = []
    with os.scandir(path) as entries:
        for entry in entries:
            try:
                if entry.is_dir():
                    folders.append({'name': entry.name, 'path': str(path / entry.name)})
            except OSError:
                continue  # A folder can disappear while its parent is being read.
    folders.sort(key=lambda folder: (folder['name'].casefold(), folder['name']))
    return {'path': str(path), 'parent': str(path.parent) if path.parent != path else '',
            'folders': folders}

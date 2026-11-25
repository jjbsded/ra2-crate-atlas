"""Read data-only CNCMaps ModConfig profiles inside a selected game root."""
from functools import lru_cache
import hashlib
from pathlib import Path
import re
import xml.etree.ElementTree as ET


def resource_name(value):
    value = (value or '').strip().replace('\\', '/')
    if not value or any(c in value for c in ':\x00\r\n') or any(p in ('', '.', '..') for p in value.split('/')):
        raise ValueError('渲染配置中的资源路径必须位于所选游戏目录内')
    return value


def parse_profile(raw, path, root):
    if len(raw) > 1024*1024 or b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        raise ValueError('渲染配置过大或包含不支持的 XML 声明')
    doc = ET.fromstring(raw)
    if doc.tag != 'ModConfig':
        return None
    engines = {'yurisrevenge': 'yr', 'yr': 'yr', 'redalert2': 'ra2', 'ra2': 'ra2'}
    engine = engines.get(re.sub(r'[^a-z0-9]', '', (doc.findtext('Engine') or '').lower()))
    if not engine:
        raise ValueError('渲染配置使用了不支持的游戏引擎')
    directories = [n.text.strip().replace('\\', '/') for n in doc.findall('Directories/string') if n.text and n.text.strip()]
    resolved = [(path.parent/d).resolve() for d in directories]
    if resolved and root not in resolved:
        return None  # A nearby config for another install is not this root.
    if any(not d.is_relative_to(root) for d in resolved):
        raise ValueError('渲染配置引用了所选游戏目录以外的目录')
    def names(node):
        return [resource_name(n.text) for n in doc.findall(node+'/string') if n.text and n.text.strip()]
    rules, art = names('CustomRulesIniFiles'), names('CustomArtIniFiles')
    if not rules or not art:
        return None
    theaters = {}
    for node in doc.findall('Theaters/TheaterSettings'):
        kind = (node.findtext('Type') or '').upper()
        if kind not in ('TEMPERATE', 'SNOW', 'URBAN', 'NEWURBAN', 'DESERT', 'LUNAR'):
            raise ValueError('渲染配置使用了不支持的气候 '+kind)
        cfg = {'ini': resource_name(node.findtext('TheaterIni'))}
        if node.findtext('Extension'):
            ext = node.findtext('Extension').strip().lstrip('.').lower()
            if not re.fullmatch(r'[a-z0-9]{1,12}', ext):
                raise ValueError('渲染配置的气候扩展名无效')
            cfg['ext'] = ext
        mixes = [resource_name(n.text) for n in node.findall('Mixes/string') if n.text and n.text.strip()]
        if mixes:
            cfg['mixes'] = mixes
        palettes = {key: resource_name(node.findtext(tag)) for key, tag in
            (('iso', 'IsoPaletteName'), ('unit', 'UnitPaletteName'), ('overlay', 'OverlayPaletteName')) if node.findtext(tag)}
        cfg['palettes'] = palettes
        if node.findtext('NewTheaterChar'):
            code = int(node.findtext('NewTheaterChar'))
            if not 0 <= code < 128 or not chr(code).isalnum():
                raise ValueError('渲染配置的气候图像字母无效')
            cfg['newTheaterChar'] = chr(code).lower()
        if kind in theaters:
            raise ValueError('渲染配置包含重复气候 '+kind)
        theaters[kind] = cfg
    return dict(path=path.relative_to(root).as_posix(), sha256=hashlib.sha256(raw).hexdigest(),
        engine=engine, rules=rules, art=art, extraMixes=names('ExtraMixes'), theaters=theaters,
        extraDirectories=[d.relative_to(root).as_posix() for d in resolved if d != root],
        unsupported=[name for name in ('ObjectOverrides', 'ExtraOptions') if doc.find(name) is not None and len(doc.find(name))])


def profile_for_root(root):
    root = Path(root).resolve()
    directories = [root]+[p for p in root.iterdir() if p.is_dir() and
        re.search(r'render|config|setting|resource|^ini$', p.name, re.I) and p.resolve().is_relative_to(root)]
    files = []
    for folder in directories[:65]:
        for p in folder.glob('*.xml'):
            if p.is_file() and p.resolve().is_relative_to(root):
                st = p.stat()
                if st.st_size > 1024*1024:
                    continue
                with p.open('rb') as stream:
                    prefix = stream.read(4096)
                if b'ModConfig' not in prefix and p.name.lower() != 'gui_settings.xml':
                    continue
                digest = hashlib.sha256(p.read_bytes()).hexdigest()
                files.append((p.relative_to(root).as_posix(), st.st_size, st.st_mtime_ns, digest))
                if len(files) > 256:
                    return None, ['渲染配置候选过多，沿用标准资源发现']
    return _profiles(str(root), tuple(sorted(files)))


@lru_cache(maxsize=8)
def _profiles(root, files):
    root = Path(root)
    profiles, warnings, selected = [], [], set()
    for name, size, _, _ in files:
        if size > 1024*1024:
            continue
        path = root/name
        try:
            raw = path.read_bytes()
            if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
                raise ValueError('渲染配置包含不支持的 XML 声明')
            if b'ModConfig' in raw:
                profile = parse_profile(raw, path, root)
                if profile:
                    profiles.append(profile)
            elif path.name.lower() == 'gui_settings.xml':
                doc = ET.fromstring(raw)
                fields = {n.get('name'): n.findtext('value') or (n.text or '').strip() for n in doc.iter('setting')}
                if fields.get('modconfig', '').lower() == 'true' and fields.get('modconfigfile'):
                    value = fields['modconfigfile'].strip().replace('\\', '/')
                    if any(c in value for c in '\x00\r\n'):
                        raise ValueError('渲染配置的选择路径无效')
                    candidate = (path.parent/value).resolve()
                    if not candidate.is_relative_to(root):
                        raise ValueError('渲染配置的选择路径超出所选游戏目录')
                    selected.add(candidate.relative_to(root).as_posix().casefold())
        except (OSError, ValueError, ET.ParseError) as error:
            warnings.append('渲染配置未采用 '+name+'：'+str(error))
    active = [p for p in profiles if p['path'].casefold() in selected]
    candidates = active or profiles
    if len(candidates) == 1:
        profile = candidates[0]
        if profile['extraDirectories']:
            warnings.append('渲染配置的附加资源目录尚未采用：'+', '.join(profile['extraDirectories']))
        if profile['unsupported']:
            warnings.append('渲染配置的对象覆盖／额外选项尚未采用：'+', '.join(profile['unsupported']))
        return profile, warnings
    if candidates:
        warnings.append('存在多个渲染资源配置，无法自动确定，沿用标准资源发现：'+', '.join(p['path'] for p in candidates))
    return None, warnings

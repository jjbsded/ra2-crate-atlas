"""Stock MIX/rules/theater access, shared by analysis and rendering."""
from functools import lru_cache
import contextlib
import io
import re
import zipfile
from runtime_bootstrap import ROOT
import ra2mix
from realmap_format import ini, ini_integer, sha

THEATERS = {
    'SNOW': ('snow', 'sno', ['isosnomd.mix', 'isosnow.mix']),
    'TEMPERATE': ('temperat', 'tem', ['isotemmd.mix', 'isotemp.mix']),
    'URBAN': ('urban', 'urb', ['isourbmd.mix', 'isourb.mix']),
    'NEWURBAN': ('urbann', 'ubn', ['isoubnmd.mix', 'isoubn.mix']),
    'DESERT': ('desert', 'des', ['isodesmd.mix', 'isodes.mix']),
    'LUNAR': ('lunar', 'lun', ['isolunmd.mix', 'isolun.mix']),
}


THEATERS_BY_VERSION = {
    'ra2': ('TEMPERATE', 'SNOW', 'URBAN'),
    'yr': tuple(THEATERS),
}


# Only conventional original-game packages belong to the shared fallback.
# Launcher-installed loose files / expand / ecache overrides are not base data.
BASE_ARCHIVES = {'ra2.mix','ra2md.mix','language.mix','langmd.mix','local.mix','localmd.mix',
    'cache.mix','cachemd.mix','conquer.mix','conqmd.mix','generic.mix','genericmd.mix','genermd.mix',
    'isogen.mix','isogenmd.mix','cameo.mix','cameomd.mix'}
for _stem, _ext, _tiles in THEATERS.values():
    BASE_ARCHIVES.update([*_tiles, _stem+'.mix', _stem+'md.mix', _ext+'.mix'])


def readmix(**kwargs):
    with contextlib.redirect_stdout(io.StringIO()):
        return ra2mix.read(**kwargs)


def tile_definitions(cfg, ext):
    definitions = []
    for key in sorted((k for k in cfg if re.fullmatch(r'TILESET\d+', k)), key=lambda k: int(k[7:])):
        section = cfg[key]
        for n in range(1, ini_integer(section.get('TILESINSET', 0)) + 1):
            definitions.append((key, section['FILENAME'].lower()+f'{n:02d}.'+ext, section.get('SETNAME', key)))
    return definitions


class Resources:
    def __init__(self, version, mix_paths):
        self.version = version
        self.mix_paths = mix_paths
        self.archives = [readmix(mix_filepath=mix_paths[0])]
        if version == 'yr':
            self.archives.insert(0, readmix(mix_filepath=mix_paths[1]))
        self.mix_cache = {}
        suffix = 'md' if version == 'yr' else ''
        local = self.mix('local' + suffix + '.mix')
        self.rules_bytes = local['rules' + suffix + '.ini']
        self.rules = ini(self.rules_bytes)
        self.art = ini(local['art' + suffix + '.ini'])

    def mix(self, name):
        if name not in self.mix_cache:
            data = next((m[name] for m in self.archives if name in m), None)
            self.mix_cache[name] = readmix(mix_data=data) if data else {}
        return self.mix_cache[name]

    def get(self, names, filename):
        for name in names:
            mix = self.mix(name)
            if filename in mix:
                return mix[filename]
        # CnCNet adds these URBAN sprites; do not substitute another climate
        # or override existing stock data. Directory resources have their own
        # explicit resolver and never pass through this fallback.
        if re.fullmatch(r'tree(?:29|3[0-5])\.urb', filename):
            with zipfile.ZipFile(ROOT/'assets/urban-trees/sprites.zip') as archive:
                return archive.read(filename)
        raise ValueError(f'原版资源中找不到 {filename}')

    def theater(self, name):
        if name not in THEATERS_BY_VERSION[self.version]:
            raise ValueError(f'所选游戏版本不支持气候 {name}')
        stem, ext, tilemix = THEATERS[name]
        selected = getattr(self, 'theater_settings', {}).get(name, {})
        ext = selected.get('ext', ext)
        # Original theaters also store TMPs (wood bridge ends, urban rubble)
        # in the regular theater archive, and some Overlay SHPs in ISO MIX.
        tilemix = tilemix + [stem+'md.mix', stem+'.mix', ext+'.mix']
        tilemix = selected.get('mixes', tilemix)
        suffix = 'md' if self.version == 'yr' else ''
        config_file = selected.get('ini', stem+suffix+'.ini')
        cfgbytes = self.get(['local'+suffix+'.mix'], config_file)
        cfg = ini(cfgbytes)
        return dict(name=name, stem=stem, ext=ext, tilemix=tilemix, config=cfg, definitions=tile_definitions(cfg, ext),
                    configFile=config_file, configSha256=sha(cfgbytes), palettes=selected.get('palettes', {}),
                    newTheaterChar=selected.get('newTheaterChar'),
                    palette=self.get(['cachemd.mix', 'cache.mix'], selected.get('palettes', {}).get('iso', 'iso'+ext+'.pal')))


@lru_cache(maxsize=2)
def _resources(version, mix_paths):
    return Resources(version, mix_paths)


def resources(version, mix_paths=None):
    from original_resources import resolve
    return _resources(version, tuple(mix_paths) if mix_paths else resolve(version))


@lru_cache(maxsize=2)
def official_artwork_index(version):
    """Use the shipped archive indexes to check reference provenance."""
    from pathlib import Path
    from original_resources import resolve
    from ra2mod import Resources as DirectoryResources

    paths = [Path(file) for file in reversed(resolve(version))]
    reader = DirectoryResources(paths[0].parent, [], archive_only=True)
    nested = sorted(BASE_ARCHIVES-{'ra2.mix','ra2md.mix','language.mix','langmd.mix'})
    indexes = []
    for path in paths:
        archive = reader.open_mount(path.name)
        indexes.append(archive)
        indexes.extend(reader.open_mount(path.name+'::'+name) for name in nested if archive.member(name))
    suffix = 'md' if version == 'yr' else ''
    local = reader.open_mount(paths[0].name+'::local'+suffix+'.mix')
    art_file = local.member('art'+suffix+'.ini')
    if art_file is None:
        raise ValueError('Missing stock art configuration')
    art = ini(art_file.read())
    return art, indexes

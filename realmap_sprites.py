"""Decode TMP tile pixels and SHP frames without importing map analysis."""
import struct
from itertools import chain
import runtime_bootstrap
from PIL import Image


def tile_layout(raw, sub):
    """Locate the diamond and optional extra image without decoding either."""
    offset, = struct.unpack_from('<I', raw, 16+sub*4)
    xx, yy, _, _, _, ex, ey, ew, eh, flags = struct.unpack_from('<10i', raw, offset)
    extra = None
    if flags & 1:
        if not 0 < ew <= 1024 or not 0 < eh <= 1024:
            raise ValueError('TMP 扩展图像尺寸无效')
        pos = offset+952+(900 if flags & 2 else 0)
        if pos+ew*eh > len(raw):
            raise ValueError('TMP 扩展图像不完整')
        extra = ex-xx, ey-yy, ew, eh, pos
    return offset, extra


# Geometry is the same for all TMP subtiles, including the empty final row.
_TILE_SPANS = tuple((60*y + (60-width)//2, width) for y, width in
                    enumerate(4*(y+1 if y < 15 else 29-y) for y in range(30)))
_TILE_OUTSIDE = Image.new('L', (60, 30), 255)
for start, width in _TILE_SPANS:
    if width:
        x, y = start % 60, start // 60
        _TILE_OUTSIDE.paste(0, (x, y, x+width, y+1))


def indexed_rgba(size, indices, colors):
    image = Image.frombytes('P', size, bytes(indices))
    image.putpalette(bytes(chain.from_iterable(colors)))
    image.info['transparency'] = 0
    return image.convert('RGBA')


def tile_parts(raw, sub, colors):
    offset, extra = tile_layout(raw, sub)
    pos = offset+52
    if pos+900 > len(raw):
        raise ValueError('TMP 地块图像不完整')
    pixels = bytearray(60*30)
    for start, width in _TILE_SPANS:
        pixels[start:start+width] = raw[pos:pos+width]
        pos += width
    tile = indexed_rgba((60, 30), pixels, colors)
    # Outside the diamond even the RGB bytes must be zero for custom palettes.
    tile.paste((0, 0, 0, 0), mask=_TILE_OUTSIDE)
    result = [(tile, 0, 0)]
    if extra:
        dx, dy, ew, eh, pos = extra
        result.append((indexed_rgba((ew, eh), raw[pos:pos+ew*eh], colors), dx, dy))
    return result


def shp_frame(raw, frame, colors):
    """TS SHP format 0/1/2/3, bounded per-row zero-run decoding."""
    if not isinstance(raw, (bytes, bytearray)):
        raw = bytes(raw)
    _, width, height, count = struct.unpack_from('<4H', raw)
    # Some custom sprites use long, narrow canvases with large transparent
    # margins. Bound the allocation by area, retaining the original maximum
    # pixel budget without rejecting a valid individual dimension over 2048.
    if not 0 <= frame < count or width*height > 2048*2048:
        raise ValueError('SHP frame invalid')
    # Compression is one byte followed by three reserved bytes, which are
    # nonzero in some original game files (e.g. gglite.shp and city06.shp).
    x, y, w, h, mode, _, _, pos = struct.unpack_from('<4HB3xIII', raw, 8+24*frame)
    im = Image.new('RGBA', (width, height))
    if not w or not h or not pos:
        return im
    if mode not in (0, 1, 2, 3):
        raise ValueError('SHP compression invalid')
    if x+w > width or y+h > height:
        raise ValueError('SHP bounds invalid')
    if mode in (0, 1):
        indices = raw[pos:pos+w*h]
        if len(indices) != w*h:
            raise ValueError('SHP row invalid')
    else:
        indices = bytearray(w*h)
        for row in range(h):
            length, = struct.unpack_from('<H', raw, pos)
            end = pos+length
            pos += 2
            if end < pos or end > len(raw):
                raise ValueError('SHP row invalid')
            start = row*w
            if mode == 2:
                if end-pos < w or any(raw[pos+w:end]):
                    raise ValueError('SHP row invalid')
                indices[start:start+w] = raw[pos:pos+w]
                pos = end
                continue
            # Copy literal spans directly. Zero runs are already zero in the
            # output and may legitimately pad the row beyond its cropped width.
            written = 0
            while pos < end:
                zero = raw.find(b'\x00', pos, end)
                stop = end if zero < 0 else zero
                count = stop-pos
                if count:
                    if written+count > w:
                        raise ValueError('SHP row invalid')
                    indices[start+written:start+written+count] = raw[pos:stop]
                    written += count
                pos = stop
                if pos < end:
                    if pos+1 >= end:
                        raise ValueError('SHP row invalid')
                    written += raw[pos+1]
                    pos += 2
            if written < w:
                raise ValueError('SHP row invalid')
    sprite = indexed_rgba((w, h), indices, colors)
    im.paste(sprite, (x, y))
    return im


SHADOW_ALPHA = 128  # WAE ObjectRenderer.DrawShadow: Color(255,255,255,128).


def palette(raw):
    return [tuple((v << 2) | (v >> 4) for v in raw[i:i+3]) for i in range(0, 768, 3)]


def scenery_origin(image, y_offset):
    # The game centers the full SHP canvas at integer pixels before cropping.
    return -(image.width // 2), y_offset - image.height // 2


def sprite_spec(kind, overlay, frame, res, theater):
    from realmap_format import yes, ini_integer
    cfg = theater['effectiveRules'].get(kind, {})
    image = cfg.get('IMAGE', kind).upper()
    art = res.art.get(image, {})
    name = art.get('IMAGE', image).lower()
    ext, stem = theater['ext'], theater['stem']
    is_theater = yes(art.get('THEATER', 'no')) or kind in ('BRIDGE1', 'BRIDGE2', 'BRIDGEB1', 'BRIDGEB2')
    filename = name+('.'+ext if is_theater else '.shp')
    mixes = [stem+'md.mix', stem+'.mix', ext+'.mix', *theater['tilemix'], 'conqmd.mix', 'conquer.mix', 'genermd.mix', 'generic.mix']
    if yes(art.get('NEWTHEATER', 'no')):
        letter = theater.get('newTheaterChar') or dict(TEMPERATE='t', SNOW='a', URBAN='u', NEWURBAN='n', DESERT='d', LUNAR='l')[theater['name']]
        # A/T in the second position is a theater placeholder, not an arbitrary
        # letter to replace. Ares permits custom faction prefixes too. Otherwise
        # the editor first tries the unchanged image (e.g. non-theater wall art).
        placeholder = len(name) >= 2 and name[0].isascii() and name[0].isalpha() and name[1] in 'at'
        current = name[:1]+letter+name[2:]+'.shp' if placeholder else filename
        generic = name[:1]+'g'+name[2:]+'.shp' if len(name) >= 2 else filename
        # Preserve the original-name fallback when both variants are absent.
        names = list(dict.fromkeys([current, generic, filename]))
        for filename in names:
            try:
                raw = res.get(mixes, filename)
                break
            except ValueError:
                pass
        else:
            raise ValueError('缺少贴图 '+kind+'：'+', '.join(names))
    else:
        raw = res.get(mixes, filename)
    palname = 'iso'+ext+'.pal'
    offset = 0
    if overlay:
        if kind in ('BRIDGE1', 'BRIDGE2', 'BRIDGEB1', 'BRIDGEB2'):
            offset -= 31 if 9 <= frame <= 17 else 16
        if yes(cfg.get('WALL', 'no')) or yes(cfg.get('ISVEINHOLEMONSTER', 'no')):
            palname = 'unit'+ext+'.pal'
        elif yes(cfg.get('TIBERIUM', 'no')) or yes(cfg.get('ISVEINS', 'no')):
            palname = stem+'.pal'
        if any(yes(cfg.get(k, 'no')) for k in ('TIBERIUM', 'WALL', 'ISVEINS', 'CRATE')):
            offset -= 12
        if cfg.get('LAND', '').upper() == 'TIBERIUM':
            offset -= 1
        if yes(cfg.get('ISVEINS', 'no')):
            offset -= 1
    elif yes(cfg.get('SPAWNSTIBERIUM', 'no')):
        palname = 'unit'+ext+'.pal'
        offset = -15
    else:
        offset = ini_integer(cfg.get('YDRAWFUDGE', '0'))
    palname = theater.get('palettes', {}).get({'iso'+ext+'.pal':'iso','unit'+ext+'.pal':'unit',stem+'.pal':'overlay'}.get(palname), palname)
    if art.get('PALETTE'):
        palname = art['PALETTE'].lower().replace('~~~', ext)
        if not palname.endswith('.pal'):
            palname += ext+'.pal'
    colors = palette(res.get(['cachemd.mix', 'cache.mix'], palname))
    return raw, colors, offset, dict(file=filename, frame=frame, palette=palname, yOffset=offset)


def casts_shadow(cfg, art, default=True):
    """Explicit switches take precedence over the drawable category's default."""
    from realmap_format import yes
    return (yes(art.get('SHADOW', 'yes' if default else 'no'))
            and not yes(cfg.get('NOSHADOW', 'no'))
            and not yes(art.get('NOSHADOW', 'no')))


def shadow_frame(raw, frame, cfg, art, *, paired=False, default_shadow=True):
    """Decode paired SHP coverage independently of its palette colours.

    Actors have a paired-frame contract. Unclassified sprites (e.g. walls
    containing only connection frames) retain the index-1 probe unless art
    explicitly declares Shadow=yes. Animations opt out by default.
    """
    import numpy as np
    from realmap_format import yes
    if yes(cfg.get('NOSHADOW', 'no')) or yes(art.get('NOSHADOW', 'no')):
        return None, dict(shadowFrame=None, shadowStatus='NoShadow')
    if not casts_shadow(cfg, art, default_shadow):
        return None, dict(shadowFrame=None, shadowStatus='Shadow=no' if 'SHADOW' in art else 'shadow disabled by category')
    count = struct.unpack_from('<4H', raw)[3]
    if count < 2 or count % 2 or not 0 <= frame < count//2:
        return None, dict(shadowFrame=None, shadowStatus='no paired shadow')
    index = count//2+frame
    try:
        im = shp_frame(raw, index, [(v, v, v) for v in range(256)])
    except (ValueError, IndexError, struct.error) as error:
        # A broken optional mask must not hide a successfully decoded body.
        return None, dict(shadowFrame=index, shadowStatus='invalid shadow frame', shadowError=str(error))
    pixels = np.asarray(im)
    nonzero = pixels[:, :, 3] != 0
    if not nonzero.any():
        return None, dict(shadowFrame=index, shadowStatus='empty')
    # Nonzero indices are coverage, not RGB. Probe only unknown layouts.
    if not paired and not yes(art.get('SHADOW', 'no')) and np.any(pixels[:, :, 0][nonzero] != 1):
        return None, dict(shadowFrame=index, shadowStatus='not a shadow mask')
    mask = im.getchannel('A').point(lambda value: SHADOW_ALPHA if value else 0)
    return mask, dict(shadowFrame=index, shadowStatus='original SHP', shadowAlpha=SHADOW_ALPHA,
                      shadowPixels=int(nonzero.sum()), shadowBounds=list(mask.getbbox()))

"""Map-declared shipyard technology bans; advisory, never a placement mask."""
import re
from realmap_format import yes


def integer(value):
    text=str(value).strip()
    if re.fullmatch(r'[+-]?\d+',text):return int(text)
    if re.fullmatch(r'\$[0-9a-f]+',text,re.I):return int(text[1:],16)
    if re.fullmatch(r'[0-9a-f]+h',text,re.I):return int(text[:-1],16)
    return None


def inspect(map_ini,rules):
    kinds=[]
    registered=rules.get('BUILDINGTYPES',{})
    for kind in dict.fromkeys(registered.values() if registered else ('GAYARD','NAYARD','YAYARD')):
        kind=kind.upper();cfg=rules.get(kind)
        if not cfg:continue
        if kind in ('GAYARD','NAYARD','YAYARD') or (yes(cfg.get('NAVAL','no')) and cfg.get('FACTORY','').upper()=='UNITTYPE' and yes(cfg.get('WATERBOUND','no'))):kinds.append(kind)
    blocked=[];unknown=[]
    for kind in kinds:
        declaration=map_ini.get(kind,{})
        if 'TECHLEVEL' not in declaration:continue
        raw=declaration['TECHLEVEL'];value=integer(raw)
        if value is None:unknown.append(dict(type=kind,code=f'[{kind}] TechLevel={raw}'))
        elif value<0 or value>10:blocked.append(dict(type=kind,code=f'[{kind}] TechLevel={raw}'))
    return dict(checked=True,types=kinds,blocked=blocked,unknown=unknown,allDisabled=bool(kinds) and len(blocked)==len(kinds))

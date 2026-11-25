"""Advisory crate declarations; never changes the conditional placement model."""
from realmap_format import ini_integer, yes


def inspect(map_ini, rules):
    reasons = []
    declared = map_ini.get('MULTIPLAYERDIALOGSETTINGS', {}).get('CRATES')
    if declared is not None and not yes(declared):
        reasons.append('[MultiplayerDialogSettings] Crates='+declared)
    limits = rules.get('CRATERULES', {})
    if 'CRATEMAXIMUM' in limits and ini_integer(limits['CRATEMAXIMUM']) <= 0:
        reasons.append('[CrateRules] CrateMaximum='+limits['CRATEMAXIMUM'])
    actions, malformed = [], []
    for key, value in map_ini.get('ACTIONS', {}).items():
        fields = [s.strip() for s in value.split(',')]
        count = max(0, ini_integer(fields[0]))
        if len(fields) != 1+count*8:
            malformed.append(key)
        for index in range(min(count, (len(fields)-1)//8)):
            action = fields[1+index*8:9+index*8]
            if ini_integer(action[0]) == 108:
                triggers = [key] if key in map_ini.get('TRIGGERS', {}) else []
                actions.append(dict(id=key, index=index, triggers=triggers, parameters=action[1:]))
    powerups = rules.get('POWERUPS', {})
    zero_weights = bool(powerups) and all(ini_integer(v.split(',')[0]) == 0 for v in powerups.values())
    return dict(disabled=bool(reasons), reasons=reasons, triggerCrates=actions,
                malformedActions=malformed, zeroRewardWeights=zero_weights)


def messages(info):
    result = []
    if info['disabled']:
        result.append('地图声明禁用或限制自然刷箱：'+'；'.join(info['reasons'])+'。仍计算落点概率。')
        result.append('检测到触发生成箱子的动作；是否执行取决于触发条件。' if info['triggerCrates']
                      else '未检测到触发生成箱子的动作。')
        if info['malformedActions']:
            result.append('部分触发动作格式无法完整读取，可能遗漏生成箱子的动作。')
    if info['zeroRewardWeights']:
        result.append('箱子奖励权重全部为 0；这不会禁用落箱，奖励抽取设置无效。')
    return result


def annotate(metadata, map_ini, rules):
    metadata['crateGeneration'] = info = inspect(map_ini, rules)
    metadata['crateGenerationNotices'] = messages(info)

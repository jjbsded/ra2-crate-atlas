"""Crate declarations are advisory, and agree in Python and browser workers."""
import json
import subprocess
import unittest
from pathlib import Path
import hashlib
import zipfile
from crate_generation import inspect, messages


class CrateGenerationChecks(unittest.TestCase):
    def test_zero_rewards_preserve_full_and_toy_placement(self):
        from official_maps import catalog, DATA
        from realmap_format import ini
        from realmap_parser import parse_map
        from realmap import compute_analysis
        source=next(e for e in catalog()['maps'] if e['name']=='城市突击战' and e['mode']=='standard')['variants']['yr']
        with zipfile.ZipFile(DATA/'maps.zip') as archive:raw=archive.read(source['path'])
        folder=Path('output/official-catalog-v2-qa/reward-weights');folder.mkdir(parents=True,exist_ok=True)
        cells,_,theater,_,meta=parse_map(raw,folder,'yr')
        content=ini(raw);content['POWERUPS']={k:'0,'+v.split(',',1)[1] for k,v in theater['effectiveRules']['POWERUPS'].items()}
        altered='\n'.join('['+s+']\n'+'\n'.join(k+'='+v for k,v in values.items()) for s,values in content.items()).encode('utf8')
        paths=[];signatures=[]
        for name,data in [('original',raw),('zero',altered)]:
            work=folder/name;work.mkdir(exist_ok=True);path=work/'source.map';path.write_bytes(data);paths.append(str(path.resolve()))
            cells,_,theater,_,meta=parse_map(data,work,'yr')
            computed=compute_analysis(cells,work,meta,theater,lambda *_:None);e=computed['probability']['exact']
            value=[[c['x'],c['y'],c['terms']] for c in cells.values()]
            value=[value,e['denominator'],e['failureNumerator'],e['ghostNumerator'],e['exhaustedNumerator'],[[c['n'],c['r'],c['numerator']] for c in e['coefficients']]]
            signatures.append(hashlib.sha256(json.dumps(value,separators=(',',':')).encode()).hexdigest())
        self.assertEqual(*signatures)
        # Independently decode both byte streams and solve with the Toy engine.
        script="""const fs=require('fs'),zlib=require('zlib'),crypto=require('crypto'),{analyze}=require('./toy-live/analyze.js');
const latest=require('./output/latest-release.json'),stock=JSON.parse(zlib.gunzipSync(fs.readFileSync('output/'+latest.toy+'/live/stock-yr.json.gz')));
(async()=>{const out=[];for(const path of JSON.parse(process.argv[1])){const d=(await analyze(new Uint8Array(fs.readFileSync(path)),stock,{version:'yr',minerals:true,filename:'reward-test.map'})).report,e=d.probability.exact;const value=[d.cells.map(c=>[c.x,c.y,c.terms]),e.denominator,e.failureNumerator,e.ghostNumerator,e.exhaustedNumerator,e.coefficients.map(c=>[c.n,c.r,c.numerator])];out.push(crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'));}console.log(JSON.stringify(out));})().catch(e=>{console.error(e);process.exitCode=1});"""
        toy=json.loads(subprocess.check_output(['node','-e',script,json.dumps(paths)]))
        self.assertEqual(signatures,toy)

    def test_declarations_triggers_and_browser_parity(self):
        cases=[({},{}),
            ({'MULTIPLAYERDIALOGSETTINGS':{'CRATES':'no'}},{}),
            ({},{'CRATERULES':{'CRATEMAXIMUM':'0'}}),
            ({},{'CRATERULES':{'CRATEMINIMUM':'0','CRATEMAXIMUM':'255'}}),
            ({'MULTIPLAYERDIALOGSETTINGS':{'CRATES':'no'},'TRIGGERS':{'A':'Neutral,<none>,crate,0,1,1,1,0'},
              'ACTIONS':{'A':'2,108,0,0,0,0,0,0,A,11,4,0,0,0,0,0,A'}},{}),
            ({'ACTIONS':{'A':'2,108,0,0,0,0,0,0,A'}},{'POWERUPS':{'MONEY':'0,MONEY,yes,2000','UNIT':'0,<none>,no'}}),
            ({'ACTIONS':{'B':'999999999999999,108'}},{'POWERUPS':{'MONEY':'20,MONEY,yes,2000'}})]
        expected=[inspect(*c) for c in cases]
        code="const m=require('./crate-generation.js');let b='';process.stdin.on('data',s=>b+=s);process.stdin.on('end',()=>console.log(JSON.stringify(JSON.parse(b).map(a=>m.inspect(...a)))));"
        actual=json.loads(subprocess.check_output(['node','-e',code],input=json.dumps(cases).encode()))
        self.assertEqual(expected,actual)
        self.assertFalse(expected[3]['disabled'],'minimum=0 alone is not a crate ban')
        self.assertEqual(expected[4]['triggerCrates'][0]['triggers'],['A'])
        self.assertEqual(expected[5]['malformedActions'],['A'])
        self.assertFalse(expected[5]['disabled'],'zero reward weights do not disable spawning')
        self.assertTrue(expected[5]['zeroRewardWeights'])
        self.assertFalse(messages(expected[1]))
        self.assertTrue(messages(expected[2]))


if __name__=='__main__':unittest.main()

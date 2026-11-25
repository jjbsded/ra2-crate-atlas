"""Map-only shipyard bans agree in Python and browser-local analysis."""
from pathlib import Path
from copy import deepcopy
import json
import subprocess
import unittest
from shipyard_rules import inspect


class Shipyards(unittest.TestCase):
    def test_map_declarations_and_javascript_parity(self):
        rules={'BUILDINGTYPES':{'0':'GAYARD','1':'NAYARD','2':'YAYARD'},
               **{k:{'TECHLEVEL':'4'} for k in ('GAYARD','NAYARD','YAYARD')}}
        fixtures=[{}, {'GAYARD':{'TECHLEVEL':'-1'}},
                  {k:{'TECHLEVEL':v} for k,v in zip(('GAYARD','NAYARD','YAYARD'),('-1','12','11'))},
                  {'GAYARD':{'AIBUILDTHIS':'no'}}, {'GAYARD':{'TECHLEVEL':'10'}},
                  {'GAYARD':{'TECHLEVEL':'$B'}}, {'GAYARD':{'TECHLEVEL':'Bh'}},
                  {'GAYARD':{'TECHLEVEL':'unknown'}}]
        expected=[inspect(m,rules) for m in fixtures]
        self.assertFalse(expected[0]['blocked']);self.assertEqual(len(expected[1]['blocked']),1)
        self.assertTrue(expected[2]['allDisabled']);self.assertFalse(expected[3]['blocked'])
        self.assertFalse(expected[4]['blocked']);self.assertTrue(expected[-1]['unknown'])
        code="const S=require('./shipyard-rules.js');let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{const d=JSON.parse(s);process.stdout.write(JSON.stringify(d.maps.map(m=>S.inspect(m,d.rules))));});"
        actual=subprocess.run(['node','-e',code],cwd=Path(__file__).resolve().parent,input=json.dumps(dict(rules=rules,maps=fixtures)),text=True,capture_output=True,check=True)
        self.assertEqual(json.loads(actual.stdout),expected)
        vanilla=deepcopy(rules);vanilla['GAYARD']['TECHLEVEL']='-1'
        self.assertFalse(inspect({},vanilla)['blocked'],'A global resource ban is not a map declaration')
        ra2=deepcopy(rules);ra2['BUILDINGTYPES'].pop('2')
        self.assertFalse(inspect({'YAYARD':{'TECHLEVEL':'11'}},ra2)['blocked'],'An unregistered YR building is not an RA2 factory')


if __name__=='__main__':unittest.main()

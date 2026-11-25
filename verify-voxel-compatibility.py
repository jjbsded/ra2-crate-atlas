"""Extra HVA editor sections remain safe, ordinal, and frame-bound checked."""
import importlib.util
from pathlib import Path
import struct,unittest
import numpy as np
from realmap_voxel_shadow import footprint
spec=importlib.util.spec_from_file_location('lighting_checks',Path(__file__).with_name('verify-voxel-lighting.py'));helpers=importlib.util.module_from_spec(spec);spec.loader.exec_module(helpers)

def hva(sections=1,frames=1):
    matrices=[]
    for frame in range(frames):
        for section in range(sections):matrices.append(struct.pack('<12f',1,0,0,section*200,0,1,0,frame*200,0,0,1,0))
    return bytes(16)+struct.pack('<2I',frames,sections)+b''.join(b'dummy'.ljust(16,b'\0') for _ in range(sections))+b''.join(matrices)

class CompatibilityChecks(unittest.TestCase):
    def test_extra_sections_keep_first_ordinal_matrix(self):
        raw=helpers.voxel();a=footprint(raw,hva(),24);b=footprint(raw,hva(3,2),24)
        self.assertEqual(a[1:],b[1:]);self.assertEqual(a[0].tobytes(),b[0].tobytes())
    def test_truncated_later_frames_are_not_accepted(self):
        raw=helpers.voxel()
        for data in (hva(3,2)[:-1],hva(3,2)[:24+3*16+3*48],hva()[:23]):
            with self.assertRaises(ValueError):footprint(raw,data,24)
    def test_invalid_counts_and_transforms_remain_errors(self):
        raw=helpers.voxel()
        for frames,sections in ((0,1),(1,0),(1,513)):
            data=bytearray(hva());struct.pack_into('<2I',data,16,frames,sections)
            with self.assertRaises(ValueError):footprint(raw,bytes(data),24)
        data=bytearray(hva(3));struct.pack_into('<f',data,24+3*16,float('nan'))
        with self.assertRaises(ValueError):footprint(raw,bytes(data),24)
    def test_disabled_and_outside_shadow_indices_are_preserved(self):
        raw=helpers.voxel()
        self.assertEqual(footprint(raw,b'',24,section=None),(None,0,0))
        self.assertEqual(footprint(raw,hva(3),24,section=1),(None,0,0))

if __name__=='__main__':unittest.main()

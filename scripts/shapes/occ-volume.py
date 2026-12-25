"""T8, the independent answer: the volume of every solid in a STEP file by Open CASCADE (cadquery-ocp from PyPI, in its own
virtual environment outside the repository). It shares no code with lib/shapes.

    /home/user/data/t8-shapes/ocp-venv/bin/python -I scripts/shapes/occ-volume.py part.step [more.step ...]

One line a file: name, solids as placed, total mm3, then each solid's mm3. Lengths are read in the file's own unit and
turned to millimetres by the library."""
import os
import sys

from OCP.BRepGProp import BRepGProp
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer


def volumes(path):
    r = STEPControl_Reader()
    if r.ReadFile(path) != IFSelect_RetDone:
        raise SystemExit(f'{path}: not read')
    r.TransferRoots()
    out = []
    e = TopExp_Explorer(r.OneShape(), TopAbs_SOLID)
    while e.More():
        g = GProp_GProps()
        # The error asked of the library's own sums: a millionth.
        BRepGProp.VolumeProperties_s(e.Current(), g, 1e-6, False, False)
        out.append(abs(g.Mass()))
        e.Next()
    return out


if __name__ == '__main__':
    for path in sys.argv[1:]:
        v = volumes(path)
        with os.fdopen(os.dup(1), 'w') as f:
            f.write('\t'.join(['#', os.path.basename(path), str(len(v)), f'{sum(v):.3f}', ' '.join(f'{x:.3f}' for x in v)]) + '\n')

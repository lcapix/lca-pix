"""T8: writes the simple shapes of paper.py as STEP files, with OpenCascade (PyPI cadquery-ocp), and measures each a second way.

Made for tests. Each file's header says so. Shares no code with the app. Run in a virtual environment outside the repository:
  python make-simple.py <out folder>
"""
import sys
from math import pi, atan
from pathlib import Path
from OCP.gp import gp_Pnt, gp_Dir, gp_Ax1, gp_Ax2, gp_Pln, gp_Trsf, gp_Vec
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder, BRepPrimAPI_MakeCone, BRepPrimAPI_MakeTorus, BRepPrimAPI_MakeSphere, BRepPrimAPI_MakePrism, BRepPrimAPI_MakeRevol, BRepPrimAPI_MakeHalfSpace
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeWire, BRepBuilderAPI_MakeFace, BRepBuilderAPI_NurbsConvert, BRepBuilderAPI_Transform
from OCP.BRepFilletAPI import BRepFilletAPI_MakeFillet
from OCP.BRep import BRep_Builder
from OCP.TopoDS import TopoDS_Compound, TopoDS_Shell, TopoDS
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_SOLID
from OCP.TopLoc import TopLoc_Location
from OCP.Geom import Geom_BezierCurve
from OCP.collections import Array1_gp_Pnt as TColgp_Array1OfPnt
from OCP.GProp import GProp_GProps
from OCP.BRepGProp import BRepGProp
from OCP.STEPControl import STEPControl_Writer, STEPControl_AsIs
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.Interface import Interface_Static
from OCP.IFSelect import IFSelect_RetDone
from OCP.TDocStd import TDocStd_Document
from OCP.TCollection import TCollection_ExtendedString
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.TDataStd import TDataStd_Name

SAID = 'SIMULATED. Made for a test of LCAPIX, not a real part (scripts/shapes/make-simple.py)'


def bezier(*pts):
    a = TColgp_Array1OfPnt(1, len(pts))
    for i, p in enumerate(pts, 1):
        a.SetValue(i, gp_Pnt(*p))
    return BRepBuilderAPI_MakeEdge(Geom_BezierCurve(a)).Edge()


def line(a, b):
    return BRepBuilderAPI_MakeEdge(gp_Pnt(*a), gp_Pnt(*b)).Edge()


def face(*edges):
    w = BRepBuilderAPI_MakeWire()
    for e in edges:
        w.Add(e)
    return BRepBuilderAPI_MakeFace(w.Wire()).Face()


def box(x, y, z, at=(0, 0, 0)):
    return BRepPrimAPI_MakeBox(gp_Pnt(*at), x, y, z).Shape()


def cyl(r, h, at=(0, 0, 0), d=(0, 0, 1)):
    return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(*at), gp_Dir(*d)), r, h).Shape()


def cut(a, b):
    return BRepAlgoAPI_Cut(a, b).Shape()



def shapes():
    yield 'block-mm', box(40, 30, 10, (3, -7, 100)), 'AP203', 'MM'
    yield 'tube-mm', cut(cyl(10, 50), cyl(8, 50)), 'AP214IS', 'MM'
    yield 'cone-mm', BRepPrimAPI_MakeCone(gp_Ax2(gp_Pnt(5, 5, 5), gp_Dir(1, 1, 1)), 10, 4, 15).Shape(), 'AP242DIS', 'MM'
    yield 'full-cone-mm', BRepPrimAPI_MakeCone(10, 0, 24).Shape(), 'AP203', 'MM'
    yield 'torus-mm', BRepPrimAPI_MakeTorus(20, 5).Shape(), 'AP214IS', 'MM'
    yield 'sphere-mm', BRepPrimAPI_MakeSphere(10).Shape(), 'AP242DIS', 'MM'
    drilled = cut(box(60, 40, 10), cyl(6, 10, (20, 20, 0)))
    yield 'drilled-block-mm', drilled, 'AP203', 'MM'
    i = 25.4
    yield 'drilled-block-inch', cut(box(2 * i, 1.5 * i, .5 * i), cyl(.25 * i, .5 * i, (i, .75 * i, 0))), 'AP214IS', 'INCH'
    yield 'drilled-block-metre', drilled, 'AP214IS', 'M'
    pl = gp_Pln(gp_Pnt(0, 0, 20), gp_Dir(-.5, 0, 1))
    half = BRepPrimAPI_MakeHalfSpace(BRepBuilderAPI_MakeFace(pl).Face(), gp_Pnt(0, 0, 100)).Solid()
    yield 'slant-cylinder-mm', cut(cyl(10, 40), half), 'AP203', 'MM'
    yield 'cross-drilled-cube-mm', cut(cut(box(30, 30, 30), cyl(5, 30, (15, 15, 0))), cyl(5, 30, (0, 15, 15), (1, 0, 0))), 'AP214IS', 'MM'
    prof = face(bezier((0, 0, 0), (15, 0, 24), (30, 0, 0)), line((30, 0, 0), (0, 0, 0)))
    yield 'parabola-bar-mm', BRepPrimAPI_MakePrism(prof, gp_Vec(0, 10, 0)).Shape(), 'AP214IS', 'MM'
    # z = 16 (1 - r^2 / 100), from the top on the axis to the rim: the control point is where the two tangents meet.
    half_prof = face(bezier((0, 0, 16), (5, 0, 16), (10, 0, 0)), line((10, 0, 0), (0, 0, 0)), line((0, 0, 0), (0, 0, 16)))
    yield 'paraboloid-mm', BRepPrimAPI_MakeRevol(half_prof, gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1))).Shape(), 'AP242DIS', 'MM'
    yield 'tube-as-spline-mm', BRepBuilderAPI_NurbsConvert(cut(cyl(10, 50), cyl(8, 50))).Shape(), 'AP214IS', 'MM'
    yield 'sphere-as-spline-mm', BRepBuilderAPI_NurbsConvert(BRepPrimAPI_MakeSphere(10).Shape()).Shape(), 'AP203', 'MM'
    yield 'hollow-ball-mm', cut(BRepPrimAPI_MakeSphere(10).Shape(), BRepPrimAPI_MakeSphere(6).Shape()), 'AP214IS', 'MM'
    yield 'ball-corner-mm', BRepPrimAPI_MakeSphere(10, 0, pi / 2, pi / 2).Shape(), 'AP203', 'MM'
    b = box(40, 30, 20)
    f = BRepFilletAPI_MakeFillet(b)
    e = TopExp_Explorer(b, TopAbs_EDGE)
    seen = []
    while e.More():
        if not any(e.Current().IsSame(s) for s in seen):
            seen.append(e.Current())
            f.Add(4, TopoDS.Edge(e.Current()))
        e.Next()
    yield 'rounded-block-mm', f.Shape(), 'AP242DIS', 'MM'


def volume(s):
    g = GProp_GProps()
    BRepGProp.VolumeProperties_s(s, g, 1e-9, False, False)
    return g.Mass()



def stamp(path, name):
    """The file says inside itself what it is; its lines are otherwise as OpenCascade wrote them."""
    t = path.read_text()
    a = t.index('FILE_DESCRIPTION(')
    b = t.index(');', a) + 1
    t = t[:a] + f"FILE_DESCRIPTION(('{SAID}'),'2;1')" + t[b:]
    a = t.index('FILE_NAME(')
    b = t.index(');', a) + 1
    t = t[:a] + f"FILE_NAME('{name}','2026-12-25T00:00:00',(''),(''),'Open CASCADE','','')" + t[b:]
    path.write_text(t)


def save(shape, path, schema, unit):
    Interface_Static.SetCVal_s('write.step.schema', schema)
    Interface_Static.SetCVal_s('write.step.unit', unit)
    Interface_Static.SetIVal_s('write.surfacecurve.mode', 0)
    w = STEPControl_Writer()
    w.Transfer(shape, STEPControl_AsIs)
    assert w.Write(str(path)) == IFSelect_RetDone
    stamp(path, path.stem)


def assembly(path):
    """A plate and three copies of one pin, each placed and turned: four bodies, two of them drawn."""
    Interface_Static.SetCVal_s('write.step.schema', 'AP214IS')
    Interface_Static.SetCVal_s('write.step.unit', 'MM')
    doc = TDocStd_Document(TCollection_ExtendedString('t'))
    st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    plate = st.AddShape(box(60, 40, 10), False)
    pin = st.AddShape(cyl(3, 20), False)
    TDataStd_Name.Set_s(plate, TCollection_ExtendedString('Plate'))
    TDataStd_Name.Set_s(pin, TCollection_ExtendedString('Pin'))
    top = st.NewShape()
    TDataStd_Name.Set_s(top, TCollection_ExtendedString('Plate and pins'))
    st.AddComponent(top, plate, TopLoc_Location())
    for k, (x, turn) in enumerate([(10, 0), (30, pi / 2), (50, pi / 3)]):
        t = gp_Trsf()
        t.SetRotation(gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0)), turn)
        m = gp_Trsf()
        m.SetTranslation(gp_Vec(x, 20, 40))
        st.AddComponent(top, pin, TopLoc_Location(m.Multiplied(t)))
    st.UpdateAssemblies()
    w = STEPCAFControl_Writer()
    w.Transfer(doc, STEPControl_AsIs)
    assert w.Write(str(path)) == IFSelect_RetDone
    stamp(path, path.stem)
    return volume(box(60, 40, 10)) + 3 * volume(cyl(3, 20))


def faces_only(path):
    b = BRep_Builder()
    sh = TopoDS_Shell()
    b.MakeShell(sh)
    e = TopExp_Explorer(box(40, 30, 10), TopAbs_FACE)
    n = 0
    while e.More():
        if n < 5:
            b.Add(sh, e.Current())
        n += 1
        e.Next()
    save(sh, path, 'AP203', 'MM')


if __name__ == '__main__':
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for name, s, schema, unit in shapes():
        save(s, out / f'{name}.step', schema, unit)
        print(f'{name}\t{volume(s):.6f}')
    print(f"plate-and-pins-mm\t{assembly(out / 'plate-and-pins-mm.step'):.6f}")
    faces_only(out / 'faces-only-mm.step')
    print('faces-only-mm\tnone')

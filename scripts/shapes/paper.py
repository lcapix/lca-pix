"""T8: volumes of simple shapes worked on paper. No CAD library and no app code: only the formulas a person would write.

Usage: python3 scripts/shapes/paper.py            prints the table
Each line: the file, the sum in words, the volume in cubic millimetres, and how many bodies it holds.
"""
from math import pi

INCH3 = 25.4 ** 3
ROWS = [
    ('block-mm', '40 x 30 x 10', 40 * 30 * 10, 1),
    ('tube-mm', 'pi/4 x (20^2 - 16^2) x 50', pi / 4 * (20**2 - 16**2) * 50, 1),
    ('cone-mm', 'pi x 15 / 3 x (10^2 + 10 x 4 + 4^2)', pi * 15 / 3 * (100 + 40 + 16), 1),
    ('full-cone-mm', 'pi x 10^2 x 24 / 3, down to its point', pi * 100 * 24 / 3, 1),
    ('torus-mm', '2 x pi^2 x 20 x 5^2', 2 * pi**2 * 20 * 25, 1),
    ('sphere-mm', '4/3 x pi x 10^3', 4 / 3 * pi * 1000, 1),
    ('drilled-block-mm', '60 x 40 x 10 less pi x 6^2 x 10', 60 * 40 * 10 - pi * 36 * 10, 1),
    ('drilled-block-inch', '(2 x 1.5 x 0.5 less pi x 0.25^2 x 0.5) cubic inches x 25.4^3', (2 * 1.5 * 0.5 - pi * 0.25**2 * 0.5) * INCH3, 1),
    ('drilled-block-metre', 'the block in mm, written in metres', 60 * 40 * 10 - pi * 36 * 10, 1),
    ('slant-cylinder-mm', 'pi x 10^2 x 20, its top cut at a slant through the middle at 20', pi * 100 * 20, 1),
    ('cross-drilled-cube-mm', '30^3 less two holes pi x 5^2 x 30, plus their shared 16/3 x 5^3', 30**3 - 2 * pi * 25 * 30 + 16 / 3 * 125, 1),
    ('parabola-bar-mm', '2/3 x 30 x 12 x 10, a bar with a parabola for a top', 2 / 3 * 30 * 12 * 10, 1),
    ('paraboloid-mm', '1/2 x pi x 10^2 x 16, a parabola turned round its axis', pi * 100 * 16 / 2, 1),
    ('tube-as-spline-mm', 'the tube, every face written as a rational B-spline', pi / 4 * (20**2 - 16**2) * 50, 1),
    ('sphere-as-spline-mm', 'the sphere, written as a rational B-spline', 4 / 3 * pi * 1000, 1),
    ('hollow-ball-mm', '4/3 x pi x (10^3 - 6^3), a ball with an empty ball inside', 4 / 3 * pi * (1000 - 216), 1),
    ('ball-corner-mm', 'one eighth of a ball: 4/3 x pi x 10^3 / 8', 4 / 3 * pi * 1000 / 8, 1),
    ('rounded-block-mm', '40 x 30 x 20 with every edge rounded at 4: 32x22x12 + 2x4x(32x22+22x12+12x32) + pi x 4^2 x (32+22+12) + 4/3 x pi x 4^3',
     32 * 22 * 12 + 2 * 4 * (32 * 22 + 22 * 12 + 12 * 32) + pi * 16 * (32 + 22 + 12) + 4 / 3 * pi * 64, 1),
    ('plate-and-pins-mm', 'a plate 60 x 40 x 10, and three pins pi x 3^2 x 20 placed and turned', 60 * 40 * 10 + 3 * pi * 9 * 20, 4),
    ('faces-only-mm', 'a block drawn as faces with one missing: it has no volume', None, 0),
]

if __name__ == '__main__':
    for name, sum_, v, n in ROWS:
        print(f"{name}\t{'none' if v is None else f'{v:.6f}'}\t{n}\t{sum_}")

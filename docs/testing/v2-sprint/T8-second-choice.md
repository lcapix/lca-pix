# T8: the second issuer, chosen and sealed

Written on 2026-12-25, before the app opened any of these files. One run by clicks follows; its result goes in T8.md as it comes out.

## Who, and why these parts

Open Dynamic Robot Initiative (New York University and the Max Planck Society), `open_robot_actuator_hardware` on GitHub, BSD
3-Clause, commit `66af1522b4fba0ec4a1d7790e66f5e4652208d30`. The rule: every single part for which that repository holds both a STEP
file of its own and a weight of its own. That gives exactly five. Left out by the rule: the motor (many materials, one weight)
and the whole biped (one file, many materials).

| Place | Part (STEP file under `mechanics/`) | Weight they publish | Material they publish | Taken as | g/cm³ | Density from |
|---|---|---|---|---|---|---|
| 1 | `actuator_module_v1/step_files/transmission_pulley_at3_t10_center.STEP` | 2.1 g | aluminum; their cutter is for 7075 | aluminum 7075 | 2.81 | PNNL-15870 Rev. 2 |
| 2 | `actuator_module_v1/step_files/transmission_pulley_at3_t10_motor.STEP` | 0.6 g | the same | aluminum 7075 | 2.81 | PNNL-15870 Rev. 2 |
| 3 | `foot_contact_switch_v1/step_files/foot_structure.STEP` | 3.4 g | Accura Extreme Gray, printed | typed by the person | 1.19 | 3D Systems, Accura Xtreme datasheet, solid at 25 °C |
| 4 | `foot_contact_switch_v1/step_files/lower_leg_structure_base.STEP` | 18 g | "FDM or SLS printer"; their FDM material is PC-ABS | typed by the person | 1.10 | Stratasys, FDM PC-ABS datasheet, 23 °C |
| 5 | `foot_contact_switch_v1/step_files/lower_leg_structure_fork.STEP` | 5 g | the same | typed by the person | 1.10 | the same |

The two datasheets could not be opened from this machine (their sites are outside its network), so both figures are as a web
search quotes them.

## What to expect, said before the run

- The published weights are light and rounded: 0.6 g to a tenth is itself 8% wide either way, 5 g to a gram is 10%.
- They say they print the lower legs with a "sparse double dense" setting, which leaves the inside partly empty. A drawing shows a
  solid part, so parts 4 and 5 may come out heavier than published. That would be a true limit of a weight from a drawing.
- What the app must match is the hand answer (Open CASCADE's volume x the density above). What the maker publishes is shown
  beside it, within 5% or not, whichever it is.

Also looked at and set aside before opening: Zenodo record 20309380 (University of León, moulded polypropylene, CC BY 4.0). It holds a
STEP file and measured weights, but does not say whether a weight is of one piece or of the whole shot with its sprue.

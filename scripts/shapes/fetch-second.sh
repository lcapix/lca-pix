#!/usr/bin/env bash
# T8: the second issuer's five STEP files (Open Dynamic Robot Initiative, BSD 3-Clause), at one commit, each checked.
#   scripts/shapes/fetch-second.sh <folder>        one folder a part, outside the repository
set -euo pipefail
to=${1:?a folder outside the repository}
at=https://raw.githubusercontent.com/open-dynamic-robot-initiative/open_robot_actuator_hardware/66af1522b4fba0ec4a1d7790e66f5e4652208d30/mechanics
while read -r sha path; do
  part=$(basename "$path" .STEP)
  mkdir -p "$to/$part"
  [ -s "$to/$part/$part.STEP" ] || curl -sS --fail -m 90 -o "$to/$part/$part.STEP" "$at/$path"
  echo "$sha  $to/$part/$part.STEP" | sha256sum -c -
done <<'LIST'
2713dd8cc22dd6693395726f29daa66c6f69042d3c7195b2d6e45aac5e258b17 actuator_module_v1/step_files/transmission_pulley_at3_t10_center.STEP
da8c5bccfcbc091438b04bd4a652c89f295885178bda264c6984aa338a9b8423 actuator_module_v1/step_files/transmission_pulley_at3_t10_motor.STEP
0a8abaa627806dccb68e760d76ef90f5469534658a8ad612c6cd83d373e9550c foot_contact_switch_v1/step_files/foot_structure.STEP
47a20c48fa1434f470af34d0187ee32686e892d595b03198785f6f2a9b14f11c foot_contact_switch_v1/step_files/lower_leg_structure_base.STEP
8a2c115de859c8407c759848b42bf4e9b4c9e6f5f9d71d48755f544def5add27 foot_contact_switch_v1/step_files/lower_leg_structure_fork.STEP
LIST

# T6: the file reader against a batch of real parts lists

The four closed files failed on how a list was laid out, one new layout at a time. On 2026-12-26 the owner chose to correct the reader against a
batch of real lists before a fifth closed test. This page is written before any file in the batch is opened.

**This is level 1 work.** The lists are opened, and the reader is corrected on them, so nothing here counts as a pass at level 2.

## Kept closed for the fifth test

Chosen by listing and licence only: a business's, for a whole product, with a licence that allows our use. They are not opened by a person or a
program until their own run, and are used in this order. If the first proves to hold no amounts or no parts, the next is taken.

| | File | Issuer, a business | What it is, by its name | Source and git blob | Licence |
|---|---|---|---|---|---|
| 1 | `BOM/Mycroft BOM Release 1.3.ods` | Mycroft AI | a voice assistant, sold as a finished product | github.com/MycroftAI/hardware-mycroft-mark-1 at `b7cf3e0f`, `cd8b76eb` | CERN OHL 1.2 |
| 2 | `Witbox-BOM.ods` | bq | a 3D printer | github.com/bq/witbox at `0a8b98f6`, `6ca66c69` | CC BY-SA 4.0 |
| 3 | `Ciclop-BOM.ods` | bq | a 3D scanner | github.com/bqlabs/ciclop at `ef6df8e6`, `3d003168` | CC BY-SA 4.0 |

## The batch: 26 lists from 23 issuers, none opened before

Chosen by listing and licence, for as many issuers and file types as could be found. At most two from one issuer.

| | File | From | Licence |
|---|---|---|---|
| 1 | `frame/cads/jubilee_bill_of_materials.xlsx` | github.com/machineagency/jubilee | CC BY 4.0 |
| 2 | `files/CARRIAGE/HD12/BOM_HextrudORT_Carriage_HD12.xlsx` | github.com/MirageC79/HextrudORT | GPL 3 |
| 3 | `BeaglePlay_bom.csv` | github.com/beagleboard/beagleplay | CC BY 4.0 |
| 4 | `01-SCK_DATA_BOARD_2.3_BOM.xlsx` | github.com/fablabbcn/smartcitizen-kit-21 | GPL 3 |
| 5 | `docs/_static/bom.csv` | github.com/hshi74/toddlerbot | MIT |
| 6 | `bom_foot_contact_switch_v1.xlsx` | github.com/open-dynamic-robot-initiative/open_robot_actuator_hardware | BSD 3 |
| 7 | `body/diy/pcb/v2/BOM_v2.csv` | github.com/isl-org/OpenBot | MIT |
| 8 | `Glia Tourniquet Inj-Mold Design (FreeCAD)/BOM.ods` | github.com/GliaX/tourniquet | GPL 3 |
| 9 | `hardware/jellybean/jellybean_BOM.ods` | github.com/greatscottgadgets/hackrf | GPL 2 |
| 10 | `hardware/v4.0.5/BOM.ods` | github.com/openenergymonitor/emontx4 | GPL 3 |
| 11 | `hardware/V3.4.0/emonTx_V3.4_BOM.ods` | github.com/openenergymonitor/emontx3 | GPL 3 |
| 12 | `bp5-ir-toy-v3-rev3-BOM.xls` | github.com/dangerousprototypes/BusPirate5-hardware | MIT |
| 13 | `Archive_Files/Duet0.4/Duet0.4 BOM.xls` | github.com/Duet3D/Duet-2-Hardware | CERN OHL 1.2 |
| 14 | `2607-louder-esp32-mini-pd-c-bom.csv` | github.com/sonocotta/esp32-audio-dock | Apache 2.0 |
| 15 | `Hardware/Connector/KiCad/production/bom.csv` | github.com/sparkfun/SparkFun_RTK_Facet | CC BY-SA 4.0 |
| 16 | `Cygnet/v1.2/Cygnet v1.2 BOM.xlsx` | github.com/blues/note-hardware | MIT |
| 17 | `Notecarrier-F/v1.5/BOM-3001-069-001.xlsx` | github.com/blues/note-hardware | MIT |
| 18 | `OTOne_BOM.xls` | github.com/Opentrons/otone_hardware | Apache 2.0 |
| 19 | `BOM.csv` | zenodo.org/records/23472979, a solar optimizer | CC BY 4.0 |
| 20 | `OCTO-v0.2_43_doc_lista-de-materiais_BOM_PT-EN.csv` | zenodo.org/records/23537447, a tank for growing algae | CC BY 4.0 |
| 21 | `bill_of_materials.xlsx` | zenodo.org/records/14616383, a lighting rig | CC BY 4.0 |
| 22 | `BillofMateriasl(BOM).xlsx` | zenodo.org/records/7500242, a teaching laboratory | CC BY 4.0 |
| 23 | `6arm_BillOfMaterials.xlsx` | zenodo.org/records/19699418 | CC BY 4.0 |
| 24 | `Bill of Materials.xlsx` | zenodo.org/records/21828908, an imaging holder | CC BY 4.0 |
| 25 | `BOM 2026_06_03.xlsx` | zenodo.org/records/20393266, an analog computing platform | CC BY 4.0 |
| 26 | `VentMon HardwareX BOM.ods` | zenodo.org/records/4289426, a ventilator monitor | CC BY 4.0 |

None of the files is committed here. The eight lists opened in earlier work are run again beside them, against their own hand answers.

## How it is done

1. **Each list is counted by hand first**, from the file alone, by helpers who are told not to look at the app's code. For each line of the
   product: its row, the part's name, its amount and unit. For each other row with words in it: why it is not a line.
2. The reader is run on each file as the app runs it, with its own proposals taken. Where it asks which column holds something, the answer
   is the one the hand count used, and the question is counted.
3. The two are set side by side by a script, line by line.

## What is right

- Every line by hand is an input with the file's amount and unit, and a name that says which part it is.
- A part with no amount in the file is an input whose amount is not known. A part with 0 is not an input.
- No other row is an input. A row left out that names something is named on the check screen, so nobody loses a part without being told.
- A question the file cannot answer is right. A question the file does answer is noted. A wrong reading with no question is a miss.

**The mark for going on to the fifth test: no wrong reading left in the batch without a question or a flag**, all earlier lists still right, and
every suite and promise check as before. A list the reader cannot take is said here by name with the reason.

/**
 * V2 sprint, T8: what a cubic centimetre of a material weighs, one cited figure each, for a person to pick from. Nothing here
 * is ever picked for them: a maker's "Aluminum" or "Steel" names no alloy, and the choice is part of the sum on the screen.
 *
 * PNNL: Compendium of Material Composition Data for Radiation Transport Modeling, PNNL-15870 Rev. 2, Pacific Northwest
 * National Laboratory, read from the materials-compendium 0.1.2 package (BSD 2-Clause), MaterialsCompendium.json, sha256
 * 5db6f9ca58793659e73c66cfd624736ffa59846239cd423c11eb6dbe5a56607b.
 * FreeCAD: material cards of FreeCAD 1.0.0 (CC BY 3.0): ABS-Generic by Juergen Riegel, sha256
 * b5d29ee316c77d9cbf11507767fbd1a3647e6c8961bb13e0a0dfc3754741f3c6; PLA-Generic by Uwe Stoehr, sha256
 * 3349a9bf468a167d9bd6a18ffe4ce27cbdf75d1fc03995e2b8a9d975caf53334.
 *
 * Browser-safe: no server imports.
 */
export interface Material {
  key: string
  /** The alloy or grade by name, as the sum says it. */
  name: string
  group: 'Aluminum' | 'Steel and iron' | 'Other metals' | 'Plastics and rubber'
  /** Grams per cubic centimetre, as the source prints it. */
  density: string
  source: string
  url: string
}

export const PNNL = 'PNNL-15870 Rev. 2'
const PNNL_URL = 'https://pypi.org/project/materials-compendium/0.1.2/'
const CARDS = 'https://github.com/FreeCAD/FreeCAD/blob/1.0.0/src/Mod/Material/Resources/Materials/Standard/Thermoplast'
const pnnl = (key: string, name: string, group: Material['group'], density: string): Material => ({ key, name, group, density, source: PNNL, url: PNNL_URL })

export const MATERIALS: Material[] = [
  pnnl('al-6061', 'aluminum 6061', 'Aluminum', '2.70'),
  pnnl('al-5086', 'aluminum 5086', 'Aluminum', '2.66'),
  pnnl('al-3003', 'aluminum 3003', 'Aluminum', '2.73'),
  pnnl('al-2024', 'aluminum 2024', 'Aluminum', '2.78'),
  pnnl('al-7075', 'aluminum 7075', 'Aluminum', '2.81'),
  pnnl('steel-1008', 'low carbon steel 1008', 'Steel and iron', '7.872'),
  pnnl('steel-1045', 'medium carbon steel 1045', 'Steel and iron', '7.872'),
  pnnl('ss-304', 'stainless steel 304', 'Steel and iron', '8.03'),
  pnnl('ss-316', 'stainless steel 316', 'Steel and iron', '8.00'),
  pnnl('iron-gray', 'gray cast iron', 'Steel and iron', '7.15'),
  pnnl('brass', 'brass, typical', 'Other metals', '8.07'),
  pnnl('bronze', 'bronze, typical', 'Other metals', '8.40'),
  pnnl('copper', 'copper', 'Other metals', '8.96'),
  pnnl('ti-5', 'titanium grade 5', 'Other metals', '4.43'),
  pnnl('zinc', 'zinc', 'Other metals', '7.133'),
  pnnl('magnesium', 'magnesium', 'Other metals', '1.74'),
  { key: 'abs', name: 'ABS', group: 'Plastics and rubber', density: '1.06', source: 'FreeCAD 1.0.0 material card, J. Riegel, CC BY 3.0', url: `${CARDS}/ABS-Generic.FCMat` },
  { key: 'pla', name: 'PLA', group: 'Plastics and rubber', density: '1.24', source: 'FreeCAD 1.0.0 material card, U. Stöhr, CC BY 3.0', url: `${CARDS}/PLA-Generic.FCMat` },
  pnnl('nylon-6', 'nylon 6 or 6/6', 'Plastics and rubber', '1.14'),
  pnnl('polycarbonate', 'polycarbonate', 'Plastics and rubber', '1.20'),
  pnnl('pp', 'polypropylene', 'Plastics and rubber', '0.90'),
  pnnl('pe', 'polyethylene', 'Plastics and rubber', '0.93'),
  pnnl('pet', 'PET', 'Plastics and rubber', '1.38'),
  pnnl('pvc', 'PVC', 'Plastics and rubber', '1.406'),
  pnnl('ps', 'polystyrene', 'Plastics and rubber', '1.06'),
  pnnl('rubber', 'natural rubber', 'Plastics and rubber', '0.92'),
]
export const MATERIAL_GROUPS: Material['group'][] = ['Aluminum', 'Steel and iron', 'Other metals', 'Plastics and rubber']
export const materialOf = (key: string): Material | undefined => MATERIALS.find((m) => m.key === key)

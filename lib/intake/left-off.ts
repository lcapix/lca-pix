/**
 * Words that say a part is on the drawing and not put on. A cell of a line says so of that line (parts-list.ts); a row with
 * nothing else on it ("List of d.n.p. components") says so of every line under it, up to the next title (table.ts).
 */
export const OFF = '(nicht (bestuckt|bestucken|bestückt|bestücken|montiert)|no montar|nao montar|não montar|ne pas (monter|souder)|niet plaatsen|d\\.?n\\.?[pfi]\\.?|no ?(pop|fit)|do not (populate|fit|place|install|mount|stuff)|not (to be )?(fitted|mounted|populated|placed|installed)|un(mounted|populated|fitted|placed))'

const KIND = '(parts?|components?|items?|devices?|positions?|places?|bauteile|componentes|composants|onderdelen)'
/** All that a title may add: what they are ("DNP parts", "Components not fitted"), and that it is a list ("List of d.n.p. components"). */
const TITLE = new RegExp(`^\\W*((the |a )?(list|table) of )?((the )?(following )?${KIND} )?((that |which )?(are |is |to be ))?${OFF}( (the )?(following )?${KIND})?( (list|table|section|below))?\\W*$`, 'i')
export const isLeftOff = (s: string) => TITLE.test(s.replace(/\s+/g, ' ').trim())

/** A cell that only answers whether the part is put on, under "ASSY" or "Fitted": never the name of an assembly. */
export const saysIfFitted = (s: string) => /^(yes|no|y|n|x|true|false|n\/?[if]|assembled?|fit|fitted|installed?|mount(ed)?|placed?|populated?|)$/i.test(s.trim()) || isLeftOff(s)

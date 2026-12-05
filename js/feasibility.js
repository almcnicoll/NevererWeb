/**
 * Grid feasibility engine (see docs/specs/grid-feasibility.md).
 * Pure functions with no DOM or Dexie dependency: loaded by dict_worker.js via importScripts()
 * and by the Node tests via require().
 *
 * Letter sets are 26-bit masks (bit 0 = A).
 */
const FEAS_ALL_LETTERS = (1 << 26) - 1;
const FEAS_SAMPLE_SIZE = 5;

function feasLetterBit(ch) {
    const c = ch.charCodeAt(0) - 65;
    return c >= 0 && c < 26 ? 1 << c : 0;
}

function feasFits(word, masks) {
    for (let i = 0; i < masks.length; i++) {
        if ((masks[i] & feasLetterBit(word[i])) === 0) return false;
    }
    return true;
}

/**
 * Arc-consistency (AC-3) pass over the grid.
 * @param {Array<{id:number, orientation:string, squares:Array<[number,number]>, letters:string}>} slots
 *        letters are upper-case, '?' for blank, one per square
 * @param {Map<number,string[]>} lexicon distinct upper-case bare-letter words, keyed by length
 * @param {number} multiplier borderline when candidates < multiplier * blank checked squares
 * @returns {{slots: Object<number,{marker:?string, count:number, blankChecked:number, sample:string[]}>,
 *            squares: Object<string,{across:number, down:number}>}}
 */
function propagate(slots, lexicon, multiplier = 2) {
    const key = ([x, y]) => x + "," + y;
    const bySquare = {}; // "x,y" -> {across: slotIndex, down: slotIndex}
    const domain = {};
    const filled = new Set();
    slots.forEach((slot, s) => {
        slot.squares.forEach((sq, i) => {
            const k = key(sq);
            (bySquare[k] = bySquare[k] || {})[slot.orientation] = s;
            const bit = feasLetterBit(slot.letters[i] || "?");
            if (bit) filled.add(k);
            // A letter from either crossing clue fixes the square; disagreeing letters leave nothing
            domain[k] = (domain[k] ?? FEAS_ALL_LETTERS) & (bit || FEAS_ALL_LETTERS);
        });
    });
    const crossing = (s, i) => {
        const at = bySquare[key(slots[s].squares[i])];
        const other = at[slots[s].orientation === "across" ? "down" : "across"];
        return other === undefined ? null : other;
    };
    const isComplete = (slot) => slot.letters.length > 0 && !slot.letters.includes("?");

    const cand = slots.map((slot) => (isComplete(slot) ? null : lexicon.get(slot.squares.length) || []));
    const queue = [];
    const queued = new Set();
    slots.forEach((slot, s) => {
        if (cand[s] !== null) { queue.push(s); queued.add(s); }
    });

    while (queue.length > 0) {
        const s = queue.shift();
        queued.delete(s);
        const slot = slots[s];
        const masks = slot.squares.map((sq) => domain[key(sq)]);
        cand[s] = cand[s].filter((w) => feasFits(w, masks));
        if (cand[s].length === 0) continue;
        for (let i = 0; i < slot.squares.length; i++) {
            const other = crossing(s, i);
            if (other === null) continue;
            let allowed = 0;
            for (const w of cand[s]) allowed |= feasLetterBit(w[i]);
            const k = key(slot.squares[i]);
            if ((domain[k] & allowed) !== domain[k]) {
                domain[k] &= allowed;
                if (cand[other] !== null && !queued.has(other)) { queue.push(other); queued.add(other); }
            }
        }
    }

    const result = { slots: {}, squares: {} };
    const wordSets = new Map();
    const inLexicon = (word) => {
        if (!wordSets.has(word.length)) wordSets.set(word.length, new Set(lexicon.get(word.length) || []));
        return wordSets.get(word.length).has(word);
    };
    slots.forEach((slot, s) => {
        const blankChecked = slot.squares.filter((sq, i) => crossing(s, i) !== null && !filled.has(key(sq))).length;
        let marker = null;
        let count;
        let sample;
        if (cand[s] === null) {
            count = inLexicon(slot.letters) ? 1 : 0;
            sample = [slot.letters];
            if (count === 0) marker = "not-in-dictionary";
        } else {
            count = cand[s].length;
            sample = cand[s].slice(0, FEAS_SAMPLE_SIZE);
            if (count === 0) marker = "impossible";
            else if (count < multiplier * blankChecked) marker = "borderline-impossible";
        }
        result.slots[slot.id] = { marker, count, blankChecked, sample };
        slot.squares.forEach((sq, i) => {
            let allowed = 0;
            if (cand[s] === null) allowed = feasLetterBit(slot.letters[i]);
            else for (const w of cand[s]) allowed |= feasLetterBit(w[i]);
            const k = key(sq);
            result.squares[k] = result.squares[k] || { across: FEAS_ALL_LETTERS, down: FEAS_ALL_LETTERS };
            result.squares[k][slot.orientation] = allowed;
        });
    });
    return result;
}

/**
 * Splits suggested words into those the crossing clues allow and those they don't
 * @param {string[]} words upper-case bare letters
 * @param {Object<string,{across:number, down:number}>} squares from propagate()
 * @param {Array<[number,number]>} cells the squares the suggested word would occupy
 * @param {string} orientation the orientation of the clue being filled
 * @returns {{kept: string[], hidden: number}}
 */
function filterByCrossings(words, squares, cells, orientation) {
    const other = orientation === "across" ? "down" : "across";
    const masks = cells.map(([x, y]) => squares[x + "," + y]?.[other] ?? FEAS_ALL_LETTERS);
    const kept = words.filter((w) => feasFits(w, masks));
    return { kept, hidden: words.length - kept.length };
}

if (typeof module !== "undefined") {
    module.exports = { propagate, filterByCrossings, FEAS_ALL_LETTERS };
}

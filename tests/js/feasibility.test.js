"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { propagate, filterByCrossings } = require("../../js/feasibility.js");

const across = (id, x, y, letters) => ({ id, orientation: "across", letters, squares: [...letters].map((_, i) => [x + i, y]) });
const down = (id, x, y, letters) => ({ id, orientation: "down", letters, squares: [...letters].map((_, i) => [x, y + i]) });
const lex = (...words) => {
    const m = new Map();
    for (const w of words) m.set(w.length, [...(m.get(w.length) || []), w]);
    return m;
};

// 1-across K???K at row 0; 6-down from its middle square
const grid = (downLetters = "?????", acrossLetters = "K???K") => [across(1, 0, 0, acrossLetters), down(6, 2, 0, downLetters)];

test("a narrowed clue restricts its crossing clue (KAPOK/KAYAK knock-on)", () => {
    const r = propagate(grid(), lex("KAPOK", "KAYAK", "PLANT", "YACHT", "ZEBRA", "MANGO"));
    assert.equal(r.slots[1].count, 2);
    assert.deepEqual([...r.slots[6].sample].sort(), ["PLANT", "YACHT"]);
    assert.equal(r.slots[6].marker, null);
});

test("knock-on flows back: the crossing clue's options narrow the first clue too", () => {
    const r = propagate(grid(), lex("KAPOK", "KAYAK", "PLANT"));
    assert.deepEqual(r.slots[1].sample, ["KAPOK"]);
});

test("no word fits once crossings are applied -> impossible", () => {
    const r = propagate(grid(), lex("KAPOK", "ZEBRA", "MANGO"));
    assert.equal(r.slots[6].marker, "impossible");
    // Only the clue that ran out goes red; 1-across keeps its one word (KAPOK) and is merely borderline
    assert.equal(r.slots[1].marker, "borderline-impossible");
});

test("complete word missing from the dictionary is not-in-dictionary and doesn't block its crossing", () => {
    const r = propagate(grid("?????", "KXXXK"), lex("XENON"));
    assert.equal(r.slots[1].marker, "not-in-dictionary");
    assert.equal(r.slots[6].marker, null);
    assert.equal(r.slots[6].count, 1);
});

test("complete word in the dictionary has no marker", () => {
    const r = propagate(grid("P????", "KAPOK"), lex("KAPOK", "PLANT"));
    assert.equal(r.slots[1].marker, null);
});

test("borderline uses multiplier x blank checked squares", () => {
    const words = lex("KAPOK", "KAYAK", "PLANT", "YACHT");
    assert.equal(propagate(grid(), words, 2).slots[1].marker, null); // 2 < 2*1 is false
    assert.equal(propagate(grid(), words, 3).slots[1].marker, "borderline-impossible"); // 2 < 3*1
    assert.equal(propagate(grid(), words, 3).slots[1].blankChecked, 1);
});

test("a clue with no blank crossing squares is never borderline", () => {
    const r = propagate([across(1, 0, 0, "K???K")], lex("KAPOK"), 10);
    assert.equal(r.slots[1].marker, null);
});

test("a crossing square filled by the other clue doesn't count as blank", () => {
    const r = propagate(grid("P????"), lex("KAPOK", "PLANT"), 10);
    assert.equal(r.slots[1].blankChecked, 0);
    assert.equal(r.slots[1].marker, null);
});

test("filterByCrossings keeps only words the crossing clue allows", () => {
    const r = propagate(grid(), lex("KAPOK", "KAYAK", "PLANT", "YACHT"));
    // Suggestions for 1-across, judged only by what 6-down allows in its square
    const { kept, hidden } = filterByCrossings(["KAPOK", "KAYAK", "KEBAB"], r.squares, grid()[0].squares, "across");
    assert.deepEqual(kept, ["KAPOK", "KAYAK"]);
    assert.equal(hidden, 1);
});

"use strict";
/**
 * dict_worker.js "checkFeasibility": words come only from the user's enabled tomes (the IndexedDB
 * cache is shared by everyone using the browser), and a superseded request never posts results.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { loadWorkerScript, flushUntil, flush } = require("./helpers");
const { propagate } = require("../../js/feasibility.js");

function loadWithTomes(enabledTomeIds, entries) {
    const loaded = loadWorkerScript();
    loaded.sandbox.propagate = propagate; // importScripts() is stubbed in the sandbox
    vm.runInContext(`serverTomeIds = new Set(${JSON.stringify(enabledTomeIds)});`, loaded.sandbox);
    loaded.sandbox.db.entries.rows = entries.map(([id, tome_id, bare_letters]) => ({ id, tome_id, bare_letters, length: bare_letters.length }));
    return loaded;
}

const slot = { id: 1, orientation: "across", letters: "K???K", squares: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]] };
const results = (posted) => posted.filter((m) => m.type === "feasibilityResults");

test("only words from enabled tomes are used, de-duplicated", async () => {
    const { sandbox, posted } = loadWithTomes([1], [[1, 1, "kapok"], [2, 2, "KAYAK"], [3, 1, "KAPOK"]]);
    sandbox.self.onmessage({ data: { type: "checkFeasibility", requestId: 1, purpose: "grid", slots: [slot], multiplier: 2 } });
    await flushUntil(() => results(posted).length > 0);
    const r = results(posted)[0];
    assert.equal(r.slots[1].count, 1); // KAYAK is in tome 2, which isn't enabled
    assert.deepEqual([...r.slots[1].sample], ["KAPOK"]);
});

test("a superseded request posts nothing; the latest one does", async () => {
    const { sandbox, posted } = loadWithTomes([1], [[1, 1, "KAPOK"]]);
    const msg = (requestId) => ({ data: { type: "checkFeasibility", requestId, purpose: "grid", slots: [slot], multiplier: 2 } });
    sandbox.self.onmessage(msg(1));
    sandbox.self.onmessage(msg(2));
    await flushUntil(() => results(posted).length > 0);
    await flush();
    assert.deepEqual(results(posted).map((r) => r.requestId), [2]);
});

test("a word added to the local dictionary counts in the next run, without a sync", async () => {
    const { sandbox, posted } = loadWithTomes([1], [[1, 1, "KAPOK"]]);
    const run = (requestId) => sandbox.self.onmessage({ data: { type: "checkFeasibility", requestId, purpose: "grid", slots: [slot], multiplier: 2 } });
    run(1);
    await flushUntil(() => results(posted).length === 1);
    assert.equal(results(posted)[0].slots[1].count, 1); // the lexicon for length 5 is now cached

    sandbox.self.onmessage({ data: { type: "addToLocalDictionary", entries: [{ id: 99, tome_id: 1, word: "KAYAK", bare_letters: "KAYAK", length: 5 }], clues: [] } });
    run(2);
    await flushUntil(() => results(posted).length === 2);
    assert.equal(results(posted)[1].slots[1].count, 2, "the cached word list was refreshed to include KAYAK");
});

test("isInTome matches the word as written, case ignored, in that tome only", async () => {
    const { sandbox, posted } = loadWithTomes([1, 2], []);
    sandbox.db.entries.rows = [{ id: 1, tome_id: 2, word: "Zork-like", bare_letters: "ZORKLIKE", length: 8 }];
    const ask = (requestId, tomeId, word) => sandbox.self.onmessage({ data: { type: "isInTome", requestId, tomeId, word } });
    ask(1, 2, "ZORK-LIKE");
    ask(2, 1, "ZORK-LIKE");
    ask(3, 2, "ZORK LIKE");
    await flushUntil(() => posted.filter((m) => m.type === "isInTomeResult").length === 3);
    const found = Object.fromEntries(posted.filter((m) => m.type === "isInTomeResult").map((m) => [m.requestId, m.found]));
    assert.deepEqual(found, { 1: true, 2: false, 3: false });
});

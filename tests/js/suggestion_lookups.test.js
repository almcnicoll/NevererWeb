"use strict";
/**
 * Suggested-word lookups must land in the right list, and quickly:
 *  - the worker reports each lookup's own destination + lookupId (it used to share module
 *    variables, so overlapping lookups could swap destinations);
 *  - the page drops any result that isn't the newest lookup for its destination;
 *  - matching saved clues is one pass over the clues table, not a query per word.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadWorkerScript, loadMasterScript, flushUntil } = require("./helpers");

test("overlapping lookups each report their own destination and lookupId", async () => {
    const { sandbox, posted } = loadWorkerScript();
    sandbox.db.entries.rows = [
        { id: 1, word: "kapok", bare_letters: "KAPOK", length: 5 },
        { id: 2, word: "vaccine", bare_letters: "VACCINE", length: 7 },
    ];
    sandbox.self.onmessage({ data: { type: "lookupByPattern", pattern: "?????", length: 5, destination: "#a", format: "table-row", lookupId: 1 } });
    sandbox.self.onmessage({ data: { type: "lookupByPattern", pattern: "V??????", length: 7, destination: "#b", format: "table-row", lookupId: 2 } });
    await flushUntil(() => posted.filter((m) => m.type === "regexResults").length === 2);
    const byId = Object.fromEntries(posted.filter((m) => m.type === "regexResults").map((m) => [m.lookupId, m.destination]));
    assert.equal(byId[1], "#a");
    assert.equal(byId[2], "#b");
});

test("saved clues are matched case-insensitively in one pass", async () => {
    const { sandbox } = loadWorkerScript();
    sandbox.db.clues.rows = [
        { id: 1, word: "Kapok", question: "Tree fibre" },
        { id: 2, word: "other", question: "Unrelated" },
    ];
    const found = await sandbox.getAllMatchingTomeClues({ results: [{ word: "KAPOK" }, { word: "kayak" }] });
    assert.deepEqual(found.map((c) => c.id), [1]);
});

test("the page ignores results from an older lookup for the same list", () => {
    const { sandbox } = loadMasterScript();
    const d = sandbox.dictionary;
    d.lookupWordsByPattern("?????????", 9, "#edit-clue-suggested-words-tbody", "table-row"); // id 1
    d.lookupWordsByPattern("V??????", 7, "#edit-clue-suggested-words-tbody", "table-row"); // id 2
    d.lookupWordsByPattern("?????", 5, "#new-clue-suggested-words-tbody", "table-row"); // id 3, other list
    assert.equal(d.isStaleLookup({ destination: "#edit-clue-suggested-words-tbody", lookupId: 1 }), true);
    assert.equal(d.isStaleLookup({ destination: "#edit-clue-suggested-words-tbody", lookupId: 2 }), false);
    assert.equal(d.isStaleLookup({ destination: "#new-clue-suggested-words-tbody", lookupId: 3 }), false);
    assert.equal(d.isStaleLookup({ destination: "#anything" }), false, "untagged (server) results are never dropped");
});

test("paging uses the user's settings, keeping load-ahead inside a page", () => {
    const { sandbox } = loadMasterScript();
    const d = sandbox.dictionary;
    assert.deepEqual({ ...d.suggestionPaging() }, { pageSize: 200, loadAhead: 20 }, "defaults when no settings are on the page");
    sandbox.userSettings = { suggestions_page_size: 50, suggestions_load_ahead: 10 };
    assert.deepEqual({ ...d.suggestionPaging() }, { pageSize: 50, loadAhead: 10 });
    sandbox.userSettings = { suggestions_page_size: 30, suggestions_load_ahead: 500 };
    assert.equal(d.suggestionPaging().loadAhead, 29);
});

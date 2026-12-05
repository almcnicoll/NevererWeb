/**
 * Editor side of grid feasibility checking (docs/specs/grid-feasibility.md).
 * Builds slots from the page, asks the dictionary worker (dict_worker.js) to check them,
 * draws the clue outlines, and filters suggested words by what the crossing clues allow.
 * Needs: js/feasibility.js, dict_master.js, and userSettings / root_path from DataTransfer.
 */
const feasibility = {
    clues: {}, // placed clue id -> {x, y, orientation, length}
    result: null, // last whole-grid run
    suggestResult: null, // last run without the clue being edited (for its suggestions)
    requestId: 0,
    timer: null,
};
const FEAS_RANK = { impossible: 3, "borderline-impossible": 2, "not-in-dictionary": 1 };
const FEAS_CLASSES = Object.keys(FEAS_RANK).join(" ");
const FEAS_SIDES = ["top", "right", "bottom", "left"];

feasibility.enabled = () => !!userSettings.feasibility_enabled;
feasibility.limitSuggestions = () => feasibility.enabled() && !!userSettings.feasibility_limit_suggestions;

/** Keeps clue geometry current; called by updateClueList (replace = whole list was refreshed) */
feasibility.rememberClues = function (placedClues, replace) {
    if (replace) feasibility.clues = {};
    for (const pc of placedClues) {
        feasibility.clues[pc.id] = {
            x: parseInt(pc.x),
            y: parseInt(pc.y),
            orientation: pc.orientation,
            length: (pc.clue.bare_letters || "").length,
        };
    }
};

feasibility.cells = function (x, y, orientation, length) {
    return Array.from({ length }, (_, i) => (orientation === "across" ? [x + i, y] : [x, y + i]));
};

/** Slots for the worker, with letters read from the grid as currently displayed */
feasibility.buildSlots = function (excludeId = null) {
    const slots = [];
    for (const [id, c] of Object.entries(feasibility.clues)) {
        if (id == excludeId || c.length === 0) continue;
        const squares = feasibility.cells(c.x, c.y, c.orientation, c.length);
        const letters = squares
            .map(([x, y]) => {
                const ch = $("#square-" + y + "-" + x + " .letter-holder").text().trim().toUpperCase();
                return /^[A-Z]$/.test(ch) ? ch : "?";
            })
            .join("");
        slots.push({ id: parseInt(id), orientation: c.orientation, squares, letters });
    }
    return slots;
};

feasibility.latest = {}; // purpose -> newest request id
feasibility.post = function (purpose, excludeId = null) {
    feasibility.latest[purpose] = ++feasibility.requestId;
    setBackgroundTask("feasibility-" + purpose, true);
    dictionary.worker.postMessage({
        type: "checkFeasibility",
        requestId: feasibility.requestId,
        purpose,
        slots: feasibility.buildSlots(excludeId),
        multiplier: parseFloat(userSettings.feasibility_borderline_multiplier),
    });
};

/** Debounced re-check after the grid or clue list changes */
feasibility.schedule = function () {
    clearTimeout(feasibility.timer);
    feasibility.timer = setTimeout(feasibility.run, 300);
};

feasibility.run = function () {
    if (!feasibility.enabled()) {
        feasibility.apply(null);
        return;
    }
    if (!dictionary.entries_sync_complete) {
        // A part-synced word list would flag clues as impossible that aren't
        $("#feasibility-toggle").attr("title", "Clue checking will start when the dictionary sync completes");
        return;
    }
    feasibility.syncControls(); // replaces any "waiting for sync" tooltip with the on/off one
    feasibility.post("grid");
};

/** Asks for crossing constraints that ignore the clue being edited, so its own letters don't limit its suggestions */
feasibility.requestSuggestions = function (excludeId) {
    feasibility.suggestResult = null;
    if (feasibility.limitSuggestions() && dictionary.entries_sync_complete) feasibility.post("suggestions", excludeId);
};

dictionary.onEntriesSynced = () => feasibility.schedule();

dictionary.onFeasibilityResults = function (msg) {
    if (msg.requestId !== feasibility.latest[msg.purpose]) return; // a newer run is on its way
    setBackgroundTask("feasibility-" + msg.purpose, false);
    if (msg.error) {
        console.warn("Feasibility check failed: " + msg.error);
        return;
    }
    if (msg.purpose === "grid") {
        feasibility.result = msg;
        feasibility.apply(msg);
    } else {
        feasibility.suggestResult = msg;
        if ($("#edit-clue").is(":visible")) refreshSuggestedWordList("edit");
    }
};

feasibility.describe = function (info) {
    switch (info.marker) {
        case "impossible":
            return "No dictionary words fit this clue";
        case "borderline-impossible": {
            const more = info.count > info.sample.length ? ", ..." : "";
            const s = (n) => (n == 1 ? "" : "s");
            return `Only ${info.count} word${s(info.count)} fit (${info.blankChecked} crossing square${s(info.blankChecked)} still open): ${info.sample.join(", ")}${more}`;
        }
        case "not-in-dictionary":
            return "Not in your dictionaries - check the spelling or add it to a dictionary";
    }
    return "";
};

/** Draws (or with null, clears) the outlines: outer edges of each flagged clue only */
feasibility.apply = function (result) {
    $(".crossword-grid-square")
        .removeClass(FEAS_CLASSES)
        .each(function () {
            for (const side of FEAS_SIDES) this.style.removeProperty("--edge-" + side);
        })
        .removeAttr("title");
    $("#clue-list .clue-row").removeClass(FEAS_CLASSES).removeAttr("title");
    if (!result) return;

    const edges = {}; // "x,y" -> {side: marker}
    const notes = {}; // "x,y" -> tooltip lines, one per flagged clue through that square
    for (const [id, info] of Object.entries(result.slots)) {
        const c = feasibility.clues[id];
        if (!info.marker || !c) continue;
        const row = $("#clue-list .clue-row[data-placed-clue-id='" + id + "']");
        const label = (row.find(".clue-number").first().text().trim() + " " + c.orientation).trim();
        const cells = feasibility.cells(c.x, c.y, c.orientation, c.length);
        const [along, ends] = c.orientation === "across" ? [["top", "bottom"], ["left", "right"]] : [["left", "right"], ["top", "bottom"]];
        cells.forEach(([x, y], i) => {
            const sides = along.concat(i === 0 ? [ends[0]] : [], i === cells.length - 1 ? [ends[1]] : []);
            const e = (edges[x + "," + y] = edges[x + "," + y] || {});
            for (const side of sides) {
                if (!e[side] || FEAS_RANK[info.marker] > FEAS_RANK[e[side]]) e[side] = info.marker;
            }
            $("#square-" + y + "-" + x).addClass(info.marker);
            (notes[x + "," + y] = notes[x + "," + y] || []).push(label + ": " + feasibility.describe(info));
        });
        row.addClass(info.marker).attr("title", feasibility.describe(info));
    }
    for (const [k, e] of Object.entries(edges)) {
        const [x, y] = k.split(",");
        const el = document.getElementById("square-" + y + "-" + x);
        if (!el) continue;
        for (const [side, marker] of Object.entries(e)) el.style.setProperty("--edge-" + side, "var(--feasibility-" + marker + ")");
        el.title = notes[k].join("\n");
    }
};

/** Hook used by dictionary.populateSuggestedWords: drops words the crossing clues rule out */
dictionary.suggestionFilter = function (matches, destination) {
    const context = destination.includes("edit-clue") ? "edit" : destination.includes("new-clue") ? "new" : null;
    if (context === null) return matches;
    const note = $("#" + context + "-limit-suggestions-note").text("");
    if (!feasibility.limitSuggestions() || matches.results.length === 0) return matches;
    const res = context === "edit" ? feasibility.suggestResult : feasibility.result;
    if (!res) {
        note.text("Crossing-clue filter isn't ready yet - showing all words");
        return matches;
    }
    const x = parseInt($("#" + context + "-clue-col").val());
    const y = parseInt($("#" + context + "-clue-row").val());
    const orientation = $("#" + context + "-clue-orientation").val();
    const words = matches.results.map((r) => (r.bare_letters || "").toUpperCase());
    const cells = feasibility.cells(x, y, orientation, words[0].length);
    const { kept, hidden } = filterByCrossings(words, res.squares, cells, orientation);
    const keep = new Set(kept);
    const results = matches.results.filter((r) => keep.has((r.bare_letters || "").toUpperCase()));
    if (hidden > 0) note.text(hidden + " word" + (hidden == 1 ? "" : "s") + " hidden by crossing clues");
    return { ...matches, results, total: results.length };
};

feasibility.saveSetting = function (name, value) {
    userSettings[name] = value;
    $.post(root_path + "/user/*/setting?domain=ajax", { name, value: value ? 1 : 0 }).fail(function (jqXHR) {
        let message = "Could not save your setting. Please try again later.";
        try {
            message = JSON.parse(jqXHR.responseText).errors || message;
        } catch (e) {}
        makeToast(message, "error");
    });
};

/** Reflects the settings in the toolbar button and the suggestions switches */
feasibility.syncControls = function () {
    const on = feasibility.enabled();
    // Filled vs outline (and a different icon), not just .active, which is a barely-darker grey on btn-secondary
    $("#feasibility-toggle")
        .toggleClass("btn-secondary", on)
        .toggleClass("btn-outline-secondary", !on)
        .attr("aria-pressed", on ? "true" : "false")
        .attr("title", on ? "Highlighting clues that can't be filled (click to turn off)" : "Highlight clues that can't be filled (off)")
        .find(".bi")
        .toggleClass("bi-shield-fill-exclamation", on)
        .toggleClass("bi-shield-slash", !on)
        .removeClass("bi-shield-exclamation");
    $(".feasibility-only").toggleClass("d-none", !on);
    $(".limit-suggestions-toggle").prop("checked", !!userSettings.feasibility_limit_suggestions);
};

$(document).ready(function () {
    feasibility.syncControls();

    $("#feasibility-toggle").on("click", function () {
        feasibility.saveSetting("feasibility_enabled", !feasibility.enabled());
        feasibility.syncControls();
        feasibility.run();
    });

    $(".limit-suggestions-toggle").on("change", function () {
        feasibility.saveSetting("feasibility_limit_suggestions", $(this).is(":checked"));
        feasibility.syncControls();
        const context = this.id.split("-")[0];
        if (context === "edit") feasibility.requestSuggestions($("#edit-clue-id").val());
        refreshSuggestedWordList(context);
    });
});

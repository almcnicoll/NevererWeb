/**
 * Main thread controller for dictionary sync.
 *
 * - Instantiates and communicates with the `dict_worker.js` WebWorker.
 * - Listens for 'fetch' messages from the worker and performs AJAX using `makeAjaxCall()`.
 * - Sends the result back to the worker using postMessage.
 */
// TODO - HIGH consider subscription status when synchronising / serving dictionaries
// Super-variable!
let dictionary = {};

// #region WORKER SETUP
/** @type {string} Relative path to the WebWorker script. '~ROOT~' is substituted in index.php. */
dictionary.worker_path = "~ROOT~/js/dict_worker.js";

/** @type {Worker} WebWorker instance for background sync and IndexedDB operations. */
dictionary.worker = new Worker(dictionary.worker_path);

/** @type {boolean} Tracks whether the dictionary-entry sync has completed */
dictionary.entries_sync_complete = false;
/** @type {boolean} Tracks whether the dictionary-clue sync has completed */
dictionary.clues_sync_complete = false;
/** Newest pattern-lookup id per destination (see lookupWordsByPattern) */
dictionary.latestLookup = {};
dictionary.lookupCounter = 0;
dictionary.isStaleLookup = (msg) => msg.lookupId !== undefined && msg.lookupId !== dictionary.latestLookup[msg.destination];
// #endregion

// #region INIT
dictionary.initialisationSetup = {};
/**
 * Manages multiple initialisation routines which finish
 * asynchronously
 * @param {Array<string>} parts the names of the initialisation routines to trigger and await
 * @param {function() : void} callback the function to call when all initialisations are complete
 */
dictionary.multiPartInit = function (parts, callback) {
    // Set up parts
    dictionary.initialisationSetup.parts = {};
    for (var i in parts) {
        var partName = parts[i];
        dictionary.initialisationSetup.parts[partName] = {
            name: partName,
            complete: false,
        };
    }
    // Set up callback - called when worker returns "initialised"
    dictionary.initialisationSetup.callback = callback;
    // Trigger parts
    for (var i in dictionary.initialisationSetup.parts) {
        var partName = dictionary.initialisationSetup.parts[i].name;
        console.log("Initialisation: " + partName);
        dictionary.worker.postMessage({
            type: "init." + partName,
            root_path: root_path,
        });
    }
};
/**
 * Handles the worker thread saying that it's finished initialising
 * part of what's needed. When all parts are complete, we
 * fire off the "continueSyncEntries" action
 * @param {string} partName the init part that is returning
 * @param {object} msg the message object returned from the worker, in case we need debug info
 */
dictionary.initReturn = function (partName, msg) {
    // Retrieve the relevant part
    var part = dictionary.initialisationSetup.parts[partName];
    console.log("Initialised: " + partName);
    part.complete = true;
    // See whether all partial initialisations have completed
    var incomplete = Object.values(dictionary.initialisationSetup.parts).filter((p) => p.complete === false).length;
    if (incomplete === 0) {
        // We're ready to start the actual sync
        dictionary.worker.postMessage({
            type: "continueSyncEntries",
        });
    }
};
// #endregion

// #region FETCH FUNCTIONS
dictionary.launchFetch = function (msg) {
    const url = msg.data.url;
    // Make the AJAX request
    makeAjaxCall(
        msg.method,
        "~ROOT~/" + url + "?domain=ajax",
        msg.data,
        dictionary.fetchSuccess.bind(null, msg.id),
        dictionary.fetchFailure.bind(null, msg.id)
    );
};
dictionary.fetchSuccess = function (msgId, response) {
    // Success callback
    dictionary.worker.postMessage({
        type: "fetched",
        id: msgId,
        success: true,
        payload: response,
    });
};
dictionary.fetchFailure = function (msgId, error) {
    // Failure callback
    dictionary.worker.postMessage({
        type: "fetched",
        id: msgId,
        success: false,
        payload: error,
    });
};
// #endregion

// #region WORDLIST FUNCTIONS
/**
 * Populates the suggested word list with the returned matches in the specified format
 * @param {Array<Object>} matches an array of matched word entries
 * @param {int} totalMatches the total number of matches (in case we've paged the results) - currently unused
 * @param {string} destination the jQuery identifier of the location to put the results
 * @param {string} format the format in which to put the results (currently table-row|text)
 */
dictionary.populateSuggestedWords = function (matches, totalMatches, destination, format) {
    if (dictionary.suggestionFilter) matches = dictionary.suggestionFilter(matches, destination); // set by crossword_feasibility.js
    switch (format) {
        case "table-row":
            break;
        case "text":
            $(destination).html(matches.results.map((o) => o.bare_letters).join("\n"));
            return;
        default:
            throw new Error("Invalid format " + format + " specified.");
    }
    if (matches.results.length == 0) {
        delete dictionary.suggestionLists[destination];
        $(destination).html("<h5>No matches</h5>");
        return;
    }
    // Long lists (a blank 9-letter clue matches ~40,000 words) are rendered a page at a time as you scroll
    dictionary.suggestionLists[destination] = { results: matches.results, shown: 0, clues: [], decorated: new Set() };
    $(destination).empty();
    $(destination)
        .closest(".word-list-row")
        .off("scroll.suggestions")
        .on("scroll.suggestions", () => dictionary.checkSuggestionScroll(destination));
    dictionary.showMoreSuggestions(destination);
};

/** Suggested-word lists by destination: {results, shown, clues, decorated} */
dictionary.suggestionLists = {};

/** Page size and load-ahead distance (user settings; load-ahead must be inside a page) */
dictionary.suggestionPaging = function () {
    const s = typeof userSettings !== "undefined" ? userSettings : {};
    const pageSize = parseInt(s.suggestions_page_size) || 200;
    const loadAhead = Math.max(1, Math.min(parseInt(s.suggestions_load_ahead) || 20, pageSize - 1));
    return { pageSize, loadAhead };
};

/** Appends the next page of suggested words to the list */
dictionary.showMoreSuggestions = function (destination) {
    const list = dictionary.suggestionLists[destination];
    if (!list) return;
    const tbody = $(destination);
    const next = list.results.slice(list.shown, list.shown + dictionary.suggestionPaging().pageSize);
    tbody.find("tr.suggestions-more").remove();
    tbody.append(
        next
            .map((o) => {
                const word = String(o.word);
                return `<tr><td class='suggested-word-list-item' data-word="${word.toLowerCase().replaceAll('"', "&quot;")}">${word}</td></tr>`;
            })
            .join("\n"),
    );
    list.shown += next.length;
    if (list.shown < list.results.length) {
        tbody.append(
            `<tr class='suggestions-more'><td class='small text-body-secondary'>Showing ${list.shown} of ${list.results.length} - scroll for more</td></tr>`,
        );
    }
    dictionary.decorateSuggestedClues(destination);
    dictionary.checkSuggestionScroll(destination); // in case the list still doesn't reach the bottom of the box
};

/** Loads the next page once the row load-ahead from the end scrolls into view */
dictionary.checkSuggestionScroll = function (destination) {
    const list = dictionary.suggestionLists[destination];
    if (!list || list.shown >= list.results.length) return;
    const scroller = $(destination).closest(".word-list-row")[0];
    if (!scroller || scroller.clientHeight === 0) return; // hidden (e.g. closed modal): nothing is "in view"
    const trigger = $(destination).children("tr").not(".suggestions-more").get(list.shown - dictionary.suggestionPaging().loadAhead);
    if (trigger && trigger.getBoundingClientRect().top <= scroller.getBoundingClientRect().bottom) {
        dictionary.showMoreSuggestions(destination);
    }
};

/**
 * Marks suggested words that have saved clues
 * @param {Array<{word:string, question:string}>} matches the saved clues for words in the list
 * @param {string} destination the list they belong to
 */
dictionary.populateSuggestedClues = function (matches, destination) {
    const list = dictionary.suggestionLists[destination];
    if (!list) return;
    list.clues = matches;
    dictionary.decorateSuggestedClues(destination);
};

/** Adds saved-clue icons to rendered rows (rows rendered later are done as they appear) */
dictionary.decorateSuggestedClues = function (destination) {
    const list = dictionary.suggestionLists[destination];
    if (!list) return;
    list.clues.forEach((result, i) => {
        if (list.decorated.has(i)) return;
        const word = String(result.word).toLowerCase().replace(/["\\]/g, "\\$&");
        const td = $(destination).find(`td.suggested-word-list-item[data-word="${word}"]`);
        if (td.length === 0) return; // not rendered yet
        list.decorated.add(i);
        // TODO - LOW make this better: add support for explanations as well as clues?
        let safeClue = result.question.replaceAll('"', "'");
        td.addClass("has-tome-clue")
            .addClass("d-flex")
            .addClass("justify-content-between")
            .append(`<i class='bi bi-question-square-fill tome-clue' role='button' title="${safeClue}"></i>`);
    });
};

/**
 * Takes a pattern in the form A?B??C?D and returns a regular expression for searching a word list
 * @param {string} pattern the pattern to convert
 * @param {boolean} bareLettersVersion should Regex be suitable for searching a bare-letters list, or one with spaces and punctuation?
 * @returns RegExp the regular expression used to search
 */
dictionary.getRegexFromPattern = function (pattern, bareLettersVersion = true) {
    if (bareLettersVersion) {
        // This is the simple one
        var rePattern = pattern.replaceAll("?", ".").toUpperCase();
        return (re = new RegExp(rePattern, "i"));
    } else {
        // This is the complex one
        var rePattern = pattern.replaceAll("?", ".").toUpperCase();
        var arr = rePattern.split("");
        rePattern = arr.join("[\\s'-]*");
        return (re = new RegExp(rePattern, "i"));
    }
};

/**
 * Requests a list of words from the worker whose `word` property matches a given regex.
 *
 * @param {RegExp} regex - Regular expression to match against the 'word' field.
 * @param {string} destination - Where to output the results (a jQuery query string)
 * @param {string} format - What form to post the results (currently only table-row or text)
 * @returns void
 */
dictionary.lookupWordsByRegex = function (regex, length, destination, format) {
    dictionary.worker.postMessage({
        type: "lookupByRegex",
        regex: regex.source,
        flags: regex.flags,
        length: length,
        destination: destination,
        format: format,
    });
};

/**
 * Requests a list of words from the worker whose `word` property matches a given regex.
 *
 * @param {RegExp} regex - Regular expression to match against the 'word' field.
 * @param {string} destination - Where to output the results (a jQuery query string)
 * @param {string} format - What form to post the results (currently only table-row or text)
 * @returns void
 */
/**
 * Puts newly-saved dictionary rows into the local cache, so they count straight away
 * @param {{entries: Array<Object>, clues: Array<Object>}} additions rows as the server sync would send them
 */
dictionary.addToLocalDictionary = function (additions) {
    dictionary.worker.postMessage({ type: "addToLocalDictionary", entries: additions.entries, clues: additions.clues });
};

/** Asks whether word is already in a tome; callback(found) gets only the newest answer per key */
dictionary.isInTomeCallbacks = {};
dictionary.isInTomeLatest = {};
dictionary.isInTome = function (tomeId, word, key, callback) {
    const requestId = ++dictionary.lookupCounter;
    dictionary.isInTomeLatest[key] = requestId;
    dictionary.isInTomeCallbacks[requestId] = (found) => {
        if (dictionary.isInTomeLatest[key] === requestId) callback(found);
    };
    dictionary.worker.postMessage({ type: "isInTome", tomeId, word, requestId });
};

dictionary.lookupWordsByPattern = function (pattern, length, destination, format) {
    // Only the newest lookup for a destination may fill it: an older, slower one would show the wrong words
    dictionary.latestLookup[destination] = ++dictionary.lookupCounter;
    dictionary.worker.postMessage({
        type: "lookupByPattern",
        pattern: pattern.toUpperCase(),
        length: length,
        destination: destination,
        format: format,
        lookupId: dictionary.lookupCounter,
    });
    // dict_Worker.js returns message "regexResults" when complete
};
// #endregion

// #region MESSAGE LOOP
/** If the worker requests a fetch, this makes an AJAX call and sends the result back.
 *
 * @param {MessageEvent} e - The event object containing the message from the worker.
 */
dictionary.worker.onmessage = function (e) {
    const msg = e.data;
    switch (msg.type) {
        case "initialised":
            // Get subtype and send it to target function
            dictionary.initReturn(msg.subType, msg);
            break;
        case "fetch":
            dictionary.launchFetch(msg);
            break;
        case "regexResults":
            if (dictionary.isStaleLookup(msg)) break;
            dictionary.populateSuggestedWords(msg.results, msg.totalMatches, msg.destination, msg.format);
            break;
        case "tomeClueResults":
            if (dictionary.isStaleLookup(msg)) break;
            dictionary.populateSuggestedClues(msg.results, msg.destination);
            break;
        case "syncIncompleteEntries":
            // Update the UI
            $("#status-bar").html(
                "Synchronised " +
                    msg.count +
                    " words <i class='bi bi-info-square-fill' title='Synchronising the full dictionary happens once per browser and will take several minutes to an hour.'></i>"
            );
            // Now trigger the next partial sync
            dictionary.worker.postMessage({
                type: "continueSyncEntries",
                root_path: root_path,
            });
            break;
        case "syncCompleteEntries":
            // Update the UI
            $("#status-bar").html("Dictionary-entry sync complete");
            dictionary.entries_sync_complete = true;
            dictionary.onEntriesSynced?.();
            // Now trigger the clue sync process
            dictionary.worker.postMessage({
                type: "continueSyncClues",
                root_path: root_path,
            });
            break;
        case "syncIncompleteClues":
            // Update the UI
            $("#status-bar").html(
                "Synchronised " +
                    msg.count +
                    " clues <i class='bi bi-info-square-fill' title='Synchronising the full clue list happens once per browser but should be fairly speedy.'></i>"
            );
            // Now trigger the next partial sync
            dictionary.worker.postMessage({
                type: "continueSyncClues",
                root_path: root_path,
            });
            break;
        case "syncCompleteClues":
            // Update the UI
            $("#status-bar").html("Full dictionary sync complete");
            dictionary.clues_sync_complete = true;
            break;
        case "anagramResults":
            dictionary.showAnagrams(msg.results);
            break;
        case "feasibilityResults":
            dictionary.onFeasibilityResults?.(msg);
            break;
        case "isInTomeResult":
            dictionary.isInTomeCallbacks[msg.requestId]?.(msg.found);
            delete dictionary.isInTomeCallbacks[msg.requestId];
            break;
        default:
            console.log("Unexpected message " + msg.type + " sent to dict_master.js");
            break;
    }
};
// #endregion

// #region ANAGRAM FUNCTIONS
/**
 * Requests anagrams of sourceWord from the worker.
 * @param {string} sourceWord - the word to find anagrams of
 * @param {string[]} [excludeWords] - words to leave out of the results entirely
 */
dictionary.getAnagrams = function (sourceWord, excludeWords = []) {
    // Abort any in-progress anagram search before starting a new one
    dictionary.worker.postMessage({
        type: "abortAnagrams",
    });
    dictionary.worker.postMessage({
        type: "getAnagrams",
        sourceWord: sourceWord,
        excludeWords: excludeWords,
    });
};

/**
 * Splits a free-text "exclude words" field into individual uppercase words.
 * Accepts space- and/or comma-separated input.
 * @param {string} text
 * @returns {string[]}
 */
dictionary.parseExcludeWords = function (text) {
    return (text || "")
        .split(/[\s,]+/)
        .map((w) => w.trim().toUpperCase())
        .filter((w) => w.length > 0);
};

dictionary.showAnagrams = function (results) {
    // TODO - MED replace , with space in s
    const rows = results
        .map(
            (s) =>
                `<tr><td class="suggested-clue-text-item" data-word="${s.join(" ").toLowerCase()}">` +
                `${s.join(" ").toUpperCase()}</td></tr>`
        )
        .join("");
    $(".anagram-results-tbody").html(rows);
};
// #endregion

// #region DEFINITIONS
/** Cache of word definitions keyed by lowercase word */
dictionary.definitionCache = {};

/**
 * Fetches a definition for the given word from the Free Dictionary API.
 * Results are cached to avoid repeat network calls.
 * @param {string} word - The word to define (case-insensitive)
 * @param {function(string): void} callback - Called with an HTML string of the definition
 */
dictionary.getDefinition = function (word, callback) {
    const key = word.toLowerCase();
    if (dictionary.definitionCache[key] !== undefined) {
        callback(dictionary.definitionCache[key]);
        return;
    }
    $.getJSON("https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(key))
        .done(function (data) {
            const lines = [];
            if (data && data.length) {
                const entry = data[0];
                (entry.meanings || []).slice(0, 3).forEach(function (meaning) {
                    const def = meaning.definitions && meaning.definitions[0];
                    if (def) {
                        lines.push("<em>" + meaning.partOfSpeech + "</em>: " + def.definition);
                    }
                });
            }
            const html = lines.length ? lines.join("<br>") : "No definition found.";
            dictionary.definitionCache[key] = html;
            callback(html);
        })
        .fail(function () {
            const html = "No definition found.";
            dictionary.definitionCache[key] = html;
            callback(html);
        });
};

/**
 * Attaches definition popovers to suggested-word-list-item cells via event delegation.
 * Call once after the document is ready.
 */
dictionary.initDefinitionPopovers = function () {
    // NB - this app loads plain bootstrap.bundle.min.js alongside jQuery (see index.php),
    // not a jQuery-Bootstrap plugin bridge, so popovers must go through the vanilla
    // bootstrap.Popover API (same convention as the bootstrap.Modal usage elsewhere,
    // e.g. crossword_edit.js) rather than $(...).popover(...).
    $(document).on("mouseenter", "td.suggested-word-list-item", function () {
        const el = this;
        let pop = bootstrap.Popover.getInstance(el);
        if (pop) {
            pop.show();
            return;
        }
        const word = $(el).text().trim().replace(/\s+/g, " ");
        // Initialise with a loading message, then update once data arrives
        pop = new bootstrap.Popover(el, {
            content: "Loading…",
            html: true,
            trigger: "manual",
            placement: "right",
            container: "body",
        });
        pop.show();
        dictionary.getDefinition(word, function (html) {
            const instance = bootstrap.Popover.getInstance(el);
            if (instance) {
                instance._config.content = html;
                // Update the visible popover body if it is still showing
                const tip = instance.tip;
                if (tip) {
                    const body = tip.querySelector(".popover-body");
                    if (body) body.innerHTML = html;
                }
            }
        });
    }).on("mouseleave", "td.suggested-word-list-item", function () {
        const pop = bootstrap.Popover.getInstance(this);
        if (pop) pop.hide();
    });
};
// #endregion

// #region DOCUMENT READY
/**
 * Initiates the sync process when the DOM is ready.
 * Fires off a number of init.x messages, prompting
 * a bunch of initialisation routines.
 * Sync commences properly when they are all complete
 */
$(document).ready(function () {
    dictionary.multiPartInit(["tomeList", "syncMetadata"], dictionary.initReturn);
    dictionary.initDefinitionPopovers();
});
// #endregion

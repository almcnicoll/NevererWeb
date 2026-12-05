// Global variables
var rows = 0;
var cols = 0;
var selectedClue = 0;
var ajaxCallId = 0;
var ajaxCalls = new Object();
var ajaxErrorsCount = 0;
var clueZoomLevel = 100;

// Constants
const FLAG_CONFLICT = 1;

//#region Utility methods
/**
 *
 * @param {Array} arr the array to search
 * @param {*} value the value to remove if found
 * @returns {bool} whether the value was found and removed
 */
function removeFromArray(arr, value) {
    var index = arr.indexOf(value);
    if (index > -1) {
        arr.splice(index, 1);
        return true; // We removed it
    }
    return false; // Nothing to remove
}
/**
 * Retrieves data from the specified form(s) in a single object
 * @param {string} selector the selector of the form to serialize
 * @param {mixed} stripPrefix the string id to strip off the front of field names or {false} to not strip anything
 * @returns {Object} the data in object form
 */
function serializeForm(selector, stripPrefix = false) {
    // Retrieve and check selector
    var data = new Object();
    var forms = $(selector);
    if (forms.length == 0) {
        return data;
    }
    for (var i = 0; i < forms.length; i++) {
        var form = forms[i];
        var tagName = $(form).prop("tagName");
        if (tagName !== undefined && tagName.toUpperCase() == "FORM") {
            // Only work with <form> tags
            $(form)
                .find("input,select,textarea")
                .each(function () {
                    var key = $(this).attr("name");
                    if (key === undefined) {
                        key = $(this).attr("id");
                    }
                    if (key !== undefined) {
                        // There's either a name or an id
                        if (stripPrefix) {
                            if (key.slice(0, stripPrefix.length) == stripPrefix) {
                                key = key.slice(stripPrefix.length);
                            }
                        }
                        if (this.disabled) return; // as a real form submit would
                        // Special handling for checkboxes
                        if (this.type === "checkbox") {
                            if (!this.checked) {
                                return; // Don't include unchecked checkboxes
                            }
                        }
                        data[key] = $(this).val();
                    }
                });
        }
    }
    return data;
}

/**
 * Used to work out how much to increase destPos by in the light of spaces/hyphens/etc in the string
 * @param {*} spaced
 * @param {*} destPos
 * @returns
 */
function increaseSpacedPos(spaced, destPos) {
    let count = 0; // number of letters we've matched so far
    for (let i = 0; i < spaced.length; i++) {
        let chkLetter = spaced[i].toLowerCase();
        if (chkLetter == "?" || (chkLetter >= "a" && chkLetter <= "z")) {
            if (count === destPos) {
                return i; // index in spaced string
            }
            count++;
        }
    }
    return spaced.length; // if destPos is at the end
}
//#endregion

//#region Ajax handling

/**
 *
 * @param {string} method 'get' or 'post'
 * @param {string} url the URL to call
 * @param {*} data the data to pass
 * @param {function} done the function to call on success
 * @param {function} fail the function to call on failure
 * @param {function} always the function to call on both success and failure
 */
function makeAjaxCall(method, url, data = null, done = null, fail = null, always = null) {
    method = method.toLowerCase();
    if (method != "get" && method != "post") {
        throw new Error("Invalid method specified");
    }
    // Assign an id
    var aId = ++ajaxCallId;
    // Add UI cue
    //$('#ajaxCount').css('width',(ajaxCalls.length + 1)*20);
    $("#ajaxCount").css("width", (Object.keys(ajaxCalls).length + 1) * 20);
    // Manage any null args
    if (always == null) {
        always = function () {};
    }
    if (done == null) {
        done = function () {};
    }
    if (fail == null) {
        fail = function () {};
    }
    // Add call to queue and make the call
    switch (method) {
        case "get":
            ajaxCalls[aId] = $.get({ url: url, data: data })
                .done(done)
                .fail(fail)
                .always(always)
                .always(handleAjaxReturn);
            break;
        case "post":
            ajaxCalls[aId] = $.post({ url: url, data: data })
                .done(done)
                .fail(fail)
                .always(always)
                .always(handleAjaxReturn);
            break;
    }
    ajaxCalls[aId].aId = aId; // So we can handle the return
}

/**
 * handles the return of an ajax call: the argument order depends on whether the call was successful
 * The signature is function( data|jqXHR, textStatus, jqXHR|errorThrown ) { }
 * @param {mixed} arg1 the first argument - either the data returned or the jqXHR object
 * @param {string} textStatus the status message
 * @param {mixed} arg3 the third argument - either the jqXHR object or the error thrown
 */
function handleAjaxReturn(arg1, textStatus, arg3) {
    // Assign vars
    var jqXHR = textStatus == "success" ? arg3 : arg1;
    var data = textStatus == "success" ? arg1 : null;
    var errorThrown = textStatus == "success" ? null : arg3;
    // Manage success/failure in UI
    switch (textStatus) {
        case "failure":
            ajaxErrorsCount++;
            if (ajaxErrorsCount > 5) {
                var newline = "\n";
                errorThrown = `Please check your internet connection.${newline}${errorThrown}`;
            }
            makeToast(errorThrown, "error");
            break;
        case "success":
            ajaxErrorsCount = 0;
            break;
    }
    // Remove UI cue
    delete ajaxCalls[jqXHR.aId];
    //$('#ajaxCount').css('width',(ajaxCalls.length)*20);
    $("#ajaxCount").css("width", Object.keys(ajaxCalls).length * 20);
}

/**
 * Adds (or removes) a background task that isn't an ajax call - e.g. a web-worker job - to the #ajaxCue indicator
 * @param {string} key a name for the task (one indicator slot per key)
 * @param {boolean} running whether the task is now running
 */
function setBackgroundTask(key, running) {
    if (running) {
        ajaxCalls[key] = { aId: key };
    } else {
        delete ajaxCalls[key];
    }
    $("#ajaxCount").css("width", Object.keys(ajaxCalls).length * 20);
}

/**
 * Handles ajax errors, displaying them to the user
 * @param {string} json the error(s) to display, as JSON
 */
function displayAjaxError(json) {
    let obj;
    // Parse if json is a string
    if (typeof json === "string") {
        obj = JSON.parse(json);
    } else {
        obj = json;
    }
    // Get the properties and build a string
    let text = "";
    for (var prop in obj) {
        if (text != "") {
            text += "\n";
        }
        text += prop + ": " + obj[prop];
    }
    // Now show the toast
    makeToast(text);
}

/**
 * Triggers selecting a clue
 * @param {Event} event
 */
function clueRowClickHandler(e) {
    e.preventDefault();
    let tr = $(e.currentTarget).closest("tr.clue-row");
    /*let orientation = tr.data("clue-orientation");
  let number = tr.data("clue-number");*/
    let clueId = tr.data("placed-clue-id");
    selectClue(clueId);
}

//#endregion

//#region startup
$(document).ready(
    /** On-load actions here */
    function () {
        // Set variables
        rows = $("#crossword-edit tr").length;
        cols = $("#crossword-edit tr").first().children("td").length;

        // Set up modal events
        $("div.modal").each(function () {
            if ($(this).find(".focussed-input").length > 0) {
                var div = $(this)[0];
                var inp = $(this).find(".focussed-input")[0];
                div.addEventListener("shown.bs.modal", function () {
                    inp.focus();
                });
            }
        });
        $("div.modal form").on("keypress", function (eventObject) {
            if (eventObject.which == 13) {
                $(this).parents("div.modal").find(":submit").trigger("click");
                eventObject.preventDefault = true;
            }
        });

        // Individual actions
        $("#new-clue-default").on("click", createClue);
        $("#edit-clue-default").on("click", editClue);
        $("#edit-settings-default").on("click", editSettings);
        $("#save-template-default").on("click", saveTemplate);
        $("td.crossword-grid-square").on("click", toggleSelect);
        $("td.crossword-grid-square").on("contextmenu", gridSquareRightClickHandler);
        $("#context-menu-menu-grid-square .dropdown-item").on("click", gridSquareMenuClickHandler);
        $(document).on("click", "tr.clue-row, tr.clue-row td, tr.clue-row span", clueRowClickHandler);
        $(".alters-trim").on("change", updateTrims);
        $("#print__Trigger").on("click", function () {
            window.print();
        });
        $(".zoom-link").on("click", clueListZoom);

        // Word-list updaters
        $("input#new-clue-answer").on("change", checkForSuggestWordListRefresh);
        $("input#edit-clue-answer").on("change", checkForSuggestWordListRefresh);
        $("input#new-clue-answer, input#edit-clue-answer").on("input change", function () {
            checkWordInDictionary(this.id.split("-")[0]);
        });
        // Saving the clue implies saving the word (unless it's already there); no word, no clue
        $("input.save-tome-clue").on("change", function () {
            const entryBox = $(this).closest("form").find("input.save-tome-entry");
            if (this.checked && !entryBox.prop("disabled")) entryBox.prop("checked", true);
        });
        $("input.save-tome-entry").on("change", function () {
            if (!this.checked) $(this).closest("form").find("input.save-tome-clue").prop("checked", false);
        });
        $("#new-clue").on("click", "td.suggested-word-list-item", function () {
            $("#new-clue-answer").val($(this).text());
            $("#new-clue-answer")[0].focus();
        });
        $("#edit-clue").on("click", "td.suggested-word-list-item", function () {
            $("#edit-clue-answer").val($(this).text());
            $("#edit-clue-answer")[0].focus();
        });
        $("#new-clue").on("click", "td.suggested-clue-text-item", function () {
            $("#new-clue-clue").val((i, v) => v + $(this).text());
            $("#new-clue-clue")[0].focus();
        });
        $("#edit-clue").on("click", "td.suggested-clue-text-item", function () {
            $("#edit-clue-clue").val((i, v) => v + $(this).text());
            $("#edit-clue-clue")[0].focus();
        });
        $("#new-clue").on("click", "i.tome-clue", function (e) {
            e.stopPropagation();
            $("#new-clue-clue").val($(this).attr("title"));
            $("#new-clue-clue")[0].focus();
        });
        $("#edit-clue").on("click", "i.tome-clue", function (e) {
            e.stopPropagation();
            $("#edit-clue-clue").val($(this).attr("title"));
            $("#edit-clue-clue")[0].focus();
        });
        $(".accordion-item_0").on("shown.bs.collapse", function () {
            $(this).find(".anagram-search")[0].focus();
        });

        // Refresh data
        refreshGrid();
        refreshClueList();

        $(".anagram-search, .anagram-exclude").on("change", function () {
            var $container = $(this).closest("div.container");
            var sourceWord = $container.find(".anagram-search").val().toUpperCase();
            if (sourceWord.length === 0) return; // nothing to search for yet
            var excludeWords = dictionary.parseExcludeWords($container.find(".anagram-exclude").val());
            $container.find("tbody").prepend("<tr><td style='font-style:italic;'>searching...</td></tr>");
            dictionary.getAnagrams(sourceWord, excludeWords);
        });
    },
);
//#endregion

//#region page-refreshing
/**
 * Updates the UI grid with the supplied crossword data
 * @param {string} json the JSON string of GridSquare objects to refresh
 * @returns {void}
 */
function updateGridSquares(json) {
    // Loop through the list of grid squares, updating as we go
    // NB - json comes in as a multidimensional array ([row][col])
    all_squares = JSON.parse(json);
    // TODO - caught errors will return errors here - consider throwing them with a 400/500 error server-side - otherwise they need managing here - rudimentary method below
    if (all_squares.hasOwnProperty("errors")) {
        displayAjaxError(json);
        return;
    }
    for (var y in all_squares) {
        for (var x in all_squares[y]) {
            var square = all_squares[y][x];
            var sq = $("#square-" + y + "-" + x);
            if (square.black_square) {
                sq.addClass("black-square");
            } else {
                sq.removeClass("black-square");
            }
            if (square.clue_number === null) {
                sq.children(".clue-number").text("");
            } else {
                sq.children(".clue-number").text(square.clue_number);
            }
            if (square.flags & FLAG_CONFLICT) {
                sq.addClass("conflict");
            } else {
                sq.removeClass("conflict");
            }
            // NB for the data() calls below, we want to set attr() too, so that we can use jQuery attribute selectors later
            sq.data("placed-clue-ids", square.placed_clue_ids.join(",")).attr(
                "data-placed-clue-ids",
                square.placed_clue_ids.join(","),
            );
            sq.data("has-across-clue", (square.intersects & 1) > 0).attr(
                "data-has-across-clue",
                (square.intersects & 1) > 0,
            );
            sq.data("has-down-clue", (square.intersects & 2) > 0).attr(
                "data-has-down-clue",
                (square.intersects & 2) > 0,
            );
            var letter = square.letter == "" ? "&nbsp;" : square.letter;
            sq.children(".letter-holder").html(letter);
        }
    }

    if (selectedClue != 0) {
        selectClue(selectedClue);
    }
    feasibility.schedule();
}
/**
 * Updates the clue list with the specified clues
 * @param {string} json the JSON string of PlacedClue objects to refresh
 * @param {boolean} removeMissing whether to remove any clues that aren't in the list (desirable when updating entire list)
 * @returns {void}
 */
function updateClueList(json, removeMissing = true) {
    // Loop through the list of PlacedClues, updating as we go
    // NB - json comes in as a multidimensional array ([row][col])
    allClues = JSON.parse(json);
    // TODO - caught errors will return errors here - consider throwing them with a 400/500 error server-side - otherwise they need managing here - rudimentary method below
    if (allClues.hasOwnProperty("errors")) {
        displayAjaxError(json);
        return;
    }
    var lastOrientation = "";
    var lastClueNumber = 0;
    // unusedIds stores ids of rows which haven't been created/updated, and which should therefore be deleted
    // speciifying in #clue-list table is KEY, otherwise template rows are removed!
    var unusedIds = $.map($("#clue-list .clue-row"), function (n, i) {
        return n.id;
    });
    // Clues should be in order - all across and then all down
    for (var i in allClues) {
        var pClue = allClues[i];
        var pcId = pClue.id;
        var num = pClue.place_number;
        var ori = pClue.orientation;
        if (ori !== lastOrientation) {
            lastClueNumber = 0;
            lastOrientation = ori;
        } // Change of orientation = back to the start of numbering
        var id = ori + "-" + num;
        var clueRow = $("tr#" + id + ".clue-row");
        if (clueRow.length > 0) {
            // We have this clue already - update it
            clueRow.find(".clue-number").text(num); // Update number
            if (pClue.clue.question == null || pClue.clue.question == "") {
                clueRow.find(".clue-question").html("<i>" + pClue.clue.answer + "</i>"); // Update question text with answer in italics
            } else {
                clueRow
                    .find(".clue-question")
                    .html(
                        `<span class="clue-question">${pClue.clue.question}</span><span class="clue-pattern"> ${pClue.clue.pattern}</span>`,
                    ); // Update question text
            }
            //unusedIds.removeByValue(id); // And remove it from unused list
            removeFromArray(unusedIds, id);
        } else {
            // We need to add this clue
            var tbody_container = $("#clues-" + ori + "-container");
            var insertBefore = false;
            tbody_container.find("tr.clue-row").each(function () {
                if (insertBefore === false) {
                    // Let's look for a row where our insert clue-number is lower then the row clue-number
                    if ($(this).data("clue-number") > num) {
                        insertBefore = $(this).attr("id");
                    }
                }
            });
            // Create the row
            var newRow = $("tr#clue-row-template")
                .clone()
                .attr("id", id)
                .data("clue-orientation", ori)
                .data("clue-number", num)
                .data("placed-clue-id", pcId)
                .attr("data-clue-orientation", ori)
                .attr("data-clue-number", num)
                .attr("data-placed-clue-id", pcId);
            newRow.find(".clue-number").text(num);
            if (pClue.clue.question == null || pClue.clue.question == "") {
                newRow.find(".clue-question").html("<i>" + pClue.clue.answer + "</i>"); // Update question text with answer in italics
            } else {
                newRow
                    .find(".clue-question")
                    .html(
                        `<span class="clue-question">${pClue.clue.question}</span><span class="clue-pattern"> ${pClue.clue.pattern}</span>`,
                    ); // Update question text
            }
            if (insertBefore === false) {
                // No clues to put before, so add it at the end
                tbody_container.append(newRow);
            } else {
                // Insert before the specified clue
                newRow.insertBefore("#" + insertBefore);
            }
        }
    }
    if (removeMissing) {
        for (var i in unusedIds) {
            $("#" + unusedIds[i]).remove();
        }
    }
    feasibility.rememberClues(allClues, removeMissing);
    feasibility.schedule();
}
/**
 * Updates the specified clues in the list, without altering any others
 * @param {string} json the JSON string of the PlacedClue object to refresh
 */
function updateClues(json) {
    updateClueList(json, false);
}
//#endregion

//#region request functions
/**
 * Retrieves the latest contents of the grid within the specified (0-based) coordinates
 * @param {int} xMin the minimum column (inclusive) to retrieve
 * @param {int} xMax the maximum column (inclusive) to retrieve
 * @param {int} yMin the minimum row (inclusive) to retrieve
 * @param {int} yMax the maximum row (inclusive) to retrieve
 */
function refreshPartialGrid(xMin, xMax, yMin, yMax) {
    // Make the request
    var url =
        root_path +
        "/grid/*/get/" +
        crossword_id +
        "?domain=ajax&xMin=" +
        xMin +
        "&yMin=" +
        yMin +
        "&xMax=" +
        xMax +
        "&yMax=" +
        yMax;
    makeAjaxCall("get", url, null, updateGridSquares);
}

/**
 * Refreshes the entire crossword grid
 */
function refreshGrid() {
    refreshPartialGrid(0, cols - 1, 0, rows - 1);
}

/**
 * Refreshes the entire list of clues
 * @returns {void}
 */
function refreshClueList() {
    // Make the request
    var url = root_path + "/placed_clue/*/list/" + crossword_id + "?domain=ajax";
    makeAjaxCall("get", url, null, updateClueList);
}

/** Refreshes the clue list and grid */
function refreshAll() {
    refreshClueList();
    refreshGrid();
}

/**
 * Refreshes the specified clue
 * @param {int} id the id of the placedclue to refresh
 * @returns {void}
 */
function refreshClue(id) {
    // Make the request
    var url = root_path + "/placed_clue/*/get/" + id + "?domain=ajax";
    makeAjaxCall("get", url, null, updateClues);
}
//#endregion

//#region data-handling
/**
 * Flags an input as being problematic with a border highlight and an explanatory message
 * @param {string} selector the jQuery selector for the field(s) to highlight
 * @param {string} message the message to display underneath the field, as plain text or HTML
 * @returns {void}
 */
function fieldProblem(selector, message) {
    $(selector).each(function () {
        $(this).addClass("is-invalid");
        if ($(this).siblings(".error-explain").length == 0) {
            $("<div class='error-explain invalid-feedback'>&nbsp;</div>").insertAfter($(this));
        }
        $(this).siblings(".error-explain").html(message);
    });
}

/**
 * Takes the return from a placed_clue/find call and uses it to populate the edit form
 * @param {string} data the JSON string returned by the ajax call
 */
function populateEditForm(data) {
    // Parse returned array
    var arr = JSON.parse(data);
    // Retrieve primary clue
    var pc = arr["original"];
    var c = pc["clue"];
    // Parse additional (symmetry) clues
    var addClues = arr["additional"];
    var symClues;
    if ("_list" in addClues) {
        symClues = arr["additional"]["_list"];
    } else {
        symClues = Array();
    }
    var symClueTexts = new Array();
    for (var i = 0; i < symClues.length; i++) {
        var symClue = symClues[i];
        symClueTexts.push(symClue.place_number + " " + symClue.orientation);
    }
    var symClueText = symClueTexts.join(", ");

    // Parse intersecting clues
    var intCluesList = arr["intersecting"];
    if ((!intCluesList) instanceof Array) {
        intCluesList = Array();
    }
    for (var ii = 0; ii < intCluesList.length; ii++) {
        // Work out where it overlaps
        var intClue = intCluesList[ii];
        var srcPos; // 0-based position in the source/donor (intersecting) clue
        var destPos; // 0-based position in the dest/target (editing) clue
        if (pc.orientation == "across" && intClue.orientation == "down") {
            srcPos = pc.y - intClue.y;
            destPos = intClue.x - pc.x;
        } else if (pc.orientation == "down" && intClue.orientation == "across") {
            srcPos = pc.x - intClue.x;
            destPos = intClue.y - pc.y;
        }

        // Only do the replacement if we've got an actual letter (not a question mark etc.)
        var intersectLetter = intClue.clue.bare_letters.substr(srcPos, 1).toUpperCase();
        if (intersectLetter >= "A" && intersectLetter <= "Z") {
            // Work outwhere to put it in c.answer, allowing for punctuation and spaces
            destPos = increaseSpacedPos(c.answer, destPos);
            // This should ensure we use the right part of the intersecting clue, even if there's punctuation and spaces in it
            c.answer =
                c.answer.substr(0, destPos) +
                intClue.clue.bare_letters.substr(srcPos, 1).toUpperCase() +
                c.answer.substr(destPos + 1);
        }
    }

    // Put those variables into the modal form
    $("#edit-clue input#edit-clue-id").val(pc.id);
    $("#edit-clue input#edit-clue-row").val(pc.y);
    $("#edit-clue input#edit-clue-col").val(pc.x);
    $("#edit-clue select#edit-clue-orientation").val(pc.orientation);
    $("#edit-clue input#edit-clue-answer").val(c.answer.toUpperCase());
    // Only pre-fill the anagram finder from a complete answer: it ignores '?', so a partial one is wasted work
    if (c.answer.includes("?")) {
        $("#edit-clue .anagram-search").val("");
        $("#edit-clue .anagram-results-tbody").empty();
    } else {
        $("#edit-clue .anagram-search").val(c.answer.toUpperCase());
        $("#edit-clue .anagram-search").trigger("change");
    }
    $("#edit-clue input#edit-clue-answer").data("old-answer", c.answer);
    checkWordInDictionary("edit");
    $("table.word-list tbody td").remove();
    $("#edit-clue-suggested-words-pattern").text(c.answer);
    $("#edit-clue input#edit-clue-clue").val(c.question);
    $("#edit-clue input#edit-clue-explanation").val(c.explanation);
    feasibility.requestSuggestions(pc.id);
    refreshSuggestedWordList("edit");
    // Symmetry clues message
    if (symClueTexts.length == 0) {
        $("#form-edit-clue-affected-clues-warning").hide();
        $("#form-edit-clue-affected-clues-details").text("");
    } else {
        $("#form-edit-clue-affected-clues-details").text(symClueText);
        $("#form-edit-clue-affected-clues-warning").show();
    }
    new bootstrap.Modal("#edit-clue").toggle();
    $("#edit-clue #edit-clue-answer").focus();
}
/**
 * Disables the "save word" box while the answer is already in the user's default dictionary
 * @param {string} context "new" or "edit"
 */
function checkWordInDictionary(context) {
    const box = $("#" + context + "-clue-save-tome-entry");
    const note = box.closest("form").find(".already-in-dictionary");
    const answer = ($("#" + context + "-clue-answer").val() || "").trim();
    const show = (found) => {
        box.prop("disabled", found || !defaultDictionary);
        note.toggleClass("d-none", !found);
    };
    if (!defaultDictionary || answer === "" || answer.includes("?")) return show(false);
    dictionary.isInTome(defaultDictionary, answer, context, show);
}

/**
 * After a clue is created or updated: puts anything it added to the user's dictionary into the local
 * word cache straight away (no waiting for the next sync), then refreshes the grid
 * @param {string} data the JSON response from placed_clue create/update
 */
function clueSaved(data) {
    let additions = null;
    try {
        additions = JSON.parse(data).dictionary_additions;
    } catch (e) {}
    if (additions && (additions.entries.length > 0 || additions.clues.length > 0)) {
        dictionary.addToLocalDictionary(additions);
        if (additions.entries.length > 0) {
            makeToast("Added " + additions.entries.map((e) => e.word).join(", ") + " to your dictionary", "success");
        }
    }
    refreshAll();
}

/** Triggers the AJAX to create a clue from the new-clue modal */
function createClue() {
    // Populate vars for validation (don't need them for saving as form is serialized)
    var row = $("#new-clue-row").val();
    var col = $("#new-clue-col").val();
    var answer = $("#new-clue-answer").val();

    // Clear previous validation feedback
    $("#new-clue").find("form").find(".is-invalid").removeClass("is-invalid");
    $("#new-clue").find("form").find(".error-explain").remove();
    // Perform new validation
    if (!$.isNumeric(row)) {
        fieldProblem("#new-clue-row", "This field must be a number.");
        return;
    }
    if (!$.isNumeric(col)) {
        fieldProblem("#new-clue-col", "This field must be a number.");
        return;
    }
    if (answer.length == 0) {
        fieldProblem("#new-clue-answer", "This field must not be blank.");
        return;
    }
    var pattern = getAnswerPattern(answer);
    if (pattern === null) {
        fieldProblem("#new-clue-answer", "This field must not be blank.");
        return;
    }
    $("#new-clue-pattern").val(pattern);

    // Now fire off the request
    var url = root_path + "/placed_clue/*/create/" + crossword_id + "?domain=ajax";
    var formData = serializeForm("#new-clue form", "new-clue-");
    makeAjaxCall("post", url, formData, clueSaved, displayAjaxError);

    // If all else is fine, hide the modal
    bootstrap.Modal.getInstance(document.getElementById("new-clue")).hide();
}

/** Triggers the AJAX to create a clue from the edit-clue modal */
function editClue() {
    // Populate vars for validation (don't need them for saving as form is serialized)
    var id = $("#edit-clue-id").val();
    var row = $("#edit-clue-row").val();
    var col = $("#edit-clue-col").val();
    var answer = $("#edit-clue-answer").val();

    // Clear previous validation feedback
    $("#edit-clue").find("form").find(".is-invalid").removeClass("is-invalid");
    $("#edit-clue").find("form").find(".error-explain").remove();
    // Perform edit validation
    if (!$.isNumeric(row)) {
        fieldProblem("#edit-clue-row", "This field must be a number.");
        return;
    }
    if (!$.isNumeric(col)) {
        fieldProblem("#edit-clue-col", "This field must be a number.");
        return;
    }
    if (answer.length == 0) {
        fieldProblem("#edit-clue-answer", "This field must not be blank.");
        return;
    }
    var pattern = getAnswerPattern(answer);
    if (pattern === null) {
        fieldProblem("#edit-clue-answer", "This field must not be blank.");
        return;
    }
    $("#edit-clue-pattern").val(pattern);

    // Now fire off the request
    var url = root_path + "/placed_clue/*/update/" + id + "?domain=ajax";
    var formData = serializeForm("#edit-clue form", "edit-clue-");
    makeAjaxCall("post", url, formData, clueSaved, displayAjaxError);

    // If all else is fine, hide the modal
    bootstrap.Modal.getInstance(document.getElementById("edit-clue")).hide();
}

/** Updates the trim_... fields with the appropriate values, based on other values changing on the form */
function updateTrims() {
    // Calcs
    var old_rows = $("#edit-settings-old_rows").val();
    var new_rows = $("#edit-settings-rows").val();
    var trim_top = $("#edit-settings-trim_top").val();
    var row_increase = new_rows - old_rows;
    trim_bottom = 0 - row_increase - trim_top;
    var old_cols = $("#edit-settings-old_cols").val();
    var new_cols = $("#edit-settings-cols").val();
    var trim_left = $("#edit-settings-trim_left").val();
    var col_increase = new_cols - old_cols;
    trim_right = 0 - col_increase - trim_left;
    // Update fields
    $("#edit-settings-trim_bottom").val(trim_bottom);
    $("#edit-settings-trim_right").val(trim_right);
}

/** Triggers the AJAX to create a clue from the new-clue modal */
function editSettings() {
    // Populate vars for validation (don't need them for saving as form is serialized)
    var id = $("#edit-settings-id").val();
    rows = $("#edit-settings-rows").val();
    cols = $("#edit-settings-cols").val();
    var title = $("#edit-settings-title").val();

    // Clear previous validation feedback
    $("#edit-settings").find("form").find(".is-invalid").removeClass("is-invalid");
    $("#edit-settings").find("form").find(".error-explain").remove();
    // Perform edit validation
    if (!$.isNumeric(rows)) {
        fieldProblem("#edit-settings-rows", "This field must be a number.");
        return;
    }
    if (!$.isNumeric(cols)) {
        fieldProblem("#edit-settings-cols", "This field must be a number.");
        return;
    }
    if (title.length == 0) {
        fieldProblem("#edit-settings-title", "This field must not be blank.");
        return;
    }

    // Now fire off the request
    var url = root_path + "/crossword/*/update/" + id + "?domain=ajax";
    var formData = serializeForm("#edit-settings form", "edit-settings-");
    makeAjaxCall("post", url, formData, refreshAll, displayAjaxError);

    // If all else is fine, hide the modal
    bootstrap.Modal.getInstance(document.getElementById("edit-settings")).hide();
}

/** Triggers the AJAX to save the crossword's grid as a template */
function saveTemplate() {
    var name = $.trim($("#save-template-name").val());

    $("#save-template").find("form").find(".is-invalid").removeClass("is-invalid");
    $("#save-template").find("form").find(".error-explain").remove();
    if (name.length == 0) {
        fieldProblem("#save-template-name", "This field must not be blank.");
        return;
    }

    var url = root_path + "/template/*/create/" + crossword_id + "?domain=ajax";
    makeAjaxCall(
        "post",
        url,
        { name: name },
        function () {
            makeToast("Template saved. You'll find it under Templates.", "success");
        },
        function (jqXHR) {
            let message = "Could not save the template. Please try again later.";
            try {
                message = JSON.parse(jqXHR.responseText).errors || message;
            } catch (e) {}
            makeToast(message, "error");
        }
    );
    bootstrap.Modal.getInstance(document.getElementById("save-template")).hide();
}
//#endregion

//#region crossword functions
/**
 * Gets the pattern for the supplied clue, in the form "(n)", "(n,p)", "(n-p)" etc.
 * @param {string} answer the answer to the cryptic clue
 * @returns {string} the pattern for the clue or null if the answer is blank or invalid
 */
function getAnswerPattern(answer) {
    var reRemoves = /[^A-Z\s\-\?]+/gi; // NB includes question mark here, as it's used for unknowns
    var reSplitters = /[\s\-]+/gi;
    var reSplittersOnly = /^[\s\-]+$/gi;
    var working_answer = answer.replace(reRemoves, "");
    if (working_answer.length == 0) {
        return null;
    } // No valid letters
    if (reSplittersOnly.test(working_answer)) {
        return null;
    } // Only splitter characters
    var answer_parts = working_answer.split(reSplitters);
    var pattern_parts = new Array();
    for (var i in answer_parts) {
        pattern_parts[i] = answer_parts[i].length;
    }
    return "(" + pattern_parts.join(",") + ")";
}

/**
 * Checks the correct input to determine if a refresh is needed, and triggers it if so
 * @param {object} e the jQuery event object
 */
function checkForSuggestWordListRefresh(e) {
    $(this).val($(this).val().trim()); // Lose leading / trailing spaces
    var oldVal = $(this).data("old-answer");
    var newVal = $(this).val();
    if (newVal != oldVal) {
        $(this).data("old-answer", newVal);
        if (
            newVal !== null &&
            typeof newVal === "string" &&
            newVal.trim() !== "" &&
            getAnswerPattern(newVal) !== null
        ) {
            var id = $(this).attr("id");
            var parts = id.split("-");
            var context = parts[0];
            refreshSuggestedWordList(context);
            // Also update anagram field as long as it's visible and equal to old answer, and the new answer is complete
            var anagramField = $(this).closest("div.modal").find(".anagram-search");
            if (
                !newVal.includes("?") &&
                anagramField.length > 0 &&
                anagramField.is(":visible") &&
                (anagramField.val() == oldVal || anagramField.val() == "" || anagramField.val() == null)
            ) {
                anagramField.val(newVal);
                anagramField.trigger("change");
            }
        }
    }
}

/**
 * Updates the suggested word list based on the pattern
 * @param {string} context the modal context in which to refresh (new or edit)
 */
function refreshSuggestedWordList(context) {
    /** @type {string} */
    var pattern = "";
    var reNonAlphaQ = /[^A-Za-z?]+/gi;

    // Handle according to where/how it was called
    switch (context) {
        case "new":
            pattern = $("#new-clue input#new-clue-answer").val().replace(reNonAlphaQ, "");
            $("#new-clue-suggested-words-pattern").text(pattern);
            $("table.word-list tbody td").remove();
            // Handle possibility of dictionary sync not yet being complete
            if (!dictionary.entries_sync_complete) {
                // Offload to server method until dict sync complete
                $("#new-clue-suggested-words-tbody").html(
                    "<h5>Retrieving words will be slower while dictionary sync underway</h5>",
                );
                const url =
                    root_path + "/tome_entry/*/lookup?domain=ajax" + "&pattern=" + pattern + "&limit=null&offset=null";
                makeAjaxCall("get", url, null, function (data) {
                    parsedData = JSON.parse(data);
                    dictionary.populateSuggestedWords(
                        parsedData,
                        parsedData.length,
                        "#new-clue-suggested-words-tbody",
                        "table-row",
                    );
                });
                return;
            } else {
                dictionary.lookupWordsByPattern(
                    pattern,
                    pattern.length,
                    "#new-clue-suggested-words-tbody",
                    "table-row",
                );
                break;
            }
        case "edit":
            pattern = $("#edit-clue input#edit-clue-answer").val().replace(reNonAlphaQ, "");
            $("#edit-clue-suggested-words-pattern").text(pattern);
            $("table.word-list tbody td").remove();
            // Handle possibility of dictionary sync not yet being complete
            if (!dictionary.entries_sync_complete) {
                // Offload to server method until dict sync complete
                $("#edit-clue-suggested-words-tbody").html(
                    "<h5>Retrieving words will be slower while dictionary sync underway</h5>",
                );
                const url =
                    root_path + "/tome_entry/*/lookup?domain=ajax" + "&pattern=" + pattern + "&limit=null&offset=null";
                makeAjaxCall("get", url, null, function (data) {
                    parsedData = JSON.parse(data);
                    dictionary.populateSuggestedWords(
                        parsedData,
                        parsedData.length,
                        "#edit-clue-suggested-words-tbody",
                        "table-row",
                    );
                });
                return;
            } else {
                dictionary.lookupWordsByPattern(
                    pattern,
                    pattern.length,
                    "#edit-clue-suggested-words-tbody",
                    "table-row",
                );
                break;
            }
        default:
            throw new Exception("Invalid context '" + context + "' for refreshSuggestedWordList.");
            break;
    }
}
//#endregion

//#region UI-interaction
/**
 * Handles left-clicking a grid square:
 * If square is black, deselects everything
 * If square is white, selects its clue
 * If square is an intersection and a clue is already selected, selects the other intersecting clue
 */
function toggleSelect() {
    // Hide the right-click menu
    $("#context-menu-menu-grid-square").hide();
    // Handle left-click
    var cluesHereString = $(this).data("placed-clue-ids");
    if (cluesHereString === undefined || cluesHereString === "") {
        // Black square - deselect all clues
        selectClue(0);
    } else {
        // White square - see if we're already selecting a clue
        var cluesHere = cluesHereString.split(",");
        if (selectedClue == 0) {
            // No clue selected - select first in array
            selectClue(parseInt(cluesHere[0]));
        } else if (selectedClue == parseInt(cluesHere[0])) {
            // Clue selected is first in array - see if there's another that intersects
            if (cluesHere.length > 1) {
                // Yes there is - select that
                selectClue(parseInt(cluesHere[1]));
            }
        } else {
            // Clue selected isn't first in array - toggle back to first one
            selectClue(parseInt(cluesHere[0]));
        }
    }
}

/**
 * Selects the specified clue in the UI
 * @param {int} id the id of the clue to select, or 0 to select nothing
 * @returns void
 */
function selectClue(id = 0) {
    // Set variables
    selectedClue = id;
    var reSel = new RegExp("\\b" + id + "\\b"); // To allow for standalone numbers and comma-delimited ones, but not digits within larger numbers
    // Remove selection classes
    $(".crossword-grid-square").removeClass("ui-select");
    $(".clue-row").removeClass("ui-select");
    if (id == 0) {
        return;
    } // Nothing more to do if we're just deselecting - save some unneeded looping
    // Add selection classes
    // Grid squares
    $(".crossword-grid-square").each(function () {
        if (reSel.test($(this).data("placed-clue-ids"))) {
            $(this).addClass("ui-select");
        }
    });
    // Clue list
    $(".clue-row").each(function () {
        if ($(this).data("placed-clue-id") == id) {
            $(this).addClass("ui-select");
        }
    });
}

/**
 * Handles right-clicks or other context menu launches
 * @param {Event} eventObject the event containing the various metadata
 */
function gridSquareRightClickHandler(eventObject) {
    // Stop propagation and right-click handling
    eventObject.stopPropagation();
    eventObject.preventDefault();
    // Retrieve and store the trigger square (id is square-r-c)
    var parts = eventObject.currentTarget.id.split("-");
    $("#context-menu-menu-grid-square").data("trigger-row", parts[1]).data("trigger-col", parts[2]);
    // Check the validity of each item
    if (eventObject.currentTarget.classList.contains("black-square")) {
        $("#menu-grid-square-clear-grid-square").hide();
    } else {
        $("#menu-grid-square-clear-grid-square").show();
    }
    if ($(eventObject.currentTarget).data("has-across-clue")) {
        $("#menu-grid-square-new-clue-across").hide();
        $("#menu-grid-square-edit-clue-across").show();
        $("#menu-grid-square-delete-clue-across").show();
    } else {
        $("#menu-grid-square-new-clue-across").show();
        $("#menu-grid-square-edit-clue-across").hide();
        $("#menu-grid-square-delete-clue-across").hide();
    }
    if ($(eventObject.currentTarget).data("has-down-clue")) {
        $("#menu-grid-square-new-clue-down").hide();
        $("#menu-grid-square-edit-clue-down").show();
        $("#menu-grid-square-delete-clue-down").show();
    } else {
        $("#menu-grid-square-new-clue-down").show();
        $("#menu-grid-square-edit-clue-down").hide();
        $("#menu-grid-square-delete-clue-down").hide();
    }
    // Move and show menu
    $("#context-menu-menu-grid-square").css("left", eventObject.pageX).css("top", eventObject.pageY).show();
}

/**
 * Handles the clicking of any action from the GridSquareMenu context menu
 * @param {Event} eventObject
 */
function gridSquareMenuClickHandler(eventObject) {
    // Determine what was clicked
    var action = eventObject.currentTarget.id;
    switch (action) {
        case "menu-grid-square-new-clue-across":
            $("#new-clue input#new-clue-row").val($("#context-menu-menu-grid-square").data("trigger-row"));
            $("#new-clue input#new-clue-col").val($("#context-menu-menu-grid-square").data("trigger-col"));
            $("#new-clue select#new-clue-orientation").val("across");
            $("table.word-list tbody td").remove();
            new bootstrap.Modal("#new-clue").toggle();
            $("#new-clue #new-clue-clue").val("");
            $("#new-clue #new-clue-explanation").val("");
            $("#new-clue #new-clue-answer").trigger("focus").val("");
            checkWordInDictionary("new");
            break;
        case "menu-grid-square-new-clue-down":
            $("#new-clue input#new-clue-row").val($("#context-menu-menu-grid-square").data("trigger-row"));
            $("#new-clue input#new-clue-col").val($("#context-menu-menu-grid-square").data("trigger-col"));
            $("#new-clue select#new-clue-orientation").val("down");
            $("table.word-list tbody td").remove();
            new bootstrap.Modal("#new-clue").toggle();
            $("#new-clue #new-clue-clue").val("");
            $("#new-clue #new-clue-explanation").val("");
            $("#new-clue #new-clue-answer").trigger("focus").val("");
            checkWordInDictionary("new");
            break;
        case "menu-grid-square-edit-clue-across":
            // We need a database call to get PlacedClue from the square and orientation
            // Get vars
            var y = $("#context-menu-menu-grid-square").data("trigger-row");
            var x = $("#context-menu-menu-grid-square").data("trigger-col");
            var url =
                root_path +
                "/placed_clue/*/find/" +
                crossword_id +
                "?domain=ajax&orientation=across&x=" +
                x +
                "&y=" +
                y;
            makeAjaxCall("post", url, null, populateEditForm);
            break;
        case "menu-grid-square-edit-clue-down":
            // We need a database call to get PlacedClue from the square and orientation
            // Get vars
            var y = $("#context-menu-menu-grid-square").data("trigger-row");
            var x = $("#context-menu-menu-grid-square").data("trigger-col");
            var url =
                root_path + "/placed_clue/*/find/" + crossword_id + "?domain=ajax&orientation=down&x=" + x + "&y=" + y;
            makeAjaxCall("post", url, null, populateEditForm);
            break;
        case "menu-grid-square-clear-grid-square":
            // Get vars
            var y = $("#context-menu-menu-grid-square").data("trigger-row");
            var x = $("#context-menu-menu-grid-square").data("trigger-col");
            // Now fire off the request
            var url =
                root_path +
                "/grid/*/clear/" +
                crossword_id +
                "?domain=ajax&xMin=" +
                x +
                "&xMax=" +
                x +
                "&yMin=" +
                y +
                "&yMax=" +
                y;
            makeAjaxCall("post", url, null, refreshAll, displayAjaxError);
            break;
        case "menu-grid-square-delete-clue-across":
            // Get vars
            var y = $("#context-menu-menu-grid-square").data("trigger-row");
            var x = $("#context-menu-menu-grid-square").data("trigger-col");
            // Now fire off the request
            var url =
                root_path +
                "/placed_clue/*/delete/?domain=ajax&crossword_id=" +
                crossword_id +
                "&orientation=across&x=" +
                x +
                "&y=" +
                y;
            makeAjaxCall("post", url, null, refreshAll, displayAjaxError);
            break;
        case "menu-grid-square-delete-clue-down":
            // Get vars
            var y = $("#context-menu-menu-grid-square").data("trigger-row");
            var x = $("#context-menu-menu-grid-square").data("trigger-col");
            // Now fire off the request
            var url =
                root_path +
                "/placed_clue/*/delete/?domain=ajax&crossword_id=" +
                crossword_id +
                "&orientation=down&x=" +
                x +
                "&y=" +
                y;
            makeAjaxCall("post", url, null, refreshAll, displayAjaxError);
            break;
        default:
            makeToast("Not yet implemented!", "warning");
            break;
    }
    // Hide menu
    $("#context-menu-menu-grid-square").hide();
}

/**
 * Zooms the clue list in or out
 * @param {e} e the event object describing the event
 */
function clueListZoom(e) {
    e.preventDefault();
    // Select the correct element
    let targ = $(e.currentTarget);
    if (!targ.hasClass("zoom-link")) {
        targ = targ.closest(".zoom-link");
    }
    // Get the zoom direction
    const modifier = targ.data("zoom");
    clueZoomLevel += 5 * modifier;
    if (clueZoomLevel < 25) {
        clueZoomLevel = 25;
    }
    if (clueZoomLevel > 300) {
        clueZoomLevel = 300;
    }
    $(".clue-row td").css("font-size", clueZoomLevel + "%");
}
//#endregion

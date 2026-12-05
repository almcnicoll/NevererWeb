<?php
use Logging\LoggedError;
use Crosswords\Clue, Crosswords\Crossword, Crosswords\PlacedClue;
use Dictionaries\TomeClue, Dictionaries\TomeEntry, Dictionaries\Tome;

function throw_error($errors) {
    $retval = ['errors' => $errors];
    if (is_array($errors)) {
        $output = print_r($errors,true);
        error_log($output);
        @LoggedError::log('ajaxError',0,__FILE__,__LINE__,$output);
    } else {
        error_log($errors);
        @LoggedError::log('ajaxError',0,__FILE__,__LINE__,$errors);
    }
    die(json_encode($retval));
}
/**
 * The clue form's "save word" / "save clue" boxes: adds a complete answer to the user's default dictionary
 * (unless it's already there) and/or the clue text, if any was entered
 * @return array {entries: [], clues: []} what was added, so the page can update its local word cache straight away
 */
function save_to_dictionary($user, Clue $clue) : array {
    $added = ['entries' => [], 'clues' => []];
    $save_entry = !empty($_POST['save-tome-entry']);
    $save_clue = !empty($_POST['save-tome-clue']);
    if ((!$save_entry && !$save_clue) || strpos($clue->answer, '?') !== false || $user->default_dictionary === null) { return $added; }
    $tome = Tome::getById($user->default_dictionary);
    if ($tome === null || !$tome->isWriteableBy($user->id)) { return $added; }
    if ($save_entry) {
        $entry = TomeEntry::addIfMissing($tome->id, $clue->answer);
        if ($entry !== null) { $added['entries'][] = $entry; }
    }
    if ($save_clue && strlen(trim($clue->question ?? '')) > 0) {
        $tc = new TomeClue();
        $tc->tome_id = $tome->id;
        $tc->user_id = $user->id;
        $tc->word = $clue->answer;
        $tc->question = $clue->question;
        $tc->explanation = $clue->explanation ?? '';
        $tc->cryptic = !empty($_POST['cryptic-clue']);
        $tc->save(true);
        $added['clues'][] = $tc->expose();
    }
    return $added;
}
function populate_from_request($varnames) {
    foreach ($varnames as $varname) {
        if (isset($_REQUEST[$varname])) { 
            $safe_varname = str_replace('-','_',$varname);
            global $$safe_varname;
            $$safe_varname = $_REQUEST[$varname]; 
        }
    }
}

//error_log(print_r($params,true));

if ((!is_array($params))||(count($params) == 0)) {
    $file = str_replace(__DIR__,'',__FILE__);
    throw_error("No valid action passed to {$file}");
}
$action = array_shift($params);

//error_log($action);

switch ($action) {
    case 'list':
        // Called as /ajax/placed_clue/*/list/[crossword_id]
        $crossword_id = array_shift($params);
        /** @var Crossword $crossword */
        $crossword = Crossword::findFirst(['id','=',$crossword_id]);
        if ($crossword === null) { throw_error("Cannot find crossword with id {$crossword_id}"); }
        if (!$crossword->isOwnedBy($user->id)) { throw_error("Crossword with id {$crossword_id} does not belong to user #{$user->id}"); }
        $pcList = $crossword->getPlacedClues(PlacedClue::ORDER_AD);
        die(json_encode($pcList->toArray()));
    case 'solvelist':
        // Called as /ajax/placed_clue/*/solvelist/[crossword_id]
        $crossword_id = array_shift($params);
        /** @var Crossword $crossword */
        $crossword = Crossword::findFirst(['id','=',$crossword_id]);
        if ($crossword === null) { throw_error("Cannot find crossword with id {$crossword_id}"); }
        if (!$crossword->isComplete()) { throw_error("Crossword #{$crossword_id} is not complete"); }
        $pcList = $crossword->getPlacedClues(PlacedClue::ORDER_AD);
        die(json_encode($pcList->toArray()));
    case 'get':
        // Called as /ajax/placed_clue/*/get/[id]
        $pc_id = array_shift($params);
        /** @var PlacedClue $placedClue */
        $placedClue = PlacedClue::findFirst('id','=',$pc_id);
        if ($placedClue === null) { throw_error("Cannot find clue with id {$pc_id}"); }
        $crossword_id = $placedClue->crossword_id;
        $crossword = Crossword::findFirst(['id','=',$crossword_id]);
        if ($crossword === null) { throw_error("Cannot find crossword with id {$crossword_id}"); }
        if (!$crossword->isOwnedBy($user->id)) { throw_error("Crossword with id {$crossword_id} does not belong to user #{$user->id}"); }
        die(json_encode($placedClue->expose()));
    case 'find':
        // Called as /ajax/placed_clue/*/find/[crossword-id]?orientation=across|down&x=[x]&y=[y]
        // Specifies a cell and an orientation, and retrieves the matching PlacedClue
        // Return is as array in the form ['original' => PlacedClue, 'additional' => PlacedClueList] where the 'additional' clues are symmetry clues
        // Retrieve variables
        $crossword_id = array_shift($params);
        /** @var Crossword $crossword */
        $crossword = Crossword::findFirst(['id','=',$crossword_id]);
        if ($crossword === null) { throw_error("Cannot find crossword with id {$crossword_id}"); }
        if (!$crossword->isOwnedBy($user->id)) { throw_error("Crossword with id {$crossword_id} does not belong to user #{$user->id}"); }
        $findCriteria = [];
        populate_from_request(['orientation','x','y']);
        // Set criteria for finding clue
        switch (strtolower($orientation)) {
            case 'across':
                $findCriteria = [
                                ['crossword_id','=',$crossword_id],
                                ['orientation','=',strtolower($orientation)],
                                ['x','<=',$x],
                                ['y','=',$y]
                ];
                break;
            case 'down':
                $findCriteria = [
                                ['crossword_id','=',$crossword_id],
                                ['orientation','=',strtolower($orientation)],
                                ['y','<=',$y],
                                ['x','=',$x]
                ];
                break;
            default:
                throw new InvalidArgumentException("Invalid value {$orientation} passed to placed_clue/find");
        }
        // Loop through possible matches, checking position
        $possibleMatches = PlacedClue::find($findCriteria);
        foreach ($possibleMatches as $possibleMatch) {
            /** @var PlacedClue $possibleMatch */
            $clue = $possibleMatch->getClue();
            switch ($possibleMatch->orientation) {
                case 'across':
                    if (($possibleMatch->x + strlen($clue->answer) - 1) >= $x) {
                        // Find intersecting clues crudely
                        $intersections = PlacedClue::find([
                            ['crossword_id','=',$crossword_id],
                            ['orientation','!=',strtolower($orientation)],
                            ['x','>=',$possibleMatch->x],
                            ['x','<=',$possibleMatch->x + $possibleMatch->getLength()]
                        ]);
                        $intersections_exposed = [];
                        // Refine the list to actual intersectors
                        for ($i=count($intersections)-1;$i>=0;$i--) {
                            if ($intersections[$i]->overlapsWith($possibleMatch)) {
                                // Ensure clue object populated
                                $intersections_exposed[] = $intersections[$i]->expose();
                            } else {
                                // Cut it out
                                array_splice($intersections, $i, 1);
                            }
                        }
                        // Now build the return array
                        $output = [ 'original' => $possibleMatch->expose(),
                                    'additional' => $possibleMatch->getSymmetryClues()->expose(),
                                    'intersecting' => $intersections_exposed,
                                ];
                        die(json_encode($output));
                    }
                    break;
                case 'down':
                    if (($possibleMatch->y + strlen($clue->answer) - 1) >= $y) { 
                        // Find intersecting clues crudely
                        $intersections = PlacedClue::find([
                            ['crossword_id','=',$crossword_id],
                            ['orientation','!=',strtolower($orientation)],
                            ['y','>=',$possibleMatch->y],
                            ['y','<=',$possibleMatch->y + $possibleMatch->getLength()]
                        ]);
                        $intersections_exposed = [];
                        // Refine the list to actual intersectors
                        for ($i=count($intersections)-1;$i>=0;$i--) {
                            if ($intersections[$i]->overlapsWith($possibleMatch)) {
                                // Ensure clue object populated
                                $intersections_exposed[] = $intersections[$i]->expose();
                            } else {
                                // Cut it out
                                array_splice($intersections, $i, 1);
                            }
                        }
                        // Now build the return array
                        $output = [ 'original' => $possibleMatch->expose(),
                                    'additional' => $possibleMatch->getSymmetryClues()->expose(),
                                    'intersecting' => $intersections_exposed,
                                ];
                        die(json_encode($output));
                    }
                    break;
                default:
                    // Shouldn't happen
                    break;
            }
        }
        // No match
        die(json_encode([]));
    case 'symmetry_clues':
        // Called as /ajax/placed_clue/*/symmetry_clues/[id]
        $pc_id = array_shift($params);
        /** @var PlacedClue $placedClue */
        $placedClue = PlacedClue::findFirst('id','=',$pc_id);
        if ($placedClue === null) { throw_error("Cannot find clue with id {$pc_id}"); }
        $symmetryClues = $placedClue->getSymmetryClues();
        $crossword_id = $placedClue->crossword_id;
        $crossword = Crossword::findFirst(['id','=',$crossword_id]);
        if ($crossword === null) { throw_error("Cannot find crossword with id {$crossword_id}"); }
        if (!$crossword->isOwnedBy($user->id)) { throw_error("Crossword with id {$crossword_id} does not belong to user #{$user->id}"); }
        die(json_encode($symmetryClues->expose()));
    case 'create':
        // Called as /ajax/placed_clue/*/create/[crossword_id]
        $crossword_id = array_shift($params);
        /** @var Crossword $crossword */
        $crossword = Crossword::findFirst(['id','=',$crossword_id]);
        if ($crossword === null) { throw_error("Cannot find crossword with id {$crossword_id}"); }
        if (!$crossword->isOwnedBy($user->id)) { throw_error("Crossword with id {$crossword_id} does not belong to user #{$user->id}"); }

        // Populate and save the entities
        $pc = new PlacedClue();
        $pc->crossword_id = $crossword_id;
        $pc->x = $_POST['col'];
        $pc->y = $_POST['row'];
        $pc->orientation = $_POST['orientation'];
        $c = $pc->getClue();
        $c->answer = $_POST['answer'];
        $c->pattern = $_POST['pattern'];
        $c->question = $_POST['clue'];
        $c->explanation = $_POST['explanation'];
        $pc->save();
        $dictionary_additions = save_to_dictionary($user, $c);
        $_SESSION['save-tome-entry'] = !empty($_POST['save-tome-entry']);
        $_SESSION['save-tome-clue'] = !empty($_POST['save-tome-clue']);
        $_SESSION['cryptic-clue'] = !empty($_POST['cryptic-clue']);

        // Work out if we need to create other new clues for symmetry
        $additionalClues = $crossword->getNewSymmetryClues($pc);
        foreach($additionalClues as $apc) { 
            // Create Clue object and set it to all blanks
            $apc->getClue()->setLength($pc->getLength());
            $apc->save(); 
        }
        
        $out = json_decode(json_encode($pc), true) ?? [];
        $out['dictionary_additions'] = $dictionary_additions;
        die(json_encode($out));
    case 'update':
        // Called as /ajax/placed_clue/*/update/[id]
        $id = array_shift($params);
        // Populate and save the entities
        $placedClue = PlacedClue::getById($id);
        if ($placedClue === null) { throw_error("Cannot find PlacedClue with id {$id}"); }
        $crossword_id = $placedClue->crossword_id;
        $crossword = Crossword::findFirst(['id','=',$crossword_id]);
        if ($crossword === null) { throw_error("Cannot find crossword with id {$crossword_id}"); }
        if (!$crossword->isOwnedBy($user->id)) { throw_error("Crossword with id {$crossword_id} does not belong to user #{$user->id}"); }
        
        // Work out what's changed, for symmetry-clue-update purposes
        $clue = $placedClue->getClue();
        $orientation_change = ($placedClue->orientation != $_POST['orientation']);
        $length_change = strlen(Clue::stripToAnswerLetters($_POST['answer'])) - strlen(Clue::stripToAnswerLetters($clue->answer)); // Important to use stripToAnswerLetters so we're using the "grid length" of the submitted answer
        $x_change = $_POST['col'] - $placedClue->x;
        $y_change = $_POST['row'] - $placedClue->y;

        // Get symmetry clues - must do this before alterations are made to the original
        $additionalClues = $placedClue->getSymmetryClues();

        // Make changes and save
        $placedClue->x = $_POST['col'];
        $placedClue->y = $_POST['row'];
        $placedClue->orientation = $_POST['orientation'];
        $clue->answer = $_POST['answer'];
        $clue->pattern = $_POST['pattern'];
        $clue->question = $_POST['clue'];
        $clue->explanation = $_POST['explanation'];
        $placedClue->save();
        $dictionary_additions = save_to_dictionary($user, $clue);
        $_SESSION['save-tome-entry'] = !empty($_POST['save-tome-entry']);
        $_SESSION['save-tome-clue'] = !empty($_POST['save-tome-clue']);
        $_SESSION['cryptic-clue'] = !empty($_POST['cryptic-clue']);

        // Alter and save symmetry clues
        foreach ($additionalClues as $apc) {
            // Get a template clue by rotating the updated $placedClue
            $template = $placedClue->getRotatedClue($apc->__tag);
            $template_clue = $template->getClue();
            $apc->x = $template->x; $apc->y = $template->y;
            $apc->orientation = $template->orientation;
            $ac = $apc->getClue();
            // Trim if the clue has shortened
            while ($ac->getLength() > $template_clue->getLength()) { 
                $ac->answer = substr($ac->answer, 0, -1); 
            }
            // Pad if the clue has lengthened
            while ($ac->getLength() < $template_clue->getLength()) { 
                $ac->answer .= '?'; 
            }
            $apc->save();
        }
        
        $out = json_decode(json_encode($pc), true) ?? [];
        $out['dictionary_additions'] = $dictionary_additions;
        die(json_encode($out));
    case 'delete':
        populate_from_request(['crossword_id','x','y','orientation']);
        $crossword = Crossword::findFirst(['id','=',$crossword_id]);
        if ($crossword === null) { throw_error("Cannot find crossword with id {$crossword_id}"); }
        if (!$crossword->isOwnedBy($user->id)) { throw_error("Crossword with id {$crossword_id} does not belong to user #{$user->id}"); }
        //@var ?PlacedClue $pc
        $pc = $crossword->findClueFromXY($x,$y,$orientation);
        if ($pc === null) { throw_error("No {$orientation} clue found at ({$x},{$y})"); }
        // Also delete any symmetry clues
        $cluesToDelete = $pc->getSymmetryClues();
        $cluesToDelete[] = $pc;
        foreach ($cluesToDelete as $clueToDelete) {
            $clueToDelete->delete();
        }
        die('OK');
    default:
        $file = str_replace(__DIR__,'',__FILE__);
        throw_error("Invalid action {$action} passed to {$file}");
}
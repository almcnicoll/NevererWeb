<?php
/**
 * The clue itself, devoid of any crossword context.
 * It is contained within a PlacedClue class to connect it to a crossword.
 */
// TODO - HIGH - option to save explanations in database / model
namespace Dictionaries {
    use Basic\Model;
    use Override;

    class TomeEntry extends Model {
        public string $name;
        public ?int $tome_id = null;
        public string $word = '';
        public string $bare_letters = '';
        public ?int $length = null;
        public ?int $z = null; // For now, just use this one, as setting it to null is what flags the row as needing a letter-count update
        
        static string $tableName = "tome_entries";
        static $fields = ['id','tome_id','word','bare_letters','length','created','modified','z'];

        public static $defaultOrderBy = ['bare_letters','id'];

        // Relationships
        public static $belongsTo = Tome::class;
        public static $hasMany = [TomeClue::class];

        /**
         * Constructs the class, initialising some default values
         */
        public function __construct()
        {
        }

        /**
         * Flags the current entry as needing a letter-count refresh, which will populate fields `a` through `z` in the database
         */
        public function flagForLetterCountUpdate() {
            $this->z = null;
        }

        /**
         * Adds a word or phrase to a tome unless it's already there (case-insensitive match on the word)
         * @return ?array the new row as the dictionary sync sends it (letter counts a-z included, numbers as ints),
         *                or null if the word was already present or has no letters
         */
        public static function addIfMissing(int $tomeId, string $word) : ?array {
            $word = strtoupper(trim($word));
            $bare = strtoupper(\Crosswords\Clue::stripToAnswerLetters($word));
            if ($bare === '') { return null; }
            // A plain count, not findFirst(): hydrating a row would create undeclared a-z properties (PHP 8.2+ deprecation output)
            $exists = \Basic\db::getPDO()->prepare("SELECT COUNT(*) FROM `tome_entries` WHERE `tome_id` = ? AND `word` = ?");
            $exists->execute([$tomeId, $word]);
            if ($exists->fetchColumn() > 0) { return null; }
            $entry = new TomeEntry();
            $entry->tome_id = $tomeId;
            $entry->word = $word;
            $entry->bare_letters = $bare;
            $entry->length = strlen($bare);
            $entry->flagForLetterCountUpdate();
            $entry->save(); // also fills in the letter counts
            $stmt = \Basic\db::getPDO()->prepare("SELECT * FROM `tome_entries` WHERE `id` = ?");
            $stmt->execute([$entry->id]);
            $row = $stmt->fetch(\PDO::FETCH_ASSOC);
            foreach ($row as $k => $v) {
                if ($v !== null && !in_array($k, ['word','bare_letters','created','modified'])) { $row[$k] = (int)$v; }
            }
            return $row;
        }

        /**
         * Saves the entry the usual way, then updates the table's letter counts if needed
         */
        public function save($onDuplicateKeyUpdate = false) : ?int {
            $returnVal = parent::save($onDuplicateKeyUpdate);
            if ($this->z == null) {
                // We need to update letter count
                Tome::updateLetterCounts();
            }
            return $returnVal;
        }
    }
}
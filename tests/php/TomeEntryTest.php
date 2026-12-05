<?php
/**
 * TomeEntry::addIfMissing - used by the clue form's "save word & clue to dictionary" option.
 * Runs inside a transaction that is always rolled back, with a throwaway user and tome.
 */
use Basic\db;
use Security\User;
use Dictionaries\Tome, Dictionaries\TomeEntry;

TestRunner::suite('TomeEntry::addIfMissing', function () {
    $pdo = db::getPDO();
    $pdo->beginTransaction();

    try {
        $user = new User();
        $user->authmethod_id = 1;
        $user->identifier = 'test-harness-' . uniqid();
        $user->email = null;
        $user->display_name = 'Test Harness User';
        $user->save();

        $tome = new Tome();
        $tome->name = 'Test Harness Tome';
        $tome->source = null;
        $tome->source_type = Tome::TYPE_LOCAL;
        $tome->source_format = Tome::FORMAT_SQL;
        $tome->readable = Tome::PERMISSION_OWNER;
        $tome->writeable = Tome::PERMISSION_OWNER;
        $tome->user_id = $user->id;
        $tome->subscribed_by_default = 0;
        $tome->last_updated = date('Y-m-d H:i:s');
        $tome->save();

        TestRunner::test('adds a new word in the shape the browser sync expects', function () use ($tome) {
            $row = TomeEntry::addIfMissing($tome->id, 'zork-like');
            assertNotNull($row);
            assertEqual('ZORK-LIKE', $row['word']);
            assertEqual('ZORKLIKE', $row['bare_letters'], 'bare letters are upper case, punctuation removed');
            assertEqual(8, $row['length']);
            assertEqual($tome->id, $row['tome_id']);
            assertEqual(1, $row['z'], 'letter counts are filled in, as integers');
            assertEqual(2, $row['k'], 'zorK liKe');
        });

        TestRunner::test('does nothing if the word is already there (any case)', function () use ($tome) {
            assertNull(TomeEntry::addIfMissing($tome->id, 'Zork-Like'));
            $count = db::getPDO()->prepare("SELECT COUNT(*) FROM `tome_entries` WHERE `tome_id` = ?");
            $count->execute([$tome->id]);
            assertEqual(1, (int)$count->fetchColumn());
        });

        TestRunner::test('ignores answers with no letters', function () use ($tome) {
            assertNull(TomeEntry::addIfMissing($tome->id, ' - '));
        });
    } finally {
        $pdo->rollBack();
    }
});

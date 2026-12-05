<?php
/**
 * Security\UserSetting: defaults, validation and persistence (one row per user+setting).
 * Runs inside a transaction that is always rolled back, with a throwaway user.
 */
use Basic\db;
use Security\User, Security\UserSetting;

TestRunner::suite('UserSetting', function () {
    $pdo = db::getPDO();
    $pdo->beginTransaction();

    try {
        $user = new User();
        $user->authmethod_id = 1;
        $user->identifier = 'test-harness-' . uniqid();
        $user->email = null;
        $user->display_name = 'Test Harness User';
        $user->save();

        TestRunner::test('a user with no saved settings gets the defaults', function () use ($user) {
            $s = UserSetting::getAllFor($user->id);
            assertEqual(true, $s['feasibility_enabled']);
            assertEqual(false, $s['feasibility_limit_suggestions']);
            assertEqual(2.0, $s['feasibility_borderline_multiplier']);
        });

        TestRunner::test('saved values come back typed, and re-saving updates rather than duplicating', function () use ($user) {
            UserSetting::setFor($user->id, 'feasibility_enabled', '0');
            UserSetting::setFor($user->id, 'feasibility_borderline_multiplier', '3.5');
            UserSetting::setFor($user->id, 'feasibility_borderline_multiplier', '4');
            $s = UserSetting::getAllFor($user->id);
            assertEqual(false, $s['feasibility_enabled']);
            assertEqual(4.0, $s['feasibility_borderline_multiplier']);
            assertEqual(2, count(UserSetting::find(['user_id', '=', $user->id])));
        });

        TestRunner::test('bools accept true/false/1/0 strings and real booleans', function () {
            assertEqual(true, UserSetting::parse('feasibility_enabled', 'true'));
            assertEqual(true, UserSetting::parse('feasibility_enabled', '1'));
            assertEqual(false, UserSetting::parse('feasibility_enabled', false));
        });

        TestRunner::test('whole-number settings reject fractions and out-of-range values', function () use ($user) {
            assertEqual(150, UserSetting::setFor($user->id, 'suggestions_page_size', '150'));
            assertEqual(150, UserSetting::getAllFor($user->id)['suggestions_page_size']);
            assertThrows(fn() => UserSetting::parse('suggestions_page_size', '150.5'), 'whole number');
            assertThrows(fn() => UserSetting::parse('suggestions_load_ahead', '0'), 'between');
        });

        TestRunner::test('unknown names and invalid values are rejected', function () use ($user) {
            assertThrows(fn() => UserSetting::setFor($user->id, 'is_admin', '1'), 'Unknown setting');
            assertThrows(fn() => UserSetting::setFor($user->id, 'feasibility_enabled', 'maybe'), 'true or false');
            assertThrows(fn() => UserSetting::setFor($user->id, 'feasibility_borderline_multiplier', '11'), 'between');
            assertThrows(fn() => UserSetting::setFor($user->id, 'feasibility_borderline_multiplier', 'lots'), 'number');
        });
    } finally {
        $pdo->rollBack();
    }
});

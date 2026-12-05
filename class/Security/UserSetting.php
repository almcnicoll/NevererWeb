<?php
/**
 * Per-user preferences, stored one row per setting so new settings need no schema change.
 * Every setting must be declared in DEFINITIONS (type, default, and range for numbers).
 */
namespace Security {
    use Basic\Model;
    use InvalidArgumentException;

    class UserSetting extends Model {
        public int $user_id;
        public string $name;
        public string $value;

        static string $tableName = "user_settings";
        static $fields = ['id','user_id','name','value','created','modified'];

        public const DEFINITIONS = [
            'feasibility_enabled' => ['type' => 'bool', 'default' => true],
            'feasibility_limit_suggestions' => ['type' => 'bool', 'default' => false],
            'feasibility_borderline_multiplier' => ['type' => 'float', 'default' => 2.0, 'min' => 0.5, 'max' => 10],
            'suggestions_page_size' => ['type' => 'int', 'default' => 200, 'min' => 20, 'max' => 5000],
            'suggestions_load_ahead' => ['type' => 'int', 'default' => 20, 'min' => 1, 'max' => 500],
        ];

        /** @return array every defined setting for the user (name => typed value), defaults filled in */
        public static function getAllFor(int $userId) : array {
            $values = array_map(fn($d) => $d['default'], self::DEFINITIONS);
            foreach (static::find(['user_id','=',$userId]) as $row) {
                if (isset(self::DEFINITIONS[$row->name])) {
                    $values[$row->name] = self::parse($row->name, $row->value);
                }
            }
            return $values;
        }

        /**
         * Validates and saves a setting
         * @return mixed the typed value saved
         * @throws InvalidArgumentException for an unknown name or invalid value
         */
        public static function setFor(int $userId, string $name, mixed $raw) : mixed {
            $value = self::parse($name, $raw);
            $s = new UserSetting();
            $s->user_id = $userId;
            $s->name = $name;
            $s->value = is_bool($value) ? ($value ? '1' : '0') : (string)$value;
            $s->save(true); // unique (user_id, name), so this updates an existing row
            return $value;
        }

        /** Converts a raw/stored value to the setting's type, rejecting anything out of range */
        public static function parse(string $name, mixed $raw) : mixed {
            $def = self::DEFINITIONS[$name] ?? throw new InvalidArgumentException("Unknown setting {$name}");
            switch ($def['type']) {
                case 'bool':
                    $value = is_bool($raw) ? $raw : filter_var($raw, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
                    if ($value === null) { throw new InvalidArgumentException("{$name} must be true or false"); }
                    return $value;
                case 'int':
                case 'float':
                    if (!is_numeric($raw)) { throw new InvalidArgumentException("{$name} must be a number"); }
                    if ($def['type'] == 'int' && filter_var($raw, FILTER_VALIDATE_INT) === false) {
                        throw new InvalidArgumentException("{$name} must be a whole number");
                    }
                    $value = $def['type'] == 'int' ? (int)$raw : (float)$raw;
                    if ($value < $def['min'] || $value > $def['max']) {
                        throw new InvalidArgumentException("{$name} must be between {$def['min']} and {$def['max']}");
                    }
                    return $value;
            }
            throw new InvalidArgumentException("Setting {$name} has an unsupported type");
        }
    }
}

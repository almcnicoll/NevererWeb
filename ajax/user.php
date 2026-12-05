<?php
use Logging\LoggedError;
use Security\UserSetting;

function throw_error($errors, $code=400) {
    if ($code == 400) { $code = "400 Bad Request"; }
    if (!headers_sent()) { header("HTTP/1.1 {$code}"); }
    error_log($errors);
    @LoggedError::log('ajaxError',0,__FILE__,__LINE__,$errors);
    die(json_encode(['errors' => $errors]));
}

if ((!is_array($params))||(count($params) == 0)) {
    throw_error("No valid action passed to ajax/user.php");
}
$action = array_shift($params);

switch ($action) {
    case 'setting':
        // Called as /ajax/user/*/setting with POST name, value
        $name = $_POST['name'] ?? '';
        try {
            $value = UserSetting::setFor($user->id, $name, $_POST['value'] ?? null);
        } catch (InvalidArgumentException $ex) {
            throw_error($ex->getMessage());
        }
        die(json_encode(['name' => $name, 'value' => $value]));
    default:
        throw_error("Invalid action {$action} passed to ajax/user.php");
}

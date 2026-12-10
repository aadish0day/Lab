<?php
// php2shell lab target — NEVER expose beyond 127.0.0.1.
session_start();
header('Content-Type: text/plain');

switch ($_GET['a'] ?? '') {
    case 'ping':
        echo 'pong';
        break;
    case 'destroy':
        session_destroy();
        echo 'destroyed';
        break;
    case 'regenerate':
        session_regenerate_id(true);
        echo 'regenerated';
        break;
    case 'gc':
        echo session_gc() !== false ? 'gc-ok' : 'gc-fail';
        break;
    case 'peek':
        var_export($_SESSION);
        break;
    default:
        echo 'ok';
}

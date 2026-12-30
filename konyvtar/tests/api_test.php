<?php
declare(strict_types=1);

/** Starts the app on a temporary database and checks the API. Run: php tests/api_test.php */

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$data = sys_get_temp_dir() . '/konyvtar-test-' . bin2hex(random_bytes(4));
mkdir($data);
$port = random_int(20000, 40000);
$server = proc_open(
    [PHP_BINARY, '-S', "127.0.0.1:$port", '-t', dirname(__DIR__)],
    [1 => ['file', '/dev/null', 'w'], 2 => ['file', "$data/server.log", 'w']],
    $pipes,
    null,
    ['KONYVTAR_DATA' => $data] + getenv()
);
$cookie = '';
$failed = 0;

/** @return array{0:int,1:mixed} status and decoded body */
function call(string $do, ?array $body = null, bool $header = true, bool $login = true): array
{
    global $port, $cookie;
    $headers = ['Content-Type: application/json'];
    if ($header) $headers[] = 'X-Konyvtar: 1';
    if ($login && $cookie) $headers[] = "Cookie: $cookie";
    $response = file_get_contents("http://127.0.0.1:$port/api/?do=$do", false, stream_context_create(['http' => [
        'method' => $body === null ? 'GET' : 'POST', 'header' => $headers,
        'content' => $body === null ? '' : json_encode($body ?: new stdClass()), 'ignore_errors' => true,
    ]]));
    foreach ($http_response_header as $line) {
        if (preg_match('/^Set-Cookie: (konyvtar_session=[^;]*)/i', $line, $m)) $cookie = $m[1];
    }
    preg_match('/ (\d{3})/', $http_response_header[0], $m);
    return [(int) $m[1], json_decode($response, true)];
}

function check(string $what, $expected, $actual): void
{
    global $failed;
    if ($expected === $actual) {
        echo "ok    $what\n";
        return;
    }
    $failed++;
    echo "FAIL  $what\n      expected " . json_encode($expected) . "\n      got      " . json_encode($actual) . "\n";
}

for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) usleep(100000);

check('a new library asks for a password', [200, ['needsSetup' => true, 'librarian' => false]], call('session'));
check('nobody can add books before login', [401, ['error' => 'login_required']], call('create', ['title' => 'X']));
check('short password is refused', [422, ['error' => 'password_too_short']], call('setup', ['password' => 'abc']));
check('first password logs in', 200, call('setup', ['password' => 'jelszó-123'])[0]);
check('password cannot be set twice', 403, call('setup', ['password' => 'masik-jelszo'])[0]);
check('session is remembered', true, call('session')[1]['librarian']);

[$status, $book] = call('create', [
    'title' => '  Egri   csillagok ', 'authors' => 'Gárdonyi Géza', 'publisher' => 'Móra', 'year' => '1987', 'copies' => 5,
]);
check('book is stored with tidy text, all copies available and no shelf', [200, [
    'id' => 1, 'title' => 'Egri csillagok', 'authors' => 'Gárdonyi Géza', 'publisher' => 'Móra',
    'year' => 1987, 'copies' => 5, 'available' => 5, 'shelf' => '',
]], [$status, $book]);
check('title alone is enough', [200, null, 1], (function () {
    [$s, $b] = call('create', ['title' => 'Slovenské ľudové rozprávky', 'year' => '']);
    return [$s, $b['year'], $b['copies']];
})());
check('empty title is refused', [422, ['error' => 'invalid_title']], call('create', ['title' => '  ']));
check('impossible year is refused', [422, ['error' => 'invalid_year']], call('create', ['title' => 'X', 'year' => 19877]));
check('zero copies are refused', [422, ['error' => 'invalid_copies']], call('create', ['title' => 'X', 'copies' => 0]));

check('shelf can be added later', 'A3', call('update', ['id' => 1, 'changes' => ['shelf' => 'A3']])[1]['shelf']);
check('availability can be changed', 3, call('update', ['id' => 1, 'changes' => ['available' => 3]])[1]['available']);
check('a new copy is available', [6, 4], (function () {
    $b = call('update', ['id' => 1, 'changes' => ['copies' => 6]])[1];
    return [$b['copies'], $b['available']];
})());
check('available never exceeds copies', 6, call('update', ['id' => 1, 'changes' => ['available' => 50]])[1]['available']);
check('fewer copies never give negative availability', [1, 0], (function () {
    call('update', ['id' => 1, 'changes' => ['available' => 1]]);
    $b = call('update', ['id' => 1, 'changes' => ['copies' => 1]])[1];
    return [$b['copies'], $b['available']];
})());
check('many books go on one shelf', ['B2', 'B2'], (function () {
    call('shelve', ['ids' => [1, 2], 'shelf' => 'B2']);
    return array_column(call('books')[1], 'shelf');
})());

check('deleted book disappears', 1, (function () {
    call('delete', ['id' => 1]);
    return count(call('books')[1]);
})());
check('deleted book can be restored', 'Egri csillagok', call('restore', ['id' => 1])[1]['title']);
check('visitors can read the catalogue', 2, count(call('books', null, true, false)[1]));
check('visitors cannot change it', 401, call('delete', ['id' => 1], true, false)[0]);
check('requests forged from other sites are refused', 405, call('delete', ['id' => 1], false)[0]);
check('changes by link are refused', 405, call('delete')[0]);
check('one backup is made per day', 1, count(glob("$data/backups/*.sqlite")));

call('logout', []);
check('logout ends the session', false, call('session')[1]['librarian']);
check('wrong password is refused', 403, call('login', ['password' => 'rossz'])[0]);
check('right password works', 200, call('login', ['password' => 'jelszó-123'])[0]);
touch("$data/reset-password");
check('forgotten password: reset file allows a new one', [true, 200], [call('session')[1]['needsSetup'], call('setup', ['password' => 'uj-jelszo-1'])[0]]);
check('old password no longer works', 403, call('login', ['password' => 'jelszó-123'])[0]);
for ($i = 0; $i < 9; $i++) call('login', ['password' => 'rossz']);
check('guessing is stopped after 10 tries', [429, ['error' => 'too_many_attempts']], call('login', ['password' => 'uj-jelszo-1']));

proc_terminate($server);
proc_close($server);
foreach (array_merge(glob("$data/backups/*"), glob("$data/*.*"), ["$data/.lock"]) as $file) @unlink($file);
@rmdir("$data/backups");
@rmdir($data);
echo $failed ? "\n$failed failed\n" : "\nall passed\n";
exit($failed ? 1 : 0);

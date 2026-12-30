<?php
declare(strict_types=1);

/** Database, login and validation helpers for the library catalogue. */

const SESSION_COOKIE = 'konyvtar_session';
const SESSION_SECONDS = 12 * 3600;
const LOGIN_WINDOW_SECONDS = 15 * 60;
const LOGIN_MAX_FAILURES = 10;
const PASSWORD_MIN_LENGTH = 8;
const BACKUPS_KEPT = 30;
const MAX_COPIES = 9999;

class ApiError extends Exception
{
    /** @param string $error machine-readable code, translated by the page */
    public function __construct(int $status, string $error)
    {
        parent::__construct($error, $status);
    }
}

function data_dir(): string
{
    $dir = getenv('KONYVTAR_DATA') ?: dirname(__DIR__) . '/data';
    if (!is_dir($dir) || !is_writable($dir)) {
        throw new ApiError(500, 'data_dir_not_writable');
    }
    return $dir;
}

/** The file name has a random part, so it cannot be guessed on servers that ignore .htaccess. */
function database_file(): string
{
    $dir = data_dir();
    $find = fn() => glob($dir . '/library-*.sqlite') ?: [];
    if ($files = $find()) {
        return $files[0];
    }
    $lock = fopen($dir . '/.lock', 'c');
    flock($lock, LOCK_EX);
    $files = $find();
    $file = $files[0] ?? $dir . '/library-' . bin2hex(random_bytes(8)) . '.sqlite';
    touch($file);
    flock($lock, LOCK_UN);
    return $file;
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $pdo = new PDO('sqlite:' . database_file(), null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        $pdo->exec('PRAGMA busy_timeout = 5000');
        $pdo->exec("
            CREATE TABLE IF NOT EXISTS books (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                authors TEXT NOT NULL DEFAULT '',
                publisher TEXT NOT NULL DEFAULT '',
                year INTEGER,
                copies INTEGER NOT NULL DEFAULT 1,
                available INTEGER NOT NULL DEFAULT 1,
                shelf TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deleted_at TEXT
            );
            CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS login_failures (ip TEXT NOT NULL, at INTEGER NOT NULL);
        ");
    }
    return $pdo;
}

function run(string $sql, array $params = []): PDOStatement
{
    $statement = db()->prepare($sql);
    $statement->execute($params);
    return $statement;
}

/** Copies the database once a day, before that day's first change. */
function backup_daily(): void
{
    $dir = data_dir() . '/backups';
    if (!is_dir($dir)) {
        mkdir($dir, 0770, true);
    }
    if (glob($dir . '/' . date('Y-m-d') . '-*.sqlite')) {
        return;
    }
    run('VACUUM INTO ?', [$dir . '/' . date('Y-m-d') . '-' . bin2hex(random_bytes(8)) . '.sqlite']);
    $all = glob($dir . '/*.sqlite') ?: [];
    sort($all);
    foreach (array_slice($all, 0, -BACKUPS_KEPT) as $old) {
        unlink($old);
    }
}

/* ---- Login -------------------------------------------------------------- */

function password_hash_stored(): ?string
{
    $value = run("SELECT value FROM settings WHERE name = 'password_hash'")->fetchColumn();
    return $value === false ? null : $value;
}

/** True before the first password is chosen, or after a file named data/reset-password is uploaded. */
function needs_setup(): bool
{
    return password_hash_stored() === null || is_file(data_dir() . '/reset-password');
}

function store_password(string $password): void
{
    if (mb_strlen($password) < PASSWORD_MIN_LENGTH) {
        throw new ApiError(422, 'password_too_short');
    }
    $reset = data_dir() . '/reset-password';
    if (is_file($reset) && !unlink($reset)) {
        throw new ApiError(500, 'data_dir_not_writable');
    }
    run("REPLACE INTO settings (name, value) VALUES ('password_hash', ?)", [password_hash($password, PASSWORD_DEFAULT)]);
    run('DELETE FROM sessions');
}

function check_password(string $password): void
{
    $ip = hash('sha256', $_SERVER['REMOTE_ADDR'] ?? '');
    run('DELETE FROM login_failures WHERE at < ?', [time() - LOGIN_WINDOW_SECONDS]);
    if (run('SELECT COUNT(*) FROM login_failures WHERE ip = ?', [$ip])->fetchColumn() >= LOGIN_MAX_FAILURES) {
        throw new ApiError(429, 'too_many_attempts');
    }
    if (!password_verify($password, password_hash_stored() ?? '')) {
        run('INSERT INTO login_failures (ip, at) VALUES (?, ?)', [$ip, time()]);
        throw new ApiError(403, 'wrong_password');
    }
    run('DELETE FROM login_failures WHERE ip = ?', [$ip]);
}

function send_session_cookie(string $token, int $expires): void
{
    $https = ($_SERVER['HTTPS'] ?? 'off') !== 'off' && ($_SERVER['HTTPS'] ?? '') !== ''
        || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
    setcookie(SESSION_COOKIE, $token, [
        'expires' => $expires, 'path' => '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Strict',
    ]);
}

function start_session(): void
{
    $token = bin2hex(random_bytes(32));
    run('DELETE FROM sessions WHERE expires < ?', [time()]);
    run('INSERT INTO sessions (token_hash, expires) VALUES (?, ?)', [hash('sha256', $token), time() + SESSION_SECONDS]);
    send_session_cookie($token, time() + SESSION_SECONDS);
}

function end_session(): void
{
    run('DELETE FROM sessions WHERE token_hash = ?', [hash('sha256', (string) ($_COOKIE[SESSION_COOKIE] ?? ''))]);
    send_session_cookie('', time() - 3600);
}

/** A session lasts 12 hours from its last use, so a long cataloguing day is never cut off. */
function is_librarian(): bool
{
    $token = $_COOKIE[SESSION_COOKIE] ?? '';
    if (!is_string($token) || $token === '') {
        return false;
    }
    $hash = hash('sha256', $token);
    $expires = run('SELECT expires FROM sessions WHERE token_hash = ?', [$hash])->fetchColumn();
    if ($expires === false || $expires < time()) {
        return false;
    }
    if ($expires < time() + SESSION_SECONDS - 600) {
        run('UPDATE sessions SET expires = ? WHERE token_hash = ?', [time() + SESSION_SECONDS, $hash]);
        send_session_cookie($token, time() + SESSION_SECONDS);
    }
    return true;
}

/* ---- Books -------------------------------------------------------------- */

const BOOK_COLUMNS = 'id, title, authors, publisher, year, copies, available, shelf';

function find_book(int $id): array
{
    $book = run('SELECT ' . BOOK_COLUMNS . ' FROM books WHERE id = ? AND deleted_at IS NULL', [$id])->fetch();
    if (!$book) {
        throw new ApiError(404, 'book_not_found');
    }
    return cast_book($book);
}

/** PHP 8.0 and older return SQLite numbers as strings. */
function cast_book(array $book): array
{
    foreach (['id', 'copies', 'available'] as $key) {
        $book[$key] = (int) $book[$key];
    }
    $book['year'] = $book['year'] === null ? null : (int) $book['year'];
    return $book;
}

function clean_text($value, int $max, string $error): string
{
    if (!is_string($value) || !mb_check_encoding($value, 'UTF-8')) {
        throw new ApiError(422, $error);
    }
    $value = trim(preg_replace('/\s+/u', ' ', $value));
    if (mb_strlen($value) > $max) {
        throw new ApiError(422, $error);
    }
    return $value;
}

function clean_number($value, int $min, int $max, string $error): int
{
    $number = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => $min, 'max_range' => $max]]);
    if ($number === false || is_bool($value)) {
        throw new ApiError(422, $error);
    }
    return $number;
}

/** Validates only the fields that were sent, and returns them ready to store. */
function clean_fields(array $input): array
{
    $clean = [];
    foreach (['title' => 300, 'authors' => 300, 'publisher' => 200, 'shelf' => 40] as $key => $max) {
        if (array_key_exists($key, $input)) {
            $clean[$key] = clean_text($input[$key], $max, 'invalid_' . $key);
        }
    }
    if (isset($clean['title']) && $clean['title'] === '') {
        throw new ApiError(422, 'invalid_title');
    }
    if (array_key_exists('year', $input)) {
        $clean['year'] = $input['year'] === null || $input['year'] === ''
            ? null
            : clean_number($input['year'], 1400, (int) date('Y') + 1, 'invalid_year');
    }
    if (array_key_exists('copies', $input)) {
        $clean['copies'] = clean_number($input['copies'], 1, MAX_COPIES, 'invalid_copies');
    }
    if (array_key_exists('available', $input)) {
        $clean['available'] = clean_number($input['available'], 0, MAX_COPIES, 'invalid_available');
    }
    return $clean;
}

function create_book(array $input): array
{
    $new = clean_fields($input) + ['authors' => '', 'publisher' => '', 'year' => null, 'copies' => 1, 'shelf' => ''];
    if (!isset($new['title'])) {
        throw new ApiError(422, 'invalid_title');
    }
    $new['available'] = min($new['available'] ?? $new['copies'], $new['copies']);
    $now = gmdate('Y-m-d H:i:s');
    run(
        'INSERT INTO books (title, authors, publisher, year, copies, available, shelf, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [$new['title'], $new['authors'], $new['publisher'], $new['year'], $new['copies'], $new['available'], $new['shelf'], $now, $now]
    );
    return find_book((int) db()->lastInsertId());
}

function update_book(int $id, array $input): array
{
    $old = find_book($id);
    $changes = clean_fields($input);
    $copies = $changes['copies'] ?? $old['copies'];
    // Copies that arrive are available, copies that go were on the shelf.
    $available = $changes['available'] ?? $old['available'] + $copies - $old['copies'];
    $new = ['available' => max(0, min($copies, $available))] + $changes + $old;
    run(
        'UPDATE books SET title = ?, authors = ?, publisher = ?, year = ?, copies = ?, available = ?, shelf = ?, updated_at = ?
         WHERE id = ?',
        [$new['title'], $new['authors'], $new['publisher'], $new['year'], $new['copies'], $new['available'], $new['shelf'], gmdate('Y-m-d H:i:s'), $id]
    );
    return find_book($id);
}

/** Puts many books on one shelf. */
function shelve_books(array $ids, $shelf): array
{
    $shelf = clean_text($shelf, 40, 'invalid_shelf');
    db()->beginTransaction();
    foreach ($ids as $id) {
        run(
            'UPDATE books SET shelf = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
            [$shelf, gmdate('Y-m-d H:i:s'), clean_number($id, 1, PHP_INT_MAX, 'book_not_found')]
        );
    }
    db()->commit();
    return ['shelf' => $shelf];
}

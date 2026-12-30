<?php
declare(strict_types=1);

/**
 * JSON API of the library catalogue: api/?do=<action>
 * Reading is public. Every change is a POST with a JSON body and needs the librarian's login.
 */

require __DIR__ . '/lib.php';

ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function reply($data, int $status = 200): void
{
    http_response_code($status);
    if ($status === 200 && !ini_get('zlib.output_compression') && extension_loaded('zlib')) {
        ob_start('ob_gzhandler');
    }
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
}

/** The custom header cannot be sent by a form or script on another site, which blocks forged requests. */
function json_body(): array
{
    if ($_SERVER['REQUEST_METHOD'] !== 'POST' || ($_SERVER['HTTP_X_KONYVTAR'] ?? '') !== '1') {
        throw new ApiError(405, 'bad_request');
    }
    $body = json_decode(file_get_contents('php://input') ?: '', true);
    if (!is_array($body)) {
        throw new ApiError(400, 'bad_request');
    }
    return $body;
}

function librarian_body(): array
{
    $body = json_body();
    if (!is_librarian()) {
        throw new ApiError(401, 'login_required');
    }
    backup_daily();
    return $body;
}

function handle(string $action)
{
    switch ($action) {
        case 'session':
            return ['needsSetup' => needs_setup(), 'librarian' => is_librarian()];

        case 'books':
            return array_map('cast_book', run(
                'SELECT ' . BOOK_COLUMNS . ' FROM books WHERE deleted_at IS NULL ORDER BY id'
            )->fetchAll());

        case 'setup':
            $body = json_body();
            if (!needs_setup()) {
                throw new ApiError(403, 'already_set_up');
            }
            store_password((string) ($body['password'] ?? ''));
            start_session();
            return ['librarian' => true];

        case 'login':
            $body = json_body();
            check_password((string) ($body['password'] ?? ''));
            start_session();
            return ['librarian' => true];

        case 'logout':
            json_body();
            end_session();
            return ['librarian' => false];

        case 'create':
            return create_book(librarian_body());

        case 'update':
            $body = librarian_body();
            return update_book((int) ($body['id'] ?? 0), (array) ($body['changes'] ?? []));

        case 'shelve':
            $body = librarian_body();
            return shelve_books((array) ($body['ids'] ?? []), $body['shelf'] ?? null);

        case 'delete':
            $id = (int) (librarian_body()['id'] ?? 0);
            find_book($id);
            run('UPDATE books SET deleted_at = ? WHERE id = ?', [gmdate('Y-m-d H:i:s'), $id]);
            return ['id' => $id];

        case 'restore':
            $id = (int) (librarian_body()['id'] ?? 0);
            run('UPDATE books SET deleted_at = NULL WHERE id = ?', [$id]);
            return find_book($id);
    }
    throw new ApiError(404, 'bad_request');
}

try {
    reply(handle((string) ($_GET['do'] ?? '')));
} catch (ApiError $e) {
    reply(['error' => $e->getMessage()], $e->getCode());
} catch (Throwable $e) {
    error_log((string) $e);
    reply(['error' => 'server_error'], 500);
}

# School library catalogue

A web app for cataloguing the books of a school library and searching them. Visitors search; librarians log in to add and change books. In Hungarian, Slovak and English.

It is plain HTML, CSS and JavaScript with a small PHP API. Books are stored in one SQLite file, so there is no database server to set up and nothing to build.

## What librarians can do

- **Add a book** with title, author(s), publisher, year and number of copies. Only the title is required. Enter moves to the next field and saves in the last one; Ctrl+Enter saves from any field.
- **Reuse names.** Authors, publishers and shelves already in the catalogue are suggested while typing, with or without accents.
- **Avoid duplicates.** Typing a title that already exists offers "+1 copy".
- **Set the shelf later**, directly in the list (Enter jumps to the next book), or for many ticked books at once. "No shelf yet" shows what is still to do.
- **Set availability** with one click, or by number when there are several copies.
- **Edit or delete** a book. A deletion can be undone.

## Installing it

Needs web hosting with **PHP 8.0 or newer** and the `pdo_sqlite` and `mbstring` extensions, over HTTPS.

1. Upload the contents of this folder to the web folder of the site. Leave out `tests/`.
2. Make sure PHP can write to the `data/` folder.
3. Open the site **straight away** and choose the librarian password. Until you do, anyone who opens the site could choose it.
4. Check that `https://<your site>/data/.htaccess` shows an error page, not the file. If it does not, ask the hosting provider to block the `data` folder.

When you update the app, never overwrite or delete `data/`: it holds the catalogue.

## Password and backups

- **Forgotten or changed password:** upload an empty file named `reset-password` into `data/`, then open the site and choose a new one. Everyone is logged out; the books stay.
- **Backups:** before the first change of each day the catalogue is copied to `data/backups/`, and the last 30 copies are kept. Download one now and then, because these are on the same server as the original.
- **Restoring:** replace the content of `data/library-….sqlite` with a backup, keeping the original file name.

## Trying it on your own computer

```bash
php -S localhost:8000      # then open http://localhost:8000
```

`http://localhost:8000/?demo` opens a trial version with sample books that needs no password and stores nothing on the server.

```bash
php tests/api_test.php     # tests the API on a temporary database
```

## Files

```
index.html          the page
css/style.css       its look
js/app.js           list, search, adding, editing, login
js/suggest.js       suggestions under the fields
js/texts.js         all wording in Hungarian, Slovak and English
js/store.js         calls to the API
js/demo-store.js    sample data for the trial version
api/                PHP API
data/               the catalogue and its backups (never in Git)
```

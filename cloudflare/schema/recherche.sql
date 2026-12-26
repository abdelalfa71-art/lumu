CREATE TABLE IF NOT EXISTS docs (rid INTEGER PRIMARY KEY AUTOINCREMENT, contenu_id TEXT UNIQUE, segs TEXT);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(texte, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2');

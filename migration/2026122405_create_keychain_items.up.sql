CREATE TABLE IF NOT EXISTS keychain_items (
    id            TEXT PRIMARY KEY,
    workspace_id  TEXT NOT NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('private_key', 'credentials')),
    name          TEXT NOT NULL,
    username      TEXT NOT NULL DEFAULT '',
    password      TEXT NOT NULL DEFAULT '',
    private_key   TEXT NOT NULL DEFAULT '',
    public_key    TEXT NOT NULL DEFAULT '',
    key_type      TEXT NOT NULL DEFAULT '',
    passphrase    TEXT NOT NULL DEFAULT '',
    linked_key_id TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_keychain_workspace ON keychain_items (workspace_id);

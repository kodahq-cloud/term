CREATE TABLE IF NOT EXISTS hosts (
    id           TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL DEFAULT 'default' REFERENCES workspaces (id) ON DELETE CASCADE,
    folder_id    TEXT REFERENCES folders (id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    host         TEXT NOT NULL,
    user         TEXT NOT NULL DEFAULT 'root',
    port         INTEGER NOT NULL DEFAULT 22,
    env          TEXT NOT NULL DEFAULT 'Production' CHECK (env IN ('Production', 'Staging', 'Local')),
    identity     TEXT,
    keychain_id  TEXT,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_hosts_env ON hosts (env);
CREATE INDEX IF NOT EXISTS idx_hosts_workspace ON hosts (workspace_id);
CREATE INDEX IF NOT EXISTS idx_hosts_folder ON hosts (folder_id);
CREATE INDEX IF NOT EXISTS idx_hosts_keychain ON hosts (keychain_id);

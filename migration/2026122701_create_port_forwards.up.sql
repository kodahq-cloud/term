CREATE TABLE IF NOT EXISTS port_forwards (
    id            TEXT PRIMARY KEY,
    workspace_id  TEXT NOT NULL,
    name          TEXT NOT NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('local', 'remote', 'dynamic')),
    host_id       TEXT NOT NULL,
    bind_address  TEXT NOT NULL DEFAULT '127.0.0.1',
    local_port    INTEGER NOT NULL,
    remote_host   TEXT NOT NULL DEFAULT '127.0.0.1',
    remote_port   INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_port_forwards_workspace ON port_forwards (workspace_id);
CREATE INDEX IF NOT EXISTS idx_port_forwards_host ON port_forwards (host_id);

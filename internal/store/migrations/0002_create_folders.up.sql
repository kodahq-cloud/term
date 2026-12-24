-- Folders can contain folders (parent_id) and hosts. Deleting a folder
-- cascades to its sub-folders and the hosts inside them.
CREATE TABLE IF NOT EXISTS folders (
    id            TEXT PRIMARY KEY,
    workspace_id  TEXT NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
    parent_id     TEXT REFERENCES folders (id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_folders_workspace ON folders (workspace_id);
CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders (parent_id);

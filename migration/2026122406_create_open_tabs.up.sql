CREATE TABLE IF NOT EXISTS open_tabs (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    tabs_json TEXT NOT NULL DEFAULT '[]',
    active_tab_id TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS snippets (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    label       TEXT NOT NULL,
    cmd         TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO snippets (label, cmd) VALUES
    ('Docker: running containers', 'docker ps'),
    ('Docker: compose logs (follow)', 'docker compose logs -f --tail=100'),
    ('Tail syslog', 'sudo tail -f /var/log/syslog'),
    ('Disk usage', 'df -h'),
    ('Memory usage', 'free -h'),
    ('Restart nginx', 'sudo systemctl restart nginx');

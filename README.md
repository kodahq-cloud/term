# Koda Term

Fast, minimal SSH terminal client built with **Wails v3 + Go + React + xterm.js**.

- Shares the Koda account session with **Koda API** and **Koda DB** via the OS keychain (`koda-api`).
- Local SQLite database (`modernc.org/sqlite`) at `~/.config/cloud.kodahq.term/koda-term.db` (`~/Library/Application Support/cloud.kodahq.term/koda-term.db` on macOS).
- Local shell & SSH sessions via system `ssh` + PTY (`github.com/creack/pty`).

## Development

```bash
make install   # bun install in frontend/
make dev       # wails3 dev
make build     # wails3 build
```

## Notes

- Copy `.env.example` to `.env` (or export `GRPC_SERVER_ADDR` / `GRPC_USE_TLS`) to point at a local gRPC server.
- Run `make bindings` after changing exported Go service methods.

import type { Snippet } from "./types";

const HISTORY_KEY = "koda-term.cmd-history";
const MAX_HISTORY = 200;

export interface Suggestion {
  text: string;
  source: "history" | "snippet" | "command" | "path";
  label?: string;
}

const PATH_COMMANDS = new Set([
  "cd", "pushd", "ls", "ll", "la", "cat", "tail", "head",
  "cp", "mv", "rm", "mkdir", "rmdir", "touch", "nano",
  "vim", "nvim", "less", "more", "chmod", "chown", "source", "code",
]);

const DIR_ONLY_COMMANDS = new Set(["cd", "pushd", "mkdir", "rmdir"]);

export function extractPathQuery(buf: string): { prefix: string; onlyDirs: boolean } | null {
  const trimmed = buf.trimStart();
  if (!trimmed) return null;
  const parts = trimmed.split(/\s+/);
  const cmd = parts[0]?.toLowerCase() ?? "";
  if (parts.length >= 2) {
    const last = parts[parts.length - 1] ?? "";
    if (last.startsWith("-")) return null;
    if (PATH_COMMANDS.has(cmd) || last.startsWith("/") || last.startsWith("./") || last.startsWith("../") || last.startsWith("~/")) {
      return { prefix: last, onlyDirs: DIR_ONLY_COMMANDS.has(cmd) };
    }
  } else if (trimmed.endsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../") || trimmed.startsWith("~/")) {
    return { prefix: trimmed, onlyDirs: false };
  }
  return null;
}

const COMMON_COMMANDS: string[] = [
  "cd ",
  "ls -la",
  "ls -lh",
  "pwd",
  "cat ",
  "tail -f ",
  "head -n 50 ",
  "grep -rn ",
  "find . -name ",
  "mkdir -p ",
  "rm -rf ",
  "cp -r ",
  "mv ",
  "chmod +x ",
  "chown -R ",
  "tar -czvf ",
  "tar -xzvf ",
  "curl -i ",
  "curl -sS ",
  "wget ",
  "ssh ",
  "scp ",
  "rsync -avz ",
  "df -h",
  "du -sh *",
  "free -h",
  "ps aux | grep ",
  "top",
  "htop",
  "whoami",
  "uname -a",
  "ss -tulpn",
  "ip addr",
  "ping -c 4 ",
  "systemctl status ",
  "systemctl restart ",
  "systemctl reload ",
  "journalctl -u ",
  "journalctl -f",
  "git status",
  "git pull",
  "git push",
  "git log --oneline -n 20",
  "git diff",
  "git branch -a",
  "git checkout ",
  "git add -A",
  "git commit -m \"",
  "docker ps",
  "docker ps -a",
  "docker logs -f ",
  "docker compose up -d",
  "docker compose down",
  "docker compose ps",
  "docker compose logs -f ",
  "docker exec -it ",
  "docker images",
  "docker system prune -f",
  "kubectl get pods",
  "kubectl get svc",
  "kubectl get nodes",
  "kubectl logs -f ",
  "kubectl describe pod ",
  "kubectl exec -it ",
  "nginx -t",
  "sudo systemctl reload nginx",
  "sudo apt update && sudo apt upgrade -y",
  "go test ./...",
  "go build ./...",
  "npm run dev",
  "npm run build",
  "bun install",
  "bun run dev",
  "bun run build",
  "clear",
  "exit",
];

export function loadCommandHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function pushCommandHistory(cmd: string): string[] {
  const cleaned = cmd.trim();
  if (cleaned.length < 2) return loadCommandHistory();
  const prev = loadCommandHistory().filter((c) => c !== cleaned);
  const next = [cleaned, ...prev].slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function getSuggestions(
  prefix: string,
  history: string[],
  snippets: Snippet[],
  limit = 6,
): Suggestion[] {
  const q = prefix.trimStart();
  if (q.length < 1) return [];
  const lower = q.toLowerCase();

  const seen = new Set<string>();
  const out: Suggestion[] = [];

  const add = (text: string, source: Suggestion["source"], label?: string) => {
    if (out.length >= limit) return;
    if (!text || text === q) return;
    const key = text.toLowerCase();
    if (seen.has(key)) return;
    if (!key.startsWith(lower)) return;
    seen.add(key);
    out.push({ text, source, label });
  };

  for (const h of history) add(h, "history");
  for (const s of snippets) add(s.cmd, "snippet", s.label);
  for (const c of COMMON_COMMANDS) add(c, "command");

  return out;
}

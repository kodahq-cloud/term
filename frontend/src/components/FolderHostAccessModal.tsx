import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "../../../../core/ui";
import { listFolders, listHosts } from "../db";
import { getUserResourceAccess, setUserResourceAccess } from "../sync";
import type { Folder, Host, TeamMember } from "../types";
import { Icon } from "./Icon";

export interface ResourceAccessItem {
  id: string;
  kind: "folder" | "host";
  name: string;
  subtitle?: string;
  hasAccess: boolean;
  role: "admin" | "member" | "viewer";
}

interface StoredAccessMap {
  [resourceKey: string]: { hasAccess: boolean; role: "admin" | "member" | "viewer" };
}

export function getMemberAccessStorageKey(workspaceId: string, userId: string): string {
  return `koda-term.access.${workspaceId}.${userId}`;
}

export function loadStoredMemberAccess(workspaceId: string, userId: string): StoredAccessMap {
  try {
    const raw = localStorage.getItem(getMemberAccessStorageKey(workspaceId, userId));
    return raw ? (JSON.parse(raw) as StoredAccessMap) : {};
  } catch {
    return {};
  }
}

export function countGrantedAccess(workspaceId: string, userId: string): { custom: boolean; count: number } {
  const map = loadStoredMemberAccess(workspaceId, userId);
  const keys = Object.keys(map);
  if (keys.length === 0) return { custom: false, count: 0 };
  return { custom: true, count: keys.filter((k) => map[k]?.hasAccess).length };
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  targetMember: TeamMember | null;
  canManage: boolean;
  onSaved?: () => void;
}

export function FolderHostAccessModal({
  isOpen,
  onClose,
  workspaceId,
  targetMember,
  canManage,
  onSaved,
}: Props) {
  const [items, setItems] = useState<ResourceAccessItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!isOpen || !workspaceId || !targetMember) {
      setItems([]);
      setSearchQuery("");
      setErrorMsg("");
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setErrorMsg("");
    Promise.all([
      listFolders(workspaceId),
      listHosts(workspaceId),
      getUserResourceAccess(workspaceId, targetMember.userId || targetMember.id).catch(() => null),
    ])
      .then(([folders, hosts, serverAccess]: [Folder[], Host[], { items?: { resource_type: string; resource_id: string; has_access: boolean; role: string }[] } | null]) => {
        if (cancelled) return;
        const stored: StoredAccessMap = { ...loadStoredMemberAccess(workspaceId, targetMember.userId || targetMember.id) };
        if (serverAccess?.items && serverAccess.items.length > 0) {
          for (const rule of serverAccess.items) {
            const key = `${rule.resource_type}:${rule.resource_id}`;
            stored[key] = {
              hasAccess: rule.has_access,
              role: (rule.role as "admin" | "member" | "viewer") || "member",
            };
          }
        }
        const defaultAccess = Object.keys(stored).length === 0;
        const folderMap = new Map(folders.map((f) => [f.id, f.name]));

        const next: ResourceAccessItem[] = [
          ...folders.map((f): ResourceAccessItem => {
            const key = `folder:${f.id}`;
            const saved = stored[key];
            return {
              id: f.id,
              kind: "folder",
              name: f.name,
              subtitle: f.parentId ? `Inside ${folderMap.get(f.parentId) || "folder"}` : "Root folder",
              hasAccess: saved ? saved.hasAccess : defaultAccess,
              role: saved?.role || "member",
            };
          }),
          ...hosts.map((h): ResourceAccessItem => {
            const key = `host:${h.id}`;
            const saved = stored[key];
            return {
              id: h.id,
              kind: "host",
              name: h.name || h.host,
              subtitle: `${h.user || "root"}@${h.host}:${h.port || 22}${h.folderId && folderMap.get(h.folderId) ? ` · ${folderMap.get(h.folderId)}` : ""}`,
              hasAccess: saved ? saved.hasAccess : defaultAccess,
              role: saved?.role || "member",
            };
          }),
        ];
        setItems(next);
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "Failed to load folders and hosts.");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, workspaceId, targetMember]);

  const toggleItem = (kind: "folder" | "host", id: string) => {
    if (!canManage) return;
    setItems((prev) =>
      prev.map((it) => (it.kind === kind && it.id === id ? { ...it, hasAccess: !it.hasAccess } : it))
    );
  };

  const setItemRole = (kind: "folder" | "host", id: string, role: "admin" | "member" | "viewer") => {
    if (!canManage) return;
    setItems((prev) =>
      prev.map((it) => (it.kind === kind && it.id === id ? { ...it, role } : it))
    );
  };

  const setAll = (value: boolean) => {
    if (!canManage) return;
    setItems((prev) => prev.map((it) => ({ ...it, hasAccess: value })));
  };

  const handleSave = async () => {
    if (!targetMember) return;
    const targetUserId = targetMember.userId || targetMember.id;
    const map: StoredAccessMap = {};
    const payload = items.map((it) => {
      map[`${it.kind}:${it.id}`] = { hasAccess: it.hasAccess, role: it.role };
      return {
        resource_type: it.kind,
        resource_id: it.id,
        has_access: it.hasAccess,
        role: it.role,
      };
    });
    try {
      localStorage.setItem(getMemberAccessStorageKey(workspaceId, targetUserId), JSON.stringify(map));
    } catch {
      // ignore local storage error
    }
    try {
      await setUserResourceAccess(workspaceId, targetUserId, payload);
    } catch {
      // keep local cache if workspace is local-only or server is offline
    }
    onSaved?.();
    onClose();
  };

  const q = searchQuery.trim().toLowerCase();
  const filtered = q
    ? items.filter((it) => it.name.toLowerCase().includes(q) || (it.subtitle || "").toLowerCase().includes(q))
    : items;

  const grantedCount = items.filter((it) => it.hasAccess).length;

  return (
    <Dialog open={isOpen} onClose={onClose}>
      <DialogHeader>
        <div>
          <DialogTitle>Folder &amp; Host Access</DialogTitle>
          <DialogDescription>
            Manage permissions for <span className="font-semibold text-foreground">{targetMember?.name || targetMember?.email}</span>
          </DialogDescription>
        </div>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-3 max-h-[60vh] overflow-hidden">
        {errorMsg && (
          <div className="p-2.5 rounded border border-destructive/30 bg-destructive/10 text-destructive text-xs">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="relative flex-1 min-w-45">
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search folders or hosts..."
              className="h-8 text-xs"
            />
          </div>
          {canManage && items.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Button variant="secondary" size="sm" onClick={() => setAll(true)}>
                Select All
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setAll(false)}>
                Revoke All
              </Button>
            </div>
          )}
        </div>

        <div className="text-2xs text-muted-foreground flex items-center justify-between">
          <span>{grantedCount} of {items.length} folders/hosts granted</span>
          <span>Saved per workspace member</span>
        </div>

        <div className="flex-1 overflow-y-auto border border-border rounded-lg divide-y divide-border bg-background/40">
          {isLoading ? (
            <div className="p-6 text-center text-xs text-muted-foreground">Loading folders &amp; hosts...</div>
          ) : filtered.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              {items.length === 0 ? "No folders or hosts in this workspace yet." : "No matching folders or hosts."}
            </div>
          ) : (
            filtered.map((it) => (
              <div
                key={`${it.kind}:${it.id}`}
                className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-hover/30"
              >
                <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={it.hasAccess}
                    disabled={!canManage}
                    onChange={() => toggleItem(it.kind, it.id)}
                    className="size-4 accent-primary cursor-pointer"
                  />
                  <span className="inline-flex items-center justify-center size-7 rounded-md bg-elevated border border-border text-muted-foreground shrink-0">
                    <Icon name={it.kind === "folder" ? "folder" : "terminal"} size={14} />
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground truncate flex items-center gap-1.5">
                      <span className="truncate">{it.name}</span>
                      <span className="text-3xs uppercase px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border shrink-0">
                        {it.kind}
                      </span>
                    </div>
                    {it.subtitle && <div className="text-2xs text-muted-foreground truncate font-mono">{it.subtitle}</div>}
                  </div>
                </label>

                <select
                  value={it.role}
                  disabled={!canManage || !it.hasAccess}
                  onChange={(e) => setItemRole(it.kind, it.id, e.target.value as "admin" | "member" | "viewer")}
                  className="h-7 px-2 rounded border border-border bg-surface text-foreground text-xs outline-none disabled:opacity-40"
                >
                  <option value="admin">Admin</option>
                  <option value="member">Member</option>
                  <option value="viewer">Viewer</option>
                </select>
              </div>
            ))
          )}
        </div>
      </DialogBody>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        {canManage && (
          <Button onClick={handleSave}>
            Save Permissions
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

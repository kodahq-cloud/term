import { useState } from "react";
import type { Session, Workspace } from "../types";

export function WorkspacePage({ workspace, session, onRename }: { workspace?: Workspace; session: Session; onRename: (name: string) => void }) {
  const [name, setName] = useState(workspace?.name ?? "");
  return (
    <div className="page">
      <h1>Workspace</h1>
      <div className="card">
        <div className="field">
          <label>Workspace name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <button className="btn primary" disabled={!name.trim() || name === workspace?.name} onClick={() => onRename(name.trim())}>
          Save
        </button>
      </div>
      <div className="card">
        <div className="strong">Owner</div>
        <div className="muted mono">{`${session.user.name} · ${session.user.email}`}</div>
      </div>
    </div>
  );
}

export function SftpPage() {
  return (
    <div className="page">
      <h1>SFTP</h1>
      <div className="card muted">
        <div>Integrated file transfer is coming soon.</div>
        <div className="dropzone">Drop files here to upload</div>
      </div>
    </div>
  );
}

export function InvoicesPage() {
  return (
    <div className="page">
      <h1>Invoices</h1>
      <div className="card muted">No invoices yet.</div>
    </div>
  );
}

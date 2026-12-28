"use client";

import * as React from "react";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

interface ReportKey {
  id: string;
  name: string;
  tokenHint: string;
  reportIds: string[];
  allowAnalytics: boolean;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
}

interface AccessData {
  keys: ReportKey[];
  reports: { id: string; title: string }[];
  analyticsAllowed: boolean;
  lifetimeDays: number;
}

const mutationHeaders = {
  "Content-Type": "application/json",
  "X-Requested-With": "XMLHttpRequest",
};

function displayDate(value: string) {
  return new Date(value).toLocaleDateString();
}

export function ReportAccess() {
  const [data, setData] = React.useState<AccessData | null>(null);
  const [name, setName] = React.useState("");
  const [selected, setSelected] = React.useState<string[]>([]);
  const [analytics, setAnalytics] = React.useState(false);
  const [token, setToken] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const tokenInput = React.useRef<HTMLInputElement>(null);

  const load = React.useCallback(async () => {
    const response = await workflowFetch("/api/user/report-access", { credentials: "include", cache: "no-store" });
    const body = await response.json().catch(() => null);
    if (!response.ok || !Array.isArray(body?.keys) || !Array.isArray(body?.reports)) {
      throw new Error(body?.error || "Could not load reporting access.");
    }
    setData(body as AccessData);
  }, []);

  React.useEffect(() => {
    void load().catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load reporting access."));
  }, [load]);

  async function createKey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const response = await workflowFetch("/api/user/report-access", {
        method: "POST", credentials: "include", headers: mutationHeaders,
        body: JSON.stringify({ name, reportIds: selected, allowAnalytics: analytics }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body?.token) throw new Error(body?.error || "Could not create reporting key.");
      setToken(body.token);
      setName("");
      setSelected([]);
      setAnalytics(false);
      setMessage("Reporting key created.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create reporting key.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeKey(id: string) {
    if (!window.confirm("Revoke this reporting key? Connected agents will lose access.")) return;
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const response = await workflowFetch("/api/user/report-access?id=" + encodeURIComponent(id), {
        method: "DELETE", credentials: "include", headers: mutationHeaders,
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "Could not revoke reporting key.");
      setMessage("Reporting key revoked.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke reporting key.");
    } finally {
      setBusy(false);
    }
  }

  async function copyToken() {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setMessage("Reporting key copied.");
    } catch {
      tokenInput.current?.focus();
      tokenInput.current?.select();
      setError("Copy the selected key using your keyboard.");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
          Reporting API access
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
        {token && (
          <div className="space-y-2 rounded-lg border p-3">
            <label htmlFor="new-report-token" className="text-sm font-medium">New reporting key</label>
            <p className="text-sm text-muted-foreground">Copy this key now. It will not be shown again.</p>
            <Input id="new-report-token" ref={tokenInput} value={token} readOnly autoComplete="off" />
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => void copyToken()}>Copy key</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => { setToken(null); setError(null); setMessage(null); }}>Done</Button>
            </div>
          </div>
        )}
        {data && (
          <>
            <div className="space-y-2">
              <p className="text-sm font-medium">Your keys</p>
              {data.keys.length === 0 ? <p className="text-sm text-muted-foreground">No reporting keys created.</p> : (
                <ul className="divide-y rounded-lg border">
                  {data.keys.map(key => (
                    <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                      <div className="min-w-0 text-sm">
                        <p className="font-medium">{key.name} ···{key.tokenHint}</p>
                        <p className="text-muted-foreground">
                          {new Date(key.expiresAt).getTime() <= Date.now() ? "Expired" : "Expires"} {displayDate(key.expiresAt)}
                          {" · "}{key.reportIds.length} reports{key.allowAnalytics ? " · Analytics" : ""}
                        </p>
                      </div>
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void revokeKey(key.id)}>Revoke</Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <form onSubmit={createKey} className="space-y-4 border-t pt-4">
              <p className="text-sm font-medium">Create a reporting key</p>
              <div className="grid gap-2">
                <label htmlFor="report-key-name" className="text-sm">Key name</label>
                <Input id="report-key-name" value={name} onChange={event => setName(event.target.value)} required maxLength={80} />
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Reports</legend>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => setSelected(data.reports.map(report => report.id))}>Select all</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setSelected([])}>Clear</Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {data.reports.map(report => (
                    <label key={report.id} className="flex items-center gap-2 text-sm">
                      <Checkbox checked={selected.includes(report.id)} onChange={event => setSelected(previous =>
                        event.target.checked ? [...previous, report.id] : previous.filter(id => id !== report.id)
                      )} />
                      {report.title}
                    </label>
                  ))}
                </div>
              </fieldset>
              {data.analyticsAllowed && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={analytics} onChange={event => setAnalytics(event.target.checked)} />
                  Include reporting analytics
                </label>
              )}
              <p className="text-sm text-muted-foreground">Keys expire after {data.lifetimeDays} days. Access follows your current permissions.</p>
              <Button type="submit" size="sm" disabled={busy || !!token || !name.trim() || (!selected.length && !analytics)}>Create key</Button>
            </form>
            <a href="/api/reporting/openapi" target="_blank" rel="noreferrer" className="text-sm text-primary underline">OpenAPI specification</a>
          </>
        )}
        {!data && !error && <p role="status" className="text-sm text-muted-foreground">Loading reporting access…</p>}
      </CardContent>
    </Card>
  );
}

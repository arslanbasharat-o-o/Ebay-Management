"use client";

import { workflowFetch } from "@/lib/ui/use-workflow-alerts";

import * as React from "react";
import { AlertCircle, Check, KeyRound, Plus, Trash2 } from "lucide-react";
import { authClient } from "@/lib/auth/auth-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface PasskeyItem {
  id: string;
  name?: string | null;
  deviceType?: string;
  createdAt?: string | Date | null;
}

export function PasskeyManagement() {
  const [passkeys, setPasskeys] = React.useState<PasskeyItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [adding, setAdding] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [passkeyName, setPasskeyName] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  const loadPasskeys = React.useCallback(async () => {
    try {
      setLoading(true);
      const res = await workflowFetch("/api/auth/passkey/list-user-passkeys", {
        credentials: "include",
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setPasskeys([]);
        return;
      }
      setPasskeys(Array.isArray(data) ? (data as PasskeyItem[]) : []);
    } catch {
      setPasskeys([]);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadPasskeys();
  }, [loadPasskeys]);

  const handleAddPasskey = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setMessage(null);

    if (typeof window === "undefined" || typeof PublicKeyCredential === "undefined") {
      setError("Passkeys are not supported in this browser.");
      return;
    }

    if (typeof authClient.passkey?.addPasskey !== "function") {
      setError("Passkey registration is currently unavailable.");
      return;
    }

    setAdding(true);
    try {
      const result = await authClient.passkey.addPasskey({
        name: passkeyName.trim() || "Work device",
      });
      if (result?.error) {
        const msg = result.error.message || "Couldn't register this passkey. Try again.";
        const code = (result.error as { code?: string }).code;
        if (code !== "AUTH_CANCELLED" && !/cancel|aborted/i.test(msg)) {
          setError(msg);
        }
        return;
      }
      setPasskeyName("");
      setMessage("Passkey added.");
      await loadPasskeys();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Couldn't register this passkey.";
      if (!/cancel|aborted/i.test(msg)) {
        setError(msg);
      }
    } finally {
      setAdding(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    setError(null);
    setMessage(null);
    setDeletingId(id);
    try {
      const res = await workflowFetch("/api/auth/passkey/delete-passkey", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.message || data?.error?.message || "Couldn't remove this passkey.");
      }
      setMessage("Passkey removed.");
      await loadPasskeys();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Couldn't remove this passkey.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
          Passkeys
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {message && (
          <div role="status" className="flex items-center gap-2 rounded-lg border border-success/20 bg-success/10 p-3 text-xs text-success">
            <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{message}</span>
          </div>
        )}
        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 p-3 text-xs text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleAddPasskey} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            aria-label="Passkey name"
            placeholder="Device name (e.g. MacBook Touch ID)"
            value={passkeyName}
            onChange={(event) => setPasskeyName(event.target.value)}
            maxLength={80}
            className="max-w-sm"
            disabled={adding}
          />
          <Button type="submit" size="sm" isPending={adding} loadingText="Adding passkey…">
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Add passkey
          </Button>
        </form>

        {loading ? (
          <p className="text-sm text-muted-foreground">Loading passkeys…</p>
        ) : passkeys.length === 0 ? (
          <p className="text-sm text-muted-foreground">No passkeys registered.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {passkeys.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium text-foreground">
                    {item.name?.trim() || "Passkey"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {item.createdAt ? `Added ${new Date(item.createdAt).toLocaleDateString()}` : "Registered"}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={deletingId === item.id}
                  onClick={() => void handleDeletePasskey(item.id)}
                  aria-label={`Remove ${item.name?.trim() || "passkey"}`}
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

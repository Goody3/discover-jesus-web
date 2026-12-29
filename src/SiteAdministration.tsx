import { useCallback, useEffect, useState } from "react";
import { apiRequest, type ApiRequestBody, type ApiResponse } from "./api";

type Account = ApiResponse<"ListSiteAdminAccounts">["accounts"][number];
type AuthoringRole = "DraftEditor" | "Publisher";
const pageSize = 50;

interface SiteAdministrationProps {
  accountId: string;
  onRefreshSession: () => Promise<void>;
}

export function SiteAdministration({ accountId, onRefreshSession }: SiteAdministrationProps) {
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<ApiResponse<"ListSiteAdminAccounts"> | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadAccounts = useCallback(async (pageOffset: number) => {
    setPage(null);
    setLoading(true);
    try {
      const result = await apiRequest<ApiResponse<"ListSiteAdminAccounts">>(
        `/api/site-admin/accounts?offset=${pageOffset}`,
      );
      setPage(result);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setError("");
    void loadAccounts(offset).catch((requestError: unknown) =>
      setError(requestError instanceof Error ? requestError.message : "Unable to load accounts."),
    );
  }, [loadAccounts, offset]);

  async function setGrant(account: Account, role: AuthoringRole) {
    const granted = !account.roles.includes(role);
    if (
      !window.confirm(
        `${granted ? "Grant" : "Revoke"} ${role} for ${account.name ?? "unnamed account"} (${account.accountId})?`,
      )
    ) {
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      await apiRequest<ApiResponse<"SetSiteAdminAuthoringGrant">>(
        `/api/site-admin/accounts/${encodeURIComponent(account.accountId)}/grants/${role}`,
        {
          method: "PUT",
          body: JSON.stringify({ granted } satisfies ApiRequestBody<"SetSiteAdminAuthoringGrant">),
        },
      );
    } catch (requestError) {
      const detail = requestError instanceof Error ? ` ${requestError.message}` : "";
      setError(
        `Could not confirm the access change.${detail} Reload the account list before retrying.`,
      );
      setPage(null);
      setBusy(false);
      return;
    }

    if (account.accountId.toLowerCase() === accountId.toLowerCase()) {
      try {
        await onRefreshSession();
      } catch {
        setBusy(false);
        return;
      }
    }
    try {
      await loadAccounts(offset);
      setNotice("Access updated.");
    } catch {
      setError("Access changed, but could not refresh the account list. Reload before retrying.");
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="account-access-title">
      <div className="page-heading">
        <div>
          <div className="eyebrow">SITE ADMINISTRATION</div>
          <h1 id="account-access-title">Account access</h1>
          <p>Verify the person's identity and full account ID before changing access.</p>
        </div>
      </div>
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="alert alert-success" role="status">
          {notice}
        </div>
      )}
      {loading ? (
        <p role="status">Loading accounts…</p>
      ) : page ? (
        <>
          {page.accounts.length === 0 ? (
            <p>No accounts on this page.</p>
          ) : (
            <ul className="site-admin-accounts">
              {page.accounts.map((account) => (
                <li key={account.accountId} className="site-admin-account">
                  <div>
                    <strong>{account.name ?? "Unnamed account"}</strong>
                    {account.disabled && <span> (disabled)</span>}
                    <div className="site-admin-account-id">{account.accountId}</div>
                  </div>
                  <div className="site-admin-actions">
                    {(["DraftEditor", "Publisher"] as const).map((role) => {
                      const granted = account.roles.includes(role);
                      return (
                        <button
                          key={role}
                          className="button button-secondary"
                          type="button"
                          disabled={busy || (account.disabled && !granted)}
                          onClick={() => void setGrant(account, role)}
                          aria-label={`${granted ? "Revoke" : "Grant"} ${role} for ${account.name ?? "unnamed account"} ${account.accountId}`}
                        >
                          {granted ? "Revoke" : "Grant"} {role}
                        </button>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="site-admin-actions">
            <button
              type="button"
              className="button button-secondary"
              disabled={busy || offset === 0}
              onClick={() => setOffset((current) => Math.max(0, current - pageSize))}
            >
              Previous
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy || !page.hasMore}
              onClick={() => setOffset((current) => current + pageSize)}
            >
              Next
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => {
            setError("");
            void loadAccounts(offset).catch((requestError: unknown) =>
              setError(
                requestError instanceof Error ? requestError.message : "Unable to load accounts.",
              ),
            );
          }}
        >
          Retry
        </button>
      )}
    </section>
  );
}

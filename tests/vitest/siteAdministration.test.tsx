import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../../src/App";
import { installFakeApi } from "./fakeApi";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const adminId = "11111111-1111-1111-1111-111111111111";
const otherId = "22222222-2222-2222-2222-222222222222";
const csrfToken = "test-csrf-token";

describe("Site Admin access", () => {
  it("lets a Site Admin without authoring roles browse account pages without requesting authoring data", async () => {
    const { requests } = installFakeApi({
      "GET /api/auth/session": { body: { accountId: adminId, roles: ["SiteAdmin"], csrfToken } },
      "GET /health": { body: { status: "healthy" } },
      "GET /api/site-admin/accounts": ({ search }) => ({
        body:
          search === "?offset=50"
            ? {
                accounts: [{ accountId: otherId, name: "Second", disabled: true, roles: [] }],
                hasMore: false,
              }
            : {
                accounts: [{ accountId: adminId, name: "First", disabled: false, roles: [] }],
                hasMore: true,
              },
      }),
    });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText(adminId)).toBeInTheDocument();
    expect(screen.getByText("First")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create a page" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText(otherId)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: `Grant Publisher for Second ${otherId}` }),
    ).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByText(adminId)).toBeInTheDocument();
    expect(requests.some((request) => request.path === "/api/pages/")).toBe(false);
    expect(requests.some((request) => request.path === "/api/reusable-components")).toBe(false);
  });

  it("refreshes the session after self-grant and revocation without losing Site Admin access", async () => {
    let granted = false;
    const { requests } = installFakeApi({
      "GET /api/auth/session": () => ({
        body: {
          accountId: adminId,
          roles: granted ? ["SiteAdmin", "Publisher"] : ["SiteAdmin"],
          csrfToken,
        },
      }),
      "GET /health": { body: { status: "healthy" } },
      "GET /api/pages/": { body: [] },
      "GET /api/reusable-components": { body: [] },
      "GET /api/site-admin/accounts": () => ({
        body: {
          accounts: [
            {
              accountId: adminId,
              name: "Admin",
              disabled: false,
              roles: granted ? ["Publisher"] : [],
            },
          ],
          hasMore: false,
        },
      }),
      [`PUT /api/site-admin/accounts/${adminId}/grants/Publisher`]: ({ body }) => {
        granted = (body as { granted: boolean }).granted;
        return { status: 204 };
      },
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<App />);

    await user.click(
      await screen.findByRole("button", { name: `Grant Publisher for Admin ${adminId}` }),
    );
    await user.click(await screen.findByRole("button", { name: "Pages" }));
    expect(await screen.findByRole("button", { name: "Create a page" })).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(adminId));
    await user.click(screen.getByRole("button", { name: "Account access" }));
    await user.click(
      await screen.findByRole("button", { name: `Revoke Publisher for Admin ${adminId}` }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Create a page" })).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByRole("button", { name: `Grant Publisher for Admin ${adminId}` }),
    ).toBeInTheDocument();
    const mutations = requests.filter((request) => request.method === "PUT");
    expect(mutations.map((request) => request.body)).toEqual([
      { granted: true },
      { granted: false },
    ]);
    expect(mutations.every((request) => request.headers.get("X-CSRF-Token") === csrfToken)).toBe(
      true,
    );
    expect(requests.filter((request) => request.path === "/api/auth/session")).toHaveLength(3);
  });

  it("hides account management from non-admins", async () => {
    const { requests } = installFakeApi({
      "GET /health": { body: { status: "healthy" } },
      "GET /api/pages/": { body: [] },
      "GET /api/reusable-components": { body: [] },
    });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Create a page" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Account access" })).not.toBeInTheDocument();
    expect(requests.some((request) => request.path === "/api/site-admin/accounts")).toBe(false);
  });

  it("clears the local session when a self-grant succeeds but session refresh fails", async () => {
    let sessionRequests = 0;
    installFakeApi({
      "GET /api/auth/session": () => {
        sessionRequests++;
        return sessionRequests === 1
          ? { body: { accountId: adminId, roles: ["SiteAdmin"], csrfToken } }
          : { status: 503, body: { title: "Unavailable." } };
      },
      "GET /health": { body: { status: "healthy" } },
      "GET /api/site-admin/accounts": {
        body: {
          accounts: [{ accountId: adminId, name: "Admin", disabled: false, roles: [] }],
          hasMore: false,
        },
      },
      [`PUT /api/site-admin/accounts/${adminId}/grants/Publisher`]: { status: 204 },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<App />);
    await user.click(
      await screen.findByRole("button", { name: `Grant Publisher for Admin ${adminId}` }),
    );
    expect(await screen.findByText(/session could not be refreshed/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Account access" })).not.toBeInTheDocument();
  });

  it("surfaces an unconfirmed change and requires reloading the account list before retry", async () => {
    installFakeApi({
      "GET /api/auth/session": { body: { accountId: adminId, roles: ["SiteAdmin"], csrfToken } },
      "GET /health": { body: { status: "healthy" } },
      "GET /api/site-admin/accounts": {
        body: {
          accounts: [{ accountId: otherId, name: "Other", disabled: false, roles: [] }],
          hasMore: false,
        },
      },
      [`PUT /api/site-admin/accounts/${otherId}/grants/Publisher`]: {
        status: 403,
        body: { title: "Access denied." },
      },
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<App />);
    await user.click(
      await screen.findByRole("button", { name: `Grant Publisher for Other ${otherId}` }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not confirm the access change.",
    );
    expect(
      screen.queryByRole("button", { name: `Grant Publisher for Other ${otherId}` }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("button", { name: `Grant Publisher for Other ${otherId}` }),
    ).toBeInTheDocument();
  });
});

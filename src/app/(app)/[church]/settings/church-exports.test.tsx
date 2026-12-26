import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChurchExport, ChurchExportContents, ListedChurchExport } from "@/features/church-transfer/schemas";
import { PrivateReads } from "@/hooks/use-private-read";
import { renderWithIntl } from "@test/helpers/render";
import { ChurchExports } from "./church-exports";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./export-actions", () => ({ requestChurchExportAction: vi.fn() }));

const contents: ChurchExportContents = {
    warning: "Sensitive data",
    acknowledgement: "I understand",
    exported: [{ key: "people", text: "People" }],
    notExported: [{ key: "notifications", text: "Notifications" }],
};

const now = new Date("2028-01-01T10:00:00.000Z");
const later = new Date("2028-01-08T10:00:00.000Z");

const queued: ChurchExport = {
    id: "exp-1",
    status: "queued",
    size: null,
    failureCode: null,
    createdAt: now,
    readyAt: null,
    expiresAt: null,
};

const listed = (id: string, status: ListedChurchExport["status"]): ListedChurchExport => ({
    id,
    status,
    size: status === "ready" ? 2_000_000 : null,
    failureCode: null,
    createdAt: now,
    readyAt: status === "ready" ? now : null,
    expiresAt: status === "ready" ? later : null,
    requestedBy: { id: "u1", name: "Ada", email: "ada@example.org" },
    downloads: [],
});

const json = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
    vi.unstubAllGlobals();
});

it("polls a running export and refreshes the list through SWR", async () => {
    const fetchMock = vi.mocked(fetch);
    const ready = { ...queued, status: "ready", size: 2_000_000, expiresAt: later.toISOString() };
    fetchMock.mockImplementation(async (url) => {
        if (url === "/api/v1/churches/c1/exports/exp-1") return json(ready);
        if (url === "/api/v1/churches/c1/exports?page=1") {
            return json({ data: [listed("exp-1", "ready")], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
        }
        throw new Error(`Unexpected fetch: ${String(url)}`);
    });

    renderWithIntl(
        <PrivateReads userId="u1">
            <ChurchExports
                churchId="c1"
                contents={contents}
                followed={queued}
                initial={{ data: [listed("exp-1", "queued")], pagination: { page: 1, pageSize: 20, total: 1 } }}
            />
        </PrivateReads>,
    );

    expect(await screen.findByText("The export is ready")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/v1/churches/c1/exports/exp-1", expect.anything()));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/v1/churches/c1/exports?page=1", expect.anything()));
});

it("keeps the previous page visible and stays busy while loading the next page", async () => {
    const fetchMock = vi.mocked(fetch);
    let resolvePage!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (resolvePage = resolve)));
    const user = userEvent.setup();
    renderWithIntl(
        <PrivateReads userId="u1">
            <ChurchExports
                churchId="c1"
                contents={contents}
                followed={null}
                initial={{ data: [listed("exp-1", "ready")], pagination: { page: 1, pageSize: 1, total: 2 } }}
            />
        </PrivateReads>,
    );

    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/v1/churches/c1/exports?page=2", expect.anything()));

    // Previous page row stays visible (no empty-state flash) and the table stays busy
    expect(screen.getByText("Ada")).toBeInTheDocument();
    expect(screen.queryByText("No exports yet.")).not.toBeInTheDocument();
    const busyRegion = screen.getByRole("table").closest("[aria-busy]");
    expect(busyRegion).toHaveAttribute("aria-busy", "true");

    resolvePage(
        json({
            data: [{ ...listed("exp-2", "ready"), requestedBy: { id: "u2", name: "Grace", email: "grace@example.org" } }],
            pagination: { page: 2, pageSize: 1, total: 2, totalPages: 2 },
        }),
    );

    expect(await screen.findByText("Grace")).toBeInTheDocument();
    await waitFor(() => expect(busyRegion).not.toHaveAttribute("aria-busy"));
});

import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PrivateReads } from "@/hooks/use-private-read";
import type { ChurchImport } from "@/features/church-transfer/schemas";
import { renderWithIntl } from "@test/helpers/render";
import { ChurchImports } from "./church-imports";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const now = new Date("2028-01-01T10:00:00.000Z");
const running: ChurchImport = {
    id: "imp-1",
    status: "importing",
    sourceChurchName: "Central Church",
    slug: "central",
    churchId: null,
    failureCode: null,
    createdAt: now,
    finishedAt: null,
};

const json = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

beforeEach(() => {
    refresh.mockReset();
    vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

it("keeps its status region in the accessibility tree while empty", () => {
    renderWithIntl(
        <PrivateReads userId="u1">
            <ChurchImports imports={[]} />
        </PrivateReads>,
    );
    const region = screen.getByRole("status", { name: "Imports" });
    expect(region).toBeInTheDocument();
    expect(region).not.toHaveClass("hidden");
});

it("polls through /api/v1/church-imports, refreshes once when finished, and announces the end in the existing region", async () => {
    const fetchMock = vi.mocked(fetch);
    const finished = { ...running, status: "done", churchId: "c-new", finishedAt: "2028-01-01T10:02:00.000Z" };
    fetchMock.mockResolvedValueOnce(json({ data: [finished], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 } }));

    renderWithIntl(
        <PrivateReads userId="u1">
            <ChurchImports imports={[running]} />
        </PrivateReads>,
    );

    const region = screen.getByRole("status", { name: "Imports" });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/v1/church-imports", expect.anything()));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(region).toHaveTextContent(/Central Church/);
    // Still the same region element
    expect(screen.getByRole("status", { name: "Imports" })).toBe(region);

    // Waiting further does not refresh again
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(refresh).toHaveBeenCalledTimes(1);
});

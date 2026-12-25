import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PrivateReads } from "@/hooks/use-private-read";
import { renderWithIntl } from "@test/helpers/render";
import type { KnowledgeIndexStatus } from "@/features/assistant/schemas";
import { AISettings } from "./settings";
import { instanceSettings } from "./instance-settings.fixture";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const idle: KnowledgeIndexStatus = { serving: "old", routed: "new", building: null, stopped: null, progress: null, estimate: null };
const at = (done: number): KnowledgeIndexStatus => ({ ...idle, building: "new", progress: { done, total: 1200 } });
let server: KnowledgeIndexStatus;
let reads: string[] = [];

beforeEach(() => {
    reads = [];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal("fetch", async (url: string) => {
        reads.push(url);
        return Response.json(server);
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const show = () =>
    renderWithIntl(
        <PrivateReads userId="admin">
            <AISettings initial={instanceSettings} index={server} />
        </PrivateReads>,
    );

it("moves the progress of a rebuild and ends by itself, leaving the focus on the card", async () => {
    server = at(1);
    show();
    expect(screen.getByText("1 of 1,200 sources rebuilt")).toBeVisible();
    server = at(1000);
    await pass(5000);
    expect(screen.getByText("1,000 of 1,200 sources rebuilt")).toBeVisible();
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "1000");

    screen.getByText("Stop the rebuild").closest("button")!.focus();
    server = { ...idle, serving: "new" };
    await pass(5000);
    await waitFor(() => expect(screen.queryByText("Stop the rebuild")).not.toBeInTheDocument());
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Answering with: new");
    expect(screen.getByText("Church knowledge index")).toHaveFocus();

    const before = reads.length;
    expect([...new Set(reads)]).toEqual(["/api/v1/instance/ai/knowledge-index"]);
    await pass(20000);
    expect(reads).toHaveLength(before);
});

it("shows what the page read the next time it opens, not the end of an earlier rebuild", async () => {
    server = idle;
    const Page = ({ open }: { open: boolean }) => (
        <PrivateReads userId="admin">{open && <AISettings initial={instanceSettings} index={server} />}</PrivateReads>
    );
    const { rerender } = renderWithIntl(<Page open />);
    await pass(100);
    rerender(<Page open={false} />);
    server = at(5);
    rerender(<Page open />);
    expect(screen.getByText("5 of 1,200 sources rebuilt")).toBeVisible();
    expect(screen.getByText("Stop the rebuild")).toBeVisible();
});

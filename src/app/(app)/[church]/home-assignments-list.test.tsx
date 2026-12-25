import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PrivateReads } from "@/hooks/use-private-read";
import { renderWithIntl } from "@test/helpers/render";
import { type HomeAssignmentCardItem, HomeAssignmentsList } from "./home-assignments-list";
import { respondToAssignmentAction } from "./schedules/actions";

vi.mock("./schedules/actions", () => ({ respondToAssignmentAction: vi.fn() }));
const { refresh, drawn } = vi.hoisted(() => ({ refresh: vi.fn(), drawn: [] as string[] }));
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh }) }));
// Rendered once by each card: tells which cards render, and how many times
vi.mock("./services/format-service-hours", () => ({
    formatServiceHours: (_format: unknown, _t: unknown, { name }: { name: string }) => void drawn.push(name),
}));

const item = (id: string, name: string): HomeAssignmentCardItem => ({
    id,
    publishedAt: "2029-05-01T00:00:00.000Z",
    positionName: null,
    status: "pending",
    confirmationDeadline: null,
    urgencyBadge: null,
    needsResponse: true,
    canConfirm: true,
    canDecline: true,
    canInitiateSwap: true,
    swapBlocker: null,
    service: {
        ...{ id: `s-${id}`, name, localDate: "2029-06-02", startTime: "09:00", endTime: "11:00", endsNextDay: false },
        ...{ status: "scheduled", timeStatus: "resolved" },
    },
    ministry: { ministryId: "m1", name: "Sound", icon: "audio-lines", color: "blue" },
    conflicts: [],
    pendingSwap: null,
});
const page = (from: number, to: number, change: (id: string) => Partial<HomeAssignmentCardItem> = () => ({})) =>
    Array.from({ length: to - from + 1 }, (_, index) => {
        const id = `a${from + index}`;
        return { ...item(id, `Week ${from + index}`), canInitiateSwap: false, ...change(id) };
    });
const list = (total: number, items = page(1, Math.min(total, 20))) => (
    <PrivateReads userId="u1">
        <HomeAssignmentsList churchId="c1" churchSlug="central" items={items} total={total} pendingCount={total} />
    </PrivateReads>
);

/** The reads still without an answer, oldest first */
let waiting: { page: number; answer: (data: HomeAssignmentCardItem[], total: number) => Promise<void>; lose: () => Promise<void> }[] = [];
beforeEach(() => {
    waiting = [];
    drawn.length = 0;
    vi.mocked(respondToAssignmentAction).mockResolvedValue({ ok: true, data: undefined });
    vi.stubGlobal(
        "fetch",
        (path: string) =>
            new Promise<Response>((resolve, reject) => {
                const asked = Number(new URL(path, "http://home.test").searchParams.get("page"));
                waiting.push({
                    page: asked,
                    answer: (data, total) =>
                        act(async () => resolve(Response.json({ data, pagination: { total, page: asked, pageSize: 20 } }))),
                    lose: () => act(async () => reject(new TypeError("Failed to fetch"))),
                });
            }),
    );
});
const loadMore = () => screen.getByText("Load more", { selector: "button" });
const link = (name: string) => screen.getByText(name, { selector: "a" });
const card = (name: string) => link(name).closest("li")!;

afterEach(() => {
    vi.unstubAllGlobals();
    refresh.mockClear();
});

it("describes what each card offers with its Assignment", () => {
    renderWithIntl(list(2, [item("a1", "Week 1"), item("a2", "Week 2")]));
    for (const [role, name] of [
        ["link", "Swap"],
        ["link", "Handover"],
        ["button", "Confirm"],
        ["button", "Decline"],
    ] as const) {
        const [first, second] = screen.getAllByRole(role, { name });
        expect(first).toHaveAccessibleDescription(/Week 1.*June/);
        expect(second).toHaveAccessibleDescription(/Week 2.*June/);
    }
});

it("moves the focus to the first Assignment that “Load more” brings, also when others follow", async () => {
    renderWithIntl(list(41));
    await userEvent.click(loadMore());
    expect(screen.getByText("Loading...", { selector: "button" })).toHaveFocus();
    await waiting[0]!.answer(page(21, 40), 41);
    expect(link("Week 21")).toHaveFocus();

    await userEvent.click(loadMore());
    await waiting[1]!.answer(page(21, 40), 41);
    await waiting[2]!.answer(page(41, 41), 41);
    expect(link("Week 41")).toHaveFocus();
    expect(screen.queryByText("Load more")).not.toBeInTheDocument();
});

it("leaves the focus of someone who went elsewhere while more was read", async () => {
    renderWithIntl(list(21));
    await userEvent.click(loadMore());
    act(() => link("Week 3").focus());
    await waiting[0]!.answer(page(21, 21), 21);
    expect(link("Week 21")).toBeVisible();
    expect(link("Week 3")).toHaveFocus();
});

it("does not render again the cards already there", async () => {
    renderWithIntl(list(41));
    await userEvent.click(loadMore());
    await waiting[0]!.answer(page(21, 40), 41);
    await userEvent.click(loadMore());
    await waiting[1]!.answer(page(21, 40), 41);
    await waiting[2]!.answer(page(41, 41), 41);
    expect(drawn).toEqual(page(1, 41).map(({ service }) => service.name));
});

it("keeps an Assignment confirmed meanwhile, whatever an older read says when it arrives late", async () => {
    const confirmed = (...ids: string[]) => {
        return (id: string) =>
            ids.includes(id) ? { status: "confirmed" as const, needsResponse: false, canConfirm: false, canDecline: false } : {};
    };
    const view = renderWithIntl(list(22));
    await userEvent.click(loadMore());
    await waiting[0]!.answer(page(21, 22), 22);

    // Each answer renders the page again, and the page reads again what it had added
    await userEvent.click(within(card("Week 21")).getByRole("button", { name: "Confirm" }));
    view.rerender(list(22, page(1, 20)));
    await userEvent.click(within(card("Week 22")).getByRole("button", { name: "Confirm" }));
    view.rerender(list(22, page(1, 20)));
    expect(waiting).toHaveLength(3);
    await waiting[2]!.answer(page(21, 22, confirmed("a21", "a22")), 22);
    expect(within(card("Week 22")).getByText("Confirmed")).toBeVisible();
    await waiting[1]!.answer(page(21, 22, confirmed("a21")), 22);
    expect(within(card("Week 22")).getByText("Confirmed")).toBeVisible();
    expect(within(card("Week 21")).getByText("Confirmed")).toBeVisible();
});

it("shows the page's own state of an Assignment that a late read has too", async () => {
    const view = renderWithIntl(list(21));
    await userEvent.click(loadMore());
    view.rerender(
        list(
            21,
            page(1, 20, (id) => (id === "a20" ? { status: "confirmed", needsResponse: false } : {})),
        ),
    );
    await waiting.at(-1)!.answer(page(20, 21), 21);
    expect(within(card("Week 20")).getByText("Confirmed")).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(21);
});

it("reads the page again when the list moved, so that no Assignment is between two pages", async () => {
    const view = renderWithIntl(list(22));
    await userEvent.click(loadMore());
    // The first one is over: the 21st is now in the first page
    await waiting[0]!.answer(page(22, 22), 21);
    expect(refresh).toHaveBeenCalledTimes(1);
    view.rerender(list(21, page(2, 21)));
    await waiting[1]!.answer(page(22, 22), 21);
    expect(link("Week 21")).toBeVisible();
    expect(refresh).toHaveBeenCalledTimes(1);
});

it("says that more could not be read, and tries again", async () => {
    renderWithIntl(list(21));
    await userEvent.click(loadMore());
    await waiting[0]!.lose();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load more Assignments. Try again.");
    await userEvent.click(loadMore());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waiting[1]!.answer(page(21, 21), 21);
    expect(link("Week 21")).toHaveFocus();
});

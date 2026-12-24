import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { type HomeAssignmentCardItem, HomeAssignmentsList } from "./home-assignments-list";

vi.mock("./schedules/actions", () => ({ respondToAssignmentAction: vi.fn() }));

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
const list = (total: number) => (
    <HomeAssignmentsList
        churchId="c1"
        churchSlug="central"
        initialItems={[item("a1", "Week 1"), item("a2", "Week 2")]}
        initialTotal={total}
        pendingCount={total}
        initialHasMore={total > 2}
    />
);

afterEach(() => vi.unstubAllGlobals());

it("describes what each card offers with its Assignment", () => {
    renderWithIntl(list(2));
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

it("moves the focus to the first Assignment that “Load more” brings", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ data: [item("a3", "Week 3")], pagination: { total: 3, page: 2, pageSize: 2 } })),
    );
    renderWithIntl(list(3));
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("link", { name: "Week 3" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
});

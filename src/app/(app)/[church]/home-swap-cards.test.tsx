import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { ReceivedSwapItem, SentSwapItem } from "./home-items";
import { HomeReceivedSwaps, HomeSentSwaps } from "./home-swap-cards";

vi.mock("./swaps/actions", () => ({ acceptSwapAction: vi.fn(), refuseSwapAction: vi.fn(), withdrawSwapAction: vi.fn() }));

const assignment = (name: string, positionName: string | null = "Operator") => ({
    positionName,
    service: { name, localDate: "2029-06-02", startTime: "09:00", endTime: "11:00", endsNextDay: false },
});
const ministry = { name: "Sound", icon: "audio-lines", color: "blue" } as const;
const received = (id: string, service: string): ReceivedSwapItem => ({
    id,
    kind: "swap",
    ministry,
    requesterName: "Alice",
    requesterAssignment: assignment(service),
    targetAssignment: assignment("Evening", null),
    reason: null,
    canAccept: true,
    canRefuse: true,
    acceptBlocker: null,
    conflicts: [],
});
const sent = (id: string, service: string): SentSwapItem => ({
    id,
    kind: "handover",
    ministry,
    recipientName: "Bob",
    requesterAssignment: assignment(service, null),
    canWithdraw: true,
});
const church = { churchId: "c1", churchSlug: "central", hasMore: false };

it("describes each answer with its request, also when one person sent them all", () => {
    renderWithIntl(
        <HomeReceivedSwaps {...church} items={[received("r1", "Week 1"), received("r2", "Week 2"), received("r3", "Week 3")]} />,
    );
    for (const control of [
        screen.getAllByRole("button", { name: "Accept swap" }),
        screen.getAllByRole("button", { name: "Refuse" }),
        screen.getAllByRole("link", { name: "Details" }),
    ]) {
        expect(control).toHaveLength(3);
        control.forEach((element, index) => {
            expect(element).toHaveAccessibleDescription(/^Alice requested a Swap · Sound/);
            expect(element).toHaveAccessibleDescription(new RegExp(`Week ${index + 1}`));
        });
    }
});

it("describes each request sent, whose withdrawal names the other person", async () => {
    renderWithIntl(<HomeSentSwaps {...church} items={[sent("r1", "Week 1"), sent("r2", "Week 2")]} />);
    const withdraw = screen.getAllByRole("button", { name: "Withdraw request" });
    expect(withdraw[0]).toHaveAccessibleDescription(/Handover to Bob.*Week 1/);
    expect(withdraw[1]).toHaveAccessibleDescription(/Handover to Bob.*Week 2/);
    await userEvent.click(withdraw[1]);
    expect(within(screen.getByRole("alertdialog")).getByText(/We will tell Bob/)).toBeInTheDocument();
});

it("says an Assignment as Swaps does, its implicit Position included", () => {
    renderWithIntl(<HomeReceivedSwaps {...church} items={[received("r1", "Week 1")]} />);
    expect(screen.getByText("Week 1 · Jun 2, 2029 · 9:00 AM – 11:00 AM · Operator")).toBeInTheDocument();
    expect(screen.getByText("Evening · Jun 2, 2029 · 9:00 AM – 11:00 AM · General")).toBeInTheDocument();
});

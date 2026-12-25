import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { AffectedAssignment } from "@/features/unavailability/schemas";
import { Toaster, toast } from "sonner";
import { UnavailabilityFormDialog } from "@/components/unavailability/unavailability-form-dialog";
import { createMyUnavailabilityAction, declineMyAssignmentsAction } from "./actions";
import { DeclineOfferDialog } from "./decline-offer-dialog";
import { UnavailabilityCard } from "./unavailability-card";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({}) }));
vi.mock("./actions", () => ({
    createMyUnavailabilityAction: vi.fn(),
    updateMyUnavailabilityAction: vi.fn(),
    deleteMyUnavailabilityAction: vi.fn(),
    declineMyAssignmentsAction: vi.fn(),
}));

const offered = (id: string, name: string) =>
    ({
        id,
        church: { id: "c1", name: "Central" },
        ministry: { id: "m1", name: "Music" },
        position: null,
        status: "pending",
        publishedAt: new Date("2028-11-01T10:00:00Z"),
        service: { id: `s-${id}`, name, localDate: "2028-11-04", startTime: "09:00", endTime: "11:00", endsNextDay: false },
    }) as unknown as AffectedAssignment;
const assignment = offered("a1", "Vigil");
const five = ["Vigil", "Worship", "Prayer", "Choir", "Concert"].map((name, index) => offered(`a${index + 1}`, name));

function Offer({ of = [assignment] }: { of?: AffectedAssignment[] }) {
    const [offer, setOffer] = useState(of);
    return <DeclineOfferDialog assignments={offer} onClose={() => setOffer([])} />;
}

function Form() {
    const [open, setOpen] = useState(true);
    return <UnavailabilityFormDialog open={open} onOpenChange={setOpen} title="" reasonAudience="" onSave={vi.fn()} />;
}

/** Holds every closing animation until the returned function is called; jsdom has none. */
function holdAnimations() {
    let end = () => {};
    const finished = new Promise<void>((resolve) => (end = resolve));
    Element.prototype.getAnimations = () => [{ finished, pending: false, playState: "running" } as unknown as Animation];
    return end;
}

const decline = vi.mocked(declineMyAssignmentsAction);

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
    Reflect.deleteProperty(Element.prototype, "getAnimations");
    // sonner keeps its toasts between renders
    toast.dismiss();
});

it("ticks an Assignment by its text", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Offer />);
    await user.click(await screen.findByText(/^Vigil/));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
});

it.each([
    ["the offer to decline", <Offer key="offer" />, "Keep all", /^Vigil/],
    ["the Unavailability form", <Form key="form" />, "Cancel", "First day"],
])("keeps %s until it is gone", async (_, dialog, button, content) => {
    const user = userEvent.setup();
    renderWithIntl(dialog);
    await screen.findByText(content);
    const end = holdAnimations();
    await user.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(document.querySelector("[data-slot=dialog-content]")).toHaveAttribute("data-closed"));
    expect(screen.getByText(content)).toBeInTheDocument();
    end();
    await waitFor(() => expect(document.querySelector("[data-slot=dialog-content]")).not.toBeInTheDocument());
});

describe("declining the chosen ones", () => {
    const press = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole("button", { name }));
    async function open(of = five) {
        const user = userEvent.setup();
        renderWithIntl(
            <>
                <Offer of={of} />
                <Toaster />
            </>,
        );
        await screen.findByRole("dialog");
        return user;
    }

    it("sends all of them in one action, 70 included, and closes", async () => {
        const seventy = Array.from({ length: 70 }, (_, index) => offered(`a${index}`, `Service ${index}`));
        decline.mockResolvedValue({ ok: true, data: { declined: seventy.map(({ id }) => id), failed: [] } });
        const user = await open(seventy);
        await press(user, "Decline 70");

        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        expect(decline).toHaveBeenCalledExactlyOnceWith(seventy.map(({ id }) => ({ id, publishedAt: "2028-11-01T10:00:00.000Z" })));
        expect(await screen.findByText("70 Assignments declined")).toBeInTheDocument();
    });

    it("keeps the two that failed, with why, to try again, and leaves the other three declined", async () => {
        const failed = [
            { id: "a2", error: "This Service was cancelled." },
            { id: "a4", error: "Internal error, please try again later" },
        ];
        decline.mockResolvedValueOnce({ ok: true, data: { declined: ["a1", "a3", "a5"], failed } });
        const user = await open();
        await press(user, "Decline 5");

        expect(await screen.findByRole("alert")).toHaveTextContent("2 Assignments couldn't be declined");
        expect(screen.getAllByRole("checkbox")).toHaveLength(2);
        const worship = screen.getByRole("checkbox", { name: /Worship/ });
        expect(worship).toBeChecked();
        expect(worship).toHaveAccessibleDescription("This Service was cancelled.");
        expect(screen.getByRole("checkbox", { name: /Choir/ })).toHaveAccessibleDescription("Internal error, please try again later");
        expect(screen.getByText("3 Assignments declined")).toBeInTheDocument();
        expect(await screen.findByRole("button", { name: "Decline 2" })).toHaveFocus();

        await user.click(worship);
        decline.mockResolvedValueOnce({ ok: true, data: { declined: ["a4"], failed: [] } });
        await press(user, "Decline 1");
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        expect(decline.mock.lastCall![0].map(({ id }) => id)).toEqual(["a4"]);
    });

    it("keeps the ones the person unticked on screen, unticked, beside one that failed", async () => {
        decline.mockResolvedValue({ ok: true, data: { declined: ["a1", "a3", "a5"], failed: [{ id: "a2", error: "No" }] } });
        const user = await open();
        await user.click(screen.getByRole("checkbox", { name: /Choir/ }));
        await press(user, "Decline 4");
        await screen.findByRole("alert");
        expect(screen.getByRole("checkbox", { name: /Worship/ })).toBeChecked();
        expect(screen.getByRole("checkbox", { name: /Choir/ })).not.toBeChecked();
    });

    it("stays open, with every choice, when the connection is lost", async () => {
        decline.mockRejectedValue(new TypeError("Failed to fetch"));
        const user = await open();
        await user.click(screen.getByRole("checkbox", { name: /Choir/ }));
        await press(user, "Decline 4");
        expect(await screen.findByRole("alert")).toHaveTextContent("No connection. Try again.");
        expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(4);
        expect(decline).toHaveBeenCalledOnce();
    });

    it("can't be closed while it declines", async () => {
        let answer!: (result: Awaited<ReturnType<typeof declineMyAssignmentsAction>>) => void;
        decline.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        const user = await open([assignment]);
        await press(user, "Decline 1");
        expect(await screen.findByText("Declining…")).toBeInTheDocument();

        await user.keyboard("{Escape}");
        await press(user, "Close");
        expect(screen.getByRole("dialog")).not.toHaveAttribute("data-closed");
        expect(screen.getByRole("button", { name: "Keep all" })).toBeDisabled();

        answer({ ok: true, data: { declined: ["a1"], failed: [] } });
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });
});

it("keeps what the person unticked when the page is read again", async () => {
    vi.mocked(createMyUnavailabilityAction).mockResolvedValue({ ok: true, data: five });
    const user = userEvent.setup();
    const { rerender } = renderWithIntl(<UnavailabilityCard unavailabilities={[]} churches={["Central"]} />);
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.type(await screen.findByLabelText("First day"), "2028-11-04");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.click(await screen.findByRole("checkbox", { name: /Choir/ }));

    rerender(<UnavailabilityCard unavailabilities={[]} churches={["Central", "Hill"]} />);

    expect(screen.getByRole("checkbox", { name: /Choir/ })).not.toBeChecked();
    expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(4);
});

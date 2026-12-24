import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { AffectedAssignment } from "@/features/unavailability/schemas";
import { UnavailabilityFormDialog } from "@/components/unavailability/unavailability-form-dialog";
import { DeclineOfferDialog } from "./decline-offer-dialog";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({}) }));
vi.mock("@/app/(app)/[church]/schedules/actions", () => ({ respondToAssignmentAction: vi.fn() }));

const assignment = {
    id: "a1",
    church: { id: "c1", name: "Central" },
    ministry: { id: "m1", name: "Music" },
    position: null,
    status: "pending",
    publishedAt: new Date("2028-11-01T10:00:00Z"),
    service: { id: "s1", name: "Vigil", localDate: "2028-11-04", startTime: "09:00", endTime: "11:00", endsNextDay: false },
} as unknown as AffectedAssignment;

function Offer() {
    const [offer, setOffer] = useState([assignment]);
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

afterEach(() => void Reflect.deleteProperty(Element.prototype, "getAnimations"));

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

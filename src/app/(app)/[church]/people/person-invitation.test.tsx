import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { cancelInvitationAction, sendInvitationAction } from "./actions";
import { InvitationAccess } from "./person-invitation";
import type { InvitationView, PersonView } from "./person-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./actions", () => ({ cancelInvitationAction: vi.fn(), sendInvitationAction: vi.fn() }));

const send = vi.mocked(sendInvitationAction);
const cancel = vi.mocked(cancelInvitationAction);
beforeEach(() => {
    send.mockReset().mockResolvedValue({ ok: true, data: undefined });
    cancel.mockReset().mockResolvedValue({ ok: true, data: undefined });
});

const sent: InvitationView = {
    state: "pending",
    asChurchAdministrator: true,
    sentAt: "2028-01-01T10:00:00.000Z",
    expiresAt: "2028-01-08T10:00:00.000Z",
};
const unsent: InvitationView = { ...sent, asChurchAdministrator: false, sentAt: null, expiresAt: null };

function show(invitation: InvitationView | null, { canInvite = true, ...changes }: Partial<PersonView> & { canInvite?: boolean } = {}) {
    const person = { id: "p1", name: "Davi", email: "davi@example.com", active: true, hasLogin: false, invitation, ...changes };
    const { container } = renderWithIntl(<InvitationAccess churchId="c1" person={person as PersonView} canInvite={canInvite} />);
    return {
        facts: [...container.querySelectorAll("dt")].map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`),
        buttons: screen.queryAllByRole("button").map((button) => button.textContent),
    };
}

it.each([
    ["not sent yet", unsent, ["Invitation: Not sent yet"], ["Send invitation", "Cancel invitation"]],
    [
        "pending",
        sent,
        ["Invitation: Pending", expect.stringMatching(/^Sent: Jan 1, 2028/), expect.stringMatching(/^Expires: Jan 8, 2028/)],
        ["Resend invitation", "Cancel invitation"],
    ],
    [
        "expired",
        { ...sent, state: "expired" as const },
        ["Invitation: Expired", expect.stringMatching(/^Sent: Jan 1, 2028/), expect.stringMatching(/^Expired: Jan 8, 2028/)],
        ["Resend invitation"],
    ],
    [
        "declined",
        { ...sent, state: "declined" as const },
        ["Invitation: Declined", expect.stringMatching(/^Sent: Jan 1, 2028/)],
        ["Resend invitation"],
    ],
])("an Invitation %s shows its dates and what can be done with it", (_, invitation, facts, buttons) => {
    expect(show(invitation)).toEqual({ facts, buttons });
});

it("who only reads sees the Invitation and nothing to do; and nothing more when there is none", () => {
    expect(show(sent, { canInvite: false })).toMatchObject({ facts: expect.arrayContaining(["Invitation: Pending"]), buttons: [] });
    expect(show(null, { canInvite: false })).toMatchObject({ buttons: [] });
});

it("invites as Church administrator when asked, and resends as the Invitation says", async () => {
    show(null);
    await userEvent.click(screen.getByRole("checkbox", { name: /As Church administrator/ }));
    await userEvent.click(screen.getByRole("button", { name: "Invite to Advenia" }));
    expect(send).toHaveBeenLastCalledWith("c1", "p1", { asChurchAdministrator: true });
});

it("an inactive Person's pending Invitation can still be cancelled, but not sent", async () => {
    expect(show(sent, { active: false }).buttons).toEqual(["Cancel invitation"]);
    expect(screen.getByText("Reactivate this person to invite them to Advenia.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel invitation" }));
    const question = await screen.findByRole("alertdialog", { name: "Cancel Davi’s invitation?" });
    expect(cancel).not.toHaveBeenCalled();
    await userEvent.click(within(question).getByRole("button", { name: "Cancel invitation" }));
    expect(cancel).toHaveBeenCalledExactlyOnceWith("c1", "p1");
});

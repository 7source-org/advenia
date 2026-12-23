import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { setPersonStandingAction } from "./actions";
import { AccessTab } from "./person-standing";
import type { PersonView } from "./person-view";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/central/people",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./actions", () => ({
    cancelInvitationAction: vi.fn(),
    removePersonAction: vi.fn(),
    sendInvitationAction: vi.fn(),
    setPersonStandingAction: vi.fn(),
}));
vi.mock("./person-export", () => ({ PersonExport: () => null }));
vi.mock("./person-consent", () => ({ PersonConsent: () => null }));
vi.mock("./person-whatsapp-authorization", () => ({ PersonWhatsAppAuthorization: () => null }));

const VERSION = "2028-01-01T10:00:00.000Z";
const change = vi.mocked(setPersonStandingAction);
beforeEach(() => change.mockReset().mockResolvedValue({ ok: true, data: { id: "p1", name: "Davi" } }));

async function ask(churchAdministrator: boolean, self = false) {
    const user = userEvent.setup();
    const person = { id: "p1", name: "Davi", active: true, hasLogin: true, churchAdministrator, updatedAt: VERSION } as PersonView;
    renderWithIntl(<AccessTab churchId="c1" person={person} self={self} canNameAdministrators canInvite />);
    await user.click(
        screen.getByRole("button", { name: churchAdministrator ? "Remove Church administrator" : "Make Church administrator" }),
    );
    return { user, question: await screen.findByRole("alertdialog") };
}

it("asks before giving someone the Church administrator role, naming them", async () => {
    const { user, question } = await ask(false);
    expect(question).toHaveAccessibleName("Make Davi a Church administrator?");
    expect(change).not.toHaveBeenCalled();
    await user.dblClick(within(question).getByRole("button", { name: "Make Church administrator" }));
    expect(change).toHaveBeenCalledExactlyOnceWith("c1", "p1", { churchAdministrator: true }, VERSION);
});

it("asks before taking it, naming them; Cancel changes nothing", async () => {
    const { user, question } = await ask(true);
    expect(question).toHaveAccessibleName("Remove Davi as Church administrator?");
    expect(question).not.toHaveTextContent(/This is you/);
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(change).not.toHaveBeenCalled();
});

it("says so when the role is the person's own", async () => {
    const { user, question } = await ask(true, true);
    expect(question).toHaveTextContent(/This is you/);
    await user.click(within(question).getByRole("button", { name: "Remove Church administrator" }));
    expect(change).toHaveBeenCalledExactlyOnceWith("c1", "p1", { churchAdministrator: false }, VERSION);
});

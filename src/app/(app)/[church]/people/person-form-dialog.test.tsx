import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { registerPersonAction, updatePersonAction } from "./actions";
import { EditPersonDialog, RegisterPersonDialog } from "./person-form-dialog";
import type { PersonView } from "./person-view";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/central/people",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./actions", () => ({ registerPersonAction: vi.fn(), updatePersonAction: vi.fn() }));

const register = vi.mocked(registerPersonAction);

/** Fills in a new Person and presses "Register", which the server refuses with `refusal`. */
async function refused(refusal: object, { canManage = true } = {}) {
    register.mockResolvedValue({ ok: false, error: "Refused", ...refusal });
    renderWithIntl(
        <RegisterPersonDialog
            churchId="c1"
            country="KE"
            canWriteNotes
            canManage={canManage}
            ministries={[
                { id: "m1", name: "Music", color: "violet" },
                { id: "m2", name: "Reception", color: "blue" },
            ]}
        />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Register person" }));
    await user.click(await screen.findByLabelText("Full name"));
    await user.paste("Grace");
    // Sent with Enter: the number is only written its usual way on leaving the field
    await user.click(screen.getByLabelText("Phone (WhatsApp)"));
    await user.paste("0712 345 678");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(register).toHaveBeenCalled());
    return user;
}

describe("a refused registration", () => {
    beforeEach(() => vi.clearAllMocks());

    it("takes the person to a phone already in use, which may still be registered", async () => {
        const user = await refused({ code: "POSSIBLE_DUPLICATE", details: { names: ["Davi"] } });

        const phone = screen.getByLabelText("Phone (WhatsApp)");
        await waitFor(() => expect(phone).toHaveFocus());
        expect(phone).toBeInvalid();
        expect(phone).toHaveAccessibleDescription(/Already with this phone: Davi/);

        register.mockResolvedValue({ ok: false, error: "No connection. Try again.", code: "NO_CONNECTION" });
        await user.click(screen.getByRole("button", { name: "Register anyway" }));
        await waitFor(() => expect(register).toHaveBeenLastCalledWith("c1", expect.objectContaining({ confirmDuplicate: true })));
    });

    it("takes the person to an e-mail already in use, with who has it", async () => {
        await refused({ code: "EMAIL_TAKEN", details: { name: "Davi", inactive: false, personId: "p1" } });

        const email = screen.getByLabelText("E-mail");
        await waitFor(() => expect(email).toHaveFocus());
        expect(email).toHaveAccessibleDescription(/Davi already uses this e-mail in this Church/);
        expect(screen.getByRole("link", { name: /Davi/ })).toHaveAttribute("href", expect.stringContaining("person=p1"));
    });

    it("takes the person to a phone the service does not accept", async () => {
        await refused({ code: "PHONE_INVALID", error: "This phone number isn't valid" });

        const phone = screen.getByLabelText("Phone (WhatsApp)");
        await waitFor(() => expect(phone).toHaveFocus());
        expect(phone).toHaveAccessibleDescription(/This phone number isn't valid/);
    });

    it("takes the person to the first Ministry when one is needed", async () => {
        await refused({ code: "MINISTRY_REQUIRED", error: "Choose at least one" }, { canManage: false });

        await waitFor(() => expect(screen.getByRole("checkbox", { name: "Music" })).toHaveFocus());
        expect(screen.getByRole("group", { name: "Serves in" })).toHaveAccessibleDescription(/Choose at least one/);
    });

    it("takes the person to a photo the service does not accept", async () => {
        await refused({ code: "UNSUPPORTED_FILE_TYPE", error: "Unsupported file type" });

        const choose = screen.getByRole("button", { name: "Choose photo" });
        await waitFor(() => expect(choose).toHaveFocus());
        expect(choose).toHaveAccessibleDescription(/Unsupported file type/);
    });

    it("marks every refused field and focuses the first", async () => {
        await refused({ fieldErrors: { email: ["Enter a valid e-mail"], name: ["Enter the name"] } });

        await waitFor(() => expect(screen.getByLabelText("Full name")).toHaveFocus());
        expect(screen.getByLabelText("Full name")).toHaveAccessibleDescription(/Enter the name/);
        expect(screen.getByLabelText("E-mail")).toHaveAccessibleDescription(/Enter a valid e-mail/);
    });

    it("says above the buttons what has no field on the screen", async () => {
        await refused({ code: "FORBIDDEN", error: "You don't have permission to do this" });

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("You don't have permission to do this");
        expect(alert.compareDocumentPosition(screen.getByRole("button", { name: "Register" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });
});

it("says above the buttons that the e-mail of a person with a login is refused: they have no field for it here", async () => {
    vi.mocked(updatePersonAction).mockResolvedValue({ ok: false, error: "Enter a valid e-mail", code: "EMAIL_INVALID" });
    const person = { id: "p1", name: "Davi", email: "davi@example.com", minor: false, guest: false, hasLogin: true, updatedAt: "v1" };
    renderWithIntl(<EditPersonDialog churchId="c1" country="KE" canWriteNotes person={person as PersonView} />);
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid e-mail");
});

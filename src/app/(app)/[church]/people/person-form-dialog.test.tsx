import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { PhoneInput } from "@/components/phone-input";
import { registerPersonAction, updatePersonAction } from "./actions";
import { EditPersonDialog, RegisterPersonDialog } from "./person-form-dialog";
import type { PersonView } from "./person-view";
// Loaded on demand: here beforehand, so that no test waits for them to compile
import "./edit-login-person-form";
import "./edit-person-form";
import "./register-person-form";

const address = vi.hoisted(() => ({ path: "/central/people", query: "" }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => address.path,
    useSearchParams: () => new URLSearchParams(address.query),
}));
// As it is, counting how often a field beside the name is drawn
vi.mock("@/components/phone-input", async (original) => {
    const real = await original<{ PhoneInput: typeof PhoneInput }>();
    return { ...real, PhoneInput: vi.fn(real.PhoneInput) };
});
vi.mock("./actions", () => ({ registerPersonAction: vi.fn(), updatePersonAction: vi.fn() }));

const register = vi.mocked(registerPersonAction);

beforeEach(() => {
    vi.clearAllMocks();
    address.path = "/central/people";
    address.query = "";
});

/** Fills in a new Person and presses "Register", which the server refuses with `refusal`. */
async function refused(refusal: object, { canManage = true } = {}) {
    register.mockResolvedValue({ ok: false, error: "Refused", ...refusal });
    renderWithIntl(
        <RegisterPersonDialog
            churchId="c1"
            country="KE"
            peoplePath="/central/people"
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

    it("opens who has the e-mail in People, also from a Ministry", async () => {
        address.path = "/central/ministries/m1";
        address.query = "people=inactive";
        await refused({ code: "EMAIL_TAKEN", details: { name: "Davi", inactive: false, personId: "p1" } });
        expect(await screen.findByRole("link", { name: "Open Davi" })).toHaveAttribute("href", "/central/people?person=p1&tab=data");
    });

    it("opens who has the e-mail over the list as it is filtered", async () => {
        address.query = "filter=guests";
        await refused({ code: "EMAIL_TAKEN", details: { name: "Davi", inactive: false, personId: "p1" } });
        expect(await screen.findByRole("link", { name: "Open Davi" })).toHaveAttribute(
            "href",
            "/central/people?filter=guests&person=p1&tab=data",
        );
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
    renderWithIntl(
        <EditPersonDialog churchId="c1" country="KE" peoplePath="/central/people" canWriteNotes person={person as PersonView} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.click(await screen.findByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid e-mail");
});

const davi = { id: "p1", name: "Davi", email: "davi@example.com", minor: false, guest: false, hasLogin: false, updatedAt: "v1" };

/** Opens the registration, of an administrator or of a Ministry's leader. */
async function openRegistration(permissions: { canManage: boolean; canWriteNotes: boolean }) {
    const user = userEvent.setup();
    renderWithIntl(<RegisterPersonDialog churchId="c1" country="KE" peoplePath="/central/people" ministries={[]} {...permissions} />);
    await user.click(screen.getByRole("button", { name: "Register person" }));
    return { user, name: await screen.findByLabelText("Full name") };
}

it("offers none of the browser's own data for someone else", async () => {
    const { user } = await openRegistration({ canManage: true, canWriteNotes: true });
    await user.click(screen.getByRole("checkbox", { name: "Minor" }));

    for (const field of [
        "Full name",
        "Phone (WhatsApp)",
        "E-mail",
        "Birth date (optional)",
        "Guardian’s name",
        "Guardian’s phone",
        "Guardian’s e-mail",
    ]) {
        expect(screen.getByLabelText(field)).toHaveAttribute("autocomplete", "off");
    }
});

it("draws the initials as a name is typed, and not the other fields", async () => {
    const { user, name } = await openRegistration({ canManage: true, canWriteNotes: true });
    await user.type(name, "G");
    vi.mocked(PhoneInput).mockClear();
    await user.type(name, "race Mwangi");

    expect(screen.getByText("GM")).toBeInTheDocument();
    expect(PhoneInput).not.toHaveBeenCalled();
});

describe("who may not write notes", () => {
    it("registers without the field, and sends none", async () => {
        const { user, name } = await openRegistration({ canManage: false, canWriteNotes: false });
        expect(screen.queryByLabelText("Notes (optional)")).not.toBeInTheDocument();
        register.mockResolvedValue({ ok: true, data: { id: "p2", name: "Grace" } });
        await user.type(name, "Grace{Enter}");
        await waitFor(() => expect(register).toHaveBeenCalledOnce());
        expect(register.mock.calls[0]![1].notes).toBeUndefined();
    });

    it.each([true, false])("edits without the field, and leaves the notes as they are (login: %s)", async (hasLogin) => {
        vi.mocked(updatePersonAction).mockResolvedValue({ ok: true, data: { id: "p1", name: "Davi" } });
        renderWithIntl(
            <EditPersonDialog
                churchId="c1"
                country="KE"
                peoplePath="/central/people"
                canWriteNotes={false}
                person={{ ...davi, hasLogin } as PersonView}
            />,
        );
        await userEvent.click(screen.getByRole("button", { name: "Edit" }));
        await userEvent.click(await screen.findByRole("button", { name: "Save" }));
        expect(screen.queryByLabelText("Notes (optional)")).not.toBeInTheDocument();
        await waitFor(() => expect(updatePersonAction).toHaveBeenCalledOnce());
        expect(vi.mocked(updatePersonAction).mock.calls[0]![2]).not.toHaveProperty("notes");
    });
});

it("keeps the form, and what was typed, when the person gets a login meanwhile", async () => {
    const dialog = (hasLogin: boolean) => (
        <EditPersonDialog
            churchId="c1"
            country="KE"
            peoplePath="/central/people"
            canWriteNotes
            person={{ ...davi, hasLogin } as PersonView}
        />
    );
    const { rerender } = renderWithIntl(dialog(false));
    await userEvent.click(screen.getByRole("button", { name: "Edit" }));
    await userEvent.type(await screen.findByLabelText("Full name"), " Souza");
    rerender(dialog(true));
    expect(screen.getByLabelText("Full name")).toHaveValue("Davi Souza");
});

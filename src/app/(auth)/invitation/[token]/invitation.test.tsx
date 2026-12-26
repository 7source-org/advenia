import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, createElement } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { CurrentPage, nextPageOnItsWay } from "@test/helpers/next-page";
import { renderWithIntl } from "@test/helpers/render";
import { AcceptAsInvitee } from "./accept-as-invitee";
import { AcceptWithPasswordForm } from "./accept-with-password-form";
import { InvitationFrame } from "./invitation-frame";
import { SwitchAccount } from "./switch-account";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => router,
}));
const actions = vi.hoisted(() => ({ acceptInvitationAction: vi.fn(), declineInvitationAction: vi.fn() }));
vi.mock("./actions", () => actions);
const signOut = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/client", () => ({ signOut }));

const consent = { version: 3, language: "en" as const };
const accepting = { token: "a-token", church: "Central", consent };
const show = (way: ReactNode) =>
    renderWithIntl(
        <CurrentPage>
            <InvitationFrame token="a-token" church="Central" description="Ana invited you.">
                {way}
            </InvitationFrame>
            <Toaster theme="light" />
        </CurrentPage>,
    );
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
    vi.clearAllMocks();
    for (const navigate of Object.values(router)) navigate.mockImplementation(nextPageOnItsWay);
});
// Sonner keeps its toasts outside React: one left open would show in the next test
afterEach(() => void toast.dismiss());

it("a new password: accepts with it and with consent to the notice shown, then opens the Church", async () => {
    actions.acceptInvitationAction.mockResolvedValue({ ok: true, data: { slug: "central" } });
    show(<AcceptWithPasswordForm {...accepting} email="rosa@example.com" />);

    expect(screen.getByLabelText("Choose a password")).toHaveAccessibleDescription(/Use at least 8 characters/);
    await userEvent.type(screen.getByLabelText("Choose a password"), "a-long-password");
    await userEvent.type(screen.getByLabelText("Confirm password"), "another-password");
    await press("Accept and sign in");
    expect(await screen.findByText("Passwords do not match")).toBeInTheDocument();
    expect(actions.acceptInvitationAction).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText("Confirm password"));
    await userEvent.type(screen.getByLabelText("Confirm password"), "a-long-password");
    await press("Accept and sign in");
    expect(actions.acceptInvitationAction).toHaveBeenCalledExactlyOnceWith("a-token", { password: "a-long-password", consent });
    expect(router.replace).toHaveBeenCalledWith("/central");
});

it("a new password: tells a password manager whose it is, without another field for people", () => {
    const { container } = show(<AcceptWithPasswordForm {...accepting} email="rosa@example.com" />);
    const account = container.querySelector("form input[autocomplete='username']");
    expect(account).toHaveValue("rosa@example.com");
    expect(account).toHaveAttribute("readonly");
    expect(screen.queryAllByRole("textbox")).toEqual([]);
});

it("the person invited: accepts with one button, sending no password", async () => {
    actions.acceptInvitationAction.mockResolvedValue({ ok: true, data: { slug: "central" } });
    show(<AcceptAsInvitee {...accepting} email="rosa@example.com" />);

    expect(screen.getByText(/You’re signed in as rosa@example\.com\./)).toBeInTheDocument();
    await press("Accept");
    expect(actions.acceptInvitationAction).toHaveBeenCalledExactlyOnceWith("a-token", { password: undefined, consent });
    expect(router.replace).toHaveBeenCalledWith("/central");
});

it("cannot be declined while the acceptance is on its way, until the Church's page arrives", async () => {
    actions.acceptInvitationAction.mockResolvedValue({ ok: true, data: { slug: "central" } });
    show(<AcceptAsInvitee {...accepting} email="rosa@example.com" />);

    await press("Accept");
    expect(screen.getByRole("button", { name: "Decline" })).toBeDisabled();
});

it("a refused acceptance says why and can be tried again, or declined", async () => {
    actions.acceptInvitationAction.mockResolvedValue({ ok: false, error: "The Church is inactive.", code: "CHURCH_INACTIVE" });
    show(<AcceptAsInvitee {...accepting} email="rosa@example.com" />);

    await press("Accept");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The Church is inactive.");
    expect(alert.compareDocumentPosition(screen.getByRole("button", { name: "Decline" }))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(await screen.findByRole("button", { name: "Accept" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Decline" })).toBeEnabled();
    expect(router.replace).not.toHaveBeenCalled();
});

it("a new Privacy notice meanwhile: shows it, says so and keeps the password, which is not sent again", async () => {
    actions.acceptInvitationAction.mockResolvedValue({ ok: false, error: "Read it again", code: "CONSENT_NOTICE_CHANGED" });
    const page = (version: number) => (
        <InvitationFrame token="a-token" church="Central" description="Ana invited you.">
            <AcceptWithPasswordForm
                {...accepting}
                consent={{ ...consent, version }}
                whatChanged={createElement("p", null, `Changes of ${version}`)}
                email="rosa@example.com"
            />
        </InvitationFrame>
    );
    const { rerender } = renderWithIntl(page(3));
    router.refresh.mockImplementation(() => rerender(page(4)));
    await userEvent.type(screen.getByLabelText("Choose a password"), "a-long-password");
    await userEvent.type(screen.getByLabelText("Confirm password"), "a-long-password");
    await press("Accept and sign in");

    const changed = await screen.findByText(/privacy notice changed while the page was open, so nothing was sent\. Version 4/);
    await waitFor(() => expect(changed).toHaveFocus());
    expect(changed).toContainElement(screen.getByText("Changes of 4"));
    expect(actions.acceptInvitationAction).toHaveBeenCalledOnce();
    await press("Accept and sign in");
    expect(actions.acceptInvitationAction).toHaveBeenLastCalledWith("a-token", {
        password: "a-long-password",
        consent: { ...consent, version: 4 },
    });
});

it("a login that already has the Church reads the page again, whose link is now dead", async () => {
    actions.acceptInvitationAction.mockResolvedValue({ ok: false, error: "Taken", code: "CHURCH_LOGIN_EXISTS" });
    show(<AcceptAsInvitee {...accepting} email="rosa@example.com" />);

    await press("Accept");
    expect(await screen.findByText("You already have access to Central: this invitation was cancelled.")).toBeInTheDocument();
    expect(router.refresh).toHaveBeenCalledOnce();
    expect(router.replace).not.toHaveBeenCalled();
});

it("another account: signs out of it and reads the page again, which then offers to sign in", async () => {
    signOut.mockResolvedValue({ error: null });
    show(<SwitchAccount email="rosa@example.com" signedInAs="ana@example.com" />);

    expect(screen.getByText(/You’re signed in as ana@example\.com\. Sign out, then sign in as rosa@example\.com/)).toBeInTheDocument();
    await press("Sign out");
    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
});

it.each([
    ["Couldn’t sign out. Try again.", { status: 500, statusText: "Internal Server Error" }],
    ["No connection. Try again.", { status: 500, statusText: "Fetch Error" }],
])("a sign-out that fails says so and can be repeated: %s", async (text, error) => {
    signOut.mockResolvedValue({ error });
    show(<SwitchAccount email="rosa@example.com" signedInAs="ana@example.com" />);

    await press("Sign out");
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(await screen.findByRole("button", { name: "Sign out" })).toBeEnabled();
    expect(router.refresh).not.toHaveBeenCalled();
});

it("declines with the link alone, after asking, whichever way to accept it shows", async () => {
    actions.declineInvitationAction.mockResolvedValue({ ok: true, data: undefined });
    show(<span data-testid="way-to-accept" />);

    await press("Decline");
    expect(actions.declineInvitationAction).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Decline" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Invitation declined" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
    expect(actions.declineInvitationAction).toHaveBeenCalledExactlyOnceWith("a-token");
    expect(screen.queryByTestId("way-to-accept")).not.toBeInTheDocument();
});

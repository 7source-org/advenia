import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ForgotPasswordForm } from "./forgot-password-form";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(address.query) }));

const sent = () => new Response(JSON.stringify({ status: true }), { headers: { "content-type": "application/json" } });
const refused = (status: number, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify({ message: "Refused" }), { status, headers: { "content-type": "application/json", ...headers } });

/** Better Auth's own client reads the answers: only the network is replaced, before the client is created and keeps it. */
const network = vi.hoisted(() => {
    const fetch = vi.fn<(...args: unknown[]) => Promise<Response>>();
    vi.stubGlobal("fetch", fetch);
    return fetch;
});
const requestedAddresses = () =>
    network.mock.calls.map(([, options]) => (JSON.parse((options as { body: string }).body) as { email: string }).email);

async function ask(email = "maria@example.com") {
    await userEvent.type(screen.getByLabelText("Email"), email);
    await userEvent.click(screen.getByRole("button", { name: "Send link" }));
}

describe("ForgotPasswordForm", () => {
    beforeEach(() => {
        vi.resetAllMocks();
    });
    afterAll(() => {
        vi.unstubAllGlobals();
    });

    it("says how long to wait when there were too many requests, never that a link is on its way", async () => {
        network.mockResolvedValue(refused(429, { "x-retry-after": "42" }));
        renderWithIntl(<ForgotPasswordForm />);
        await ask();

        expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests, so no link was sent. Try again in 42 seconds.");
        expect(screen.queryByText(/on its way/)).not.toBeInTheDocument();
        expect(screen.getByLabelText("Email")).toHaveValue("maria@example.com");
    });

    it("gives the whole window when the refusal does not say how long", async () => {
        network.mockResolvedValue(refused(429));
        renderWithIntl(<ForgotPasswordForm />);
        await ask();

        expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests, so no link was sent. Try again in 60 seconds.");
    });

    it("says the link was not sent after a server error", async () => {
        network.mockResolvedValue(refused(500));
        renderWithIntl(<ForgotPasswordForm />);
        await ask();

        expect(await screen.findByRole("alert")).toHaveTextContent("Could not ask for the link. Try again.");
        expect(screen.queryByText(/on its way/)).not.toBeInTheDocument();
    });

    it("sends again to the same address, and says when that was refused", async () => {
        network.mockImplementation(async () => sent());
        renderWithIntl(<ForgotPasswordForm />);
        await ask();
        await userEvent.click(await screen.findByRole("button", { name: "Send again" }));

        await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith("Asked again. If the account exists, a new link is on its way."));
        expect(requestedAddresses()).toEqual(["maria@example.com", "maria@example.com"]);

        network.mockResolvedValue(refused(429, { "x-retry-after": "1" }));
        await userEvent.click(screen.getByRole("button", { name: "Send again" }));
        expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests, so no link was sent. Try again in 1 second.");
        expect(toast.success).toHaveBeenCalledTimes(1);
    });

    it("goes back to the form to use another email, with the first one there to correct", async () => {
        network.mockImplementation(async () => sent());
        renderWithIntl(<ForgotPasswordForm />);
        await ask("mari@example.com");
        await userEvent.click(await screen.findByRole("button", { name: "Use another email" }));

        const email = screen.getByLabelText("Email");
        expect(email).toHaveValue("mari@example.com");
        expect(email).toHaveFocus();
        await userEvent.clear(email);
        await ask("maria@example.com");
        expect(await screen.findByText(/If an account exists for maria@example.com/)).toBeInTheDocument();
        expect(requestedAddresses()).toEqual(["mari@example.com", "maria@example.com"]);
    });

    it("goes back to signing in with the destination, which never goes into the e-mail", async () => {
        address.query = "callbackUrl=/invitation/a-token";
        network.mockImplementation(async () => sent());
        renderWithIntl(<ForgotPasswordForm />);
        expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute(
            "href",
            "/sign-in?callbackUrl=%2Finvitation%2Fa-token",
        );
        await ask();

        expect(await screen.findByText(/on its way/)).toBeInTheDocument();
        expect(JSON.stringify(network.mock.calls)).not.toContain("a-token");
    });
});

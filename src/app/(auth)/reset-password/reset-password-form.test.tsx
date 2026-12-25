import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ResetPasswordForm } from "./reset-password-form";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
const resetPassword = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/client", () => ({ authClient: { resetPassword } }));

beforeEach(() => void vi.resetAllMocks());

const title = "Choose a new password";
const invalidLink = "This link is invalid or has expired. Request a new one to choose your password.";
async function save() {
    renderWithIntl(<ResetPasswordForm token="a-token" title={title} signedInAs={null} welcome={null} />);
    await userEvent.type(screen.getByLabelText("New password"), "a-long-password");
    await userEvent.type(screen.getByLabelText("Confirm password"), "a-long-password");
    await userEvent.click(screen.getByRole("button", { name: "Save password" }));
}

it.each([
    ["a limit", { status: 429, retryAfter: 8 }, "Too many attempts. Try again in 8 seconds."],
    ["a server error", { status: 500 }, "Internal error, please try again later"],
    ["no connection", { status: 500, statusText: "Fetch Error" }, "No connection. Try again."],
])("keeps the form and its link after %s, so the same password can be sent again", async (_case, error, text) => {
    resetPassword.mockResolvedValueOnce({ error }).mockResolvedValueOnce({ error: null });
    await save();
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(screen.queryByText(invalidLink)).not.toBeInTheDocument();

    // The button is ready again a moment after the alert, with the end of the transition
    await userEvent.click(await screen.findByRole("button", { name: "Save password" }));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/sign-in"));
    const sent = { newPassword: "a-long-password", token: "a-token" };
    expect(resetPassword.mock.calls).toEqual([[sent], [sent]]);
});

it.each(["INVALID_TOKEN", "USER_NOT_FOUND"])("closes the form when the link itself opens nothing: %s", async (code) => {
    resetPassword.mockResolvedValue({ error: { status: 400, code } });
    await save();
    expect(await screen.findByText(invalidLink)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request a new link" })).toHaveAttribute("href", "/forgot-password");
    expect(screen.queryByLabelText("New password")).not.toBeInTheDocument();
});

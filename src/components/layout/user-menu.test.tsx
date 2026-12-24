import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { renderWithIntl } from "@test/helpers/render";
import { UserMenu } from "./user-menu";

const router = { replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => router }));

const client = vi.hoisted(() => ({ loaded: false, signOut: vi.fn() }));
vi.mock("@/lib/auth/client", () => {
    client.loaded = true;
    return { signOut: client.signOut, isLostRequest: (error: { statusText?: string }) => error.statusText === "Fetch Error" };
});

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
});

/** Opens the menu and answers "Sign out" in the question. */
async function signOut() {
    renderWithIntl(
        <SidebarProvider>
            <UserMenu user={{ name: "Ana", email: "ana@example.org", role: "user" }} />
        </SidebarProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /User menu/ }));
    const item = await screen.findByRole("menuitem", { name: "Sign out" });
    const before = client.loaded;
    await user.click(item);
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "Sign out" }));
    return { before, question };
}

it("loads the authentication client only on signing out, then goes to sign-in", async () => {
    client.signOut.mockResolvedValue({ error: null });
    const { before } = await signOut();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/sign-in"));
    expect(before).toBe(false);
});

it.each([
    { reason: "refused", error: { status: 500, statusText: "Internal Server Error" }, text: "Internal error, please try again later" },
    { reason: "lost", error: { status: 0, statusText: "Fetch Error" }, text: "No connection. Try again." },
])("says that signing out was $reason, and stays", async ({ error, text }) => {
    client.signOut.mockResolvedValue({ error });
    const { question } = await signOut();
    expect(await within(question).findByText(text)).toBeVisible();
    expect(router.replace).not.toHaveBeenCalled();
});

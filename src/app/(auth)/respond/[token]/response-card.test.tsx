import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import { ResponseCard } from "./response-card";

const answerResponseLinkAction = vi.hoisted(() => vi.fn());
vi.mock("./actions", () => ({ answerResponseLinkAction }));
/** What the server gives when the page is read again */
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => ({ refresh }),
}));

type Props = ComponentProps<typeof ResponseCard>;
const assignment = {
    id: "a1",
    service: "Sabbath worship",
    ministry: "Music",
    position: null,
    status: "pending",
    publishedAt: new Date("2028-10-15T12:00:00Z"),
    outdated: false,
    overdue: false,
    canConfirm: true,
    canDecline: true,
    unavailable: null,
};
const shown = {
    token: "a-token",
    view: { state: "open", language: "en", church: { name: "Central" }, person: { name: "Maria" }, assignment },
    when: "Saturday, November 4 · 09:00–10:30",
    deadline: null,
    welcome: "Welcome!",
} as unknown as Props;
const withAssignment = (changes: object): Props["view"] => ({ ...shown.view, assignment: { ...assignment, ...changes } }) as Props["view"];

function show(next?: Partial<Props>) {
    const page = (props: Props) => (
        <>
            <ResponseCard {...props} />
            <Toaster theme="light" />
        </>
    );
    const { rerender } = renderWithIntl(page(shown));
    refresh.mockImplementation(() => rerender(page({ ...shown, ...next })));
}
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const decline = async () => {
    await press("Decline");
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Decline" }));
};

beforeEach(() => void vi.clearAllMocks());
afterEach(() => void toast.dismiss());

describe("answering from a Response link", () => {
    it.each([
        ["Confirm", () => press("Confirm"), "confirmed", "Thank you! Your Assignment is confirmed"],
        ["Decline", decline, "declined", "You declined this Assignment"],
    ])("%s: the result replaces the content and its title takes the focus", async (_name, act, status, title) => {
        answerResponseLinkAction.mockResolvedValue({ ok: true, data: withAssignment({ status, canConfirm: false, canDecline: false }) });
        show();
        await act();

        const result = await screen.findByRole("heading", { level: 1, name: title });
        await waitFor(() => expect(result).toHaveFocus());
        // Read once, by the focus: no live region says it again
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Decline" })).not.toBeInTheDocument();
        expect(screen.getByText("Sabbath worship")).toBeInTheDocument();
    });

    it.each([
        ["Confirm", () => press("Confirm")],
        ["Decline", decline],
    ])("%s, once the Schedule changed: shows the new content and what changed, and sends nothing again", async (name, act) => {
        answerResponseLinkAction.mockResolvedValue({ ok: false, error: "Refresh it", code: "SCHEDULE_PUBLICATION_CHANGED" });
        const publishedAt = new Date("2028-10-16T12:00:00Z");
        show({ view: withAssignment({ position: "Piano", publishedAt }), when: "Saturday, November 4 · 18:00–19:30" });
        await act();

        const changed = (await screen.findByText(/This Schedule changed while the page was open/)).parentElement!;
        await waitFor(() => expect(changed).toHaveFocus());
        expect(changed).toHaveTextContent("nothing was sent");
        expect(changed).toHaveTextContent("When: Saturday, November 4 · 18:00–19:30 (it was Saturday, November 4 · 09:00–10:30)");
        expect(changed).toHaveTextContent("Ministry and Position: Music · Piano (it was Music)");
        expect(changed).not.toHaveTextContent("Service:");
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
        expect(screen.queryByText("Refresh it")).not.toBeInTheDocument();
        expect(answerResponseLinkAction).toHaveBeenCalledOnce();

        // The next answer is for what is now on the page
        await userEvent.click(await screen.findByRole("button", { name }));
        if (name === "Decline") await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name }));
        expect(answerResponseLinkAction).toHaveBeenLastCalledWith("a-token", name.toLowerCase(), {
            publishedAt: publishedAt.toISOString(),
        });
    });

    it("says that the person's own Assignment is the same when only the rest of the Schedule changed", async () => {
        answerResponseLinkAction.mockResolvedValue({ ok: false, error: "Refresh it", code: "SCHEDULE_PUBLICATION_CHANGED" });
        show({ view: withAssignment({ publishedAt: new Date("2028-10-16T12:00:00Z") }) });
        await press("Confirm");

        expect(await screen.findByText(/Your own Assignment is the same/)).toBeInTheDocument();
    });

    it("an Assignment that went away meanwhile: the page says so, and its title takes the focus", async () => {
        answerResponseLinkAction.mockResolvedValue({ ok: false, error: "Gone", code: "RESPONSE_LINK_NO_LONGER_APPLIES" });
        show({ view: { ...shown.view, state: "noLongerApplies", assignment: null }, when: null });
        await press("Confirm");

        const title = await screen.findByRole("heading", { level: 1, name: "This Assignment no longer applies" });
        await waitFor(() => expect(title).toHaveFocus());
    });

    it("answers closed meanwhile: shows the current content with the reason", async () => {
        answerResponseLinkAction.mockResolvedValue({
            ok: false,
            error: "This Assignment was declined.",
            code: "SCHEDULE_ASSIGNMENT_DECLINED",
        });
        show({ view: withAssignment({ status: "declined", canConfirm: false, canDecline: false }) });
        await press("Confirm");

        expect(await screen.findByText("This Assignment was declined.")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
    });

    it("keeps the page when there is no connection", async () => {
        answerResponseLinkAction.mockRejectedValue(new TypeError("Failed to fetch"));
        show();
        await press("Confirm");

        expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
        expect(refresh).not.toHaveBeenCalled();
        expect(await screen.findByRole("button", { name: "Confirm" })).toBeEnabled();
    });
});

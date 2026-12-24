import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import { acceptSwapAction, refuseSwapAction, withdrawSwapAction } from "./actions";
import { SwapAnswerActions } from "./swap-answer-actions";

vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("./actions", () => ({ acceptSwapAction: vi.fn(), refuseSwapAction: vi.fn(), withdrawSwapAction: vi.fn() }));

const received = { kind: "swap", role: "recipient", otherName: "Alice", canAccept: true, canRefuse: true, canWithdraw: false } as const;
const sent = { ...received, role: "requester", otherName: "Bob", canAccept: false, canRefuse: false, canWithdraw: true } as const;
const actions = (props: Partial<ComponentProps<typeof SwapAnswerActions>> = {}) => (
    <SwapAnswerActions churchId="c1" swapId="r1" {...received} {...props} />
);
const button = (name: string) => screen.getByRole("button", { name });
const done = { ok: true as const, data: undefined };

beforeEach(() => vi.resetAllMocks());

it("says that an answer was not sent when there is no connection", async () => {
    vi.mocked(acceptSwapAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderWithIntl(actions());
    renderWithIntl(<Toaster theme="light" />);
    await userEvent.click(button("Accept swap"));

    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Accept swap" })).toBeEnabled();
});

it.each([
    { props: received, act: "Refuse", action: refuseSwapAction, told: /We will tell Alice that you refused/ },
    { props: sent, act: "Withdraw request", action: withdrawSwapAction, told: /We will tell Bob that you withdrew/ },
])("asks before “$act”, naming who will be told", async ({ props, act: name, action, told }) => {
    vi.mocked(action).mockResolvedValue(done);
    renderWithIntl(actions(props));
    await userEvent.click(button(name));
    const question = screen.getByRole("alertdialog");
    expect(question).toHaveAccessibleDescription(told);
    await userEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(action).not.toHaveBeenCalled();

    await userEvent.click(button(name));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name }));
    expect(action).toHaveBeenCalledExactlyOnceWith("c1", "r1");
});

it("speaks of a colleague when the name may not be shown", async () => {
    renderWithIntl(actions({ otherName: null }));
    await userEvent.click(button("Refuse"));
    expect(screen.getByRole("alertdialog")).toHaveAccessibleDescription(/We will tell your colleague/);
});

it("accepts without asking, and ignores more clicks until the page of the answer is here", async () => {
    let answered!: (result: typeof done) => void;
    vi.mocked(acceptSwapAction).mockReturnValue(new Promise((resolve) => (answered = resolve)));
    renderWithIntl(actions());
    await userEvent.dblClick(button("Accept swap"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await userEvent.click(button("Accepting..."));
    await userEvent.click(button("Refuse"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    // The action's result comes before the page it brings back, where these buttons are gone
    await act(async () => answered(done));
    await userEvent.click(button("Accepting..."));
    expect(acceptSwapAction).toHaveBeenCalledOnce();
});

it("takes no other answer between the end of the question and the page of the answer", async () => {
    vi.mocked(refuseSwapAction).mockResolvedValue(done);
    renderWithIntl(actions());
    await userEvent.click(button("Refuse"));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Refuse" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(button("Accept swap")).toBeDisabled();
    expect(button("Refuse")).toBeDisabled();
});

describe("the focus after an answer", () => {
    const pageTitle = "Central";
    const sectionTitle = "Requests";
    let arrive!: (left: "section" | "page") => void;
    function Page(props: Partial<ComponentProps<typeof SwapAnswerActions>>) {
        const [left, setLeft] = useState<"section" | "page">();
        arrive = setLeft;
        return (
            <>
                <h1>{pageTitle}</h1>
                {left !== "page" && (
                    <section aria-labelledby="requests">
                        <h2 id="requests">{sectionTitle}</h2>
                        {!left && actions(props)}
                    </section>
                )}
                <input />
            </>
        );
    }
    const title = (name: string) => screen.getByRole("heading", { name });

    it.each([
        { props: received, act: "Accept swap", asks: false },
        { props: received, act: "Refuse", asks: true },
        { props: sent, act: "Withdraw request", asks: true },
    ])("goes to the title of the section after “$act”, or of the page when the section goes too", async ({ props, act: name, asks }) => {
        for (const action of [acceptSwapAction, refuseSwapAction, withdrawSwapAction]) vi.mocked(action).mockResolvedValue(done);
        for (const [left, expected] of [
            ["section", sectionTitle],
            ["page", pageTitle],
        ] as const) {
            const { unmount } = renderWithIntl(<Page {...props} />);
            await userEvent.click(button(name));
            if (asks) await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name }));
            await act(async () => arrive(left));
            expect(title(expected)).toHaveFocus();
            unmount();
        }
    });

    it("stays where the person has gone meanwhile", async () => {
        vi.mocked(acceptSwapAction).mockResolvedValue(done);
        renderWithIntl(<Page />);
        await userEvent.click(button("Accept swap"));
        await userEvent.click(screen.getByRole("textbox"));
        await act(async () => arrive("section"));
        expect(screen.getByRole("textbox")).toHaveFocus();
    });

    it("does not move when the request goes away without an answer", async () => {
        renderWithIntl(<Page />);
        await act(async () => arrive("section"));
        expect(title(sectionTitle)).not.toHaveFocus();
    });
});

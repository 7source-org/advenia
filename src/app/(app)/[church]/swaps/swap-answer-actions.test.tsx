import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { Toaster } from "@/components/ui/sonner";
import { renderWithIntl } from "@test/helpers/render";
import { refuseSwapAction } from "./actions";
import { SwapAnswerActions } from "./swap-answer-actions";

vi.mock("next/navigation", async (original) => ({
    ...(await original<typeof import("next/navigation")>()),
    useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("./actions", () => ({ acceptSwapAction: vi.fn(), refuseSwapAction: vi.fn(), withdrawSwapAction: vi.fn() }));

it("says that an answer was not sent when there is no connection", async () => {
    vi.mocked(refuseSwapAction).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderWithIntl(<SwapAnswerActions churchId="c1" swapId="r1" kind="swap" role="recipient" canAccept canRefuse canWithdraw={false} />);
    renderWithIntl(<Toaster theme="light" />);
    await userEvent.click(screen.getByRole("button", { name: "Refuse" }));

    expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Refuse" })).toBeEnabled();
});

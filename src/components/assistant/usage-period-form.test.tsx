import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { UsagePeriodForm } from "./usage-period-form";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
    useRouter: () => router,
    usePathname: () => "/churches/ai/usage",
    useSearchParams: () => new URLSearchParams(),
}));
beforeEach(() => router.replace.mockReset());

async function ask(from: string, to: string) {
    const user = userEvent.setup();
    for (const [name, value] of [
        ["From", from],
        ["To", to],
    ] as const) {
        await user.clear(screen.getByLabelText(name));
        if (value) await user.type(screen.getByLabelText(name), value);
    }
    await user.click(screen.getByRole("button", { name: "Show period" }));
}

it("asks for another period inside the application", async () => {
    renderWithIntl(<UsagePeriodForm from="2028-12-01" to="2028-12-09" />);
    await ask("2028-11-01", "2028-11-30");
    expect(router.replace.mock.calls).toEqual([["/churches/ai/usage?from=2028-11-01&to=2028-11-30", { scroll: false }]]);
});

it.each([
    ["2028-12-09", "2028-12-01", "To", /^The period ends before it starts/],
    ["2027-12-01", "2028-12-01", "To", /^A Report covers at most one year/],
    ["", "2028-12-01", "From", "Enter a valid date"],
])("says beside its field why no report covers %s to %s", async (from, to, name, text) => {
    renderWithIntl(<UsagePeriodForm from="2028-12-01" to="2028-12-09" />);
    await ask(from, to);
    expect(screen.getByLabelText(name)).toHaveFocus();
    expect(screen.getByLabelText(name)).toHaveAccessibleDescription(text);
    expect(router.replace).not.toHaveBeenCalled();
});

it("follows a period opened elsewhere", async () => {
    const { rerender } = renderWithIntl(<UsagePeriodForm from="2028-12-01" to="2028-12-09" />);
    await ask("2028-12-09", "2028-12-01");
    await act(async () => rerender(<UsagePeriodForm from="2028-10-01" to="2028-10-31" />));
    expect(screen.getByLabelText("From")).toHaveValue("2028-10-01");
    expect(screen.getByLabelText("To")).toHaveValue("2028-10-31");
    expect(screen.getByLabelText("To")).toBeValid();
});

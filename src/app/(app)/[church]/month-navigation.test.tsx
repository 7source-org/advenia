import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { MonthNavigation } from "./month-navigation";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
    useRouter: () => router,
}));
// Outside the build `next/link` is the Pages Router's, which does not call `onNavigate`.
vi.mock("next/link", () => ({
    default: ({
        href,
        prefetch: _prefetch,
        onNavigate,
        onClick,
        children,
        ...props
    }: React.ComponentProps<"a"> & { prefetch?: boolean; onNavigate?: (event: { preventDefault: () => void }) => void }) => (
        <a
            {...props}
            href={href}
            onClick={(event) => {
                onClick?.(event);
                if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                onNavigate?.({ preventDefault: () => undefined });
            }}>
            {children}
        </a>
    ),
}));

beforeEach(() => {
    vi.resetAllMocks();
});

const ui = (month: string, extra?: { currentMonth?: string; params?: Record<string, string> }) => (
    <MonthNavigation
        month={month}
        currentMonth={extra?.currentMonth ?? "2028-08"}
        titleId="schedule-month"
        baseHref="/central/schedules"
        params={extra?.params}
    />
);

it("adds up four quick presses from the month already asked for and keeps extra params", async () => {
    const user = userEvent.setup();
    renderWithIntl(ui("2028-08", { params: { ministryId: "music" } }));
    const next = screen.getByRole("link", { name: "Next month" });

    await user.click(next);
    await user.click(next);
    await user.click(next);
    await user.click(next);

    expect(router.push.mock.calls.map(([href]) => href)).toEqual([
        "/central/schedules?month=2028-09&ministryId=music",
        "/central/schedules?month=2028-10&ministryId=music",
        "/central/schedules?month=2028-11&ministryId=music",
        "/central/schedules?month=2028-12&ministryId=music",
    ]);
});

it("adds up mixed previous and next presses and resets on popstate", async () => {
    const user = userEvent.setup();
    renderWithIntl(ui("2028-08"));
    const next = screen.getByRole("link", { name: "Next month" });
    const previous = screen.getByRole("link", { name: "Previous month" });

    await user.click(next);
    await user.click(next);
    await user.click(previous);
    expect(router.push.mock.calls.map(([href]) => href)).toEqual([
        "/central/schedules?month=2028-09",
        "/central/schedules?month=2028-10",
        "/central/schedules?month=2028-09",
    ]);

    // Browser Back forgets the pending target so a new press starts from the committed month
    await act(async () => {
        window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await user.click(previous);
    expect(router.push).toHaveBeenLastCalledWith("/central/schedules?month=2028-07");
});

it("accepts a click on html inside an arrow's box during view-transition capture", () => {
    renderWithIntl(ui("2028-08"));
    const next = screen.getByRole("link", { name: "Next month" });
    vi.spyOn(next, "getBoundingClientRect").mockReturnValue({
        left: 100,
        right: 140,
        top: 50,
        bottom: 90,
        width: 40,
        height: 40,
        x: 100,
        y: 50,
        toJSON: () => ({}),
    });

    // Click inside the arrow's box targeting <html>
    fireEvent.click(document.documentElement, { clientX: 120, clientY: 70 });
    expect(router.push).toHaveBeenCalledWith("/central/schedules?month=2028-09");

    // Modified click on <html> is ignored
    fireEvent.click(document.documentElement, { clientX: 120, clientY: 70, ctrlKey: true });
    expect(router.push).toHaveBeenCalledTimes(1);

    // Click outside the arrow's box is ignored
    fireEvent.click(document.documentElement, { clientX: 20, clientY: 20 });
    expect(router.push).toHaveBeenCalledTimes(1);
});

it("navigates to the current month when Current month is clicked", async () => {
    const user = userEvent.setup();
    renderWithIntl(ui("2028-10", { currentMonth: "2028-08" }));
    await user.click(screen.getByRole("link", { name: "Current month" }));
    expect(router.push).toHaveBeenCalledWith("/central/schedules?month=2028-08");
});

it("hides arrows at year boundaries", () => {
    const { rerender } = renderWithIntl(ui("0001-01", { currentMonth: "0001-01" }));
    expect(screen.queryByRole("link", { name: "Previous month" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Next month" })).toBeInTheDocument();

    rerender(ui("9999-12", { currentMonth: "9999-12" }));
    expect(screen.getByRole("link", { name: "Previous month" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Next month" })).not.toBeInTheDocument();
});

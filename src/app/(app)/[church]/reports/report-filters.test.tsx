import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ReportFilters } from "./report-filters";

const push = vi.fn();
const replace = vi.fn();
const router = { push, replace, refresh: vi.fn() };
const address = vi.hoisted(() => ({ pathname: "/central/reports/participation", query: "" }));

vi.mock("next/navigation", () => ({
    useRouter: () => router,
    usePathname: () => address.pathname,
    useSearchParams: () => new URLSearchParams(address.query),
}));

const presets = [
    { key: "thisMonth" as const, from: "2028-11-01", to: "2028-11-30" },
    { key: "nextMonth" as const, from: "2028-12-01", to: "2028-12-31" },
];
const soundId = "11111111-1111-7111-8111-111111111111";
const ministries = [{ id: soundId, name: "Sound", deleted: false }];
const baseFilters = { from: "2028-11-01", to: "2028-11-30", ministryId: [soundId], includeGuests: false };

describe("ReportFilters", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        address.query = "";
    });

    it("says when a date is missing on apply, focuses it, sends nothing and keeps Ministries and Guests", async () => {
        renderWithIntl(<ReportFilters presets={presets} ministries={ministries} filters={baseFilters} />);

        const from = screen.getByLabelText("From");
        fireEvent.change(from, { target: { value: "" } });
        await userEvent.click(screen.getByRole("button", { name: "Show Report" }));

        expect(push).not.toHaveBeenCalled();
        expect(replace).not.toHaveBeenCalled();
        expect(from).toHaveAttribute("aria-invalid", "true");
        expect(from).toHaveFocus();
        expect(screen.getByRole("alert")).toBeVisible();
        expect(screen.getByRole("button", { name: /Ministries/ })).toHaveTextContent("Sound");
        expect(screen.getByRole("checkbox", { name: "Include Guests" })).not.toBeChecked();
    });

    it("applies when pressing Enter in a date field", async () => {
        renderWithIntl(<ReportFilters presets={presets} ministries={ministries} filters={baseFilters} />);

        const from = screen.getByLabelText("From");
        fireEvent.change(from, { target: { value: "2028-11-02" } });
        from.focus();
        await userEvent.keyboard("{Enter}");

        expect(replace).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("from=2028-11-02"), { scroll: false });
    });

    it("keeps focus on the Apply button when the applied filters arrive", async () => {
        const { rerender } = renderWithIntl(<ReportFilters presets={presets} ministries={ministries} filters={baseFilters} />);

        const apply = screen.getByRole("button", { name: "Show Report" });
        await userEvent.click(apply);
        expect(apply).toHaveFocus();

        rerender(
            <ReportFilters presets={presets} ministries={ministries} filters={{ ...baseFilters, from: "2028-12-01", to: "2028-12-31" }} />,
        );
        expect(apply).toHaveFocus();
        expect(screen.getByLabelText("From")).toHaveValue("2028-12-01");
    });
});

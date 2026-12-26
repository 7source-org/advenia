import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { DeliveryLogFilters } from "./delivery-log-filters";

const push = vi.fn();
const replace = vi.fn();
const router = { push, replace, refresh: vi.fn() };
const address = vi.hoisted(() => ({ pathname: "/central/delivery-log", query: "page=2" }));

vi.mock("next/navigation", () => ({
    useRouter: () => router,
    usePathname: () => address.pathname,
    useSearchParams: () => new URLSearchParams(address.query),
}));

const ministries = [{ id: "11111111-1111-7111-8111-111111111111", name: "Sound" }];

describe("DeliveryLogFilters", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        address.query = "page=2";
    });

    it("sends nothing while typing a date digit by digit, then sends one push on Apply", async () => {
        renderWithIntl(<DeliveryLogFilters ministries={ministries} filters={{}} />);

        const from = screen.getByLabelText("From");
        fireEvent.change(from, { target: { value: "0002-12-01" } });
        fireEvent.change(from, { target: { value: "0202-12-01" } });
        fireEvent.change(from, { target: { value: "2026-12-01" } });
        expect(push).not.toHaveBeenCalled();
        expect(replace).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole("button", { name: "Apply" }));
        expect(push).toHaveBeenCalledExactlyOnceWith("/central/delivery-log?from=2026-12-01", { scroll: false });
    });

    it("updates the fields to match the applied filters after Back", () => {
        const { rerender } = renderWithIntl(<DeliveryLogFilters ministries={ministries} filters={{ from: "2026-12-01" }} />);
        expect(screen.getByLabelText("From")).toHaveValue("2026-12-01");

        rerender(<DeliveryLogFilters ministries={ministries} filters={{}} />);
        expect(screen.getByLabelText("From")).toHaveValue("");
    });
});

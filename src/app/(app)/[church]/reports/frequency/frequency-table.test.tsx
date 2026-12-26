import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FrequencyMinistry } from "@/features/reports/schemas";
import { renderWithIntl } from "@test/helpers/render";
import { FrequencyTable } from "./frequency-table";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    usePathname: () => "/central/reports/frequency",
    useSearchParams: () => new URLSearchParams(),
}));

const ministryWithNullRate: FrequencyMinistry = {
    id: "m1",
    name: "Music",
    deleted: false,
    services: 4,
    target: 4,
    filled: 0,
    vacant: 4,
    overTarget: 0,
    confirmed: 0,
    pending: 0,
    declined: 0,
    confirmationRate: null,
    declineRate: null,
    positions: [],
};

describe("FrequencyTable", () => {
    it("explains the no-rate mark visibly without relying on a tooltip", () => {
        renderWithIntl(<FrequencyTable ministries={[ministryWithNullRate]} sort="name:asc" />);

        const legend = screen.getByText("—: No one assigned.");
        expect(legend).toBeVisible();
        expect(document.querySelector('[title="No one assigned"]')).toBeNull();
    });
});

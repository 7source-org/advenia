import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ParticipationTable } from "./participation-table";

const replace = vi.fn();
const router = { push: vi.fn(), replace, refresh: vi.fn() };
const address = vi.hoisted(() => ({ pathname: "/central/reports/participation", query: "from=2028-11-01&to=2028-11-30" }));

vi.mock("next/navigation", () => ({
    useRouter: () => router,
    usePathname: () => address.pathname,
    useSearchParams: () => new URLSearchParams(address.query),
}));

const rows = [
    {
        person: { id: "p1", name: "Amara Okafor", guest: false, inactive: false },
        removed: false,
        awaitingConsent: false,
        served: 2,
        confirmedUpcoming: 1,
        pendingOrNoResponse: 0,
        declined: 0,
    },
];

describe("ParticipationTable", () => {
    beforeEach(() => vi.clearAllMocks());

    it("lets a phone user sort the cards by field and direction", async () => {
        renderWithIntl(<ParticipationTable rows={rows} sort="name:asc" />);

        // Toggle sort direction on phone
        await userEvent.click(screen.getByRole("button", { name: "Sort descending" }));
        expect(replace).toHaveBeenCalledExactlyOnceWith("/central/reports/participation?from=2028-11-01&to=2028-11-30&sort=name%3Adesc", {
            scroll: false,
        });

        // Pick another sort field on phone
        await userEvent.click(screen.getByRole("button", { name: "Sort by Person" }));
        await userEvent.click(await screen.findByRole("menuitemradio", { name: "Served" }));
        expect(replace).toHaveBeenLastCalledWith("/central/reports/participation?from=2028-11-01&to=2028-11-30&sort=served%3Aasc", {
            scroll: false,
        });
    });
});

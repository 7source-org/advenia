import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { DeliveriesTable } from "./deliveries-table";
import type { DeliveryRow } from "./delivery-row";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    usePathname: () => "/central/webhooks/w1",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../actions", () => ({ redeliverWebhookAction: vi.fn() }));

const pagination = { page: 1, pageSize: 20, total: 1 };

describe("DeliveriesTable", () => {
    it("renders the failure reason visibly instead of only in a tooltip", () => {
        const delivery: DeliveryRow = {
            id: "d1",
            eventType: "schedule.published",
            status: "failed",
            responseStatus: 502,
            lastError: "Upstream timed out after 5s",
            attempts: 3,
            createdAt: new Date("2028-01-01T10:00:00.000Z"),
        };
        renderWithIntl(<DeliveriesTable churchId="c1" canManage endpointId="w1" data={[delivery]} pagination={pagination} />);

        const reason = screen.getByText("Upstream timed out after 5s");
        expect(reason).toBeVisible();
        expect(reason.closest("[title]")).toBeNull();
    });

    it("shows the webhook deliveries empty state when there are no deliveries", () => {
        renderWithIntl(
            <DeliveriesTable churchId="c1" canManage endpointId="w1" data={[]} pagination={{ page: 1, pageSize: 20, total: 0 }} />,
        );
        expect(screen.getByText("No deliveries yet.")).toBeVisible();
    });
});

import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AuditLogEntry } from "@/features/audit/schemas";
import { renderWithIntl } from "@test/helpers/render";
import { AuditLogTable } from "./audit-log-table";

const address = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    usePathname: () => "/audit-log",
    useSearchParams: () => new URLSearchParams(address.query),
}));

const entry: AuditLogEntry = {
    id: "a1",
    user: { id: "u1", name: "Davi", email: "davi@example.com" },
    action: "church.update",
    entity: "church",
    entityId: "ch-12345",
    entityName: null,
    metadata: { field: "name", previous: "Old Church Name", next: "New Church Name" },
    requestId: null,
    imported: false,
    createdAt: new Date("2028-01-01T10:00:00.000Z"),
};

describe("AuditLogTable", () => {
    it("shows the entity id visibly and expands metadata by keyboard or tap", async () => {
        const user = userEvent.setup();
        renderWithIntl(<AuditLogTable data={[entry]} pagination={{ page: 1, pageSize: 20, total: 1 }} sort="createdAt:desc" />);

        const id = screen.getByText("ch-12345");
        expect(id).toBeVisible();
        expect(id.closest("[title]")).toBeNull();

        const summary = screen.getByText(/"previous":"Old Church Name"/);
        expect(summary.closest("[title]")).toBeNull();
        const details = summary.closest("details");
        expect(details).not.toBeNull();
        expect(details).not.toHaveAttribute("open");

        await user.click(summary);
        expect(details).toHaveAttribute("open");
    });

    it("offers Clear filters when empty because of an active filter", () => {
        address.query = "action=church.delete&sort=action%3Aasc";
        renderWithIntl(<AuditLogTable data={[]} pagination={{ page: 1, pageSize: 20, total: 0 }} sort="action:asc" filtered />);
        const clear = screen.getByRole("link", { name: "Clear filters" });
        expect(clear).toHaveAttribute("href", "/audit-log?sort=action%3Aasc");
    });
});

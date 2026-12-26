import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { resendDeliveryAction } from "./[church]/delivery-log/actions";
import { DeliveryLogTable } from "./[church]/delivery-log/delivery-log-table";
import { deleteWebhookAction } from "./[church]/webhooks/actions";
import { WebhooksTable } from "./[church]/webhooks/webhooks-table";
import { revokeApiKeyAction } from "./api-keys/actions";
import { ApiKeysTable } from "./api-keys/api-keys-table";
import { deleteChurchAction, setChurchActiveAction } from "./churches/actions";
import { ChurchesTable } from "./churches/churches-table";
import { removeAvatarAction, revokeSessionAction } from "./settings/actions";
import { MyChurchesTable } from "./settings/churches/churches-table";
import { ProfileCard } from "./settings/profile-card";
import { SessionsCard } from "./settings/sessions-card";
import { updateUserAction } from "./users/actions";
import { UsersTable } from "./users/users-table";

const address = vi.hoisted(() => ({ query: "", pathname: "/list" }));
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
    usePathname: () => address.pathname,
    useSearchParams: () => new URLSearchParams(address.query),
}));
vi.mock("./[church]/delivery-log/actions", () => ({ resendDeliveryAction: vi.fn() }));
vi.mock("./[church]/webhooks/actions", () => ({
    deleteWebhookAction: vi.fn(),
    sendTestWebhookAction: vi.fn(),
    updateWebhookAction: vi.fn(),
}));
vi.mock("./api-keys/actions", () => ({ revokeApiKeyAction: vi.fn() }));
vi.mock("./churches/actions", () => ({ deleteChurchAction: vi.fn(), setChurchActiveAction: vi.fn() }));
vi.mock("./settings/actions", () => ({
    removeAvatarAction: vi.fn(),
    revokeOtherSessionsAction: vi.fn(),
    revokeSessionAction: vi.fn(),
    saveProfileAction: vi.fn(),
    uploadAvatarAction: vi.fn(),
}));
vi.mock("./users/actions", () => ({ updateUserAction: vi.fn() }));

beforeEach(() => {
    vi.resetAllMocks();
    address.query = "";
    address.pathname = "/list";
});

const at = new Date("2028-01-01T10:00:00.000Z");
const pagination = { page: 1, pageSize: 20, total: 2 };

describe("SE-22: confirmations for powerful actions", () => {
    it("asks and names the person before making someone an Instance administrator", async () => {
        vi.mocked(updateUserAction).mockResolvedValue({ ok: true, data: undefined } as never);
        const user = userEvent.setup();
        renderWithIntl(
            <UsersTable
                data={[
                    {
                        id: "u1",
                        name: "Davi",
                        email: "davi@example.com",
                        image: null,
                        role: "user",
                        active: true,
                        createdAt: at,
                        updatedAt: "v1",
                    },
                ]}
                pagination={{ page: 1, pageSize: 20, total: 1 }}
                currentUserId="u0"
                sort="name:asc"
                canManage
            />,
        );
        await user.click(screen.getByRole("button", { name: "Actions for Davi" }));
        await user.click(await screen.findByRole("menuitem", { name: "Name Instance administrator" }));
        expect(updateUserAction).not.toHaveBeenCalled();

        const dialog = await screen.findByRole("alertdialog", { name: /Davi/ });
        await user.click(within(dialog).getByRole("button", { name: "Name Instance administrator" }));
        expect(updateUserAction).toHaveBeenCalledExactlyOnceWith("u1", { role: "admin" }, "v1");
        await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    });

    it("asks and names the person before taking the Instance administrator role away", async () => {
        vi.mocked(updateUserAction).mockResolvedValue({ ok: true, data: undefined } as never);
        const user = userEvent.setup();
        renderWithIntl(
            <UsersTable
                data={[
                    {
                        id: "u2",
                        name: "Ana",
                        email: "ana@example.com",
                        image: null,
                        role: "admin",
                        active: true,
                        createdAt: at,
                        updatedAt: "v2",
                    },
                ]}
                pagination={{ page: 1, pageSize: 20, total: 1 }}
                currentUserId="u0"
                sort="name:asc"
                canManage
            />,
        );
        await user.click(screen.getByRole("button", { name: "Actions for Ana" }));
        await user.click(await screen.findByRole("menuitem", { name: "Remove Instance administrator" }));
        expect(updateUserAction).not.toHaveBeenCalled();

        const dialog = await screen.findByRole("alertdialog", { name: /Ana/ });
        await user.click(within(dialog).getByRole("button", { name: "Remove Instance administrator" }));
        expect(updateUserAction).toHaveBeenCalledExactlyOnceWith("u2", { role: "user" }, "v2");
        await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    });

    it("asks before removing a profile photo", async () => {
        vi.mocked(removeAvatarAction).mockResolvedValue({ ok: true, data: undefined } as never);
        const user = userEvent.setup();
        renderWithIntl(
            <ProfileCard
                profile={{
                    personId: "p1",
                    name: "Davi",
                    email: "davi@example.com",
                    image: "https://example.com/avatar.jpg",
                    phone: null,
                    phoneCountry: null,
                    birthDate: null,
                }}
                emailChangeError={null}
            />,
        );
        await user.click(screen.getByRole("button", { name: "Remove picture" }));
        expect(removeAvatarAction).not.toHaveBeenCalled();

        const dialog = await screen.findByRole("alertdialog");
        await user.click(within(dialog).getByRole("button", { name: "Remove picture" }));
        expect(removeAvatarAction).toHaveBeenCalledOnce();
        await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    });

    it("signs out another device without asking", async () => {
        vi.mocked(revokeSessionAction).mockResolvedValue({ ok: true, data: undefined } as never);
        const user = userEvent.setup();
        renderWithIntl(
            <SessionsCard
                sessions={[
                    {
                        id: "s1",
                        current: true,
                        userAgent: "Chrome on Linux",
                        ipAddress: "127.0.0.1",
                        lastActiveAt: at,
                        createdAt: at,
                        expiresAt: at,
                    },
                    {
                        id: "s2",
                        current: false,
                        userAgent: "Firefox on Windows",
                        ipAddress: "127.0.0.2",
                        lastActiveAt: at,
                        createdAt: at,
                        expiresAt: at,
                    },
                ]}
            />,
        );
        await user.click(screen.getByRole("button", { name: "Sign out Windows" }));
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
        expect(revokeSessionAction).toHaveBeenCalledExactlyOnceWith("s2");
    });
});

describe("SE-32: consistent list details and empty states", () => {
    it("renders MyChurches status and consent as badges and links underlined only on hover", () => {
        renderWithIntl(
            <MyChurchesTable
                churches={{
                    data: [
                        {
                            church: { id: "c1", name: "Central", slug: "central" },
                            active: true,
                            minor: false,
                            consent: { state: "given", version: 1, date: at, sentAt: null, expiresAt: null },
                        },
                    ],
                    pagination: { page: 1, pageSize: 20, total: 1 },
                }}
            />,
        );
        const link = screen.getByRole("link", { name: "Central" });
        const classes = link.className.split(/\s+/);
        expect(classes).toContain("hover:underline");
        expect(classes).not.toContain("underline");
        expect(screen.getByText("Active").closest('[data-slot="badge"]')).not.toBeNull();
        expect(screen.getByText("Given").closest('[data-slot="badge"]')).not.toBeNull();
    });

    it("shows a specific empty state in UsersTable", () => {
        renderWithIntl(
            <UsersTable data={[]} pagination={{ page: 1, pageSize: 20, total: 0 }} currentUserId="u0" sort="name:asc" canManage />,
        );
        expect(screen.getByText("No users yet.")).toBeVisible();
    });

    it("offers Clear filters in ChurchesTable when search leaves no results", () => {
        address.pathname = "/churches";
        address.query = "search=missing&sort=name%3Adesc";
        renderWithIntl(<ChurchesTable data={[]} pagination={{ page: 1, pageSize: 20, total: 0 }} sort="name:desc" filtered />);
        const clear = screen.getByRole("link", { name: "Clear filters" });
        expect(clear).toHaveAttribute("href", "/churches?sort=name%3Adesc");
    });

    it("offers Clear filters in DeliveryLogTable when filters leave no results", () => {
        address.pathname = "/central/delivery-log";
        address.query = "status=failed&page=2";
        renderWithIntl(<DeliveryLogTable churchId="c1" data={[]} pagination={{ page: 1, pageSize: 20, total: 0 }} filtered />);
        const clear = screen.getByRole("link", { name: "Clear filters" });
        expect(clear).toHaveAttribute("href", "/central/delivery-log");
    });
});

describe("SE-40: one dialog of each kind per table", () => {
    it("reuses a single dialog per kind across rows in ChurchesTable", async () => {
        vi.mocked(setChurchActiveAction).mockResolvedValue({ ok: true, data: undefined } as never);
        vi.mocked(deleteChurchAction).mockResolvedValue({ ok: true, data: undefined } as never);
        const user = userEvent.setup();
        renderWithIntl(
            <ChurchesTable
                data={[
                    {
                        id: "c1",
                        name: "Central",
                        slug: "central",
                        active: true,
                        countryName: "Brazil",
                        activePersonCount: 10,
                        administratorCount: 1,
                        whatsApp: undefined,
                        createdAt: at,
                        updatedAt: "v1",
                        importedAt: null,
                        importActivatedAt: null,
                    },
                    {
                        id: "c2",
                        name: "North",
                        slug: "north",
                        active: true,
                        countryName: "Brazil",
                        activePersonCount: 5,
                        administratorCount: 1,
                        whatsApp: undefined,
                        createdAt: at,
                        updatedAt: "v2",
                        importedAt: null,
                        importActivatedAt: null,
                    },
                ]}
                pagination={pagination}
                sort="name:asc"
            />,
        );
        await user.click(screen.getByRole("button", { name: "Actions for North" }));
        await user.click(await screen.findByRole("menuitem", { name: "Deactivate" }));
        const dialog = await screen.findByRole("alertdialog", { name: "Deactivate North?" });
        await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));
        expect(setChurchActiveAction).toHaveBeenCalledExactlyOnceWith("c2", false, "v2");
    });

    it("works for multiple rows in WebhooksTable, ApiKeysTable, and DeliveryLogTable", async () => {
        vi.mocked(deleteWebhookAction).mockResolvedValue({ ok: true, data: undefined } as never);
        vi.mocked(revokeApiKeyAction).mockResolvedValue({ ok: true, data: undefined } as never);
        vi.mocked(resendDeliveryAction).mockResolvedValue({ ok: true, data: { resent: 1 } } as never);
        const user = userEvent.setup();

        const { unmount } = renderWithIntl(
            <WebhooksTable
                church={{ id: "c1", slug: "central" }}
                canManage
                data={[
                    { id: "w1", url: "https://example.com/a", description: null, events: [], active: true, createdAt: at, updatedAt: "v1" },
                    { id: "w2", url: "https://example.com/b", description: null, events: [], active: true, createdAt: at, updatedAt: "v2" },
                ]}
                pagination={pagination}
                sort="url:asc"
            />,
        );
        await user.click(screen.getByRole("button", { name: "Actions for https://example.com/b" }));
        await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
        const whDialog = await screen.findByRole("alertdialog");
        await user.click(within(whDialog).getByRole("button", { name: "Delete" }));
        expect(deleteWebhookAction).toHaveBeenCalledExactlyOnceWith("c1", "w2");
        unmount();

        const keys = renderWithIntl(
            <ApiKeysTable
                data={[
                    { id: "k1", name: "First", start: "adv", access: "read", createdAt: at, expiresAt: null, lastUsedAt: null },
                    { id: "k2", name: "Second", start: "adv", access: "write", createdAt: at, expiresAt: null, lastUsedAt: null },
                ]}
            />,
        );
        await user.click(screen.getByRole("button", { name: "Revoke Second" }));
        const keyDialog = await screen.findByRole("alertdialog");
        await user.click(within(keyDialog).getByRole("button", { name: "Revoke" }));
        expect(revokeApiKeyAction).toHaveBeenCalledExactlyOnceWith("k2");
        keys.unmount();

        renderWithIntl(
            <DeliveryLogTable
                churchId="c1"
                data={[
                    {
                        id: "d1",
                        notificationId: "n1",
                        recipient: { personId: "p1", kind: "person", name: "Davi", address: null },
                        kind: "assignments",
                        channel: "email",
                        status: "failed",
                        emailDeliveryStatus: null,
                        emailDeliveryStatusAt: null,
                        error: null,
                        assignments: [],
                        ministries: [],
                        canResend: true,
                        sentAt: null,
                        createdAt: at,
                    },
                    {
                        id: "d2",
                        notificationId: "n2",
                        recipient: { personId: "p2", kind: "person", name: "Ana", address: null },
                        kind: "assignments",
                        channel: "email",
                        status: "failed",
                        emailDeliveryStatus: null,
                        emailDeliveryStatusAt: null,
                        error: null,
                        assignments: [],
                        ministries: [],
                        canResend: true,
                        sentAt: null,
                        createdAt: at,
                    },
                ]}
                pagination={pagination}
            />,
        );
        const resendButtons = screen.getAllByRole("button", { name: "Resend" });
        await user.click(resendButtons[1]!);
        const dlDialog = await screen.findByRole("alertdialog");
        expect(dlDialog).toHaveTextContent(/Ana/);
        await user.click(within(dlDialog).getByRole("button", { name: "Resend" }));
        expect(resendDeliveryAction).toHaveBeenCalledExactlyOnceWith("c1", "d2");
    });
});

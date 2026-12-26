import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactElement } from "react";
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
import { AccountData } from "./settings/account-data";
import { deleteAccountAction } from "./settings/actions";
import { updateUserAction } from "./users/actions";
import { UsersTable } from "./users/users-table";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/list",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./[church]/delivery-log/actions", () => ({ resendDeliveryAction: vi.fn() }));
vi.mock("./[church]/webhooks/actions", () => ({
    deleteWebhookAction: vi.fn(),
    sendTestWebhookAction: vi.fn(),
    updateWebhookAction: vi.fn(),
}));
vi.mock("./api-keys/actions", () => ({ revokeApiKeyAction: vi.fn() }));
vi.mock("./churches/actions", () => ({ deleteChurchAction: vi.fn(), setChurchActiveAction: vi.fn() }));
vi.mock("./settings/actions", () => ({ deleteAccountAction: vi.fn() }));
vi.mock("./users/actions", () => ({ updateUserAction: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

const at = new Date("2028-01-01T10:00:00.000Z");
const pagination = { page: 1, pageSize: 20, total: 1, totalPages: 1 };
const church = {
    id: "c1",
    name: "Central",
    slug: "central",
    active: true,
    countryName: "Brazil",
    activePersonCount: 1,
    administratorCount: 1,
    whatsApp: null,
    createdAt: at,
    updatedAt: at.toISOString(),
    importedAt: null,
    importActivatedAt: null,
};
const refused = { ok: false, error: "Refused by the service" } as const;
const churchActions = (
    <ChurchesTable data={[church] as unknown as ComponentProps<typeof ChurchesTable>["data"]} pagination={pagination} sort="name:asc" />
);

type Case = { name: string; screen: ReactElement; action: unknown; menu?: string; open: string; confirm: string };

const cases: Case[] = [
    {
        name: "Users: deactivate",
        screen: (
            <UsersTable
                data={
                    [
                        { id: "u1", name: "Davi", email: "davi@example.com", role: "user", active: true, createdAt: at, updatedAt: "v1" },
                    ] as unknown as ComponentProps<typeof UsersTable>["data"]
                }
                pagination={pagination}
                currentUserId="u0"
                sort="name:asc"
                canManage
            />
        ),
        action: updateUserAction,
        menu: "Actions for Davi",
        open: "Deactivate",
        confirm: "Deactivate",
    },
    {
        name: "Churches: deactivate",
        screen: churchActions,
        action: setChurchActiveAction,
        menu: "Actions for Central",
        open: "Deactivate",
        confirm: "Deactivate",
    },
    {
        name: "webhooks: delete",
        screen: (
            <WebhooksTable
                church={{ id: "c1", slug: "central" }}
                canManage
                data={
                    [
                        { id: "w1", url: "https://example.com/hook", events: [], active: true, createdAt: at, updatedAt: "v1" },
                    ] as unknown as ComponentProps<typeof WebhooksTable>["data"]
                }
                pagination={pagination}
                sort="url:asc"
            />
        ),
        action: deleteWebhookAction,
        menu: "Actions for https://example.com/hook",
        open: "Delete",
        confirm: "Delete",
    },
    {
        name: "API keys: revoke",
        screen: (
            <ApiKeysTable
                data={
                    [
                        { id: "k1", name: "Sync", start: "adv", access: "read", createdAt: at, expiresAt: null, lastUsedAt: null },
                    ] as unknown as ComponentProps<typeof ApiKeysTable>["data"]
                }
            />
        ),
        action: revokeApiKeyAction,
        open: "Revoke Sync",
        confirm: "Revoke",
    },
    {
        name: "Delivery log: resend",
        screen: (
            <DeliveryLogTable
                churchId="c1"
                data={
                    [
                        {
                            id: "d1",
                            recipient: { kind: "person", name: "Davi", address: null },
                            kind: "assignments",
                            channel: "email",
                            status: "failed",
                            emailDeliveryStatus: null,
                            error: null,
                            assignments: [],
                            canResend: true,
                            createdAt: at,
                        },
                    ] as unknown as ComponentProps<typeof DeliveryLogTable>["data"]
                }
                pagination={pagination}
            />
        ),
        action: resendDeliveryAction,
        open: "Resend",
        confirm: "Resend",
    },
];

describe.each(cases)("$name", ({ screen: ui, action: called, menu, open, confirm }) => {
    const action = vi.mocked(called as (...args: unknown[]) => Promise<unknown>);

    async function ask() {
        const user = userEvent.setup();
        renderWithIntl(ui);
        if (menu) {
            await user.click(screen.getByRole("button", { name: menu }));
            await user.click(await screen.findByRole("menuitem", { name: open }));
        } else await user.click(screen.getByRole("button", { name: open }));
        const question = await screen.findByRole("alertdialog");
        return { user, question, button: within(question).getByRole("button", { name: confirm }) };
    }

    it("stays open while it saves and, refused, with the error", async () => {
        let answer = (_: unknown) => {};
        action.mockReturnValue(new Promise((resolve) => (answer = resolve)));
        const { user, question, button } = await ask();
        await user.click(button);
        expect(button).toHaveAccessibleName("Please wait…");
        expect(button).toHaveFocus();
        await user.keyboard("{Escape}{Enter}");
        expect(question).toBeInTheDocument();
        expect(action).toHaveBeenCalledOnce();
        answer(refused);
        expect(await within(question).findByRole("alert")).toHaveTextContent("Refused by the service");
        // The transition ends just after the error shows
        await waitFor(() => expect(button).toHaveAccessibleName(confirm));
        expect(button).toHaveFocus();
    });

    it("closes once done", async () => {
        action.mockResolvedValue({ ok: true, data: { resent: 1 } });
        const { user, button } = await ask();
        await user.click(button);
        await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    });
});

describe("deleting a Church", () => {
    async function ask() {
        const user = userEvent.setup();
        renderWithIntl(churchActions);
        await user.click(screen.getByRole("button", { name: "Actions for Central" }));
        await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
        return { user, question: await screen.findByRole("dialog", { name: "Delete Central for good?" }) };
    }

    it("takes the name only as written, and Enter", async () => {
        vi.mocked(deleteChurchAction).mockResolvedValue({ ok: true, data: undefined } as never);
        const { user, question } = await ask();
        const field = within(question).getByLabelText("Church name");
        expect(field).toHaveAccessibleDescription("Type Central to confirm.");
        await user.type(field, "central{Enter}");
        expect(within(question).getByRole("button", { name: "Delete for good" })).toBeDisabled();
        expect(deleteChurchAction).not.toHaveBeenCalled();
        await user.clear(field);
        await user.type(field, "Central{Enter}");
        expect(deleteChurchAction).toHaveBeenCalledExactlyOnceWith("c1", { name: "Central" });
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });

    it("cannot be closed halfway, and keeps the name typed after a refusal", async () => {
        let answer = (_: unknown) => {};
        vi.mocked(deleteChurchAction).mockReturnValue(new Promise((resolve) => (answer = resolve)) as never);
        const { user, question } = await ask();
        await user.type(within(question).getByLabelText("Church name"), "Central{Enter}");
        await user.keyboard("{Escape}");
        expect(question).toBeInTheDocument();
        answer(refused);
        expect(await within(question).findByRole("alert")).toHaveTextContent("Refused by the service");
        expect(within(question).getByLabelText("Church name")).toHaveValue("Central");
        // The transition ends just after the error shows
        const cancel = within(question).getByRole("button", { name: "Cancel" });
        await waitFor(() => expect(cancel).toBeEnabled());
        await user.click(cancel);
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    });
});

it("deleting an account takes the e-mail in any letter case, with Enter, and offers Cancel", async () => {
    vi.mocked(deleteAccountAction).mockResolvedValue(refused);
    const user = userEvent.setup();
    renderWithIntl(<AccountData email="davi@example.com" />);
    await user.click(screen.getByRole("button", { name: "Delete my account" }));
    const question = await screen.findByRole("dialog", { name: "Delete your account?" });
    await user.type(within(question).getByLabelText("Your e-mail"), "Davi@Example.com{Enter}");
    expect(deleteAccountAction).toHaveBeenCalledExactlyOnceWith({ confirmEmail: "Davi@Example.com" });
    expect(await within(question).findByRole("alert")).toHaveTextContent("Refused by the service");
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

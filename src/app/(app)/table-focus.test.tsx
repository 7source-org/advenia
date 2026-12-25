import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps, ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdministratorKnowledge } from "@/components/assistant/administrator-knowledge";
import { formats } from "@/i18n/formats";
import messages from "../../../messages/en.json";
import { PositionsTable } from "./[church]/ministries/[ministryId]/positions-table";
import { deleteWebhookAction } from "./[church]/webhooks/actions";
import { WebhooksTable } from "./[church]/webhooks/webhooks-table";
import { UsersTable } from "./users/users-table";
// Loaded on demand: here beforehand, so that no test waits for it to compile
import "./[church]/ministries/[ministryId]/position-form";

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/list",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./[church]/webhooks/actions", () => ({
    deleteWebhookAction: vi.fn(),
    sendTestWebhookAction: vi.fn(),
    updateWebhookAction: vi.fn(),
}));
vi.mock("./[church]/ministries/[ministryId]/position-actions", () => ({ savePositionAction: vi.fn(), archivePositionAction: vi.fn() }));
vi.mock("./[church]/knowledge/actions", () => ({ searchKnowledgePeopleAction: vi.fn() }));
vi.mock("./users/actions", () => ({ updateUserAction: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

const at = new Date("2028-01-01T10:00:00.000Z");
const pageOf = <T,>(data: T[]) => ({ data, pagination: { page: 1, pageSize: 20, total: data.length } });

/** A screen as the server sends it for these records: every value is new, the messages too, as after a refresh. */
const app = (ui: ReactElement) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" formats={formats} messages={structuredClone(messages)}>
        {ui}
    </NextIntlClientProvider>
);

const users = (...names: string[]) => (
    <>
        <h1>{messages.Users.title}</h1>
        <UsersTable
            {...(pageOf(
                names.map((name) => ({
                    id: name,
                    name,
                    email: "a@example.com",
                    role: "user",
                    active: true,
                    createdAt: at,
                    updatedAt: "v1",
                })),
            ) as unknown as Pick<ComponentProps<typeof UsersTable>, "data" | "pagination">)}
            currentUserId="me"
            sort="name:asc"
            canManage
        />
    </>
);
const webhooks = (...names: string[]) => (
    <>
        <h1>{messages.Webhooks.title}</h1>
        <WebhooksTable
            {...(pageOf(
                names.map((name) => ({ id: name, url: `https://${name}`, events: [], active: true, createdAt: at, updatedAt: "v1" })),
            ) as unknown as Pick<ComponentProps<typeof WebhooksTable>, "data" | "pagination">)}
            church={{ id: "c1", slug: "central" }}
            sort="url:asc"
            canManage
        />
    </>
);
const positions = (...names: string[]) => (
    <>
        <h1>{messages.Ministries.title}</h1>
        <section aria-labelledby="positions-title">
            <h2 id="positions-title">{messages.Positions.title}</h2>
            <PositionsTable
                {...pageOf(names.map((name) => ({ id: name, name, defaultCoverage: 1, version: "v1" })))}
                churchId="c1"
                ministryId="m1"
                canManage
                sort="name:asc"
            />
        </section>
    </>
);
const knowledge = (...names: string[]) => (
    <AdministratorKnowledge
        churchId="c1"
        categories={names.map((title) => ({ id: title, title, updatedAt: at.toISOString() }))}
        categoryPage={pageOf(names.map((title) => ({ id: title, title, updatedAt: at.toISOString() })))}
        delegates={[]}
        usage={{
            documents: 0,
            storedBytes: 0,
            embeddingTokens: 0,
            quota: { documents: null, fileMegabytes: null, totalMegabytes: null, embeddingTokens: null },
        }}
        sources={
            pageOf(
                names.map((name) => ({
                    id: name,
                    title: `${name} source`,
                    categoryId: "x",
                    visibility: "church",
                    published: false,
                    priority: 0,
                    status: "ready",
                    approval: "approved",
                    url: null,
                    fetchedAt: null,
                    fetchError: null,
                    file: false,
                    updatedAt: at.toISOString(),
                })),
            ) as unknown as ComponentProps<typeof AdministratorKnowledge>["sources"]
        }
        sort="title:asc"
        ministries={[]}
    />
);

type Case = {
    name: string;
    screen: (...names: string[]) => ReactElement;
    /** The button of the row of "Beta" that opens the dialog, and the item of its menu */
    button: { name: string };
    item?: string;
    title: string;
};

const cases: Case[] = [
    { name: "Users", screen: users, button: { name: "Actions for Beta" }, item: "Deactivate", title: "Users" },
    { name: "webhooks", screen: webhooks, button: { name: "Actions for https://Beta" }, item: "Delete", title: "Webhooks" },
    { name: "Knowledge categories", screen: knowledge, button: { name: "Edit Beta" }, title: "Categories" },
    { name: "Knowledge sources", screen: knowledge, button: { name: "Delete Beta source" }, title: "Sources" },
    { name: "a Ministry's Positions", screen: positions, button: { name: "Edit Position Beta" }, title: "Positions" },
];

const anyDialog = () => screen.queryByRole("dialog") ?? screen.queryByRole("alertdialog");

describe.each(cases)("$name", ({ screen: ui, button, item, title }) => {
    const find = () => screen.getByRole("button", { name: button.name });

    async function open() {
        const user = userEvent.setup();
        const { rerender } = render(app(ui("Alfa", "Beta", "Gama")));
        const opener = find();
        await user.click(opener);
        if (item) await user.click(await screen.findByRole("menuitem", { name: item }));
        await waitFor(() => expect(anyDialog()).toContainElement(document.activeElement as HTMLElement));
        return { user, opener, refresh: (...names: string[]) => rerender(app(ui(...names))) };
    }

    it("closing the dialog of a row leaves the focus on the button that opened it, through a refresh too", async () => {
        const { user, opener, refresh } = await open();
        await user.keyboard("{Escape}");
        await waitFor(() => expect(anyDialog()).not.toBeInTheDocument());
        await waitFor(() => expect(opener).toHaveFocus());

        // What an act in the row does: the page comes again from the server
        refresh("Alfa", "Beta", "Gama");
        expect(opener).toHaveFocus();
        // A row that came before it leaves it with the same record
        refresh("Beta", "Gama");
        expect(find()).toBe(opener);
        expect(opener).toHaveFocus();
    });

    it("the row gone while its dialog was open, the focus goes to the title of the section", async () => {
        const { user, refresh } = await open();
        refresh("Alfa", "Gama");
        if (anyDialog()) await user.keyboard("{Escape}");
        await waitFor(() => expect(screen.getByRole("heading", { name: title })).toHaveFocus());
        expect(anyDialog()).not.toBeInTheDocument();
    });

    it("the row gone after its dialog closed, the focus goes to the title of the section", async () => {
        const { user, opener, refresh } = await open();
        await user.keyboard("{Escape}");
        await waitFor(() => expect(opener).toHaveFocus());
        refresh("Alfa", "Gama");
        await waitFor(() => expect(screen.getByRole("heading", { name: title })).toHaveFocus());
    });
});

it("a row that goes away takes no focus from the rest of the page", async () => {
    const user = userEvent.setup();
    const page = (...names: string[]) =>
        app(
            <>
                <input aria-label={messages.People.search} />
                {users(...names)}
            </>,
        );
    const { rerender } = render(page("Alfa", "Beta"));
    screen.getByRole("button", { name: "Actions for Beta" }).focus();
    await user.click(screen.getByLabelText("Search people"));
    rerender(page("Alfa"));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(screen.getByLabelText("Search people")).toHaveFocus();
});

it("deleting a webhook moves the focus to the title, not to the next row", async () => {
    const user = userEvent.setup();
    const { rerender } = render(app(webhooks("Alfa", "Beta", "Gama")));
    vi.mocked(deleteWebhookAction).mockImplementation(async () => {
        rerender(app(webhooks("Alfa", "Gama")));
        return { ok: true, data: undefined };
    });
    await user.click(screen.getByRole("button", { name: "Actions for https://Beta" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Webhooks" })).toHaveFocus());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

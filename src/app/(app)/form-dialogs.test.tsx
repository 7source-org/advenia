import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import {
    addFromMinistryCatalogAction,
    addMinistryPersonAction,
    createMinistryAction,
    searchPeopleCandidatesAction,
    updateMinistryPersonPositionsAction,
} from "./[church]/ministries/actions";
import { AddFromCatalogDialog } from "./[church]/ministries/add-from-catalog-dialog";
import { CreateMinistryDialog } from "./[church]/ministries/create-ministry-dialog";
import { PersonPickerDialog } from "./[church]/ministries/[ministryId]/person-picker-dialog";
import { savePositionAction } from "./[church]/ministries/[ministryId]/position-actions";
import { PositionDialog } from "./[church]/ministries/[ministryId]/position-dialog";
import { ServingList } from "./[church]/ministries/[ministryId]/serving-list";
import { PrivacySetupCard } from "./[church]/privacy-setup-card";
import { updateDataProtectionContactAction } from "./[church]/settings/actions";
import { createWebhookAction } from "./[church]/webhooks/actions";
import { CreateWebhookDialog } from "./[church]/webhooks/create-webhook-dialog";
import { createApiKeyAction } from "./api-keys/actions";
import { CreateApiKeyDialog } from "./api-keys/create-api-key-dialog";
import { createChurchAction, listCountriesAction } from "./churches/actions";
import { CreateChurchDialog } from "./churches/create-church-dialog";
import { requestEmailChangeAction } from "./settings/actions";
import { EmailChangeDialog } from "./settings/email-change-dialog";
import { TwoFactorCard } from "./settings/two-factor-card";
import { inviteUserAction } from "./users/actions";
import { InviteUserDialog } from "./users/invite-user-dialog";
// Loaded on demand: here beforehand, so that no test waits for them to compile
import "./[church]/ministries/[ministryId]/person-picker-form";
import "./[church]/ministries/[ministryId]/person-positions-form";
import "./[church]/ministries/[ministryId]/position-form";
import "./[church]/ministries/add-from-catalog-form";
import "./[church]/ministries/create-ministry-form";
import "./[church]/data-protection-contact-form";
import "./[church]/webhooks/create-webhook-form";
import "./api-keys/create-api-key-form";
import "./churches/create-church-form";
import "./churches/import-church-form";
import "./users/invite-user-form";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
    usePathname: () => "/central",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("./[church]/ministries/actions", () => ({
    addFromMinistryCatalogAction: vi.fn(),
    addMinistryPersonAction: vi.fn(),
    createMinistryAction: vi.fn(),
    nameMinistryLeaderAction: vi.fn(),
    removeMinistryPersonAction: vi.fn(),
    searchLeaderCandidatesAction: vi.fn(),
    searchPeopleCandidatesAction: vi.fn(),
    updateMinistryPersonPositionsAction: vi.fn(),
}));
vi.mock("./[church]/ministries/[ministryId]/position-actions", () => ({ savePositionAction: vi.fn() }));
vi.mock("./[church]/settings/actions", () => ({ updateDataProtectionContactAction: vi.fn() }));
vi.mock("./[church]/webhooks/actions", () => ({ createWebhookAction: vi.fn() }));
vi.mock("./api-keys/actions", () => ({ createApiKeyAction: vi.fn() }));
vi.mock("./churches/actions", () => ({ createChurchAction: vi.fn(), startChurchImportAction: vi.fn(), listCountriesAction: vi.fn() }));
vi.mock("./settings/actions", () => ({ requestEmailChangeAction: vi.fn() }));
vi.mock("./users/actions", () => ({ inviteUserAction: vi.fn() }));

/** Better Auth's own client reads the answer: only the network is replaced, before the client is created and keeps it. */
const network = vi.hoisted(() => {
    const fetch = vi.fn<(...sent: unknown[]) => Promise<Response>>();
    vi.stubGlobal("fetch", fetch);
    return fetch;
});
afterAll(() => vi.unstubAllGlobals());

// By label and by text: by role, each search works out the names of the whole dialog, which takes seconds in the longer ones.
// The roles are tested in form-dialog.test.tsx and in a browser.
const content = () => document.querySelector<HTMLElement>("[data-slot=dialog-content]");
/** A button of the dialog, never one of the tab that is hidden */
const inDialog = (name: string) => within(content()!).findByText(name, { selector: "button", ignore: "[hidden] *" });
const answer = async (user: UserEvent, name: "Keep editing" | "Discard") =>
    user.click(await screen.findByText(name, { selector: "[data-slot=alert-dialog-content] button" }));
const box = (name: string) => screen.findByLabelText(name);
const esc = (user: UserEvent) => user.keyboard("{Escape}");
const press = (name: string) => (user: UserEvent) => user.click(screen.getByRole("button", { name }));
const write = (field: string, text: string) => async (user: UserEvent) => {
    const typed = await box(field);
    await user.clear(typed);
    await user.paste(text);
};
const tick = (role: "checkbox" | "radio", name: string | RegExp) => async (user: UserEvent) =>
    user.click(await within(screen.getByRole("dialog")).findByRole(role, { name }));

type Case = {
    render: ReactElement;
    open: (user: UserEvent) => Promise<void>;
    /** Changes one thing */
    change: (user: UserEvent) => Promise<void>;
    /** Closes it; Esc by default */
    leave?: (user: UserEvent) => Promise<void>;
    /** Whether the change is on the screen */
    changed: () => boolean;
    /** Takes the same change back, by hand; none for what has no way back */
    undo?: (user: UserEvent) => Promise<void>;
    /** What else it needs to be saved */
    fill?: (user: UserEvent) => Promise<void>;
    save: string;
    action: { mockReturnValueOnce: (answer: Promise<never>) => unknown };
};

const valueOf = (field: string) => (screen.getByLabelText(field) as HTMLInputElement).value;
const checked = (role: "checkbox" | "radio", name: string | RegExp) => screen.getByRole(role, { name }).getAttribute("aria-checked");
const piano = { id: "piano", name: "Piano" };
const voice = { id: "voice", name: "Voice" };
const catalog = [
    { key: "music", name: "Music", icon: "music", color: "violet" },
    { key: "welcome", name: "Welcome", icon: "door-open", color: "amber" },
] as never;

const written = (field: string, text: string, before = "") => ({
    change: write(field, text),
    changed: () => valueOf(field) === text,
    undo: async (user: UserEvent) => {
        await user.clear(await box(field));
        if (before) await user.paste(before);
    },
});

const dialogs: Record<string, Case> = {
    "invite user": {
        render: <InviteUserDialog />,
        open: press("Invite user"),
        ...written("Name", "Ana"),
        fill: write("Email", "ana@example.com"),
        save: "Send invite",
        action: vi.mocked(inviteUserAction),
    },
    "API key": {
        render: <CreateApiKeyDialog />,
        open: press("New API key"),
        ...written("Name", "Sync"),
        save: "Create key",
        action: vi.mocked(createApiKeyAction),
    },
    webhook: {
        render: <CreateWebhookDialog churchId="c1" />,
        open: press("New endpoint"),
        ...written("URL", "https://example.com/hook"),
        fill: tick("checkbox", /settings or address changed/),
        save: "Create endpoint",
        action: vi.mocked(createWebhookAction),
    },
    "new Church": {
        render: (
            <CreateChurchDialog
                label="Create Church"
                {...{ detectedTimeZone: null, appUrl: "https://a.org", importMaxSizeMb: 10 }}
                ministryCatalog={{ en: catalog, "pt-BR": catalog, "es-419": catalog }}
            />
        ),
        open: press("Create Church"),
        ...written("Name", "Central"),
        fill: async (user) => {
            await write("Administrator’s e-mail", "ana@example.com")(user);
            await write("Administrator’s name", "Ana")(user);
            await user.click(await screen.findByRole("combobox", { name: "Country" }));
            await user.click(await screen.findByRole("option", { name: "Brazil" }));
        },
        save: "Create Church",
        action: vi.mocked(createChurchAction),
    },
    "e-mail change": {
        render: <EmailChangeDialog email="ana@example.com" error={null} />,
        open: press("Change"),
        ...written("New e-mail", "new@example.com"),
        save: "Send link",
        action: vi.mocked(requestEmailChangeAction),
    },
    "two-factor": {
        render: <TwoFactorCard enabled />,
        open: press("Turn off"),
        change: async (user) => user.type(await within(screen.getByRole("dialog")).findByLabelText("Current password"), "secret"),
        changed: () => (screen.getByLabelText("Current password") as HTMLInputElement).value === "secret",
        undo: async (user) => user.clear(screen.getByLabelText("Current password")),
        save: "Continue",
        action: network,
    },
    "new Ministry": {
        render: <CreateMinistryDialog churchId="c1" suggestedColor="violet" label="New Ministry" />,
        open: press("New Ministry"),
        ...written("Name", "Choir"),
        save: "Create Ministry",
        action: vi.mocked(createMinistryAction),
    },
    "Ministry catalog": {
        render: <AddFromCatalogDialog churchId="c1" available={catalog} />,
        open: press("Add from catalog"),
        change: tick("checkbox", "Welcome"),
        changed: () => checked("checkbox", "Welcome") === "true",
        undo: tick("checkbox", "Welcome"),
        save: "Add Ministries",
        action: vi.mocked(addFromMinistryCatalogAction),
    },
    "person picker": {
        render: <PersonPickerDialog kind="person" churchId="c1" ministryId="m1" ministryName="Music" />,
        open: press("Add person"),
        change: async (user) => {
            await user.click(await screen.findByRole("combobox", { name: "Person" }));
            await user.click(await screen.findByRole("option", { name: /Ana Lima/ }));
        },
        // On a chosen person Esc clears the choice first, as in every combobox
        leave: press("Close"),
        changed: () => (screen.getByRole("combobox", { name: "Person" }) as HTMLInputElement).value === "Ana Lima",
        save: "Add person",
        action: vi.mocked(addMinistryPersonAction),
    },
    "a person's Positions": {
        render: (
            <ServingList
                {...{ churchId: "c1", ministryId: "m1", ministryName: "Music", titleId: "t", emptyMessage: "Nobody", canManage: true }}
                pagination={{ page: 1, pageSize: 20, total: 1 }}
                positions={[piano, voice]}
                rows={[
                    {
                        ...{ id: "ana", name: "Ana", photo: null, minor: false, self: false, active: true, phone: null, email: null },
                        ...{ allPositions: false, positions: [piano, voice], withoutPosition: false, version: "v1" },
                    },
                ]}
            />
        ),
        open: press("Edit Positions for Ana"),
        change: tick("checkbox", "Piano"),
        changed: () => checked("checkbox", "Piano") === "false",
        undo: tick("checkbox", "Piano"),
        save: "Save Positions",
        action: vi.mocked(updateMinistryPersonPositionsAction),
    },
    "new Position": {
        render: <PositionDialog churchId="c1" ministryId="m1" />,
        open: press("New Position"),
        ...written("Name", "Piano"),
        save: "Create Position",
        action: vi.mocked(savePositionAction),
    },
    "Position edit": {
        render: <PositionDialog churchId="c1" ministryId="m1" current={{ ...piano, defaultCoverage: 2, version: "v1" }} />,
        open: press("Edit Position Piano"),
        ...written("Name", "Organ", "Piano"),
        save: "Save changes",
        action: vi.mocked(savePositionAction),
    },
    "Data protection contact": {
        render: (
            <PrivacySetupCard
                church={{ id: "c1", name: "Central", country: "BR", version: "2028-01-01T10:00:00.000Z" }}
                contact={{ name: "Desk", email: "desk@example.com", phone: null }}
                noticeHref="/central/privacy-notice"
                administrator={{ name: "Ana", email: "ana@example.com" }}
            />
        ),
        open: press("Change contact"),
        ...written("Name or role", "Office", "Desk"),
        save: "Save contact",
        action: vi.mocked(updateDataProtectionContactAction),
    },
};

const question = () => screen.queryByText("Discard the changes?");
const gone = () => waitFor(() => expect(content()).not.toBeInTheDocument());

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(listCountriesAction).mockResolvedValue({
        ok: true,
        data: [{ code: "BR", name: "Brazil", timeZones: ["America/Sao_Paulo"] }],
    });
    vi.mocked(searchPeopleCandidatesAction).mockResolvedValue({
        ok: true,
        data: [{ id: "ana", name: "Ana Lima", photo: null, minor: false }],
    });
});

describe.each(Object.entries(dialogs))("the %s dialog", (_, dialog) => {
    it("asks before discarding what changed, and opens clean after it", async () => {
        const user = userEvent.setup();
        renderWithIntl(dialog.render);
        await dialog.open(user);
        await dialog.change(user);
        await (dialog.leave ?? esc)(user);
        await answer(user, "Keep editing");
        await waitFor(() => expect(question()).not.toBeInTheDocument());
        expect(dialog.changed()).toBe(true);

        await user.click(await inDialog("Cancel"));
        await answer(user, "Discard");
        await gone();
        await dialog.open(user);
        await inDialog(dialog.save);
        expect(dialog.changed()).toBe(false);
    });

    it.runIf(dialog.undo)("closes at once when what changed was taken back", async () => {
        const user = userEvent.setup();
        renderWithIntl(dialog.render);
        await dialog.open(user);
        await dialog.change(user);
        await dialog.undo!(user);
        await user.keyboard("{Escape}");
        await gone();
        expect(question()).not.toBeInTheDocument();
    });

    it("cannot be closed while it saves", async () => {
        const user = userEvent.setup();
        renderWithIntl(dialog.render);
        await dialog.open(user);
        await dialog.change(user);
        await dialog.fill?.(user);
        dialog.action.mockReturnValueOnce(new Promise<never>(() => {}));
        await user.click(await inDialog(dialog.save));
        await waitFor(() => expect(dialog.action).toHaveBeenCalledOnce());
        await user.keyboard("{Escape}");
        await user.click(screen.getByRole("button", { name: "Close" }));
        expect(question()).not.toBeInTheDocument();
        expect(dialog.changed()).toBe(true);
    });
});

/** What a success leaves on the screen until it is closed */
const after: Record<string, [button: string, shown: string | null]> = {
    "invite user": ["Send invite", null],
    "API key": ["Create key", "Copy your API key"],
    webhook: ["Create endpoint", "Endpoint created"],
    "e-mail change": ["Send link", "Check your inbox"],
    "new Ministry": ["Create Ministry", null],
};

it.each(Object.entries(after))("the %s dialog opens clean after a success", async (name, [button, shown]) => {
    const dialog = dialogs[name]!;
    const user = userEvent.setup();
    renderWithIntl(dialog.render);
    await dialog.open(user);
    await dialog.change(user);
    await dialog.fill?.(user);
    dialog.action.mockReturnValueOnce(Promise.resolve({ ok: true, data: { key: "adv_1", secret: "whsec_1" } } as never));
    await user.click(await inDialog(button));
    if (shown) await user.click(within(await screen.findByRole("dialog", { name: shown })).getByRole("button", { name: "Done" }));
    await gone();
    expect(question()).not.toBeInTheDocument();
    await dialog.open(user);
    await inDialog(button);
    expect(dialog.changed()).toBe(false);
});

describe("the new Church dialog's two tabs", () => {
    const uploads: { finish: () => void; abort: ReturnType<typeof vi.fn> }[] = [];
    /** An upload that finishes when the test says so */
    class PendingXhr {
        status = 201;
        response = { id: "up-1", fileName: "central.advenia", contentType: "application/octet-stream", size: 5 };
        upload = { onprogress: null };
        onload: (() => void) | null = null;
        onabort: (() => void) | null = null;
        abort = vi.fn(() => this.onabort?.());
        open() {}
        setRequestHeader() {}
        send() {
            uploads.push({ finish: () => this.onload?.(), abort: this.abort });
        }
    }
    beforeEach(() => {
        uploads.length = 0;
        vi.stubGlobal("XMLHttpRequest", PendingXhr);
    });

    const tab = (user: UserEvent, name: string) => user.click(screen.getByRole("tab", { name }));
    async function openImport() {
        const user = userEvent.setup();
        renderWithIntl(dialogs["new Church"]!.render);
        await user.click(screen.getByRole("button", { name: "Create Church" }));
        await write("Name", "Central")(user);
        await tab(user, "Import from another Instance");
        await user.upload(await screen.findByLabelText("Choose file"), new File(["x"], "central.advenia"));
        return user;
    }

    it("keep the typed Church and the uploaded file, and lose both only after asking", async () => {
        const user = await openImport();
        await act(async () => uploads[0]!.finish());
        expect(screen.getByText("central.advenia was uploaded")).toBeVisible();
        await tab(user, "From scratch");
        expect(valueOf("Name")).toBe("Central");
        await user.clear(await box("Name"));
        await tab(user, "Import from another Instance");
        expect(screen.getByText("central.advenia was uploaded")).toBeVisible();

        // The file alone is something to lose, seen from either tab
        await tab(user, "From scratch");
        await user.keyboard("{Escape}");
        await answer(user, "Discard");
        await gone();

        await user.click(screen.getByRole("button", { name: "Create Church" }));
        expect(screen.getByRole("tab", { name: "From scratch" })).toHaveAttribute("aria-selected", "true");
        await tab(user, "Import from another Instance");
        expect(await screen.findByRole("button", { name: "Choose file" })).toBeEnabled();
        expect(screen.queryByText("central.advenia was uploaded")).not.toBeInTheDocument();
    });

    it("ask while a file is on its way, and Discard stops it", async () => {
        const user = await openImport();
        await user.keyboard("{Escape}");
        await answer(user, "Keep editing");
        expect(uploads[0]!.abort).not.toHaveBeenCalled();
        await user.keyboard("{Escape}");
        await answer(user, "Discard");
        await gone();
        await waitFor(() => expect(uploads[0]!.abort).toHaveBeenCalledOnce());
    });
});

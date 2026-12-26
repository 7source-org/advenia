import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ChurchConfirmationDeadlineSettings } from "./church-confirmation-deadline-settings";
import { ChurchPrivacySettings } from "./church-privacy-settings";
import { ChurchReminderSettings } from "./church-reminder-settings";
import { ChurchSettingsForm } from "./church-settings-form";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("../../churches/actions", () => ({ listCountriesAction: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** The Church as the server keeps it: a save over another version than its own is refused. */
const start = {
    name: "Central",
    country: "KE",
    timeZone: "Africa/Nairobi",
    defaultLanguage: "en" as const,
    confirmationDeadlineDays: null as number | null,
    reminderDays: [7, 1],
    dataProtectionContact: null as { name: string; email: string; phone: string | null } | null,
    requireConsent: false,
    retentionMonths: 24 as const,
};
const server = vi.hoisted(() => ({ version: 0, church: {} as Record<string, unknown>, answer: Promise.resolve() }));
const versionNow = () => new Date(Date.UTC(2028, 0, 1, 10, server.version)).toISOString();
const someoneElse = (change: object) => {
    server.version += 1;
    Object.assign(server.church, change);
};
vi.mock("./actions", () => {
    /** An action that saves one field of the Church and answers with it as `kept`. The page it brings back arrives, or is late. */
    const saves =
        (field: string | null, kept: string, page: "arrives" | "late" = "late") =>
        async (_id: string, value: unknown, version: string) => {
            if (version !== versionNow()) return { ok: false, code: "STALE_RESOURCE", error: "Stale" };
            someoneElse(field ? { [field]: value } : (value as object));
            await server.answer;
            if (page === "arrives") readPage();
            return { ok: true, data: field ? { [kept]: value, version: versionNow() } : { ...(value as object), version: versionNow() } };
        };
    return {
        updateChurchSettingsAction: saves(null, "", "arrives"),
        updateConfirmationDeadlineAction: saves("confirmationDeadlineDays", "days"),
        updateReminderDaysAction: saves("reminderDays", "days"),
        updateDataProtectionContactAction: saves("dataProtectionContact", "contact"),
        updateRequireConsentAction: saves("requireConsent", "requireConsent", "arrives"),
        updateRetentionAction: saves("retentionMonths", "months"),
        previewRetentionAction: async () => ({ ok: true, data: { count: 0, removalDate: null } }),
        previewConsentRecipientsAction: vi.fn(),
        requestConsentInBulkAction: vi.fn(),
    };
});

const read = () => ({ church: { ...server.church } as typeof start, version: versionNow() });
let readPage: () => void;
function SettingsPage() {
    const [{ church, version }, setPage] = useState(read);
    useEffect(() => {
        readPage = () => setPage(read());
    });
    const card = { churchId: "c1", version };
    return (
        <>
            <ChurchSettingsForm church={{ ...church, id: "c1", slug: "central", countryName: "Kenya", version }} detectedTimeZone={null} />
            <ChurchConfirmationDeadlineSettings {...card} initial={church.confirmationDeadlineDays} />
            <ChurchReminderSettings {...card} initial={church.reminderDays} />
            <ChurchPrivacySettings
                {...card}
                country="KE"
                contact={church.dataProtectionContact}
                requireConsent={church.requireConsent}
                retentionMonths={church.retentionMonths}
            />
        </>
    );
}

const field = (name: string) => screen.getByLabelText(name);
const reminder = (number: number) => field(`Reminder ${number} (days before)`);
async function show() {
    const user = userEvent.setup();
    renderWithIntl(<SettingsPage />);
    return {
        user,
        press: (name: string) => user.click(screen.getByRole("button", { name })),
        write: async (control: HTMLElement, text: string) => {
            await user.clear(control);
            await user.type(control, text);
        },
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    server.version = 0;
    server.answer = Promise.resolve();
    server.church = structuredClone(start);
});

it("keeps every card being filled in while another is saved, and saves them all in turn", async () => {
    const { user, press, write } = await show();
    await user.click(screen.getByRole("checkbox", { name: /Set a confirmation deadline/ }));
    await write(field("Days before the Service"), "5");
    await write(reminder(1), "10");
    await write(field("Name or role"), "Secretary");
    await write(field("E-mail"), "secretary@example.org");
    await write(field("Name"), "Central Hill");

    await user.click(screen.getByRole("checkbox", { name: "Require consent" }));
    expect(server.church.requireConsent).toBe(false);
    await press("Save consent setting");
    await waitFor(() => expect(server.church.requireConsent).toBe(true));
    expect(field("Days before the Service")).toHaveValue(5);

    await press("Save settings");
    await waitFor(() => expect(server.church.name).toBe("Central Hill"));
    await press("Save deadline");
    await waitFor(() => expect(server.church.confirmationDeadlineDays).toBe(5));
    // The page has not read that save yet: the next one goes over the version it left
    await press("Save reminders");

    await waitFor(() => expect(server.church.reminderDays).toEqual([10, 1]));
    await press("Save contact");
    await waitFor(() => expect(server.church.dataProtectionContact).toMatchObject({ name: "Secretary" }));
    act(() => readPage());

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(field("Name")).toHaveValue("Central Hill");
    expect(field("Days before the Service")).toHaveValue(5);
    expect(reminder(1)).toHaveValue(10);
    expect(field("Name or role")).toHaveValue("Secretary");
    expect(screen.getByRole("checkbox", { name: "Require consent" })).toBeChecked();
});

it("shows what someone else changed in the untouched cards and keeps the edited one", async () => {
    const { user, write } = await show();
    await user.click(screen.getByRole("checkbox", { name: /Set a confirmation deadline/ }));
    await write(field("Days before the Service"), "5");
    someoneElse({ name: "Renamed", reminderDays: [3], retentionMonths: null });
    act(() => readPage());

    expect(field("Name")).toHaveValue("Renamed");
    expect(reminder(1)).toHaveValue(3);
    expect(reminder(2)).toHaveValue(null);
    expect(screen.getByRole("combobox", { name: "Retention period" })).toHaveTextContent("Never");
    expect(field("Days before the Service")).toHaveValue(5);
    await user.click(screen.getByRole("button", { name: "Save deadline" }));
    await waitFor(() => expect(server.church.confirmationDeadlineDays).toBe(5));
});

it("does not save over what someone else wrote in the same field, and loads theirs only after asking", async () => {
    const { user, press, write } = await show();
    await write(reminder(1), "10");
    someoneElse({ reminderDays: [3] });
    act(() => readPage());
    expect(reminder(1)).toHaveValue(10);

    await press("Save reminders");
    const refusal = await screen.findByRole("alert");
    expect(server.church.reminderDays).toEqual([3]);
    await user.click(within(refusal).getByRole("button", { name: "Load the current version" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(reminder(1)).toHaveValue(3));
    expect(reminder(1)).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("keeps a day typed while the days before it are being saved", async () => {
    const { user, press, write } = await show();
    let answer = () => {};
    server.answer = new Promise((resolve) => (answer = resolve));
    await write(reminder(1), "10");
    await press("Save reminders");
    await waitFor(() => expect(server.church.reminderDays).toEqual([10, 1]));
    await user.type(reminder(3), "4");
    answer();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save reminders" })).not.toHaveAttribute("aria-busy"));
    expect(reminder(3)).toHaveValue(4);
    await press("Save reminders");
    await waitFor(() => expect(server.church.reminderDays).toEqual([10, 1, 4]));
});

it("asks about a shorter retention period for the one shown, and saves it", async () => {
    const { user, press } = await show();
    const period = screen.getByRole("combobox", { name: "Retention period" });
    const choose = async (name: string) => {
        await user.click(period);
        await user.click(await screen.findByRole("option", { name }));
    };
    await choose("12 months");
    await press("Preview removal");
    expect(await screen.findByRole("status")).toHaveTextContent("No inactive people");
    await choose("Never");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await press("Save retention period");
    await waitFor(() => expect(server.church.retentionMonths).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: /retention period/ })).toBeInTheDocument());
});

it("keeps every Save button enabled and confirms without sending when nothing changed", async () => {
    const { press } = await show();
    for (const label of ["Save settings", "Save deadline", "Save reminders", "Save retention period", "Save consent setting"]) {
        const button = screen.getByRole("button", { name: label });
        expect(button).toBeEnabled();
        await press(label);
    }
    expect(server.version).toBe(0);
    expect(toast.success).toHaveBeenCalledTimes(5);
    expect(toast.success).toHaveBeenCalledWith("No changes to save");
});

it("focuses the invalid reminder day and deadline day on submit", async () => {
    const { user, press, write } = await show();
    await write(reminder(2), "99");
    await press("Save reminders");
    await waitFor(() => expect(reminder(2)).toHaveFocus());

    await user.click(screen.getByRole("checkbox", { name: /Set a confirmation deadline/ }));
    await write(field("Days before the Service"), "999");
    await press("Save deadline");
    await waitFor(() => expect(field("Days before the Service")).toHaveFocus());
});

import { screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactElement } from "react";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { Unavailability } from "@/features/unavailability/schemas";
import { updateMyUnavailabilityAction } from "../settings/actions";
import { UnavailabilityCard } from "../settings/unavailability-card";
import { updateMinistryAction } from "./ministries/actions";
import { MinistryCardActions } from "./ministries/ministry-card-actions";
import { updatePersonAction } from "./people/actions";
import { EditPersonDialog } from "./people/person-form-dialog";
import type { PersonView } from "./people/person-view";
import { pauseServiceSeriesAction, resumeServiceSeriesAction, updateServiceAction, updateServiceSeriesAction } from "./services/actions";
import { EditServiceDialog } from "./services/service-dialog";
import { EditServiceSeriesDialog } from "./services/service-series-dialog";
import { PauseServiceSeriesDialog, ResumeServiceSeriesDialog } from "./services/service-series-pause-dialog";
// Loaded on demand: here beforehand, so that no test waits for them to compile
import "./people/edit-person-form";
import "./services/edit-service-form";
import "./services/edit-service-series-form";
import "./services/pause-service-series-form";
import "./services/resume-service-series-form";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh }),
    usePathname: () => "/central/people",
    useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../settings/actions", () => ({
    createMyUnavailabilityAction: vi.fn(),
    deleteMyUnavailabilityAction: vi.fn(),
    updateMyUnavailabilityAction: vi.fn(),
}));
vi.mock("./schedules/actions", () => ({ respondToAssignmentAction: vi.fn() }));
vi.mock("./ministries/actions", () => ({ deleteMinistryAction: vi.fn(), updateMinistryAction: vi.fn() }));
vi.mock("./people/actions", () => ({ registerPersonAction: vi.fn(), updatePersonAction: vi.fn() }));
vi.mock("./services/actions", () => ({
    createServiceAction: vi.fn(),
    updateServiceAction: vi.fn(),
    createServiceSeriesAction: vi.fn(),
    updateServiceSeriesAction: vi.fn(),
    pauseServiceSeriesAction: vi.fn(),
    resumeServiceSeriesAction: vi.fn(),
}));

const OPENED = "2028-01-01T10:00:00.000Z";
const NEWER = "2028-01-01T10:05:00.000Z";
const hours = { startTime: "09:00", endTime: "11:00", endsNextDay: false };

/** A dialog over a record whose `value` someone else changes: from `before` (version OPENED) to `after` (NEWER). */
type EditDialog = {
    render: (value: string, version: string) => ReactElement;
    before: string;
    after: string;
    typed: string;
    field: string;
    open: (user: UserEvent) => Promise<void>;
    save: string;
    action: ReturnType<typeof vi.fn>;
    /** Built on `FormDialog`, which asks before discarding */
    asks?: boolean;
};

const press = (name: string) => (user: UserEvent) => user.click(screen.getByRole("button", { name }));
const names = { before: "Music", after: "Praise", typed: "Choir", field: "Name", save: "Save changes" };

const dialogs: Record<string, EditDialog> = {
    Ministry: {
        ...names,
        render: (name, updatedAt) => (
            <MinistryCardActions
                churchId="c1"
                churchSlug="central"
                ministry={{ id: "m1", name, description: null, icon: "music", color: "violet", updatedAt }}
            />
        ),
        open: async (user) => {
            await user.click(screen.getByRole("button", { name: /^Actions for/ }));
            await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
        },
        action: vi.mocked(updateMinistryAction),
    },
    Person: {
        ...names,
        field: "Full name",
        save: "Save",
        render: (name, updatedAt) => (
            <EditPersonDialog
                churchId="c1"
                country="BR"
                peoplePath="/central/people"
                canWriteNotes
                person={{ id: "p1", name, email: "davi@example.com", minor: false, guest: false, hasLogin: false, updatedAt } as PersonView}
            />
        ),
        open: press("Edit"),
        action: vi.mocked(updatePersonAction),
        asks: true,
    },
    Service: {
        ...names,
        render: (name, version) => (
            <EditServiceDialog
                churchId="c1"
                href="/central/services"
                month="2028-11"
                timeZone="UTC"
                availableMinistries={[]}
                service={{ ...hours, id: "s1", name, version, seriesId: null, localDate: "2028-11-04", ministries: [] }}
            />
        ),
        open: press("Edit"),
        action: vi.mocked(updateServiceAction),
        asks: true,
    },
    series: {
        ...names,
        render: (name, version) => (
            <EditServiceSeriesDialog
                churchId="c1"
                timeZone="UTC"
                today="2028-11-01"
                weekdays={[{ value: 6, label: "Saturday" }]}
                availableMinistries={[]}
                series={{
                    id: "s1",
                    name,
                    version,
                    effectiveStartDate: "2028-01-01",
                    patterns: [{ ...hours, name, weekday: 6, effectiveDate: "2028-01-01", ministries: [] }],
                }}
            />
        ),
        open: press("Edit"),
        action: vi.mocked(updateServiceSeriesAction),
        asks: true,
    },
    pause: {
        render: (effectiveStartDate, version) => (
            <PauseServiceSeriesDialog
                churchId="c1"
                today="2028-11-01"
                series={{ id: "s1", name: "Worship", effectiveStartDate, version }}
            />
        ),
        before: "2028-12-01",
        after: "2028-12-08",
        typed: "2029-01-05",
        field: "Pause date",
        open: press("Pause"),
        save: "Pause series",
        action: vi.mocked(pauseServiceSeriesAction),
        asks: true,
    },
    resume: {
        render: (resumesOn, version) => (
            <ResumeServiceSeriesDialog
                churchId="c1"
                today="2028-11-01"
                series={{ id: "s1", name: "Worship", pausedFrom: "2028-11-01", resumesOn, version }}
            />
        ),
        before: "2028-12-01",
        after: "2028-12-08",
        typed: "2029-01-05",
        field: "Restart date",
        open: press("Resume"),
        save: "Resume series",
        action: vi.mocked(resumeServiceSeriesAction),
        asks: true,
    },
    Unavailability: {
        render: (reason, version) => (
            <UnavailabilityCard
                churches={["Central"]}
                unavailabilities={[
                    {
                        id: "u1",
                        scope: "own",
                        church: null,
                        kind: "dates",
                        startDate: "2028-12-01",
                        endDate: null,
                        weekday: null,
                        startTime: null,
                        endTime: null,
                        reason,
                        editable: true,
                        createdAt: new Date(OPENED),
                        updatedAt: new Date(version),
                    } satisfies Unavailability,
                ]}
            />
        ),
        before: "Travelling",
        after: "Working",
        typed: "Personal reason",
        field: "Reason (optional)",
        open: async (user) => user.click(screen.getByRole("button", { name: /^Edit / })),
        save: "Save",
        action: vi.mocked(updateMyUnavailabilityAction),
        asks: true,
    },
};

// sonner keeps its toasts between renders
afterEach(() => void toast.dismiss());

describe.each(Object.entries(dialogs))("the %s dialog", (_, dialog) => {
    const field = async () => within(await screen.findByRole("dialog")).findByLabelText(dialog.field);
    const save = async (user: UserEvent) => {
        await user.click(screen.getByRole("button", { name: dialog.save }));
        await waitFor(() => expect(dialog.action).toHaveBeenCalledOnce());
        return dialog.action.mock.calls[0]!;
    };

    beforeEach(() => {
        refresh.mockReset();
        dialog.action.mockReset();
        dialog.action.mockResolvedValue({ ok: false, code: "STALE_RESOURCE", error: "Changed by someone else" });
    });

    it("sends the version it opened with, even after the page reads a newer one", async () => {
        const user = userEvent.setup();
        const { rerender } = renderWithIntl(dialog.render(dialog.before, OPENED));
        await dialog.open(user);
        expect(await field()).toHaveValue(dialog.before);

        rerender(dialog.render(dialog.after, NEWER));
        expect(await field()).toHaveValue(dialog.before);
        await user.clear(await field());
        await user.type(await field(), dialog.typed);

        expect((await save(user)).at(-1)).toBe(OPENED);
        expect(await field()).toHaveValue(dialog.typed);
    });

    it("keeps what was typed when the connection is lost, and sends nothing again by itself", async () => {
        dialog.action.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        const user = userEvent.setup();
        renderWithIntl(
            <>
                {dialog.render(dialog.before, OPENED)}
                <Toaster />
            </>,
        );
        await dialog.open(user);
        await user.clear(await field());
        await user.type(await field(), dialog.typed);
        await save(user);

        expect(await screen.findByText("No connection. Try again.")).toBeInTheDocument();
        expect(await field()).toHaveValue(dialog.typed);
        expect(dialog.action).toHaveBeenCalledOnce();
    });

    it("shows and sends the record as the page has it when it opens", async () => {
        const user = userEvent.setup();
        const { rerender } = renderWithIntl(dialog.render(dialog.before, OPENED));
        rerender(dialog.render(dialog.after, NEWER));
        await dialog.open(user);
        expect(await field()).toHaveValue(dialog.after);

        await user.clear(await field());
        await user.type(await field(), dialog.typed);
        expect((await save(user)).at(-1)).toBe(NEWER);
    });

    it("opens again with the record as it is now, not with what was typed", async () => {
        const user = userEvent.setup();
        const { rerender } = renderWithIntl(dialog.render(dialog.before, OPENED));
        await dialog.open(user);
        await user.clear(await field());
        await user.type(await field(), dialog.typed);
        await user.keyboard("{Escape}");
        if (dialog.asks) await user.click(await screen.findByRole("button", { name: "Discard" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

        rerender(dialog.render(dialog.after, NEWER));
        await dialog.open(user);
        expect(await field()).toHaveValue(dialog.after);
    });

    it.runIf(dialog.asks)("asks before discarding what was typed, and only then", async () => {
        const user = userEvent.setup();
        renderWithIntl(dialog.render(dialog.before, OPENED));
        await dialog.open(user);
        const typed = await field();
        await user.clear(typed);
        await user.type(typed, dialog.typed);
        await user.keyboard("{Escape}");
        expect(await screen.findByRole("alertdialog", { name: "Discard the changes?" })).toBeInTheDocument();
        await user.click(screen.getByRole("button", { name: "Keep editing" }));
        await waitFor(() => expect(typed).toHaveFocus());
        expect(typed).toHaveValue(dialog.typed);

        // What it opened with, typed again, is no change
        await user.clear(typed);
        await user.type(typed, dialog.before);
        await user.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it.runIf(dialog.asks)("keeps the text when someone else saved first, and loads their version only after asking", async () => {
        const user = userEvent.setup();
        const { rerender } = renderWithIntl(dialog.render(dialog.before, OPENED));
        refresh.mockImplementation(() => rerender(dialog.render(dialog.after, NEWER)));
        await dialog.open(user);
        await user.clear(await field());
        await user.type(await field(), dialog.typed);
        await save(user);

        const load = await within(screen.getByRole("dialog")).findByRole("button", { name: "Load the current version" });
        expect(screen.getByRole("alert")).toHaveTextContent("What you wrote is still here");
        await user.click(load);
        await user.click(await screen.findByRole("button", { name: "Keep editing" }));
        expect(await field()).toHaveValue(dialog.typed);
        expect(refresh).not.toHaveBeenCalled();

        await user.click(load);
        await user.click(await screen.findByRole("button", { name: "Discard" }));
        await waitFor(async () => expect(await field()).toHaveValue(dialog.after));
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        await waitFor(() => expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement));

        // Written again over their version, it is saved with it
        dialog.action.mockClear();
        await user.clear(await field());
        await user.type(await field(), dialog.typed);
        expect((await save(user)).at(-1)).toBe(NEWER);
    });
});

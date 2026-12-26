import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { SelectableServiceMinistry, ServicePlanMinistry, ServiceSeriesPlanMinistry } from "@/features/services/schemas";
import { createServiceSeriesAction, updateServiceAction, updateServiceSeriesAction } from "./actions";
import { EditServiceDialog } from "./service-dialog";
import { CreateServiceSeriesDialog, EditServiceSeriesDialog } from "./service-series-dialog";
// Loaded on demand: here beforehand, so that no test waits for them to compile
import "./create-service-series-form";
import "./edit-service-form";
import "./edit-service-series-form";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./actions", () => ({
    createServiceAction: vi.fn(),
    updateServiceAction: vi.fn(),
    createServiceSeriesAction: vi.fn(),
    updateServiceSeriesAction: vi.fn(),
}));

const MESSAGE = "Enter a positive whole number";
const SOUND = "6b1f0a52-3f0e-4c5e-9d2f-0a1b2c3d4e5f";
const WELCOME = "7c2a1b63-4a1f-4d6f-8e3a-1b2c3d4e5f60";
const look = { icon: "music", color: "blue" } as unknown as Pick<SelectableServiceMinistry, "icon" | "color">;

const available: SelectableServiceMinistry[] = [
    { ministryId: SOUND, name: "Sound", ...look, positions: [position("projection", "Projection", 2)] },
    { ministryId: WELCOME, name: "Welcome", ...look, positions: [position("door", "Door", 1)] },
];
const planned = [
    { ministryId: SOUND, name: "Sound", ...look, needsReview: false, positions: [plannedPosition("projection", "Projection", 2, 4)] },
    { ministryId: WELCOME, name: "Welcome", ...look, needsReview: false, positions: [plannedPosition("door", "Door", 1, 3)] },
];

function position(positionId: string, name: string, defaultCoverage: number) {
    return { positionId, name, implicit: false, defaultCoverage };
}

function plannedPosition(positionId: string, name: string, defaultCoverage: number, coverageOverride: number) {
    const review = { archived: false, needsReview: false };
    return { ...position(positionId, name, defaultCoverage), ...review, coverageOverride, coverage: coverageOverride };
}

function plan<Source extends "service" | "series">(coverageSource: Source) {
    return planned.map((ministry) => ({
        ...ministry,
        positions: ministry.positions.map((item) => ({ ...item, coverageSource })),
    }));
}

const hours = { name: "Worship", startTime: "09:00", endTime: "11:00", endsNextDay: false };
const weekdays = [{ value: 6, label: "Saturday" }];
const saved = { ok: true as const, data: "2028-11-04" };

async function openService() {
    const user = userEvent.setup();
    const ministries: ServicePlanMinistry[] = plan("service");
    renderWithIntl(
        <EditServiceDialog
            churchId="c1"
            href="/central/services"
            month="2028-11"
            timeZone="UTC"
            availableMinistries={available}
            service={{ ...hours, id: "s1", version: "v1", seriesId: null, localDate: "2028-11-04", ministries }}
        />,
    );
    await user.click(screen.getByRole("button", { name: "Edit Worship" }));
    await screen.findByLabelText("Name");
    return { user, submit: "Save changes", action: vi.mocked(updateServiceAction) };
}

async function openNewSeries() {
    const user = userEvent.setup();
    renderWithIntl(
        <CreateServiceSeriesDialog
            churchId="c1"
            timeZone="UTC"
            today="2028-11-01"
            suggestions={[]}
            weekdays={[{ value: 1, label: "Monday" }]}
            availableMinistries={available}
        />,
    );
    await user.click(screen.getByRole("button", { name: "New weekly series" }));
    await user.type(await screen.findByLabelText("Name"), "Worship");
    await user.type(screen.getByLabelText("Start time"), "09:00");
    await user.type(screen.getByLabelText("End time"), "11:00");
    for (const name of ["Sound", "Welcome"]) {
        await user.click(screen.getByLabelText("Add Ministry"));
        await user.click(await screen.findByRole("option", { name }));
    }
    return { user, submit: "Create series", action: vi.mocked(createServiceSeriesAction) };
}

async function openSeries() {
    const user = userEvent.setup();
    const ministries: ServiceSeriesPlanMinistry[] = plan("series");
    renderWithIntl(
        <EditServiceSeriesDialog
            churchId="c1"
            timeZone="UTC"
            today="2028-11-01"
            weekdays={weekdays}
            availableMinistries={available}
            series={{
                id: "s1",
                version: "v1",
                name: "Worship",
                effectiveStartDate: "2028-01-01",
                patterns: [{ ...hours, weekday: 6, effectiveDate: "2028-01-01", ministries }],
            }}
        />,
    );
    await user.click(screen.getByRole("button", { name: "Edit Worship" }));
    await screen.findByLabelText("Name");
    return { user, submit: "Save changes", action: vi.mocked(updateServiceSeriesAction) };
}

const target = (name: string) => screen.getByLabelText(new RegExp(`^Coverage target for ${name} in `));

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(updateServiceAction).mockResolvedValue(saved);
    vi.mocked(createServiceSeriesAction).mockResolvedValue({ ok: true, data: undefined } as never);
    vi.mocked(updateServiceSeriesAction).mockResolvedValue({ ok: true, data: undefined } as never);
});

describe.each([
    ["the Service form", openService],
    ["the new series form", openNewSeries],
    ["the series edit form", openSeries],
])("coverage targets in %s", (_, open) => {
    it.each(["0", "-1", "1.5"])("refuses %s under its own field, which takes the focus", async (typed) => {
        const { user, submit, action } = await open();
        await user.clear(target("Door"));
        await user.type(target("Door"), typed);
        await user.click(screen.getByRole("button", { name: submit }));

        await waitFor(() => expect(target("Door")).toHaveAccessibleDescription(MESSAGE));
        expect(target("Door")).toBeInvalid();
        expect(target("Door")).toHaveFocus();
        expect(target("Projection")).toBeValid();
        expect(action).not.toHaveBeenCalled();
    });

    it("saves an empty target as the default", async () => {
        const { user, submit, action } = await open();
        await user.clear(target("Projection"));
        // One more change, so an edit of the default itself is not empty
        await user.clear(target("Door"));
        await user.type(target("Door"), "7");
        await user.click(screen.getByRole("button", { name: submit }));

        await waitFor(() => expect(action).toHaveBeenCalled());
        const sent = action.mock.calls[0].find((argument) => argument !== null && typeof argument === "object" && "ministries" in argument);
        expect(sent).toMatchObject({
            ministries: [
                { ministryId: SOUND, positions: [{ positionId: "projection", coverageOverride: null }] },
                { ministryId: WELCOME, positions: [{ positionId: "door", coverageOverride: 7 }] },
            ],
        });
    });

    it("marks two invalid targets of different Ministries and focuses the first", async () => {
        const { user, submit } = await open();
        await user.clear(target("Door"));
        await user.type(target("Door"), "0");
        await user.clear(target("Projection"));
        await user.type(target("Projection"), "1.5");
        await user.click(screen.getByRole("button", { name: submit }));

        await waitFor(() => expect(target("Door")).toHaveAccessibleDescription(MESSAGE));
        expect(target("Projection")).toHaveAccessibleDescription(MESSAGE);
        expect(target("Projection")).toHaveFocus();
    });
});

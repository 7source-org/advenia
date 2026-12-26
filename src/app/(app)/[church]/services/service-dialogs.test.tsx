import { screen, waitFor } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { Checkbox } from "@/components/ui/checkbox";
import type { SelectableServiceMinistry } from "@/features/services/schemas";
import { createServiceAction, createServiceSeriesAction, updateServiceAction, updateServiceSeriesAction } from "./actions";
import { CreateServiceDialog, EditServiceDialog } from "./service-dialog";
import { CreateServiceSeriesDialog, EditServiceSeriesDialog } from "./service-series-dialog";
// Loaded on demand: here beforehand, so that no test waits for them to compile
import "./create-service-form";
import "./create-service-series-form";
import "./edit-service-form";
import "./edit-service-series-form";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
// As it is, counting which Positions are drawn
vi.mock("@/components/ui/checkbox", async (original) => {
    const real = await original<{ Checkbox: typeof Checkbox }>();
    return { Checkbox: vi.fn(real.Checkbox) };
});
vi.mock("./actions", () => ({
    createServiceAction: vi.fn(),
    updateServiceAction: vi.fn(),
    createServiceSeriesAction: vi.fn(),
    updateServiceSeriesAction: vi.fn(),
}));

const SOUND = "6b1f0a52-3f0e-4c5e-9d2f-0a1b2c3d4e5f";
const available: SelectableServiceMinistry[] = [
    {
        ministryId: SOUND,
        name: "Sound",
        icon: "mic",
        color: "violet",
        positions: ["Desk", "Projection", "Streaming"].map((name) => ({
            positionId: name.toLowerCase(),
            name,
            implicit: false,
            defaultCoverage: 1,
        })),
    },
];
const ministries = available.map((ministry) => ({
    ...ministry,
    needsReview: false,
    positions: ministry.positions.map((position) => ({
        ...position,
        archived: false,
        needsReview: false,
        coverageOverride: null,
        coverage: 1,
        coverageSource: "position" as const,
    })),
}));
const hours = { name: "Worship", startTime: "09:00", endTime: "11:00", endsNextDay: false };
const service = { ...hours, id: "s1", version: "v1", seriesId: null, localDate: "2028-11-04", ministries };
const church = { churchId: "c1", timeZone: "America/New_York", availableMinistries: available };
const month = { href: "/central/services", month: "2028-11" };
const weekdays = [
    { value: 1, label: "Monday" },
    { value: 6, label: "Saturday" },
];

const press = (user: UserEvent, name: string) => user.click(screen.getByRole("button", { name }));

async function open(button: string, dialog: ReactNode) {
    const user = userEvent.setup();
    renderWithIntl(
        <>
            {dialog}
            <Toaster />
        </>,
    );
    await press(user, button);
    await screen.findByLabelText("Name");
    return user;
}

const openNewService = () => open("New Service", <CreateServiceDialog {...church} {...month} />);
const openService = (changes: Partial<typeof service> = {}) =>
    open("Edit Worship", <EditServiceDialog {...church} {...month} service={{ ...service, ...changes }} />);
const openNewSeries = () =>
    open(
        "New weekly series",
        <CreateServiceSeriesDialog {...church} today="2028-11-01" weekdays={weekdays} suggestions={[{ key: "sabbath", weekday: 6 }]} />,
    );
const openSeries = () =>
    open(
        "Edit Worship",
        <EditServiceSeriesDialog
            {...church}
            today="2028-11-01"
            weekdays={weekdays}
            series={{
                id: "s1",
                version: "v1",
                name: "Worship",
                effectiveStartDate: "2028-01-01",
                patterns: [{ ...hours, weekday: 6, effectiveDate: "2028-01-01", ministries }],
            }}
        />,
    );

const fill = async (user: UserEvent, label: string, value: string) => {
    await user.clear(screen.getByLabelText(label));
    await user.type(screen.getByLabelText(label), value);
};

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createServiceAction).mockResolvedValue({ ok: true, data: "2028-11-04" });
    vi.mocked(updateServiceAction).mockResolvedValue({ ok: true, data: "2028-11-04" });
    vi.mocked(createServiceSeriesAction).mockResolvedValue({ ok: true, data: undefined } as never);
    vi.mocked(updateServiceSeriesAction).mockResolvedValue({ ok: true, data: undefined } as never);
});
// sonner keeps its toasts between renders
afterEach(() => void toast.dismiss());

describe.each([
    ["a new Service", openNewService, "Create Service", vi.mocked(createServiceAction)],
    ["a Service", openService, "Save changes", vi.mocked(updateServiceAction)],
    ["a new series", openNewSeries, "Create series", vi.mocked(createServiceSeriesAction)],
    ["a series", openSeries, "Save changes", vi.mocked(updateServiceSeriesAction)],
])("the form of %s", (what, openForm, submit, action) => {
    async function backwards() {
        const user = await openForm();
        await fill(user, "Name", "Vigil");
        if (what === "a new Service") await fill(user, "Date", "2028-11-04");
        await fill(user, "Start time", "20:00");
        await fill(user, "End time", "01:00");
        await press(user, submit);
        return user;
    }

    it("refuses an end before the start beside the end, and sends nothing", async () => {
        await backwards();
        const end = screen.getByLabelText("End time");
        await waitFor(() => expect(end).toHaveAccessibleDescription(/must be after the start/));
        expect(end).toHaveFocus();
        expect(action).not.toHaveBeenCalled();
    });

    it("takes the refusal back once it ends the next day", async () => {
        const user = await backwards();
        const end = screen.getByLabelText("End time");
        await waitFor(() => expect(end).toBeInvalid());
        await user.click(screen.getByText("Ends the next day"));
        await waitFor(() => expect(end).toBeValid());
        await press(user, submit);
        await waitFor(() => expect(action).toHaveBeenCalledOnce());
    });
});

it("says every problem at once: the hours do not wait for the name", async () => {
    const user = await openNewService();
    await fill(user, "Start time", "20:00");
    await fill(user, "End time", "19:00");
    await press(user, "Create Service");
    await waitFor(() => expect(screen.getByLabelText("Name")).toBeInvalid());
    expect(screen.getByLabelText("End time")).toHaveAccessibleDescription(/must be after the start/);
});

it("leaves the hours to the service on the day the clocks go back, when 1:50 may come before 1:10", async () => {
    const user = await openNewService();
    await fill(user, "Name", "Watch night");
    await fill(user, "Date", "2028-11-05");
    await fill(user, "Start time", "01:50");
    await fill(user, "End time", "01:10");
    await press(user, "Create Service");
    await waitFor(() => expect(createServiceAction).toHaveBeenCalledOnce());
});

it.each([
    ["Service", openService, vi.mocked(updateServiceAction)],
    ["series", openSeries, vi.mocked(updateServiceSeriesAction)],
])("closes a %s saved with nothing changed, says so and sends nothing", async (_, openForm, action) => {
    const user = await openForm();
    await press(user, "Save changes");
    expect(await screen.findByText("No changes to save")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(action).not.toHaveBeenCalled();
});

it("clears 'Enter the name' once a suggestion fills it in", async () => {
    const user = await openNewSeries();
    await press(user, "Create series");
    const name = screen.getByLabelText("Name");
    await waitFor(() => expect(name).toHaveAccessibleDescription(/Enter the Service’s name/));
    await user.click(screen.getByRole("combobox", { name: "Start from" }));
    await user.click(await screen.findByRole("option", { name: "Sabbath worship" }));
    expect(name).toHaveValue("Sabbath worship");
    await waitFor(() => expect(name).toBeValid());
});

it("ticks a Position by its text", async () => {
    const user = await openService();
    await user.click(screen.getByText("Projection"));
    expect(screen.getByRole("checkbox", { name: "Projection" })).not.toBeChecked();
    await user.click(screen.getByText("Projection"));
    expect(screen.getByRole("checkbox", { name: "Projection" })).toBeChecked();
});

describe("typing a Coverage target", () => {
    // Not "Ends the next day", which the form draws again once, when it has something to lose
    const drawn = () => vi.mocked(Checkbox).mock.calls.filter(([props]) => props["aria-labelledby"]?.includes(SOUND));
    const target = (name: string) => screen.getByLabelText(`Coverage target for ${name} in Sound`);

    it("draws no other Position", async () => {
        const user = await openService();
        await user.click(target("Projection"));
        vi.mocked(Checkbox).mockClear();
        await user.keyboard("23");
        expect(target("Projection")).toHaveValue(123);
        expect(drawn()).toEqual([]);
    });

    it("draws no other Position after a refusal either", async () => {
        const user = await openService();
        await fill(user, "Coverage target for Desk in Sound", "0");
        await press(user, "Save changes");
        await waitFor(() => expect(target("Desk")).toBeInvalid());
        await user.click(target("Projection"));
        vi.mocked(Checkbox).mockClear();
        await user.keyboard("2");
        await waitFor(() => expect(target("Projection")).toHaveValue(12));
        expect(drawn()).toEqual([]);
    });
});

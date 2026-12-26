import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ResolveTimeDialog } from "./resolve-time-dialog";
import { CreateServiceDialog, EditServiceDialog } from "./service-dialog";
import { CreateServiceSeriesDialog, EditServiceSeriesDialog } from "./service-series-dialog";
import { PauseServiceSeriesDialog, ResumeServiceSeriesDialog } from "./service-series-pause-dialog";

// Each form says when its code is asked for; the real ones have their own tests
const { loaded, form } = vi.hoisted(() => {
    const loaded: string[] = [];
    const form = (name: string) => () => {
        loaded.push(name);
        return {
            [name]: () => (
                <label>
                    {name}
                    <input />
                </label>
            ),
        };
    };
    return { loaded, form };
});
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({}) }));
vi.mock("./create-service-form", form("CreateServiceForm"));
vi.mock("./edit-service-form", form("EditServiceForm"));
vi.mock("./create-service-series-form", form("CreateServiceSeriesForm"));
vi.mock("./edit-service-series-form", form("EditServiceSeriesForm"));
vi.mock("./pause-service-series-form", form("PauseServiceSeriesForm"));
vi.mock("./resume-service-series-form", form("ResumeServiceSeriesForm"));
vi.mock("./resolve-time-form", form("ResolveTimeForm"));

const church = { churchId: "c1", timeZone: "UTC", availableMinistries: [] };
const month = { href: "/central/services", month: "2028-11" };
const hours = { startTime: "09:00", endTime: "11:00", endsNextDay: false };
const today = "2028-11-01";
const rows = Array.from({ length: 20 }, (_, index) => ({ id: `r${index}`, name: `Row ${index}`, version: "v1" }));

/** What the page has for 20 Services and 20 series. */
function Rows() {
    return (
        <>
            <CreateServiceDialog {...church} {...month} />
            <CreateServiceSeriesDialog {...church} today={today} weekdays={[]} suggestions={[]} />
            {rows.map((row) => (
                <section key={row.id} aria-label={row.name}>
                    <EditServiceDialog
                        {...church}
                        {...month}
                        service={{ ...hours, ...row, seriesId: null, localDate: "2028-11-04", ministries: [] }}
                    />
                    <ResolveTimeDialog churchId="c1" service={{ ...row, timeZone: "UTC", pendingTimes: { start: null, end: null } }} />
                </section>
            ))}
            {rows.map((row) => (
                <section key={row.id} aria-label={row.id}>
                    <EditServiceSeriesDialog
                        {...church}
                        today={today}
                        weekdays={[]}
                        series={{ ...row, effectiveStartDate: today, patterns: [] }}
                    />
                    <PauseServiceSeriesDialog churchId="c1" today={today} series={{ ...row, effectiveStartDate: today }} />
                    <ResumeServiceSeriesDialog churchId="c1" today={today} series={{ ...row, pausedFrom: today, resumesOn: null }} />
                </section>
            ))}
        </>
    );
}

it("has no form until one is opened, and loads its code as the person approaches", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Rows />);
    expect(document.querySelector("form, input")).toBeNull();
    expect(loaded).toEqual([]);

    const [edit] = screen.getAllByRole("button", { name: /^Edit / });
    await user.hover(edit!);
    await waitFor(() => expect(loaded).toEqual(["EditServiceForm"]));
    expect(document.querySelector("form, input")).toBeNull();
    act(() => screen.getAllByRole("button", { name: /^Pause / })[0]!.focus());
    await waitFor(() => expect(loaded).toEqual(["EditServiceForm", "PauseServiceSeriesForm"]));

    await user.click(edit!);
    await waitFor(() => expect(screen.getByLabelText("EditServiceForm")).toHaveFocus());
    expect(document.querySelectorAll("input")).toHaveLength(1);
});

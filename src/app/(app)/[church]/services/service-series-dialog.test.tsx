import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { CreateServiceSeriesDialog } from "./service-series-dialog";
// Loaded on demand: here beforehand, so that no test waits for it to compile
import "./create-service-series-form";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./actions", () => ({ createServiceSeriesAction: vi.fn(), updateServiceSeriesAction: vi.fn() }));

async function openNewSeries() {
    const user = userEvent.setup();
    renderWithIntl(
        <CreateServiceSeriesDialog
            churchId="c1"
            timeZone="UTC"
            today="2028-11-01"
            suggestions={[
                { key: "sabbath", weekday: 6 },
                { key: "wednesday", weekday: 3 },
            ]}
            weekdays={[
                { value: 1, label: "Monday" },
                { value: 3, label: "Wednesday" },
                { value: 6, label: "Saturday" },
            ]}
            availableMinistries={[
                {
                    ministryId: "m1",
                    name: "Sound",
                    icon: "mic",
                    color: "violet",
                    positions: [{ positionId: "p1", name: "Desk", implicit: false, defaultCoverage: 1 }],
                },
            ]}
        />,
    );
    await user.click(screen.getByRole("button", { name: "New weekly series" }));
    const choose = async (field: string, option: string) => {
        await user.click(await screen.findByRole("combobox", { name: field }));
        await user.click(await screen.findByRole("option", { name: option }));
    };
    return { user, choose, name: await screen.findByLabelText("Name"), weekday: screen.getByRole("combobox", { name: "Weekday" }) };
}

it("keeps the typed name when 'Start from' changes, and fills in one that was not typed", async () => {
    const { user, choose, name, weekday } = await openNewSeries();
    await choose("Start from", "Sabbath worship");
    expect(name).toHaveValue("Sabbath worship");
    expect(weekday).toHaveTextContent("Saturday");
    await choose("Start from", "Wednesday worship");
    expect(name).toHaveValue("Wednesday worship");
    expect(weekday).toHaveTextContent("Wednesday");

    await user.clear(name);
    await user.type(name, "Vespers");
    await choose("Start from", "Sabbath worship");
    expect(name).toHaveValue("Vespers");
    expect(weekday).toHaveTextContent("Saturday");
});

it("asks for a Ministry added to the plan, and not once it is removed again", async () => {
    const { user, choose } = await openNewSeries();
    await choose("Add Ministry", "Sound");
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    await user.click(await screen.findByRole("button", { name: "Remove Sound" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

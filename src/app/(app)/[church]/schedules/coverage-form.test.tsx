import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { saveCoverageAction } from "./actions";
import { CoverageForm } from "./coverage-form";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("./actions", () => ({ saveCoverageAction: vi.fn() }));

const save = vi.mocked(saveCoverageAction);
const POSITIONS = ["Keyboard", "Vocals", "Sound"].map((name, index) => ({ name, id: `0198c0de-0000-7000-8000-00000000000${index}` }));
const versionOf = (count: number) => `2028-01-01T10:0${count}:00.000Z`;

/** A Schedule as the server keeps it: a save over another version than its own is refused. */
const server = { version: 0, targets: {} as Record<string, number | null> };
let readPage: () => void;

function SchedulePage() {
    const [page, setPage] = useState({ version: versionOf(server.version), targets: { ...server.targets } });
    useEffect(() => {
        readPage = () => setPage({ version: versionOf(server.version), targets: { ...server.targets } });
    });
    return POSITIONS.map(({ id, name }) => (
        <section key={id} aria-label={name}>
            <CoverageForm
                churchId="c1"
                schedule={{ serviceId: "s1", ministryId: "m1" }}
                version={page.version}
                positionId={id}
                positionName={name}
                targetOverride={page.targets[id] ?? null}
            />
        </section>
    ));
}

const position = (name: string) => within(screen.getByRole("region", { name }));
const target = (name: string) => position(name).getByLabelText(`Target override ${name}`);
const press = (user: ReturnType<typeof userEvent.setup>, name: string) =>
    user.click(position(name).getByRole("button", { name: `Save target ${name}` }));

beforeEach(() => {
    Object.assign(server, { version: 0, targets: {} });
    save.mockReset().mockImplementation(async (_church, _schedule, { positionId, targetOverride }, version) => {
        if (version !== versionOf(server.version)) return { ok: false, code: "STALE_RESOURCE", error: "Changed" };
        server.version += 1;
        server.targets[positionId] = targetOverride;
        return { ok: true, data: { targetOverride, version: versionOf(server.version) } };
    });
});

it("saves three targets in turn, each keeping what is typed in the others, with the page read again or not yet", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SchedulePage />);
    await user.type(target("Keyboard"), "2");
    await user.type(target("Vocals"), "3");
    await user.type(target("Sound"), "4");

    await press(user, "Keyboard");
    await waitFor(() => expect(server.version).toBe(1));
    expect(position("Keyboard").getByRole("button", { name: "Save target Keyboard" })).toHaveFocus();
    readPage();
    await waitFor(() => expect(target("Vocals")).toHaveValue(3));
    expect(target("Sound")).toHaveValue(4);
    expect(position("Keyboard").getByRole("button", { name: "Save target Keyboard" })).toHaveFocus();

    await press(user, "Vocals");
    await press(user, "Sound");
    await waitFor(() => expect(server.targets).toEqual({ [POSITIONS[0]!.id]: 2, [POSITIONS[1]!.id]: 3, [POSITIONS[2]!.id]: 4 }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("shows a target changed by someone else where nothing was typed, and refuses to overwrite one being typed", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SchedulePage />);
    await user.type(target("Vocals"), "3");
    Object.assign(server, { version: 1, targets: { [POSITIONS[0]!.id]: 5, [POSITIONS[1]!.id]: 6 } });
    readPage();
    await waitFor(() => expect(target("Keyboard")).toHaveValue(5));
    expect(target("Vocals")).toHaveValue(3);

    await press(user, "Vocals");
    expect(await position("Vocals").findByRole("alert")).toHaveTextContent("What you wrote is still here");
    expect(target("Vocals")).toHaveValue(3);
    expect(server.targets[POSITIONS[1]!.id]).toBe(6);
});

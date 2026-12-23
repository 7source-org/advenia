import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { removeMinistryPersonAction } from "../ministries/actions";
import { MinistriesTab } from "./person-ministries";
import type { PersonView } from "./person-view";

vi.mock("../ministries/actions", () => ({ addMinistryPersonAction: vi.fn(), removeMinistryPersonAction: vi.fn() }));

const music = { id: "m1", name: "Music", color: "violet" as const, serving: true, leader: false };
const carla = { id: "p1", name: "Carla", active: true, ministries: [music] } as unknown as PersonView;
const remove = vi.mocked(removeMinistryPersonAction);

beforeEach(() => remove.mockReset());

async function askToRemove() {
    const user = userEvent.setup();
    renderWithIntl(<MinistriesTab churchId="c1" person={carla} manageable={[music]} />);
    await user.click(screen.getByRole("button", { name: "Remove Carla from Music" }));
    return { user, question: await screen.findByRole("alertdialog", { name: "Remove Carla from Music?" }) };
}

it("asks before removing someone from a Ministry, saying that their Positions there are lost; Cancel changes nothing", async () => {
    const { user, question } = await askToRemove();
    expect(question).toHaveTextContent(/Positions in this Ministry are lost/);
    await user.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(remove).not.toHaveBeenCalled();
});

it("removes them once, however many times the button is clicked while it runs", async () => {
    let finish = () => {};
    remove.mockReturnValue(new Promise((resolve) => (finish = () => resolve({ ok: true, data: undefined }))));
    const { user, question } = await askToRemove();
    await user.dblClick(within(question).getByRole("button", { name: "Remove person" }));
    await user.click(within(question).getByRole("button", { name: "Please wait..." }));
    expect(remove).toHaveBeenCalledExactlyOnceWith("c1", "m1", "p1");
    finish();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
});

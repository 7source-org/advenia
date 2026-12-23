import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { searchKnowledgePeopleAction } from "@/app/(app)/[church]/knowledge/actions";
import { PersonSearch } from "./person-search";

vi.mock("@/app/(app)/[church]/knowledge/actions", () => ({ searchKnowledgePeopleAction: vi.fn() }));

const search = vi.mocked(searchKnowledgePeopleAction);
/** Longer than the pause before a search: what was not sent by now never is */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)));

beforeEach(() => {
    search.mockReset();
    search.mockResolvedValue({ ok: true, data: [{ id: "davi", name: "Davi Rocha" }] });
});

it("hands over the person chosen, empties the field and searches nothing more", async () => {
    const chosen = vi.fn();
    renderWithIntl(<PersonSearch id="person" churchId="church" onChoose={chosen} />);
    const box = screen.getByRole("combobox");
    await userEvent.type(box, "Davi");
    await waitFor(() => expect(search).toHaveBeenLastCalledWith("church", "Davi"));
    const option = await screen.findByRole("option", { name: "Davi Rocha" });
    search.mockClear();

    await userEvent.click(option);
    await settle();
    expect(chosen).toHaveBeenCalledExactlyOnceWith({ id: "davi", name: "Davi Rocha" });
    expect(box).toHaveValue("");
    expect(search).not.toHaveBeenCalled();
});

it("searches a text pasted into the closed field, not everyone", async () => {
    renderWithIntl(<PersonSearch id="person" churchId="church" onChoose={vi.fn()} />);
    screen.getByRole("combobox").focus();
    await userEvent.paste("Davi");
    await settle();
    expect(search.mock.calls).toEqual([["church", "Davi"]]);
});

it("tells a failed search from nobody found", async () => {
    search.mockResolvedValue({ ok: false, error: "Too many requests" });
    renderWithIntl(<PersonSearch id="person" churchId="church" onChoose={vi.fn()} />);
    await userEvent.click(screen.getByRole("combobox"));
    expect(await screen.findByText("Too many requests")).toBeInTheDocument();
    expect(screen.queryByText("No one found")).not.toBeInTheDocument();

    search.mockResolvedValue({ ok: true, data: [] });
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No one found")).toBeInTheDocument();
});

import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { PersonSearch } from "./knowledge-source-dialog";

afterEach(() => vi.unstubAllGlobals());

it("finds a person by name without putting the name in an address", async () => {
    const fetched = vi.fn(async (_url: string, init: RequestInit = {}) => {
        const { search } = JSON.parse((init.body as string | undefined) ?? "{}") as { search?: string };
        return Response.json({ data: search === "Davi" ? [{ id: "davi", name: "Davi Rocha" }] : [] });
    });
    vi.stubGlobal("fetch", fetched);
    const chosen = vi.fn();
    renderWithIntl(<PersonSearch id="person" churchId="church" onChoose={chosen} />);

    await userEvent.type(screen.getByRole("combobox"), "Davi");
    await userEvent.click(await screen.findByRole("option", { name: "Davi Rocha" }));

    expect(chosen).toHaveBeenCalledWith({ id: "davi", name: "Davi Rocha" });
    expect(fetched.mock.calls.filter(([url]) => /davi/i.test(url))).toEqual([]);
});

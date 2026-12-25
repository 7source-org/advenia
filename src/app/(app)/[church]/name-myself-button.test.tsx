import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { NameMyselfButton } from "./name-myself-button";
import { nameMyselfAdministratorAction } from "./people/actions";

vi.mock("./people/actions", () => ({ nameMyselfAdministratorAction: vi.fn() }));

it("says that it is working, keeps the focus and asks once, and leaves the focus on the page's title", async () => {
    let answer = (_result: { ok: true; data: undefined }) => {};
    vi.mocked(nameMyselfAdministratorAction).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const title = "People";
    const screenWith = (banner: boolean) => (
        <>
            {banner && <NameMyselfButton churchId="c1" />}
            <h1>{title}</h1>
        </>
    );
    const view = renderWithIntl(screenWith(true));
    await userEvent.click(screen.getByRole("button", { name: "Name myself administrator" }));

    const working = screen.getByRole("button", { name: "Please wait…" });
    expect(working).toHaveAttribute("aria-busy", "true");
    expect(working).toHaveFocus();
    await userEvent.click(working);
    expect(nameMyselfAdministratorAction).toHaveBeenCalledTimes(1);

    await act(async () => answer({ ok: true, data: undefined }));
    // The page comes without the banner
    view.rerender(screenWith(false));
    await act(async () => {});
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
});

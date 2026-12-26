import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { RichTextEditor } from "./rich-text-editor";

it("uses url inputMode, no spellcheck, an example placeholder ending in ellipsis and dialog initialFocus on the link input", async () => {
    const label = "Notice";
    renderWithIntl(
        <div>
            <span id="notice-label">{label}</span>
            <RichTextEditor value="<p>Hello</p>" onChange={vi.fn()} labelledBy="notice-label" />
        </div>,
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Link" }));

    const address = await screen.findByLabelText("Address");
    expect(address).toHaveAttribute("inputmode", "url");
    expect(address).toHaveAttribute("spellcheck", "false");
    expect(address.getAttribute("placeholder")).toMatch(/^https:\/\/.+…$/);
    expect(address).not.toHaveAttribute("autofocus");
    await waitFor(() => expect(address).toHaveFocus());
});

it("marks the editing area with its language when given", () => {
    const label = "Draft";
    renderWithIntl(
        <div>
            <span id="notice-label">{label}</span>
            <RichTextEditor value="<p>Olá</p>" onChange={vi.fn()} labelledBy="notice-label" lang="pt-BR" />
        </div>,
    );

    expect(screen.getByRole("textbox", { name: "Draft" })).toHaveAttribute("lang", "pt-BR");
});

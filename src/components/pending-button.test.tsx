import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { PendingButton } from "@/components/pending-button";

const text = "Save";
const field = "Name";

function Saving({ save, label }: { save: () => void; label?: string }) {
    const [pending, setPending] = useState(false);
    return (
        <form
            method="post"
            onSubmit={(event) => {
                event.preventDefault();
                save();
                setPending(true);
            }}>
            <input aria-label={field} />
            <PendingButton type="submit" pending={pending} pendingLabel={label}>
                {text}
            </PendingButton>
        </form>
    );
}

it("shows that it works, keeps the focus and ignores a second click or Enter", async () => {
    const save = vi.fn();
    const user = userEvent.setup();
    renderWithIntl(<Saving save={save} label="Saving…" />);
    const button = screen.getByRole("button", { name: "Save" });
    await user.dblClick(button);
    expect(button).toHaveAccessibleName("Saving…");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveFocus();
    await user.keyboard("{Enter} ");
    await user.type(screen.getByLabelText("Name"), "x{Enter}");
    expect(save).toHaveBeenCalledOnce();
});

it("asks to wait when it was given no text of its own", async () => {
    renderWithIntl(<Saving save={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: "Please wait…" })).toBeInTheDocument();
});

it("shows only the spinner in an icon button, which keeps its name", () => {
    renderWithIntl(
        <PendingButton pending size="icon-sm" aria-label={text}>
            <svg data-testid="icon" />
        </PendingButton>,
    );
    const button = screen.getByRole("button", { name: text });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveTextContent("");
    expect(screen.queryByTestId("icon")).not.toBeInTheDocument();
});

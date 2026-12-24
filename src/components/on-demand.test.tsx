import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { FormDialog, FormDialogFooter, useDialogForm } from "./form-dialog";
import { OnDemand } from "./on-demand";
import { DialogTitle } from "./ui/dialog";

vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ refresh: vi.fn() }) }));

const text = { photo: "Photo", name: "Name", open: "Edit", title: "Edit Davi", waiting: "Arriving" };

function Form() {
    useDialogForm({ dirty: false, saving: false });
    return (
        <form method="post">
            <input type="file" aria-label={text.photo} />
            <input aria-label={text.name} />
            <FormDialogFooter submitLabel="Save" />
        </form>
    );
}

type Code = { Form: typeof Form };

/** Opens a dialog whose form arrives when the test says so. */
async function opened() {
    const answers: { arrive: () => void; fail: () => void }[] = [];
    const load = () =>
        new Promise<Code>((resolve, reject) =>
            answers.push({ arrive: () => resolve({ Form }), fail: () => reject(new Error("Failed to load chunk")) }),
        );
    const user = userEvent.setup();
    renderWithIntl(
        <FormDialog trigger={<button>{text.open}</button>}>
            <DialogTitle>{text.title}</DialogTitle>
            <OnDemand load={load} fallback={<p>{text.waiting}</p>} takesFocus>
                {({ Form }) => <Form />}
            </OnDemand>
        </FormDialog>,
    );
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Davi" });
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
    return { user, answers, dialog };
}

describe("a form that arrives after its dialog", () => {
    it("shows its place at once, and gives the focus to the first field", async () => {
        const { answers } = await opened();
        expect(screen.getByText("Arriving")).toBeInTheDocument();
        await act(async () => answers.at(-1)!.arrive());
        await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
        expect(screen.queryByText("Arriving")).not.toBeInTheDocument();
    });

    it("says that it could not arrive, and tries again", async () => {
        const { user, answers, dialog } = await opened();
        await act(async () => answers.at(-1)!.fail());
        expect(await screen.findByRole("alert")).toHaveTextContent("No connection. Try again.");
        const asked = answers.length;
        await user.click(screen.getByRole("button", { name: "Try again" }));
        expect(answers).toHaveLength(asked + 1);
        expect(dialog).toContainElement(document.activeElement as HTMLElement);
        await act(async () => answers.at(-1)!.arrive());
        await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus());
    });

    it("closes while it is on its way", async () => {
        const { user, answers } = await opened();
        await user.keyboard("{Escape}");
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
        await act(async () => answers.at(-1)!.arrive());
        expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    });
});

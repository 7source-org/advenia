import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { AssistantGroups, type RegisteredGroup } from "./assistant-groups";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Two operations instead of some fifty: each click makes the dialog look through all its fields for where the focus may go
vi.mock("@/features/assistant/operations", async (original) => {
    const all = await original<typeof import("@/features/assistant/operations")>();
    return { ...all, operationNames: all.operationNames.filter((name) => name === "services" || name === "schedules") };
});

const network = vi.fn<typeof fetch>();
beforeEach(() => {
    refresh.mockReset();
    vi.stubGlobal("fetch", network.mockReset());
});
afterEach(() => vi.unstubAllGlobals());

const group: RegisteredGroup = {
    id: "g1",
    providerId: "1@g.us",
    name: "Sound team",
    enabled: true,
    ministryIds: [],
    operations: [],
    updatedAt: "2028-01-01T10:00:00.000Z",
};
const screenOf = (change: Partial<RegisteredGroup> = {}) => (
    <AssistantGroups churchId="c1" available groups={[{ ...group, ...change }]} ministries={[{ id: "m1", name: "Music" }]} />
);
const refused = (code: string, status: number) => Response.json({ error: { code, message: "Refused" } }, { status });

const choice = (dialog: ReturnType<typeof within>, name: string) => dialog.getByLabelText(name, { selector: "[role=checkbox]" });
async function restrict() {
    await userEvent.click(screen.getByRole("button", { name: "Restrict Sound team" }));
    const dialog = within(await screen.findByRole("dialog"));
    await userEvent.click(choice(dialog, "Music"));
    return dialog;
}

it("keeps the restrictions open while they are saved, and closes once they are", async () => {
    let answer = (_: Response) => {};
    network.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderWithIntl(screenOf());
    const dialog = await restrict();
    await userEvent.click(dialog.getByText("Save restrictions"));
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(dialog.getByText("Saving…")).toBeVisible();
    answer(Response.json({}));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(JSON.parse(String(network.mock.calls[0]![1]!.body))).toEqual({ ministryIds: ["m1"], operations: [] });
    expect(refresh).toHaveBeenCalledOnce();
});

it("keeps the choices after a refusal, says why in the dialog and saves them the next time", async () => {
    network.mockResolvedValueOnce(refused("INTERNAL_ERROR", 500)).mockResolvedValueOnce(Response.json({}));
    renderWithIntl(screenOf());
    const dialog = await restrict();
    await userEvent.click(dialog.getByText("Save restrictions"));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Internal error");
    expect(choice(dialog, "Music")).toBeChecked();
    await userEvent.click(await dialog.findByText("Save restrictions"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("offers the version someone else saved, over which the choices are then made", async () => {
    network.mockResolvedValueOnce(refused("STALE_RESOURCE", 412)).mockResolvedValueOnce(Response.json({}));
    const { rerender } = renderWithIntl(screenOf());
    const newer = "2028-01-01T10:05:00.000Z";
    refresh.mockImplementation(() => rerender(screenOf({ operations: ["services"], updatedAt: newer })));
    const dialog = await restrict();
    await userEvent.click(dialog.getByText("Save restrictions"));
    await userEvent.click(await dialog.findByText("Load the current version"));
    await userEvent.click(await screen.findByText("Discard"));
    await waitFor(() => expect(choice(dialog, "Services")).toBeChecked());
    expect(choice(dialog, "Music")).not.toBeChecked();
    await userEvent.click(dialog.getByText("Save restrictions"));
    await waitFor(() => expect(network).toHaveBeenCalledTimes(2));
    expect(new Headers(network.mock.calls[1]![1]!.headers).get("if-match")).toBe(`"${Date.parse(newer)}"`);
});

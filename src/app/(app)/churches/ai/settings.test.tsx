import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PrivateReads } from "@/hooks/use-private-read";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { instanceSettings as initial, type InstanceSettings as Settings, model } from "./instance-settings.fixture";
import { AISettings } from "./settings";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const index = { serving: null, routed: null, building: null, stopped: null, progress: null, estimate: null };
/** The Instance's record as the API keeps it: a change over another version is refused. */
let server: Settings;
const versionsSent: string[] = [];
const someoneElse = (change: Partial<Settings>) => {
    server = { ...server, ...change, updatedAt: new Date(Date.parse(server.updatedAt) + 60_000).toISOString() };
};
beforeEach(() => {
    server = structuredClone(initial);
    versionsSent.length = 0;
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init?: RequestInit) => {
            if (url.endsWith("/knowledge-index")) return Response.json(index);
            const version = new Headers(init!.headers).get("if-match")!;
            versionsSent.push(version);
            if (version !== `"${Date.parse(server.updatedAt)}"`)
                return Response.json({ error: { code: "STALE_RESOURCE", message: "Stale" } }, { status: 412 });
            const { op, ...change } = JSON.parse(String(init!.body));
            if (op === "probe")
                someoneElse({
                    models: server.models.map((item) => (item.id === change.id ? { ...item, passed: { [change.check]: true } } : item)),
                });
            else if (op === "save") someoneElse({ models: [...server.models, { ...model(change.id), model: change.model }] });
            else someoneElse(change);
            return Response.json(server);
        }),
    );
});
afterEach(() => vi.unstubAllGlobals());

const field = (name: string) => screen.getByLabelText(name);
/** The card around a text. A search by role goes through all it is given, so it starts here and not at the whole page. */
const cardOf = (text: string | RegExp) => within(screen.getByText(text).closest<HTMLElement>("[data-slot=card]")!);
const press = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(cardOf(name).getByRole("button", { name }));
const edit = (user: ReturnType<typeof userEvent.setup>, id: string) =>
    user.click(cardOf(new RegExp(`^${id} · `)).getByRole("button", { name: "Edit model" }));
const page = (settings: Settings) => (
    <PrivateReads userId="admin">
        <AISettings initial={settings} index={index} />
    </PrivateReads>
);
const show = () => ({ user: userEvent.setup(), ...renderWithIntl(page(initial)) });
/** Pasted: each key typed renders the form again, which here says nothing more */
async function write(user: ReturnType<typeof userEvent.setup>, name: string, text: string) {
    await user.clear(field(name));
    await user.paste(text);
}
async function choose(user: ReturnType<typeof userEvent.setup>, name: string, option: string) {
    await user.click(field(name));
    await user.click(await screen.findByRole("option", { name: option }));
}

it("checking a model closes neither another being edited nor what is typed in the cards", async () => {
    const { user } = show();
    await edit(user, "second");
    expect(field("Model alias")).toHaveValue("second");
    await write(user, "Model name", "larger");
    await write(user, "Messages (days)", "7");
    await user.click(cardOf(/^first · /).getByRole("button", { name: "Conversation · Untested" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Confirm" }));

    expect(await cardOf(/^first · /).findByRole("button", { name: "Conversation · Passed" })).toBeInTheDocument();
    expect(field("Model alias")).toHaveValue("second");
    expect(field("Model name")).toHaveValue("larger");
    expect(field("Messages (days)")).toHaveValue("7");
});

it("saves two cards at once, one over the version the other left, and keeps a third being filled in", async () => {
    const { user } = show();
    await write(user, "Messages (days)", "7");
    await write(user, "Messages per minute", "9");
    await choose(user, "Primary model", "first");
    await press(user, "Save retention");
    await press(user, "Save limits");

    await waitFor(() => expect(server).toMatchObject({ retention: { messages: 7 }, safeguards: { messagesPerMinute: 9 } }));
    expect(new Set(versionsSent).size).toBe(2);
    expect(field("Primary model")).toHaveTextContent("first");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("asks before another model takes the place of one being written, and starts clean after a save", async () => {
    const { user } = show();
    await write(user, "Model alias", "third");
    await write(user, "Model name", "tiny");
    await edit(user, "first");
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(field("Model alias")).toHaveValue("third");

    await press(user, "Save model");
    expect(await screen.findByText("third · tiny · Local")).toBeInTheDocument();
    expect(field("Model alias")).toHaveValue("");
    await edit(user, "first");
    expect(field("Model alias")).toHaveValue("first");
});

it("moves the focus to the first field of the model opened, at once or after discarding another", async () => {
    const { user } = show();
    await edit(user, "first");
    expect(field("Model alias")).toHaveValue("first");
    expect(field("Model alias")).toHaveFocus();

    await write(user, "Model name", "larger");
    await edit(user, "second");
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(field("Model alias")).toHaveValue("second"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(field("Model alias")).toHaveFocus();
});

it("shows what someone else saved where nothing was typed, and offers it where something was", async () => {
    const { user, rerender } = show();
    await write(user, "Messages (days)", "7");
    someoneElse({ retention: { messages: 14, summaries: 60 } });
    rerender(page(server));
    expect(field("Summaries (days)")).toHaveValue("60");
    expect(field("Messages (days)")).toHaveValue("7");

    await press(user, "Save retention");
    expect(await screen.findByRole("alert")).toHaveTextContent("What you wrote is still here");
    expect(server.retention.messages).toBe(14);
    await press(user, "Load the current version");
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(field("Messages (days)")).toHaveValue("14"));
});

it("marks each field of the model that is wrong, and goes to the first", async () => {
    const { user } = show();
    await write(user, "Model alias", "third");
    await write(user, "Model name", "two words");
    await write(user, "Context window (tokens)", "many");
    await write(user, "Embedding dimensions (up to 4,000)", "5000");
    await write(user, "Base URL including /v1 (custom only)", "http://localhost:11434");
    await press(user, "Save model");

    await waitFor(() => expect(field("Model name")).toHaveFocus());
    expect(field("Model name")).toHaveAccessibleDescription(/^Use up to 160 letters/);
    expect(field("Context window (tokens)")).toHaveAccessibleDescription("Enter a whole number from 1 to 100,000,000");
    expect(field("Embedding dimensions (up to 4,000)")).toHaveAccessibleDescription("Enter a whole number from 1 to 4,000");
    expect(field("Base URL including /v1 (custom only)")).toHaveAccessibleDescription("Leave it empty: this provider has its own address");
    expect(field("Model alias")).toBeValid();
    expect(versionsSent).toEqual([]);
});

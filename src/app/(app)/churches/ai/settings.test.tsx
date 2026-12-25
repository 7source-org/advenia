import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import type { z } from "zod";
import type { aiSchema } from "@/features/assistant/schemas";
import { AISettings } from "./settings";

vi.mock("next/navigation", async (original) => ({
    ...(await original<object>()),
    useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Settings = z.infer<typeof aiSchema>;
const index = { serving: null, routed: null, building: null, stopped: null, progress: null, estimate: null };
const model = (id: string) => ({ id, kind: "ollama" as const, model: "sample", passed: {}, formats: [], hasKey: false, local: true });
const notice = { en: "", "pt-BR": "", "es-419": "" };
const limits = { concurrency: 2, seconds: 60 };
const initial = {
    enabled: false,
    localOnly: false,
    primary: null,
    routes: {},
    hosted: limits,
    custom: limits,
    safeguards: {
        messagesPerMinute: 20,
        transcriptionsPerMinute: 5,
        concurrentTasks: 2,
        taskBatch: 10,
        taskMaximum: 50,
        maxCharacters: 4000,
        maxAudioSeconds: 120,
        maxAudioMegabytes: 10,
        abuseThreshold: 5,
        abuseWindowMinutes: 10,
        abuseBlockMinutes: 30,
    },
    usage: { currency: "USD", rates: {}, limits: { tokens: null, amount: null, alerts: [], suspend: false } },
    retention: { messages: 30, summaries: 90 },
    knowledgeQuota: { documents: null, totalMegabytes: null, fileMegabytes: null, embeddingTokens: null },
    models: [model("first"), model("second")],
    updatedAt: "2028-01-01T10:00:00.000Z",
    chargeWarning: "",
    localizedChargeWarning: notice,
    available: { text: false, voice: false, knowledge: false },
    knowledgeIndex: { serving: null, building: null, stopped: null },
} satisfies Settings;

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
const press = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole("button", { name }));
const show = () => ({ user: userEvent.setup(), ...renderWithIntl(<AISettings initial={initial} index={index} />) });
async function write(user: ReturnType<typeof userEvent.setup>, name: string, text: string) {
    await user.clear(field(name));
    await user.type(field(name), text);
}

it("checking a model closes neither another being edited nor what is typed in the cards", async () => {
    const { user } = show();
    await user.click(screen.getAllByRole("button", { name: "Edit model" })[1]!);
    expect(field("Model alias")).toHaveValue("second");
    await write(user, "Model name", "larger");
    await write(user, "Messages (days)", "7");
    await user.click(screen.getAllByRole("button", { name: "Conversation · Untested" })[0]!);
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Confirm" }));

    expect(await screen.findByRole("button", { name: "Conversation · Passed" })).toBeInTheDocument();
    expect(field("Model alias")).toHaveValue("second");
    expect(field("Model name")).toHaveValue("larger");
    expect(field("Messages (days)")).toHaveValue(7);
});

it("saves two cards at once, one over the version the other left, and keeps a third being filled in", async () => {
    const { user } = show();
    await write(user, "Messages (days)", "7");
    await write(user, "Messages per minute", "9");
    await write(user, "Primary model alias", "first");
    await press(user, "Save retention");
    await press(user, "Save limits");

    await waitFor(() => expect(server).toMatchObject({ retention: { messages: 7 }, safeguards: { messagesPerMinute: 9 } }));
    expect(new Set(versionsSent).size).toBe(2);
    expect(field("Primary model alias")).toHaveValue("first");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("asks before another model takes the place of one being written, and starts clean after a save", async () => {
    const { user } = show();
    await user.type(field("Model alias"), "third");
    await user.type(field("Model name"), "tiny");
    await user.click(screen.getAllByRole("button", { name: "Edit model" })[0]!);
    await user.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(field("Model alias")).toHaveValue("third");

    await press(user, "Save model");
    expect(await screen.findByText("third · tiny · Local")).toBeInTheDocument();
    expect(field("Model alias")).toHaveValue("");
    await user.click(screen.getAllByRole("button", { name: "Edit model" })[0]!);
    expect(field("Model alias")).toHaveValue("first");
});

it("moves the focus to the first field of the model opened, at once or after discarding another", async () => {
    const { user } = show();
    const edit = (index: number) => user.click(screen.getAllByRole("button", { name: "Edit model" })[index]!);
    await edit(0);
    expect(field("Model alias")).toHaveValue("first");
    expect(field("Model alias")).toHaveFocus();

    await write(user, "Model name", "larger");
    await edit(1);
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(field("Model alias")).toHaveValue("second"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(field("Model alias")).toHaveFocus();
});

it("shows what someone else saved where nothing was typed, and offers it where something was", async () => {
    const { user, rerender } = show();
    await write(user, "Messages (days)", "7");
    someoneElse({ retention: { messages: 14, summaries: 60 } });
    rerender(<AISettings initial={server} index={index} />);
    expect(field("Summaries (days)")).toHaveValue(60);
    expect(field("Messages (days)")).toHaveValue(7);

    await press(user, "Save retention");
    expect(await screen.findByRole("alert")).toHaveTextContent("What you wrote is still here");
    expect(server.retention.messages).toBe(14);
    await press(user, "Load the current version");
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(field("Messages (days)")).toHaveValue(14));
});

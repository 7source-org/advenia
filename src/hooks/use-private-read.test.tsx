import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivateReads, usePrivateRead } from "./use-private-read";

/** Answers waiting for the test to give them, by address */
let waiting: { path: string; answer: (body: unknown, status?: number) => Promise<void>; lose: () => Promise<void> }[] = [];
const asked = () => waiting.map(({ path }) => path);
const latest = () => waiting.at(-1)!;
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const show = (state: "visible" | "hidden") =>
    act(async () => {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
        document.dispatchEvent(new Event("visibilitychange"));
    });

beforeEach(() => {
    vi.useFakeTimers();
    waiting = [];
    vi.stubGlobal("fetch", (path: string) => {
        return new Promise<Response>((resolve, reject) => {
            waiting.push({
                path,
                answer: (body, status = 200) => act(async () => resolve(Response.json(body, { status }))),
                lose: () => act(async () => reject(new TypeError("Failed to fetch"))),
            });
        });
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** Every text that was on screen, the ones shown for a moment included */
let shown: string[] = [];
beforeEach(() => void (shown = []));
function Names({ churchId, every }: { churchId: string; every?: number }) {
    const { data, denied, error } = usePrivateRead<{ names: string }>({ churchId }, `/api/v1/churches/${churchId}/persons`, { every });
    const text = data?.names ?? (denied ? "Denied" : error ? "Failed" : "Nothing yet");
    shown.push(text);
    return <p>{text}</p>;
}
const signedIn = (userId: string, churchId = "c1", every?: number) => (
    <PrivateReads key={userId} userId={userId}>
        <Names churchId={churchId} every={every} />
    </PrivateReads>
);

describe("no data reaches someone else", () => {
    it("after signing out and in as another person, in the same Church", async () => {
        const view = render(signedIn("anna"));
        await latest().answer({ names: "What Anna may read" });
        expect(screen.getByText("What Anna may read")).toBeVisible();
        view.rerender(<p>Sign in</p>);
        shown = [];
        view.rerender(signedIn("ben"));
        expect(screen.getByText("Nothing yet")).toBeVisible();
        // Asked again, although the same address was read a moment ago
        expect(waiting).toHaveLength(2);
        await latest().answer({ names: "What Ben may read" });
        expect(shown).not.toContain("What Anna may read");
        expect(screen.getByText("What Ben may read")).toBeVisible();
    });

    it("when the person changes under the same screen, with an answer for the first still on its way", async () => {
        const reads = (userId: string) => (
            <PrivateReads userId={userId}>
                <Names churchId="c1" />
            </PrivateReads>
        );
        const view = render(reads("anna"));
        view.rerender(reads("ben"));
        await waiting[0]!.answer({ names: "What Anna may read" });
        expect(shown).not.toContain("What Anna may read");
        await latest().answer({ names: "What Ben may read" });
        expect(screen.getByText("What Ben may read")).toBeVisible();
    });

    it("when the same screen changes Church", async () => {
        const view = render(signedIn("anna", "c1"));
        await latest().answer({ names: "People of the first" });
        shown = [];
        view.rerender(signedIn("anna", "c2"));
        expect(screen.getByText("Nothing yet")).toBeVisible();
        expect(shown).not.toContain("People of the first");
        expect(asked().at(-1)).toBe("/api/v1/churches/c2/persons");
    });

    it("refuses to read outside the signed-in area, where the cache would be everyone's", () => {
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        expect(() => render(<Names churchId="c1" />)).toThrow(/PrivateReads/);
    });
});

describe.each([401, 403, 404])("an answer %i", (status) => {
    it("hides what was read, and is not asked again by itself", async () => {
        render(signedIn("anna", "c1", 1000));
        await latest().answer({ names: "Old data" });
        await pass(3000);
        await latest().answer({ error: { code: "NO" } }, status);
        expect(screen.getByText("Denied")).toBeVisible();
        const before = waiting.length;
        await pass(600_000);
        expect(waiting).toHaveLength(before);
    });

    it("keeps the old data hidden when the next read is lost, and recovers when access comes back", async () => {
        render(signedIn("anna", "c1", 1000));
        await latest().answer({ names: "Old data" });
        await pass(3000);
        await latest().answer({}, status);
        shown = [];
        await pass(10_000);
        await act(async () => void window.dispatchEvent(new Event("focus")));
        await latest().lose();
        expect(shown).not.toContain("Old data");
        await pass(60_000);
        await latest().answer({ names: "New data" });
        expect(screen.getByText("New data")).toBeVisible();
        const before = waiting.length;
        await pass(3000);
        expect(waiting.length).toBeGreaterThan(before);
    });
});

it("keeps what it had when a read is lost, and asks again at the pace of its poll", async () => {
    render(signedIn("anna", "c1", 60_000));
    await latest().answer({ names: "Old data" });
    await pass(60_000);
    expect(waiting).toHaveLength(2);
    await latest().lose();
    expect(screen.getByText("Old data")).toBeVisible();
    await pass(59_000);
    expect(waiting).toHaveLength(2);
    await pass(1000);
    expect(waiting).toHaveLength(3);
    await latest().answer({ names: "New data" });
    expect(screen.getByText("New data")).toBeVisible();
    await pass(60_000);
    expect(waiting).toHaveLength(4);
});

it("does not poll while the tab is hidden", async () => {
    render(signedIn("anna", "c1", 10_000));
    await latest().answer({ names: "Data" });
    await show("hidden");
    await pass(100_000);
    expect(waiting).toHaveLength(1);
    await show("visible");
    await pass(1);
    expect(waiting).toHaveLength(2);
});

it("forgets what it read, and reads it again only where it is still wanted", async () => {
    function Wanted({ enabled }: { enabled: boolean }) {
        const { data, forget } = usePrivateRead<string>({ linkId: "l1" }, "/api/v1/me/assistant/l1", { enabled });
        return <button onClick={forget}>{data ?? "Nothing"}</button>;
    }
    const reads = (enabled: boolean) => (
        <PrivateReads userId="anna">
            <Wanted enabled={enabled} />
        </PrivateReads>
    );
    const view = render(reads(true));
    await latest().answer("First");
    await act(async () => screen.getByRole("button").click());
    expect(screen.getByText("Nothing")).toBeVisible();
    expect(waiting).toHaveLength(2);
    await latest().answer("Second");
    view.rerender(reads(false));
    await act(async () => screen.getByRole("button").click());
    expect(waiting).toHaveLength(2);
    view.rerender(reads(true));
    expect(screen.getByText("Nothing")).toBeVisible();
    expect(waiting).toHaveLength(3);
});

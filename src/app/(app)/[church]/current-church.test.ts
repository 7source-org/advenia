import { beforeEach, expect, it, vi } from "vitest";
import { type ChurchContext, openChurch, resolveChurchContext } from "@/features/churches/service";
import { currentChurch } from "./current-church";

const after = vi.hoisted(() => vi.fn<(task: Promise<unknown>) => void>());
const logError = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after }));
vi.mock("next/navigation", () => ({ notFound: vi.fn() }));
vi.mock("@/features/churches/service", () => ({ openChurch: vi.fn(), resolveChurchContext: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireActor: vi.fn() }));
vi.mock("@/lib/logger", () => ({ getLogger: () => Promise.resolve({ error: logError }) }));

const linked = { church: { id: "church-1" }, link: { id: "link-1" } } as ChurchContext;
const visit = { ...linked, link: null } as ChurchContext;

beforeEach(() => vi.clearAllMocks());

it("a person's own Church does not wait to be recorded, but the server does before it stops", async () => {
    vi.mocked(resolveChurchContext).mockResolvedValue(linked);
    const recording = Promise.withResolvers<void>();
    vi.mocked(openChurch).mockReturnValue(recording.promise);

    expect(await currentChurch("central")).toBe(linked);

    // Already started, not left for after the answer: the next page may ask for the last Church used
    expect(openChurch).toHaveBeenCalledExactlyOnceWith(linked);
    let ended = false;
    const kept = after.mock.calls[0]![0].then(() => (ended = true));
    await Promise.resolve();
    expect(ended).toBe(false);
    recording.resolve();
    await kept;
    expect(logError).not.toHaveBeenCalled();
});

it("a record that fails is logged and the page still opens", async () => {
    vi.mocked(resolveChurchContext).mockResolvedValue(linked);
    const failure = new Error("connection lost");
    vi.mocked(openChurch).mockRejectedValue(failure);

    expect(await currentChurch("central")).toBe(linked);
    await after.mock.calls[0]![0];
    expect(logError).toHaveBeenCalledExactlyOnceWith({ err: failure, churchId: "church-1" }, expect.any(String));
});

it("the visit of an Instance administrator is audited before the page opens, or the page fails", async () => {
    vi.mocked(resolveChurchContext).mockResolvedValue(visit);
    const auditing = Promise.withResolvers<void>();
    vi.mocked(openChurch).mockReturnValueOnce(auditing.promise);
    let opened = false;
    const opening = currentChurch("central").then(() => (opened = true));
    await vi.waitFor(() => expect(openChurch).toHaveBeenCalledOnce());
    expect(opened).toBe(false);
    auditing.resolve();
    await opening;

    vi.mocked(openChurch).mockRejectedValueOnce(new Error("no audit"));
    await expect(currentChurch("central")).rejects.toThrow("no audit");
    expect(after).not.toHaveBeenCalled();
});

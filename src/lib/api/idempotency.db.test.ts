import { expect, it } from "vitest";
import { claimIdempotencyKey, completeIdempotencyKey } from "./idempotency";

const scope = "user:caller";
const route = "/api/v1/churches/[id]/persons/[personId]";

function request(
    method: string,
    path: string,
    { key = "shared-key", headers, body }: { key?: string; headers?: HeadersInit; body?: string } = {},
) {
    const all = new Headers(headers);
    all.set("Idempotency-Key", key);
    return new Request(`http://localhost${path}`, { method, headers: all, body });
}

/** Registers the request as new and returns its claim. */
async function claimNew(sent: Request) {
    const claim = await claimIdempotencyKey(sent, scope);
    if (!claim || !("id" in claim)) throw new Error("Expected a new claim");
    return claim;
}

/** Sends the request again and returns the stored response. */
async function replayOf(sent: Request) {
    const claim = await claimIdempotencyKey(sent, scope);
    if (!claim || !("replay" in claim)) throw new Error("Expected a replay");
    return claim.replay;
}

it("replays a response without a body", async () => {
    const deletion = request("DELETE", "/api/v1/churches/a/persons/first");
    await completeIdempotencyKey((await claimNew(deletion)).id, new Response(null, { status: 204 }));

    const replay = await replayOf(deletion);
    expect(replay.status).toBe(204);
    expect(replay.headers.get("Idempotent-Replayed")).toBe("true");
    expect(await replay.text()).toBe("");
});

it.each([
    ["resource", "/api/v1/churches/a/persons/second?mode=one", '"123"'],
    ["query string", "/api/v1/churches/a/persons/first?mode=two", '"123"'],
    ["precondition", "/api/v1/churches/a/persons/first?mode=one", '"456"'],
])("refuses the key for another %s of the same route", async (_what, path, ifMatch) => {
    const first = request("DELETE", "/api/v1/churches/a/persons/first?mode=one", { headers: { "If-Match": '"123"' } });
    await completeIdempotencyKey((await claimNew(first)).id, new Response(null, { status: 204 }));

    await expect(claimIdempotencyKey(request("DELETE", path, { headers: { "If-Match": ifMatch } }), scope)).rejects.toMatchObject({
        status: 422,
        code: "IDEMPOTENCY_KEY_REUSED",
    });
});

it("replays the body and its public headers, never cookies or CORS headers", async () => {
    const creation = request("POST", route, { body: "{}" });
    const stored = '{"id":"first","name":"Ana"}';
    await completeIdempotencyKey(
        (await claimNew(creation)).id,
        new Response(stored, {
            status: 201,
            headers: {
                "Content-Type": "application/json; charset=utf-8",
                ETag: '"123"',
                "Set-Cookie": "session=test-only",
                "Access-Control-Allow-Origin": "http://localhost",
            },
        }),
    );

    const replay = await replayOf(creation);
    expect(replay.status).toBe(201);
    expect(replay.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(replay.headers.get("ETag")).toBe('"123"');
    expect(replay.headers.has("Set-Cookie")).toBe(false);
    expect(replay.headers.has("Access-Control-Allow-Origin")).toBe(false);
    expect(await replay.text()).toBe(stored);
});

it("lets the request run again after a server error", async () => {
    const creation = request("POST", route, { body: "{}" });
    await completeIdempotencyKey((await claimNew(creation)).id, new Response(null, { status: 503 }));
    await expect(claimNew(creation)).resolves.toHaveProperty("id");
});

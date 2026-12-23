import { NextResponse } from "next/server";
import { expect, it } from "vitest";
import { auth } from "@/lib/auth";
import { API_KEY_HEADER } from "@/lib/auth/constants";
import type { ApiScope } from "@/lib/auth/permissions";
import { createLogin } from "@test/db/factories";
import { apiHandler } from "./handler";

/** Calls a `POST` route declared with `options` with a new API key that has only these scopes. */
async function postWithKey(scopes: ApiScope[], options: { scope?: "read" } = {}) {
    const login = await createLogin();
    const { key } = await auth.api.createApiKey({ body: { name: "Integration", userId: login.id, permissions: { api: scopes } } });
    const POST = apiHandler({ route: "/api/v1/examples/search", ...options }, async () => NextResponse.json({ data: [] }));
    const request = new Request("http://localhost/api/v1/examples/search", { method: "POST", headers: { [API_KEY_HEADER]: key } });
    return POST(request, { params: Promise.resolve({}) });
}

it("asks a key for write on a POST", async () => {
    expect((await postWithKey(["read"])).status).toBe(403);
    expect((await postWithKey(["write"])).status).toBe(200);
});

it("asks a key for read on a POST whose route says it only reads", async () => {
    expect((await postWithKey(["read"], { scope: "read" })).status).toBe(200);
    const refused = await postWithKey(["write"], { scope: "read" });
    expect(refused.status).toBe(403);
    expect((await refused.json()).error.code).toBe("INSUFFICIENT_SCOPE");
});

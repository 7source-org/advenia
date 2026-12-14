import { admin } from "better-auth/plugins";
import { expect, it } from "vitest";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";

// Read from the plugin, so an endpoint a later version adds fails here until it is closed too
const paths = Object.values(admin().endpoints).map((endpoint) => (endpoint as { path: string }).path);

it("knows the plugin's endpoints", () => {
    expect(paths).toContain("/admin/set-role");
});

it.each(paths)("does not expose %s: administration goes through our services, which authorize, protect and audit it", async (path) => {
    for (const method of ["GET", "POST"]) {
        const response = await auth.handler(
            new Request(new URL(`/api/auth${path}`, env.BETTER_AUTH_URL), {
                method,
                ...(method === "POST" && { headers: { "content-type": "application/json" }, body: "{}" }),
            }),
        );
        expect(response.status).toBe(404);
    }
});

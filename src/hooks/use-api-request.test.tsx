import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { useApiRequest } from "./use-api-request";

const network = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", network.mockReset()));
afterEach(() => vi.unstubAllGlobals());

const outcome = vi.fn();
function Example() {
    const request = useApiRequest();
    return (
        <button
            onClick={async () =>
                outcome(await request("/api/v1/example", { method: "PATCH", version: "2028-01-01T10:00:00.000Z", body: { name: "Music" } }))
            }>
            {"save"}
        </button>
    );
}
/** What the helper answers when the server answers so. */
async function answered(response: Response | Error, locale: "en" | "pt-BR" = "en") {
    if (response instanceof Error) network.mockRejectedValue(response);
    else network.mockResolvedValue(response);
    renderWithIntl(<Example />, locale);
    outcome.mockReset();
    await userEvent.click(screen.getByRole("button"));
    await vi.waitFor(() => expect(outcome).toHaveBeenCalled());
    return outcome.mock.calls[0]![0];
}
const refusal = (status: number, error: object) => Response.json({ error }, { status });

it("sends JSON with the version it edits, and answers with the body", async () => {
    expect(await answered(Response.json({ id: "1" }))).toEqual({ ok: true, data: { id: "1" } });

    const [path, init] = network.mock.calls[0]!;
    expect(path).toBe("/api/v1/example");
    expect(init).toMatchObject({ method: "PATCH", body: '{"name":"Music"}' });
    expect(new Headers(init!.headers).get("if-match")).toBe('"1830333600000"');
    expect(new Headers(init!.headers).get("content-type")).toBe("application/json");
});

it("answers nothing for 204", async () => {
    expect(await answered(new Response(null, { status: 204 }))).toEqual({ ok: true, data: undefined });
});

it("gives a refusal its text, code and details", async () => {
    expect(await answered(refusal(403, { code: "FORBIDDEN", message: "Access denied", details: { a: 1 } }))).toEqual({
        ok: false,
        error: "You don't have permission to do this",
        code: "FORBIDDEN",
        details: { a: 1 },
    });
});

it("names the fields refused, in the person's language and never with the API's English", async () => {
    const details = { formErrors: [], fieldErrors: { name: ["Too small: expected string"], tone: [] } };
    expect(await answered(refusal(400, { code: "VALIDATION_ERROR", message: "Invalid data", details }), "pt-BR")).toMatchObject({
        ok: false,
        error: "Alguns dados não são válidos. Confira e tente de novo.",
        fieldErrors: { name: ["Confira este valor"] },
    });
});

it.each([
    ["the connection is lost", new TypeError("Failed to fetch"), "No connection. Try again.", "NO_CONNECTION"],
    [
        "the server fails",
        refusal(500, { code: "INTERNAL_ERROR", message: "Internal" }),
        "Internal error, please try again later",
        "INTERNAL_ERROR",
    ],
    ["a proxy answers with a page", new Response("<html>", { status: 502 }), "Internal error, please try again later", "INTERNAL_ERROR"],
    ["the answer is cut", new Response("{", { status: 200 }), "Internal error, please try again later", "INTERNAL_ERROR"],
])("tells that %s", async (_case, response, error, code) => {
    expect(await answered(response)).toMatchObject({ ok: false, error, code });
});

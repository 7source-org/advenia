import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { apiKeyActorFor, instanceAdministrator, queuedJobs, regularLogin, actorFor } from "@test/db/factories";
import {
    assistantInstance as instance,
    assistantPerson as person,
    call,
    collect,
    ended,
    offered,
    replies,
    toolResults,
} from "@test/db/assistant";
import { installedRelease } from "@/lib/release";
import { env } from "@/lib/env";
import { invoke, stream } from "@/lib/integrations/ai/client";
import { db } from "@/lib/db";
import { listMyUnavailabilities } from "@/features/unavailability/service";
import { changeAI, guidesStatus, refreshGuides } from "./service";
import { searchGuides, syncGuides } from "./guides";
import { createConversation, sendMessage, type ChatEvent } from "./conversations";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));
vi.mock(import("@/lib/release"), () => ({ installedRelease: vi.fn(() => "1.2.3") }));

// A fake official documentation site on a local port: each path answers what `site` holds.
type Answer = string | { status: number; location?: string; body?: string };
const site = new Map<string, Answer>();
const seen: { path: string; headers: IncomingHttpHeaders }[] = [];
let server: Server;
let origin = "";
const original = { ...env };

beforeAll(async () => {
    server = createServer((request, response) => {
        seen.push({ path: request.url ?? "", headers: request.headers });
        const answer = site.get(request.url ?? "");
        if (answer === undefined) return response.writeHead(404).end();
        if (typeof answer === "string") return response.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(answer);
        response.writeHead(answer.status, answer.location ? { location: answer.location } : {}).end(answer.body ?? "");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
    site.clear();
    seen.length = 0;
    vi.mocked(installedRelease).mockReturnValue("1.2.3");
    Object.assign(env, { ASSISTANT_DOCS_URL: origin, ASSISTANT_DOCS_ALLOW_LOCAL_URL: true });
});
afterEach(() => {
    Object.assign(env, original);
    vi.mocked(stream).mockReset();
});

const segment = { en: "en", "pt-BR": "pt", "es-419": "es" } as const;
type Guide = { id: string; title: string; description: string; body: string };
/** Publishes one language's index (at `path`, the current one by default) and its guide pages for a release. */
function publish(locale: keyof typeof segment, release: string, guides: Guide[], { path = "", discontinued = false } = {}) {
    const base = `/${segment[locale]}${path}`;
    site.set(
        `${base}/llms.txt`,
        [
            `# Advenia · ${locale} · ${release}${discontinued ? " · discontinued" : ""}`,
            "",
            "## Docs",
            ...guides.map((g) => `- [${g.title}](${origin}${base}/markdown/${g.id}.md) — ${g.description}`),
            "",
        ].join("\n"),
    );
    for (const g of guides)
        site.set(
            `${base}/markdown/${g.id}.md`,
            `# ${g.title}\n\n${g.description}\n\n<${origin}/${segment[locale]}/docs/${g.id}> · ${locale} · ${release}\n\n${g.body}\n`,
        );
}
const unavailabilityPt: Guide = {
    id: "indisponibilidade",
    title: "Registrar indisponibilidade",
    description: "Como avisar quando você não pode servir",
    body: "## Passos\n\nAbra Minha indisponibilidade, escolha as datas e salve.",
};
const unavailabilityEn: Guide = {
    id: "unavailability",
    title: "Record unavailability",
    description: "Tell your Church when you cannot serve",
    body: "## Steps\n\nOpen My unavailability, choose the dates and save.",
};

it("caches each language's guides for the installed release and answers in the Person's language with full-text search only", async () => {
    // 1.2.3 is installed: Portuguese documents 1.2.0 (a patch fallback), English the exact release, Spanish nothing yet.
    publish("pt-BR", "1.2.0", [unavailabilityPt]);
    publish("en", "1.2.3", [unavailabilityEn]);
    await syncGuides({ trigger: "manual" });

    const pt = await searchGuides("pt-BR", "como registrar indisponibilidade?");
    expect(pt).toMatchObject({ found: true, release: "1.2.0", discontinued: false });
    expect(pt.found && pt.guides[0]).toMatchObject({
        title: "Registrar indisponibilidade",
        section: "Passos",
        url: `${origin}/pt/docs/indisponibilidade`,
    });
    expect(pt.found && pt.guides.every((g) => g.url === `${origin}/pt/docs/indisponibilidade`)).toBe(true);
    // A Portuguese question never mixes in English guides, even ones that would match its words.
    expect(JSON.stringify(pt)).not.toContain("Record unavailability");
    expect(await searchGuides("es-419", "indisponibilidad")).toEqual({ found: false });

    // Documentation requests carry nothing about anyone: no cookies, credentials or query strings.
    expect(seen.length).toBeGreaterThan(0);
    for (const { path, headers } of seen) {
        expect(path).toMatch(/^\/(en|pt|es)\/(v\d+\.\d+\/)?(llms\.txt|markdown\/[a-z-]+\.md)$/);
        expect(Object.keys(headers)).not.toEqual(expect.arrayContaining(["cookie"]));
        expect(headers.authorization).toBeUndefined();
    }
    const { actor } = await instanceAdministrator();
    const status = await guidesStatus(actor);
    expect(status.installedRelease).toBe("1.2.3");
    expect(status.languages).toEqual([
        expect.objectContaining({ locale: "en", release: "1.2.3", guides: 2, compatible: true, result: "synced", error: null }),
        expect.objectContaining({ locale: "pt-BR", release: "1.2.0", guides: 2, compatible: true, result: "synced" }),
        expect.objectContaining({ locale: "es-419", release: null, guides: 0, compatible: false, result: "missing" }),
    ]);
});

it("never serves an earlier minor's cache after an upgrade, even while the site is down", async () => {
    publish("pt-BR", "1.2.0", [unavailabilityPt]);
    await syncGuides({ trigger: "manual" });
    expect(await searchGuides("pt-BR", "indisponibilidade")).toMatchObject({ found: true });

    site.clear();
    vi.mocked(installedRelease).mockReturnValue("1.3.0");
    site.set("/pt/llms.txt", { status: 503 });
    await syncGuides({ trigger: "manual" });

    expect(await searchGuides("pt-BR", "indisponibilidade")).toEqual({ found: false });
    const { actor } = await instanceAdministrator();
    expect((await guidesStatus(actor)).languages[1]).toMatchObject({
        locale: "pt-BR",
        release: "1.2.0",
        compatible: false,
        result: "failed",
        error: "DOCS_UNREACHABLE",
    });
});

it("keeps the last compatible cache when a refresh fails: a redirect to loopback, too many redirects, an oversized page or no guides", async () => {
    publish("en", "1.2.3", [unavailabilityEn]);
    await syncGuides({ trigger: "manual" });
    const before = await searchGuides("en", "record unavailability");
    expect(before).toMatchObject({ found: true });

    const attempts: [Answer, string][] = [
        [{ status: 302, location: "http://127.0.0.1/llms.txt" }, "DOCS_BLOCKED"],
        [{ status: 302, location: "/en/r1" }, "DOCS_REDIRECTS"],
        [`# Advenia · en · 1.2.3\n${"x".repeat(2 * 1024 * 1024)}`, "DOCS_TOO_LARGE"],
        // An index whose guides all live on another host lists none on the site: it never empties the cache.
        ["# Advenia · en · 1.2.3\n\n## Docs\n- [Elsewhere](https://elsewhere.example.org/en/markdown/x.md) — Off site\n", "DOCS_INVALID"],
    ];
    site.set("/en/r1", { status: 302, location: "/en/r2" });
    site.set("/en/r2", { status: 302, location: "/en/r3" });
    site.set("/en/r3", { status: 302, location: "/en/r4" });
    env.ASSISTANT_FETCH_MAX_MB = 1;
    const { actor } = await instanceAdministrator();
    for (const [answer, error] of attempts) {
        site.set("/en/llms.txt", answer);
        await syncGuides({ trigger: "manual" });
        expect((await guidesStatus(actor)).languages[0]).toMatchObject({ result: "failed", error, release: "1.2.3", guides: 2 });
        expect(await searchGuides("en", "record unavailability")).toEqual(before);
    }
    expect(seen.some(({ path }) => path === "/en/r4")).toBe(false);
});

it("uses a discontinued release's frozen archive with an end-of-support warning, never a newer current guide", async () => {
    publish("en", "1.3.0", [{ ...unavailabilityEn, body: "## Steps\n\nUse the new Availability screen." }]);
    publish("en", "1.2.9", [unavailabilityEn], { path: "/v1.2", discontinued: true });
    await syncGuides({ trigger: "manual" });

    const answer = await searchGuides("en", "record unavailability");
    expect(answer).toMatchObject({ found: true, release: "1.2.9", discontinued: true });
    expect(JSON.stringify(answer)).toContain("My unavailability");
    expect(JSON.stringify(answer)).not.toContain("Availability screen");
});

it("synchronizes daily and after an upgrade only while the assistant is on, and on activation", async () => {
    publish("en", "1.2.3", [unavailabilityEn]);
    await syncGuides({ trigger: "daily" });
    await syncGuides({ trigger: "startup" });
    expect(seen).toEqual([]);

    await instance();
    expect(await queuedJobs("assistant.guides")).toEqual([{ trigger: "activation" }]);
    await syncGuides({ trigger: "startup" });
    expect(seen.length).toBeGreaterThan(0);
    // The same release again: nothing to do after a restart.
    seen.length = 0;
    await syncGuides({ trigger: "startup" });
    expect(seen).toEqual([]);
    // An upgrade: the next start synchronizes for the new release.
    vi.mocked(installedRelease).mockReturnValue("1.2.4");
    await syncGuides({ trigger: "startup" });
    expect(seen.length).toBeGreaterThan(0);
    seen.length = 0;
    await syncGuides({ trigger: "daily" });
    expect(seen.length).toBeGreaterThan(0);
});

it("lets only an Instance administrator, in a session, read the cache status and ask for a refresh, which is audited", async () => {
    const { login, actor } = await instanceAdministrator();
    const { login: member } = await regularLogin();
    await expect(guidesStatus(actorFor(member))).rejects.toMatchObject({ status: 403 });
    await expect(refreshGuides(actorFor(member))).rejects.toMatchObject({ status: 403 });
    await expect(refreshGuides(apiKeyActorFor(login))).rejects.toMatchObject({ status: 403, code: "SESSION_REQUIRED" });

    const status = await refreshGuides(actor);
    expect(status.languages).toHaveLength(3);
    expect(await queuedJobs("assistant.guides")).toEqual([{ trigger: "manual" }]);
    expect(await db.auditLog.findFirst({ where: { action: "instance.guides-refresh-requested" }, select: { userId: true } })).toEqual({
        userId: login.id,
    });
});

it("explains a how-to question from the official guide, citing its link, and offers to help without acting", async () => {
    await instance([{ id: "main", context: 128000 }]);
    publish("en", "1.2.3", [unavailabilityEn]);
    await syncGuides({ trigger: "manual" });
    const { actor, linkId } = await person();

    const requests = replies(
        [call("official_guides", { query: "record unavailability" })],
        ["Open My unavailability, choose the dates and save. Shall I record it for you?"],
    );
    const conversation = await createConversation(actor, linkId, {});
    const events: ChatEvent[] = await collect(sendMessage(actor, linkId, conversation.id, { content: "How do I record unavailability?" }));

    expect(offered(requests[0]!)).toContain("official_guides");
    expect(requests[0]!.system).toContain("official_guides");
    const [result] = toolResults(requests[1]!);
    expect(result).toMatchObject({ name: "official_guides" });
    expect(result!.output).toContain(`${origin}/en/docs/unavailability`);
    expect(ended(events).blocks).toEqual([
        {
            type: "sources",
            title: "Official guides",
            items: [{ label: "Record unavailability", detail: "Steps", url: `${origin}/en/docs/unavailability` }],
        },
    ]);
    expect((await listMyUnavailabilities(actor, { page: 1, pageSize: 50 })).data).toEqual([]);
});

it("discloses that no compatible guide exists without inventing one, and still offers Advenia's tools", async () => {
    await instance([{ id: "main", context: 128000 }]);
    const { actor, linkId } = await person();
    const requests = replies([call("official_guides", { query: "record unavailability" })], ["No guide; I can record it for you."]);
    const conversation = await createConversation(actor, linkId, {});
    const events = await collect(sendMessage(actor, linkId, conversation.id, { content: "How do I record unavailability?" }));

    const [result] = toolResults(requests[1]!);
    expect(result!.output).toContain("NO_COMPATIBLE_GUIDE");
    expect(offered(requests[1]!)).toContain("record_my_unavailability");
    expect(ended(events).blocks).toEqual([]);
});

it("finds a guide without overlapping words, falling back to full text if embeddings fail", async () => {
    const operator = await instance();
    vi.mocked(invoke).mockResolvedValue({ vector: [1, 0], tokens: 3 });
    await changeAI(operator, { op: "probe", id: "main", check: "embedding", acceptCharges: true });
    publish("en", "1.2.3", [unavailabilityEn]);
    await syncGuides({ trigger: "manual" });
    expect(await searchGuides("en", "vacation")).toMatchObject({
        found: true,
        guides: expect.arrayContaining([expect.objectContaining({ title: "Record unavailability" })]),
    });
    vi.mocked(invoke).mockRejectedValue(new Error());
    expect(await searchGuides("en", "vacation")).toEqual({ found: false });
    expect(await searchGuides("en", "unavailability")).toMatchObject({ found: true });
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { answers, assistantInstance, assistantPerson, collect, ended } from "@test/db/assistant";
import { queuedEmails } from "@test/db/emails";
import { createLogin, linkLogin } from "@test/db/factories";
import { resolveChurchContext } from "@/features/churches/service";
import { db } from "@/lib/db";
import { queueEmail } from "@/lib/email";
import { getBoss } from "@/lib/jobs";
import { invoke, ProviderError, stream, type AIResult } from "@/lib/integrations/ai/client";
import { readAI } from "./config";
import { recordUsage } from "./usage";
import { changeAI, getChurchAssistant, updateChurchAssistant } from "./service";
import { createConversation, sendMessage } from "./conversations";
import { churchUsageReport, instanceUsageReport, usageFile, usagePeriod } from "./usage-reports";

vi.mock(import("@/lib/integrations/ai/client"), async (original) => ({ ...(await original()), invoke: vi.fn(), stream: vi.fn() }));

const start = new Date("2029-03-05T12:00:00Z");
beforeEach(() => vi.setSystemTime(start));
afterEach(() => vi.useRealTimers());

/** Each streamed reply reports what the next entry says (tokens and charge), then "Fine.". */
function reporting(...results: AIResult[]) {
    let call = 0;
    vi.mocked(stream).mockImplementation(async function* () {
        yield "Fine.";
        return results[call++] ?? {};
    });
}

/** The Instance assistant whose `main` model reports charges in `currency`, with these usage settings. */
async function chargedInstance(usage: Parameters<typeof changeAI>[1] & { op: "configure" }, currency = "BRL") {
    const actor = await assistantInstance();
    vi.mocked(invoke).mockResolvedValue({ text: "hello", tool: true, charge: 0 });
    await changeAI(actor, { op: "save", id: "main", kind: "openai", model: "test", currency });
    for (const check of ["conversation", "tools", "charges"] as const)
        await changeAI(actor, { op: "probe", id: "main", check, acceptCharges: true });
    answers();
    await changeAI(actor, { op: "configure", enabled: true });
    return { actor, ai: await changeAI(actor, usage) };
}

async function ask(person: Awaited<ReturnType<typeof assistantPerson>>, content = "Who plays the piano on Sabbath?") {
    const conversation = await createConversation(person.actor, person.linkId, {});
    try {
        return ended(await collect(sendMessage(person.actor, person.linkId, conversation.id, { content }))).content;
    } catch (error) {
        return error as { status: number; code: string };
    }
}

const subjects = async () => (await queuedEmails()).map((email) => [email.to, email.template, (email.props as { event?: string }).event]);

it("keeps counting known charges through a reporting gap, alerts once and suspends at the limit", async () => {
    const { actor: admin } = await chargedInstance({
        op: "configure",
        usage: { currency: "BRL", limits: { tokens: null, amount: 100, alerts: [], suspend: true } },
    });
    const person = await assistantPerson();
    reporting({ tokens: 10, charge: 90 }, { tokens: 10 }, { tokens: 10 }, { tokens: 10, charge: 10 });

    expect(await ask(person)).toBe("Fine.");
    expect((await getChurchAssistant(person.context)).month).toMatchObject({ cost: 90, incomplete: false, suspendedUntil: null });

    // A missing charge never suspends on its own: it flags the month incomplete and alerts once.
    expect(await ask(person)).toBe("Fine.");
    expect(await ask(person)).toBe("Fine.");
    const month = (await getChurchAssistant(person.context)).month;
    expect(month).toMatchObject({ cost: 90, incomplete: true, suspendedUntil: null });
    const gap = (await subjects()).filter(([, , event]) => event === "gap");
    expect(gap.map(([to]) => to).toSorted()).toEqual([await adminEmail(admin), await adminEmail(person.actor)].toSorted());

    // The known BRL 10 reaches BRL 100: new requests are suspended until next month; the month stays incomplete.
    expect(await ask(person)).toBe("Fine.");
    expect((await getChurchAssistant(person.context)).month).toMatchObject({
        cost: 100,
        incomplete: true,
        suspendedUntil: "2029-04-01T00:00:00.000Z",
    });
    expect(await ask(person)).toMatchObject({ status: 403, code: "AI_BUDGET_SUSPENDED" });
    expect((await subjects()).filter(([, , event]) => event === "suspended")).toHaveLength(2);
});

it("lets a person's own e-mail go before the alerts to every Instance administrator, and still queues them all", async () => {
    await chargedInstance({
        op: "configure",
        usage: { currency: "BRL", limits: { tokens: null, amount: 100, alerts: [], suspend: true } },
    });
    const others = [];
    for (let i = 0; i < 12; i++) others.push(await createLogin({ role: "admin" }));
    const person = await assistantPerson();
    reporting({ tokens: 10 });
    await ask(person);
    await queueEmail({
        template: "church-invite",
        to: "invited@example.com",
        locale: "en",
        props: { name: "Bia", church: "Central", inviter: "Ana", url: "https://example.com/i/1" },
    });

    // As the worker takes them: one at a time
    const boss = await getBoss();
    const [next] = await boss.fetch<{ template: string; to: string }>("email.send");
    expect(next!.data).toMatchObject({ template: "church-invite", to: "invited@example.com" });
    const taken = await boss.fetch<{ template: string; to: string }>("email.send", { batchSize: 100 });
    const alerted = taken.filter(({ data }) => data.template === "assistant-budget-alert").map(({ data }) => data.to);
    expect(alerted).toHaveLength(13); // the 12 and the one who configured the Instance
    expect(alerted).toEqual(expect.arrayContaining(others.map(({ email }) => email)));
});

async function adminEmail(actor: { userId: string }) {
    return (await db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { email: true } })).email;
}

it("refuses a financial limit no model can enforce, while a token limit works without costs", async () => {
    const admin = await assistantInstance();
    await expect(changeAI(admin, { op: "configure", usage: { limits: { amount: 50 } } })).rejects.toMatchObject({
        status: 409,
        code: "AI_COSTS_UNREPORTED",
    });
    await changeAI(admin, { op: "configure", usage: { limits: { tokens: 10000, suspend: true } } });
    const person = await assistantPerson();
    await expect(updateChurchAssistant(person.context, { budget: { amount: 10 } })).rejects.toMatchObject({
        status: 409,
        code: "AI_COSTS_UNREPORTED",
    });
    await expect(updateChurchAssistant(person.context, { budget: { tokens: 20000 } })).rejects.toMatchObject({
        status: 400,
        code: "AI_BUDGET_ABOVE_CAP",
    });
    reporting({ tokens: 6000 }, { tokens: 4000 });
    expect(await ask(person)).toBe("Fine.");
    expect(await ask(person)).toBe("Fine.");
    expect((await getChurchAssistant(person.context)).month).toMatchObject({ tokens: 10000, suspendedUntil: "2029-04-01T00:00:00.000Z" });
    expect(await ask(person)).toMatchObject({ code: "AI_BUDGET_SUSPENDED" });

    // A sufficient increase restores it at once; reaching the new limit suspends it again.
    await changeAI(admin, { op: "configure", usage: { limits: { tokens: 12000 } } });
    reporting({ tokens: 2000 });
    expect(await ask(person)).toBe("Fine.");
    expect(await ask(person)).toMatchObject({ code: "AI_BUDGET_SUSPENDED" });

    // The next month restores the Church on its own.
    vi.setSystemTime(new Date("2029-04-01T00:00:01Z"));
    expect(await ask(person)).toBe("Fine.");
});

const period = { from: "2029-03-01", to: "2029-03-31" };

it("shows a zero charge as zero and a missing one as unavailable, and keeps the rate locked when recorded", async () => {
    const { actor: admin } = await chargedInstance({ op: "configure", usage: { currency: "BRL", rates: { USD: 5 } } }, "USD");
    const person = await assistantPerson();
    reporting({ tokens: 10, charge: 0 });
    await ask(person);
    let report = await churchUsageReport(person.context, period);
    expect(report.total).toMatchObject({ requests: 1, tokens: 10, cost: 0, incomplete: false });

    reporting({ tokens: 10, charge: 2 }, { tokens: 10 });
    await ask(person);
    // A later rate never changes what was recorded.
    await changeAI(admin, { op: "configure", usage: { rates: { USD: 6 } } });
    report = await churchUsageReport(person.context, period);
    expect(report.total).toMatchObject({ requests: 2, cost: 10, incomplete: false });
    await ask(person);
    report = await churchUsageReport(person.context, period);
    expect(report.total).toMatchObject({ requests: 3, cost: 10, incomplete: true });
    expect(report.daily).toEqual([expect.objectContaining({ date: "2029-03-05", requests: 3, cost: 10, incomplete: true })]);
    expect(report.features).toEqual([expect.objectContaining({ feature: "conversation", requests: 3 })]);
    expect(report.channels).toEqual([expect.objectContaining({ channel: "web", requests: 3 })]);
    expect(report.models).toEqual([expect.objectContaining({ provider: "openai", model: "test", requests: 3 })]);

    // A day with only a missing charge shows its cost as unavailable, never zero.
    vi.setSystemTime(new Date("2029-03-06T12:00:00Z"));
    reporting({ tokens: 10 });
    await ask(person);
    report = await churchUsageReport(person.context, period);
    expect(report.daily.at(-1)).toMatchObject({ date: "2029-03-06", cost: null, incomplete: true });
    expect(report.monthly).toEqual([expect.objectContaining({ month: "2029-03", requests: 4, cost: 10, incomplete: true })]);
});

it("keeps Instance usage apart from every Church and shows a Church only its own report", async () => {
    const admin = await assistantInstance();
    const person = await assistantPerson();
    const other = await assistantPerson();
    reporting({ tokens: 7 });
    await ask(person);

    const instance = await instanceUsageReport(admin, period);
    // The probes that verified the models are Instance usage.
    expect(instance.instance.requests).toBeGreaterThan(0);
    expect(instance.features.find((row) => row.feature === "probe")!.requests).toBe(instance.instance.requests);
    expect(instance.churches).toEqual([expect.objectContaining({ id: person.church.id, name: "Central Church", requests: 1, tokens: 7 })]);
    expect(instance.total.requests).toBe(instance.instance.requests + 1);
    expect((await churchUsageReport(person.context, period)).total).toMatchObject({ requests: 1, tokens: 7 });
    expect((await churchUsageReport(other.context, period)).total).toMatchObject({ requests: 0, cost: 0, incomplete: false });

    // A Church administrator never sees Instance usage, nor a Church they only belong to.
    await expect(instanceUsageReport(person.actor, period)).rejects.toMatchObject({ status: 403 });
    await linkLogin({ id: person.actor.userId }, other.church);
    await expect(churchUsageReport(await resolveChurchContext(person.actor, { id: other.church.id }), period)).rejects.toMatchObject({
        status: 403,
    });
    await expect(churchUsageReport(person.context, { from: "2029-03-31", to: "2029-03-01" })).rejects.toMatchObject({ status: 400 });
});

it("tells apart two Churches with the same name, in the report and in its files", async () => {
    const admin = await assistantInstance();
    const [one, other] = [await assistantPerson(), await assistantPerson()];
    reporting({ tokens: 7 }, { tokens: 8 });
    await ask(one);
    await ask(other);
    const report = await instanceUsageReport(admin, period);
    const slugs = [one.church.slug, other.church.slug].toSorted();
    expect(report.churches.map(({ name, slug }) => [name, slug])).toEqual(slugs.map((slug) => ["Central Church", slug]));
    const csv = await new Response((await usageFile(admin, report, "csv")).body as BodyInit).text();
    for (const slug of slugs) expect(csv).toContain(`Central Church · ${slug}`);
});

it("shows this month when a page asks for no period, and says why when it can't show the one asked for", () => {
    const month = { from: "2029-03-01", to: "2029-03-05" };
    expect(usagePeriod({ page: "2" })).toEqual({ period: month, refused: null });
    expect(usagePeriod({ from: "2029-01-01", to: "2029-01-31" })).toEqual({
        period: { from: "2029-01-01", to: "2029-01-31" },
        refused: null,
    });
    expect(usagePeriod({ from: "2029-01-31", to: "2029-01-01" })).toEqual({ period: month, refused: "REPORT_PERIOD_INVALID" });
    expect(usagePeriod({ from: "2027-01-01", to: "2029-01-01" })).toEqual({ period: month, refused: "REPORT_PERIOD_TOO_LONG" });
    expect(usagePeriod({ from: "yesterday" })).toEqual({ period: month, refused: "invalid" });
});

it("alerts a Church's administrators once per threshold and month", async () => {
    await chargedInstance({ op: "configure", usage: { limits: { tokens: 100, alerts: [50, 80] } } });
    const person = await assistantPerson();
    reporting({ tokens: 60 }, { tokens: 1 }, { tokens: 30 }, { tokens: 1 });
    await ask(person);
    await ask(person);
    await ask(person);
    const notices = await db.notification.findMany({
        where: { kind: "assistantBudget" },
        select: { content: true },
        orderBy: { createdAt: "asc" },
    });
    expect(notices.map(({ content }) => (content as { assistantBudget: unknown }).assistantBudget)).toEqual([
        { event: "threshold", percent: 50 },
        { event: "threshold", percent: 80 },
    ]);
    // Thresholds alone never suspend, and never e-mail the Instance administrators.
    expect(await ask(person)).toBe("Fine.");
    expect((await subjects()).filter(([, template]) => template === "assistant-budget-alert")).toHaveLength(2);
});

it("never adds up costs of another reporting currency, and refuses an amount limit it could not convert", async () => {
    const { actor: admin } = await chargedInstance({ op: "configure", usage: { currency: "BRL" } }, "USD");
    // USD charges with no USD → BRL rate can't be converted: an amount limit could never be enforced.
    await expect(changeAI(admin, { op: "configure", usage: { limits: { amount: 100 } } })).rejects.toMatchObject({
        code: "AI_COSTS_UNREPORTED",
    });
    await changeAI(admin, { op: "configure", usage: { rates: { USD: 5 } } });
    const person = await assistantPerson();
    reporting({ tokens: 10, charge: 2 }, { tokens: 10, charge: 3 });
    await ask(person);
    expect((await churchUsageReport(person.context, period)).total).toMatchObject({ cost: 10, incomplete: false });
    // In USD now: the BRL cost recorded before is left out of the total, which is incomplete.
    await changeAI(admin, { op: "configure", usage: { currency: "USD", rates: {} } });
    await ask(person);
    expect((await churchUsageReport(person.context, period)).total).toMatchObject({ requests: 2, cost: 3, incomplete: true });
    expect((await getChurchAssistant(person.context)).month).toMatchObject({ cost: 3, incomplete: true });
});

it("keeps a reporting gap open through calls a limit does not need, and records interrupted replies", async () => {
    await chargedInstance({ op: "configure", usage: { limits: { tokens: 1000 } } });
    const person = await assistantPerson();
    reporting({});
    await ask(person);
    const config = (await readAI()).config;
    const model = config.models[0]!;
    // A transcription reports no tokens: it neither closes nor reopens the gap.
    await recordUsage(config, model, { churchId: person.church.id, channel: "web", feature: "transcription", audioSeconds: 30 }, {});
    reporting({});
    await ask(person);
    expect((await subjects()).filter(([, , event]) => event === "gap")).toHaveLength(2);

    // A reply that breaks after its first text is a call too, its usage unknown, never a reporting gap.
    vi.mocked(stream).mockImplementation(async function* () {
        yield "Half";
        throw new ProviderError(false);
    });
    await ask(person);
    const report = await churchUsageReport(person.context, period);
    expect(report.total).toMatchObject({ requests: 4, incomplete: true });
    expect((await subjects()).filter(([, , event]) => event === "gap")).toHaveLength(2);
});

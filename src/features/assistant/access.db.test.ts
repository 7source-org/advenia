import { updatePreferences } from "@/features/preferences/service";
import { it, expect, vi } from "vitest";
import { administeredChurch, instanceAdministrator, linkLogin, regularLogin, apiKeyActorFor } from "@test/db/factories";
import { resolveChurchContext } from "@/features/churches/service";
import { updatePerson } from "@/features/persons/service";
import { invoke } from "@/lib/integrations/ai/client";
import { db } from "@/lib/db";
import {
    changeAI,
    getChurchAssistant,
    updateChurchAssistant,
    getAssistantAccess,
    listAssistantAccess,
    updateAssistantAccess,
} from "./service";

vi.mock("@/lib/integrations/ai/client", () => ({ invoke: vi.fn() }));
async function enable() {
    const { actor } = await instanceAdministrator();
    vi.mocked(invoke).mockResolvedValue({ text: "hello", tool: true });
    await changeAI(actor, { op: "save", id: "main", kind: "openai", model: "test", apiKey: "test" });
    for (const check of ["conversation", "tools"] as const) await changeAI(actor, { op: "probe", id: "main", check, acceptCharges: true });
    await changeAI(actor, { op: "configure", primary: "main", enabled: true });
    return actor;
}
it("keeps Gabriel and Daniel scoped to their Churches and restricts editing to their administrators", async () => {
    const a = await administeredChurch();
    const b = await administeredChurch();
    await expect(updateChurchAssistant(a.context, { enabled: true })).rejects.toMatchObject({ status: 409 });
    await enable();
    const before = await getChurchAssistant(a.context);
    expect(await updateChurchAssistant(a.context, { enabled: true, name: "Daniel" }, before.updatedAt)).toMatchObject({
        name: "Daniel",
        enabled: true,
    });
    await expect(updateChurchAssistant(a.context, { name: "Other" }, before.updatedAt)).rejects.toMatchObject({ status: 412 });
    for (const locale of ["en", "pt-BR", "es-419"] as const) {
        await updatePreferences(a.context.actor, { locale });
        await updatePreferences(b.context.actor, { locale });
        expect((await getChurchAssistant(a.context)).name).toBe("Daniel");
        expect((await getChurchAssistant(b.context)).name).toBe("Gabriel");
    }
    await expect(resolveChurchContext(a.context.actor, { id: b.church.id })).rejects.toMatchObject({ status: 404 });
    const member = await regularLogin();
    await linkLogin(member.login, a.church);
    const context = await resolveChurchContext(member.actor, { id: a.church.id });
    await expect(updateChurchAssistant(context, { name: "Other" })).rejects.toMatchObject({ status: 403 });
    await expect(getChurchAssistant(context)).rejects.toMatchObject({ status: 403 });
});
it("keeps acceptance and preferences separate from Church Consent and isolates Links", async () => {
    const instance = await enable();
    const a = await administeredChurch();
    const b = await administeredChurch();
    const { login, actor } = await regularLogin();
    const first = await linkLogin(login, a.church);
    const second = await linkLogin(login, b.church);
    await db.link.updateMany({ where: { personId: login.personId }, data: { consentState: "given", consentDate: new Date() } });
    for (const church of [a, b]) await updateChurchAssistant(church.context, { enabled: true });
    const state = await getAssistantAccess(actor, first.id);
    expect(state.eligible).toBe(false);
    expect(await updateAssistantAccess(actor, first.id, { accepted: true }, state.updatedAt)).toMatchObject({ eligible: true });
    await expect(updateAssistantAccess(actor, first.id, { accepted: false }, state.updatedAt)).rejects.toMatchObject({ status: 412 });
    for (const accepted of [true, false])
        await expect(updateAssistantAccess(apiKeyActorFor(login), first.id, { accepted })).rejects.toMatchObject({ status: 403 });
    await updateAssistantAccess(actor, first.id, { preferences: "Concise" });
    expect(await getAssistantAccess(actor, second.id)).toMatchObject({ eligible: false, preferences: null });
    expect(await getAssistantAccess(actor, first.id)).toMatchObject({ eligible: true, preferences: "Concise" });
    await updateChurchAssistant(a.context, { enabled: false });
    expect((await getAssistantAccess(actor, first.id)).eligible).toBe(false);
    await updateChurchAssistant(a.context, { enabled: true });
    await changeAI(instance, { op: "configure", enabled: false });
    expect((await getAssistantAccess(actor, first.id)).eligible).toBe(false);
    expect(await updateAssistantAccess(actor, first.id, { accepted: false })).toMatchObject({ preferences: null, accepted: false });
    await changeAI(instance, { op: "configure", enabled: true });
    expect((await updateAssistantAccess(actor, first.id, { accepted: true })).eligible).toBe(true);
});
it("only the current Guardian may authorize and the minor controls opt-out and private preferences", async () => {
    await enable();
    const { church, context } = await administeredChurch();
    const minor = await regularLogin();
    const first = await regularLogin();
    const second = await regularLogin();
    const { id } = await linkLogin(minor.login, church);
    await updateChurchAssistant(context, { enabled: true });
    const guardian = { name: "Guardian", email: first.login.email };
    await updatePerson(context, minor.login.personId, { guardian });
    await db.link.update({ where: { id }, data: { consentState: "given", consentDate: new Date() } });
    await expect(updateAssistantAccess(minor.actor, id, { accepted: true })).rejects.toMatchObject({ status: 403 });
    await expect(getAssistantAccess(second.actor, id)).rejects.toMatchObject({ status: 404 });
    const list = await listAssistantAccess(first.actor, { page: 1, pageSize: 20 });
    expect(list.data[0]).toMatchObject({ id, guardian: true });
    await updateAssistantAccess(first.actor, id, { accepted: true });
    expect((await getAssistantAccess(minor.actor, id)).eligible).toBe(true);
    await updateAssistantAccess(minor.actor, id, { preferences: "Private" });
    expect((await getAssistantAccess(first.actor, id)).preferences).toBeNull();
    expect(await updateAssistantAccess(minor.actor, id, { accepted: false })).toMatchObject({ eligible: false, preferences: null });
    await expect(updateAssistantAccess(minor.actor, id, { accepted: true })).rejects.toMatchObject({ status: 403 });
    await updateAssistantAccess(first.actor, id, { accepted: true });
    await expect(updateAssistantAccess(first.actor, id, { preferences: "No" })).rejects.toMatchObject({ status: 403 });
    expect((await updateAssistantAccess(minor.actor, id, { optOut: true })).eligible).toBe(false);
    await updateAssistantAccess(first.actor, id, { accepted: false });
    expect((await updateAssistantAccess(minor.actor, id, { optOut: false })).eligible).toBe(false);
    await updateAssistantAccess(first.actor, id, { accepted: true });
    await updatePerson(context, minor.login.personId, { guardian: { ...guardian, email: second.login.email } });
    expect(await getAssistantAccess(minor.actor, id)).toMatchObject({ accepted: false, eligible: false });
    await expect(updateAssistantAccess(first.actor, id, { accepted: true })).rejects.toMatchObject({ status: 404 });
    expect((await getAssistantAccess(second.actor, id)).accepted).toBe(false);
});

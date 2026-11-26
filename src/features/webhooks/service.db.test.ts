import { describe, expect, it } from "vitest";
import {
    type ChurchContext,
    deleteChurch,
    inviteToChurch,
    resolveChurchContext,
    updateChurch,
    updateChurchLogin,
} from "@/features/churches/service";
import { db } from "@/lib/db";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { deliverWebhook } from "@/lib/webhooks";
import { WEBHOOK_EVENT_TYPES, type WebhookEventType } from "@/lib/webhooks/events";
import { createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@/test/db/factories";
import { listWebhookDeliveriesQuery, listWebhookEndpointsQuery } from "./schemas";
import {
    createWebhookEndpoint,
    deleteWebhookEndpoint,
    getWebhookEndpoint,
    listWebhookDeliveries,
    listWebhookEndpoints,
    redeliverWebhook,
    sendTestWebhook,
    updateWebhookEndpoint,
} from "./service";

const receiver = { url: "https://hooks.example.com/advenia", description: null, events: ["church.updated" as const] };

/** A Church with one Church administrator, and the administrator's Church context. */
async function administeredChurch(name: string) {
    const church = await createChurchRow({ name });
    const admin = await regularLogin();
    await linkLogin(admin.login, church, { churchAdministrator: true });
    return { church, admin, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

/** Registers an endpoint of the Church subscribed to these events. */
const subscribe = (context: ChurchContext, events: WebhookEventType[]) =>
    createWebhookEndpoint(context, { url: "https://hooks.example.com/advenia", description: null, events });

/** What the endpoint was sent, oldest first: event type and payload. */
async function received(context: ChurchContext, endpointId: string) {
    const { data } = await listWebhookDeliveries(context, endpointId, listWebhookDeliveriesQuery.parse({ pageSize: 100 }));
    return data.reverse().map(({ eventType, payload }) => ({ eventType, payload }));
}

describe("webhook endpoints of a Church", () => {
    it("are listed only in their own Church: another Church's administrator neither lists nor opens them", async () => {
        const central = await administeredChurch("Central");
        const vilaNova = await administeredChurch("Vila Nova");

        const endpoint = await createWebhookEndpoint(central.context, receiver);

        const listed = await listWebhookEndpoints(central.context, listWebhookEndpointsQuery.parse({}));
        expect(listed.data.map((e) => e.id)).toEqual([endpoint.id]);
        expect((await listWebhookEndpoints(vilaNova.context, listWebhookEndpointsQuery.parse({}))).data).toEqual([]);
        await expect(getWebhookEndpoint(vilaNova.context, endpoint.id)).rejects.toMatchObject({
            status: 404,
            code: "WEBHOOK_NOT_FOUND",
        });
    });

    it("can't be changed, tested, deleted or redelivered from another Church", async () => {
        const central = await administeredChurch("Central");
        const vilaNova = await administeredChurch("Vila Nova");
        const endpoint = await subscribe(central.context, ["church.updated"]);
        await sendTestWebhook(central.context, endpoint.id);
        const [delivery] = (await listWebhookDeliveries(central.context, endpoint.id, listWebhookDeliveriesQuery.parse({}))).data;
        const notFound = { status: 404, code: "WEBHOOK_NOT_FOUND" };

        await expect(updateWebhookEndpoint(vilaNova.context, endpoint.id, { active: false })).rejects.toMatchObject(notFound);
        await expect(sendTestWebhook(vilaNova.context, endpoint.id)).rejects.toMatchObject(notFound);
        await expect(listWebhookDeliveries(vilaNova.context, endpoint.id, listWebhookDeliveriesQuery.parse({}))).rejects.toMatchObject(
            notFound,
        );
        await expect(redeliverWebhook(vilaNova.context, endpoint.id, delivery!.id)).rejects.toMatchObject({
            status: 404,
            code: "WEBHOOK_DELIVERY_NOT_FOUND",
        });
        await expect(deleteWebhookEndpoint(vilaNova.context, endpoint.id)).rejects.toMatchObject(notFound);
        await expect(getWebhookEndpoint(central.context, endpoint.id)).resolves.toMatchObject({ active: true });
    });

    it("are the Church administrators' alone: not a linked login's, not a read-only Instance administrator's", async () => {
        const { church, context } = await administeredChurch("Central");
        const endpoint = await subscribe(context, ["church.updated"]);
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const instance = await instanceAdministrator();

        for (const actor of [member.actor, instance.actor]) {
            const other = await resolveChurchContext(actor, { id: church.id });
            await expect(listWebhookEndpoints(other, listWebhookEndpointsQuery.parse({}))).rejects.toMatchObject({ status: 403 });
            await expect(getWebhookEndpoint(other, endpoint.id)).rejects.toMatchObject({ status: 403 });
            await expect(subscribe(other, ["church.updated"])).rejects.toMatchObject({ status: 403 });
            await expect(updateWebhookEndpoint(other, endpoint.id, { active: false })).rejects.toMatchObject({ status: 403 });
            await expect(deleteWebhookEndpoint(other, endpoint.id)).rejects.toMatchObject({ status: 403 });
        }
    });

    it("fail to update on a stale version and update on the current one", async () => {
        const { context } = await administeredChurch("Central");
        const endpoint = await subscribe(context, ["church.updated"]);
        const stale = new Date(endpoint.updatedAt.getTime() - 1000);

        await expect(updateWebhookEndpoint(context, endpoint.id, { active: false }, stale)).rejects.toMatchObject({ status: 412 });
        await expect(updateWebhookEndpoint(context, endpoint.id, { active: false }, endpoint.updatedAt)).resolves.toMatchObject({
            active: false,
        });
    });

    it("record their changes in the Church's audit log", async () => {
        const { context } = await administeredChurch("Central");
        const endpoint = await subscribe(context, ["church.updated"]);
        await updateWebhookEndpoint(context, endpoint.id, { active: false });
        await deleteWebhookEndpoint(context, endpoint.id);

        const { data } = await listChurchAuditLogs(context, listAuditLogsQuery.parse({ entityId: endpoint.id }));
        expect(data.map((entry) => entry.action).sort()).toEqual(["webhook.create", "webhook.delete", "webhook.update"]);
    });

    it("are deleted with their Church", async () => {
        const { church, context } = await administeredChurch("Vila Nova");
        await subscribe(context, ["church.updated"]);
        const instance = await instanceAdministrator();

        await deleteChurch(instance.actor, church.id, { name: "Vila Nova" });

        // No Church is left to list them through: the table is the only place they could remain
        await expect(db.webhookEndpoint.count({ where: { churchId: church.id } })).resolves.toBe(0);
    });
});

describe("events of a Church", () => {
    it("reach only that Church's subscribed endpoints, carrying its id", async () => {
        const central = await administeredChurch("Central");
        const vilaNova = await administeredChurch("Vila Nova");
        const subscribed = await subscribe(central.context, ["church.updated"]);
        const otherEvent = await subscribe(central.context, ["church.user_linked"]);
        const otherChurch = await subscribe(vilaNova.context, ["church.updated"]);

        await updateChurch(central.admin.actor, central.church.id, { name: "IASD Central" });

        expect(await received(central.context, subscribed.id)).toEqual([
            {
                eventType: "church.updated",
                payload: expect.objectContaining({
                    type: "church.updated",
                    churchId: central.church.id,
                    data: expect.objectContaining({ id: central.church.id, name: "IASD Central" }),
                }),
            },
        ]);
        expect(await received(central.context, otherEvent.id)).toEqual([]);
        expect(await received(vilaNova.context, otherChurch.id)).toEqual([]);
    });

    it("follow a login's access and role in the Church, with the login as the API shows it", async () => {
        const { context } = await administeredChurch("Central");
        const endpoint = await subscribe(context, [
            "church.user_linked",
            "church.user_deactivated",
            "church.administrator_added",
            "church.administrator_removed",
        ]);
        const member = await regularLogin({ name: "Bruno Lima" });

        await inviteToChurch(context, { email: member.login.email });
        await updateChurchLogin(context, member.login.id, { churchAdministrator: true });
        await updateChurchLogin(context, member.login.id, { churchAdministrator: false });
        await updateChurchLogin(context, member.login.id, { churchAdministrator: true });
        // Deactivating drops the role as part of the deactivation: one event, not two
        await updateChurchLogin(context, member.login.id, { active: false });
        await inviteToChurch(context, { email: member.login.email });

        const events = await received(context, endpoint.id);
        expect(events.map((e) => e.eventType)).toEqual([
            "church.user_linked",
            "church.administrator_added",
            "church.administrator_removed",
            "church.administrator_added",
            "church.user_deactivated",
            "church.user_linked",
        ]);
        expect(events[0]!.payload).toMatchObject({
            churchId: context.church.id,
            data: { id: member.login.id, name: "Bruno Lima", email: member.login.email, churchAdministrator: false, active: true },
        });
        expect(events[4]!.payload).toMatchObject({ data: { id: member.login.id, churchAdministrator: false, active: false } });
    });

    it("announce an unknown e-mail invited into the Church as a linked login", async () => {
        const { context } = await administeredChurch("Central");
        const endpoint = await subscribe(context, ["church.user_linked"]);

        const invited = await inviteToChurch(context, { email: "carla@example.com", name: "Carla" });

        expect(await received(context, endpoint.id)).toEqual([
            { eventType: "church.user_linked", payload: expect.objectContaining({ data: expect.objectContaining({ id: invited.id }) }) },
        ]);
    });
});

describe("a deactivated Church", () => {
    it("delivers its deactivation, then nothing until it is reactivated", async () => {
        const { church, context } = await administeredChurch("Central");
        const endpoint = await subscribe(context, [...WEBHOOK_EVENT_TYPES]);
        const instance = await instanceAdministrator();
        const member = await regularLogin();
        await linkLogin(member.login, church);

        await updateChurch(instance.actor, church.id, { active: false });
        // Rescuing the Church while it is deactivated (naming administrators) is allowed, and stays silent
        const inactive = await resolveChurchContext(instance.actor, { id: church.id });
        await updateChurchLogin(inactive, member.login.id, { churchAdministrator: true });
        await updateChurchLogin(inactive, instance.login.id, { churchAdministrator: true });
        await updateChurch(instance.actor, church.id, { active: true });

        expect((await received(context, endpoint.id)).map((e) => e.eventType)).toEqual(["church.deactivated", "church.reactivated"]);
    });

    it("doesn't send what was queued before it was deactivated", async () => {
        const { church, admin, context } = await administeredChurch("Central");
        const endpoint = await subscribe(context, ["church.updated"]);
        const instance = await instanceAdministrator();
        await updateChurch(admin.actor, church.id, { name: "IASD Central" });
        const [queued] = (await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}))).data;

        await updateChurch(instance.actor, church.id, { active: false });
        await deliverWebhook({ deliveryId: queued!.id });
        await updateChurch(instance.actor, church.id, { active: true });

        const [delivery] = (await listWebhookDeliveries(context, endpoint.id, listWebhookDeliveriesQuery.parse({}))).data;
        expect(delivery).toMatchObject({
            id: queued!.id,
            status: "failed",
            attempts: 0,
            lastError: expect.stringContaining("deactivated"),
        });
    });
});

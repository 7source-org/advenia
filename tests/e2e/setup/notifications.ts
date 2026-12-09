import { type APIRequestContext, expect } from "@playwright/test";
import { unique } from "./churches";

/**
 * Turns Require consent off in the Church (`api`: one of its administrators), creates a Ministry and assigns
 * `personId` to one Service per date, leaving each Schedule ready to publish. Returns the Ministry and Services.
 */
export async function draftAssignments(api: APIRequestContext, church: { id: string }, personId: string, dates: string[]) {
    const base = `/api/v1/churches/${church.id}`;
    expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
    const ministry = await (await api.post(`${base}/ministries`, { data: { name: `Music ${unique()}` } })).json();
    const positionId = `implicit:${ministry.id}`;
    const services = [];
    for (const localDate of dates) {
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: `Sabbath ${localDate}`,
                    localDate,
                    startTime: "09:00",
                    endTime: "10:30",
                    endsNextDay: false,
                    ministries: [{ ministryId: ministry.id, positions: [{ positionId }] }],
                },
            })
        ).json();
        const path = `${base}/schedules/${service.id}/${ministry.id}`;
        expect((await api.post(`${path}/assignments`, { data: { personId, positionId } })).status()).toBe(201);
        services.push(service);
    }
    return { ministry, services };
}

export async function publishAssignments(api: APIRequestContext, church: { id: string }, personId: string, dates: string[]) {
    const { ministry, services } = await draftAssignments(api, church, personId, dates);
    for (const service of services) {
        const path = `/api/v1/churches/${church.id}/schedules/${service.id}/${ministry.id}`;
        expect((await api.post(`${path}/publish`)).ok()).toBe(true);
    }
    return { ministry, services };
}

/** Waits until the signed-in login (`request`) has `count` unread Notifications (they go out after the quiet window). */
export async function waitForUnread(request: APIRequestContext, count: number) {
    await expect
        .poll(async () => (await (await request.get("/api/v1/me/notifications/unread-count")).json()).unread, {
            message: `${count} unread Notifications`,
            timeout: 30_000,
            intervals: [1000],
        })
        .toBe(count);
}

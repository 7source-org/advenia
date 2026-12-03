import { type APIRequestContext, expect, test } from "@playwright/test";
import { churchRunByNewLogin, unique } from "../setup/churches";
import { waitForEmail } from "../setup/mailpit";

/** A Church without Require consent, a Ministry and one Person without a login assigned to `dates` Services. */
async function scheduledPerson(api: APIRequestContext, church: { id: string }, dates: string[]) {
    const base = `/api/v1/churches/${church.id}`;
    expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);
    const music = await (await api.post(`${base}/ministries`, { data: { name: `Music ${unique()}` } })).json();
    const positionId = `implicit:${music.id}`;
    const email = `serve-${unique()}@example.com`;
    const person = await (await api.post(`${base}/persons`, { data: { name: "Grace Wanjiru", email } })).json();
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
                    ministries: [{ ministryId: music.id, positions: [{ positionId }] }],
                },
            })
        ).json();
        const path = `${base}/schedules/${service.id}/${music.id}`;
        expect((await api.post(`${path}/assignments`, { data: { personId: person.id, positionId } })).status()).toBe(201);
        services.push(service);
    }
    return { base, music, email, person, services };
}

test("publishing a month e-mails each scheduled Person once, listing every Assignment", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    try {
        const { base, music, email } = await scheduledPerson(api, church, ["2028-11-04", "2028-11-11"]);
        const preview = await (await api.get(`${base}/schedules/publish-preview?month=2028-11&ministryId=${music.id}`)).json();
        const published = await api.post(`${base}/schedules/publish-month`, {
            data: {
                month: "2028-11",
                ministryId: music.id,
                selection: preview.ready.map(({ scheduleId, fingerprint }: { scheduleId: string; fingerprint: string }) => ({
                    scheduleId,
                    fingerprint,
                })),
            },
        });
        expect(published.ok()).toBe(true);

        const message = await waitForEmail(email, { subject: new RegExp(`^${church.name}: your Schedule$`) });
        expect(message.Text).toContain("Hi Grace Wanjiru");
        expect(message.Text).toContain("Saturday, November 4");
        expect(message.Text).toContain("Saturday, November 11");
        expect(message.Text).toContain(music.name);
        // A Person without a login gets no link into the app
        expect(message.Text).not.toContain(`/${church.slug}`);
    } finally {
        await administrator.context.close();
    }
});

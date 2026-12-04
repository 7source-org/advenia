import { expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

// Conflicts: warnings while assigning, seen only by the Schedule's managers.

test("a leader sees who is unavailable in the picker and the editor, and a member reading the published Schedule sees no mark", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const [leader, member] = await Promise.all([newUserContext(browser, baseURL!), newUserContext(browser, baseURL!)]);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const leaderId = await linkToChurch(api, church, leader);
        await linkToChurch(api, church, member);
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        expect((await api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const pat = await (await api.post(`${base}/persons`, { data: { name: "Pat Away", phone: "+254712345691" } })).json();
        const ana = await (await api.post(`${base}/persons`, { data: { name: "Ana Here", phone: "+254712345692" } })).json();
        for (const { id } of [pat, ana]) {
            expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId: id } })).status()).toBe(201);
        }
        const recorded = await api.post(`${base}/persons/${pat.id}/unavailabilities`, {
            data: { kind: "dates", startDate: "2030-03-14", reason: "Surgery" },
        });
        expect(recorded.status()).toBe(201);
        const unavailability = await recorded.json();
        const positionId = `implicit:${sound.id}`;
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Thursday worship",
                    localDate: "2030-03-14",
                    startTime: "19:00",
                    endTime: "20:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId }] }],
                },
            })
        ).json();
        const path = `${base}/schedules/${service.id}/${sound.id}`;

        // The picker: available people first, Pat's state with the period and reason
        const page = await leader.context.newPage();
        await page.goto(`/${church.slug}/schedules/${service.id}/${sound.id}`);
        await page.getByRole("button", { name: "Add person" }).click();
        const picker = page.getByRole("dialog", { name: "Add person" });
        await expect(picker.getByText("Available people come first, then those already serving in this Ministry.")).toBeVisible();
        const patRow = picker.getByRole("listitem").filter({ hasText: "Pat Away" });
        await expect(patRow.getByText("Unavailable", { exact: true })).toBeVisible();
        await expect(patRow.getByText("Unavailable: Thursday, March 14 · All day")).toBeVisible();
        await expect(patRow.getByText("Reason: Surgery")).toBeVisible();
        await expect(picker.getByRole("listitem").filter({ hasText: "Ana Here" }).getByText("Available", { exact: true })).toBeVisible();
        const order = await picker
            .getByRole("button", { name: /^Add .+/ })
            .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
        expect(order.at(-1)).toBe("Add Pat Away");

        // Assigning in Conflict needs no justification; the editor marks it
        await picker.getByRole("button", { name: "Add Pat Away" }).click();
        await expect(page.getByText("Person assigned.")).toBeVisible();
        await expect(picker).toBeHidden();
        const patAssignment = page.getByRole("main");
        await expect(patAssignment.getByText("Unavailable: Thursday, March 14 · All day")).toBeVisible();
        await expect(patAssignment.getByText("Reason: Surgery")).toBeVisible();

        // API parity: the same Conflict on the Assignment and the candidate, for the leader
        const schedule = await (await leader.context.request.get(path)).json();
        expect(schedule.positions[0].assignments[0].conflicts).toEqual([{ kind: "unavailable", unavailabilityId: unavailability.id }]);
        const candidates = await (await leader.context.request.get(`${path}/candidates?search=Pat`)).json();
        expect(candidates.data).toEqual([
            expect.objectContaining({
                personId: pat.id,
                state: "unavailable",
                conflicts: [{ kind: "unavailable", unavailabilityId: unavailability.id }],
            }),
        ]);
        expect((await member.context.request.get(`${path}/candidates`)).status()).toBe(403);

        // Published: a member reads it without any mark, in the API and the browser
        expect((await api.post(`${path}/publish`)).ok()).toBe(true);
        const read = await (await member.context.request.get(path)).json();
        expect(read.positions[0].assignments[0]).not.toHaveProperty("conflicts");
        const memberPage = await member.context.newPage();
        await memberPage.goto(`/${church.slug}/schedules/${service.id}/${sound.id}`);
        // Pat awaits Consent: the member sees the place without the name, and no Conflict either way
        await expect(memberPage.getByText("Name unavailable")).toBeVisible();
        await expect(memberPage.getByText(/^Unavailable/)).toHaveCount(0);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), leader.context.close(), member.context.close()]);
    }
});

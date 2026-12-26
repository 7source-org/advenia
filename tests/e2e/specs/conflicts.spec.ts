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
        await expect(patRow.getByText("Unavailable: Thursday, March 14, 2030 · All day")).toBeVisible();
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
        // On the Assignment, and again in the Draft's list of Conflicts to review
        await expect(patAssignment.getByText("Unavailable: Thursday, March 14, 2030 · All day")).toHaveCount(2);
        await expect(patAssignment.getByText("Reason: Surgery")).toHaveCount(2);
        await expect(page.getByRole("region", { name: "Conflicts to review (1)" }).getByText("Pat Away · General")).toBeVisible();

        // API parity: the same Conflict on the Assignment and the candidate, for the leader
        const schedule = await (await leader.context.request.get(path)).json();
        expect(schedule.positions[0].assignments[0].conflicts).toEqual([{ kind: "unavailable", unavailabilityId: unavailability.id }]);
        const candidates = await (await leader.context.request.post(`${path}/candidates/search`, { data: { search: "Pat" } })).json();
        expect(candidates.data).toEqual([
            expect.objectContaining({
                personId: pat.id,
                state: "unavailable",
                // Already assigned here as well: the picker says so too
                conflicts: [
                    { kind: "unavailable", unavailabilityId: unavailability.id },
                    expect.objectContaining({ kind: "assigned", serviceId: service.id, ministryId: sound.id }),
                ],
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

test("a leader sees a double booking in another Ministry by its Ministry and Service, in the picker, the editor and the API", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const leaderId = await linkToChurch(api, church, leader);
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music" } })).json();
        expect((await api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const kim = await (await api.post(`${base}/persons`, { data: { name: "Kim Twice", phone: "+254712345693" } })).json();
        const service = async (name: string, startTime: string, endTime: string, ministry: { id: string }) =>
            (
                await api.post(`${base}/services`, {
                    data: {
                        name,
                        localDate: "2030-03-16",
                        startTime,
                        endTime,
                        endsNextDay: false,
                        ministries: [{ ministryId: ministry.id, positions: [{ positionId: `implicit:${ministry.id}` }] }],
                    },
                })
            ).json();
        const worship = await service("Sabbath worship", "09:00", "11:00", sound);
        const choir = await service("Choir rehearsal", "10:30", "11:30", music);
        // Music's Draft, not yet published, already counts for Sound's leader
        const musicDraft = await api.post(`${base}/schedules/${choir.id}/${music.id}/assignments`, {
            data: { personId: kim.id, positionId: `implicit:${music.id}` },
        });
        expect(musicDraft.status()).toBe(201);
        const choirAssignment = (await musicDraft.json()).positions[0].assignments[0];

        const page = await leader.context.newPage();
        await page.goto(`/${church.slug}/schedules/${worship.id}/${sound.id}`);
        await page.getByRole("button", { name: "Add person" }).click();
        const picker = page.getByRole("dialog", { name: "Add person" });
        const kimRow = picker.getByRole("listitem").filter({ hasText: "Kim Twice" }).last();
        await expect(kimRow.getByText("Serving elsewhere")).toBeVisible();
        await expect(kimRow.getByText("Also serving in Music, Choir rehearsal")).toBeVisible();
        await picker.getByRole("button", { name: "Add Kim Twice" }).click();
        await expect(picker).toBeHidden();
        await expect(page.getByRole("main").getByText("Also serving in Music, Choir rehearsal")).toHaveCount(2);

        // API parity: each Assignment points at the other, by Ministry and Service, never the Position
        const schedule = await (await leader.context.request.get(`${base}/schedules/${worship.id}/${sound.id}`)).json();
        const worshipAssignment = schedule.positions[0].assignments[0];
        expect(worshipAssignment.conflicts).toEqual([
            {
                kind: "assigned",
                assignmentId: choirAssignment.id,
                ministryId: music.id,
                ministryName: "Music",
                serviceId: choir.id,
                serviceName: "Choir rehearsal",
            },
        ]);
        const fromMusic = await (await api.get(`${base}/schedules/${choir.id}/${music.id}`)).json();
        expect(fromMusic.positions[0].assignments[0].conflicts).toEqual([
            expect.objectContaining({ kind: "assigned", assignmentId: worshipAssignment.id, ministryId: sound.id, serviceId: worship.id }),
        ]);
        const candidates = await (
            await leader.context.request.post(`${base}/schedules/${worship.id}/${sound.id}/candidates/search`, { data: { search: "Kim" } })
        ).json();
        expect(candidates.data[0]).toMatchObject({ personId: kim.id, state: "assigned" });
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator.context.close(), leader.context.close()]);
    }
});

test("a leader reviews Conflicts in the publish previews and the month, the person sees theirs on Home, a member sees none", async ({
    request,
    browser,
    baseURL,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const [leader, lee, member] = await Promise.all([
        newUserContext(browser, baseURL!),
        newUserContext(browser, baseURL!, {}, "Lee Busy"),
        newUserContext(browser, baseURL!),
    ]);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    try {
        const leaderId = await linkToChurch(api, church, leader);
        const leeId = await linkToChurch(api, church, lee);
        await linkToChurch(api, church, member);
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
        expect((await api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);
        const declared = await lee.context.request.post("/api/v1/me/unavailabilities", {
            data: { kind: "dates", startDate: "2030-03-20" },
        });
        expect(declared.status()).toBe(201);
        const unavailability = await declared.json();
        const service = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Wednesday prayer",
                    localDate: "2030-03-20",
                    startTime: "19:00",
                    endTime: "20:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId: `implicit:${sound.id}` }] }],
                },
            })
        ).json();
        const path = `${base}/schedules/${service.id}/${sound.id}`;
        expect((await api.post(`${path}/assignments`, { data: { personId: leeId, positionId: `implicit:${sound.id}` } })).status()).toBe(
            201,
        );
        const conflict = { kind: "unavailable", unavailabilityId: unavailability.id };

        // The one-Schedule preview: the Draft lists its Conflicts and stays ready to publish
        const page = await leader.context.newPage();
        await page.goto(`/${church.slug}/schedules/${service.id}/${sound.id}`);
        const review = page.getByRole("region", { name: "Conflicts to review (1)" });
        await expect(review.getByText("They don’t block publishing.")).toBeVisible();
        await expect(review.getByText("Unavailable: Wednesday, March 20, 2030 · All day")).toBeVisible();
        const draft = await (await leader.context.request.get(path)).json();
        expect(draft).toMatchObject({ canPublish: true, conflicts: [{ person: { personId: leeId }, conflicts: [conflict] }] });

        // The month: a count per Service for the managers, and the month preview lists the Conflicts
        await page.goto(`/${church.slug}/schedules?month=2030-03`);
        await expect(page.getByText("1 Conflict", { exact: true })).toBeVisible();
        const month = await (await leader.context.request.get(`${base}/schedules?month=2030-03`)).json();
        expect(month.data[0].ministries).toEqual([expect.objectContaining({ ministryId: sound.id, conflictCount: 1 })]);
        const preview = await (
            await leader.context.request.get(`${base}/schedules/publish-preview?month=2030-03&ministryId=${sound.id}`)
        ).json();
        expect(preview.ready).toEqual([
            expect.objectContaining({ serviceId: service.id, conflicts: [expect.objectContaining({ conflicts: [conflict] })] }),
        ]);
        await page.getByRole("button", { name: "Publish month" }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog.getByText("Conflicts to review (1)")).toBeVisible();
        await expect(dialog.getByText("Unavailable then")).toBeVisible();
        await dialog.getByRole("button", { name: "Publish 1 Schedule" }).click();
        await expect(dialog).toBeHidden();

        // The person sees their own Conflict on Home and in my-assignments
        const home = await lee.context.newPage();
        await home.goto(`/${church.slug}`);
        await expect(home.getByRole("region", { name: "Your upcoming Assignments" }).getByText("You are unavailable then")).toBeVisible();
        const mine = await (await lee.context.request.get(`${base}/schedules/my-assignments`)).json();
        expect(mine.data[0].conflicts).toEqual([conflict]);

        // A member sees no count and no mark
        const memberMonth = await (await member.context.request.get(`${base}/schedules?month=2030-03`)).json();
        expect(memberMonth.data[0].ministries[0]).not.toHaveProperty("conflictCount");
        expect((await (await member.context.request.get(path)).json()).conflicts).toBeUndefined();
        const memberPage = await member.context.newPage();
        await memberPage.goto(`/${church.slug}/schedules?month=2030-03`);
        await expect(memberPage.getByText("Wednesday prayer")).toBeVisible();
        await expect(memberPage.getByText(/Conflict/)).toHaveCount(0);
    } finally {
        await request.delete(base, { data: { name: church.name } });
        await Promise.all([administrator, leader, lee, member].map(({ context }) => context.close()));
    }
});

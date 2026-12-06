import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

async function createKey(page: Page, access: "Read only" | "Read and write" = "Read and write") {
    await page.goto("/api-keys");
    await page.getByRole("button", { name: "New API key" }).click();
    await page.getByLabel("Name").fill(`Swaps ${Date.now()}`);
    if (access === "Read only") {
        await page.getByLabel("Access").click();
        await page.getByRole("option", { name: access }).click();
    }
    await page.getByRole("button", { name: "Create key" }).click();
    const key = await page.getByLabel("Key", { exact: true }).inputValue();
    await page.getByRole("button", { name: "Done" }).click();
    return key;
}

async function setupSwapChurch(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    // Disable requireConsent so linked users can participate immediately in swap flows
    expect((await api.patch(base, { data: { requireConsent: false } })).ok()).toBe(true);

    const [alice, bob, carol] = await Promise.all([
        newUserContext(browser, baseURL, {}, "Alice Swap"),
        newUserContext(browser, baseURL, {}, "Bob Swap"),
        newUserContext(browser, baseURL, {}, "Carol Swap"),
    ]);
    const aliceId = await linkToChurch(api, church, alice);
    const bobId = await linkToChurch(api, church, bob);
    const carolId = await linkToChurch(api, church, carol);

    const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound" } })).json();
    const operator = await (
        await api.post(`${base}/ministries/${sound.id}/positions`, { data: { name: "Operator", defaultCoverage: 1 } })
    ).json();
    const projection = await (
        await api.post(`${base}/ministries/${sound.id}/positions`, { data: { name: "Projection", defaultCoverage: 1 } })
    ).json();

    // Alice and Carol serve in Sound; Bob is assigned ad-hoc (eligible for Swap, not Handover)
    for (const personId of [aliceId, carolId]) {
        expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId } })).status()).toBe(201);
    }

    const createAndPublish = async (name: string, localDate: string, assignments: { personId: string; positionId: string }[]) => {
        const svc = await (
            await api.post(`${base}/services`, {
                data: {
                    name,
                    localDate,
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: sound.id, positions: [{ positionId: operator.id }, { positionId: projection.id }] }],
                },
            })
        ).json();
        for (const a of assignments) {
            expect((await api.post(`${base}/schedules/${svc.id}/${sound.id}/assignments`, { data: a })).status()).toBe(201);
        }
        const pub = await (await api.post(`${base}/schedules/${svc.id}/${sound.id}/publish`)).json();
        return { service: svc, schedule: pub };
    };

    const s1 = await createAndPublish("Sabbath week 1", "2029-06-02", [{ personId: aliceId, positionId: operator.id }]);
    const s2 = await createAndPublish("Sabbath week 2", "2029-06-09", [{ personId: bobId, positionId: projection.id }]);
    const s3 = await createAndPublish("Sabbath week 3", "2029-06-16", [{ personId: aliceId, positionId: operator.id }]);

    const findAssignment = (
        schedule: { positions: { assignments: { id: string; person: { personId: string } | null }[] }[] },
        personId: string,
    ) => schedule.positions.flatMap((p) => p.assignments).find((a) => a.person?.personId === personId)!;

    return {
        church,
        base,
        administrator,
        sound,
        operator,
        projection,
        alice,
        bob,
        carol,
        aliceId,
        bobId,
        carolId,
        s1,
        s2,
        s3,
        aliceAssign1: findAssignment(s1.schedule, aliceId),
        bobAssign2: findAssignment(s2.schedule, bobId),
        aliceAssign3: findAssignment(s3.schedule, aliceId),
        close: () => Promise.all([administrator, alice, bob, carol].map(({ context }) => context.close())),
    };
}

test("proposes a Swap and a Handover from /<church>/swaps and inspects the split view", async ({ request, browser, baseURL }) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const alicePage = await f.alice.context.newPage();
        await alicePage.goto(`/${f.church.slug}`);
        await alicePage.getByRole("link", { name: "Swaps and handovers" }).click();
        await expect(alicePage.getByRole("heading", { level: 1, name: "Swaps and handovers" })).toBeVisible();
        await expect(alicePage.getByText("No Swap or Handover requests here yet.")).toBeVisible();

        // Propose a Swap via inline 2-column Composer
        await alicePage.getByRole("button", { name: "New request" }).click();
        await expect(alicePage.getByRole("heading", { level: 1, name: "New Swap or Handover request" })).toBeVisible();
        await alicePage.getByRole("button", { name: /Bob Swap/ }).click();
        await alicePage.getByLabel("Reason (optional)").fill("Out of town that Sabbath");
        await expect(alicePage.getByText("24/200")).toBeVisible();
        await alicePage.getByRole("button", { name: "Send request" }).click();
        await expect(alicePage.getByText("Request sent.")).toBeVisible();

        // Split view shows detail, Before & After, reason and timeline, and URL carries ?request=
        await expect(alicePage).toHaveURL(/\/swaps\?request=/);
        await expect(alicePage.getByRole("heading", { level: 2, name: "Alice Swap → Bob Swap" })).toBeVisible();
        await expect(alicePage.getByText("Out of town that Sabbath")).toBeVisible();
        await expect(alicePage.getByRole("heading", { level: 3, name: "Before and after" })).toBeVisible();
        await expect(alicePage.getByRole("heading", { level: 3, name: "Timeline" })).toBeVisible();

        // Bob opens /<church>/swaps and sees the awaiting-answer indicator dot and detail
        const bobPage = await f.bob.context.newPage();
        await bobPage.goto(`/${f.church.slug}/swaps`);
        await expect(bobPage.getByRole("heading", { level: 2, name: "Alice Swap → Bob Swap" })).toBeVisible();
        await expect(bobPage.getByTitle("Awaiting your answer")).toBeVisible();
        await expect(bobPage.getByText("Out of town that Sabbath")).toBeVisible();

        // Alice proposes a Handover for her remaining Assignment (Sabbath week 3 -> Carol)
        await alicePage.getByRole("button", { name: "New request" }).click();
        await alicePage.getByRole("button", { name: "Handover", exact: true }).click();
        await alicePage.getByRole("button", { name: "Carol Swap", exact: true }).click();
        await alicePage.getByRole("button", { name: "Send request" }).click();
        await expect(alicePage.getByRole("heading", { level: 2, name: "Alice Swap → Carol Swap" })).toBeVisible();

        // Filter Pending vs History
        await alicePage.getByRole("link", { name: "History", exact: true }).click();
        await expect(alicePage.getByText("No Swap or Handover requests here yet.")).toBeVisible();
        await alicePage.getByRole("link", { name: "Pending", exact: true }).click();
        await expect(alicePage.getByText("Alice Swap → Bob Swap").first()).toBeVisible();
    } finally {
        await f.close();
    }
});

test("Swaps API parity with session and API keys (200, 201, 400, 401, 403, 404, 409)", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    const anonymous = await playwright.request.newContext({ baseURL, ...signedOut });
    try {
        const swapsUrl = `${f.base}/swaps`;

        // 401 signed out & invalid API key
        expect((await anonymous.get(swapsUrl)).status()).toBe(401);
        expect((await anonymous.get(swapsUrl, { headers: { "x-api-key": "invalid-key" } })).status()).toBe(401);

        // 400 invalid query/body
        expect((await f.alice.context.request.get(`${swapsUrl}/options?assignmentId=not-a-uuid`)).status()).toBe(400);
        expect(
            (
                await f.alice.context.request.post(swapsUrl, {
                    data: {
                        kind: "handover",
                        requesterAssignmentId: f.aliceAssign1.id,
                        requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                        recipientPersonId: f.carolId,
                        reason: "x".repeat(201),
                    },
                })
            ).status(),
        ).toBe(400);

        // 403 options / create for someone else's Assignment
        expect((await f.bob.context.request.get(`${swapsUrl}/options?assignmentId=${f.aliceAssign1.id}`)).status()).toBe(403);
        expect(
            (
                await f.administrator.context.request.post(swapsUrl, {
                    data: {
                        kind: "handover",
                        requesterAssignmentId: f.aliceAssign1.id,
                        requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                        recipientPersonId: f.carolId,
                    },
                })
            ).status(),
        ).toBe(403);

        // 200 options
        const optsRes = await f.alice.context.request.get(`${swapsUrl}/options?assignmentId=${f.aliceAssign1.id}`);
        expect(optsRes.status()).toBe(200);
        const opts = await optsRes.json();
        expect(opts.blocker).toBeNull();
        expect(opts.swapTargets.map((t: { assignmentId: string }) => t.assignmentId)).toEqual([f.bobAssign2.id]);
        expect(opts.handoverRecipients.map((r: { personId: string }) => r.personId)).toEqual([f.carolId]);

        // 409 stale publishedAt
        const staleRes = await f.alice.context.request.post(swapsUrl, {
            data: {
                kind: "handover",
                requesterAssignmentId: f.aliceAssign1.id,
                requesterSchedulePublishedAt: "2020-01-01T00:00:00.000Z",
                recipientPersonId: f.carolId,
            },
        });
        expect(staleRes.status()).toBe(409);
        expect((await staleRes.json()).error.code).toBe("SCHEDULE_PUBLICATION_CHANGED");

        // 409 ineligible handover recipient (Bob is not in MinistryPerson)
        const ineligibleRes = await f.alice.context.request.post(swapsUrl, {
            data: {
                kind: "handover",
                requesterAssignmentId: f.aliceAssign1.id,
                requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                recipientPersonId: f.bobId,
            },
        });
        expect(ineligibleRes.status()).toBe(409);
        expect((await ineligibleRes.json()).error.code).toBe("SWAP_RECIPIENT_INELIGIBLE");

        // API key: read-only key reads (200) and is rejected on POST (403); write key creates (201)
        const alicePage = await f.alice.context.newPage();
        const [writeKey, readKey] = [await createKey(alicePage), await createKey(alicePage, "Read only")];
        const asKey = (key: string) => playwright.request.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": key } });
        const [writeApi, readApi] = await Promise.all([asKey(writeKey), asKey(readKey)]);
        try {
            expect((await readApi.get(swapsUrl)).status()).toBe(200);
            expect(
                (
                    await readApi.post(swapsUrl, {
                        data: {
                            kind: "swap",
                            requesterAssignmentId: f.aliceAssign1.id,
                            requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                            targetAssignmentId: f.bobAssign2.id,
                            targetSchedulePublishedAt: f.s2.schedule.publishedAt,
                        },
                    })
                ).status(),
            ).toBe(403);

            const createdRes = await writeApi.post(swapsUrl, {
                data: {
                    kind: "swap",
                    requesterAssignmentId: f.aliceAssign1.id,
                    requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                    targetAssignmentId: f.bobAssign2.id,
                    targetSchedulePublishedAt: f.s2.schedule.publishedAt,
                    reason: "API swap",
                },
            });
            expect(createdRes.status()).toBe(201);
            const created = await createdRes.json();

            // 409 duplicate pending on same Assignment
            const dupRes = await writeApi.post(swapsUrl, {
                data: {
                    kind: "handover",
                    requesterAssignmentId: f.aliceAssign1.id,
                    requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                    recipientPersonId: f.carolId,
                },
            });
            expect(dupRes.status()).toBe(409);
            expect((await dupRes.json()).error.code).toBe("SWAP_ALREADY_PENDING");

            // 200 list and detail for participants; 404 for non-participant Carol
            expect((await readApi.get(`${swapsUrl}/${created.id}`)).status()).toBe(200);
            expect((await f.bob.context.request.get(`${swapsUrl}/${created.id}`)).status()).toBe(200);
            expect((await f.carol.context.request.get(`${swapsUrl}/${created.id}`)).status()).toBe(404);
        } finally {
            await Promise.all([writeApi.dispose(), readApi.dispose()]);
        }
    } finally {
        await Promise.all([f.close(), anonymous.dispose()]);
    }
});

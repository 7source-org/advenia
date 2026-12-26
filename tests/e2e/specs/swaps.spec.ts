import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import { versesIn } from "../../helpers/verses";
import { expectAccessible } from "../setup/axe";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { withoutConnection } from "../setup/lost-connection";
import { waitForEmail } from "../setup/mailpit";
import { rendersDuring } from "../setup/renders";
import { newUserContext, setSessionExpiry } from "../setup/users";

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

async function setupSwapChurch(request: APIRequestContext, browser: Browser, baseURL: string, firstService = "Sabbath week 1") {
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

    const s1 = await createAndPublish(firstService, "2029-06-02", [{ personId: aliceId, positionId: operator.id }]);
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
        await alicePage.getByRole("link", { name: "New request" }).click();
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
        await alicePage.getByRole("link", { name: "New request" }).click();
        await alicePage.getByRole("button", { name: "Handover", exact: true }).click();
        await alicePage.getByRole("button", { name: "Carol Swap", exact: true }).click();
        await alicePage.getByRole("button", { name: "Send request" }).click();
        await expect(alicePage.getByRole("heading", { level: 2, name: "Alice Swap → Carol Swap" })).toBeVisible();

        // Filter Pending vs History
        await alicePage.getByRole("link", { name: "History", exact: true }).click();
        await expect(alicePage.getByText("No request matches this filter.")).toBeVisible();
        await alicePage.getByRole("link", { name: "Clear filters" }).click();
        await expect(alicePage).toHaveURL(`/${f.church.slug}/swaps`);
        await expect(alicePage.getByText("Alice Swap → Carol Swap").first()).toBeVisible();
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

            // API parity: /accept, /refuse, /withdraw (read key -> 403, wrong party -> 403, non-participant -> 404, write/session -> 200, terminal -> 409)
            expect((await readApi.post(`${swapsUrl}/${created.id}/withdraw`)).status()).toBe(403);
            expect((await f.alice.context.request.post(`${swapsUrl}/${created.id}/accept`)).status()).toBe(403);
            expect((await f.bob.context.request.post(`${swapsUrl}/${created.id}/withdraw`)).status()).toBe(403);
            expect((await f.carol.context.request.post(`${swapsUrl}/${created.id}/accept`)).status()).toBe(404);

            const withdrawnRes = await writeApi.post(`${swapsUrl}/${created.id}/withdraw`);
            expect(withdrawnRes.status()).toBe(200);
            expect((await withdrawnRes.json()).status).toBe("withdrawn");
            expect((await f.bob.context.request.post(`${swapsUrl}/${created.id}/accept`)).status()).toBe(409);

            // Re-propose Handover -> refuse via API
            const h1 = await (
                await writeApi.post(swapsUrl, {
                    data: {
                        kind: "handover",
                        requesterAssignmentId: f.aliceAssign1.id,
                        requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                        recipientPersonId: f.carolId,
                    },
                })
            ).json();
            const refusedRes = await f.carol.context.request.post(`${swapsUrl}/${h1.id}/refuse`);
            expect(refusedRes.status()).toBe(200);
            expect((await refusedRes.json()).status).toBe("refused");

            // Re-propose Swap -> accept via API
            const swap2 = await (
                await writeApi.post(swapsUrl, {
                    data: {
                        kind: "swap",
                        requesterAssignmentId: f.aliceAssign1.id,
                        requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                        targetAssignmentId: f.bobAssign2.id,
                        targetSchedulePublishedAt: f.s2.schedule.publishedAt,
                    },
                })
            ).json();
            const acceptedRes = await f.bob.context.request.post(`${swapsUrl}/${swap2.id}/accept`);
            expect(acceptedRes.status()).toBe(200);
            const accepted = await acceptedRes.json();
            expect(accepted.status).toBe("accepted");
            expect(accepted.resultRequesterAssignmentId).toBeTruthy();
            expect(accepted.resultRecipientAssignmentId).toBeTruthy();
        } finally {
            await Promise.all([writeApi.dispose(), readApi.dispose()]);
        }
    } finally {
        await Promise.all([f.close(), anonymous.dispose()]);
    }
});

test("a stale link says what is not available and selects nothing else", async ({ request, browser, baseURL }) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const handOver = async (from: typeof f.alice, assignmentId: string, publishedAt: string, recipientPersonId: string) => {
            const response = await from.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "handover",
                    requesterAssignmentId: assignmentId,
                    requesterSchedulePublishedAt: publishedAt,
                    recipientPersonId,
                },
            });
            expect(response.status()).toBe(201);
            return (await response.json()) as { id: string };
        };
        const toCarol = await handOver(f.alice, f.aliceAssign1.id, f.s1.schedule.publishedAt, f.carolId);
        const toAlice = await handOver(f.bob, f.bobAssign2.id, f.s2.schedule.publishedAt, f.aliceId);
        const swaps = `/${f.church.slug}/swaps`;

        // A request that does not exist and one between other people read the same; the list stays, with nothing selected
        const carolPage = await f.carol.context.newPage();
        const listed = carolPage.getByRole("link", { name: /Alice Swap → Carol Swap/ });
        for (const id of ["00000000-0000-7000-8000-000000000000", "not-an-id", toAlice.id]) {
            await carolPage.goto(`${swaps}?request=${id}`);
            await expect(carolPage.getByText("This request is not available to you.")).toBeVisible();
            await expect(listed).toBeVisible();
            await expect(listed).not.toHaveAttribute("aria-current");
            await expect(carolPage.getByRole("button", { name: "Accept handover" })).toHaveCount(0);
        }

        // A valid link still opens its request
        await carolPage.goto(`${swaps}?request=${toCarol.id}`);
        await expect(carolPage.getByRole("heading", { level: 2, name: "Alice Swap → Carol Swap" })).toBeVisible();
        await expect(listed).toHaveAttribute("aria-current", "true");
        await expect(carolPage.getByRole("button", { name: "Accept handover" })).toBeVisible();

        // An Assignment that already has a request: the composer says so and preselects no other
        const alicePage = await f.alice.context.newPage();
        const ownAssignment = alicePage.getByRole("combobox", { name: "1. Your Assignment" });
        await alicePage.goto(`${swaps}?new=1&assignmentId=${f.aliceAssign1.id}&kind=swap`);
        await expect(alicePage.getByText("The Assignment you chose can no longer be swapped or handed over.")).toBeVisible();
        await expect(ownAssignment).toContainText("Choose an Assignment");
        await expectAccessible(alicePage, { label: "composer from a stale link" });

        // A colleague's Assignment that stopped being eligible is reported, and the person's own stays chosen
        const target = `kind=swap&targetAssignmentId=${f.bobAssign2.id}&ministryId=${f.sound.id}`;
        await alicePage.goto(`${swaps}?new=1&${target}&assignmentId=${f.aliceAssign3.id}`);
        await expect(alicePage.getByText("The colleague’s Assignment you chose is not available for a Swap with yours.")).toBeVisible();
        await expect(ownAssignment).toContainText("Sabbath week 3");

        // With nothing at all to offer, it says that too
        const bobPage = await f.bob.context.newPage();
        await bobPage.goto(`${swaps}?new=1&assignmentId=${f.bobAssign2.id}&kind=handover`);
        await expect(bobPage.getByText("The Assignment you chose can no longer be swapped or handed over.")).toBeVisible();
        await expect(bobPage.getByText("You have no Assignment that can be swapped or handed over now.")).toBeVisible();
        await bobPage.getByRole("link", { name: "Back to requests" }).click();
        await expect(bobPage.getByRole("heading", { level: 1, name: "Swaps and handovers" })).toBeVisible();
    } finally {
        await f.close();
    }
});

test("follows the address with the composer open, and sends no reason of a request that is not open", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const send = async (from: typeof f.alice, data: object) => {
            const response = await from.context.request.post(`${f.base}/swaps`, { data });
            expect(response.status()).toBe(201);
            return (await response.json()) as { id: string };
        };
        const handover = await send(f.alice, {
            kind: "handover",
            requesterAssignmentId: f.aliceAssign1.id,
            requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
            recipientPersonId: f.carolId,
            reason: "Planted reason sent",
        });
        const received = await send(f.bob, {
            kind: "swap",
            requesterAssignmentId: f.bobAssign2.id,
            requesterSchedulePublishedAt: f.s2.schedule.publishedAt,
            targetAssignmentId: f.aliceAssign3.id,
            targetSchedulePublishedAt: f.s3.schedule.publishedAt,
            reason: "Planted reason received",
        });
        const swaps = `/${f.church.slug}/swaps`;

        // The page carries the reason of the request that is open, and of no other
        const html = async (path: string) => (await f.alice.context.request.get(path)).text();
        const open = await html(`${swaps}?request=${received.id}`);
        expect(open).toContain("Planted reason received");
        expect(open).not.toContain("Planted reason sent");
        const composer = await html(`${swaps}?new=1`);
        expect(composer).toContain("New Swap or Handover request");
        expect(composer).not.toContain("Planted reason");
        // The Home shows the reason of a request received, never of one sent
        const home = await html(`/${f.church.slug}`);
        expect(home).toContain("Planted reason received");
        expect(home).not.toContain("Planted reason sent");

        // The bell opens the request over the composer
        await expect
            .poll(async () =>
                (await (await f.alice.context.request.get("/api/v1/me/notifications?unread=true")).json()).data.map(
                    ({ kind }: { kind: string }) => kind,
                ),
            )
            .toContain("swapRequested");
        const page = await f.alice.context.newPage();
        const composerTitle = page.getByRole("heading", { level: 1, name: "New Swap or Handover request" });
        await page.goto(`${swaps}?new=1`);
        await expect(composerTitle).toBeVisible();
        await page.getByRole("button", { name: /Notifications, \d+ unread/ }).click();
        await page.getByRole("menuitem", { name: /Swap request received/ }).click();
        await expect(page).toHaveURL(new RegExp(`/swaps\\?request=${received.id}$`));
        await expect(page.getByRole("heading", { level: 2, name: "Bob Swap → Alice Swap" })).toBeVisible();
        await expect(composerTitle).toHaveCount(0);

        // So does the menu, with the list
        await page.goto(`${swaps}?new=1`);
        await expect(composerTitle).toBeVisible();
        await page.getByRole("link", { name: "Swaps and handovers", exact: true }).click();
        await expect(page.getByRole("heading", { level: 1, name: "Swaps and handovers" })).toBeVisible();
        await expect(page.getByRole("link", { name: /Alice Swap → Carol Swap/ })).toHaveAttribute(
            "href",
            `${swaps}?request=${handover.id}`,
        );
    } finally {
        await f.close();
    }
});

test("the composer has an address, says what is missing and what could not be read", async ({ request, browser, baseURL }) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const swaps = `/${f.church.slug}/swaps`;
        const page = await f.alice.context.newPage();
        const composerTitle = page.getByRole("heading", { level: 1, name: "New Swap or Handover request" });
        const listTitle = page.getByRole("heading", { level: 1, name: "Swaps and handovers" });

        // Back returns to the list, and a reload keeps the composer
        await page.goto(swaps);
        await page.getByRole("link", { name: "New request" }).click();
        await expect(composerTitle).toBeVisible();
        await expect(page).toHaveURL(`${swaps}?new=1`);
        await page.goBack();
        await expect(listTitle).toBeVisible();
        await page.goForward();
        await page.reload();
        await expect(composerTitle).toBeVisible();

        // Sent without a colleague: the step says so and has the focus
        const send = page.getByRole("button", { name: "Send request" });
        await send.click();
        const step = page.getByRole("group", { name: "3. Choose a colleague’s Assignment" });
        await expect(step).toBeFocused();
        await expect(step).toHaveAccessibleDescription("Choose who you want to ask before sending.");
        // axe would also check the color of the button under the mouse
        await page.mouse.move(0, 0);
        await expectAccessible(page, { label: "composer sent without a colleague", colorSchemes: ["light", "dark"] });

        // The options of another Assignment, first without connection
        await page.getByRole("combobox", { name: "1. Your Assignment" }).click();
        await withoutConnection(page, () => page.getByRole("option", { name: /Sabbath week 3/ }).click());
        await expect(step.getByRole("alert")).toHaveText("No connection. Try again.");
        await expect(page.getByText(/Nobody/)).toHaveCount(0);
        await expectAccessible(page, { label: "composer whose options failed", colorSchemes: ["light", "dark"] });
        await step.getByRole("button", { name: "Try again" }).click();
        await step.getByRole("button", { name: /Bob Swap/ }).click();
        await expect(step.getByRole("alert")).toHaveCount(0);
        await expect(page).toHaveURL(`${swaps}?new=1`);
    } finally {
        await f.close();
    }
});

for (const { device, viewport } of [
    { device: "a wide screen", viewport: { width: 1280, height: 800 } },
    { device: "a phone", viewport: { width: 390, height: 844 } },
]) {
    test(`asks before a typed reason is lost, on ${device}`, async ({ request, browser, baseURL }) => {
        const f = await setupSwapChurch(request, browser, baseURL!);
        try {
            const received = await f.bob.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "swap",
                    requesterAssignmentId: f.bobAssign2.id,
                    requesterSchedulePublishedAt: f.s2.schedule.publishedAt,
                    targetAssignmentId: f.aliceAssign3.id,
                    targetSchedulePublishedAt: f.s3.schedule.publishedAt,
                },
            });
            expect(received.status()).toBe(201);
            await expect
                .poll(async () =>
                    (await (await f.alice.context.request.get("/api/v1/me/notifications?unread=true")).json()).data.map(
                        ({ kind }: { kind: string }) => kind,
                    ),
                )
                .toContain("swapRequested");

            const page = await f.alice.context.newPage();
            await page.setViewportSize(viewport);
            const swaps = `/${f.church.slug}/swaps`;
            const reason = page.getByLabel("Reason (optional)");
            const question = page.getByRole("alertdialog", { name: "Discard the changes?" });
            const listTitle = page.getByRole("heading", { level: 1, name: "Swaps and handovers" });
            const phoneMenu = page.getByRole("dialog", { name: "Menu", exact: true });
            const followMenu = async () => {
                if (device === "a phone") {
                    await page.getByRole("button", { name: "Toggle Sidebar" }).click();
                    await phoneMenu.getByRole("link", { name: "Swaps and handovers", exact: true }).click();
                } else {
                    await page.getByRole("link", { name: "Swaps and handovers", exact: true }).click();
                }
            };
            const followBell = async () => {
                await page.getByRole("button", { name: /Notifications/ }).click();
                await page.getByRole("menuitem", { name: /Swap request received/ }).click();
            };
            const write = async () => {
                await page.goto(`${swaps}?new=1`);
                if (device === "a phone") await expect(page.locator('[data-slot="sidebar"]')).toHaveCount(0);
                await reason.fill("Out of town that Sabbath");
                await expect(page.getByText("24/200")).toBeVisible();
                expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
            };

            await write();
            const leave = page.getByRole("link", { name: "Cancel", exact: true });
            for (const follow of [followMenu, followBell, () => leave.click()]) {
                await follow();
                await expect(question).toBeVisible();
                await question.getByRole("button", { name: "Keep editing" }).click();
                await expect(question).toHaveCount(0);
                await expect(phoneMenu).toHaveCount(0);
                await expect(page.getByRole("menu")).toHaveCount(0);
                await expect(page).toHaveURL(`${swaps}?new=1`);
                await expect(reason).toHaveValue("Out of town that Sabbath");
                await expect(reason).toBeFocused();
            }

            // "Discard" goes where the person was going
            for (const { follow, arrived } of [
                { follow: followMenu, arrived: listTitle },
                { follow: () => leave.click(), arrived: listTitle },
                { follow: followBell, arrived: page.getByRole("heading", { level: 2, name: "Bob Swap → Alice Swap" }) },
            ]) {
                await follow();
                await question.getByRole("button", { name: "Discard" }).click();
                await expect(arrived).toBeVisible();
                await expect(reason).toHaveCount(0);
                await write();
            }

            // Nothing typed, nothing asked
            await reason.fill("");
            await followMenu();
            await expect(listTitle).toBeVisible();
            await expect(question).toHaveCount(0);
        } finally {
            await f.close();
        }
    });
}

test("on a phone, a link opens its request alone, and the list opens nothing", async ({ request, browser, baseURL }) => {
    const longName = "Youth Sabbath with the guests of the whole district and a shared lunch after the worship";
    const f = await setupSwapChurch(request, browser, baseURL!, longName);
    try {
        const address = `https://example.org/${"a".repeat(140)}`;
        const created = await f.alice.context.request.post(`${f.base}/swaps`, {
            data: {
                kind: "handover",
                requesterAssignmentId: f.aliceAssign1.id,
                requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                recipientPersonId: f.carolId,
                reason: `I will be away: ${address}`,
            },
        });
        expect(created.status()).toBe(201);
        const { id } = await created.json();
        const swaps = `/${f.church.slug}/swaps`;

        const page = await f.carol.context.newPage();
        await page.setViewportSize({ width: 390, height: 844 });
        const requests = page.getByRole("region", { name: "Requests" });
        const detail = page.getByRole("region", { name: "Alice Swap → Carol Swap" });
        const back = page.getByRole("link", { name: "Back to requests" });
        const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

        // As from an e-mail: the request, with nothing of the list above it
        await page.goto(`${swaps}?request=${id}`);
        await expect(detail).toBeInViewport();
        await expect(detail.getByText(address)).toBeVisible();
        await expect(detail.getByText(longName).first()).toBeVisible();
        await expect(requests).toBeHidden();
        await expect(page.getByRole("button", { name: "Accept handover" })).toBeVisible();
        await expect(page.getByRole("heading", { level: 1, name: "Swaps and handovers" })).toHaveCount(1);
        await expect(page.getByText("Propose a Swap or Handover directly")).toBeHidden();
        await fits();
        await expectAccessible(page, { label: "a request on a phone", colorSchemes: ["light", "dark"] });

        // The list, with nothing chosen
        await back.click();
        await expect(page).toHaveURL(swaps);
        const item = requests.getByRole("link", { name: /Alice Swap → Carol Swap/ });
        await expect(item).toBeVisible();
        await expect(item).not.toHaveAttribute("aria-current");
        await expect(requests.getByText("Selected:")).toBeHidden();
        await expect(detail).toBeHidden();
        await expect(back).toHaveCount(0);
        await fits();
        await page.mouse.move(0, 0);
        await expectAccessible(page, { label: "the requests on a phone", colorSchemes: ["light", "dark"] });

        // From the list and back, also with the browser
        await item.click();
        await expect(detail).toBeInViewport();
        await expect(requests).toBeHidden();
        await page.goBack();
        await expect(item).toBeVisible();
        await expect(detail).toBeHidden();

        // One that may not be read says so, with the way back
        await page.goto(`${swaps}?request=not-an-id`);
        await expect(page.getByText("This request is not available to you.")).toBeVisible();
        await expect(requests).toBeHidden();
        await expect(back).toBeVisible();

        // The filter in use, a page past the end, and the focus once the filters are cleared
        await page.goto(`${swaps}?status=pending&page=99`);
        await expect(item).toBeVisible();
        await page.goto(`${swaps}?status=accepted`);
        const filters = page.getByRole("group", { name: "Filter by status" });
        await expect(filters.getByRole("link", { name: "Accepted" })).toHaveAttribute("aria-current", "true");
        await page.getByRole("link", { name: "Clear filters" }).press("Enter");
        await expect(page).toHaveURL(swaps);
        await expect(item).toBeVisible();
        await expect(page.getByRole("heading", { level: 2, name: "Requests" })).toBeFocused();

        // The other side of it
        const alicePage = await f.alice.context.newPage();
        await alicePage.setViewportSize({ width: 390, height: 844 });
        await alicePage.goto(`${swaps}?request=${id}`);
        await expect(alicePage.getByRole("button", { name: "Withdraw request" })).toBeVisible();
        expect(await alicePage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally {
        await f.close();
    }
});

test("an answer belongs to its request, which stays open after it", async ({ request, browser, baseURL }) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        // The latest first: week 3, week 2 and week 1
        for (const { from, assignment, schedule } of [
            { from: f.alice, assignment: f.aliceAssign1, schedule: f.s1.schedule },
            { from: f.bob, assignment: f.bobAssign2, schedule: f.s2.schedule },
            { from: f.alice, assignment: f.aliceAssign3, schedule: f.s3.schedule },
        ]) {
            const response = await from.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "handover",
                    requesterAssignmentId: assignment.id,
                    requesterSchedulePublishedAt: schedule.publishedAt,
                    recipientPersonId: f.carolId,
                },
            });
            expect(response.status()).toBe(201);
        }
        const pending = `/${f.church.slug}/swaps?status=pending`;
        const page = await f.carol.context.newPage();
        const requests = page.getByRole("region", { name: "Requests" });
        const detail = page.getByRole("region", { name: /→ Carol Swap/ });
        const accept = detail.getByRole("button", { name: "Accept handover" });
        const toast = page.getByText("Request accepted. The Schedule has been updated.");

        // While the answer to week 3 is on its way, week 1 opens with its own buttons, free
        let send!: () => void;
        const held = new Promise<void>((resolve) => (send = resolve));
        await page.route(
            (url) => url.pathname === `/${f.church.slug}/swaps`,
            async (route) => {
                if (route.request().method() === "POST") await held;
                await route.continue();
            },
        );
        await page.goto(pending);
        await expect(detail.getByText(/Sabbath week 3/).first()).toBeVisible();
        await accept.click();
        await expect(detail.getByRole("button", { name: "Accepting…" })).toBeVisible();
        await requests.getByRole("link", { name: /Sabbath week 1/ }).click();
        await expect(detail.getByText(/Sabbath week 1/).first()).toBeVisible();
        await expect(accept).toBeEnabled();
        await expect(detail.getByRole("button", { name: "Refuse" })).toBeEnabled();
        send();
        await expect(toast).toBeVisible();
        await expect(requests.getByRole("link", { name: /Sabbath week 3/ })).toHaveCount(0);
        await expect(detail.getByText(/Sabbath week 1/).first()).toBeVisible();
        await expect(accept).toBeEnabled();

        // Answered without having been chosen: it stays open, and the next one does not take its place
        await page.goto(pending);
        await expect(detail.getByText(/Sabbath week 2/).first()).toBeVisible();
        const answer = page.waitForRequest((sent) => sent.method() === "POST" && sent.url().includes("/swaps"));
        await accept.click();
        expect(new URL((await answer).url()).searchParams.get("request")).toBeTruthy();
        await expect(toast).toBeVisible();
        await expect(requests.getByRole("link", { name: /Sabbath week 2/ })).toHaveCount(0);
        await expect(requests.getByRole("link", { name: /Sabbath week 1/ })).toBeVisible();
        await expect(detail.getByText(/Sabbath week 2/).first()).toBeVisible();
        await expect(detail.getByText("Accepted", { exact: true })).toBeVisible();
        await expect(page).toHaveURL(/\?status=pending&request=/);
    } finally {
        await f.close();
    }
});

test("an answer renders its page once, in Swaps and on Church Home", async ({ request, browser, baseURL }) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        for (const { from, assignment, schedule } of [
            { from: f.alice, assignment: f.aliceAssign1, schedule: f.s1.schedule },
            { from: f.bob, assignment: f.bobAssign2, schedule: f.s2.schedule },
            { from: f.alice, assignment: f.aliceAssign3, schedule: f.s3.schedule },
        ]) {
            const response = await from.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "handover",
                    requesterAssignmentId: assignment.id,
                    requesterSchedulePublishedAt: schedule.publishedAt,
                    recipientPersonId: f.carolId,
                },
            });
            expect(response.status()).toBe(201);
        }
        const page = await f.carol.context.newPage();
        const requests = page.getByRole("region", { name: "Requests" });
        const detail = page.getByRole("region", { name: /→ Carol Swap/ });
        const toast = page.getByText("Request accepted. The Schedule has been updated.");

        // Open without being in the address: week 3, the first of the list
        await page.goto(`/${f.church.slug}/swaps?status=pending`);
        await expect(detail.getByText(/Sabbath week 3/).first()).toBeVisible();
        const unnamed = await rendersDuring(page, async () => {
            await detail.getByRole("button", { name: "Accept handover" }).click();
            await expect(toast).toBeVisible();
            await expect(requests.getByRole("link", { name: /Sabbath week 3/ })).toHaveCount(0);
            await expect(detail.getByText("Accepted", { exact: true })).toBeVisible();
            await expect(detail.getByText(/Sabbath week 3/).first()).toBeVisible();
        });
        expect(unnamed).toEqual(["action"]);

        // Chosen in the list, so in the address
        await requests.getByRole("link", { name: /Sabbath week 1/ }).click();
        await expect(detail.getByText(/Sabbath week 1/).first()).toBeVisible();
        const chosen = await rendersDuring(page, async () => {
            await detail.getByRole("button", { name: "Refuse" }).click();
            await page.getByRole("alertdialog").getByRole("button", { name: "Refuse" }).click();
            await expect(detail.getByText("Refused", { exact: true })).toBeVisible();
            await expect(requests.getByRole("link", { name: /Sabbath week 1/ })).toHaveCount(0);
        });
        expect(chosen).toEqual(["action"]);

        await page.goto(`/${f.church.slug}`);
        const received = page.getByRole("region", { name: "Swaps and handovers awaiting your answer" });
        const home = await rendersDuring(page, async () => {
            await received.getByRole("button", { name: "Accept handover" }).click();
            await expect(toast).toBeVisible();
            await expect(received).toBeHidden();
        });
        expect(home).toEqual(["action"]);
    } finally {
        await f.close();
    }
});

test("accepts, refuses and withdraws Swaps and Handovers in the UI", async ({ request, browser, baseURL }) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        // 1. Alice proposes a Swap to Bob; Bob accepts in the UI
        const swap = await (
            await f.alice.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "swap",
                    requesterAssignmentId: f.aliceAssign1.id,
                    requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                    targetAssignmentId: f.bobAssign2.id,
                    targetSchedulePublishedAt: f.s2.schedule.publishedAt,
                    reason: "Can we switch?",
                },
            })
        ).json();

        const bobPage = await f.bob.context.newPage();
        await bobPage.goto(`/${f.church.slug}/swaps?request=${swap.id}`);
        await expect(bobPage.getByRole("button", { name: "Accept swap" })).toBeVisible();
        await bobPage.getByRole("button", { name: "Accept swap" }).click();
        await expect(bobPage.getByText("Request accepted. The Schedule has been updated.")).toBeVisible();
        await expect(bobPage.getByText("Accepted", { exact: true }).first()).toBeVisible();
        await expect(bobPage.getByRole("button", { name: "Accept swap" })).toBeHidden();
        // The buttons are gone: the request's title has the focus
        await expect(bobPage.getByRole("heading", { name: "Alice Swap → Bob Swap" })).toBeFocused();

        // Schedule 1 now shows Bob as Confirmed on Operator
        const s1After = await (await f.administrator.context.request.get(`${f.base}/schedules/${f.s1.service.id}/${f.sound.id}`)).json();
        const opAssignments = s1After.positions.find((p: { positionId: string }) => p.positionId === f.operator.id).assignments;
        expect(opAssignments).toEqual([
            expect.objectContaining({ status: "confirmed", person: expect.objectContaining({ personId: f.bobId }) }),
        ]);

        // 2. Alice proposes a Handover to Carol; Carol refuses in the UI
        const handover1 = await (
            await f.alice.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "handover",
                    requesterAssignmentId: f.aliceAssign3.id,
                    requesterSchedulePublishedAt: f.s3.schedule.publishedAt,
                    recipientPersonId: f.carolId,
                },
            })
        ).json();
        const carolPage = await f.carol.context.newPage();
        await carolPage.goto(`/${f.church.slug}/swaps?request=${handover1.id}`);
        // Its question has a button with the same name, there until it has closed
        const refuse = carolPage.getByRole("main").getByRole("button", { name: "Refuse" });
        const question = carolPage.getByRole("alertdialog");
        await refuse.click();
        await expect(question).toContainText("We will tell Alice Swap that you refused.");
        await question.getByRole("button", { name: "Cancel" }).click();
        await expect(refuse).toBeFocused();
        await refuse.click();
        await question.getByRole("button", { name: "Refuse" }).click();
        await expect(carolPage.getByText("Request refused.")).toHaveCount(1);
        await expect(carolPage.getByText("Refused", { exact: true }).first()).toBeVisible();
        await expect(carolPage.getByRole("heading", { name: "Alice Swap → Carol Swap" })).toBeFocused();

        // 3. Alice proposes another Handover to Carol and withdraws it in the UI
        const handover2 = await (
            await f.alice.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "handover",
                    requesterAssignmentId: f.aliceAssign3.id,
                    requesterSchedulePublishedAt: f.s3.schedule.publishedAt,
                    recipientPersonId: f.carolId,
                },
            })
        ).json();
        const alicePage = await f.alice.context.newPage();
        await alicePage.goto(`/${f.church.slug}/swaps?request=${handover2.id}`);
        await alicePage.getByRole("button", { name: "Withdraw request" }).click();
        const withdrawal = alicePage.getByRole("alertdialog");
        await expect(withdrawal).toContainText("We will tell Carol Swap that you withdrew it.");
        await withdrawal.getByRole("button", { name: "Withdraw request" }).click();
        await expect(alicePage.getByText("Request withdrawn.")).toBeVisible();
        await expect(alicePage.getByText("Withdrawn", { exact: true }).first()).toBeVisible();
        await expect(alicePage.getByRole("heading", { name: "Alice Swap → Carol Swap" })).toBeFocused();
    } finally {
        await f.close();
    }
});

test("keeps the page and the answer when the connection, the version or the session is gone", async ({ request, browser, baseURL }) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const propose = async (data: object) => {
            const response = await f.alice.context.request.post(`${f.base}/swaps`, { data });
            expect(response.status()).toBe(201);
            return (await response.json()) as { id: string };
        };
        await propose({
            kind: "swap",
            requesterAssignmentId: f.aliceAssign1.id,
            requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
            targetAssignmentId: f.bobAssign2.id,
            targetSchedulePublishedAt: f.s2.schedule.publishedAt,
        });
        const handover = await propose({
            kind: "handover",
            requesterAssignmentId: f.aliceAssign3.id,
            requesterSchedulePublishedAt: f.s3.schedule.publishedAt,
            recipientPersonId: f.carolId,
            reason: "Out of town",
        });

        // Home, on a page older than the server, then offline
        const bobPage = await f.bob.context.newPage();
        const home = `/${f.church.slug}`;
        await bobPage.goto(home);
        const accept = bobPage.getByRole("button", { name: "Accept swap" });
        await bobPage.route(`**${home}`, (route) =>
            route.request().method() === "POST"
                ? route.fulfill({ status: 404, headers: { "x-nextjs-action-not-found": "1" }, body: "Server action not found." })
                : route.continue(),
        );
        await accept.click();
        await expect(bobPage.getByText("Advenia was updated while this page was open.")).toBeVisible();
        await bobPage.unroute(`**${home}`);
        const reloaded = bobPage.waitForEvent("load");
        await bobPage.getByRole("button", { name: "Reload" }).click();
        await reloaded;
        await withoutConnection(bobPage, () => accept.click());
        await accept.click();
        await expect(bobPage.getByText("Request accepted. The Schedule has been updated.")).toBeVisible();

        // Swaps, refusing a request with its reason: offline, then with the session expired
        const carolPage = await f.carol.context.newPage();
        await carolPage.goto(`/${f.church.slug}/swaps?request=${handover.id}`);
        await carolPage.getByRole("button", { name: "Refuse" }).click();
        const refuse = carolPage.getByRole("alertdialog").getByRole("button", { name: "Refuse" });
        await withoutConnection(carolPage, () => refuse.click());
        await expect(carolPage.getByText("Out of town")).toBeVisible();
        await setSessionExpiry(f.carol.context, "expired");
        await refuse.click();
        const signInAgain = carolPage.getByRole("link", { name: "Sign in again" });
        await expect(signInAgain).toBeVisible();
        await expect(carolPage.getByText("Out of town")).toBeVisible();

        // In the other tab; the first one goes on where it was
        const tabOpened = carolPage.waitForEvent("popup");
        await signInAgain.click();
        const tab = await tabOpened;
        await tab.getByLabel("Email").fill(f.carol.user.email);
        await tab.getByLabel("Password").fill(f.carol.user.password);
        await tab.getByRole("button", { name: "Sign in", exact: true }).click();
        await expect(tab).toHaveURL(new RegExp(`/${f.church.slug}$`));
        await tab.close();
        await refuse.click();
        await expect(carolPage.getByText("Request refused.")).toBeVisible();
    } finally {
        await f.close();
    }
});

test("keeps a request being written without connection and after the browser dropped the session", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const page = await f.alice.context.newPage();
        await page.goto(`/${f.church.slug}/swaps`);
        await page.getByRole("link", { name: "New request" }).click();
        await page.getByRole("button", { name: /Bob Swap/ }).click();
        const reason = page.getByLabel("Reason (optional)");
        await reason.fill("Out of town that Sabbath");
        const send = page.getByRole("button", { name: "Send request" });
        await withoutConnection(page, () => send.click());
        await expect(reason).toHaveValue("Out of town that Sabbath");

        await f.alice.context.clearCookies();
        await send.click();
        await expect(page.getByRole("link", { name: "Sign in again" })).toBeVisible();
        await expect(reason).toHaveValue("Out of town that Sabbath");
    } finally {
        await f.close();
    }
});

test("shows non-blocking own incoming Conflict warnings in the Composer and detail pane and allows creating and accepting", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        // Alice is unavailable on Bob's Service 2 (2029-06-09)
        expect(
            (
                await f.alice.context.request.post("/api/v1/me/unavailabilities", { data: { kind: "dates", startDate: "2029-06-09" } })
            ).status(),
        ).toBe(201);
        // Bob is unavailable on Alice's Service 1 (2029-06-02)
        expect(
            (
                await f.bob.context.request.post("/api/v1/me/unavailabilities", { data: { kind: "dates", startDate: "2029-06-02" } })
            ).status(),
        ).toBe(201);
        // Carol is ALSO unavailable on Alice's Service 1 (2029-06-02) — must NEVER leak on Handover options
        expect(
            (
                await f.carol.context.request.post("/api/v1/me/unavailabilities", { data: { kind: "dates", startDate: "2029-06-02" } })
            ).status(),
        ).toBe(201);

        // API check: options carry Alice's conflicts on Bob's Swap target and zero conflict fields on Handover recipients
        const opts = await (await f.alice.context.request.get(`${f.base}/swaps/options?assignmentId=${f.aliceAssign1.id}`)).json();
        expect(opts.swapTargets[0].conflicts).toEqual([expect.objectContaining({ kind: "unavailable" })]);
        expect("conflicts" in opts.handoverRecipients[0]).toBe(false);

        // Composer shows Conflict badge on Bob and non-blocking warning in preview, never on Handover
        const alicePage = await f.alice.context.newPage();
        await alicePage.goto(`/${f.church.slug}/swaps`);
        await alicePage.getByRole("link", { name: "New request" }).click();
        await expect(alicePage.getByText("Your conflict", { exact: true })).toBeVisible();
        await alicePage.getByRole("button", { name: /Bob Swap/ }).click();
        await expect(alicePage.getByText("Your conflicts for this Service")).toBeVisible();
        await expect(alicePage.getByText("You are unavailable then")).toBeVisible();

        // Switching to Handover shows Carol with no Conflict warning
        await alicePage.getByRole("button", { name: "Handover", exact: true }).click();
        await expect(alicePage.getByRole("button", { name: "Carol Swap", exact: true })).toBeVisible();
        await expect(alicePage.getByText("Your conflict", { exact: true })).toBeHidden();
        await expect(alicePage.getByText("Your conflicts for this Service")).toBeHidden();

        // Switch back to Swap and submit despite Conflict warning (non-blocking!)
        await alicePage.getByRole("button", { name: "Swap", exact: true }).click();
        await alicePage.getByRole("button", { name: /Bob Swap/ }).click();
        await alicePage.getByRole("button", { name: "Send request" }).click();
        await expect(alicePage.getByText("Request sent.")).toBeVisible();
        await expect(alicePage).toHaveURL(/\/swaps\?request=/);
        // Requester detail does NOT show recipient's Conflict
        await expect(alicePage.getByText("Your conflicts for this Service")).toBeHidden();

        const swapId = new URL(alicePage.url()).searchParams.get("request")!;
        expect("conflicts" in (await (await f.alice.context.request.get(`${f.base}/swaps/${swapId}`)).json())).toBe(false);
        expect((await (await f.bob.context.request.get(`${f.base}/swaps/${swapId}`)).json()).conflicts).toEqual([
            expect.objectContaining({ kind: "unavailable" }),
        ]);

        // Bob sees his own incoming Conflict warning in the detail pane and can still accept!
        const bobPage = await f.bob.context.newPage();
        await bobPage.goto(`/${f.church.slug}/swaps?request=${swapId}`);
        await expect(bobPage.getByText("Your conflicts for this Service")).toBeVisible();
        await expect(bobPage.getByText("You are unavailable then")).toBeVisible();
        await bobPage.getByRole("button", { name: "Accept swap" }).click();
        await expect(bobPage.getByText("Request accepted. The Schedule has been updated.")).toBeVisible();
        await expect(bobPage.getByText("Your conflicts for this Service")).toBeHidden();
    } finally {
        await f.close();
    }
});

test("sends immediate Swap e-mails via Mailpit without reason, navigates from the bell to the request, and logs entries in the Delivery log with resend disabled", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const secretReason = "Private doctor appointment";
        const created = await f.alice.context.request.post(`${f.base}/swaps`, {
            data: {
                kind: "swap",
                requesterAssignmentId: f.aliceAssign1.id,
                requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                targetAssignmentId: f.bobAssign2.id,
                targetSchedulePublishedAt: f.s2.schedule.publishedAt,
                reason: secretReason,
            },
        });
        expect(created.status()).toBe(201);
        const swap = await created.json();

        // Mailpit: immediate swapRequested e-mail to Bob with app link and zero reason/tokens
        const requestEmail = await waitForEmail(f.bob.user.email, {
            subject: new RegExp(`^${f.church.name}: Swap request$`),
        });
        expect(requestEmail.Text).toContain(`/${f.church.slug}/swaps?request=${swap.id}`);
        expect(requestEmail.Text).not.toContain(secretReason);
        expect(requestEmail.Text).not.toContain("/respond/");

        // In-app bell: Bob opens the notification and navigates directly to /<church>/swaps?request=<id>. Wait for the
        // Swap request itself, not an unread count: publishing week 2 also sends Bob an `assignments` Notification once
        // the quiet window ends, before or after this one.
        await expect
            .poll(async () =>
                (await (await f.bob.context.request.get("/api/v1/me/notifications?unread=true")).json()).data.map(
                    ({ kind }: { kind: string }) => kind,
                ),
            )
            .toContain("swapRequested");
        const bobPage = await f.bob.context.newPage();
        await bobPage.goto("/settings");
        await bobPage.getByRole("button", { name: /Notifications, \d+ unread/ }).click();
        await bobPage.getByRole("menuitem", { name: /Swap request received/ }).click();
        await expect(bobPage).toHaveURL(new RegExp(`/${f.church.slug}/swaps\\?request=${swap.id}$`));
        await expect(bobPage.getByRole("button", { name: "Accept swap" })).toBeVisible();

        // Accept: Alice receives swapAccepted and Church admin (fallback leader) receives swapCompleted
        await bobPage.getByRole("button", { name: "Accept swap" }).click();
        await expect(bobPage.getByText("Request accepted. The Schedule has been updated.")).toBeVisible();

        const acceptedEmail = await waitForEmail(f.alice.user.email, {
            subject: new RegExp(`^${f.church.name}: your Swap was accepted$`),
        });
        expect(acceptedEmail.Text).toContain(`/${f.church.slug}/swaps?request=${swap.id}`);
        expect(acceptedEmail.Text).not.toContain(secretReason);
        // The accepted request alone ends with a Bible verse and its reference
        const [verse] = versesIn(acceptedEmail.Text, "en");
        expect(verse!.reference).toContain("(KJV)");
        expect(acceptedEmail.Text).toContain(verse!.reference);
        expect(versesIn(requestEmail.Text, "en")).toEqual([]);

        const completedEmail = await waitForEmail(f.administrator.user.email, {
            subject: new RegExp(`^${f.church.name}: Swap completed$`),
        });
        expect(completedEmail.Text).toContain(`/${f.church.slug}/swaps?request=${swap.id}`);
        expect(completedEmail.Text).not.toContain(secretReason);
        expect(versesIn(completedEmail.Text, "en")).toEqual([]);

        // Delivery log API: Swap entries scoped to Sound with canResend: false, resend rejected with 409 NOT_RESENDABLE
        const logRes = await f.administrator.context.request.get(`${f.base}/delivery-log?ministryId=${f.sound.id}`);
        expect(logRes.status()).toBe(200);
        const logJson = await logRes.json();
        const swapEntries = logJson.data.filter((entry: { kind: string }) => entry.kind.startsWith("swap"));
        expect(swapEntries.length).toBeGreaterThanOrEqual(6);
        for (const entry of swapEntries) {
            expect(entry.canResend).toBe(false);
        }
        const resendRes = await f.administrator.context.request.post(`${f.base}/delivery-log/${swapEntries[0].id}/resend`);
        expect(resendRes.status()).toBe(409);
        expect((await resendRes.json()).error.code).toBe("NOT_RESENDABLE");

        // Delivery log UI: shows Swap entries with no Resend button
        const adminPage = await f.administrator.context.newPage();
        await adminPage.goto(`/${f.church.slug}/delivery-log?ministryId=${f.sound.id}`);
        const swapRow = adminPage.getByRole("row").filter({ hasText: "Swap or Handover requested" }).first();
        await expect(swapRow).toBeVisible();
        await expect(swapRow.getByRole("button", { name: "Resend" })).toHaveCount(0);
    } finally {
        await f.close();
    }
});

test("leadership view: Ministry leader, Church administrator and Instance administrator scope switches, read-only enforcement and reason hidden for Instance admin", async ({
    page,
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!, {}, "Sound Leader");
    try {
        const api = f.administrator.context.request;
        const leaderId = await linkToChurch(api, f.church, leader);
        expect((await api.post(`${f.base}/ministries/${f.sound.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);

        // Second Ministry (Music) with a Handover so Church/Instance admin can filter across 2 Ministries
        const music = await (await api.post(`${f.base}/ministries`, { data: { name: "Music" } })).json();
        const singer = await (
            await api.post(`${f.base}/ministries/${music.id}/positions`, { data: { name: "Singer", defaultCoverage: 1 } })
        ).json();
        for (const personId of [f.carolId, f.bobId]) {
            expect((await api.post(`${f.base}/ministries/${music.id}/people`, { data: { personId } })).status()).toBe(201);
        }
        const musicSvc = await (
            await api.post(`${f.base}/services`, {
                data: {
                    name: "Music Sabbath",
                    localDate: "2029-06-23",
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [{ ministryId: music.id, positions: [{ positionId: singer.id }] }],
                },
            })
        ).json();
        expect(
            (
                await api.post(`${f.base}/schedules/${musicSvc.id}/${music.id}/assignments`, {
                    data: { personId: f.carolId, positionId: singer.id },
                })
            ).status(),
        ).toBe(201);
        const musicSchedule = await (await api.post(`${f.base}/schedules/${musicSvc.id}/${music.id}/publish`)).json();
        const carolMusicAssign = musicSchedule.positions.flatMap((p: { assignments: { id: string }[] }) => p.assignments).at(0)!;

        const soundReason = "Confidential family trip";
        const musicReason = "Doctor checkup";
        const soundSwap = await (
            await f.alice.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "swap",
                    requesterAssignmentId: f.aliceAssign1.id,
                    requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                    targetAssignmentId: f.bobAssign2.id,
                    targetSchedulePublishedAt: f.s2.schedule.publishedAt,
                    reason: soundReason,
                },
            })
        ).json();
        const musicHandover = await (
            await f.carol.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "handover",
                    requesterAssignmentId: carolMusicAssign.id,
                    requesterSchedulePublishedAt: musicSchedule.publishedAt,
                    recipientPersonId: f.bobId,
                    reason: musicReason,
                },
            })
        ).json();

        // 1. Ministry leader (Sound): scope switch My requests | Sound, sees Sound swap + reason, read-only, never Music
        const leaderPage = await leader.context.newPage();
        await leaderPage.goto(`/${f.church.slug}/swaps`);
        await expect(leaderPage.getByRole("link", { name: "My requests" })).toBeVisible();
        await leaderPage.getByRole("link", { name: "Sound", exact: true }).click();
        await expect(leaderPage.getByRole("heading", { level: 2, name: "Alice Swap → Bob Swap" })).toBeVisible();
        await expect(leaderPage.getByText("Read-only (leadership)")).toBeVisible();
        await expect(leaderPage.getByText(soundReason)).toBeVisible();
        await expect(leaderPage.getByText(musicReason)).toHaveCount(0);
        await expect(leaderPage.getByRole("button", { name: "Accept swap" })).toHaveCount(0);
        await expect(leaderPage.getByRole("button", { name: "Refuse" })).toHaveCount(0);
        await expect(leaderPage.getByRole("button", { name: "Withdraw request" })).toHaveCount(0);

        expect((await leader.context.request.get(`${f.base}/swaps?scope=church`)).status()).toBe(403);
        expect((await leader.context.request.post(`${f.base}/swaps/${soundSwap.id}/accept`)).status()).toBe(403);

        // API key read-only scope for Ministry leader: reads led Ministry (200), rejected on church scope & mutations (403)
        const leaderReadKey = await createKey(leaderPage, "Read only");
        const leaderReadApi = await playwright.request.newContext({
            baseURL,
            ...signedOut,
            extraHTTPHeaders: { "x-api-key": leaderReadKey },
        });
        try {
            const leaderKeyListRes = await leaderReadApi.get(`${f.base}/swaps?scope=ministry`);
            expect(leaderKeyListRes.status()).toBe(200);
            const leaderKeyList = await leaderKeyListRes.json();
            expect(leaderKeyList.data.map((r: { id: string }) => r.id)).toEqual([soundSwap.id]);
            expect(leaderKeyList.oversightMinistries).toEqual([{ ministryId: f.sound.id, name: "Sound" }]);
            expect((await leaderReadApi.get(`${f.base}/swaps?scope=church`)).status()).toBe(403);
            expect((await leaderReadApi.post(`${f.base}/swaps/${soundSwap.id}/accept`)).status()).toBe(403);
        } finally {
            await leaderReadApi.dispose();
        }

        // 2. Church administrator: scope switch My requests | All Church + Ministry filter, sees both + reasons, read-only
        const adminPage = await f.administrator.context.newPage();
        await adminPage.goto(`/${f.church.slug}/swaps`);
        await adminPage.getByRole("link", { name: "All Church", exact: true }).click();
        await expect(adminPage.getByText("Alice Swap → Bob Swap").first()).toBeVisible();
        await expect(adminPage.getByText("Carol Swap → Bob Swap").first()).toBeVisible();
        await expect(adminPage.getByText("Read-only (leadership)")).toBeVisible();
        // Filter by Sound Ministry
        await adminPage.getByRole("combobox", { name: "Filter by Ministry" }).click();
        await adminPage.getByRole("option", { name: "Sound", exact: true }).click();
        await expect(adminPage.getByRole("heading", { level: 2, name: "Alice Swap → Bob Swap" })).toBeVisible();
        await expect(adminPage.getByText(soundReason)).toBeVisible();
        await expect(adminPage.getByText("Carol Swap → Bob Swap")).toHaveCount(0);
        expect((await api.post(`${f.base}/swaps/${soundSwap.id}/withdraw`)).status()).toBe(403);

        // 3. Instance administrator (default `page`/`request`, not linked to this Church): opens directly in Church scope, reason strictly hidden
        await page.goto(`/${f.church.slug}/swaps`);
        await expect(page.getByText("All Church", { exact: true })).toBeVisible();
        await expect(page.getByRole("link", { name: "My requests" })).toHaveCount(0);
        await expect(page.getByRole("link", { name: "New request" })).toHaveCount(0);
        await expect(page.getByText("Read-only (leadership)")).toBeVisible();
        await expect(page.getByText(soundReason)).toHaveCount(0);
        await expect(page.getByText(musicReason)).toHaveCount(0);

        // Click into the Sound swap explicitly and verify reason is never rendered
        await page.goto(`/${f.church.slug}/swaps?scope=church&request=${soundSwap.id}`);
        await expect(page.getByRole("heading", { level: 2, name: "Alice Swap → Bob Swap" })).toBeVisible();
        await expect(page.getByText("Read-only (leadership)")).toBeVisible();
        await expect(page.getByText(soundReason)).toHaveCount(0);

        // API parity for Instance administrator: `reason` omitted from list and detail, 403 on mutations
        const instListRes = await request.get(`${f.base}/swaps?scope=church`);
        expect(instListRes.status()).toBe(200);
        const instList = await instListRes.json();
        expect(instList.data.map((r: { id: string }) => r.id).toSorted()).toEqual([musicHandover.id, soundSwap.id].toSorted());
        for (const item of instList.data) {
            expect("reason" in item).toBe(false);
        }
        const instDetailRes = await request.get(`${f.base}/swaps/${soundSwap.id}`);
        expect(instDetailRes.status()).toBe(200);
        expect("reason" in (await instDetailRes.json())).toBe(false);
        expect((await request.post(`${f.base}/swaps/${soundSwap.id}/accept`)).status()).toBe(403);
    } finally {
        await Promise.all([f.close(), leader.context.close()]);
    }
});

test("entry points on Church Home and published Schedules, colleague Propose swap pre-fill, and pendingSwap API parity", async ({
    page,
    request,
    browser,
    baseURL,
}) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    const leader = await newUserContext(browser, baseURL!, {}, "Sound Leader");
    try {
        const api = f.administrator.context.request;
        const leaderId = await linkToChurch(api, f.church, leader);
        expect((await api.post(`${f.base}/ministries/${f.sound.id}/leaders`, { data: { personId: leaderId } })).status()).toBe(201);

        // 1. On published Schedule 2 (Bob on Projection), Alice sees "Propose swap" on Bob's row and Carol (no Assignment) does not
        const alicePage = await f.alice.context.newPage();
        await alicePage.goto(`/${f.church.slug}/schedules/${f.s2.service.id}/${f.sound.id}`);
        await expect(alicePage.getByRole("link", { name: "Propose swap" })).toBeVisible();

        const carolPage = await f.carol.context.newPage();
        await carolPage.goto(`/${f.church.slug}/schedules/${f.s2.service.id}/${f.sound.id}`);
        await expect(carolPage.getByRole("link", { name: "Propose swap" })).toHaveCount(0);

        // 2. Clicking "Propose swap" pre-fills Swap, filters Alice's Assignment picker to Sound, and pre-selects Bob as target
        await alicePage.getByRole("link", { name: "Propose swap" }).click();
        await expect(alicePage).toHaveURL(/\/swaps\?new=1&kind=swap&targetAssignmentId=/);
        await expect(alicePage.getByRole("heading", { level: 1, name: "New Swap or Handover request" })).toBeVisible();
        await expect(alicePage.getByRole("button", { name: /Bob Swap/ })).toHaveAttribute("aria-pressed", "true");
        await alicePage.getByRole("button", { name: "Send request" }).click();
        await expect(alicePage.getByText("Request sent.")).toBeVisible();
        await expect(alicePage).toHaveURL(/\/swaps\?request=/);
        const swapId = new URL(alicePage.url()).searchParams.get("request")!;

        // 3. Church Home: Bob sees the inline received Swap card linking directly to the Swap detail
        const bobPage = await f.bob.context.newPage();
        await bobPage.goto(`/${f.church.slug}`);
        const receivedSection = bobPage.getByRole("region", { name: "Swaps and handovers awaiting your answer" });
        await expect(receivedSection).toBeVisible();
        await receivedSection.getByRole("link", { name: "Details" }).click();
        await expect(bobPage).toHaveURL(new RegExp(`/${f.church.slug}/swaps\\?request=${swapId}$`));

        // 4. Church Home: Alice sees "Swap pending" on Service 1 and direct "Swap" + "Handover" links on Service 3
        await alicePage.goto(`/${f.church.slug}`);
        await expect(alicePage.getByRole("link", { name: "Swap pending" })).toBeVisible();
        const handoverLink = alicePage.getByRole("link", { name: "Handover", exact: true });
        await expect(handoverLink).toBeVisible();
        await handoverLink.click();
        await expect(alicePage).toHaveURL(/\/swaps\?new=1&assignmentId=.*&kind=handover/);
        await expect(alicePage.getByRole("button", { name: "Handover", exact: true })).toHaveAttribute("aria-pressed", "true");
        await expect(alicePage.getByRole("button", { name: "Carol Swap", exact: true })).toBeVisible();

        // 5. Published Schedule 1: authorized viewers (Alice, Bob, Sound Leader, Church admin, Instance admin) see clickable "Swap pending" badge; Carol does NOT
        const s1Url = `/${f.church.slug}/schedules/${f.s1.service.id}/${f.sound.id}`;
        await alicePage.goto(s1Url);
        await expect(alicePage.getByRole("link", { name: "Swap pending" })).toBeVisible();
        await bobPage.goto(s1Url);
        await expect(bobPage.getByRole("link", { name: "Swap pending" })).toBeVisible();

        const leaderPage = await leader.context.newPage();
        await leaderPage.goto(s1Url);
        await expect(leaderPage.getByRole("link", { name: "Swap pending" })).toBeVisible();
        await leaderPage.getByRole("link", { name: "Swap pending" }).click();
        await expect(leaderPage).toHaveURL(new RegExp(`/${f.church.slug}/swaps\\?request=${swapId}$`));
        await expect(leaderPage.getByText("Read-only (leadership)")).toBeVisible();

        // Instance administrator (`page`) also sees clickable "Swap pending" badge
        await page.goto(s1Url);
        await expect(page.getByRole("link", { name: "Swap pending" })).toBeVisible();

        // Unauthorized linked Person (Carol) sees NO pending badge on Schedule 1
        await carolPage.goto(s1Url);
        await expect(carolPage.getByRole("link", { name: "Swap pending" })).toHaveCount(0);

        // 6. Published Schedule 3 (Alice's own free Assignment): Alice sees direct "Swap" and "Handover" links
        await alicePage.goto(`/${f.church.slug}/schedules/${f.s3.service.id}/${f.sound.id}`);
        await expect(alicePage.getByRole("link", { name: "Swap Alice Swap", exact: true })).toBeVisible();
        await expect(alicePage.getByRole("link", { name: "Handover Alice Swap", exact: true })).toBeVisible();

        // 7. API parity for `pendingSwap` on my-assignments and Schedule
        const aliceMyApi = await (await f.alice.context.request.get(`${f.base}/schedules/my-assignments`)).json();
        const aliceS1Row = aliceMyApi.data.find((a: { id: string }) => a.id === f.aliceAssign1.id);
        const aliceS3Row = aliceMyApi.data.find((a: { id: string }) => a.id === f.aliceAssign3.id);
        expect(aliceS1Row.pendingSwap).toEqual({ id: swapId, kind: "swap", role: "requester" });
        expect(aliceS3Row.pendingSwap).toBeNull();

        const s1ApiUrl = `${f.base}/schedules/${f.s1.service.id}/${f.sound.id}`;
        const getAliceAssignFromApi = async (ctx: APIRequestContext) => {
            const json = await (await ctx.get(s1ApiUrl)).json();
            return json.positions
                .flatMap((p: { assignments: { id: string; pendingSwap?: unknown }[] }) => p.assignments)
                .find((a: { id: string }) => a.id === f.aliceAssign1.id)!;
        };
        expect((await getAliceAssignFromApi(f.alice.context.request)).pendingSwap).toEqual({
            id: swapId,
            kind: "swap",
            role: "requester",
        });
        expect((await getAliceAssignFromApi(f.bob.context.request)).pendingSwap).toEqual({
            id: swapId,
            kind: "swap",
            role: "recipient",
        });
        expect((await getAliceAssignFromApi(leader.context.request)).pendingSwap).toEqual({
            id: swapId,
            kind: "swap",
            role: null,
        });
        expect((await getAliceAssignFromApi(api)).pendingSwap).toEqual({
            id: swapId,
            kind: "swap",
            role: null,
        });
        expect((await getAliceAssignFromApi(request)).pendingSwap).toEqual({
            id: swapId,
            kind: "swap",
            role: null,
        });
        expect("pendingSwap" in (await getAliceAssignFromApi(f.carol.context.request))).toBe(false);
    } finally {
        await Promise.all([f.close(), leader.context.close()]);
    }
});

test("Removal voids Pending Swap, erases reason and renders Removed person on /<church>/swaps", async ({ request, browser, baseURL }) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const api = f.administrator.context.request;
        const secretReason = "Private medical reason for Alice";
        const createRes = await f.alice.context.request.post(`${f.base}/swaps`, {
            data: {
                kind: "swap",
                requesterAssignmentId: f.aliceAssign1.id,
                requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                targetAssignmentId: f.bobAssign2.id,
                targetSchedulePublishedAt: f.s2.schedule.publishedAt,
                reason: secretReason,
            },
        });
        expect(createRes.status()).toBe(201);
        const created = await createRes.json();

        // Remove Bob from the Church
        const removeBobRes = await api.delete(`${f.base}/persons/${f.bobId}`, {
            data: { confirmation: "Bob Swap" },
        });
        expect(removeBobRes.status()).toBe(204);

        // Alice inspects the voided request in /<church>/swaps: sees Removed person, neutral void reason, and erased reason
        const alicePage = await f.alice.context.newPage();
        await alicePage.goto(`/${f.church.slug}/swaps?request=${created.id}`);
        await expect(alicePage.getByRole("heading", { level: 2, name: "Alice Swap → Removed person" })).toBeVisible();
        await expect(alicePage.getByText("One of the participants is no longer available for this request.")).toBeVisible();
        await expect(alicePage.getByText(secretReason)).toHaveCount(0);
        await expect(alicePage.getByText("Bob Swap")).toHaveCount(0);

        // API parity after removing Bob
        const afterBobRes = await f.alice.context.request.get(`${f.base}/swaps/${created.id}`);
        expect(afterBobRes.status()).toBe(200);
        expect(await afterBobRes.json()).toMatchObject({
            status: "void",
            voidReason: "participantUnavailable",
            recipient: null,
            recipientAwaitingConsent: false,
            reason: null,
        });

        // Remove Alice too -> Church admin still sees Church history as "Removed person → Removed person"
        const removeAliceRes = await api.delete(`${f.base}/persons/${f.aliceId}`, {
            data: { confirmation: "Alice Swap" },
        });
        expect(removeAliceRes.status()).toBe(204);

        const adminPage = await f.administrator.context.newPage();
        await adminPage.goto(`/${f.church.slug}/swaps?scope=church&request=${created.id}`);
        await expect(adminPage.getByRole("heading", { level: 2, name: "Removed person → Removed person" })).toBeVisible();
        await expect(adminPage.getByText(secretReason)).toHaveCount(0);
    } finally {
        await f.close();
    }
});

test("Swaps and handovers section appears in per-Person export, My Churches and account export (UI + API)", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const api = f.administrator.context.request;
        const swapReason = "Conference out of town";
        const createRes = await f.alice.context.request.post(`${f.base}/swaps`, {
            data: {
                kind: "swap",
                requesterAssignmentId: f.aliceAssign1.id,
                requesterSchedulePublishedAt: f.s1.schedule.publishedAt,
                targetAssignmentId: f.bobAssign2.id,
                targetSchedulePublishedAt: f.s2.schedule.publishedAt,
                reason: swapReason,
            },
        });
        expect(createRes.status()).toBe(201);
        const created = await createRes.json();

        // 1. Administrator's per-Person export (UI + API)
        const adminPage = await f.administrator.context.newPage();
        await adminPage.goto(`/${f.church.slug}/people/${f.aliceId}/export`);
        await expect(adminPage.getByRole("heading", { level: 2, name: "Swaps and handovers" })).toBeVisible();
        await expect(adminPage.getByText("Swap · Sound · Pending")).toBeVisible();
        await expect(adminPage.getByText("Requester · With Bob Swap")).toBeVisible();
        await expect(adminPage.getByText(`Reason: ${swapReason}`)).toBeVisible();

        const personExportRes = await api.get(`${f.base}/persons/${f.aliceId}/export`);
        expect(personExportRes.status()).toBe(200);
        const personExport = await personExportRes.json();
        expect(personExport.swaps).toEqual([
            expect.objectContaining({
                id: created.id,
                kind: "swap",
                role: "requester",
                status: "pending",
                counterpart: "Bob Swap",
                counterpartAwaitingConsent: false,
                reason: swapReason,
            }),
        ]);

        // 2. Account export & My Churches for Alice (UI + API; nothing added at AccountExport top level)
        const alicePage = await f.alice.context.newPage();
        await alicePage.goto("/settings/export");
        await expect(alicePage.getByRole("heading", { level: 2, name: "Swaps and handovers" })).toBeVisible();
        await expect(alicePage.getByText("Swap · Sound · Pending")).toBeVisible();
        await expect(alicePage.getByText("Requester · With Bob Swap")).toBeVisible();
        await expect(alicePage.getByText(`Reason: ${swapReason}`)).toBeVisible();

        const meExportRes = await f.alice.context.request.get("/api/v1/me/export");
        expect(meExportRes.status()).toBe(200);
        const meExport = await meExportRes.json();
        expect("swaps" in meExport).toBe(false);
        const aliceBlock = meExport.links.find((b: { church: { id: string } }) => b.church.id === f.church.id);
        expect(aliceBlock.swaps).toEqual([
            expect.objectContaining({
                id: created.id,
                kind: "swap",
                role: "requester",
                status: "pending",
                counterpart: "Bob Swap",
                reason: swapReason,
            }),
        ]);

        await alicePage.goto(`/settings/churches/${f.church.id}`);
        await expect(alicePage.getByRole("heading", { level: 2, name: "Swaps and handovers" })).toBeVisible();
        await expect(alicePage.getByText("Requester · With Bob Swap")).toBeVisible();
    } finally {
        await f.close();
    }
});

type SlideAnimation = { name: string; pseudo: string; from: string };

/** Records every view-transition CSS animation seen while `act` runs and settles. */
async function slideAnimationsDuring(page: Page, act: () => Promise<void>): Promise<SlideAnimation[]> {
    await page.evaluate(async () => {
        // Wait for any previous view-transition animation to finish before sampling the next move
        await Promise.all(
            document
                .getAnimations()
                .filter((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.includes("view-transition"))
                .map((a) => a.finished.catch(() => {})),
        );
        const seen = new Map<string, { name: string; pseudo: string; from: string }>();
        const w = window as unknown as { __slides: { seen: typeof seen; stop: boolean } };
        w.__slides = { seen, stop: false };
        const sample = () => {
            for (const animation of document.getAnimations()) {
                const effect = animation.effect as KeyframeEffect | null;
                if (!effect?.pseudoElement?.includes("view-transition")) continue;
                const name = (animation as CSSAnimation).animationName ?? "";
                const pseudo = effect.pseudoElement.replace(/\(.*\)/, "");
                const from = getComputedStyle(document.documentElement, effect.pseudoElement).getPropertyValue("--slide-from").trim();
                seen.set(`${name}|${pseudo}|${from}`, { name, pseudo, from });
            }
            if (!w.__slides.stop) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
    });
    await act();
    return page.evaluate(async () => {
        await new Promise((resolve) => setTimeout(resolve, 350));
        const w = window as unknown as { __slides: { seen: Map<string, { name: string; pseudo: string; from: string }>; stop: boolean } };
        w.__slides.stop = true;
        return [...w.__slides.seen.values()];
    });
}

test("on a phone, opening a Swap slides from the right, Back slides from the left restoring scroll and focus, and other moves are instant", async ({
    request,
    browser,
    baseURL,
}) => {
    const f = await setupSwapChurch(request, browser, baseURL!);
    try {
        const api = f.administrator.context.request;
        // Create 8 more published Services with Handovers to Carol so the list is genuinely scrollable on a phone
        const swapIds: string[] = [];
        for (let i = 1; i <= 8; i += 1) {
            const svc = await (
                await api.post(`${f.base}/services`, {
                    data: {
                        name: `Slide Service ${i}`,
                        localDate: `2029-07-${String(i).padStart(2, "0")}`,
                        startTime: "09:00",
                        endTime: "11:00",
                        endsNextDay: false,
                        ministries: [{ ministryId: f.sound.id, positions: [{ positionId: f.operator.id }] }],
                    },
                })
            ).json();
            expect(
                (
                    await api.post(`${f.base}/schedules/${svc.id}/${f.sound.id}/assignments`, {
                        data: { personId: f.aliceId, positionId: f.operator.id },
                    })
                ).status(),
            ).toBe(201);
            const pub = await (await api.post(`${f.base}/schedules/${svc.id}/${f.sound.id}/publish`)).json();
            const assign = pub.positions.flatMap((p: { assignments: { id: string }[] }) => p.assignments)[0]!;
            const created = await f.alice.context.request.post(`${f.base}/swaps`, {
                data: {
                    kind: "handover",
                    requesterAssignmentId: assign.id,
                    requesterSchedulePublishedAt: pub.publishedAt,
                    recipientPersonId: f.carolId,
                },
            });
            expect(created.status()).toBe(201);
            swapIds.push((await created.json()).id);
        }

        const swaps = `/${f.church.slug}/swaps`;
        const page = await f.carol.context.newPage();
        await page.setViewportSize({ width: 390, height: 600 });
        await page.goto(swaps);

        // Scroll down to an item near the bottom of the list
        const requests = page.getByRole("region", { name: "Requests" });
        const targetItem = requests.getByRole("link", { name: /Slide Service 1/ });
        await targetItem.scrollIntoViewIfNeeded();
        const scrollBefore = await page.evaluate(() => window.scrollY);
        expect(scrollBefore).toBeGreaterThan(100);

        // 1. Opening from the list slides from the right (+24px) and focuses the request title
        const openAnim = await slideAnimationsDuring(page, async () => {
            await targetItem.click();
            await expect(page).toHaveURL(`${swaps}?request=${swapIds[0]}`);
        });
        expect(openAnim).toEqual(
            expect.arrayContaining([
                { name: "slide-in", pseudo: "::view-transition-new", from: "24px" },
                { name: "slide-out", pseudo: "::view-transition-old", from: "24px" },
            ]),
        );
        await expect(page.getByRole("heading", { level: 2, name: "Alice Swap → Carol Swap" })).toBeFocused();

        // 2. "Back to requests" slides from the left (-24px), restores scroll, and focuses the request's item
        const backAnim = await slideAnimationsDuring(page, async () => {
            await page.getByRole("link", { name: "Back to requests" }).click();
            await expect(page).toHaveURL(swaps);
        });
        expect(backAnim).toEqual(
            expect.arrayContaining([
                { name: "slide-in", pseudo: "::view-transition-new", from: "calc(24px * -1)" },
                { name: "slide-out", pseudo: "::view-transition-old", from: "calc(24px * -1)" },
            ]),
        );
        const scrollAfter = await page.evaluate(() => window.scrollY);
        expect(Math.abs(scrollAfter - scrollBefore)).toBeLessThanOrEqual(4);
        await expect(targetItem).toBeFocused();

        // 3. Browser's Back is instant
        await slideAnimationsDuring(page, async () => {
            await targetItem.click();
            await expect(page).toHaveURL(`${swaps}?request=${swapIds[0]}`);
        });
        const browserBackAnim = await slideAnimationsDuring(page, async () => {
            await page.goBack();
            await expect(page).toHaveURL(swaps);
        });
        expect(browserBackAnim.filter((a) => a.name.startsWith("slide-"))).toEqual([]);

        // 4. Answering on a phone does not slide
        await slideAnimationsDuring(page, async () => {
            await targetItem.click();
            await expect(page).toHaveURL(`${swaps}?request=${swapIds[0]}`);
        });
        const answerAnim = await slideAnimationsDuring(page, async () => {
            await page.getByRole("button", { name: "Accept handover" }).click();
            await expect(page.getByText("Request accepted.")).toBeVisible();
        });
        expect(answerAnim.filter((a) => a.name.startsWith("slide-"))).toEqual([]);

        // 5. Opening from a direct link (as from an e-mail) is instant
        await page.goto(`${swaps}?request=${swapIds[1]}`);
        await expect(page.getByRole("heading", { level: 2, name: "Alice Swap → Carol Swap" })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.dataset.move)).toBeUndefined();

        // 6. Opening from the notification bell while on the Swaps list is instant
        await page.goto(swaps);
        await expect(requests).toBeVisible();
        await page.getByRole("button", { name: /Notifications/ }).click();
        const notificationItem = page
            .getByRole("menu")
            .getByRole("menuitem", { name: /Handover|Swap|requested/i })
            .first();
        await expect(notificationItem).toBeVisible();
        const bellAnim = await slideAnimationsDuring(page, async () => {
            await notificationItem.click();
            await expect(page).toHaveURL(/\/swaps\?request=/);
        });
        expect(bellAnim.filter((a) => a.name.startsWith("slide-"))).toEqual([]);

        // 7. On a wide screen, opening a request is instant
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto(swaps);
        const wideAnim = await slideAnimationsDuring(page, async () => {
            await requests.getByRole("link", { name: /Slide Service 2/ }).click();
            await expect(page).toHaveURL(`${swaps}?request=${swapIds[1]}`);
        });
        expect(wideAnim.filter((a) => a.name.startsWith("slide-"))).toEqual([]);

        // 8. With reduced motion on a phone, opening and going back are instant
        const storageState = await f.carol.context.storageState();
        const reducedContext = await browser.newContext({ baseURL: baseURL!, storageState, reducedMotion: "reduce" });
        const reducedPage = await reducedContext.newPage();
        await reducedPage.setViewportSize({ width: 390, height: 600 });
        await reducedPage.goto(swaps);
        const reducedOpen = await slideAnimationsDuring(reducedPage, async () => {
            await reducedPage
                .getByRole("region", { name: "Requests" })
                .getByRole("link", { name: /Slide Service 2/ })
                .click();
            await expect(reducedPage).toHaveURL(`${swaps}?request=${swapIds[1]}`);
        });
        expect(reducedOpen.filter((a) => a.name)).toEqual([]);
        const reducedBack = await slideAnimationsDuring(reducedPage, async () => {
            await reducedPage.getByRole("link", { name: "Back to requests" }).click();
            await expect(reducedPage).toHaveURL(swaps);
        });
        expect(reducedBack.filter((a) => a.name)).toEqual([]);
        await reducedContext.close();
    } finally {
        await f.close();
    }
});

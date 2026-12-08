import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { ADMIN, CHURCH } from "../setup/accounts";
import { createReadKey } from "../setup/api-keys";
import { churchRunByNewLogin, linkToChurch } from "../setup/churches";
import { newUserContext } from "../setup/users";

const signedOut = { storageState: { cookies: [], origins: [] } };

function isoDateDaysFromNow(days: number): string {
    const date = new Date(Date.now() + days * 86_400_000);
    return date.toISOString().slice(0, 10);
}

test("home lands on the person's last-used Church and greets them", async ({ page }) => {
    // The shared admin is in several Churches (seed): open one, and home brings them back to it
    await page.goto(`/${CHURCH.slug}`);
    await page.goto("/");

    await expect(page).toHaveURL(`/${CHURCH.slug}`);
    await expect(page.getByText(`Hello, ${ADMIN.name}.`)).toBeVisible();
});

test("the menu shows the open Church's screens, the Instance's and the person's own", async ({ page }) => {
    await page.goto(`/${CHURCH.slug}`);

    for (const [name, href] of [
        ["Home", `/${CHURCH.slug}`],
        ["Church settings", `/${CHURCH.slug}/settings`],
        ["People", `/${CHURCH.slug}/people`],
        ["Church audit log", `/${CHURCH.slug}/audit-log`],
        ["Church webhooks", `/${CHURCH.slug}/webhooks`],
        ["Churches", "/churches"],
        ["Users", "/users"],
        ["Audit log", "/audit-log"],
        ["API keys", "/api-keys"],
    ]) {
        await expect(page.getByRole("link", { name: name!, exact: true })).toHaveAttribute("href", href!);
    }
});

test("an Instance administrator reaches the instance-level users list from inside a Church", async ({ page }) => {
    await page.goto(`/${CHURCH.slug}`);
    await page.getByRole("link", { name: "Users", exact: true }).click();
    await expect(page).toHaveURL("/users");
    await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
    // Sample users (seed) may push the admin to another page: filter by e-mail through the URL (same query as the API)
    await page.goto(`/users?search=${encodeURIComponent(ADMIN.email)}`);

    await expect(page.getByRole("row", { name: new RegExp(ADMIN.email) })).toContainText("Instance administrator");
});

test("a linked login without a role sees only the Church's Home and their own screens", async ({ request, browser, baseURL }) => {
    const member = await newUserContext(browser, baseURL!);
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    await linkToChurch(administrator.context.request, church, member);
    const page = await member.context.newPage();

    await page.goto("/");
    await expect(page).toHaveURL(`/${church.slug}`);
    await expect(page.getByRole("link", { name: "Home", exact: true })).toHaveAttribute("href", `/${church.slug}`);
    await expect(page.getByRole("link", { name: "API keys" })).toBeVisible();
    for (const name of ["People", "Church settings", "Church audit log", "Church webhooks", "Churches", "Users"]) {
        await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
    }
    await Promise.all([member.context.close(), administrator.context.close()]);
});

test.describe("Unified Church Home — personal section and API parity", () => {
    test("renders personal blocks in order, handles inline Swaps/Assignments/Load more, omits personal for read-only Instance admin, and passes axe WCAG 2.2 AA", async ({
        request,
        browser,
        baseURL,
        page: adminPage,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;

        // Link Carol BEFORE publishing Privacy notice v1 so she has an active own Consent prompt once v1 is published
        const carol = await newUserContext(browser, baseURL!);
        await linkToChurch(api, church, carol);

        // Publish Privacy notice v1; Alice and Bob accept their invitations afterward so they already have Consent given
        expect(
            (
                await api.patch(`/api/v1/churches/${church.id}`, {
                    data: {
                        timeZone: "UTC",
                        dataProtectionContact: { name: "Privacy Desk", email: "privacy@example.com" },
                    },
                })
            ).status(),
        ).toBe(200);
        expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).status()).toBe(201);

        const alice = await newUserContext(browser, baseURL!);
        const bob = await newUserContext(browser, baseURL!);
        const alicePersonId = await linkToChurch(api, church, alice);
        const bobPersonId = await linkToChurch(api, church, bob);

        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound", icon: "audio-lines", color: "slate" } })).json();
        const welcome = await (
            await api.post(`${base}/ministries`, { data: { name: "Welcome", icon: "door-open", color: "amber" } })
        ).json();
        expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId: alicePersonId } })).status()).toBe(201);
        expect((await api.post(`${base}/ministries/${sound.id}/people`, { data: { personId: bobPersonId } })).status()).toBe(201);
        expect((await api.post(`${base}/ministries/${welcome.id}/people`, { data: { personId: bobPersonId } })).status()).toBe(201);

        const operator = await (
            await api.post(`${base}/ministries/${sound.id}/positions`, { data: { name: "Operator", defaultCoverage: 1 } })
        ).json();
        const welcomePos = `implicit:${welcome.id}`;

        // Create imminent Services for urgency badges: tomorrow (days+1), in 2 days (days+2), and 20 more for Load more (total 21 for Bob)
        const createAndPublish = async (
            name: string,
            localDate: string,
            ministryId: string,
            positionId: string,
            personId: string,
            startTime = "14:00",
            endTime = "15:00",
        ) => {
            const service = await (
                await api.post(`${base}/services`, {
                    data: {
                        name,
                        localDate,
                        startTime,
                        endTime,
                        endsNextDay: false,
                        ministries: [{ ministryId, positions: [{ positionId }] }],
                    },
                })
            ).json();
            expect(
                (await api.post(`${base}/schedules/${service.id}/${ministryId}/assignments`, { data: { personId, positionId } })).status(),
            ).toBe(201);
            const published = await (await api.post(`${base}/schedules/${service.id}/${ministryId}/publish`)).json();
            const assignmentId = published.positions[0].assignments[0].id as string;
            return { service, published, assignmentId };
        };

        const tomorrowDate = isoDateDaysFromNow(1);
        const inTwoDaysDate = isoDateDaysFromNow(2);
        const handoverDate = isoDateDaysFromNow(10);
        const acceptHandoverDate = isoDateDaysFromNow(12);
        const sentHandoverDate = isoDateDaysFromNow(11);

        // Bob's imminent Assignments: Tomorrow (implicit position in Welcome -> omitted) and In 2 days (explicit Operator in Sound)
        const bobTomorrow = await createAndPublish("Tomorrow Worship", tomorrowDate, welcome.id, welcomePos, bobPersonId, "10:00", "11:00");
        await createAndPublish("In Two Days Worship", inTwoDaysDate, sound.id, operator.id, bobPersonId, "10:00", "11:00");

        // Bob has a Sent Handover on day+11 and two Received Handovers from Alice (day+10 with Conflict to refuse, day+12 to accept)
        const bobSentSource = await createAndPublish("Sent Handover Service", sentHandoverDate, sound.id, operator.id, bobPersonId);
        const aliceIncomingRefuse = await createAndPublish("Incoming Handover Service", handoverDate, sound.id, operator.id, alicePersonId);
        const aliceIncomingAccept = await createAndPublish(
            "Accept Handover Service",
            acceptHandoverDate,
            sound.id,
            operator.id,
            alicePersonId,
        );

        // Bob declares unavailability on handoverDate -> inline incoming Conflict warning on received Handover
        expect(
            (
                await bob.context.request.post("/api/v1/me/unavailabilities", {
                    data: { kind: "dates", startDate: handoverDate, endDate: handoverDate, reason: "Away" },
                })
            ).status(),
        ).toBe(201);

        // Alice sends two Handovers to Bob (received by Bob); Bob sends Handover to Alice (sent by Bob)
        expect(
            (
                await alice.context.request.post(`${base}/swaps`, {
                    data: {
                        kind: "handover",
                        requesterAssignmentId: aliceIncomingRefuse.assignmentId,
                        requesterSchedulePublishedAt: aliceIncomingRefuse.published.publishedAt,
                        recipientPersonId: bobPersonId,
                        reason: "Could you cover sound?",
                    },
                })
            ).status(),
        ).toBe(201);
        expect(
            (
                await alice.context.request.post(`${base}/swaps`, {
                    data: {
                        kind: "handover",
                        requesterAssignmentId: aliceIncomingAccept.assignmentId,
                        requesterSchedulePublishedAt: aliceIncomingAccept.published.publishedAt,
                        recipientPersonId: bobPersonId,
                        reason: "Switch with me please",
                    },
                })
            ).status(),
        ).toBe(201);
        expect(
            (
                await bob.context.request.post(`${base}/swaps`, {
                    data: {
                        kind: "handover",
                        requesterAssignmentId: bobSentSource.assignmentId,
                        requesterSchedulePublishedAt: bobSentSource.published.publishedAt,
                        recipientPersonId: alicePersonId,
                    },
                })
            ).status(),
        ).toBe(201);

        // Create 18 more future Assignments for Bob (total = 3 + 18 = 21 -> triggers "Load more")
        for (let i = 0; i < 18; i += 1) {
            await createAndPublish(
                `Future Service ${String(i + 1).padStart(2, "0")}`,
                isoDateDaysFromNow(20 + i),
                welcome.id,
                welcomePos,
                bobPersonId,
            );
        }

        // Carol (linked before Privacy notice v1 was published) sees her Consent prompt strictly above Assignments
        const carolPage = await carol.context.newPage();
        await carolPage.goto(`/${church.slug}`);
        const consentBox = await carolPage.getByRole("region", { name: "Your consent" }).boundingBox();
        const carolAssignmentsBox = await carolPage.getByRole("region", { name: "Your upcoming Assignments" }).boundingBox();
        expect(consentBox).not.toBeNull();
        expect(carolAssignmentsBox).not.toBeNull();
        expect(consentBox!.y).toBeLessThan(carolAssignmentsBox!.y);

        // Bob visits Church Home: verify strict block order (received Swaps -> Assignments -> sent Swaps)
        const bobPage = await bob.context.newPage();
        await bobPage.goto(`/${church.slug}`);
        const receivedRegion = bobPage.getByRole("region", { name: "Swaps and handovers awaiting your answer" });
        const assignmentsRegion = bobPage.getByRole("region", { name: "Your upcoming Assignments" });
        const sentRegion = bobPage.getByRole("region", { name: "Requests you sent" });

        await expect(receivedRegion).toBeVisible();
        await expect(assignmentsRegion).toBeVisible();
        await expect(sentRegion).toBeVisible();

        const [recBox, asgBox, sentBox] = await Promise.all([
            receivedRegion.boundingBox(),
            assignmentsRegion.boundingBox(),
            sentRegion.boundingBox(),
        ]);
        expect(recBox!.y).toBeLessThan(asgBox!.y);
        expect(asgBox!.y).toBeLessThan(sentBox!.y);

        // Received Swap shows reason, incoming Conflict warning, and accepts/refuses inline
        await expect(receivedRegion).toContainText("Could you cover sound?");
        await expect(receivedRegion).toContainText("You are unavailable then");

        // Urgency badges on Bob's Assignments + implicit position omitted on Welcome, explicit "Operator" shown on Sound
        const tomorrowCard = assignmentsRegion.getByRole("listitem").filter({ hasText: "Tomorrow Worship" });
        await expect(tomorrowCard).toContainText("Tomorrow");
        await expect(tomorrowCard).not.toContainText("General");
        const inTwoDaysCard = assignmentsRegion.getByRole("listitem").filter({ hasText: "In Two Days Worship" });
        await expect(inTwoDaysCard).toContainText("In 2 days");
        await expect(inTwoDaysCard).toContainText("Operator");

        // Axe WCAG 2.2 AA check on populated personal Church Home
        await bobPage.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
        const axe = await new AxeBuilder({ page: bobPage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
        expect(axe.violations).toEqual([]);

        // "Load more" fetches page 2 from /my-assignments (20 -> 21 items)
        await expect(assignmentsRegion.getByRole("listitem")).toHaveCount(20);
        await assignmentsRegion.getByRole("button", { name: "Load more" }).click();
        await expect(assignmentsRegion.getByRole("listitem")).toHaveCount(21);
        await expect(assignmentsRegion.getByRole("button", { name: "Load more" })).toHaveCount(0);

        // Inline Confirm on Tomorrow Worship (page 1) and inline Decline on the 21st item (page 2 -> proves loaded extra page refreshes)
        await tomorrowCard.getByRole("button", { name: "Confirm" }).click();
        await expect(tomorrowCard.getByText("Confirmed", { exact: true })).toBeVisible();

        const loadedPageTwoCard = assignmentsRegion.getByRole("listitem").filter({ hasText: "Future Service 18" });
        await loadedPageTwoCard.getByRole("button", { name: "Decline" }).click();
        await bobPage.getByRole("alertdialog").getByRole("button", { name: "Decline" }).click();
        await expect(loadedPageTwoCard.getByText("Declined", { exact: true })).toBeVisible();

        // Inline Refuse on the first received Handover (with Conflict) and inline Accept on the second received Handover
        const refuseCard = receivedRegion.getByRole("listitem").filter({ hasText: "Incoming Handover Service" });
        await refuseCard.getByRole("button", { name: "Refuse" }).click();
        await expect(refuseCard).toHaveCount(0);

        const acceptCard = receivedRegion.getByRole("listitem").filter({ hasText: "Accept Handover Service" });
        await acceptCard.getByRole("button", { name: "Accept handover" }).click();
        await expect(receivedRegion).toHaveCount(0);
        await expect(assignmentsRegion.getByRole("listitem").filter({ hasText: "Accept Handover Service" })).toContainText("Confirmed");

        // Inline Withdraw (with confirmation) on sent Handover -> sent Swaps section disappears
        await sentRegion.getByRole("button", { name: "Withdraw request" }).click();
        await bobPage.getByRole("alertdialog").getByRole("button", { name: "Withdraw request" }).click();
        await expect(sentRegion).toHaveCount(0);

        // Read-only Instance administrator (no local Link) sees NO personal section
        await adminPage.goto(`/${church.slug}`);
        await expect(adminPage.getByRole("heading", { name: church.name, level: 1 })).toBeVisible();
        await expect(adminPage.getByRole("region", { name: "Your upcoming Assignments" })).toHaveCount(0);

        // API parity for /home and /my-assignments (session, read API key, 401, 404)
        const carolSessionHome = await (await carol.context.request.get(`${base}/home`)).json();
        expect(carolSessionHome).toMatchObject({
            personal: {
                consentPrompt: { minor: false, notice: { version: 1 } },
                receivedSwaps: { items: [], total: 0, hasMore: false },
                assignments: { items: [], total: 0, pendingCount: 0, hasMore: false },
                sentSwaps: { items: [], total: 0, hasMore: false },
            },
            nextService: null,
            churchAttention: null,
            ministryAttention: null,
        });

        const bobReadKey = await createReadKey(bobPage);
        const carolReadKey = await createReadKey(carolPage);
        const [bobKeyCtx, carolKeyCtx, anonCtx, stranger] = await Promise.all([
            browser.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": bobReadKey } }),
            browser.newContext({ baseURL, ...signedOut, extraHTTPHeaders: { "x-api-key": carolReadKey } }),
            browser.newContext({ baseURL, ...signedOut }),
            newUserContext(browser, baseURL!),
        ]);
        try {
            // Carol's read API key gets consentPrompt: null
            const carolKeyHome = await carolKeyCtx.request.get(`${base}/home`);
            expect(carolKeyHome.status()).toBe(200);
            expect((await carolKeyHome.json()).personal.consentPrompt).toBeNull();

            // Bob's read API key gets his Assignments with urgencyBadge + Ministry icon/color on both /home and /my-assignments
            const bobKeyHome = await bobKeyCtx.request.get(`${base}/home`);
            expect(bobKeyHome.status()).toBe(200);
            const bobHomeJson = await bobKeyHome.json();
            expect(bobHomeJson.personal.assignments.items[0]).toMatchObject({
                id: bobTomorrow.assignmentId,
                urgencyBadge: "tomorrow",
                ministry: { ministryId: welcome.id, name: "Welcome", icon: "door-open", color: "amber" },
            });

            const bobKeyMy = await bobKeyCtx.request.get(`${base}/schedules/my-assignments?page=1&pageSize=20`);
            expect(bobKeyMy.status()).toBe(200);
            expect((await bobKeyMy.json()).data[0]).toMatchObject({
                id: bobTomorrow.assignmentId,
                urgencyBadge: "tomorrow",
                ministry: { ministryId: welcome.id, name: "Welcome", icon: "door-open", color: "amber" },
            });

            // 401 unauthenticated
            expect((await anonCtx.request.get(`${base}/home`)).status()).toBe(401);
            expect((await anonCtx.request.get(`${base}/schedules/my-assignments`)).status()).toBe(401);

            // 404 for stranger without access to the Church
            expect((await stranger.context.request.get(`${base}/home`)).status()).toBe(404);
            expect((await stranger.context.request.get(`${base}/schedules/my-assignments`)).status()).toBe(404);
        } finally {
            await Promise.all([bobKeyCtx.close(), carolKeyCtx.close(), anonCtx.close(), stranger.context.close()]);
        }

        await Promise.all([alice.context.close(), bob.context.close(), carol.context.close(), administrator.context.close()]);
    });
});

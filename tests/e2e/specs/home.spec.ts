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
            nextService: { service: { name: "Tomorrow Worship" } },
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

test.describe("Next Service card and API parity", () => {
    test("renders both empty states, Consent masking per viewer, Ministry deep-link, read-only Instance admin view, API parity, and passes axe WCAG 2.2 AA", async ({
        request,
        browser,
        baseURL,
        page: adminPage,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;

        // Link awaitingPerson BEFORE Privacy notice v1 so they stay awaiting Consent when requireConsent is active
        const awaitingPerson = await newUserContext(browser, baseURL!, {}, "Awaiting Person");
        const awaitingPersonId = await linkToChurch(api, church, awaitingPerson);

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

        const [regularViewer, soundLeader, confirmedPerson] = await Promise.all([
            newUserContext(browser, baseURL!, {}, "Regular Viewer"),
            newUserContext(browser, baseURL!, {}, "Sound Leader"),
            newUserContext(browser, baseURL!, {}, "Confirmed Person"),
        ]);
        const [regularViewerId, soundLeaderId, confirmedPersonId] = await Promise.all([
            linkToChurch(api, church, regularViewer),
            linkToChurch(api, church, soundLeader),
            linkToChurch(api, church, confirmedPerson),
        ]);
        void regularViewerId;

        const viewerPage = await regularViewer.context.newPage();

        // 1. Empty state when nextService === null
        await viewerPage.goto(`/${church.slug}`);
        const emptyNextCard = viewerPage.getByRole("region", { name: "No upcoming services" });
        await expect(emptyNextCard).toBeVisible();
        await expect(emptyNextCard).toContainText("When a future Service is scheduled");
        expect((await (await regularViewer.context.request.get(`${base}/home`)).json()).nextService).toBeNull();

        // Setup Sound (explicit Position "Operator") and Welcome (implicit Position)
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound", icon: "audio-lines", color: "slate" } })).json();
        const welcome = await (
            await api.post(`${base}/ministries`, { data: { name: "Welcome", icon: "door-open", color: "amber" } })
        ).json();
        const operator = await (
            await api.post(`${base}/ministries/${sound.id}/positions`, { data: { name: "Operator", defaultCoverage: 2 } })
        ).json();
        const welcomePos = `implicit:${welcome.id}`;

        await Promise.all([
            api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: soundLeaderId } }),
            api.post(`${base}/ministries/${sound.id}/people`, { data: { personId: confirmedPersonId } }),
            api.post(`${base}/ministries/${sound.id}/people`, { data: { personId: awaitingPersonId } }),
            api.post(`${base}/ministries/${welcome.id}/people`, { data: { personId: awaitingPersonId } }),
        ]);

        // 2. Empty state when next Service exists but has zero Published Schedules
        const tomorrowDate = isoDateDaysFromNow(1);
        const svc = await (
            await api.post(`${base}/services`, {
                data: {
                    name: "Sabbath Worship",
                    localDate: tomorrowDate,
                    startTime: "09:00",
                    endTime: "11:00",
                    endsNextDay: false,
                    ministries: [
                        { ministryId: sound.id, positions: [{ positionId: operator.id, coverageOverride: 2 }] },
                        { ministryId: welcome.id, positions: [{ positionId: welcomePos, coverageOverride: 1 }] },
                    ],
                },
            })
        ).json();

        await viewerPage.reload();
        const unpublishedCard = viewerPage.getByRole("region", { name: "Sabbath Worship" });
        await expect(unpublishedCard).toBeVisible();
        await expect(unpublishedCard).toContainText("Next Service · Tomorrow");
        await expect(unpublishedCard).toContainText("No Schedules have been published for this Service yet.");
        await expect(unpublishedCard.getByRole("link", { name: "View schedules", exact: true })).toHaveAttribute(
            "href",
            `/${church.slug}/schedules`,
        );

        // 3. Publish Sound (confirmedPerson confirmed + awaitingPerson pending) and Welcome (awaitingPerson pending, implicit Position)
        expect(
            (
                await api.post(`${base}/schedules/${svc.id}/${sound.id}/assignments`, {
                    data: { personId: confirmedPersonId, positionId: operator.id },
                })
            ).status(),
        ).toBe(201);
        expect(
            (
                await api.post(`${base}/schedules/${svc.id}/${sound.id}/assignments`, {
                    data: { personId: awaitingPersonId, positionId: operator.id },
                })
            ).status(),
        ).toBe(201);
        const pubSound = await (await api.post(`${base}/schedules/${svc.id}/${sound.id}/publish`)).json();
        const confirmedAsg = pubSound.positions
            .flatMap((p: { assignments: { id: string; person: { personId: string } | null }[] }) => p.assignments)
            .find((a: { person: { personId: string } | null }) => a.person?.personId === confirmedPersonId);
        expect(
            (
                await confirmedPerson.context.request.post(
                    `${base}/schedules/${svc.id}/${sound.id}/assignments/${confirmedAsg.id}/respond`,
                    {
                        data: { response: "confirm" },
                    },
                )
            ).status(),
        ).toBe(200);

        expect(
            (
                await api.post(`${base}/schedules/${svc.id}/${welcome.id}/assignments`, {
                    data: { personId: awaitingPersonId, positionId: welcomePos },
                })
            ).status(),
        ).toBe(201);
        expect((await api.post(`${base}/schedules/${svc.id}/${welcome.id}/publish`)).status()).toBe(200);

        // Regular viewer: sees Next Service below personal section, Consent masking in BOTH Ministries, explicit Operator, deep-link to Schedule
        await viewerPage.reload();
        const personalBox = await viewerPage.getByRole("region", { name: "Your upcoming Assignments" }).boundingBox();
        const nextCard = viewerPage.getByRole("region", { name: "Sabbath Worship" });
        const nextBox = await nextCard.boundingBox();
        expect(personalBox).not.toBeNull();
        expect(nextBox).not.toBeNull();
        expect(personalBox!.y).toBeLessThan(nextBox!.y);

        await expect(nextCard).toContainText(confirmedPerson.user.name);
        await expect(nextCard).toContainText("(Operator)");
        await expect(nextCard).toContainText("Awaiting consent");
        await expect(nextCard).not.toContainText(awaitingPerson.user.name);

        // Axe WCAG 2.2 AA check on populated Next Service card
        await viewerPage.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
        const viewerAxe = await new AxeBuilder({ page: viewerPage })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze();
        expect(viewerAxe.violations).toEqual([]);

        // Ministry strip deep-link to /<church>/schedules/<serviceId>/<ministryId>
        const soundLink = nextCard.getByRole("link", { name: "Sound", exact: true });
        await expect(soundLink).toHaveAttribute("href", `/${church.slug}/schedules/${svc.id}/${sound.id}`);
        await soundLink.click();
        await expect(viewerPage).toHaveURL(`/${church.slug}/schedules/${svc.id}/${sound.id}`);

        // Ministry leader of Sound: sees awaitingPerson unmasked in Sound and masked in Welcome
        const leaderPage = await soundLeader.context.newPage();
        await leaderPage.goto(`/${church.slug}`);
        const leaderNext = leaderPage.getByRole("region", { name: "Sabbath Worship" });
        const leaderSoundStrip = leaderNext
            .locator("li")
            .filter({ has: leaderPage.getByRole("link", { name: "Sound", exact: true }) })
            .first();
        const leaderWelcomeStrip = leaderNext
            .locator("li")
            .filter({ has: leaderPage.getByRole("link", { name: "Welcome", exact: true }) })
            .first();
        await expect(leaderSoundStrip).toContainText(awaitingPerson.user.name);
        await expect(leaderWelcomeStrip).toContainText("Awaiting consent");
        await expect(leaderWelcomeStrip).not.toContainText(awaitingPerson.user.name);

        // Read-only Instance administrator: sees Next Service card with NO personal section and Consent masking
        await adminPage.goto(`/${church.slug}`);
        await expect(adminPage.getByRole("region", { name: "Your upcoming Assignments" })).toHaveCount(0);
        const adminNext = adminPage.getByRole("region", { name: "Sabbath Worship" });
        await expect(adminNext).toBeVisible();
        await expect(adminNext).toContainText(confirmedPerson.user.name);
        await expect(adminNext).toContainText("Awaiting consent");
        await expect(adminNext).not.toContainText(awaitingPerson.user.name);

        await adminPage.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
        const adminAxe = await new AxeBuilder({ page: adminPage })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze();
        expect(adminAxe.violations).toEqual([]);

        // API parity for nextService across regular viewer and Sound leader (contact-free)
        const viewerHomeJson = await (await regularViewer.context.request.get(`${base}/home`)).json();
        expect(viewerHomeJson.nextService).toMatchObject({
            service: { id: svc.id, name: "Sabbath Worship", localDate: tomorrowDate },
            ministries: [
                {
                    ministry: { id: sound.id, name: "Sound", icon: "audio-lines", color: "slate" },
                    assignments: [
                        {
                            positionName: "Operator",
                            status: "confirmed",
                            person: { personId: confirmedPersonId, name: confirmedPerson.user.name, photo: null },
                            awaitingConsent: false,
                        },
                        { positionName: "Operator", status: "pending", person: null, awaitingConsent: true },
                    ],
                },
                {
                    ministry: { id: welcome.id, name: "Welcome", icon: "door-open", color: "amber" },
                    assignments: [{ positionName: null, status: "pending", person: null, awaitingConsent: true }],
                },
            ],
        });
        expect("email" in viewerHomeJson.nextService.ministries[0].assignments[0].person).toBe(false);
        expect("phone" in viewerHomeJson.nextService.ministries[0].assignments[0].person).toBe(false);

        const leaderHomeJson = await (await soundLeader.context.request.get(`${base}/home`)).json();
        expect(leaderHomeJson.nextService.ministries[0].assignments[1].person).toEqual({
            personId: awaitingPersonId,
            name: awaitingPerson.user.name,
            photo: null,
        });
        expect(leaderHomeJson.nextService.ministries[1].assignments[0].person).toBeNull();

        await Promise.all([
            awaitingPerson.context.close(),
            regularViewer.context.close(),
            soundLeader.context.close(),
            confirmedPerson.context.close(),
            administrator.context.close(),
        ]);
    });
});

/** Next future America/New_York spring-forward Sunday strictly beyond the 4-week operational horizon. */
function nextUsSpringForwardDate(): string {
    const now = new Date();
    const cutoff = new Date(now.getTime() + 45 * 86400_000);
    for (let year = now.getUTCFullYear(); year <= now.getUTCFullYear() + 2; year++) {
        const mar1Dow = new Date(Date.UTC(year, 2, 1)).getUTCDay();
        const secondSunday = 8 + ((7 - mar1Dow) % 7);
        const candidate = new Date(Date.UTC(year, 2, secondSunday));
        if (candidate.getTime() > cutoff.getTime()) {
            return `${year}-03-${String(secondSunday).padStart(2, "0")}`;
        }
    }
    throw new Error("Could not compute next US spring-forward date");
}

test.describe("Church administrator attention queue and API parity", () => {
    test("renders all four attention rows with deep-links, transitions to calm all-caught-up state, stays hidden for Ministry leaders and read-only Instance admins, matches API, and passes axe WCAG 2.2 AA", async ({
        request,
        browser,
        baseURL,
        page: instanceAdminPage,
    }) => {
        const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
        const api = administrator.context.request;
        const base = `/api/v1/churches/${church.id}`;

        // Set timeZone to America/New_York (leave Privacy notice v1 unpublished so privacySetupNeeded === true)
        expect(
            (
                await api.patch(`/api/v1/churches/${church.id}`, {
                    data: {
                        timeZone: "America/New_York",
                        dataProtectionContact: { name: "Privacy Desk", email: "privacy@example.com" },
                    },
                })
            ).status(),
        ).toBe(200);

        // Create two Ministries: Sound (with active leader) and Music (leaderless)
        const sound = await (await api.post(`${base}/ministries`, { data: { name: "Sound", icon: "audio-lines", color: "slate" } })).json();
        const music = await (await api.post(`${base}/ministries`, { data: { name: "Music", icon: "music", color: "violet" } })).json();

        const [soundLeader, pendingPerson] = await Promise.all([
            newUserContext(browser, baseURL!, {}, "Sound Leader"),
            newUserContext(browser, baseURL!, {}, "Pending Person"),
        ]);
        const [soundLeaderId] = await Promise.all([linkToChurch(api, church, soundLeader), linkToChurch(api, church, pendingPerson)]);
        expect((await api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: soundLeaderId } })).status()).toBe(201);

        // Create a distant (> 4 weeks) timePending Service on America/New_York spring-forward Sunday (02:30 is skipped)
        const dstDate = nextUsSpringForwardDate();
        const dstMonth = dstDate.slice(0, 7);
        const pendingServiceRes = await api.post(`${base}/services`, {
            data: {
                name: "DST Review Worship",
                localDate: dstDate,
                startTime: "02:30",
                endTime: "03:30",
                endsNextDay: false,
                ministries: [],
            },
        });
        expect(pendingServiceRes.status()).toBe(201);
        const pendingService = await pendingServiceRes.json();
        expect(pendingService.timeStatus).toBe("pending");

        // 1. Church administrator sees all four attention rows inside Church attention with expected deep-links
        const adminPage = await administrator.context.newPage();
        await adminPage.goto(`/${church.slug}`);
        const attentionSection = adminPage.getByRole("region", { name: "Church attention" });
        await expect(attentionSection).toBeVisible();
        // Row 1: Privacy setup card linking to /<church>/privacy-notice
        await expect(attentionSection).toContainText("Set up your church's privacy");
        await expect(attentionSection.getByRole("link", { name: "Review the notice" })).toHaveAttribute(
            "href",
            `/${church.slug}/privacy-notice`,
        );
        // Row 2: timePending Service linking to /<church>/services?month=YYYY-MM
        await expect(attentionSection).toContainText("1 Service needs time zone review");
        const serviceLink = attentionSection.getByRole("link", { name: /DST Review Worship/ });
        await expect(serviceLink).toHaveAttribute("href", `/${church.slug}/services?month=${dstMonth}`);
        // Row 3: Leaderless active Ministry (Music only, not Sound) linking to /<church>/ministries/<id>
        await expect(attentionSection).toContainText("1 Ministry has no active leader");
        const musicLink = attentionSection.getByRole("link", { name: "Music", exact: true });
        await expect(musicLink).toHaveAttribute("href", `/${church.slug}/ministries/${music.id}`);
        await expect(attentionSection.getByRole("link", { name: "Sound", exact: true })).toHaveCount(0);
        // Row 4: Consent pending count (3 active Links: admin + soundLeader + pendingPerson, never listing individual names)
        await expect(attentionSection).toContainText("3 active Persons awaiting Consent");
        await expect(attentionSection).not.toContainText(pendingPerson.user.name);
        const peopleLink = attentionSection.getByRole("link", { name: "Review people" });
        await expect(peopleLink).toHaveAttribute("href", `/${church.slug}/people?filter=consent-pending`);

        // Accessibility check (WCAG 2.2 AA) on populated Church attention queue
        await adminPage.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
        const populatedAxe = await new AxeBuilder({ page: adminPage })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze();
        expect(populatedAxe.violations).toEqual([]);

        // Verify deep-link navigation to /<church>/people?filter=consent-pending and /<church>/ministries/<id>
        await musicLink.click();
        await expect(adminPage).toHaveURL(`/${church.slug}/ministries/${music.id}`);
        await adminPage.goto(`/${church.slug}`);
        await adminPage.getByRole("region", { name: "Church attention" }).getByRole("link", { name: "Review people" }).click();
        await expect(adminPage).toHaveURL(`/${church.slug}/people?filter=consent-pending`);

        // 2. API parity for churchAttention (Church admin vs Ministry leader vs read-only Instance admin)
        const adminHomeJson = await (await api.get(`${base}/home`)).json();
        expect(adminHomeJson.churchAttention).toMatchObject({
            privacySetupNeeded: true,
            timePendingServices: {
                total: 1,
                hasMore: false,
                items: [{ id: pendingService.id, name: "DST Review Worship", localDate: dstDate, timeStatus: "pending" }],
            },
            leaderlessMinistries: {
                total: 1,
                hasMore: false,
                items: [{ id: music.id, name: "Music", icon: "music", color: "violet" }],
            },
            consentPendingCount: 3,
        });
        expect("retentionMismatch" in adminHomeJson.churchAttention).toBe(false);

        expect((await (await soundLeader.context.request.get(`${base}/home`)).json()).churchAttention).toBeNull();
        expect((await (await request.get(`${base}/home`)).json()).churchAttention).toBeNull();

        // 3. Ministry leader and read-only Instance admin see NO Church attention section in the UI
        const leaderPage = await soundLeader.context.newPage();
        await leaderPage.goto(`/${church.slug}`);
        await expect(leaderPage.getByRole("region", { name: "Church attention" })).toHaveCount(0);

        await instanceAdminPage.goto(`/${church.slug}`);
        await expect(instanceAdminPage.getByRole("region", { name: "Church attention" })).toHaveCount(0);

        // 4. Resolve all four items -> calm "all caught up" state
        expect((await api.post(`${base}/privacy-notice/publish`, { data: {} })).status()).toBe(201);
        expect(
            (
                await api.patch(`${base}/services/${pendingService.id}/time`, {
                    data: { start: { kind: "time", time: "03:00" } },
                })
            ).status(),
        ).toBe(200);
        expect((await api.post(`${base}/ministries/${music.id}/leaders`, { data: { personId: soundLeaderId } })).status()).toBe(201);
        expect((await api.patch(`/api/v1/churches/${church.id}`, { data: { requireConsent: false } })).status()).toBe(200);

        await adminPage.goto(`/${church.slug}`);
        const caughtUpSection = adminPage.getByRole("region", { name: "Church attention" });
        await expect(caughtUpSection).toBeVisible();
        await expect(caughtUpSection).toContainText("Everything Church-wide is up to date.");
        expect((await (await api.get(`${base}/home`)).json()).churchAttention).toEqual({
            privacySetupNeeded: false,
            timePendingServices: { items: [], total: 0, hasMore: false },
            leaderlessMinistries: { items: [], total: 0, hasMore: false },
            consentPendingCount: null,
            whatsAppDisconnectedSince: null,
        });

        await adminPage.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
        const caughtUpAxe = await new AxeBuilder({ page: adminPage })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze();
        expect(caughtUpAxe.violations).toEqual([]);

        await Promise.all([soundLeader.context.close(), pendingPerson.context.close(), administrator.context.close()]);
    });
});

test("Ministry attention scopes planning by leadership and links each Service to its Schedule", async ({
    request,
    browser,
    baseURL,
    page: instancePage,
}) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const leader = await newUserContext(browser, baseURL!);
    const leaderId = await linkToChurch(api, church, leader);
    const [sound, music] = await Promise.all(
        ["Sound", "Music"].map(async (name) => {
            const response = await api.post(`${base}/ministries`, { data: { name, icon: "music", color: "violet" } });
            expect(response.status()).toBe(201);
            return response.json();
        }),
    );
    const adminIdentity = await api.get("/api/v1/me");
    const { personId: adminId } = await adminIdentity.json();
    for (const personId of [adminId, leaderId]) {
        expect((await api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId } })).status()).toBe(201);
    }
    const response = await api.post(`${base}/services`, {
        data: {
            name: "Upcoming Worship",
            localDate: isoDateDaysFromNow(2),
            startTime: "09:00",
            endTime: "10:00",
            endsNextDay: false,
            ministries: [sound, music].map(({ id }) => ({
                ministryId: id,
                positions: [{ positionId: `implicit:${id}`, coverageOverride: 2 }],
            })),
        },
    });
    expect(response.status()).toBe(201);
    const service = await response.json();
    const path = `/${church.slug}/schedules/${service.id}/${sound.id}`;
    expect(
        (
            await api.post(`${base}/schedules/${service.id}/${sound.id}/assignments`, {
                data: { personId: leaderId, positionId: `implicit:${sound.id}` },
            })
        ).status(),
    ).toBe(201);
    const adminPage = await administrator.context.newPage();
    await adminPage.goto(`/${church.slug}`);
    const section = adminPage.getByRole("region", { name: "Ministry attention" });
    await expect(section.getByRole("heading", { name: "Ministries you lead" })).toBeVisible();
    await expect(section.getByRole("heading", { name: "Other church ministries" })).toBeVisible();
    const soundCard = section.getByRole("article", { name: "Sound" });
    await expect(soundCard.getByText("Upcoming Worship", { exact: true })).toHaveCount(1);
    await expect(soundCard.getByText("Draft", { exact: true })).toBeVisible();
    await expect(soundCard.getByText("1 vacant", { exact: true })).toBeVisible();
    await expect(soundCard.getByRole("link", { name: /Open draft/ })).toHaveAttribute("href", path);
    expect((await (await api.get(`${base}/home`)).json()).ministryAttention).toMatchObject([
        {
            ministry: { id: sound.id },
            isOwnLed: true,
            missingOrDraftSchedules: [{ status: "draft", service: { id: service.id } }],
            vacantPositions: [{ remainingVacancies: 1 }],
        },
        { ministry: { id: music.id }, isOwnLed: false, missingOrDraftSchedules: [{ status: "absent", service: { id: service.id } }] },
    ]);
    expect(
        (
            await new AxeBuilder({ page: adminPage })
                .include("#home-ministry-attention")
                .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
                .analyze()
        ).violations,
    ).toEqual([]);

    const leaderPage = await leader.context.newPage();
    await leaderPage.goto(`/${church.slug}`);
    await expect(leaderPage.getByRole("region", { name: "Ministry attention" }).getByRole("article")).toHaveCount(1);
    await expect(leaderPage.getByRole("heading", { name: "Ministries you lead" })).toHaveCount(0);
    await instancePage.goto(`/${church.slug}`);
    await expect(instancePage.getByRole("region", { name: "Ministry attention" })).toHaveCount(0);

    expect((await api.post(`${base}/services/${service.id}/cancel`)).status()).toBe(200);
    await adminPage.reload();
    await expect(section).toContainText("All caught up for the next 4 weeks.");
    await leader.context.close();
    await administrator.context.close();
});

test("Ministry attention combines live follow-up and coverage in a single Service row", async ({ request, browser, baseURL }) => {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL!);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const participant = await newUserContext(browser, baseURL!);
    try {
        expect((await api.patch(base, { data: { requireConsent: false, confirmationDeadlineDays: null, timeZone: "UTC" } })).status()).toBe(
            200,
        );
        const { personId: adminId } = await (await api.get("/api/v1/me")).json();
        const participantId = await linkToChurch(api, church, participant);
        const unreached = await api.post(`${base}/persons`, { data: { name: "Unreached volunteer", phone: "+254712345678" } });
        expect(unreached.status()).toBe(201);
        const { id: unreachedId } = await unreached.json();

        const [sound, music, welcome] = await Promise.all(
            ["Sound", "Music", "Welcome"].map(async (name) => {
                const response = await api.post(`${base}/ministries`, { data: { name } });
                expect(response.status()).toBe(201);
                return response.json();
            }),
        );
        expect((await api.post(`${base}/ministries/${sound.id}/leaders`, { data: { personId: adminId } })).status()).toBe(201);
        const localDate = isoDateDaysFromNow(2);
        const service = await api.post(`${base}/services`, {
            data: {
                name: "Live Worship",
                localDate,
                startTime: "09:00",
                endTime: "10:00",
                endsNextDay: false,
                ministries: [sound, music, welcome].map(({ id }) => ({
                    ministryId: id,
                    positions: [{ positionId: `implicit:${id}`, coverageOverride: 4 }],
                })),
            },
        });
        expect(service.status()).toBe(201);
        const { id: serviceId } = await service.json();
        const path = `${base}/schedules/${serviceId}/${sound.id}`;
        for (const personId of [adminId, participantId, unreachedId]) {
            expect((await api.post(`${path}/assignments`, { data: { personId, positionId: `implicit:${sound.id}` } })).status()).toBe(201);
        }
        const published = await api.post(`${path}/publish`);
        expect(published.status()).toBe(200);
        const { positions } = await published.json();
        const declined = positions[0].assignments.find(({ person }: { person: { personId: string } }) => person.personId === participantId);
        expect(
            (
                await participant.context.request.post(`${path}/assignments/${declined.id}/respond`, { data: { response: "decline" } })
            ).status(),
        ).toBe(200);
        expect(
            (
                await api.post("/api/v1/me/unavailabilities", {
                    data: { kind: "dates", startDate: localDate, reason: "Private conflict reason" },
                })
            ).status(),
        ).toBe(201);
        expect(
            (
                await api.post(`${base}/schedules/${serviceId}/${music.id}/assignments`, {
                    data: { personId: participantId, positionId: `implicit:${music.id}` },
                })
            ).status(),
        ).toBe(201);

        async function groups() {
            const response = await api.get(`${base}/home`);
            expect(response.status()).toBe(200);
            return (await response.json()).ministryAttention;
        }

        await expect
            .poll(async () => (await groups())[0]?.notNotified, { timeout: 30_000 })
            .toMatchObject([{ service: { id: serviceId }, person: { personId: unreachedId, name: "Unreached volunteer", photo: null } }]);
        expect(await groups()).toMatchObject([
            {
                ministry: { id: sound.id },
                isOwnLed: true,
                missingOrDraftSchedules: [],
                vacantPositions: [{ remainingVacancies: 1 }],
                declinedAwaitingReplacement: [{ assignmentId: declined.id }],
                pendingFollowUp: [expect.objectContaining({ daysUntil: 2 }), expect.objectContaining({ daysUntil: 2 })],
                conflicts: [{ person: { personId: adminId }, conflicts: [{ kind: "unavailable" }] }],
                awaitingConsent: [],
            },
            { ministry: { id: music.id }, missingOrDraftSchedules: [{ status: "draft" }] },
            { ministry: { id: welcome.id }, missingOrDraftSchedules: [{ status: "absent" }] },
        ]);

        const page = await administrator.context.newPage();
        await page.goto(`/${church.slug}`);
        const queue = page.getByRole("region", { name: "Ministry attention" });
        const soundCard = queue.getByRole("article", { name: "Sound" });
        await expect(soundCard.getByText("Live Worship", { exact: true })).toHaveCount(1);
        for (const label of ["1 vacant", "Declined", "Pending", "Conflict", "Not notified"]) await expect(soundCard).toContainText(label);
        await expect(soundCard).not.toContainText("Private conflict reason");
        await expect(soundCard.getByRole("link")).toHaveCount(1);
        await expect(soundCard.getByRole("link", { name: /Replace/ })).toHaveAttribute(
            "href",
            `/${church.slug}/schedules/${serviceId}/${sound.id}`,
        );

        expect((await api.patch(base, { data: { requireConsent: true } })).status()).toBe(200);
        expect((await groups())[1]).toMatchObject({
            ministry: { id: music.id },
            awaitingConsent: [{ scheduleStatus: "draft", person: { personId: participantId } }],
        });
        await page.reload();
        await expect(queue.getByRole("article", { name: "Music" })).toContainText("Awaiting consent");
        await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
        expect(
            (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations,
        ).toEqual([]);
    } finally {
        await Promise.all([participant.context.close(), administrator.context.close()]);
    }
});

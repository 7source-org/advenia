import { type APIRequestContext, type Browser, expect, test } from "@playwright/test";
import { createReadKey } from "../setup/api-keys";
import { churchRunByNewLogin, linkToChurch, unique } from "../setup/churches";
import { newUserContext } from "../setup/users";

// Finding people by name through the API: `POST <list>/search`, with the text in the body, never in an address or a log.

const signedOut = { cookies: [], origins: [] };
const json = async (response: Awaited<ReturnType<APIRequestContext["get"]>>) => {
    expect(response.status()).toBe(200);
    return (await response.json()) as { data: { name: string }[] };
};

/**
 * A Church with a leader of Music and a member who leads nothing. "Ana Alves" serves in Music and "Ana Barros" in
 * Sound, which the leader doesn't lead; "Bruno Lima" serves nowhere.
 */
async function churchWithPeople(request: APIRequestContext, browser: Browser, baseURL: string) {
    const { church, administrator } = await churchRunByNewLogin(request, browser, baseURL);
    const [leader, member] = await Promise.all([
        newUserContext(browser, baseURL, {}, "Lia Leader"),
        newUserContext(browser, baseURL, {}, "Ana Member"),
    ]);
    const api = administrator.context.request;
    const base = `/api/v1/churches/${church.id}`;
    const create = async (path: string, data: object) => {
        const response = await api.post(base + path, { data });
        expect(response.status()).toBe(201);
        return (await response.json()) as { id: string };
    };
    const leaderId = await linkToChurch(api, church, leader);
    await linkToChurch(api, church, member);
    const music = await create("/ministries", { name: "Music" });
    const sound = await create("/ministries", { name: "Sound" });
    await create(`/ministries/${music.id}/leaders`, { personId: leaderId });
    const alves = await create("/persons", { name: "Ana Alves", phone: "+254712345601", ministryIds: [music.id] });
    await create("/persons", { name: "Ana Barros", phone: "+254712345602", ministryIds: [sound.id] });
    await create("/persons", { name: "Bruno Lima", phone: "+254712345603" });
    const service = await create("/services", {
        name: "Worship",
        localDate: "2030-03-14",
        startTime: "19:00",
        endTime: "20:00",
        endsNextDay: false,
        ministries: [{ ministryId: music.id, positions: [{ positionId: `implicit:${music.id}` }] }],
    });
    return {
        base,
        music,
        alves,
        administrator,
        leader,
        member,
        lists: {
            persons: `${base}/persons`,
            counts: `${base}/persons/counts`,
            serving: `${base}/ministries/${music.id}/people`,
            leaderCandidates: `${base}/ministries/${music.id}/leader-candidates`,
            peopleCandidates: `${base}/ministries/${music.id}/people-candidates`,
            scheduleCandidates: `${base}/schedules/${service.id}/${music.id}/candidates`,
        },
        async close() {
            await request.delete(base, { data: { name: church.name } });
            await Promise.all([administrator, leader, member].map(({ context }) => context.close()));
        },
    };
}

test("each search answers as its list does, and finds people by the name in the body", async ({ request, browser, baseURL }) => {
    const { lists, music, administrator, close } = await churchWithPeople(request, browser, baseURL!);
    try {
        const api = administrator.context.request;
        const sameAnswer: [string, Record<string, string | number>[]][] = [
            [lists.persons, [{ page: 2, pageSize: 2, sort: "name:desc" }, { filter: "no-ministry" }, { ministryId: music.id }]],
            [lists.counts, [{ ministryId: music.id }]],
            [lists.serving, [{ filter: "inactive" }, { page: 2, pageSize: 1 }]],
            [lists.leaderCandidates, [{ page: 2, pageSize: 1 }]],
            [lists.peopleCandidates, [{ page: 2, pageSize: 2 }]],
            [lists.scheduleCandidates, [{ page: 2, pageSize: 2, positionId: `implicit:${music.id}` }]],
        ];
        for (const [list, queries] of sameAnswer) {
            // No body at all: every field is optional
            expect(await json(await api.post(`${list}/search`)), list).toEqual(await json(await api.get(list)));
            for (const query of queries) {
                expect(await json(await api.post(`${list}/search`, { data: query })), list).toEqual(
                    await json(await api.get(list, { params: query })),
                );
            }
        }

        const names = async (list: string, search: string) =>
            (await json(await api.post(`${list}/search`, { data: { search } }))).data.map(({ name }) => name);
        expect(await names(lists.persons, "ana")).toEqual(["Ana Alves", "Ana Barros", "Ana Member"]);
        expect(await names(lists.serving, "ana")).toEqual(["Ana Alves"]);
        expect(await names(lists.serving, "bruno")).toEqual([]);
        expect(await names(lists.leaderCandidates, "ana")).toEqual(["Ana Member"]);
        expect(await names(lists.peopleCandidates, "ana")).toEqual(["Ana Barros", "Ana Member"]);
        expect(await names(lists.scheduleCandidates, "ana")).toEqual(["Ana Alves", "Ana Barros", "Ana Member"]);
        const paged = await api.post(`${lists.persons}/search`, { data: { search: "ana", page: 2, pageSize: 2 } });
        expect(await json(paged)).toMatchObject({ data: [{ name: "Ana Member" }], pagination: { page: 2, pageSize: 2, total: 3 } });
        expect(await json(await api.post(`${lists.counts}/search`, { data: { search: "ana" } }))).toMatchObject({
            active: 3,
            "no-ministry": 1,
        });

        const invalid = await api.post(`${lists.persons}/search`, { data: { pageSize: 1000 } });
        expect(invalid.status()).toBe(400);
        expect((await invalid.json()).error.code).toBe("VALIDATION_ERROR");
    } finally {
        await close();
    }
});

test("Instance administrators search the logins by name or e-mail, and no one else does", async ({ request, browser, baseURL }) => {
    const id = unique();
    const first = await newUserContext(browser, baseURL!, {}, `Aba ${id}`);
    const second = await newUserContext(browser, baseURL!, {}, `Zeca ${id}`);
    const search = (data: object) => request.post("/api/v1/users/search", { data });

    expect(await json(await search({ search: id, sort: "name:desc", pageSize: 1 }))).toMatchObject({
        data: [{ name: `Zeca ${id}` }],
        pagination: { page: 1, pageSize: 1, total: 2 },
    });
    expect((await json(await search({ search: first.user.email }))).data).toMatchObject([{ email: first.user.email }]);
    expect((await json(await search({ search: id, role: "admin" }))).data).toEqual([]);
    expect((await first.context.request.post("/api/v1/users/search", { data: { search: id } })).status()).toBe(403);
    await Promise.all([first.context.close(), second.context.close()]);
});

test("a read-only key searches people, and the same Idempotency-Key never repeats an answer", async ({
    request,
    browser,
    baseURL,
    playwright,
}) => {
    const { lists, administrator, close } = await churchWithPeople(request, browser, baseURL!);
    const key = await createReadKey(await administrator.context.newPage(), "People search");
    const reader = await playwright.request.newContext({ baseURL, storageState: signedOut, extraHTTPHeaders: { "x-api-key": key } });
    try {
        for (const list of Object.values(lists)) expect((await reader.post(`${list}/search`, { data: {} })).status(), list).toBe(200);
        // The owner is no Instance administrator: refused by the role, not by the key's scope
        const users = await reader.post("/api/v1/users/search", { data: {} });
        expect(users.status()).toBe(403);
        expect((await users.json()).error.code).toBe("FORBIDDEN");
        // Every other POST still asks for write
        const registered = await reader.post(lists.persons, { data: { name: "Refused", phone: "+254712345604" } });
        expect(registered.status()).toBe(403);
        expect((await registered.json()).error.code).toBe("INSUFFICIENT_SCOPE");

        const api = administrator.context.request;
        const headers = { "Idempotency-Key": crypto.randomUUID() };
        for (const [list, search, other] of [
            [lists.persons, "alves", "bruno"],
            [lists.peopleCandidates, "barros", "bruno"],
            [lists.scheduleCandidates, "alves", "bruno"],
        ] as const) {
            const found = await json(await api.post(`${list}/search`, { headers, data: { search } }));
            const next = await json(await api.post(`${list}/search`, { headers, data: { search: other } }));
            expect(found.data[0]!.name.toLowerCase()).toContain(search);
            expect(next.data.map(({ name }) => name)).toEqual(["Bruno Lima"]);
        }
        // Nothing was stored under the key: a change may still use it
        expect((await api.post(lists.persons, { headers, data: { name: "Carla Dias", phone: "+254712345605" } })).status()).toBe(201);
    } finally {
        await reader.dispose();
        await close();
    }
});

test("a list refuses `search` in the address, empty too, naming the route that takes it", async ({ request, browser, baseURL }) => {
    const { base, lists, administrator, close } = await churchWithPeople(request, browser, baseURL!);
    try {
        for (const [api, list] of [
            ...Object.values(lists).map((path) => [administrator.context.request, path] as const),
            [request, "/api/v1/users"] as const,
        ]) {
            for (const search of ["ana", ""]) {
                const refused = await api.get(`${list}?search=${search}`);
                expect(refused.status(), list).toBe(400);
                const { error } = await refused.json();
                expect(error.code).toBe("SEARCH_IN_ADDRESS");
                expect(error.message).toContain(`POST ${list}/search`);
            }
        }
        // Churches and Ministries aren't people: their lists still search in the address
        expect((await json(await administrator.context.request.get(`${base}/ministries?search=mus`))).data).toMatchObject([
            { name: "Music" },
        ]);
        expect((await request.get("/api/v1/churches?search=nairobi")).status()).toBe(200);
    } finally {
        await close();
    }
});

test("a search reaches no one the list doesn't", async ({ request, browser, baseURL }) => {
    const { lists, alves, leader, member, close } = await churchWithPeople(request, browser, baseURL!);
    const outsider = await newUserContext(browser, baseURL!);
    try {
        // A Ministry leader finds everyone's name, and the contacts only of who serves in their Ministry
        const { data } = await json(await leader.context.request.post(`${lists.persons}/search`, { data: { search: "ana" } }));
        expect(data.map(({ name }) => name)).toEqual(["Ana Alves", "Ana Barros", "Ana Member"]);
        expect(data[0]).toMatchObject({ id: alves.id, phone: "+254712345601" });
        expect(data[1]).not.toHaveProperty("phone");
        const counts = await json(await leader.context.request.post(`${lists.counts}/search`, { data: { search: "ana" } }));
        expect(counts).not.toHaveProperty("invitation");
        const invitations = await leader.context.request.post(`${lists.persons}/search`, { data: { filter: "invitation" } });
        expect(invitations.status()).toBe(403);

        const answers = async (api: APIRequestContext) =>
            Promise.all(
                Object.values(lists).map(async (list) => {
                    const [listed, searched] = [await api.get(list), await api.post(`${list}/search`, { data: {} })];
                    expect(searched.status(), list).toBe(listed.status());
                    return searched.status();
                }),
            );
        // Persons, counts, serving, leader candidates, people candidates, Schedule candidates
        expect(await answers(member.context.request)).toEqual([403, 403, 200, 403, 403, 403]);
        expect(new Set(await answers(outsider.context.request))).toEqual(new Set([404]));
    } finally {
        await outsider.context.close();
        await close();
    }
});

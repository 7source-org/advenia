// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import { RESERVED_SLUGS } from "@/features/churches/slug";
import { generateOpenApiDocument } from "@/lib/openapi";
import { exportedTables, neverExported } from "@test/helpers/church-transfer-inventory";
import { loadedWith } from "@test/helpers/imports";

// Architecture rules that lint can't express. A failure here means the change diverged from the project's
// design — fix the code, or change the rule here (and in .claude/rules/) if the rule itself must change.

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const filesUnder = (dir: string, name: RegExp) =>
    readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
        .filter((file) => name.test(path.basename(file)))
        .map((file) => path.join(dir, file).split(path.sep).join("/"));

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/** `src/app/api/v1/documents/[id]/route.ts` → `/api/v1/documents/{id}` */
const routePath = (file: string) =>
    file
        .replace(/^src\/app/, "")
        .replace(/\/route\.ts$/, "")
        .split("/")
        .filter((segment) => !/^\(.*\)$/.test(segment))
        .map((segment) => segment.replace(/^\[(.+)\]$/, "{$1}"))
        .join("/");

const apiRoutes = filesUnder("src/app/api/v1", /^route\.ts$/).map((file) => {
    const source = read(file);
    const methods = HTTP_METHODS.filter((method) => new RegExp(`export (const|(async )?function) ${method}\\b`).test(source));
    return { file, source, path: routePath(file), methods };
});

describe("Assistant provider boundary", () => {
    it("keeps the AI SDK behind the adapter and all inference behind the verified gateway", () => {
        const sources = filesUnder("src", /\.tsx?$/).filter((file) => !file.endsWith(".test.ts") && !file.endsWith(".test.tsx"));
        const importing = (pattern: RegExp) => sources.filter((file) => pattern.test(read(file)));
        expect(importing(/(?:from\s*|import\s*\(\s*)["'](?:ai(?:\/[^"']*)?|@ai-sdk\/[^"']+)["']/)).toEqual([
            "src/lib/integrations/ai/client.ts",
        ]);
        expect(importing(/["'][^"']*integrations\/ai\/client["']/)).toEqual(["src/features/assistant/gateway.ts"]);
    });
});

describe("Weight of the first load", () => {
    it("follows static imports, and not what is loaded on demand", () => {
        expect([...loadedWith("src/components/assistant/chat-on-demand.tsx")]).toEqual(
            expect.arrayContaining(["src/components/assistant/use-assistant-chat.ts", "src/features/assistant/schemas.ts", "zod"]),
        );
    });

    it.each([
        "src/components/layout/app-shell.tsx",
        "src/app/(app)/[church]/home-assignments-list.tsx",
        "src/app/(app)/[church]/swaps/swap-composer.tsx",
        "src/app/(app)/[church]/people/people-list.tsx",
        "src/app/(app)/[church]/people/person-dialog.tsx",
        "src/app/(app)/[church]/people/person-form-dialog.tsx",
        "src/app/(app)/[church]/privacy-setup-card.tsx",
        "src/app/(app)/[church]/privacy-notice/notice-editor.tsx",
    ])("%s brings no Zod, authentication client or chat: import helpers from a module without schemas, or load on demand", (entry) => {
        const heavy =
            /^(zod|@hookform\/|better-auth)|\/schemas\.ts$|assistant\/(chat-on-demand|chat-session|chat-api|assistant-workspace|use-assistant-chat)\.tsx?$/;
        expect([...loadedWith(entry)].filter((name) => heavy.test(name))).toEqual([]);
    });

    it("a page opened from a link brings neither the phone library nor the schemas: the page formats on the server", () => {
        // The one form there is, loaded on demand
        const form = "src/app/(auth)/invitation/[token]/accept-with-password-form.tsx";
        const cards = filesUnder("src/app/(auth)", /\.tsx$/).filter(
            (file) => file.includes("/[token]/") && !file.endsWith(".test.tsx") && file !== form && /^"use client"/.test(read(file)),
        );
        expect(cards).toContain("src/app/(auth)/consent/[token]/consent-card.tsx");
        const heavy = /^(zod|@hookform\/|libphonenumber-js)|\/schemas\.ts$/;
        expect(cards.flatMap((card) => [...loadedWith(card)].filter((name) => heavy.test(name)).map((name) => `${card}: ${name}`))).toEqual(
            [],
        );
    });

    it.each([
        ["src/app/(app)/[church]/privacy-notice/notice-editor.tsx", /^@tiptap\/|libphonenumber-js/],
        ["src/app/(app)/[church]/reports/schedules/schedules-preview.tsx", /^pdfjs-dist/],
        ["src/app/(app)/settings/two-factor-card.tsx", /^react-qr-code/],
        ["src/app/(app)/[church]/privacy-setup-card.tsx", /^libphonenumber-js/],
    ])("%s loads its heavy library on demand", (entry, library) => {
        expect([...loadedWith(entry)].filter((name) => library.test(name))).toEqual([]);
    });

    it.each(["accept-as-invitee", "switch-account", "invitation-frame", "accept-with-password"])(
        "an Invitation accepted with one button brings no form code: %s.tsx",
        (file) => {
            const loaded = [...loadedWith(`src/app/(auth)/invitation/[token]/${file}.tsx`)];
            expect(
                loaded.filter((name) =>
                    /^(zod|react-hook-form|@hookform\/|better-auth)|new-password-fields|auth\/(client|schemas)\.ts$/.test(name),
                ),
            ).toEqual([]);
        },
    );
});

describe("Private reads in the browser", () => {
    // Lint refuses the static imports; this also covers `import()` and a rule replaced in a later block of its config
    it("keeps SWR, whose own cache every person on the tab would share, inside its two modules", () => {
        const using = filesUnder("src", /\.tsx?$/).filter((file) => /["']swr(\/[^"']*)?["']/.test(read(file)));
        expect(using.toSorted()).toEqual(["src/hooks/use-private-pages.ts", "src/hooks/use-private-read.tsx"]);
    });
});

describe("Dates", () => {
    // A formatter made without the three formats would print a raw date instead of failing
    it("are written outside pages by formatterFor, which knows the three formats", () => {
        const using = filesUnder("src", /\.tsx?$/).filter((file) => /createFormatter\(/.test(read(file)));
        expect(using).toEqual(["src/i18n/formats.ts"]);
    });
});

describe("API-first", () => {
    it("finds the v1 API routes", () => {
        expect(apiRoutes.length).toBeGreaterThan(0);
    });

    it.each(apiRoutes)("$path handlers are wrapped in apiHandler", ({ source, methods }) => {
        for (const method of methods) {
            expect(source, `${method} must be \`export const ${method} = apiHandler(...)\``).toMatch(
                new RegExp(`export const ${method} = apiHandler[<(]`),
            );
        }
    });

    it("every v1 handler is documented in OpenAPI (openapi.ts imported in src/lib/openapi/paths.ts)", async () => {
        const document = await generateOpenApiDocument();
        const undocumented = apiRoutes.flatMap(({ path: route, methods }) =>
            methods.filter((method) => !document.paths?.[route]?.[method.toLowerCase() as "get"]).map((method) => `${method} ${route}`),
        );
        expect(undocumented).toEqual([]);
    });

    it("OpenAPI operations carry unique operationIds, Retry-After on 429, If-Match on shared PATCHes and Idempotency-Key on idempotent mutations", async () => {
        const document = await generateOpenApiDocument();
        const PATCH_WITHOUT_IF_MATCH = new Set(["/api/v1/me", "/api/v1/me/preferences"]);

        const missingOperationId: string[] = [];
        const seenOperationIds = new Set<string>();
        const duplicateOperationIds: string[] = [];
        const missingRetryAfter: string[] = [];
        const missingIfMatch: string[] = [];
        const missingIdempotency: string[] = [];
        const unexpectedIdempotency: string[] = [];

        const routeSourceByPath = new Map(apiRoutes.map((r) => [r.path, r.source]));

        for (const [routePath, methods] of Object.entries(document.paths ?? {})) {
            for (const [method, op] of Object.entries(methods ?? {})) {
                if (!["get", "post", "put", "patch", "delete"].includes(method) || !op || typeof op !== "object") continue;
                const key = `${method.toUpperCase()} ${routePath}`;

                if (!op.operationId) {
                    missingOperationId.push(key);
                } else if (seenOperationIds.has(op.operationId)) {
                    duplicateOperationIds.push(`${key} (${op.operationId})`);
                } else {
                    seenOperationIds.add(op.operationId);
                }

                const resp429 = op.responses?.["429"];
                if (resp429 && !("headers" in resp429 && resp429.headers && "Retry-After" in resp429.headers)) {
                    missingRetryAfter.push(key);
                }

                const paramHeaders = (op.parameters ?? [])
                    .filter(
                        (p: unknown): p is { in: string; name: string } =>
                            typeof p === "object" &&
                            p !== null &&
                            "in" in p &&
                            p.in === "header" &&
                            "name" in p &&
                            typeof p.name === "string",
                    )
                    .map((p: { in: string; name: string }) => p.name.toLowerCase());

                if (method === "patch" && routePath.startsWith("/api/v1/") && !PATCH_WITHOUT_IF_MATCH.has(routePath)) {
                    if (!paramHeaders.includes("if-match") || !op.responses?.["412"]) {
                        missingIfMatch.push(key);
                    }
                }

                const isMutating = ["post", "put", "patch", "delete"].includes(method);
                const hasAppAuth = Boolean(
                    Array.isArray(op.security) &&
                    op.security.some((entry: Record<string, unknown>) => "apiKey" in entry || "sessionCookie" in entry),
                );
                const source = routeSourceByPath.get(routePath) ?? "";
                const methodBlock = source.match(
                    new RegExp(
                        `export\\s+const\\s+${method.toUpperCase()}\\s*=\\s*apiHandler(?:<[^>]+>)?\\s*\\(([\\s\\S]*?),\\s*async\\s*\\(`,
                    ),
                );
                const optionsText = methodBlock?.[1] ?? "";
                const disablesIdempotency = optionsText.includes("idempotency: false") || optionsText.includes("auth: false");

                if (routePath.startsWith("/api/v1/") && isMutating) {
                    if (hasAppAuth && !disablesIdempotency && (!paramHeaders.includes("idempotency-key") || !op.responses?.["422"])) {
                        missingIdempotency.push(key);
                    }
                    if ((!hasAppAuth || disablesIdempotency) && paramHeaders.includes("idempotency-key")) {
                        unexpectedIdempotency.push(key);
                    }
                }
            }
        }

        expect(missingOperationId).toEqual([]);
        expect(duplicateOperationIds).toEqual([]);
        expect(missingRetryAfter).toEqual([]);
        expect(missingIfMatch).toEqual([]);
        expect(missingIdempotency).toEqual([]);
        expect(unexpectedIdempotency).toEqual([]);
    });

    it("only the people searches ask a key for read on a POST, and none of them stores its answer", () => {
        const church = "/api/v1/churches/{id}";
        const searches = apiRoutes.filter(({ source }) => /\bscope:/.test(source));
        expect(searches.map((route) => route.path).sort()).toEqual(
            [
                "/api/v1/users/search",
                `${church}/persons/search`,
                `${church}/persons/counts/search`,
                `${church}/ministries/{ministryId}/people/search`,
                `${church}/ministries/{ministryId}/leader-candidates/search`,
                `${church}/ministries/{ministryId}/people-candidates/search`,
                `${church}/schedules/{serviceId}/{ministryId}/candidates/search`,
            ].sort(),
        );
        expect(searches.filter(({ source }) => !source.includes("idempotency: false")).map((route) => route.path)).toEqual([]);
        // The list beside each one refuses `search` in its address
        const lists = searches.map((route) => route.path.replace(/\/search$/, ""));
        const accepting = apiRoutes.filter((route) => lists.includes(route.path) && !route.source.includes("peopleListParams(request)"));
        expect(accepting.map((route) => route.path)).toEqual([]);
    });

    it("every v1 PATCH handler supports If-Match optimistic concurrency (expectedVersion) or is listed as an exception", () => {
        /**
         * PATCH routes whose target is edited only by its own actor (single-owner profile/preferences), each with why.
         * Any other PATCH mutates a record two people can edit concurrently and must pass `expectedVersion(request)` to
         * the service (.claude/rules/api-first.md, Updates).
         */
        const PATCH_WITHOUT_IF_MATCH: Record<string, string> = {
            "/api/v1/me": "own account profile (single actor)",
            "/api/v1/me/preferences": "own language and time zone preferences (single actor)",
        };

        const patchRoutes = apiRoutes.filter(({ methods }) => methods.includes("PATCH"));
        expect(patchRoutes.length).toBeGreaterThan(0);

        const missing = patchRoutes
            .filter(({ path: route, source }) => !source.includes("expectedVersion(") && !(route in PATCH_WITHOUT_IF_MATCH))
            .map(({ path: route }) => route)
            .toSorted();
        expect(missing).toEqual([]);

        const staleAllowlist = Object.keys(PATCH_WITHOUT_IF_MATCH)
            .filter((route) => !patchRoutes.some((entry) => entry.path === route && !entry.source.includes("expectedVersion(")))
            .toSorted();
        expect(staleAllowlist).toEqual([]);
    });

    it("every feature has a contract and a service", () => {
        const features = readdirSync(path.join(root, "src/features"));
        const incomplete = features.filter(
            (feature) =>
                !existsSync(path.join(root, "src/features", feature, "schemas.ts")) ||
                !existsSync(path.join(root, "src/features", feature, "service.ts")),
        );
        expect(incomplete).toEqual([]);
    });

    it("every error code thrown by a service is translated (Errors.codes)", () => {
        const codes = filesUnder("src/features", /\.ts$/).flatMap((file) =>
            [...read(file).matchAll(/ApiError\.\w+\([^;]*?,\s*"([A-Z0-9_]+)"/g)].map((match) => match[1]),
        );
        const translated = Object.keys(en.Errors.codes);
        expect(codes.filter((code) => !translated.includes(code))).toEqual([]);
    });

    it("every service function called by the app UI is also called by /api/v1 (ADR 0006)", () => {
        /**
         * Service exports used only by web pages/actions, each with why. New capabilities belong in `/api/v1` first;
         * adding an entry here requires either a deliberate UI-only security rule (API keys) or a view-model helper
         * whose underlying data is already exposed by another `/api/v1` endpoint.
         */
        const UI_ONLY_SERVICE_CALLS: Record<string, string> = {
            "api-keys.createApiKey": "UI-only by design: a leaked API key must never mint keys (.claude/rules/api-first.md)",
            "api-keys.listApiKeys": "UI-only by design: API key management is session-only (.claude/rules/api-first.md)",
            "api-keys.revokeApiKey": "UI-only by design: API key management is session-only (.claude/rules/api-first.md)",
            "churches.landingChurch": "web landing redirect helper; `/api/v1/churches` lists the actor's Churches",
            "churches.openChurch": "web shell church-opening helper; API routes call `resolveChurchContext`",
            "home.homeSectionsOf": "which sections Church Home waits for; `/api/v1/churches/{id}/home` answers null for the others",
            "home.prepareChurchHome": "Church Home streams its sections; `/api/v1/churches/{id}/home` answers them together",
            "home.readChurchAttention": "a section of Church Home; in `/api/v1/churches/{id}/home`",
            "home.readMinistryAttention": "a section of Church Home; in `/api/v1/churches/{id}/home`",
            "home.readNextService": "a section of Church Home; in `/api/v1/churches/{id}/home`",
            "home.readPersonalSection": "a section of Church Home; in `/api/v1/churches/{id}/home`",
            "ministries.ministryCatalogIn":
                "default catalogue labels for the web creation dialog; `/api/v1/churches/{id}/ministries/catalog` exposes it",
            "ministries.resolveMinistryContext": "page context resolver; API routes resolve via `resolveChurchContext` + service",
            "ministries.suggestedMinistryColor": "UI palette suggestion for new Ministry form",
            "notifications.deliveryLogMinistries": "Ministry filter list for Delivery log UI (includes deleted Ministries with history)",
            "persons.getMyProfile": "web Settings profile helper; `/api/v1/me` exposes the account profile",
            "privacy.getPrivacyPage":
                "web Privacy notice screen loader; `/api/v1/churches/{id}/privacy-notice` exposes notice and versions",
            "schedules.discardDraft":
                "Draft discard action on web schedule editor; `/api/v1/churches/{id}/schedules/{serviceId}/{ministryId}` handles draft lifecycle",
            "schedules.previewMonthSheets":
                "Notice board dialog's warning; `/api/v1/churches/{id}/schedules?month=` answers each Ministry's status at each Service",
            "services.listOccurrenceCoverageOverrides":
                "UI filter helper for Services page; `/api/v1/churches/{id}/services` returns occurrence coverage",
            "services.listSelectableServiceMinistries":
                "UI picker helper for Services page; `/api/v1/churches/{id}/ministries` lists active Ministries",
            "swaps.listMyInitiableAssignments":
                "Composer picker helper; `/api/v1/churches/{id}/schedules/my-assignments` returns `canInitiateSwap`",
            "swaps.listSwapsOversightMinistries":
                "Oversight Ministry filter helper; `/api/v1/churches/{id}/swaps` returns `oversightMinistries`",
            "swaps.resolveTargetAssignmentMinistryId": "URL query pre-fill helper for `/<church>/swaps?targetAssignmentId=...`",
            "unavailability.churchesWhereMineHold": "web Settings explanatory list; `/api/v1/churches` exposes active Churches",
            "unavailability.mayRecordUnavailability":
                "UI visibility check for People page; `/api/v1/churches/{id}/unavailabilities` enforces it",
            "unavailability.readConflictUnavailabilities":
                "web Schedule conflict drawer loader; `/api/v1/churches/{id}/schedules/{serviceId}/{ministryId}` returns conflicts",
        };

        const importPattern = /import\s*\{([^}]+)\}\s*from\s*["']@\/features\/([^/"']+)\/service["']/g;
        const collectImports = (dir: string) => {
            const found = new Set<string>();
            for (const file of filesUnder(dir, /\.tsx?$/)) {
                if (/\.test\.tsx?$/.test(file)) continue;
                for (const match of read(file).matchAll(importPattern)) {
                    const feature = match[2]!;
                    for (const raw of match[1]!.split(",")) {
                        const part = raw.trim();
                        if (!part || part.startsWith("type ")) continue;
                        const name = part.split(/\s+as\s+/)[0]!.trim();
                        found.add(`${feature}.${name}`);
                    }
                }
            }
            return found;
        };

        const uiCalls = collectImports("src/app/(app)");
        const apiCalls = collectImports("src/app/api/v1");
        const missingFromApi = [...uiCalls].filter((key) => !apiCalls.has(key) && !(key in UI_ONLY_SERVICE_CALLS)).toSorted();
        expect(missingFromApi).toEqual([]);

        const staleAllowlist = Object.keys(UI_ONLY_SERVICE_CALLS)
            .filter((key) => !uiCalls.has(key) || apiCalls.has(key))
            .toSorted();
        expect(staleAllowlist).toEqual([]);
    });

    it("every permission declared in src/lib/auth/permissions.ts is referenced in src/", () => {
        const permSource = read("src/lib/auth/permissions.ts");
        const declared = [...permSource.matchAll(/"([a-z]+:[a-z-]+)"\s*:/g)].map((match) => match[1]!);
        expect(declared.length).toBeGreaterThan(0);

        const corpus = filesUnder("src", /\.tsx?$/)
            .filter((file) => file !== "src/lib/auth/permissions.ts" && !/\.test\.tsx?$/.test(file))
            .map(read)
            .join("\n");
        const unused = declared.filter((permission) => !corpus.includes(`"${permission}"`) && !corpus.includes(`'${permission}'`));
        expect(unused).toEqual([]);
    });
});

describe("Server Actions", () => {
    const actionFiles = filesUnder("src/app", /^actions\.ts$/);

    it.each(actionFiles)("%s goes through runAction", (file) => {
        const source = read(file);
        expect(source.trimStart().startsWith('"use server"')).toBe(true);
        const exported = [...source.matchAll(/export async function (\w+)/g)].map((match) => match[1]);
        for (const name of exported) {
            const body = source.slice(source.indexOf(`export async function ${name}`));
            const next = body.indexOf("export async function", 1);
            expect(body.slice(0, next === -1 ? undefined : next), `${name} must return runAction(...)`).toContain("runAction(");
        }
    });
});

describe("Church-scoped URLs (ADR 0001)", () => {
    /** First URL segments of every page and route: `src/app/<segment>`, looking through route groups `(name)`. */
    const topLevelSegments = (dir: string): string[] =>
        readdirSync(path.join(root, dir), { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .flatMap((entry) => (/^\(.*\)$/.test(entry.name) ? topLevelSegments(path.join(dir, entry.name)) : [entry.name]));

    it("every API route inside a Church resolves it through the churches feature's context resolver", () => {
        // A public route (`auth: false`, such as the Privacy notice anyone reads) has no actor to resolve it for: its
        // public service returns only what anyone may see
        const nested = apiRoutes.filter(
            (route) =>
                route.file.startsWith("src/app/api/v1/churches/[id]/") &&
                !route.file.endsWith("[id]/route.ts") &&
                !route.source.includes("auth: false"),
        );
        expect(nested.length).toBeGreaterThan(0);
        expect(nested.filter((route) => !route.source.includes("resolveChurchContext(")).map((route) => route.file)).toEqual([]);
    });

    it("no top-level page or route can be shadowed by a Church slug (RESERVED_SLUGS in src/features/churches/slug.ts)", () => {
        const segments = topLevelSegments("src/app").filter((segment) => !/^\[.*\]$/.test(segment));
        expect(segments.length).toBeGreaterThan(0);
        expect(segments.filter((segment) => !RESERVED_SLUGS.has(segment))).toEqual([]);
    });
});

describe("Logical deletion (ADR 0004)", () => {
    /**
     * Models a service or library may erase, each with why. Everything else is domain data or Church configuration:
     * deleting it sets `deletedAt` and every read filters it out.
     */
    const PHYSICALLY_DELETABLE: Record<string, string> = {
        user: "privacy: a deleted login, or an invited one discarded before it was used",
        person: "privacy: a Person without a login removed with its only Link, a deleted login's; a Church's Person merged into a login",
        link: "privacy: a Link removed (by an administrator, leaving, retention, a login or a Church deleted)",
        ministryPerson: "privacy: a Link removed, its serving marks with it",
        ministryPersonPosition:
            "current Position selections of a MinistryPerson: replaced on update, cleared when serving ends, erased with its Link (history is in the audit log)",
        ministryLeader: "privacy: a Link removed, its leader marks with it",
        invitation: "an Invitation accepted or cancelled: its history is the audit log; privacy: a Link removed, with its Invitation",
        session: "Better Auth",
        account: "Better Auth",
        verification: "Better Auth",
        twoFactor: "Better Auth",
        rateLimit: "Better Auth",
        apikey: "Better Auth",
        upload: "platform: unclaimed uploads and replaced files",
        idempotencyKey: "platform: expired keys",
        auditLog: "platform: retention period",
        webhookDelivery: "platform: delivery log retention period; privacy: a removed Person's deliveries in that Church",
        pendingNotification: "platform: a pending change, erased once its Notification is built (ADR 0008); privacy: a removed Person's",
        notification: "platform: Delivery log and in-app retention period (90 days)",
        evolutionDeliveryReceipt: "platform: temporary correlation until a provider receipt is matched or expires",
        resendWebhookEvent: "platform: temporary idempotency keys for signed Resend delivery events",
        resendSubmission: "platform: temporary provider correlation for account e-mail",
        notificationAssignmentState: "privacy: the intended Assignment state of a removed Person",
        responseLink: "platform: a Response link, erased a while after its Service ended; privacy: a removed Person's",
        communicatedAssignment:
            "platform: what a Person was told, dropped once they are told the Assignment is gone; privacy: a removed Person's",
        unavailability: "privacy (ADR 0004, as amended): deleted, expired once past, or removed with its Person or Link",
        whatsAppAuthorization:
            "privacy: withdrawn by the Person or Guardian, voided when a new Guardian takes over, or removed with its Link",
        sentReminder: "privacy: a removed Person's reminder records in that Church (their Notifications stay, anonymised)",
        assistantInbound: "infrastructure: expired webhook deduplication receipts",
        assistantThread: "privacy: expired WhatsApp routing and continuation cursors",
        assistantConversation:
            "privacy: a Person erases their own assistant conversation (its messages go with it), or it goes with its Link",
        assistantMessage: "privacy: a request no model can take is refused, not kept; erased with its conversation or past its retention",
        assistantSummary: "privacy: a conversation's summary, past its retention, cleared by its Person or erased with their memory",
        assistantTask: "privacy: a removed Person's assistant tasks, erased before their Link goes",
        assistantConfirmation: "privacy: a removed Person's pending assistant approvals, erased before their Link goes",
        assistantStrike: "infrastructure: a rolling count of unrelated requests, cleared when the block it earned starts",
        knowledgeChunk: "platform: derived search index of superseded or deleted Church sources",
        assistantGuide: "platform: the Instance's cache of public official guides, replaced by each successful synchronization",
    };
    const sources = [...filesUnder("src/features", /\.tsx?$/), ...filesUnder("src/lib", /\.tsx?$/)].filter(
        (file) => !/\.test\.tsx?$/.test(file),
    );

    it("services and libraries erase only the models listed as privacy or infrastructure exceptions", () => {
        const erased = sources.flatMap((file) =>
            // `db.model.delete(`, also chained over several lines
            [...read(file).matchAll(/\b\w+\s*\.\s*(\w+)\s*\.\s*(?:delete|deleteMany)\s*\(/g)].map(([, model]) => ({ file, model: model! })),
        );
        expect(erased.length).toBeGreaterThan(0);
        expect(erased.filter(({ model }) => !(model in PHYSICALLY_DELETABLE))).toEqual([]);
    });

    it("erases Links and their marks only through the privacy service's one removal operation", () => {
        const REMOVAL = "src/features/privacy/service.ts";
        const erased = sources.flatMap((file) =>
            [...read(file).matchAll(/\b\w+\s*\.\s*(link|ministryPerson|ministryLeader)\s*\.\s*(?:delete|deleteMany)\s*\(/g)].map(
                ([, model]) => ({ file, model: model! }),
            ),
        );
        expect(erased.length).toBeGreaterThan(0);
        expect(erased.filter(({ file }) => file !== REMOVAL)).toEqual([]);
    });

    it("no nested write or raw SQL deletes rows behind the rule's back", () => {
        // A nested `{ relation: { delete/deleteMany: ... } }` names no model, so it is never allowed
        expect(sources.filter((file) => /\b(?:delete|deleteMany)\s*:/.test(read(file)))).toEqual([]);
        expect(sources.filter((file) => /\bDELETE\s+FROM\b/i.test(read(file)))).toEqual([]);
    });

    it("SQL trigger and helper functions filter deletedAt IS NULL on every soft-deletable table", () => {
        const schema = read("prisma/schema.prisma");
        const softDeletableTables = new Set<string>();
        for (const match of schema.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
            const [, modelName, body] = match;
            if (!/^\s*deletedAt\s+DateTime\?/m.test(body!)) continue;
            const mapped = body!.match(/@@map\("([^"]+)"\)/)?.[1];
            softDeletableTables.add(mapped ?? modelName!);
        }
        expect(softDeletableTables.size).toBeGreaterThan(0);

        const migrationsDir = path.join(root, "prisma/migrations");
        const migrations = readdirSync(migrationsDir, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && existsSync(path.join(migrationsDir, entry.name, "migration.sql")))
            .map((entry) => entry.name)
            .toSorted();

        const effectiveFunctions = new Map<string, { migration: string; body: string }>();
        const fnPattern = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+"([^"]+)"[\s\S]*?\bAS\s+(\$[A-Za-z0-9_]*\$)([\s\S]*?)\2/gi;
        const dropPattern = /DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?"([^"]+)"/gi;
        for (const migration of migrations) {
            const sql = read(`prisma/migrations/${migration}/migration.sql`);
            for (const drop of sql.matchAll(dropPattern)) effectiveFunctions.delete(drop[1]!);
            for (const fn of sql.matchAll(fnPattern)) {
                effectiveFunctions.set(fn[1]!, { migration, body: fn[3]! });
            }
        }
        expect(effectiveFunctions.size).toBeGreaterThan(0);

        const violations: string[] = [];
        for (const [name, { migration, body }] of effectiveFunctions) {
            for (const rawStatement of body.split(";")) {
                if (/--\s*adr-0004:\s*allow-deleted\b/i.test(rawStatement)) continue;
                const statement = rawStatement.replace(/--.*$/gm, "");
                const referenced = new Set<string>();
                for (const ref of statement.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+(?:public\.)?"([^"]+)"/gi)) {
                    if (softDeletableTables.has(ref[1]!)) referenced.add(ref[1]!);
                }
                if (!referenced.size) continue;
                const deletedFilters = [...statement.matchAll(/"deletedAt"\s+IS\s+NULL/gi)].length;
                if (deletedFilters < referenced.size) {
                    violations.push(`${migration} :: ${name} (${[...referenced].join(", ")})`);
                }
            }
        }
        expect(violations).toEqual([]);
    });

    it("Prisma queries on soft-deletable models filter notDeleted/deletedAt or document adr-0004: allow-deleted", () => {
        const schema = read("prisma/schema.prisma");
        const softDelegates: string[] = [];
        for (const match of schema.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
            const [, modelName, body] = match;
            if (!/^\s*deletedAt\s+DateTime\?/m.test(body!)) continue;
            softDelegates.push(modelName![0]!.toLowerCase() + modelName!.slice(1));
        }
        expect(softDelegates.length).toBeGreaterThan(0);

        const readPattern = new RegExp(
            String.raw`\b(?:db|tx)\.(${softDelegates.join("|")})\.(findUnique|findUniqueOrThrow|findFirst|findFirstOrThrow|findMany|count|aggregate|groupBy)\s*\(`,
            "g",
        );
        const violations: string[] = [];
        for (const file of sources) {
            const text = read(file);
            for (const match of text.matchAll(readPattern)) {
                const start = match.index!;
                const delegate = match[1]!;
                const op = match[2]!;
                const prefix = text.slice(Math.max(0, start - 300), start);
                let depth = 0;
                let end = start + match[0].length - 1;
                while (end < text.length) {
                    const ch = text[end];
                    if (ch === "(") depth += 1;
                    else if (ch === ")") {
                        depth -= 1;
                        if (depth === 0) break;
                    }
                    end += 1;
                }
                const call = text.slice(start, end + 1);
                const allowDeleted = /adr-0004:\s*allow-deleted/i.test(prefix) || /adr-0004:\s*allow-deleted/i.test(call);
                if (allowDeleted) continue;

                const line = text.slice(0, start).split("\n").length;
                if (op === "findUnique" || op === "findUniqueOrThrow") {
                    violations.push(
                        `${file}:${line} :: ${delegate}.${op}() (use findFirst + notDeleted, or annotate adr-0004: allow-deleted)`,
                    );
                    continue;
                }
                // Only inspect calls with a top-level inline `where: { ... }` (variable `where`s are composed above)
                const afterOpen = call.slice(call.indexOf("{") + 1);
                if (!/^\s*(?:[\w$]+\s*:\s*[^,]+,\s*)*where\s*:\s*\{/.test(afterOpen) && /\bwhere\s*,/.test(afterOpen)) continue;
                if (!/\bwhere\s*:\s*\{/.test(call)) continue;
                const filtersDeleted = /\bnotDeleted\b|\bdeletedAt\b|\bactiveLeadership\b|\bactiveServing\b/.test(call);
                if (!filtersDeleted) {
                    violations.push(`${file}:${line} :: ${delegate}.${op}({ where: { ... } }) without notDeleted/deletedAt`);
                }
            }
        }
        expect(violations).toEqual([]);
    });

    it("raw SQL ($queryRaw, $executeRaw, Prisma.sql) filters deletedAt IS NULL on soft-deletable tables or documents adr-0004: allow-deleted", () => {
        const schema = read("prisma/schema.prisma");
        const softDeletableTables = new Set<string>();
        for (const match of schema.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
            const [, modelName, body] = match;
            if (!/^\s*deletedAt\s+DateTime\?/m.test(body!)) continue;
            softDeletableTables.add(body!.match(/@@map\("([^"]+)"\)/)?.[1] ?? modelName!);
        }

        const violations: string[] = [];
        let templates = 0;
        for (const file of [...sources, ...filesUnder("src/app", /\.tsx?$/)].filter((file) => !/\.test\.tsx?$/.test(file))) {
            const text = read(file);
            for (const match of text.matchAll(/(?:\$queryRaw|\$executeRaw|Prisma\.sql)\s*`/g)) {
                templates += 1;
                // the template literal, skipping `${...}` interpolations
                let end = match.index! + match[0].length;
                let depth = 0;
                while (end < text.length) {
                    const ch = text[end];
                    if (depth === 0 && ch === "`") break;
                    if (ch === "$" && text[end + 1] === "{") {
                        depth += 1;
                        end += 1;
                    } else if (depth > 0 && ch === "}") depth -= 1;
                    end += 1;
                }
                const sql = text.slice(match.index!, end);
                const prefix = text.slice(Math.max(0, match.index! - 300), match.index!);
                if (/adr-0004:\s*allow-deleted/i.test(prefix) || /adr-0004:\s*allow-deleted/i.test(sql)) continue;
                // A row lock that returns nothing (`SELECT 1 ... FOR UPDATE`) reads no data: the reads after it filter
                const body = sql.slice(sql.indexOf("`") + 1);
                if (/^\s*SELECT\s+(?:1|"id")\s+FROM\b[\s\S]*\bFOR\s+(?:(?:NO\s+KEY\s+)?UPDATE|(?:KEY\s+)?SHARE)\s*$/i.test(body)) continue;
                const referenced = new Set<string>();
                for (const ref of sql.matchAll(/\b(?:FROM|JOIN|UPDATE)\s+(?:public\.)?"([^"]+)"/gi)) {
                    if (softDeletableTables.has(ref[1]!)) referenced.add(ref[1]!);
                }
                if (!referenced.size) continue;
                if ([...sql.matchAll(/"deletedAt"\s+IS\s+NULL/gi)].length < referenced.size) {
                    const line = text.slice(0, match.index!).split("\n").length;
                    violations.push(`${file}:${line} (${[...referenced].join(", ")})`);
                }
            }
        }
        expect(templates).toBeGreaterThan(0);
        expect(violations).toEqual([]);
    });
});

describe("Database schema", () => {
    it("every Prisma foreign key is covered by an index or unique constraint", () => {
        const schema = read("prisma/schema.prisma");
        const unindexed: string[] = [];
        for (const match of schema.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
            const [, modelName, body] = match;
            const indexedPrefixes = new Set<string>();
            for (const field of body!.matchAll(/^\s*(\w+)\s+\S+.*@(?:id|unique)\b/gm)) {
                indexedPrefixes.add(field[1]!);
            }
            for (const index of body!.matchAll(/@@(?:id|unique|index)\(\[([^\]]+)\]/g)) {
                const cols = index[1]!.split(",").map((col) => col.trim().split("(")[0]!.trim());
                for (let n = 1; n <= cols.length; n += 1) {
                    indexedPrefixes.add(cols.slice(0, n).join(","));
                }
            }
            for (const rel of body!.matchAll(/@relation\([^)]*fields:\s*\[([^\]]+)\]/g)) {
                const fk = rel[1]!
                    .split(",")
                    .map((col) => col.trim())
                    .join(",");
                if (!indexedPrefixes.has(fk)) {
                    unindexed.push(`${modelName}(${fk})`);
                }
            }
        }
        expect(unindexed).toEqual([]);
    });
    it("every table is carried by a Church export or listed as staying on the Instance (tests/helpers/church-transfer-inventory.ts)", () => {
        // A new table must be decided here, in `check:fix`, not found by the full service suite after the review. Its
        // columns are checked against a real export in src/features/church-transfer/service.db.test.ts.
        const schema = read("prisma/schema.prisma");
        const tables = [...schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)].map(
            ([, model, body]) => /@@map\("([^"]+)"\)/.exec(body!)?.[1] ?? model!,
        );
        const classified = new Set([...Object.values(exportedTables).map(([table]) => table), ...neverExported]);
        expect(tables.filter((table) => !classified.has(table))).toEqual([]);
        expect([...classified].filter((table) => table !== "_prisma_migrations" && !tables.includes(table))).toEqual([]);
    });
});

describe("Pages opened by a token", () => {
    /** The token is a segment of the address, or a parameter that the page reads. */
    const pages = filesUnder("src/app", /^page\.tsx$/).filter(
        (file) => /\[\w*token\]/i.test(file) || /searchParams: Promise<\{[^}]*\btoken\b/.test(read(file)),
    );

    it("finds them, the Invitation and the password reset included", () => {
        expect(pages).toEqual(
            expect.arrayContaining(["src/app/(auth)/invitation/[token]/page.tsx", "src/app/(auth)/reset-password/page.tsx"]),
        );
    });

    it("are not indexed and send no referrer: their metadata comes from linkMetadata, and nothing overrides it", () => {
        const metadataOf = (file: string) => read(file).match(/export async function generateMetadata[\s\S]*?\n}\n/)?.[0] ?? "";
        const returned = (file: string) => metadataOf(file).match(/\breturn\b.*/g) ?? [];
        const safe = (file: string) =>
            returned(file).length > 0 && returned(file).every((line) => /^return linkMetadata\(.*\);$/.test(line));
        expect(pages.filter((file) => !safe(file))).toEqual([]);
    });
});

describe("Loading files", () => {
    /**
     * Routes that may have a loading file, each with the layout that checks all the access of every page below it. The
     * file starts the answer with status 200, so a page under it that refuses with `notFound()` no longer answers 404.
     * Elsewhere, slow parts wait in a `<Suspense>` of the page, below its permission check.
     */
    const LOADING_FILES: Record<string, string> = {};

    it("exist only on the listed routes, whose layout checks all the access", () => {
        const files = filesUnder("src/app", /^loading\.[jt]sx?$/);
        expect(files.filter((file) => !(file in LOADING_FILES))).toEqual([]);
        expect(Object.keys(LOADING_FILES).filter((file) => !files.includes(file))).toEqual([]);
        expect(Object.values(LOADING_FILES).filter((layout) => !/\bnotFound\(\)|\bcurrentChurch\(/.test(read(layout)))).toEqual([]);
    });
});

describe("Forms submitted by JavaScript", () => {
    // A form submitted before the page hydrates (slow network, slow first compile) falls back to a native submission,
    // which is a GET when no method is given: every field, a password included, lands in the URL, the browser history
    // and the server logs. A form driven by onSubmit therefore declares method="post".
    const forms = filesUnder("src", /\.tsx$/).flatMap((file) =>
        [...read(file).matchAll(/<form\b((?:[^>]|=>)*)>/g)].map((match) => ({ file, attributes: match[1] })),
    );

    it("finds forms submitted by JavaScript", () => {
        expect(forms.filter(({ attributes }) => /\bonSubmit=/.test(attributes)).length).toBeGreaterThan(0);
    });

    it('every form with onSubmit declares method="post"', () => {
        const violations = forms
            .filter(({ attributes }) => /\bonSubmit=/.test(attributes) && !/\bmethod="post"/.test(attributes))
            .map(({ file }) => file);
        expect(violations).toEqual([]);
    });

    /** Keyed by a version, each with what it holds instead of a form */
    const KEYED_BY_VERSION: Record<string, string> = {
        "src/app/(app)/churches/whatsapp-settings/page.tsx": "a table of what the provider answered about each template",
    };

    it("no form is keyed by its record's version: any save, or a refresh, would discard what is typed (usePageForm)", () => {
        const keyed = filesUnder("src", /\.tsx$/).filter((file) => /\bkey=\{[^}]*(?:updatedAt|[vV]ersion\b)/.test(read(file)));
        expect(keyed.sort()).toEqual(Object.keys(KEYED_BY_VERSION).sort());
    });

    /** Not `FormDialog`, each with why nothing typed is lost with it */
    const FORMS_IN_PLAIN_DIALOGS: Record<string, string> = {
        "src/app/(app)/[church]/schedules/staffing-controls.tsx": "a search, which never asks",
        "src/components/rich-text-editor.tsx": "one address for the text of the page's form, which asks",
        "src/components/typed-confirm-dialog.tsx": "a confirmation: only the name to type",
    };

    it("a dialog with a form is a FormDialog, which asks before discarding and does not close while it saves", () => {
        const plain = filesUnder("src", /\.tsx$/).filter(
            (file) => file !== "src/components/form-dialog.tsx" && /<DialogContent\b/.test(read(file)) && /<form\b/.test(read(file)),
        );
        expect(plain.sort()).toEqual(Object.keys(FORMS_IN_PLAIN_DIALOGS).sort());
    });

    it("no dialog sets the height it scrolls from: DialogContent and AlertDialogContent already fit the window", () => {
        const copies = filesUnder("src", /\.tsx$/).filter(
            (file) => !file.startsWith("src/components/ui/") && /max-h-\[[^\]]*vh[^\]]*\] overflow-y-auto/.test(read(file)),
        );
        expect(copies).toEqual([]);
    });
});

describe("Church links and forms", () => {
    // Rendering a Church page — a prefetch too — records it as the last used or audits an Instance administrator's visit
    // (`src/app/(app)/[church]/current-church.ts`). Every link or `next/form` that can open a Church must set `prefetch={false}`.
    const NON_CHURCH_HREFS = [
        "/settings/",
        "/churches",
        "/users",
        "/api-keys",
        "/audit-log",
        "/history",
        "/api-docs",
        "/sign-in",
        "/sign-up",
        "/forgot-password",
        "/reset-password",
        "/two-factor",
        "/consent",
        "/invitation",
        "/stop-reminders",
        "/whatsapp-opt-out",
    ];
    const isNonChurchStaticHref = (tag: string) => {
        const match = /\bhref="([^"]+)"/.exec(tag);
        if (!match) return false;
        const href = match[1];
        return href === "/" || NON_CHURCH_HREFS.some((prefix) => href === prefix || href.startsWith(prefix));
    };
    const hasPrefetchFalse = (tag: string, source: string) => {
        if (/\bprefetch=\{false\}/.test(tag)) return true;
        // Spread props (e.g. `<Link {...listLink}>` where `listLink` declares `prefetch: false`)
        const spread = /\{\.\.\.(\w+)\}/.exec(tag);
        if (spread && new RegExp(`\\b${spread[1]}\\b[\\s\\S]{0,200}prefetch:\\s*false`).test(source)) return true;
        // Dynamic prop from menu entry (`prefetch={item.prefetch}` where Church items set `prefetch: false`)
        if (/\bprefetch=\{item\.prefetch\}/.test(tag) && /prefetch:\s*false/.test(source)) return true;
        return false;
    };

    it("every Link or NavigationLink that opens a Church sets prefetch={false}", () => {
        const files = filesUnder("src", /\.tsx$/).filter(
            (file) => !file.endsWith(".test.tsx") && !file.startsWith("src/emails/") && file !== "src/components/layout/link-pending.tsx",
        );
        const violations: string[] = [];
        for (const file of files) {
            const source = read(file);
            for (const match of source.matchAll(/<(Link|NavigationLink)\b((?:[^>]|=>)*)>/g)) {
                const tag = match[0];
                if (isNonChurchStaticHref(tag)) continue;
                const inChurch = file.includes("/[church]/");
                const dynamicChurchHref =
                    /\bhref=\{(?:`\/\$\{|\w*pathOf\(|notification\.path|event\.href|href\b)/.test(tag) &&
                    !/href=\{`\/(?:settings|consent-management|churches|users|api-keys|audit-log)/.test(tag) &&
                    !/href=\{(?:signInPage|withCallbackUrl)/.test(tag);
                if (!inChurch && !dynamicChurchHref) continue;
                if (!hasPrefetchFalse(tag, source)) {
                    const line = source.slice(0, match.index).split("\n").length;
                    violations.push(`${file}:${line}`);
                }
            }
        }
        expect(violations).toEqual([]);
    });

    it("every next/form Form sets prefetch={false}", () => {
        const files = filesUnder("src", /\.tsx$/).filter(
            (file) => !file.endsWith(".test.tsx") && /from\s+["']next\/form["']/.test(read(file)),
        );
        expect(files.length).toBeGreaterThan(0);
        const violations: string[] = [];
        for (const file of files) {
            const source = read(file);
            for (const match of source.matchAll(/<Form\b((?:[^>]|=>)*)>/g)) {
                if (!/\bprefetch=\{false\}/.test(match[0])) {
                    const line = source.slice(0, match.index).split("\n").length;
                    violations.push(`${file}:${line}`);
                }
            }
        }
        expect(violations).toEqual([]);
    });
});

describe("Welcome phrases", () => {
    /**
     * Pages without a Welcome phrase, each with why (see the screen eligibility rules): nothing that
     * asks for an answer, brings bad news or is about Consent, My Churches or an export of personal data shows one.
     */
    const WITHOUT_PHRASE: Record<string, string> = {
        "src/app/(app)/settings/churches/page.tsx": "My Churches: Consent and leaving a Church",
        "src/app/(app)/settings/churches/[churchId]/page.tsx": "My Churches: the person's data and Consent in one",
        "src/app/(app)/settings/export/page.tsx": "export of personal data",
        "src/app/(app)/settings/assistant/page.tsx": "Assistant acceptance and Guardian authorization",
        "src/app/(app)/[church]/chat/page.tsx": "Interactive assistant chat (no Welcome phrase in chat, its prompts or errors)",
        "src/app/(app)/[church]/people/[personId]/export/page.tsx": "export of personal data",
        "src/app/(app)/[church]/[...missing]/page.tsx": "only answers 404",
        "src/app/(app)/[church]/reports/page.tsx": "only redirects",
        "src/app/(auth)/consent/[token]/page.tsx": "asks for Consent",
        "src/app/(auth)/consent-management/[token]/page.tsx": "Consent",
        "src/app/(auth)/consent-management/[token]/data/page.tsx": "the person's data",
        "src/app/(auth)/invitation/[token]/page.tsx": "asks for an answer",
        "src/app/(auth)/stop-reminders/[token]/page.tsx": "asks to stop reminders",
        "src/app/(auth)/whatsapp-opt-out/[token]/page.tsx": "asks to stop WhatsApp messages",
        "src/app/(public)/[church]/privacy/page.tsx": "a Privacy notice",
        "src/app/api-docs/page.tsx": "the API documentation",
    };
    const declarations = (file: string) => read(file).match(/<WelcomePhrase\b/g)?.length ?? 0;

    it("every page declares its subject, once, or is listed as a screen without a phrase", () => {
        const pages = filesUnder("src/app", /^page\.tsx$/);
        expect(pages.length).toBeGreaterThan(0);
        expect(pages.filter((file) => declarations(file) !== (file in WITHOUT_PHRASE ? 0 : 1))).toEqual([]);
        expect(Object.keys(WITHOUT_PHRASE).filter((file) => !pages.includes(file))).toEqual([]);
    });

    it("only pages render one: a layout is kept between them and would show an earlier page's", () => {
        const others = filesUnder("src", /\.tsx$/).filter((file) => !file.endsWith("/page.tsx"));
        expect(others.filter((file) => declarations(file) > 0)).toEqual([]);
    });

    it("load their texts only on the server: no client component imports more than the contract", () => {
        const clients = filesUnder("src", /\.tsx?$/).filter((file) => /^\s*["']use client["']/.test(read(file)));
        expect(clients.length).toBeGreaterThan(0);
        expect(clients.filter((file) => /["']@\/features\/welcome-phrases\/(?!schemas["'])/.test(read(file)))).toEqual([]);
    });
});

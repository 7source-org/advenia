// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import en from "../../messages/en.json";
import { RESERVED_SLUGS } from "@/features/churches/slug";
import { generateOpenApiDocument } from "@/lib/openapi";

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
        responseLink: "platform: a Response link, erased a while after its Service ended; privacy: a removed Person's",
        communicatedAssignment:
            "platform: what a Person was told, dropped once they are told the Assignment is gone; privacy: a removed Person's",
        unavailability: "privacy (ADR 0004, as amended): deleted, expired once past, or removed with its Person or Link",
        sentReminder: "privacy: a removed Person's reminder records in that Church (their Notifications stay, anonymised)",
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
});

// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { areaNamespaces, namespacesAround } from "@/i18n/areas";
import { clientFilesUnder, once } from "@test/helpers/imports";

// The browser receives only the messages of its area (src/i18n/areas.ts). next-intl shows the key, and nothing fails, when a
// Client Component asks for a namespace that no provider around it has: here it fails, with the file and the namespace.

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const areas: Record<string, readonly string[]> = areaNamespaces;

/** Every file Next.js renders by its name, without `src/app/` and the extension: `(app)/users/page` */
const screens = readdirSync(path.join(root, "src/app"), { recursive: true, encoding: "utf8" })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => /(^|\/)(page|layout|template|default|loading|error|not-found|forbidden|unauthorized)\.tsx$/.test(file))
    .map((file) => file.replace(/\.tsx$/, ""))
    .sort();

const sourceOf = (screen: string) => read(`src/app/${screen}.tsx`);
const folderOf = (screen: string) => screen.slice(0, screen.lastIndexOf("/") + 1);
const isLayout = (screen: string) => /(^|\/)layout$/.test(screen);
/** In the language of the person it is about: nothing comes from the layouts */
const standsAlone = (screen: string) => sourceOf(screen).includes("<MessagesInLanguage");

const namespacesIn = once((file) => [...read(file).matchAll(/\buseTranslations\(\s*["'](\w+)/g)].map(([, namespace]) => namespace!));

/** The namespaces that the Client Components under a screen use, each with the files that use it. */
const usedUnder = once((screen) => {
    const used = new Map<string, string[]>();
    for (const file of clientFilesUnder(`src/app/${screen}.tsx`)) {
        for (const namespace of new Set(namespacesIn(file))) used.set(namespace, [...(used.get(namespace) ?? []), file]);
    }
    return used;
});

// Read here, once, for all the tests below
const clientFiles = new Set(screens.flatMap((screen) => [...clientFilesUnder(`src/app/${screen}.tsx`)]));
for (const screen of screens) usedUnder(screen);

/** Where to add a namespace: the screen itself, or the layout around an error or a loading screen. */
function areaFor(screen: string): string {
    if (/(^|\/)(page|layout)$/.test(screen)) return screen;
    const layouts = Object.keys(areas).filter((area) => isLayout(area) && screen.startsWith(folderOf(area)));
    return layouts.sort((a, b) => b.length - a.length)[0] ?? "layout";
}

const inherited = (screen: string) =>
    standsAlone(screen)
        ? []
        : Object.keys(areas)
              .filter((area) => area !== screen && isLayout(area) && screen.startsWith(folderOf(area)))
              .flatMap((area) => areas[area]!);

describe("Messages by area", () => {
    it("finds the namespaces of what a page loads on demand and of its hooks", () => {
        const used = usedUnder("(auth)/invitation/[token]/page");
        expect(used.get("NewPassword")).toEqual(["src/app/(auth)/new-password-fields.tsx"]);
        expect(used.get("AuthErrors")).toEqual(["src/hooks/use-auth-refusal.ts"]);
    });

    it("every namespace a client file uses is provided by the page or layout that shows it", () => {
        const missing = screens.flatMap((screen) => {
            const provided: readonly string[] = standsAlone(screen) ? (areas[screen] ?? []) : namespacesAround(screen);
            return [...usedUnder(screen)]
                .filter(([namespace]) => !provided.includes(namespace))
                .map(([namespace, files]) => {
                    const area = areaFor(screen);
                    const wrapped = area in areas ? "" : `, and export src/app/${area}.tsx with withMessages`;
                    return `${files.join(", ")} uses "${namespace}": add it to "${area}" in src/i18n/areas.ts${wrapped}`;
                });
        });
        expect(missing).toEqual([]);
    });

    it("no area sends a namespace that its client files do not use, or that a layout above already gives", () => {
        const needless = Object.entries(areas).flatMap(([area, namespaces]) => {
            const shown = screens.filter((screen) => screen === area || (isLayout(area) && areaFor(screen) === area));
            const used = new Set(shown.flatMap((screen) => [...usedUnder(screen).keys()]));
            const above = inherited(area);
            return namespaces
                .filter((namespace) => !used.has(namespace) || above.includes(namespace))
                .map((namespace) => `"${area}" in src/i18n/areas.ts does not need "${namespace}": remove it`);
        });
        expect(needless).toEqual([]);
    });

    it("each area is given by its own file", () => {
        const given = screens.flatMap((screen) =>
            [...sourceOf(screen).matchAll(/(?:withMessages\(|<MessagesInLanguage area=|messagesOf\()"([^"]+)"/g)].map(([, area]) => [
                screen,
                area,
            ]),
        );
        expect(given).toEqual(
            Object.keys(areas)
                .sort()
                .map((area) => [area, area]),
        );
    });

    it("client files name their namespace in the call, where this test can read it, and get messages from no other provider", () => {
        expect([...clientFiles].filter((file) => /\buseTranslations\((?!\s*["']\w)/.test(read(file)))).toEqual([]);

        const providers = readdirSync(path.join(root, "src"), { recursive: true, encoding: "utf8" })
            .filter((file) => /\.tsx$/.test(file) && !file.endsWith(".test.tsx"))
            .map((file) => `src/${file.split(path.sep).join("/")}`)
            .filter((file) => read(file).includes("<NextIntlClientProvider"));
        expect(providers.sort()).toEqual(["src/app/layout.tsx", "src/i18n/added-messages.tsx", "src/i18n/area-messages.tsx"]);
    });
});

import { describe, expect, it } from "vitest";
import { compatible, indexUrls, matchRelease, parseIndex, parsePage, parseRelease } from "./guides-index";

describe("release matching", () => {
    const supported = (release: string) => ({ release, discontinued: false });

    it("reads the semantic version out of a release label", () => {
        expect(parseRelease("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3 });
        expect(parseRelease("0.1.0-pre (baseline ff821e0)")).toEqual({ major: 0, minor: 1, patch: 0 });
        expect(parseRelease("next")).toBeNull();
    });

    it("prefers the exact installed release", () => {
        expect(matchRelease("1.2.3", [supported("1.2.0"), supported("1.2.3")])).toEqual(supported("1.2.3"));
    });

    it("falls back to another patch of the same major.minor, never another minor or major", () => {
        expect(matchRelease("1.2.3", [supported("1.2.0"), supported("1.3.0"), supported("2.0.0")])).toEqual(supported("1.2.0"));
        expect(matchRelease("1.2.3", [supported("1.3.0"), supported("2.0.0"), supported("1.1.9")])).toBeNull();
        // The closest earlier patch first, then a later one
        expect(matchRelease("1.2.3", [supported("1.2.5"), supported("1.2.1"), supported("1.2.2")])).toEqual(supported("1.2.2"));
        expect(matchRelease("1.2.3", [supported("1.2.5"), supported("1.2.4")])).toEqual(supported("1.2.4"));
    });

    it("uses a discontinued release's frozen archive only when its own line has nothing supported", () => {
        const archive = { release: "1.2.9", discontinued: true };
        expect(matchRelease("1.2.3", [archive, supported("1.3.0")])).toEqual(archive);
        expect(matchRelease("1.2.3", [archive, supported("1.2.0")])).toEqual(supported("1.2.0"));
        expect(matchRelease("1.4.0", [archive, supported("1.3.0")])).toBeNull();
    });

    it("tells whether a cached release still applies to the installed one", () => {
        expect(compatible("1.2.3", "1.2.0")).toBe(true);
        expect(compatible("1.3.0", "1.2.0")).toBe(false);
        expect(compatible("2.2.0", "1.2.0")).toBe(false);
        expect(compatible("1.2.3", "unknown")).toBe(false);
    });

    it("looks for the current index, then for the archive of the installed line, in the Person's language", () => {
        expect(indexUrls("https://docs.example.org", "pt-BR", "1.2.3")).toEqual([
            "https://docs.example.org/pt/llms.txt",
            "https://docs.example.org/pt/v1.2/llms.txt",
        ]);
        expect(indexUrls("https://docs.example.org/base", "es-419", "0.1.0")[0]).toBe("https://docs.example.org/base/es/llms.txt");
    });
});

describe("Fumadocs llms.txt and Markdown pages", () => {
    const index = [
        "# Advenia · pt-BR · 1.2.0",
        "",
        "## Documentação",
        "- [Registrar indisponibilidade](https://docs.example.org/pt/markdown/indisponibilidade.md) — Como avisar quando você não pode servir",
        "- [Trocas](https://docs.example.org/pt/markdown/trocas.md) — Trocas e repasses",
        "",
        "## Referência",
        "- [Fora](https://elsewhere.example.org/pt/markdown/fora.md) — Outro site",
        "",
    ].join("\n");

    it("reads the language, release and guides of an index, keeping only guides on the documentation site", () => {
        expect(parseIndex(index, "https://docs.example.org")).toEqual({
            language: "pt-BR",
            release: "1.2.0",
            discontinued: false,
            guides: [
                {
                    title: "Registrar indisponibilidade",
                    url: "https://docs.example.org/pt/markdown/indisponibilidade.md",
                    description: "Como avisar quando você não pode servir",
                },
                { title: "Trocas", url: "https://docs.example.org/pt/markdown/trocas.md", description: "Trocas e repasses" },
            ],
        });
    });

    it("reads a frozen archive's discontinued mark and refuses anything that is not an index", () => {
        expect(parseIndex("# Advenia · en · 1.2.9 · discontinued\n", "https://docs.example.org")).toMatchObject({
            language: "en",
            release: "1.2.9",
            discontinued: true,
        });
        expect(parseIndex("<html>Not found</html>", "https://docs.example.org")).toBeNull();
    });

    it("splits a page into its sections, with the page's own link, language and release", () => {
        const page = [
            "# Registrar indisponibilidade",
            "",
            "Como avisar quando você não pode servir",
            "",
            "<https://docs.example.org/pt/docs/indisponibilidade> · pt-BR · 1.2.0",
            "",
            "Abra **Minha indisponibilidade**.",
            "",
            "## Datas",
            "",
            "Escolha o início e o fim.",
            "",
            "## Horários",
            "",
            "Marque as horas.",
            "",
        ].join("\n");
        expect(parsePage(page)).toEqual({
            title: "Registrar indisponibilidade",
            url: "https://docs.example.org/pt/docs/indisponibilidade",
            language: "pt-BR",
            release: "1.2.0",
            sections: [
                { heading: null, content: "Como avisar quando você não pode servir\n\nAbra **Minha indisponibilidade**." },
                { heading: "Datas", content: "Escolha o início e o fim." },
                { heading: "Horários", content: "Marque as horas." },
            ],
        });
        expect(parsePage("just text")).toBeNull();
    });
});

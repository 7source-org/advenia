// @vitest-environment node
import { describe, expect, it } from "vitest";
import es419 from "../../messages/es-419.json";
import ptBR from "../../messages/pt-BR.json";

// Words GLOSSARY.md rules out, as they slip into translations (the reviews of the assistant tickets found them more than
// once). Older strings still hold some: `known` is how many there are now. It may only go down: a new string uses the
// glossary's word, and a fix lowers the number here.

type Avoided = { word: RegExp; use: string; known: number };

const avoided: Record<string, { messages: unknown; words: Avoided[] }> = {
    "pt-BR": {
        messages: ptBR,
        words: [
            { word: /\binstâncias?\b/giu, use: "instalação (Instance)", known: 31 },
            { word: /\bcontas?\b/giu, use: "login or acesso (Login)", known: 38 },
        ],
    },
    "es-419": {
        messages: es419,
        words: [
            { word: /\binstancias?\b/giu, use: "instalación (Instance)", known: 34 },
            { word: /\bcuentas?\b/giu, use: "acceso (Login)", known: 40 },
        ],
    },
};

const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

describe("Glossary words in translations", () => {
    for (const [locale, { messages, words }] of Object.entries(avoided)) {
        const texts = strings(messages);
        for (const { word, use, known } of words) {
            it(`${locale}: "${word.source}" no more than the ${known} older strings (use ${use})`, () => {
                const found = texts.filter((text) => text.match(word));
                const count = texts.reduce((total, text) => total + (text.match(word)?.length ?? 0), 0);
                expect(count, `${locale} says ${word.source} where GLOSSARY.md says ${use}:\n${found.join("\n")}`).toBeLessThanOrEqual(
                    known,
                );
                expect(count, `Fewer older strings than recorded: lower known to ${count} in this test`).toBe(known);
            });
        }
    }
});

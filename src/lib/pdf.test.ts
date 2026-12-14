// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readPdf } from "@test/helpers/pdf";
import { TRANSLATIONS } from "@/features/welcome-phrases/verses";
import { locales } from "@/i18n/config";
import { renderPdf } from "./pdf";

/** A text set in italics and read back. A letter the font lacks reads as another character. */
const inItalics = async (text: string) => {
    const { pages, fonts } = await readPdf(await renderPdf({ content: [{ text, italics: true }] }));
    return { fonts, text: pages.join(" ") };
};

describe("the italics of a PDF", () => {
    it("are the oblique cut of Outfit", async () => {
        expect((await inItalics("Amém")).fonts).toEqual(["Outfit-Oblique"]);
    });

    it("cover the accents and the marks of the three languages", async () => {
        const letters = "ÁÀÂÃÄÇÉÊÍÑÓÔÕÚÜ áàâãäçéêíñóôõúü ¿¡ “” ‘’ – — … ; : ( )";

        expect((await inItalics(letters)).text).toBe(letters);
        expect((await inItalics("漢")).text).not.toBe("漢");
    });

    it.each(locales)("cover every verse in %s", async (locale) => {
        const verses = Object.values(TRANSLATIONS[locale].verses).map(({ text, reference }) => `${text} ${reference}`);

        expect((await inItalics(verses.join("\n"))).text).toBe(verses.join(" "));
    });
});

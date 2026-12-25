import { expect, type Locator } from "@playwright/test";

/** A sentence that a column can't show in one line. */
export const LONG_SENTENCE = "Minutes of the council meeting about the special programme for every Sabbath of this quarter";

/** The sentence takes more than one line, and no cell of its row, or part of its item, is drawn over the next one. */
export async function expectWrapped(row: Locator, sentence: string) {
    await expect(row).toContainText(sentence);
    const { lines, covering } = await row.evaluate((element, sentence) => {
        const rectsOf = (node: Node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return [...range.getClientRects()];
        };
        // The first text with the sentence: after it, the row's buttons name it too
        const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        while (texts.nextNode() && !texts.currentNode.textContent!.includes(sentence));
        const lines = new Set(rectsOf(texts.currentNode).map(({ top }) => Math.round(top))).size;
        const covering = [...element.children].filter((cell) => {
            const next = cell.nextElementSibling?.getBoundingClientRect();
            if (!next) return false;
            return rectsOf(cell).some((text) => text.right > next.left + 1 && text.bottom > next.top + 1 && text.top < next.bottom - 1);
        });
        return { lines, covering: covering.map((cell) => cell.textContent) };
    }, sentence);
    expect(lines).toBeGreaterThan(1);
    expect(covering).toEqual([]);
}

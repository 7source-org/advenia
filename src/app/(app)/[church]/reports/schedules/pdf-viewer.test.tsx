import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { PdfViewer } from "./pdf-viewer";

const renderPage = vi.fn();
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
    GlobalWorkerOptions: {},
    PDFWorker: class {
        destroy = vi.fn();
    },
    getDocument: () => ({
        promise: Promise.resolve({
            numPages: 1,
            getPage: async () => ({
                getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
                render: () => {
                    renderPage();
                    return { promise: Promise.resolve(), cancel: vi.fn() };
                },
                getTextContent: async () => ({ items: [{ str: "Hello" }] }),
            }),
        }),
        destroy: async () => {},
    }),
}));

let resizeCallback: ResizeObserverCallback | null = null;
let observedWidth = 600;

class FakeResizeObserver {
    constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
    }
    observe(target: Element) {
        Object.defineProperty(target, "clientWidth", { configurable: true, get: () => observedWidth });
        resizeCallback?.([], this as unknown as ResizeObserver);
    }
    disconnect() {
        resizeCallback = null;
    }
    unobserve() {}
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    observedWidth = 600;
    resizeCallback = null;
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe("PdfViewer", () => {
    it("draws the PDF once at the end of a resize instead of on every resize event", async () => {
        const file = Promise.resolve(new Uint8Array(4));
        renderWithIntl(<PdfViewer file={file} label="Report pages" onError={vi.fn()} />);

        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(renderPage).toHaveBeenCalledTimes(1);

        // Several resize events arrive while dragging the window edge
        act(() => {
            observedWidth = 650;
            resizeCallback?.([], {} as ResizeObserver);
            observedWidth = 700;
            resizeCallback?.([], {} as ResizeObserver);
            observedWidth = 750;
            resizeCallback?.([], {} as ResizeObserver);
        });
        await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(renderPage).toHaveBeenCalledTimes(1);

        // Once the size settles, the PDF is drawn once for the final width
        await act(async () => {
            vi.advanceTimersByTime(300);
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(renderPage).toHaveBeenCalledTimes(2);
    });
});

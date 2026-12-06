import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { FileUpload } from "./file-upload";

const upload = { id: "up-1", fileName: "report.pdf", contentType: "application/pdf", size: 5 };
const sent: { url: string; headers: Record<string, string>; body: unknown }[] = [];
let reply: { status: number; response: unknown } = { status: 201, response: upload };

// Minimal XMLHttpRequest: records the request and answers with `reply`
class FakeXhr {
    status = 0;
    response: unknown = null;
    responseType = "";
    upload = { onprogress: null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private url = "";
    private headers: Record<string, string> = {};
    open(_method: string, url: string) {
        this.url = url;
    }
    setRequestHeader(name: string, value: string) {
        this.headers[name] = value;
    }
    send(body: unknown) {
        sent.push({ url: this.url, headers: this.headers, body });
        Object.assign(this, reply);
        queueMicrotask(() => this.onload?.());
    }
}

afterEach(() => {
    vi.unstubAllGlobals();
    sent.length = 0;
    reply = { status: 201, response: upload };
});

describe("FileUpload", () => {
    it("sends the file through the application and returns the stored upload", async () => {
        vi.stubGlobal("XMLHttpRequest", FakeXhr);
        const onUploaded = vi.fn();
        renderWithIntl(<FileUpload onUploaded={onUploaded} />);
        const file = new File(["hello"], "relatório final.pdf", { type: "application/pdf" });

        await userEvent.upload(screen.getByLabelText("Choose file"), file);

        await waitFor(() => expect(onUploaded).toHaveBeenCalledWith(upload));
        expect(sent).toEqual([
            {
                url: "/api/v1/uploads?fileName=relat%C3%B3rio%20final.pdf",
                headers: { "Content-Type": "application/pdf" },
                body: file,
            },
        ]);
    });

    it("shows the translated error of the API", async () => {
        vi.stubGlobal("XMLHttpRequest", FakeXhr);
        reply = { status: 413, response: { error: { code: "FILE_TOO_LARGE" } } };
        const onUploaded = vi.fn();
        renderWithIntl(<FileUpload onUploaded={onUploaded} />);

        await userEvent.upload(screen.getByLabelText("Choose file"), new File(["x"], "big.zip"));

        expect(await screen.findByRole("alert")).toHaveTextContent("The file is too large");
        expect(onUploaded).not.toHaveBeenCalled();
    });
});

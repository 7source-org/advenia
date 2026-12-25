import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { FileUpload } from "./file-upload";

const upload = { id: "up-1", fileName: "report.pdf", contentType: "application/pdf", size: 5 };
const sent: { url: string; headers: Record<string, string>; body: unknown }[] = [];
let reply: { status: number; response: unknown } = { status: 201, response: upload };

/** Requests that wait for the test to finish them, in order; none are held when it is undefined */
let held: FakeXhr[] | undefined;

// Minimal XMLHttpRequest: records the request and answers with `reply`
class FakeXhr {
    status = 0;
    response: unknown = null;
    responseType = "";
    upload = { onprogress: null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    aborted = false;
    private url = "";
    private headers: Record<string, string> = {};
    open(_method: string, url: string) {
        this.url = url;
    }
    setRequestHeader(name: string, value: string) {
        this.headers[name] = value;
    }
    abort() {
        this.aborted = true;
        this.onabort?.();
    }
    send(body: unknown) {
        sent.push({ url: this.url, headers: this.headers, body });
        Object.assign(this, reply);
        if (held) return void held.push(this);
        queueMicrotask(() => this.onload?.());
    }
}

afterEach(() => {
    vi.unstubAllGlobals();
    sent.length = 0;
    held = undefined;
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

    it("cancels the request at once, ignores a late answer and takes another file", async () => {
        vi.stubGlobal("XMLHttpRequest", FakeXhr);
        held = [];
        const onUploaded = vi.fn();
        const onUploading = vi.fn();
        const user = userEvent.setup();
        renderWithIntl(<FileUpload onUploaded={onUploaded} onUploading={onUploading} />);
        await user.upload(screen.getByLabelText("Choose file"), new File(["x"], "wrong.pdf"));
        expect(onUploading).toHaveBeenLastCalledWith(true);

        await user.click(screen.getByRole("button", { name: "Cancel upload" }));
        expect(held[0]!.aborted).toBe(true);
        expect(onUploading).toHaveBeenLastCalledWith(false);
        expect(screen.getByRole("button", { name: "Choose file" })).toHaveFocus();
        expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
        await act(async () => held![0]!.onload?.());
        expect(onUploaded).not.toHaveBeenCalled();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();

        await user.upload(screen.getByLabelText("Choose file"), new File(["y"], "report.pdf"));
        await act(async () => held![1]!.onload?.());
        expect(onUploaded).toHaveBeenCalledExactlyOnceWith(upload);
    });

    it("stops the request when it goes away", async () => {
        vi.stubGlobal("XMLHttpRequest", FakeXhr);
        held = [];
        const { unmount } = renderWithIntl(<FileUpload onUploaded={vi.fn()} />);
        await userEvent.upload(screen.getByLabelText("Choose file"), new File(["x"], "report.pdf"));
        unmount();
        expect(held[0]!.aborted).toBe(true);
    });
});

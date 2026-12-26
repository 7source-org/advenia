import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { sendUpload } from "@/components/file-upload";
import { PhotoField } from "./photo-field";

vi.mock("@/components/file-upload", () => ({ sendUpload: vi.fn() }));

const drawImage = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("URL", {
        ...URL,
        createObjectURL: vi.fn(() => "blob:photo"),
        revokeObjectURL: vi.fn(),
    });
    // Wide 448x224 image: at zoom 1 (scale = 1), width = 448, height = 224 -> x starts at -112, range [-224, 0]
    class FakeImage {
        naturalWidth = 448;
        naturalHeight = 224;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
            queueMicrotask(() => this.onload?.());
        }
    }
    vi.stubGlobal("Image", FakeImage);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
        drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
        cb(new Blob(["ok"], { type: "image/webp" }));
    });
    Element.prototype.setPointerCapture = vi.fn();
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function openCropper(onRender?: () => void) {
    const onChange = vi.fn();
    renderWithIntl(
        <Profiler id="photo-field" onRender={() => onRender?.()}>
            <PhotoField id="photo" name="Ana Silva" current={null} value={{ kind: "keep" }} onChange={onChange} />
        </Profiler>,
    );
    const input = document.getElementById("photo") as HTMLInputElement;
    const file = new File(["bytes"], "face.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [file] } });
    const frame = await screen.findByRole("group", { name: "Photo framing" });
    const img = frame.querySelector("img") as HTMLImageElement;
    return { frame, img, onChange };
}

function positionOf(img: HTMLImageElement): [number, number] {
    const match = img.style.transform.match(/^translate\(([-\d.]+)px(?:,\s*([-\d.]+)px)?\)$/);
    if (!match) throw new Error(`Unexpected transform: ${img.style.transform}`);
    return [Number(match[1]), Number(match[2] ?? 0)];
}

it("frames the photo with four direction buttons that work by click and keyboard and stop at the edges", async () => {
    const { img } = await openCropper();
    const user = userEvent.setup();

    // Starts centred horizontally at x = -112, y = 0
    expect(positionOf(img)).toEqual([-112, 0]);

    const moveLeft = screen.getByRole("button", { name: "Move photo left" });
    const moveRight = screen.getByRole("button", { name: "Move photo right" });
    const moveUp = screen.getByRole("button", { name: "Move photo up" });
    const moveDown = screen.getByRole("button", { name: "Move photo down" });

    await user.click(moveRight);
    expect(positionOf(img)).toEqual([-102, 0]);

    // Keyboard activation on the button
    moveLeft.focus();
    await user.keyboard("{Enter}");
    expect(positionOf(img)).toEqual([-112, 0]);

    // Vertical edges: image height equals frame height at zoom 1, so up/down stay at 0
    await user.click(moveUp);
    await user.click(moveDown);
    expect(positionOf(img)).toEqual([-112, 0]);

    // Horizontal edge: moving right 15 times stops at 0
    for (let i = 0; i < 15; i++) await user.click(moveRight);
    expect(positionOf(img)).toEqual([0, 0]);
});

it("moves in the same direction with keyboard arrows on the frame as with the direction buttons", async () => {
    const { frame, img } = await openCropper();
    const user = userEvent.setup();

    // Zoom in so vertical movement is also possible (height > 224)
    frame.focus();
    await user.keyboard("+++++");
    const [startX, startY] = positionOf(img);

    await user.keyboard("{ArrowRight}");
    expect(positionOf(img)).toEqual([startX + 10, startY]);

    await user.keyboard("{ArrowLeft}");
    expect(positionOf(img)).toEqual([startX, startY]);

    await user.keyboard("{ArrowDown}");
    expect(positionOf(img)).toEqual([startX, startY + 10]);

    await user.keyboard("{ArrowUp}");
    expect(positionOf(img)).toEqual([startX, startY]);
});

it("drags without re-rendering on each pointer move and saves the exact frame shown", async () => {
    let renders = 0;
    const { frame, img, onChange } = await openCropper(() => {
        renders += 1;
    });
    vi.mocked(sendUpload).mockResolvedValue({
        ok: true,
        upload: { id: "up-1", fileName: "photo.webp", contentType: "image/webp", size: 2, createdAt: new Date(), claimedAt: null },
    });

    const beforeDrag = renders;
    fireEvent.pointerDown(frame, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(frame, { pointerId: 1, clientX: 120, clientY: 100 });
    fireEvent.pointerMove(frame, { pointerId: 1, clientX: 140, clientY: 100 });
    fireEvent.pointerMove(frame, { pointerId: 1, clientX: 150, clientY: 100 });

    // No React re-render during pointer moves, and DOM transform reflects the drag (+50px -> -62px)
    expect(renders).toBe(beforeDrag);
    expect(positionOf(img)).toEqual([-62, 0]);

    fireEvent.pointerUp(frame, { pointerId: 1, clientX: 150, clientY: 100 });
    expect(positionOf(img)).toEqual([-62, 0]);

    await userEvent.click(screen.getByRole("button", { name: "Use this photo" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ kind: "new", uploadId: "up-1" })));

    // Saved crop uses -crop.x / scale = 62 / 1
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 62, expect.closeTo(0, 5), 224, 224, 0, 0, 512, 512);
});

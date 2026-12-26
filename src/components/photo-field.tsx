"use client";

import { ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, ImageIcon, MinusIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type KeyboardEvent, type PointerEvent, type Ref, useEffect, useRef, useState } from "react";
import { ActionFailure } from "@/components/action-failure";
import { sendUpload } from "@/components/file-upload";
import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { UserAvatar } from "@/components/user-avatar";
import { AVATAR_TYPES } from "@/features/avatars/constants";
import type { PhotoChoice } from "@/features/persons/schemas";
import type { ActionResult } from "@/lib/action";

type ActionFailureValue = Extract<ActionResult<unknown>, { ok: false }>;

/** Side of the square frame on screen, and of the image sent (the server keeps what it gets). */
const FRAME = 224;
const OUTPUT = 512;
const MAX_ZOOM = 3;
const STEP = 10;

type Crop = { image: HTMLImageElement; source: string; zoom: number; x: number; y: number };

/** Scale of the image on screen: covering the frame at zoom 1. */
const scaleOf = ({ image, zoom }: Pick<Crop, "image" | "zoom">) => (FRAME / Math.min(image.naturalWidth, image.naturalHeight)) * zoom;

/** Keeps the image covering the frame: its top-left corner never inside it, its bottom-right never short of it. */
function clamp(crop: Crop): Crop {
    const scale = scaleOf(crop);
    const width = crop.image.naturalWidth * scale;
    const height = crop.image.naturalHeight * scale;
    return { ...crop, x: Math.min(0, Math.max(FRAME - width, crop.x)), y: Math.min(0, Math.max(FRAME - height, crop.y)) };
}

/** Zooms around the frame's centre. */
function zoomTo(crop: Crop, zoom: number): Crop {
    const next = Math.min(MAX_ZOOM, Math.max(1, zoom));
    const ratio = scaleOf({ ...crop, zoom: next }) / scaleOf(crop);
    const centre = FRAME / 2;
    return clamp({ ...crop, zoom: next, x: centre - (centre - crop.x) * ratio, y: centre - (centre - crop.y) * ratio });
}

/** The framed square as an image file: WebP where the browser encodes it, PNG otherwise. */
function cropped(crop: Crop): Promise<File | null> {
    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT;
    canvas.height = OUTPUT;
    const scale = scaleOf(crop);
    canvas.getContext("2d")?.drawImage(crop.image, -crop.x / scale, -crop.y / scale, FRAME / scale, FRAME / scale, 0, 0, OUTPUT, OUTPUT);
    return new Promise((resolve) =>
        canvas.toBlob(
            (blob) => resolve(blob && new File([blob], blob.type === "image/webp" ? "photo.webp" : "photo.png", { type: blob.type })),
            "image/webp",
            0.9,
        ),
    );
}

type PhotoFieldBaseProps = {
    id: string;
    /** Whose photo: the initials stand in for none */
    name: string;
    /** The photo kept now (its URL); null = none */
    current: string | null;
    /** Overrides the default hint under the controls */
    hint?: string;
    /** A refusal of the photo by the server */
    error?: string;
    /** "Choose photo", where a refusal of the photo takes the focus */
    chooseRef?: Ref<HTMLButtonElement>;
};

type PhotoFieldProps = PhotoFieldBaseProps &
    (
        | {
              value: PhotoChoice;
              onChange: (choice: PhotoChoice) => void;
              onSave?: never;
              onRemove?: never;
          }
        | {
              value?: never;
              onChange?: never;
              /** Saves the framed square right away (e.g. the person's own profile picture) */
              onSave: (file: File) => Promise<ActionResult<unknown>>;
              /** Removes the current photo right away, or opens a confirmation dialog */
              onRemove: () => void | Promise<ActionResult<unknown>>;
          }
    );

/**
 * An optional photo: chosen, framed in a square (drag, zoom) and either uploaded through `POST /api/v1/uploads` for a
 * form (`value`/`onChange`) or saved and removed right away (`onSave`/`onRemove`). Only the framed square is sent.
 */
export function PhotoField({ id, name, current, hint, value, onChange, onSave, onRemove, error, chooseRef }: PhotoFieldProps) {
    const t = useTranslations("PhotoField");
    const tErrors = useTranslations("Errors.codes");
    const input = useRef<HTMLInputElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const drag = useRef<{ pointer: number; lastX: number; lastY: number; x: number; y: number } | null>(null);
    const [crop, setCrop] = useState<Crop | null>(null);
    const [uploading, setUploading] = useState(false);
    const [removing, setRemoving] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [failure, setFailure] = useState<ActionFailureValue | null>(null);

    const shown = value ? (value.kind === "new" ? value.preview : value.kind === "clear" ? null : current) : current;

    // Object URLs hold the file in memory until revoked
    const source = crop?.source;
    const preview = value?.kind === "new" ? value.preview : undefined;
    useEffect(() => () => void (source && URL.revokeObjectURL(source)), [source]);
    useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

    function choose(file: File | undefined) {
        if (!file) return;
        setProblem(null);
        setFailure(null);
        const source = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => {
            const start = { image, source, zoom: 1, x: 0, y: 0 };
            const scale = scaleOf(start);
            setCrop({ ...start, x: (FRAME - image.naturalWidth * scale) / 2, y: (FRAME - image.naturalHeight * scale) / 2 });
        };
        image.onerror = () => {
            URL.revokeObjectURL(source);
            setProblem(tErrors("UNSUPPORTED_FILE_TYPE"));
        };
        image.src = source;
    }

    async function use() {
        if (!crop) return;
        setUploading(true);
        setProblem(null);
        setFailure(null);
        const file = await cropped(crop);
        if (onSave) {
            if (!file) {
                setUploading(false);
                return setProblem(t("failed"));
            }
            const result = await onSave(file);
            setUploading(false);
            if (!result.ok) return setFailure(result);
            setCrop(null);
            return;
        }
        const outcome = file ? await sendUpload(file) : ({ ok: false, code: "UPLOAD_FAILED" } as const);
        setUploading(false);
        if (!outcome.ok) return setProblem(tErrors.has(outcome.code as never) ? tErrors(outcome.code as never) : t("failed"));
        onChange({ kind: "new", uploadId: outcome.upload.id, preview: URL.createObjectURL(file!) });
        setCrop(null);
    }

    async function remove() {
        setProblem(null);
        setFailure(null);
        if (!onRemove) {
            // Undoing a new photo goes back to none if there was none
            onChange(current ? { kind: "clear" } : { kind: "keep" });
            return;
        }
        const pending = onRemove();
        if (!pending) return;
        setRemoving(true);
        const result = await pending;
        setRemoving(false);
        if (!result.ok) setFailure(result);
    }

    const move = (dx: number, dy: number) => setCrop((now) => now && clamp({ ...now, x: now.x + dx, y: now.y + dy }));

    function onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (!crop) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointer: event.pointerId, lastX: event.clientX, lastY: event.clientY, x: crop.x, y: crop.y };
    }

    function onPointerMove(event: PointerEvent<HTMLDivElement>) {
        const from = drag.current;
        if (!from || from.pointer !== event.pointerId || !crop) return;
        const next = clamp({ ...crop, x: from.x + (event.clientX - from.lastX), y: from.y + (event.clientY - from.lastY) });
        drag.current = { pointer: from.pointer, lastX: event.clientX, lastY: event.clientY, x: next.x, y: next.y };
        if (imgRef.current) imgRef.current.style.transform = `translate(${next.x}px, ${next.y}px)`;
    }

    function finishDrag(event: PointerEvent<HTMLDivElement>) {
        const from = drag.current;
        if (!from || from.pointer !== event.pointerId) return;
        drag.current = null;
        setCrop((now) => now && clamp({ ...now, x: from.x, y: from.y }));
    }

    function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        const moves: Record<string, [number, number]> = {
            ArrowLeft: [STEP, 0],
            ArrowRight: [-STEP, 0],
            ArrowUp: [0, STEP],
            ArrowDown: [0, -STEP],
        };
        const delta = moves[event.key];
        if (delta) move(...delta);
        else if (event.key === "+" || event.key === "=") setCrop((now) => now && zoomTo(now, now.zoom + 0.1));
        else if (event.key === "-") setCrop((now) => now && zoomTo(now, now.zoom - 0.1));
        else return;
        event.preventDefault();
    }

    const shownError = problem ?? error;
    const scale = crop && scaleOf(crop);

    return (
        <div className="flex flex-col gap-2" role="group" aria-labelledby={`${id}-label`}>
            <FieldLabel id={`${id}-label`} htmlFor={id}>
                {t("label")}
            </FieldLabel>
            <input
                ref={input}
                id={id}
                type="file"
                accept={AVATAR_TYPES.join(",")}
                aria-label={t("choose")}
                className="hidden"
                onChange={(event) => {
                    choose(event.target.files?.[0]);
                    event.target.value = ""; // choosing the same file again still triggers onChange
                }}
            />
            {crop && scale ? (
                <div className="flex flex-col items-start gap-3">
                    <div
                        tabIndex={0}
                        role="group"
                        aria-label={t("frame")}
                        aria-describedby={`${id}-frame-hint`}
                        className="relative cursor-move touch-none overflow-hidden rounded-lg bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        style={{ width: FRAME, height: FRAME }}
                        onPointerDown={onPointerDown}
                        onPointerMove={onPointerMove}
                        onPointerUp={finishDrag}
                        onPointerCancel={finishDrag}
                        onKeyDown={onKeyDown}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, positioned by hand */}
                        <img
                            ref={imgRef}
                            src={crop.source}
                            alt=""
                            draggable={false}
                            className="pointer-events-none absolute top-0 left-0 max-w-none select-none"
                            style={{
                                transform: `translate(${crop.x}px, ${crop.y}px)`,
                                width: crop.image.naturalWidth * scale,
                                height: crop.image.naturalHeight * scale,
                            }}
                        />
                        {/* The round avatar the photo becomes */}
                        <div className="pointer-events-none absolute inset-0 rounded-full ring-[999px] ring-background/60" />
                    </div>
                    <p id={`${id}-frame-hint`} className="text-sm text-muted-foreground">
                        {t("frameHint")}
                    </p>
                    <div className="flex items-center gap-1">
                        <Button type="button" variant="outline" size="icon-sm" aria-label={t("moveLeft")} onClick={() => move(-STEP, 0)}>
                            <ArrowLeftIcon />
                        </Button>
                        <Button type="button" variant="outline" size="icon-sm" aria-label={t("moveUp")} onClick={() => move(0, -STEP)}>
                            <ArrowUpIcon />
                        </Button>
                        <Button type="button" variant="outline" size="icon-sm" aria-label={t("moveDown")} onClick={() => move(0, STEP)}>
                            <ArrowDownIcon />
                        </Button>
                        <Button type="button" variant="outline" size="icon-sm" aria-label={t("moveRight")} onClick={() => move(STEP, 0)}>
                            <ArrowRightIcon />
                        </Button>
                    </div>
                    <div className="flex items-center gap-2">
                        <MinusIcon aria-hidden className="size-4 text-muted-foreground" />
                        <input
                            type="range"
                            min={1}
                            max={MAX_ZOOM}
                            step={0.01}
                            value={crop.zoom}
                            aria-label={t("zoom")}
                            className="w-40 accent-primary"
                            onChange={(event) => setCrop((now) => now && zoomTo(now, Number(event.target.value)))}
                        />
                        <PlusIcon aria-hidden className="size-4 text-muted-foreground" />
                    </div>
                    <div className="flex gap-2">
                        <PendingButton type="button" size="sm" pending={uploading} pendingLabel={t("uploading")} onClick={use}>
                            {t("use")}
                        </PendingButton>
                        <Button type="button" size="sm" variant="ghost" disabled={uploading} onClick={() => setCrop(null)}>
                            {t("cancel")}
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="flex flex-wrap items-center gap-3">
                    <UserAvatar user={{ name: name || "?", image: shown }} alt={name || undefined} className="size-14 text-lg" />
                    <Button
                        ref={chooseRef}
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-describedby={shownError ? `${id}-error` : undefined}
                        onClick={() => input.current?.click()}>
                        <ImageIcon /> {shown ? t("change") : t("choose")}
                    </Button>
                    {shown && (
                        <PendingButton type="button" variant="ghost" size="sm" pending={removing} onClick={remove}>
                            <Trash2Icon /> {t("remove")}
                        </PendingButton>
                    )}
                </div>
            )}
            {!crop && <FieldDescription>{hint ?? t("hint")}</FieldDescription>}
            {shownError && <FieldError id={`${id}-error`}>{shownError}</FieldError>}
            <ActionFailure failure={failure ?? undefined} />
        </div>
    );
}

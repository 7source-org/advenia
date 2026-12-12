import { z } from "zod";

// Contract of uploads. Files go through the application to the PRIVATE bucket — never straight to storage:
//   POST /api/v1/uploads?fileName=report.pdf   body = the file, Content-Type = its type   → the upload
//   GET  /api/v1/uploads/{id}/download                                                   → the file (attachment)
// The app's own feature then attaches it to an entity with `claimUpload` (unclaimed uploads expire after a day).

/** What an upload is for, when its rules aren't every upload's: a Church export to import, larger and the Instance administrator's. */
export const UPLOAD_PURPOSES = ["churchImport"] as const;

export const uploadQuery = z.object({
    purpose: z.enum(UPLOAD_PURPOSES).optional(),
    fileName: z
        .string()
        .trim()
        .min(1)
        .max(255)
        // No path separators or control characters (the name is only a label; the storage key is generated)
        .refine((name) => ![...name].some((char) => char === "/" || char === "\\" || char.charCodeAt(0) < 32), "invalid file name"),
});

export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

export const uploadSchema = z
    .object({
        id: z.string(),
        fileName: z.string(),
        contentType: z.string(),
        size: z.number().int(),
        createdAt: z.date(),
        /** When an app feature attached it to one of its entities; null = temporary */
        claimedAt: z.date().nullable(),
    })
    .meta({ id: "Upload" });

export type Upload = z.infer<typeof uploadSchema>;

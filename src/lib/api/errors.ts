import { NextResponse } from "next/server";
import { z } from "zod";

/** Single error format of every API route. API messages are always in English (machines use `code`). */
export type ApiErrorBody = {
    error: {
        code: string;
        message: string;
        details?: unknown;
        requestId?: string;
    };
};

export class ApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
        readonly details?: unknown,
        readonly headers?: Record<string, string>,
    ) {
        super(message);
        this.name = "ApiError";
    }

    // Messages are in English (API contract). Pass a specific `code` (e.g. "DOCUMENT_NOT_FOUND") so the UI can
    // show it translated: runAction looks up `Errors.codes.<code>` in messages/*.json.
    static badRequest(message = "Bad request", code = "BAD_REQUEST", details?: unknown) {
        return new ApiError(400, code, message, details);
    }
    static unauthorized(message = "Authentication required", code = "UNAUTHORIZED") {
        return new ApiError(401, code, message);
    }
    static forbidden(message = "Access denied", code = "FORBIDDEN") {
        return new ApiError(403, code, message);
    }
    static notFound(message = "Resource not found", code = "NOT_FOUND") {
        return new ApiError(404, code, message);
    }
    static conflict(message = "Conflict with the current state of the resource", code = "CONFLICT", details?: unknown) {
        return new ApiError(409, code, message, details);
    }
    /** The resource changed since the client read it (If-Match / optimistic concurrency) */
    static preconditionFailed(message = "The resource was changed by someone else", code = "STALE_RESOURCE") {
        return new ApiError(412, code, message);
    }
    static tooLarge(message = "Request body too large", code = "FILE_TOO_LARGE") {
        return new ApiError(413, code, message);
    }
    static tooManyRequests(retryAfterSeconds: number) {
        return new ApiError(429, "TOO_MANY_REQUESTS", "Too many requests, try again shortly", undefined, {
            "Retry-After": String(retryAfterSeconds),
        });
    }
}

/** How long a refusal for too many requests says to wait; null for any other error. */
export function secondsToWait(error: unknown): number | null {
    return error instanceof ApiError && error.status === 429 ? Number(error.headers?.["Retry-After"]) : null;
}

/** What a client is told of an unexpected error: never its own text. */
export const INTERNAL_FAILURE = { code: "INTERNAL_ERROR", message: "Internal error, try again later" };

/** Converts any error into the standard response. Unexpected errors become 500 without leaking internals. */
export function toErrorResponse(error: unknown, requestId?: string): NextResponse<ApiErrorBody> {
    if (error instanceof ApiError) {
        return NextResponse.json(
            { error: { code: error.code, message: error.message, details: error.details, requestId } },
            { status: error.status, headers: error.headers },
        );
    }
    if (error instanceof z.ZodError) {
        return NextResponse.json(
            { error: { code: "VALIDATION_ERROR", message: "Invalid data", details: z.flattenError(error), requestId } },
            { status: 400 },
        );
    }
    return NextResponse.json({ error: { ...INTERNAL_FAILURE, requestId } }, { status: 500 });
}

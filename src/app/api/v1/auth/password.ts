import { NextResponse } from "next/server";
import type { PasswordResult } from "@/features/password-auth/schemas";

export async function passwordBody(request: Request): Promise<unknown> {
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return null;
    return request.json().catch(() => null);
}

export function passwordResponse({ outcome, cookies }: PasswordResult, status: number) {
    const response = NextResponse.json(outcome, { status });
    for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
    return response;
}

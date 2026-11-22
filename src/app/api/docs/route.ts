import { NextResponse } from "next/server";
import { generateOpenApiDocument } from "@/lib/openapi";

export const dynamic = "force-dynamic";

// Blocked by proxy.ts when API_DOCS_ENABLED=false
export async function GET() {
    return NextResponse.json(await generateOpenApiDocument());
}

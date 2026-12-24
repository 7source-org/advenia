import { ApiError, toErrorResponse } from "@/lib/api/errors";
import { REQUEST_ID_HEADER } from "@/lib/request-id";

/**
 * Any API address no other route has. Without it the app's own page for missing addresses
 * (`src/app/(app)/[church]/[...missing]`) would answer, sending a caller without a session to the sign-in page.
 */
const missing = (request: Request) =>
    toErrorResponse(ApiError.notFound("No such API route"), request.headers.get(REQUEST_ID_HEADER) ?? undefined);

export { missing as DELETE, missing as GET, missing as PATCH, missing as POST, missing as PUT };

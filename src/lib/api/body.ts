import { ApiError } from "./errors";

/** The request's JSON body, or `{}` when there is none; malformed JSON is the caller's error (400), not ours. */
export async function optionalJson(request: Request): Promise<unknown> {
    const body = (await request.text()).trim();
    if (!body) return {};
    try {
        return JSON.parse(body);
    } catch {
        throw ApiError.badRequest("The body isn't valid JSON", "INVALID_JSON");
    }
}

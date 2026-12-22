import { auth } from "@/lib/auth";

export function sessionFrom(cookies: string[]) {
    const cookie = cookies.map((value) => value.split(";")[0]).join("; ");
    return auth.api.getSession({ headers: { cookie } });
}

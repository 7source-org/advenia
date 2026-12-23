import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";

/**
 * Signed-in users don't need the sign-up and two-factor pages. Beside this group: the pages of links, which serve them too,
 * `forgot-password/`, where a spent link sends them, and `sign-in/`, which takes them to the destination in its address
 * (a layout can't read it).
 */
export default async function SignedOutLayout({ children }: { children: React.ReactNode }) {
    if (await getSession()) redirect("/");
    return children;
}

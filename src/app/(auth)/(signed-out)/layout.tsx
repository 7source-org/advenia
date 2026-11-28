import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";

/** Signed-in users don't need the sign-in/sign-up pages (the invitation page, beside this group, serves them too). */
export default async function SignedOutLayout({ children }: { children: React.ReactNode }) {
    if (await getSession()) redirect("/");
    return children;
}

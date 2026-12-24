import { notFound } from "next/navigation";

/** Any address no other page has. Without this page Next.js would answer the 404 outside the app, with no menu. */
export default function MissingPage() {
    notFound();
}

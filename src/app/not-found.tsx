import { PageNotFound } from "@/components/page-not-found";

export default function NotFound() {
    return (
        <main id="content" tabIndex={-1} className="outline-hidden">
            <PageNotFound className="min-h-svh p-6" />
        </main>
    );
}

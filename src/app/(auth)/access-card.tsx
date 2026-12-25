import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";

type AccessCardProps = {
    /** The page's `h1` */
    title: string;
    description?: ReactNode;
    children?: ReactNode;
};

/** The card of the sign-in, Invitation and link pages: its title, what the page is about and what the person does there. */
export function AccessCard({ title, description, children }: AccessCardProps) {
    return (
        <Card className="w-full">
            <CardHeader>
                <h1 className="type-title">{title}</h1>
                {description && <CardDescription className="break-words">{description}</CardDescription>}
            </CardHeader>
            {children && <CardContent className="flex flex-col gap-6">{children}</CardContent>}
        </Card>
    );
}

type LinkUnavailableProps = {
    title: string;
    /** What happened and what to do next; never whether the person has an account */
    description: string;
    /** The way to another link, when the page has one */
    children?: ReactNode;
};

/** In the place of what a link opened: the link is not valid, has expired, was used or no longer applies. */
export function LinkUnavailable(props: LinkUnavailableProps) {
    return <AccessCard {...props} />;
}

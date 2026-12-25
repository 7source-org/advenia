import type { ReactNode, Ref } from "react";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";

type AccessCardProps = {
    /** The page's `h1` */
    title: string;
    /** For an `AccessResult`, which moves the focus to the title */
    titleRef?: Ref<HTMLHeadingElement>;
    description?: ReactNode;
    children?: ReactNode;
};

/** The card of the sign-in, Invitation and link pages: its title, what the page is about and what the person does there. */
export function AccessCard({ title, titleRef, description, children }: AccessCardProps) {
    return (
        <Card className="w-full">
            <CardHeader>
                <h1 ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="type-title wrap-anywhere outline-none">
                    {title}
                </h1>
                {description && <CardDescription className="wrap-anywhere">{description}</CardDescription>}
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

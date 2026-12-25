import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { Card, CardHeader, CardTitle } from "./card";

const NAME = "Reminders";

it("a card's title is a heading of the second level, under the page's h1", () => {
    render(
        <Card>
            <CardHeader>
                <CardTitle>{NAME}</CardTitle>
            </CardHeader>
        </Card>,
    );
    expect(screen.getByRole("heading", { level: 2, name: NAME })).toBeInTheDocument();
});

it("a card inside a section takes the level its place asks for, with its id and its ref", () => {
    const title = createRef<HTMLHeadingElement>();
    render(
        <CardTitle render={<h3 />} id="reminders" ref={title}>
            {NAME}
        </CardTitle>,
    );
    const heading = screen.getByRole("heading", { level: 3, name: NAME });
    expect(heading).toHaveAttribute("id", "reminders");
    expect(title.current).toBe(heading);
});

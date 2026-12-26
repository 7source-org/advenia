import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { UserAvatar } from "./user-avatar";

it("keeps initials and photos silent by default when shown beside a visible name", () => {
    const { container } = render(<UserAvatar user={{ name: "Kim Tiago", image: "/avatar.png" }} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(container.querySelector("[data-slot='avatar']")).toHaveAttribute("aria-hidden", "true");
    const fallback = container.querySelector("[data-slot='avatar-fallback']");
    expect(fallback).toHaveAttribute("aria-hidden", "true");
});

it("gives an accessible name to an avatar shown alone, even without a photo", () => {
    const name = "Kim Tiago";
    render(<UserAvatar user={{ name, image: null }} alt={name} />);
    expect(screen.getByRole("img", { name })).toBeVisible();
});

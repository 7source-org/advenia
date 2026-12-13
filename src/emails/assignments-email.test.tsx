// @vitest-environment node
import { render } from "@react-email/components";
import { expect, it } from "vitest";
import { AssignmentsEmail } from "./assignments-email";

it("puts a reminder's way out on a line of its own, below the button", async () => {
    const text = await render(
        <AssignmentsEmail
            lang="en"
            preview="Preview"
            heading="You serve tomorrow"
            intro="Hi."
            items={[]}
            button={{ label: "Open Advenia", url: "https://example.com/open" }}
            stop={{ label: "Stop reminders", url: "https://example.com/stop" }}
            footer="Footer"
        />,
        { plainText: true },
    );
    const lines = text.split("\n").filter(Boolean);
    const button = lines.findIndex((line) => line.includes("Open Advenia"));
    expect(button).toBeGreaterThan(-1);
    expect(lines[button + 1]).toMatch(/^Stop reminders/);
});

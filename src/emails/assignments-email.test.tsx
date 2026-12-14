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

it("ends with the verse, after the note and before the way out, its reference on a line of its own", async () => {
    const element = (
        <AssignmentsEmail
            lang="en"
            preview="Preview"
            heading="You serve tomorrow"
            intro="Hi."
            items={[]}
            button={{ label: "Open Advenia", url: "https://example.com/open" }}
            note="Hours are in the Church's time zone."
            verse={{ text: "A verse.", reference: "Matthew 11:28 (KJV)" }}
            stop={{ label: "Stop reminders", url: "https://example.com/stop" }}
            footer="Footer"
        />
    );
    const lines = (await render(element, { plainText: true })).split("\n").filter(Boolean);
    const note = lines.indexOf("Hours are in the Church's time zone.");

    expect(lines[note - 1]).toContain("Open Advenia");
    expect(lines.slice(note + 1, note + 3)).toEqual(["A verse.", "Matthew 11:28 (KJV)"]);
    expect(lines[note + 3]).toMatch(/^Stop reminders/);
    expect(await render(element)).toContain("<i>A verse.</i>");
});

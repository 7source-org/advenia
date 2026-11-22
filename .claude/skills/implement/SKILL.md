---
name: implement
description: "Implement a piece of work based on a spec or set of tickets."
disable-model-invocation: true
---

Implement the work described by the user in the spec or tickets.

If the user passes a ticket reference, fetch it from the issue tracker and state its title before starting. If the reference is ambiguous, ask. If the plan lives only in this conversation, build from the conversation.

Note the commit you start from (`git rev-parse HEAD`): it is the fixed point for the review.

Build each layer the way this repo does: the path-scoped rules in `.claude/rules/` load as you touch each area, and the `users` feature is the reference implementation to copy from.

Call the Skill tool with "tdd" where possible, at pre-agreed seams. The seam for business rules is the feature's service; write the end-to-end tests (UI and API) once the behaviour works, never first.

Run typechecking regularly, single test files regularly, and the full gates once at the end: `npm run check` and `npm run test:e2e`.

Commit your work to the current branch. Then call the Skill tool with "code-review", with the starting commit as the fixed point, and commit the fixes you make for its findings.

Finally, update the ticket the way the issue tracker doc says work is closed: tick the acceptance criteria the work satisfies and mark it done.

# Security policy

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub:
**Security → Report a vulnerability** on this repository
([private vulnerability reporting](https://docs.github.com/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).

Include what is affected, how to reproduce it and the impact you expect. You'll get an answer within a few days; once
a fix is released, the advisory is published with credit to you (unless you prefer otherwise).

## Supported versions

Only the latest version on `main` receives fixes. Apps built from the project own their copy of the code: watch
the advisories of this repository and apply the fixes to your app.

## What the project already does

The security baseline (headers and CSP, rate limiting, API key scopes, SSRF protection for webhooks, secrets only in
environment variables, and more) is listed in the [README](README.md) and its rules in
[`.claude/rules/server.md`](.claude/rules/server.md).

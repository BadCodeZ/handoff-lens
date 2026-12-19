# Handoff Lens — Privacy Policy

Last updated: 2026-12-19

Handoff Lens is a Forge app for Jira Cloud. It is designed to store
nothing.

## Data the app accesses

When you open the Handoff Lens panel or invoke one of its tools, the
app reads the Jira issue you are viewing (summary, status, assignee,
description, priority, due date, labels, issue links and comments)
through Atlassian Forge APIs, acting as you, the invoking user. It
only ever returns data you already have permission to see in Jira.

## Data the app stores

None. Handoff Lens has no database, no Forge storage, and no external
servers. Issue data is processed in memory to compute the handoff
readiness score and brief, and is discarded when the request ends.

## Data the app writes

The app writes to Jira only when you explicitly ask it to: clicking
"Post handoff brief as comment" (or asking an agent to post the
brief) adds one comment to the issue, clearly labelled as generated
by Handoff Lens. Nothing is written automatically.

## Sharing and third parties

No data is sent to any third party. The app declares no external
egress. There is no analytics, tracking, advertising, or sale of
data.

## Contact

Questions about this policy: https://github.com/BadCodeZ

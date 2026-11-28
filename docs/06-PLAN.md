# 06 · Plan

## Working agreements

- **Free stays free**: no dependency that needs an account, a key or a paid tier.
- **Private by construction**: nothing user-written leaves a device unencrypted, and there are no third-party requests at runtime.
- **Calm by default**: any new notification, badge or color needs a reason in writing.
- **Tests travel with rules**: every scheduling, parsing or privacy rule gets a unit test.

## Ideas for later (none started)

1. **Stores**: per-store aisle order learned from the order things are ticked off.
2. **Mornings**: optional daily summary composed on-device; month calendar.
3. **Hebrew**: full Hebrew interface with mirrored layout (content is already bilingual).
4. **Bring your stuff**: import from Microsoft To Do (retiring June 2027), Todoist and Apple Reminders; Android share target.
5. **Relay compaction**: encrypted snapshots so new devices bootstrap in one request.
6. **Later**: meal plan → groceries, household info card, shared expenses, native shell for widgets.

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| iOS changes web-app behaviour (it did in iOS 26) | Pure web standards only; no private APIs; haptics are progressive enhancement. |
| Free-plan limits change | Usage is ~1–3% of today's limits. The relay is ~600 lines and portable to any Durable-Object-like host (or a $0 Fly/Deno alternative). |
| A device is lost | Data lives on every device plus the encrypted relay. Pair a new device from any remaining one. Export/import JSON anytime. |
| Both devices lost and no export | The relay alone can't help (by design, it can't decrypt). Mitigation: a recovery code (Settings), and Settings says when the last backup was. |

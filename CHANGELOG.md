# Changelog

## 1.0.1

- Updated the repository, homepage, and issue links to the new GitHub project.
- No functional changes.

## 1.0.0

- First public release.
- Windows toast notifications for Claude Code `Stop`, `PermissionRequest`, `Elicitation`, and `Notification` hooks.
- Installs four hooks into the project-local `.claude/settings.local.json`; the global Claude settings are never modified.
- Works in local VS Code windows and over Remote-SSH; the extension stays on the Windows side.
- English and Simplified Chinese UI, following VS Code's display language.
- Permission/follow-up deduplication, configurable cooldown, and optional sound.
- Event-log retention (300 events / 7 days / 2 MB) and a manual clear command.
- No network access, no telemetry, and zero runtime dependencies.

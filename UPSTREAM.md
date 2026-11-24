# Sandymount TediCross fork

This repository is a fork of [TediCross/TediCross](https://github.com/TediCross/TediCross)
with Sandymount-specific bridge changes.

- Base upstream commit: `45086f5` (`dev`)
- Working branch: `dev-sandy`

## Local changes

- Temporary avatar emoji support for Telegram-to-Discord messages.
- Discord webhook logging for INFO, WARN and ERR messages.
- Telegram HTTP proxy support and a shared fetch dispatcher.
- More robust Telegram startup with timeouts and explicit failure handling.
- Native reply resolution fix.
- Sender display-name resolution for Discord members.
- `t.me` avatar fallback when the Bot API does not return a profile photo.

## Updating from upstream

If the `upstream` remote is not configured yet:

```bash
git remote add upstream https://github.com/TediCross/TediCross.git
```

Then merge upstream changes:

```bash
git fetch upstream
git switch dev-sandy
git merge upstream/dev
```

Resolve conflicts, test the bridge, and push `dev-sandy` to `origin`.

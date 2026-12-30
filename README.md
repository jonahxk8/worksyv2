# Token Manager

Dashboard for editing Discord user tokens one at a time: username, display name, avatar, and optionally password. Sequential queue with rate-limit spacing. Live gateway layer for invites, voice, and reactions.

## Deploy on Railway

1. Push this folder to a GitHub repo (keep it private — tokens are in `seed/accounts.json`).
2. Railway → New Project → Deploy from GitHub repo.
3. On the service: **Variables** → add `DASHBOARD_PASSWORD` (required) and optionally `TWOCAPTCHA_KEY`.
4. **Volumes** → New Volume → mount path `/data`. Without this, everything resets on redeploy.
5. **Settings → Networking** → Generate Domain.
6. Open the domain and enter the password.

Railway builds the Dockerfile automatically; `railway.json` pins it.

## Accounts

`seed/accounts.json` loads automatically on first boot. Once `/data/accounts.json` exists the seed is ignored, so redeploys never duplicate. Delete that file from the volume to re-seed. Import still works for adding more.

## Profile editing

- **Import** parses `email:password:token` lines, dedupes on token.
- Tick accounts and hit **Start queue** to walk them one by one. **Apply & next** saves and advances.
- **Refresh all** pulls current username/display/avatar per account.

## Live features

Accounts must be **online** (green dot) before invites, voice, or reactions work.

- **Join server** — paste a `discord.gg/...` invite in the editor, hit Join server.
- **Join VC** — paste guild id + voice channel id, hit Join VC. Accounts join self-muted. Leave VC disconnects.
- **React** — paste a message link, set an emoji, hit React.
- **Reaction rules** — auto-react: channel id, optional target user ids (blank = anyone), emoji, delay. Every online account reacts when a matching message lands.

## Notes

- Usernames: lowercase, 2–32, `a-z 0-9 . _`. Two changes per hour per account; 429s auto-retry.
- Avatars are squared and resized to 256px in the browser; GIFs under 900 KB stay animated.
- Changing a password **invalidates that token**. The row flips to `re-login`; paste a fresh token to continue.
- Set `TWOCAPTCHA_KEY` (2captcha.com) or username/avatar changes will fail with `captcha required`.
- `MAX_ONLINE` caps simultaneous sessions (default 25). Each online account costs roughly 40–80 MB; voice costs more. Keep under ~8 on 512 MB.
- `RESUME_ON_BOOT=false` keeps everything offline after a restart.

## Endpoints

`GET /api/health` · `POST /api/auth` · `GET /api/accounts` · `POST /api/accounts/import` · `POST /api/accounts/:id/refresh` · `POST /api/accounts/refresh-all` · `POST /api/accounts/:id/apply` · `POST /api/accounts/:id/token` · `DELETE /api/accounts/:id` · `POST /api/live/bulk` · `POST /api/live/:id/connect` · `POST /api/live/:id/disconnect` · `POST /api/live/:id/join` · `POST /api/live/:id/voice` · `POST /api/live/:id/voice/leave` · `POST /api/live/:id/react` · `GET/POST /api/rules` · `PATCH/DELETE /api/rules/:id`
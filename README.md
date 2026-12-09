# rufree

A small group-availability scheduler. Make an event, share a link, and everyone paints the times they're free. Built to work well on phones.

- No accounts. Each name is locked to the device that first used it, using a random secret that's stored in the browser. The server keeps only a hash of it. People can move to another device with their personal "Edit on another device" link.
- The person who creates an event gets a private admin link (`/e/<id>#admin=<key>`). It lets them see who is free in each slot (hover on desktop, tap on phone), remove someone's answers (which also frees their name), rename the event, or delete it.
- Invitees see their own grid and a shaded group grid without names.

## Run locally

Needs Node 22.13+. There are no dependencies.

```sh
node server.js          # http://localhost:8080
```

Data is stored in `./data/rufree.db` (SQLite). Set `DATA_DIR` to change where.

## Deploy on Sliplane

1. Create a service from this repo. Sliplane builds the `Dockerfile` automatically.
2. Use port **8080**.
3. Add a volume mounted at **`/data`**. Without it, events are lost on every redeploy.
4. Optional: set the health check path to `/healthz`.
5. Add your custom domain.

## API (for reference)

| Method | Path | Notes |
|---|---|---|
| POST | `/api/events` | `{title, kind: "dates"\|"days", days, start, end, slot}` → `{id, adminKey}` |
| GET | `/api/events/:id` | counts per slot; names too with `X-Admin-Key` |
| PATCH / DELETE | `/api/events/:id` | admin: rename / delete |
| POST | `/api/events/:id/join` | `{name}` → `{token}`, or `{token}` to reconnect |
| PUT | `/api/events/:id/me` | `{token, slots}` |
| DELETE | `/api/events/:id/people/:pid` | admin: remove answers and free the name |

Times are minutes from midnight. Slots are numbered `dayIndex * slotsPerDay + slotIndex`.

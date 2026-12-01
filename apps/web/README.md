# SafeTrack web

Two apps in one bundle, built with React 19, Vite and Tailwind CSS 4, with MapLibre GL maps:

- **Responder dashboard** (`/login`, `/dashboard`, `/dashboard/incidents/:id`): live SOS queue with an alarm, the
  incident room, and the Acknowledge → En route → Resolve workflow.
- **Guardian live page** (`/t/:token`): the public page guardians open from the Telegram alert. No login.

```bash
npm run dev          # from the repository root; the dashboard runs on http://localhost:5173
npm test --prefix apps/web
npm run build --prefix apps/web
```

In development Vite proxies `/api` and `/socket.io` to the API on port 3000. In production the API serves the built
files from the same origin.

| Path | What lives there |
|---|---|
| `src/pages` | One component per route |
| `src/components` | The map (`LiveMap`, loaded lazily), UI kit (`ui/`), shared pieces |
| `src/lib` | API client, auth, socket, alarm, wire types |
| `src/routes.ts` | Lazy route chunks: the login page never downloads the map or socket code |

Design tokens live in `src/index.css`. More: [architecture](../../docs/architecture.md) ·
[benchmarks](../../docs/benchmarks.md)

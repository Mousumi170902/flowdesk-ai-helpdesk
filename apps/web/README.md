# FlowDesk web

The Angular 21 frontend for FlowDesk. It is zoneless and built on signals, with standalone components and Tailwind CSS 4.

```bash
npm install
npm start      # dev server on http://localhost:4200; /api and /socket.io are proxied to localhost:4000
npm test       # unit tests (Vitest through the Angular CLI)
npm run build  # production build in dist/web
```

Start the API first (see [apps/api](../api)).

## Layout

| Folder | What is in it |
| --- | --- |
| `src/app/core` | Auth service and interceptor, API client, realtime socket, notifications, formatting helpers |
| `src/app/layout` | App shell: sidebar, top bar, notification bell |
| `src/app/shared` | Badges, stat tiles, ticket rows, charts |
| `src/app/pages` | Sign-in, role dashboards, tickets (list, new, detail), insights, user admin |

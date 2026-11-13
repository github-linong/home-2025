# Comic studio standalone deploy

## Surfaces

| Surface | Path |
|--|--|
| Personal-site demo | `/demos/comic-studio` |
| Standalone entry | `/comic/` → `/demos/comic-studio?standalone=1` |
| API | `/api/comic` (isolated from `/api/demo/studio`) |
| Data | `apps/api2/data/comic/` (gitignored with other api2 data) |

## Env

- `DASHSCOPE_API_KEY` — required for generation (same Bailian key as studio).
- `PUBLIC_COMIC_API_BASE` — frontend API prefix (default `/api/comic`). Cross-origin comic domain should set the absolute API origin.
- `PUBLIC_COMIC_STANDALONE=1` — hide personal-site sidebar on the demo page.
- `COMIC_LOCAL=1` or `LOCAL_BACKEND=1` — Astro dev proxy `/api/comic` → `http://127.0.0.1:3002`.

## Independent domain (same process)

Nginx example:

```nginx
server {
  server_name comic.example.com;
  location /api/comic/ {
    proxy_pass http://127.0.0.1:3002;
  }
  location / {
    proxy_pass http://127.0.0.1:4321/comic/;
  }
}
```

Build the web app with `PUBLIC_COMIC_API_BASE=https://comic.example.com/api/comic` and `PUBLIC_COMIC_STANDALONE=1` if the HTML is served under that host.

## Boundary

Do not point comic jobs at `data/studio/`. The Bailian test page remains at `/demos/bailian-studio`.

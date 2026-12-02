## [jaday.io](https://jaday.io)

Repository layout:
  - `/tools/bssg` - bespoke static site generator for [jaday.io](https://jaday.io)
  - `/tools/foto` - cli tool for generating `manifest.json` files for [jaday.io/photography](https://jaday.io/photography)
  - `/www` - web content for [jaday.io](https://jaday.io)

Local development:
  - `python tools/serve.py` builds the site into `workdir/www_out`, rebuilds on changes to `/www`, and serves it at http://localhost:4000 with GitHub Pages-like routing. JSON from `data.jaday.io` is proxied, since that origin blocks localhost CORS. To preview manifest edits (e.g. tags) before uploading, put them in `workdir/data-overrides/photos/<collection>/manifest.json`.
  - `./tools/trace.ps1 -Url http://localhost:4000/photography [-Warm]` records a DevTools performance trace with headless Chrome/Edge into `workdir/traces` (open it via DevTools > Performance > Load profile). `-Warm` traces a repeat visit. `python tools/trace_summary.py <trace.json>...` prints FCP/LCP/CLS, requests and bytes.

Photo tags: each `manifest.json` entry may have `"tags": ["sunset", ...]`; [jaday.io/photography#tag/sunset](https://jaday.io/photography#tag/sunset) shows every photo with that tag. `foto` prompts for tags.

`.github/workflows/deploy.yml` triggers on pushes to `main`. This workflow runs `cargo run` in the `/tools/bssg` directory to generate the site from the sources in `/www`. The built site is then pushed to the `gh-pages` branch, where it is deployed by GitHub pages and accessible at [jaday.io](https://jaday.io).

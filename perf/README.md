# Measuring the app

Compares production builds of the app in a real browser, with a host that has a lot of data.

1. In `runelink-core`, run `make perf-serve`. It prints the host's address.
2. Build the versions to compare, each to its own directory: `pnpm vite build --outDir /tmp/base`. With `--minify false`, the components that rendered the most have readable names, but bundle sizes are only meaningful without it.
3. Run `node perf/run.mjs <host> /tmp/base /tmp/head`, and open the address it prints. Keep the page visible, since browsers slow down hidden ones. The page uses the app by itself, three times per build, and the comparison is printed at the end.

For each step, it reports the median of:

- **ms:** how long until its result showed.
- **Blocked ms:** how long tasks over 50 ms kept the page from responding.
- **Commits** and **renders:** how often React updated the page, and how many components it rendered for that. Unlike times, these barely vary between runs, so compare them first.
- **Requests:** what the app sent over its WebSocket.

The app has no code for this: `run.mjs` adds [`probe.js`](probe.js) to the page it serves.

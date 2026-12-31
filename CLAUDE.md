# fireworks

A fireworks display in a web browser, the same on every screen that shows it. Plain JavaScript, no build,
no dependencies: the page is `site/index.html` and `site/fireworks.js`, and only `site/` is ever served.

## Layout

- `site/fireworks.js` — everything: the clock-seeded programme, the closed-form motion, drawing, sound,
  and the page's controls. Its header comment says how the screens stay in step.
- `site/index.html` — the page and its styles.
- `service.sh` — installs and switches the systemd user service that serves `site/`.

## Invariants

- **The show is a function of the wall clock and the target time, and of nothing else.** Anything that
  decides what bursts where and when draws from `rngFor(slot, …)`, never from `Math.random`, or the
  screens fall out of step. `Math.random` is fine for what only one screen sees or hears: ember flicker,
  the noise in the synthesized sounds.
- **Motion stays in closed form**, so a tab opened late is in step from its first frame. Nothing
  accumulates between frames: each frame is drawn from scratch, trails included.
- `position` and `velocity` return a shared object. Copy the coordinates out before the next call.

## Deployment

The local AI server runs it as a service, from a clone in `~/Documents/koodit/fireworks`, on port 1231. To
update it, `git pull` there; the server reads the files on each request, so nothing needs restarting.

## CI

CI checks that `site/fireworks.js` parses and that the Markdown's links and tables of contents resolve
(`spiritlevel links`), so a docs-only push can go red: watch it.

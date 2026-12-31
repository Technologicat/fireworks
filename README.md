# Fireworks

A fireworks display in a web browser, the same on every screen that shows it: one page, no build step and no dependencies, served from any static web server.

Open it on two machines and they show the same bursts at the same moment. The show is computed from the wall clock alone, so nothing passes between them. Their clocks only have to agree, and NTP sees to that.

## Running it

The page is the two files in `site/`, and any static web server will do. Python's, once:

```bash
python3 -m http.server 1231 --directory site
```

Then open `http://<host>:1231/`. Click once to start: browsers let a page make sound only after a click.

**As a service**, on a Linux machine with systemd, so that it is there at boot and can be switched on and off
for the occasion:

```bash
./service.sh install      # write the service, enable it at boot and start it
./service.sh disable      # stop it, and leave it stopped at boot
./service.sh enable       # start it, and start it at boot again
./service.sh status       # is it running
./service.sh logs [-f]    # its log (-f keeps following it)
./service.sh uninstall    # stop, disable and remove the service
```

It serves `site/` from the checkout it was installed from, on port 1231 (`FIREWORKS_PORT=8080 ./service.sh
install` for another), to the whole network. A user service runs only while its user is logged in unless
lingering is on, which a headless server wants once: `loginctl enable-linger "$USER"`.

## The show

**Show time**, in the panel at the bottom left, sets when the finale happens: a ten-second countdown, a salvo across the whole sky, then a finale of 45 seconds. The default is 00:00. The time is kept in the address (`?at=21:30`), so screens opened at the same address count down to the same moment.

Keys: **F** fullscreen, **M** sound on and off.

## How it works

- **Time is cut into quarter-second slots.** Each slot's shells come from a random generator seeded by the slot's number, so every screen draws the same ones.
- **Motion is in closed form.** Under gravity and linear drag the equations of motion integrate exactly, so every spark's position is a function of time rather than of the frames before it. A tab opened late, or brought back from the background, is in step from its first frame.
- **Sound is synthesized** with the Web Audio API, and travels at the speed of sound: each boom arrives about a second after its flash, later for the farther bursts, and duller, since air absorbs high frequencies first.

## License

BSD 2-Clause; see [LICENSE.md](LICENSE.md).

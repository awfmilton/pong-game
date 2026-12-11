# Pong

Classic two-player Pong in a single HTML file.

## Play Online

Play it live: **https://awfmilton.github.io/pong-game/**

## Run Locally

Open `index.html` directly in any modern browser. No build step, no dependencies, no server required.

## Tests

The game logic is covered by a headless behaviour test -- it extracts the inline
script from `index.html`, runs it in a `vm` sandbox with a stubbed DOM, and drives it
with synthetic key events (paddle movement and clamping, pause, wall and paddle
reflection, bounce angle, the speed cap, scoring, win and restart, plus a full
auto-played game).

```sh
node test/pong.test.js                             # test the working tree
PONG_HTML=/tmp/live.html node test/pong.test.js    # test a deployed copy
```

No dependencies; requires Node 18+. Runs in well under a second.

## Controls

| Action | Left player | Right player |
| :--- | :--- | :--- |
| Move up | W | ↑ |
| Move down | S | ↓ |

- **Space** — pause / resume
- **Enter** — start / restart

## Rules

- First player to 7 points wins.
- The ball speeds up slightly on every paddle hit (capped).
- The bounce angle depends on where the ball strikes the paddle — hit near the edge for a sharper return.

## License

Proprietary. Copyright (c) 2026 Alexander Milton. All rights reserved. Using, copying or modifying this software requires a commercial licence from [tbay.tk](https://tbay.tk/); see [LICENSE](LICENSE).

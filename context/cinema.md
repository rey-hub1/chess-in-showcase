# Checkmate cinema (3D animation)

Paste a PGN (chess.com format included) or finish a game in the arena, and the app plays a short 3D film of that game that ends on the checkmate.

## Non-negotiables

- **Runs locally.** No network calls, no model/texture downloads. Geometry, textures, audio are all procedural. The only new dependency is `three`.
- **Lazy.** `three` must never enter the arena's initial bundle. `CheckmateCinema` loads through `next/dynamic` with `ssr: false`, mounted only when opened.
- **Deterministic.** Everything on screen is a pure function of timeline time `t`. No accumulated animation state, no `Math.random()` in `lib/cinema` or frame evaluation (use seeded PRNGs). Scrub, replay, and export must give identical pictures.
- **Honest.** A game that ended by resignation or timeout did not end in checkmate. Engine continuation moves are always labelled on screen and on the end card. Never present them as played moves.
- **The arena game survives.** Opening the cinema never touches the arena's `Chess` instance or engine singleton. Mate-line search uses its own worker (`createSideEngine` in `lib/engine.ts`).
- Indonesian UI copy, matching the existing tone. Code comments in Indonesian. Strict TypeScript, two-space indent, double quotes, semicolons.

## Layout

```
lib/cinema/types.ts      contract (FrameState etc.)
lib/cinema/space.ts      board coordinates, PIECE_METRICS, boardWaveHeight
lib/cinema/parse.ts      parsePgn(text) -> ParsedPgn
lib/cinema/game.ts       buildCinemaGame(parsed, mateLine|null) -> CinemaGame
lib/cinema/finish.ts     findMateLine(parsed, {signal, onProgress}) -> MateLine|null
lib/cinema/director.ts   createDirector(game, options) -> Director   (may split into timeline/poses/camera modules)
lib/cinema/examples.ts   EXAMPLE_PGN (Opera Game)
components/cinema/CheckmateCinema.tsx   player: <dialog>, loop, HUD, export
components/cinema/PgnDialog.tsx         paste form
components/cinema/overlay.ts            drawOverlay(ctx, overlay, w, h): 2D film text
components/cinema/audio.ts              WebAudio synth driven by cues
components/cinema/recorder.ts           MediaRecorder export
components/cinema/stage/stage.ts        createStage(): renderer, post stack, applies FrameState
components/cinema/stage/board.ts        board, frame, table
components/cinema/stage/pieces.ts       piece models
components/cinema/stage/knight.ts       sculpted knight
components/cinema/stage/fx.ts           particles, shockwaves, ghosts, beams, cracks, shards
components/cinema/stage/title3d.ts      extruded title letters
```

`lib/cinema` has no three.js imports and runs under Bun/Node for tests.

## World conventions (see `space.ts`)

- 1 unit = 1 square. Board surface is `y = 0`. Files a→h along +x (a = −3.5). Ranks 1→8 along −z (rank 1 = +3.5). White sits at +z facing −z. Table at `TABLE_Y`.
- Piece models: origin at centre of base, +y up, **front faces −z** at identity rotation (knight's muzzle points to −z). Director adds the 180° Y yaw for black.
- Models must match `PIECE_METRICS` (height, base radius, head radius): toppling math depends on it.

## Film structure

Durations are starting points. The director may tune them, but keep the total around 25–45 s for a typical game.

| Segment | About | What happens |
|---|---|---|
| `intro` | 3.5 s | Empty board. Pieces drop in as a diagonal wave with clacks. Crane down from high. Intro card with players/Elo/date. |
| `hyperlapse` | up to 12 s | All plies except the last few, `clamp(11/n, 0.05, 0.38)` s each. Smooth slow orbit, SAN ticker. Captured pieces fly to their side of the table and lie there. |
| `stop-beat` | 3 s | Only when the PGN stops without mate. Freeze on the real final position, cold grade, push in on the loser's king, caption: "`rey7171 menyerah di sini.`" / "`Stockfish meneruskan partai sampai skakmat.`" |
| `continuation` | up to 9 s | Engine plies except the last few, `clamp(9/n, 0.14, 0.5)` s each. Badge `LANJUTAN STOCKFISH` stays visible through to the end of the mate. |
| `buildup` | ~1.2 s/ply | Last up to 4 plies before the mate. Low tracking shots, different azimuths, dust on landing, red pulse on check. |
| `anticipation` | ~2.2 s | Time slows. Desaturate, letterbox in, background pieces dim, heartbeat. Close orbit on the mating piece, slow dolly-zoom. Target square glows gold. King's square pulses red. Audio ends in a beat of near-silence. |
| `strike` | ~1.1 s | Mating piece rises and hangs, then slams along an arc. Ghost trail, whoosh, camera whips with it. Ends at `impactTime`: flash, shockwave, board-wave through all squares, dust + sparks, chroma + bloom spike, shake, boom. Pieces ride the wave. |
| `kingfall` | ~4.6 s | Cut to a low close-up of the mated king. Beam from every checker to the king. Glowing cracks spread across the board from its square and up the king (`heat`). King trembles, tips away from the attacker in slow motion, hits the board, shatters (mini shockwave, embers). |
| `aftermath` | ~5.5 s | Crane up and back to reveal the board. Loser's remaining pieces topple in a wave outward from the king's square, staggered, cascade of clacks. Winner's pieces take a gold rim, mating piece brightest. 3D title `SKAKMAT` drops letter by letter. End card fades in. |
| `hold` | ~2.5 s | Slow drift on the final composition. Film ends without cutting to black. |

`resignation` ending (no mate available or user chose it): last real plies as `buildup`, then `stop-beat` where the king slowly tips over and lies down with no cracks or shatter, a soft dust puff, quiet `aftermath` where other pieces stay standing, 3D title `MENYERAH`. Dignified, not explosive.

Special cases: 2-ply games (empty hyperlapse), 300-ply games (ticker and cues rate-limited), mate by castling, mate by promotion (kind swaps on impact under the flash), mate with capture (victim blown off the board), discovered and double-check mate (`checkerSquares` drive the beams), en passant.

## Motion and look

The reference is the viral 3D chess finisher, not a board viewer: heavy pieces, weight before impact, restraint then violence then quiet. Things to hold to:

- Nothing moves linearly. Pieces lift, lean into travel, land with a settle. Weight comes from anticipation and from a pause right before the hit.
- Hard cuts between hero shots, cut on action. Occlusion-checked camera: pick the azimuth where no piece blocks the subject, using the known position at that ply.
- Portrait viewports must still frame the subject (stage pulls the camera back based on aspect).
- Palette from the app: forest-black void `#0b1410`, board squares cream `#ebecd8` and forest `#2e5740`, brass `#cba368`, danger `#b85040` rising to hot orange-red in HDR. White pieces warm ivory, black pieces ebony with a green cast. Red only ever belongs to the losing king; gold only to the winner.
- Overlay typography uses the app's serif stack (`"Iowan Old Style", "Palatino Linotype", "Book Antiqua", Georgia, serif`) and `"Avenir Next", "Avenir", "Trebuchet MS", sans-serif` for small labels. Film-title letters use Cinzel Bold outlines (subset embedded, SIL OFL).

## Reduced motion

`prefers-reduced-motion: reduce` passes `reducedMotion: true` to the director: no flash, no shake, no chroma, no whip pans, cross-fades instead of cuts where possible, no shatter (king topples only), small board wave. The film still tells the same story.

## Engine continuation

`findMateLine` uses its own worker. The winner plays near full strength, the loser plays weak, several attempts run within a time budget, and the shortest line ending in mate *by the winner* wins. On failure (no mate within budget, stalemate, draw, engine error) the ending falls back to `resignation` and says so. Cached per PGN for the session so replays match.

## Verification

No test framework. Pure logic is checked with Bun scripts; the real flow with `npm run build` and headless Chrome screenshots at chosen `t`. In development the player exposes `window.__cinema` (`duration`, `seek(t)`, `pause()`, `play()`, `frame()`, `stats()`), stripped from production builds.

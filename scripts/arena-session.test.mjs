import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { readArenaSession, writeArenaSession } from "../lib/arena-session.ts";

const preferences = { difficulty: "brutal", orientation: "b", previewEnabled: false };

beforeEach(() => {
  const data = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  } });
});

test("a restored repetition remains a draw and can still be undone", () => {
  const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
  const session = { ...preferences, moves: [...cycle, ...cycle] };
  assert.equal(writeArenaSession(session), true);
  const restored = readArenaSession();
  assert.deepEqual(restored.settings, session);
  assert.ok(restored.game.isThreefoldRepetition());
  restored.game.undo();
  assert.ok(!restored.game.isDraw());
});

test("underpromotion and an outstanding black turn survive a reload", () => {
  const moves = ["a2a4", "h7h5", "a4a5", "h5h4", "a5a6", "h4h3", "a6b7", "h3g2", "b7a8n"];
  writeArenaSession({ ...preferences, moves });
  const { game } = readArenaSession();
  assert.equal(game.get("a8").type, "n");
  assert.equal(game.turn(), "b");
  assert.deepEqual(game.history({ verbose: true }).map((move) => move.lan), moves);
});

test("an illegal saved continuation is not restored as a partial game", () => {
  writeArenaSession({ ...preferences, moves: ["e2e4", "e7e4"] });
  assert.equal(readArenaSession(), null);
});

test("a browser blocking storage does not prevent play", () => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
  assert.equal(readArenaSession(), null);
  assert.equal(writeArenaSession({ ...preferences, moves: [] }), false);
});

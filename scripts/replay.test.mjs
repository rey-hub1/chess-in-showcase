import assert from "node:assert/strict";
import { test } from "node:test";
import { readPgn } from "../lib/cinema/parse.ts";
import { buildScoresheet } from "../lib/cinema/scoresheet.ts";
import { EXAMPLE_PGN } from "../lib/cinema/examples.ts";

function review(pgn) {
  const parsed = readPgn(pgn);
  assert.ok(parsed.ok, parsed.message);
  return { ...parsed, sheet: buildScoresheet(parsed.history) };
}

test("an imported black-to-move position keeps its original move numbers and empty white cell", () => {
  const { sheet, cinema } = review('[SetUp "1"]\n[FEN "7k/8/8/8/8/8/8/K7 b - - 0 37"]\n\n37... Kh7 38. Kb2 *');
  assert.deepEqual(sheet.rows, [{ number: 37, w: null, b: 1 }, { number: 38, w: 2, b: null }]);
  assert.equal(sheet.steps[0].notation, "37... Kh7");
  assert.deepEqual(sheet.moments, []);
  assert.equal(cinema.ok, false);
});

test("the study describes en passant at the captured pawn's square", () => {
  const { sheet } = review("1. e4 a6 2. e5 d5 3. exd6 *");
  assert.equal(sheet.moments.length, 1);
  assert.equal(sheet.moments[0].moment, "En passant");
  assert.match(sheet.moments[0].detail, /e5 ke d6, menangkap pion di d5/);
});

test("an underpromotion by capture retains both details", () => {
  const { sheet } = review('[SetUp "1"]\n[FEN "1r5k/P7/8/8/8/8/8/7K w - - 0 55"]\n\n55. axb8=N *');
  assert.equal(sheet.moments[0].moment, "Promosi");
  assert.match(sheet.steps[0].detail, /menangkap benteng di b8 dan promosi menjadi kuda/);
});

test("the example can be studied or filmed; castling and mate point to the recorded plies", () => {
  const { sheet, cinema } = review(EXAMPLE_PGN);
  assert.ok(cinema.ok);
  assert.equal(sheet.moments.find((s) => s.moment === "Rokade panjang").ply, 23);
  const last = sheet.moments.at(-1);
  assert.equal(last.notation, "17. Rd8#");
  assert.equal(last.moment, "Skakmat");
  assert.equal(last.move.after, cinema.game.finalFen);
});

test("a drawn PGN is reviewable without inventing a checkmate film", () => {
  const { cinema, sheet } = review('[Result "1/2-1/2"]\n\n1. e4 e5 1/2-1/2');
  assert.equal(sheet.steps.length, 2);
  assert.equal(cinema.issue, "draw");
  assert.equal(readPgn('[Variant "Crazyhouse"]\n\n1. e4 *').issue, "variant");
});

// Teks film 2D di atas kanvas WebGL: bilah sinema, kartu pembuka, notasi berjalan,
// keterangan, lencana, dan kartu akhir.
//
// Gambar yang dihasilkan murni bergantung pada (overlay, width, height), jadi ikut
// masuk ke video ekspor tanpa perbedaan. width dan height dalam satuan gambar
// kanvas (CSS px); pemanggil yang mengatur skala dpr lewat ctx.setTransform.

import type {
  OverlayCaption, OverlayEndCard, OverlayIntroCard, OverlayState,
} from "@/lib/cinema/types";

const SERIF = '"Iowan Old Style", "Palatino Linotype", "Book Antiqua", Georgia, serif';
const SANS = '"Avenir Next", "Avenir", "Trebuchet MS", sans-serif';

const INK = "#f6f3e6";
const SOFT = "#d6dbc9";
const BRASS = "#dcbc86";
const BAR = "#050807";

/** Nama lebih panjang dari ini dipotong; PGN bebas berisi apa saja. */
const NAME_LIMIT = 36;

/**
 * Tinggi HUD di CheckmateCinema: satu baris pada layar lebar dan ponsel lanskap,
 * dua baris pada layar sempit tegak. Harus sejalan dengan media query .cinema-* di globals.css.
 */
function hudHeight(width: number, height: number): number {
  return width < 720 && height >= 480 ? 116 : 76;
}

interface Layout {
  width: number;
  height: number;
  /** min(width, height): semua ukuran mengikuti ini. */
  u: number;
  margin: number;
  textWidth: number;
  bar: number;
  /** Batas bawah teks: di atas HUD dan di atas bilah sinema. */
  bottom: number;
  /** Skala CTM; shadowBlur tidak ikut transformasi kanvas. */
  pixel: number;
}

interface Run {
  text: string;
  font: string;
  color: string;
  /** Jarak antarhuruf dalam px. */
  tracking?: number;
}

interface Line {
  runs: Run[];
  size: number;
  /** Jarak dari baris sebelumnya. */
  gap: number;
}

interface Block {
  lines: Line[];
  alpha: number;
  height: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function setTracking(ctx: CanvasRenderingContext2D, tracking: number | undefined) {
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${tracking ?? 0}px`;
}

function measure(ctx: CanvasRenderingContext2D, run: Run): number {
  ctx.font = run.font;
  setTracking(ctx, run.tracking);
  return ctx.measureText(run.text).width;
}

/** Memotong per karakter agar emoji dan huruf gabungan tidak terbelah. */
function chars(text: string): string[] {
  return Array.from(text);
}

function clipName(name: string): string {
  const letters = chars(name.trim());
  return letters.length > NAME_LIMIT ? `${letters.slice(0, NAME_LIMIT - 1).join("")}…` : letters.join("");
}

function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const letters = chars(text);
  while (letters.length > 1) {
    letters.pop();
    const candidate = `${letters.join("").trimEnd()}…`;
    if (ctx.measureText(candidate).width <= maxWidth) return candidate;
  }
  return "…";
}

/** Membungkus per kata; kata yang lebih panjang dari baris dipatahkan per karakter. */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (ctx.measureText(joined).width <= maxWidth) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    while (ctx.measureText(line).width > maxWidth && chars(line).length > 1) {
      const letters = chars(line);
      let cut = letters.length - 1;
      while (cut > 1 && ctx.measureText(letters.slice(0, cut).join("")).width > maxWidth) cut--;
      lines.push(letters.slice(0, cut).join(""));
      line = letters.slice(cut).join("");
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(ctx, `${kept[maxLines - 1]} ${lines[maxLines]}`, maxWidth);
  return kept;
}

function wrappedLines(
  ctx: CanvasRenderingContext2D, text: string, style: Omit<Run, "text">, size: number,
  gap: number, leading: number, maxWidth: number, maxLines: number,
): Line[] {
  ctx.font = style.font;
  setTracking(ctx, style.tracking);
  return wrap(ctx, text, maxWidth, maxLines).map((value, index) => ({
    runs: [{ ...style, text: value }],
    size,
    gap: index === 0 ? gap : size * leading,
  }));
}

function finishBlock(lines: Line[], alpha: number): Block {
  const height = lines.reduce((total, line, index) => total + (index === 0 ? line.size : line.gap + line.size * 0.22), 0);
  return { lines, alpha, height };
}

function playerRuns(name: string, elo: string | null, nameFont: string, eloFont: string): Run[] {
  const runs: Run[] = [{ text: name, font: nameFont, color: INK }];
  if (elo) runs.push({ text: `  ${elo}`, font: eloFont, color: BRASS });
  return runs;
}

function introBlock(ctx: CanvasRenderingContext2D, card: OverlayIntroCard, layout: Layout): Block {
  const { u, textWidth } = layout;
  const nameSize = clamp(u * 0.056, 22, 62);
  const eloSize = clamp(nameSize * 0.42, 11, 24);
  const metaSize = clamp(u * 0.0175, 12, 19);
  const nameFont = `400 ${nameSize}px ${SERIF}`;
  const eloFont = `500 ${eloSize}px ${SANS}`;
  const versus: Run = { text: "   melawan   ", font: `italic 400 ${nameSize * 0.56}px ${SERIF}`, color: SOFT };
  const white = playerRuns(clipName(card.white), card.whiteElo, nameFont, eloFont);
  const black = playerRuns(clipName(card.black), card.blackElo, nameFont, eloFont);

  const lines: Line[] = [];
  const row = [...white, versus, ...black];
  if (row.reduce((total, run) => total + measure(ctx, run), 0) <= textWidth) {
    lines.push({ runs: row, size: nameSize, gap: 0 });
  } else {
    // Layar sempit atau nama panjang: bertumpuk, nama boleh dua baris.
    const addPlayer = (name: string, elo: string | null, gap: number) => {
      const eloWidth = elo ? measure(ctx, { text: `  ${elo}`, font: eloFont, color: BRASS }) : 0;
      const wrapped = wrappedLines(ctx, clipName(name), { font: nameFont, color: INK }, nameSize, gap, 1.16, textWidth - eloWidth, 2);
      const last = wrapped[wrapped.length - 1];
      if (elo && last) last.runs.push({ text: `  ${elo}`, font: eloFont, color: BRASS });
      lines.push(...wrapped);
    };
    addPlayer(card.white, card.whiteElo, 0);
    lines.push({ runs: [{ text: "melawan", font: versus.font, color: SOFT }], size: nameSize * 0.56, gap: nameSize * 0.72 });
    addPlayer(card.black, card.blackElo, nameSize * 0.92);
  }
  if (card.meta) {
    lines.push(...wrappedLines(ctx, card.meta, { font: `500 ${metaSize}px ${SANS}`, color: SOFT, tracking: metaSize * 0.04 }, metaSize, nameSize * 0.72, 1.4, textWidth, 2));
  }
  return finishBlock(lines, card.alpha);
}

function captionBlock(ctx: CanvasRenderingContext2D, caption: OverlayCaption, layout: Layout): Block {
  const { u, textWidth } = layout;
  const titleSize = clamp(u * 0.05, 22, 56);
  const detailSize = clamp(u * 0.0225, 13, 24);
  const lines = wrappedLines(ctx, caption.title, { font: `400 ${titleSize}px ${SERIF}`, color: INK }, titleSize, 0, 1.18, textWidth, 2);
  if (caption.detail) {
    lines.push(...wrappedLines(ctx, caption.detail, { font: `500 ${detailSize}px ${SANS}`, color: SOFT }, detailSize, titleSize * 0.74, 1.42, textWidth, 3));
  }
  return finishBlock(lines, caption.alpha);
}

function endBlock(ctx: CanvasRenderingContext2D, end: OverlayEndCard, layout: Layout): Block {
  const { u, textWidth } = layout;
  const headlineSize = clamp(u * 0.052, 24, 60);
  const detailSize = clamp(u * 0.0235, 13, 25);
  const noteSize = clamp(u * 0.0195, 12, 21);
  const lines = wrappedLines(ctx, clipName(end.headline), { font: `400 ${headlineSize}px ${SERIF}`, color: INK }, headlineSize, 0, 1.16, textWidth, 2);
  lines.push(...wrappedLines(ctx, end.detail, { font: `600 ${detailSize}px ${SANS}`, color: BRASS }, detailSize, headlineSize * 0.68, 1.4, textWidth, 2));
  if (end.note) {
    lines.push(...wrappedLines(ctx, end.note, { font: `italic 400 ${noteSize}px ${SERIF}`, color: SOFT }, noteSize, detailSize * 1.32, 1.42, Math.min(textWidth, u * 1.15), 3));
  }
  return finishBlock(lines, end.alpha);
}

function setShadow(ctx: CanvasRenderingContext2D, layout: Layout) {
  ctx.shadowColor = "rgba(2, 6, 4, 0.82)";
  ctx.shadowBlur = clamp(layout.u * 0.018, 6, 22) * layout.pixel;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = clamp(layout.u * 0.002, 1, 3) * layout.pixel;
}

function drawLine(ctx: CanvasRenderingContext2D, line: Line, centerX: number, baseline: number) {
  const widths = line.runs.map((run) => measure(ctx, run));
  let x = centerX - widths.reduce((total, value) => total + value, 0) / 2;
  line.runs.forEach((run, index) => {
    ctx.font = run.font;
    setTracking(ctx, run.tracking);
    ctx.fillStyle = run.color;
    ctx.fillText(run.text, x, baseline);
    x += widths[index];
  });
}

function drawBlock(ctx: CanvasRenderingContext2D, block: Block, layout: Layout, top: number) {
  if (block.alpha <= 0.002) return;
  ctx.globalAlpha = clamp(block.alpha, 0, 1);
  // Naik sedikit saat muncul; dihitung dari alpha sehingga tetap murni.
  let baseline = top + (1 - clamp(block.alpha, 0, 1)) * layout.u * 0.012;
  block.lines.forEach((line, index) => {
    baseline += index === 0 ? line.size : line.gap + line.size * 0.22;
    drawLine(ctx, line, layout.width / 2, baseline);
  });
  ctx.globalAlpha = 1;
}

/** Tirai gelap lembut dari bawah supaya teks terbaca di atas kotak papan yang terang. */
function drawScrim(ctx: CanvasRenderingContext2D, layout: Layout, top: number, alpha: number) {
  if (alpha <= 0.002) return;
  const { width, height } = layout;
  const start = clamp(top, 0, height);
  const gradient = ctx.createLinearGradient(0, start, 0, height);
  gradient.addColorStop(0, "rgba(5, 9, 7, 0)");
  gradient.addColorStop(0.42, `rgba(5, 9, 7, ${0.52 * alpha})`);
  gradient.addColorStop(1, `rgba(5, 9, 7, ${0.8 * alpha})`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, start, width, height - start);
}

function drawBadge(ctx: CanvasRenderingContext2D, badge: { alpha: number; text: string }, layout: Layout) {
  if (badge.alpha <= 0.002) return;
  const { u, margin } = layout;
  const size = clamp(u * 0.0145, 10, 15);
  const padX = size * 1.05;
  const pillHeight = Math.max(size * 2.3, 24);
  const run: Run = { text: badge.text, font: `600 ${size}px ${SANS}`, color: BRASS, tracking: size * 0.14 };
  ctx.font = run.font;
  setTracking(ctx, run.tracking);
  const label = ellipsize(ctx, badge.text, layout.width - margin * 2 - padX * 2 - 60);
  const textWidth = ctx.measureText(label).width;
  const pillWidth = textWidth + padX * 2;
  ctx.globalAlpha = clamp(badge.alpha, 0, 1);
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(margin, margin, pillWidth, pillHeight, pillHeight / 2);
  else ctx.rect(margin, margin, pillWidth, pillHeight);
  ctx.fillStyle = "rgba(11, 20, 16, 0.78)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(203, 163, 104, 0.72)";
  ctx.stroke();
  setShadow(ctx, layout);
  ctx.textBaseline = "middle";
  ctx.fillStyle = run.color;
  ctx.fillText(label, margin + padX, margin + pillHeight / 2 + size * 0.05);
  ctx.textBaseline = "alphabetic";
  ctx.shadowColor = "transparent";
  ctx.globalAlpha = 1;
}

function drawTicker(ctx: CanvasRenderingContext2D, ticker: { alpha: number; text: string }, layout: Layout, bottom: number) {
  if (ticker.alpha <= 0.002) return;
  const size = clamp(layout.u * 0.03, 16, 32);
  ctx.globalAlpha = clamp(ticker.alpha, 0, 1);
  ctx.font = `400 ${size}px ${SERIF}`;
  setTracking(ctx, 0);
  ctx.fillStyle = INK;
  ctx.fillText(ellipsize(ctx, ticker.text, layout.textWidth), layout.margin, bottom);
  ctx.globalAlpha = 1;
}

const lastDrawn = new WeakMap<CanvasRenderingContext2D, string>();

/** Lupakan gambar terakhir, wajib setelah ukuran kanvas diubah (kanvas ikut terhapus). */
export function resetOverlay(ctx: CanvasRenderingContext2D) {
  lastDrawn.delete(ctx);
}

/** Menghapus lalu menggambar seluruh teks film. Dilewati bila masukannya sama dengan frame sebelumnya. */
export function drawOverlay(ctx: CanvasRenderingContext2D, overlay: OverlayState, width: number, height: number): void {
  const key = `${width}x${height}:${JSON.stringify(overlay)}`;
  if (lastDrawn.get(ctx) === key) return;
  lastDrawn.set(ctx, key);

  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.globalAlpha = 1;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  const u = Math.min(width, height);
  const margin = clamp(u * 0.045, 16, 72);
  const bar = clamp(overlay.letterbox, 0, 1) * height * (height < 480 ? 0.1 : 0.12);
  const layout: Layout = {
    width,
    height,
    u,
    margin,
    textWidth: Math.max(80, width - margin * 2),
    bar,
    bottom: height - Math.max(hudHeight(width, height), bar) - clamp(u * 0.02, 10, 22),
    pixel: Math.abs(ctx.getTransform().a) || 1,
  };

  // Blok ditumpuk dari bawah: tidak akan saling menimpa dan selalu di atas HUD.
  // Kartu akhir tetap di sepertiga bawah sehingga judul 3D di atasnya tidak tertutup.
  const blocks: Block[] = [];
  if (overlay.end) blocks.push(endBlock(ctx, overlay.end, layout));
  if (overlay.caption) blocks.push(captionBlock(ctx, overlay.caption, layout));
  if (overlay.intro) blocks.push(introBlock(ctx, overlay.intro, layout));
  const blockGap = clamp(u * 0.03, 12, 34);
  let cursor = layout.bottom;
  const tops = blocks.map((block) => {
    const top = cursor - block.height;
    cursor = top - blockGap;
    return top;
  });

  const tickerSize = clamp(u * 0.03, 16, 32);
  const tickerAlpha = overlay.ticker?.alpha ?? 0;
  const blockAlpha = blocks.reduce((max, block) => Math.max(max, clamp(block.alpha, 0, 1)), 0);
  const scrimTop = blocks.length
    ? Math.min(...tops) - height * 0.09
    : layout.bottom - tickerSize - height * 0.1;
  drawScrim(ctx, layout, scrimTop, Math.max(blockAlpha, clamp(tickerAlpha, 0, 1) * 0.5));

  if (bar > 0.25) {
    ctx.fillStyle = BAR;
    ctx.fillRect(0, 0, width, bar);
    ctx.fillRect(0, height - bar, width, bar);
  }

  setShadow(ctx, layout);
  blocks.forEach((block, index) => drawBlock(ctx, block, layout, tops[index]));
  if (overlay.ticker) drawTicker(ctx, overlay.ticker, layout, cursor);
  ctx.shadowColor = "transparent";
  if (overlay.badge) drawBadge(ctx, overlay.badge, layout);

  ctx.restore();
}

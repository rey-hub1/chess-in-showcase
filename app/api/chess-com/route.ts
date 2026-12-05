const HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; chess.in game viewer)", Accept: "application/json" };

export async function GET(request: Request) {
  const input = new URL(request.url).searchParams.get("url") ?? "";
  let url: URL;
  try { url = new URL(input); } catch { return Response.json({ error: "Masukkan link pertandingan Chess.com yang valid." }, { status: 400 }); }
  const match = /^\/(?:game\/(live|daily)|(?:live|daily))\/(\d+)\/?$/.exec(url.pathname);
  const type = match?.[1] ?? (/^\/daily\//.test(url.pathname) ? "daily" : "live");
  if (url.protocol !== "https:" || !["chess.com", "www.chess.com"].includes(url.hostname) || !match || match[2].length > 20 || url.username || url.password || url.port) {
    return Response.json({ error: "Gunakan link game live atau daily dari Chess.com." }, { status: 400 });
  }
  const id = match[2];
  try {
    const options: RequestInit = { headers: HEADERS, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) };
    const details = await fetch(`https://www.chess.com/callback/${type}/game/${id}`, options);
    if (!details.ok) throw new Error("upstream");
    const data = await details.json();
    const username = data?.game?.pgnHeaders?.White;
    const endTime = data?.game?.endTime;
    if (!data?.game?.isFinished || typeof username !== "string" || !/^[a-zA-Z0-9_-]{1,50}$/.test(username) || !Number.isFinite(endTime)) {
      return Response.json({ error: "Partai belum selesai atau tidak tersedia untuk publik. Coba tempel PGN secara langsung." }, { status: 404 });
    }
    const date = new Date(endTime * 1000);
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    if (!Number.isFinite(year) || year < 2000 || year > 2100) throw new Error("date");
    const archive = await fetch(`https://api.chess.com/pub/player/${username.toLowerCase()}/games/${year}/${month}`, options);
    if (!archive.ok) throw new Error("upstream");
    const body = await archive.json();
    const game = Array.isArray(body.games) ? body.games.find((item: { url?: string; pgn?: string }) => {
      try { const gameUrl = new URL(item.url ?? ""); return gameUrl.hostname === "www.chess.com" && gameUrl.pathname.replace(/\/$/, "") === `/game/${type}/${id}`; } catch { return false; }
    }) : null;
    if (!game || typeof game.pgn !== "string") return Response.json({ error: "Partai tidak ditemukan di arsip publik Chess.com. Coba tempel PGN secara langsung." }, { status: 404 });
    return Response.json({ pgn: game.pgn });
  } catch {
    return Response.json({ error: "Chess.com tidak dapat dihubungi atau membatasi akses. Coba lagi, atau tempel PGN secara langsung." }, { status: 502 });
  }
}

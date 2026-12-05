import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "chess.in — Temukan langkah terbaikmu",
  description:
    "Arena catur privat melawan Stockfish. Intip balasan engine sebelum kamu melangkah — seluruh permainan berjalan lokal di browser.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}

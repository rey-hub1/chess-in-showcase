const paths = {
  first: "M5 5v14m12-13-6 6 6 6",
  prev: "m15 5-7 7 7 7",
  next: "m9 5 7 7-7 7",
  last: "M19 5v14M7 6l6 6-6 6",
  expand: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  collapse: "M9 4v5H4m11-5v5h5m0 6h-5v5m-6 0v-5H4",
  board: "M3 3h18v18H3zM12 3v18M3 12h18M4 4h7v7H4zm9 9h7v7h-7z",
  book: "M12 6C9 4 5 4 2.5 5v14c3-1 6.5-1 9.5 1 3-2 6.5-2 9.5-1V5C19 4 15 4 12 6Zm0 0v14",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3.5 2",
  tune: "M3 7h7m4 0h7M3 17h11m4 0h3M10 4v6m6 4v6",
  arrow: "M7 17 17 7M7 7h10v10",
  back: "M9 10H4V5M4 10a8 8 0 1 1 1 9",
  flip: "M4 7h15l-4-4M20 17H5l4 4M20 7l-4 4M4 17l4-4",
  plus: "M12 5v14M5 12h14",
  download: "M12 3v12m-5-5 5 5 5-5M5 16v4h14v-4",
  close: "m6 6 12 12M6 18 18 6",
  spark: "m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3Z",
  shield: "m12 3 8 3v6c0 4-4 7-8 9-4-2-8-5-8-9V6l8-3Zm-4 9 3 3 5-6",
  bot: "M12 3v3M9 3h6M5 8h14v12H5V8ZM8 12h1m6 0h1M9 16h6M2 11v6m20-6v6",
  user: "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2",
  play: "M8 5v14l11-7L8 5Z",
  pause: "M8 5v14M16 5v14",
  volume: "M4 9v6h4l5 4V5L8 9H4ZM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12",
  mute: "M4 9v6h4l5 4V5L8 9H4ZM17 9.5l5 5m0-5-5 5",
  replay: "M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4",
  film: "M4 5h16v14H4V5ZM8 5v14M16 5v14M4 9.5h4M4 14.5h4M16 9.5h4M16 14.5h4",
  upload: "M12 15V4m-5 5 5-5 5 5M5 16v4h14v-4",
  record: "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z",
} as const;

export function Icon({ name, size = 20 }: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

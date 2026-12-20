const PATHS = {
  copy: "M9 9h11v11H9zM5 15V4h11",
  check: "M9 9h11v11H9zM5 15V4h11M12 14.5l2 2 3.5-4",
  cross: "M9 9h11v11H9zM5 15V4h11M12.5 12.5l4 4M16.5 12.5l-4 4",
  link: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  done: "M4 12.5l5 5L20 6.5",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  dots: "M4.5 12a.8 .8 0 1 0 1.6 0a.8 .8 0 1 0-1.6 0M11.2 12a.8 .8 0 1 0 1.6 0a.8 .8 0 1 0-1.6 0M17.9 12a.8 .8 0 1 0 1.6 0a.8 .8 0 1 0-1.6 0",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  send: "M4 4l17 8-17 8 3-8zM7 12h13",
  spark: "M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z",
  history: "M4 12a8 8 0 1 0 3-6.2M4 4v4h4M12 8v4l3 2",
  pencil: "M4 20l1-4L16 5l3 3L8 19z",
  map: "M9 4L3 6.5V20l6-2.5 6 2.5 6-2.5V4l-6 2.5zM9 4v13.5M15 6.5V20",
  calendar: "M4 6h16v14H4zM4 11h16M8 3v5M16 3v5",
  settings: "M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5v5M8 14.5v5",
};
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 14, filled = false }: { name: IconName; size?: number; filled?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

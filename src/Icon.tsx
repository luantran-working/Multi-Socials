import type { MouseEvent } from "react";

const PATHS = {
  back: "M15 5l-7 7 7 7",
  forward: "M9 5l7 7-7 7",
  down: "M6 9l6 6 6-6",
  check: "M5 12.5l4.5 4.5L19 7.5",
  reload: "M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4",
  home: "M4 11l8-7 8 7M6 9.5V20h12V9.5",
  close: "M6 6l12 12M18 6L6 18",
  edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  sound: "M4 9.5v5h3.5L12 18V6L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11",
  muted: "M4 9.5v5h3.5L12 18V6L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5",
  plus: "M12 5v14M5 12h14",
  settings:
    "M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM8 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  sidebar: "M4 5h16v14H4zM9.5 5v14",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.2a2.800 2.800 0 1 1 0 5.600 2.800 2.800 0 0 1 0-5.600z",
  hide: "M4 4l16 16M9.500 6c.8-.3 1.600-.5 2.500-.5 6 0 9.500 6.500 9.500 6.500s-1 1.800-2.900 3.500M6 8c-2.200 1.700-3.500 4-3.500 4S6 18.500 12 18.500c1.400 0 2.700-.4 3.800-.9",
  user: "M12 4.500a3.700 3.700 0 1 1 0 7.400 3.700 3.700 0 0 1 0-7.400zM4.500 20c.8-3.500 3.700-5.500 7.500-5.500s6.700 2 7.500 5.500",
  bell: "M6 16.500V11a6 6 0 0 1 12 0v5.500l1.500 1.500h-15zM10 20.500h4",
  shield: "M12 3.500l7.500 3v5c0 4.500-3 7.800-7.500 9-4.500-1.200-7.500-4.500-7.500-9v-5z",
  archive: "M4 5h16v4H4zM5.500 9v10h13V9M10 13h4",
  download: "M12 4v11M7.500 10.500L12 15l4.500-4.500M5 19.500h14",
  reply: "M4 5h16v11H10l-4 4v-4H4zM8 9h8M8 12h5",
  people: "M9.500 5a3.200 3.200 0 1 1 0 6.400 3.200 3.200 0 0 1 0-6.400zM3.500 19c.6-3 2.900-4.700 6-4.700s5.400 1.700 6 4.700M16 5.400a3 3 0 0 1 0 5.600M17.500 14.600c1.700.7 2.700 2.200 3 4.400",
  clock: "M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM12 7.500V12l3 2",
  layers: "M12 4l8.500 4.500L12 13 3.500 8.500zM4 13l8 4.200 8-4.200",
  pin: "M9 4h6l-.700 5.500 3.200 3v1.500h-11v-1.500l3.200-3zM12 14v6",
  more: "M5 11.200a.800.800 0 1 0 0 1.600.800.800 0 0 0 0-1.600zM12 11.200a.800.800 0 1 0 0 1.600.800.800 0 0 0 0-1.600zM19 11.200a.800.800 0 1 0 0 1.600.800.800 0 0 0 0-1.600z",
  copy: "M9 9h11v11H9zM15 9V4H4v11h5",
  quiet: "M19 14.5A7.5 7.5 0 0 1 9.5 5 7.5 7.5 0 1 0 19 14.5z",
  power: "M12 4v8M7.5 6.8a7 7 0 1 0 9 0",
  look: "M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 0 1 0 16",
  grid1: "M4 5h16v14H4z",
  grid2: "M4 5h16v14H4zM12 5v14",
  grid4: "M4 5h16v14H4zM12 5v14M4 12h16",
  grid6: "M4 5h16v14H4zM9.300 5v14M14.700 5v14M4 12h16",
  grid9: "M4 5h16v14H4zM9.300 5v14M14.700 5v14M4 9.700h16M4 14.300h16",
  calendar: "M4 6.5h16v13H4zM4 10.5h16M8.5 4v4M15.5 4v4",
  search: "M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM16 16l4 4",
  alert: "M12 4L3.5 19h17zM12 10v4M12 16.5h.01",
  info: "M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM12 11v5M12 8h.01",
  trash: "M5 7h14M9.5 7V4.5h5V7M7 7l1 12.5h8L17 7M10 11v5M14 11v5",
};

export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => (
  <svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={PATHS[name]} />
  </svg>
);

export const IconButton = (props: {
  icon: IconName;
  label: string;
  onClick: (e: MouseEvent<HTMLElement>) => void;
  pressed?: boolean;
  className?: string;
}) => (
  <button
    type="button"
    className={props.className ? `icon ${props.className}` : "icon"}
    title={props.label}
    aria-label={props.label}
    aria-pressed={props.pressed}
    onClick={(e) => {
      e.stopPropagation();
      props.onClick(e);
    }}
  >
    <Icon name={props.icon} />
  </button>
);

export const initials = (name: string) => {
  const words = name.trim().split(/\s+/);
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0]];
  return picked.map((w) => [...w][0]).join("").toUpperCase();
};

/** Accounts on one site share its icon, so initials tell them apart. */
export const Avatar = ({ name, icon }: { name: string; icon?: string }) => (
  <span className={icon ? "avatar site" : "avatar"} aria-hidden="true">
    {icon ? (
      <>
        <img src={icon} alt="" draggable={false} />
        <i>{initials(name)}</i>
      </>
    ) : (
      initials(name)
    )}
  </span>
);

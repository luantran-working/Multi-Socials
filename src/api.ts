import { invoke } from "@tauri-apps/api/core";

export type Proxy = {
  scheme: "http" | "socks5";
  host: string;
  port: number;
  user: string;
  hasPassword: boolean;
};
export type Profile = {
  id: string;
  name: string;
  url: string;
  color: number;
  group: string;
  note: string;
  muted: boolean;
  sleep: boolean;
  pinned: boolean;
  /** Last opened, ms since 1970; 0 if never. */
  used: number;
  proxy: Proxy | null;
};
export type Settings = {
  theme: "system" | "light" | "dark";
  sleepMinutes: number;
  lockMinutes: number;
  closeToTray: boolean;
  notifications: boolean;
  fitPages: boolean;
  savePasswords: boolean;
  /** Open links from pages in the browser that is already running. */
  openLinksInBrowser: boolean;
  quietDaily: boolean;
  /** Minutes past midnight. */
  quietFrom: number;
  quietTo: number;
  /** Empty for every account. */
  quietGroup: string;
};
export type Snippet = { id: string; title: string; text: string };
export type Workspace = { id: string; name: string; open: string[]; panes: string[]; grid: number };
export type Customer = {
  id: string;
  name: string;
  phone: string;
  tags: string[];
  note: string;
  /** Account id, or empty. */
  account: string;
  link: string;
};
/** `at` is ms since 1970; `told` once its time has come. */
export type Reminder = { id: string; text: string; at: number; account: string; customer: string; told: boolean };
export type Book = { customers: Customer[]; reminders: Reminder[] };
/** A past notification; `at` is ms since 1970. */
export type Entry = { account: string; title: string; body: string; at: number };
export type State = {
  profiles: Profile[];
  open: string[];
  asleep: string[];
  panes: string[];
  active: string | null;
  grid: number;
  collapsed: boolean;
  ratioX: number;
  ratioY: number;
  unread: Record<string, number>;
  settings: Settings;
  snippets: Snippet[];
  workspaces: Workspace[];
  /** When a pause ends, ms since 1970, or 0. */
  quietUntil: number;
  /** Accounts silenced right now. */
  quiet: string[];
  hasPassword: boolean;
  locked: boolean;
};
export type ProxyInput = Omit<Proxy, "hasPassword"> & { password: string | null };

/** Data URLs of site icons by account id. */
export type Icons = Record<string, string>;

export const GRIDS = [
  { count: 1, icon: "grid1", label: "Xem 1 tài khoản" },
  { count: 2, icon: "grid2", label: "Xem 2 tài khoản cạnh nhau" },
  { count: 4, icon: "grid4", label: "Xem 4 tài khoản" },
  { count: 6, icon: "grid6", label: "Xem 6 tài khoản" },
  { count: 9, icon: "grid9", label: "Xem 9 tài khoản" },
] as const;

export const PLATFORMS = [
  { name: "Facebook", url: "https://www.facebook.com/" },
  { name: "Messenger", url: "https://www.messenger.com/" },
  { name: "Zalo", url: "https://chat.zalo.me/" },
  { name: "Instagram", url: "https://www.instagram.com/" },
  { name: "TikTok", url: "https://www.tiktok.com/" },
  { name: "X", url: "https://x.com/" },
];

export const platformName = (url: string) =>
  PLATFORMS.find((p) => p.url === url)?.name ?? new URL(url).hostname.replace(/^www\./, "");

/** Dark enough for white text in both themes. */
export const COLORS = [
  { name: "Cam", hex: "#c2410c" },
  { name: "Hồng", hex: "#be185d" },
  { name: "Tím", hex: "#7e22ce" },
  { name: "Xanh dương", hex: "#1d4ed8" },
  { name: "Xanh ngọc", hex: "#0f766e" },
  { name: "Xanh lá", hex: "#15803d" },
  { name: "Nâu vàng", hex: "#854d0e" },
  { name: "Xám", hex: "#475569" },
];
export const colorOf = (p: { color: number }) => COLORS[p.color % COLORS.length].hex;

/** The time, with the date unless it is today. */
export const clock = (at: number) => {
  const t = new Date(at);
  const time = t.toLocaleTimeString("vi", { hour: "2-digit", minute: "2-digit" });
  return t.toDateString() === new Date().toDateString()
    ? time
    : `${time} ${t.toLocaleDateString("vi", { day: "numeric", month: "numeric" })}`;
};

/** Lets "lan shop" find "Lan Shóp". */
export const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();

export type Run = <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T | undefined>;
export const call = <T,>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args);

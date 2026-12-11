export interface LocalSocket {
  readyState: number;
  onmessage: ((event: { data: string }) => void) | null;
  onclose: (() => void) | null;
  onopen: (() => void) | null;
  send(data: string): void;
  close(): void;
  notice(text: string): void;
  announce(text: string): void;
  echo(text: string): void;
  ready: Promise<void>;
}
export interface PackInfo {
  name: string;
  credit?: string;
  terms?: string;
  emotions: Record<string, { idle: string; blink?: string; talk: string[] }>;
  gestures: Record<string, string[]>;
}
export interface Renderer {
  call(request: Record<string, any>): Promise<Record<string, any>>;
}
export function createLocalSocket(options: {
  renderer: Promise<Renderer>;
  emotions: Record<string, Record<string, number>> | Promise<Record<string, Record<string, number>>>;
  reply: (text: string, context?: { presets?: string[]; pack?: boolean; character?: string; model?: boolean; recent?: string[] }) => { text: string; scene?: string; needsModel?: boolean };
  greeting?: string;
  name?: string;
  preset?: string;
  pause?: (ms: number) => Promise<void>;
  packs?: Record<string, PackInfo> | Promise<Record<string, PackInfo>>;
  /** Who each pack's character is ({ pack: { id, name, default? } }), for the gallery's grouping. */
  characters?: Record<string, { id: string; name: string; default?: string }> | Promise<Record<string, { id: string; name: string; default?: string }>>;
  /** Packs that can be fetched from the packs site (see remote-packs.js), by id. */
  remote?: Record<string, import("./remote-packs.js").RemotePack> | Promise<Record<string, import("./remote-packs.js").RemotePack>>;
  /** Story mode manifests staged for the offline choice-driven demo edition. */
  stories?: any[] | Promise<any[]>;
  /** Optional staged backgrounds, ending CGs & protagonist portrait for Story mode in the demo. */
  storyAssets?: { backgrounds: Record<string, string[]>; endings?: Record<string, string[]>; protagonist: string | null } | Promise<{ backgrounds: Record<string, string[]>; endings?: Record<string, string[]>; protagonist: string | null }>;
  /** Fetches a JSON document (a pack's pack.json); replaced in tests. */
  fetchJson?: (url: string) => Promise<unknown>;
  /** Warms the browser's cache with a picture (the pack's neutral one; for a pack from the link, also those of her greeting) before the pack is shown. */
  preload?: (url: string) => Promise<unknown>;
  /** A pack or character id from the page's link (`?pack=…`): shown, fetched first if it is only on the packs site (the link is the yes). */
  want?: string;
  /** How a pack named by the link is loading, for the page's loading screen: `download` (with `received` of `total` pictures once known), then `done`, or `error` (the usual question follows). */
  onLinkPack?: (state: { phase: "download" | "done" | "error"; id: string; name: string; host?: string; received?: number; total?: number; message?: string }) => void;
  /** A story id from the page's link (`?story=…`): fetched if needed (the link is the yes) and opened in Story mode at once. */
  wantStory?: string;
  /** How a story named by the link is loading: `download` when something has to be fetched, then `done`, or `error` (the chat says why). */
  onLinkStory?: (state: { phase: "download" | "done" | "error"; name?: string; host?: string }) => void;
  onPack?: (name: string | null) => void;
  /** The look and pack from the visitor's last visit. */
  restore?: { character?: any; pack?: string | null; base?: string | null } | null;
  /** Called with what to keep for the next visit (her look and pack), or null to forget it. */
  onSave?: (saved: { character: any; pack: string | null; base: string | null } | null) => void;
  model?: { ready(): boolean; kind?: () => string; chat(messages: { role: string; content: string }[], onPiece: (piece: string) => void): Promise<string>; stop(): void } | null;
}): LocalSocket;

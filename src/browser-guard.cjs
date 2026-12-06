// Network and input safety guards for the built-in browser.
// Shared by the Electron shell (CommonJS) and the server/tests (ESM).
// Pure Node built-ins only; no Electron dependency.
"use strict";

const dns = require("node:dns");
const net = require("node:net");

const BLOCKED_HOSTNAMES = new Set(["localhost", "ip6-localhost", "ip6-loopback", "broadcasthost", "metadata.google.internal"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".arpa", ".home.arpa"];

/**
 * Returns true if an IPv4 dotted-quad string falls in a loopback, private, link-local,
 * carrier-grade NAT, multicast, documentation, or reserved range.
 */
function isPrivateIpv4(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return true;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = nums;
  if (a === 0) return true; // 0.0.0.0/8 (this network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / Tailscale)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved/broadcast)
  return false;
}

/**
 * Expands an IPv6 address into 8 16-bit integers, handling :: compression and embedded IPv4.
 * Returns null if invalid.
 */
function parseIpv6(raw) {
  let addr = raw.toLowerCase();
  const zoneIdx = addr.indexOf("%");
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  // Convert trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1) into two 16-bit hex groups.
  const lastColon = addr.lastIndexOf(":");
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes(".")) {
    const v4 = addr.slice(lastColon + 1);
    if (net.isIPv4(v4)) {
      const [a, b, c, d] = v4.split(".").map(Number);
      const hi = ((a << 8) | b).toString(16);
      const lo = ((c << 8) | d).toString(16);
      addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
    } else {
      return null;
    }
  }

  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 1) return null;

  const groups = [...left, ...Array(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const words = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  if (words.some((w) => Number.isNaN(w))) return null;
  return words;
}

/**
 * Returns true if an IP (IPv4 or IPv6, with or without brackets) is non-public / blocked.
 */
function isPrivateIp(raw) {
  if (typeof raw !== "string" || !raw) return true;
  const cleaned = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;
  const v = net.isIP(cleaned);
  if (v === 4) return isPrivateIpv4(cleaned);
  if (v === 6) {
    const words = parseIpv6(cleaned);
    if (!words) return true;
    const allZeroExceptLast = words.slice(0, 7).every((w) => w === 0);
    if (allZeroExceptLast && (words[7] === 0 || words[7] === 1)) return true; // :: and ::1
    // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96 or NAT64 64:ff9b::/96
    const isV4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    const isNat64 = words[0] === 0x0064 && words[1] === 0xff9b && words.slice(2, 6).every((w) => w === 0);
    if (isV4Mapped || isNat64) {
      const ip4 = `${words[6] >> 8}.${words[6] & 0xff}.${words[7] >> 8}.${words[7] & 0xff}`;
      return isPrivateIpv4(ip4);
    }
    const first = words[0];
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 (unique local)
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
    if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 (deprecated site-local)
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)
    if (first === 0x2001 && words[1] === 0x0db8) return true; // 2001:db8::/32 (documentation)
    return false;
  }
  return true;
}

/**
 * Synchronous URL check: allows only public http/https URLs.
 * Rejects loopback, private IPs, local/internal hostnames, and non-http(s) schemes.
 *
 * @param {string} rawUrl
 * @param {{ allowSubresourceSchemes?: boolean }} [opts]
 * @returns {{ ok: true, url: URL, hostname: string } | { ok: false, reason: string }}
 */
function checkUrl(rawUrl, opts = {}) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, reason: "empty URL" };
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "invalid URL" };
  }

  const proto = parsed.protocol.toLowerCase();
  if (opts.allowSubresourceSchemes && (proto === "data:" || proto === "blob:")) {
    return { ok: true, url: parsed, hostname: "" };
  }
  if (proto !== "http:" && proto !== "https:") {
    return { ok: false, reason: `scheme ${proto} is not allowed (only http and https)` };
  }

  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!rawHost) {
    return { ok: false, reason: "missing host" };
  }
  if (BLOCKED_HOSTNAMES.has(rawHost) || BLOCKED_SUFFIXES.some((s) => rawHost.endsWith(s))) {
    return { ok: false, reason: `local or internal host "${rawHost}" is blocked` };
  }

  const bareHost = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  if (net.isIP(bareHost)) {
    if (isPrivateIp(bareHost)) {
      return { ok: false, reason: `private or loopback address "${bareHost}" is blocked` };
    }
  }

  return { ok: true, url: parsed, hostname: bareHost };
}

/**
 * Async URL check that also resolves DNS and blocks if any resolved IP is private/loopback.
 *
 * @param {string} rawUrl
 * @param {(hostname: string, opts: { all: true }) => Promise<Array<{ address: string }>>} [lookupFn]
 */
async function checkUrlWithDns(rawUrl, lookupFn = (h, o) => dns.promises.lookup(h, o)) {
  const sync = checkUrl(rawUrl);
  if (!sync.ok) return sync;
  if (net.isIP(sync.hostname)) return sync;

  let records;
  try {
    records = await lookupFn(sync.hostname, { all: true });
  } catch {
    return { ok: false, reason: `could not resolve host "${sync.hostname}"` };
  }
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, reason: `host "${sync.hostname}" returned no addresses` };
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      return { ok: false, reason: `host "${sync.hostname}" resolved to private or loopback address (${rec.address})` };
    }
  }
  return sync;
}

const SENSITIVE_AUTOCOMPLETE = /^(?:current-password|new-password|one-time-code|cc-(?:name|given-name|additional-name|family-name|number|exp|exp-month|exp-year|csc|type))$/i;
const SENSITIVE_FIELD_HINT = /\b(password|passwd|passcode|credit[\s_-]?card|card[\s_-]?number|cvv|cvc|security[\s_-]?code)\b/i;

/**
 * Returns a human-readable reason if a form field is a password or payment input that
 * the agent must never type into (the user should take over instead).
 */
function sensitiveFieldReason(field) {
  if (!field || typeof field !== "object") return null;
  const type = String(field.type || "").toLowerCase();
  if (type === "password") return "password field";
  const ac = String(field.autocomplete || "").trim();
  if (ac && ac.split(/\s+/).some((tok) => SENSITIVE_AUTOCOMPLETE.test(tok))) {
    return `sensitive input (autocomplete="${ac}")`;
  }
  const hints = [field.name, field.id, field.ariaLabel, field.placeholder].filter(Boolean).join(" ");
  if (hints && SENSITIVE_FIELD_HINT.test(hints)) {
    return "password or payment field";
  }
  return null;
}

module.exports = {
  isPrivateIpv4,
  isPrivateIp,
  checkUrl,
  checkUrlWithDns,
  sensitiveFieldReason,
};

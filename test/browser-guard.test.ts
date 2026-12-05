import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  isPrivateIpv4,
  isPrivateIp,
  checkUrl,
  checkUrlWithDns,
  sensitiveFieldReason,
} = require("../app/browser-guard.cjs");

describe("browser-guard", () => {
  it("blocks loopback, private, link-local, CGNAT and reserved IPv4 addresses", () => {
    for (const ip of [
      "0.0.0.0",
      "10.0.0.1",
      "10.255.255.254",
      "100.64.0.1",
      "100.127.255.254",
      "127.0.0.1",
      "127.0.1.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.0.1",
      "192.168.1.42",
      "224.0.0.1",
      "255.255.255.255",
    ]) {
      assert.equal(isPrivateIpv4(ip), true, `expected ${ip} to be blocked`);
      assert.equal(isPrivateIp(ip), true, `expected ${ip} to be blocked by isPrivateIp`);
    }

    for (const ip of ["1.1.1.1", "8.8.8.8", "93.184.216.34", "172.15.0.1", "172.32.0.1", "100.63.255.255", "100.128.0.1"]) {
      assert.equal(isPrivateIpv4(ip), false, `expected ${ip} to be allowed`);
      assert.equal(isPrivateIp(ip), false, `expected ${ip} to be allowed by isPrivateIp`);
    }
  });

  it("blocks loopback, ULA, link-local, multicast and IPv4-mapped private IPv6 addresses", () => {
    for (const ip of [
      "::",
      "::1",
      "[::1]",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:192.168.1.1",
      "::ffff:10.0.0.5",
      "::ffff:169.254.169.254",
      "64:ff9b::127.0.0.1",
    ]) {
      assert.equal(isPrivateIp(ip), true, `expected ${ip} to be blocked`);
    }

    for (const ip of ["2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:93.184.216.34"]) {
      assert.equal(isPrivateIp(ip), false, `expected ${ip} to be allowed`);
    }
  });

  it("blocks non-http(s) schemes, localhost, .local, .internal, and encoded loopback URLs", () => {
    for (const bad of [
      "",
      "not-a-url",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,<h1>hi</h1>",
      "chrome://settings",
      "http://localhost:3737/",
      "http://LOCALHOST./",
      "http://app.localhost:3737/",
      "http://my-mac.local:3737/",
      "http://metadata.google.internal/computeMetadata/v1/",
      "http://127.0.0.1:3737/",
      "http://0x7f000001:3737/",
      "http://2130706433:3737/",
      "http://[::1]:3737/",
      "http://[::ffff:127.0.0.1]:3737/",
      "http://192.168.1.10/",
      "http://10.0.0.1/",
      "http://169.254.169.254/latest/meta-data/",
    ]) {
      const r = checkUrl(bad);
      assert.equal(r.ok, false, `expected ${bad} to be blocked`);
    }

    assert.equal(checkUrl("https://www.wikipedia.org/").ok, true);
    assert.equal(checkUrl("http://example.com/path?q=1").ok, true);
    assert.equal(checkUrl("https://93.184.216.34/").ok, true);
    assert.equal(checkUrl("data:image/png;base64,abc", { allowSubresourceSchemes: true }).ok, true);
    assert.equal(checkUrl("data:image/png;base64,abc").ok, false);
  });

  it("blocks domains whose DNS resolves to private or loopback addresses", async () => {
    const blocked = await checkUrlWithDns("https://localtest.me:3737/", async () => [{ address: "127.0.0.1" }]);
    assert.equal(blocked.ok, false);

    const mixed = await checkUrlWithDns("https://dual.example/", async () => [
      { address: "93.184.216.34" },
      { address: "10.0.0.5" },
    ]);
    assert.equal(mixed.ok, false);

    const ok = await checkUrlWithDns("https://example.com/", async () => [
      { address: "93.184.216.34" },
      { address: "2606:2800:220:1:248:1893:25c8:1946" },
    ]);
    assert.equal(ok.ok, true);

    const failed = await checkUrlWithDns("https://does-not-exist.invalid/", async () => {
      throw new Error("ENOTFOUND");
    });
    assert.equal(failed.ok, false);
  });

  it("flags password and payment fields so the agent cannot type into them", () => {
    assert.ok(sensitiveFieldReason({ type: "password" }));
    assert.ok(sensitiveFieldReason({ type: "text", autocomplete: "current-password" }));
    assert.ok(sensitiveFieldReason({ type: "text", autocomplete: "cc-number" }));
    assert.ok(sensitiveFieldReason({ type: "text", autocomplete: "billing cc-csc" }));
    assert.ok(sensitiveFieldReason({ type: "text", name: "card_number" }));
    assert.ok(sensitiveFieldReason({ type: "text", placeholder: "Enter your password" }));
    assert.equal(sensitiveFieldReason({ type: "text", name: "q", placeholder: "Search Wikipedia" }), null);
    assert.equal(sensitiveFieldReason({ type: "search", ariaLabel: "Search" }), null);
  });
});

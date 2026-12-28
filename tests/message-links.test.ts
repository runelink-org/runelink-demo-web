import assert from "node:assert/strict";
import { describe, it, vi } from "@effect/vitest";
import { splitMessageLinks } from "../src/lib/message-links.ts";

/** The links in a body, as `[text, href]`. */
function links(body: string) {
  const segments = splitMessageLinks(body);
  assert.equal(segments.map(({ text }) => text).join(""), body);
  return segments.flatMap(({ text, href }) =>
    href === undefined ? [] : [[text, href]]
  );
}

function assertNoLinks(bodies: string[]) {
  for (const body of bodies) assert.deepEqual(links(body), [], body);
}

vi.stubGlobal("window", { location: { host: "localhost:5173" } });

describe("splitMessageLinks", () => {
  it("keeps the text around links", () => {
    assert.deepEqual(
      splitMessageLinks("see https://signal.org/a?b=c#d, or\nsignal.org!"),
      [
        { start: 0, text: "see " },
        {
          start: 4,
          text: "https://signal.org/a?b=c#d",
          href: "https://signal.org/a?b=c#d",
        },
        { start: 30, text: ", or\n" },
        { start: 35, text: "signal.org", href: "http://signal.org" },
        { start: 45, text: "!" },
      ]
    );
    assert.deepEqual(splitMessageLinks("no links"), [
      { start: 0, text: "no links" },
    ]);
    assert.deepEqual(splitMessageLinks(""), []);
  });

  it("keeps a written protocol and defaults to HTTP", () => {
    assert.deepEqual(links("http://signal.org HTTPS://signal.org кц.рф"), [
      ["http://signal.org", "http://signal.org"],
      ["HTTPS://signal.org", "HTTPS://signal.org"],
      ["кц.рф", "http://кц.рф"],
    ]);
  });

  it("links ports without a protocol", () => {
    assert.deepEqual(links("signal.org:8443/a, signal.org:80. signal.org: a"), [
      ["signal.org:8443/a", "http://signal.org:8443/a"],
      ["signal.org:80", "http://signal.org:80"],
      ["signal.org", "http://signal.org"],
    ]);
    assertNoLinks(["signal.org:99999"]);
  });

  it("links file names and uncommon domains only with a protocol", () => {
    assert.deepEqual(links("README.md main.rs a.zip runelink.chat"), [
      ["runelink.chat", "http://runelink.chat"],
    ]);
    assert.deepEqual(links("https://docs.rs https://a.zip"), [
      ["https://docs.rs", "https://docs.rs"],
      ["https://a.zip", "https://a.zip"],
    ]);
  });

  it("ends links at emoji", () => {
    for (const emoji of ["👍🏽", "🏽", "👨‍👩‍👦", "⚠️", "1️⃣", "🇫🇷", "🏴󠁧󠁢󠁥󠁮󠁧󠁿"]) {
      assert.deepEqual(
        links(`${emoji}https://signal.org/${emoji}signal.org${emoji}`),
        [
          ["https://signal.org/", "https://signal.org/"],
          ["signal.org", "http://signal.org"],
        ],
        emoji
      );
    }
  });

  it("links nothing but HTTP and HTTPS", () => {
    assertNoLinks([
      "someone@signal.org",
      "mailto:someone@signal.org",
      "ftp://signal.org",
      "//signal.org",
      // oxlint-disable-next-line no-script-url -- never navigated to
      "javascript://signal.org/%0aalert(1)",
      "data:text/html,hi",
    ]);
  });

  it("links past a URL that doesn't parse", () => {
    assert.deepEqual(links("https://signal.999 https://signal.org"), [
      ["https://signal.org", "https://signal.org"],
    ]);
  });

  it("doesn't link very long messages", () => {
    assertNoLinks(["x.co ".repeat(4001)]);
  });

  it("links to the app's own host without a domain", () => {
    const url = "http://localhost:5173/dms";
    assert.deepEqual(links(url), [[url, url]]);
  });

  it("doesn't link deceptive URLs", () => {
    assertNoLinks([
      // Credentials that look like the domain
      "https://signal.org@evil.com",
      "https://user:pass@signal.org",
      // A Cyrillic "а" with the rest in ASCII, and in only one label
      "https://www.аmazon.com",
      "https://аmazon.рф",
      "https://signal.org/\u2588",
      "https://localhost:3000",
      `https://signal.org/${"a".repeat(4096)}`,
      // Reverses the text after it
      "https://signal.org \u202Egro.live",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { linkParts, safeHtml } from "./html";

function render(html: string): HTMLElement {
  const host = document.createElement("div");
  host.append(safeHtml(html));
  return host;
}

describe("safeHtml", () => {
  it("keeps <b>, <a href=https>, <blockquote> and <br>", () => {
    const host = render(
      '<b>bold</b> <a href="https://x.dev/a">link</a><blockquote>quote</blockquote>a<br>b',
    );

    expect(host.querySelector("b")?.textContent).toBe("bold");
    expect(host.querySelector("a")?.getAttribute("href")).toBe(
      "https://x.dev/a",
    );
    expect(host.querySelector("blockquote")?.textContent).toBe("quote");
    expect(host.querySelector("br")).not.toBeNull();
  });

  it("keeps mailto: and tg: links, and only the href attribute", () => {
    const host = render(
      '<a href="mailto:a@b" onclick="x()" style="color:red">m</a><a href="tg://resolve?domain=x">t</a>',
    );

    const [mail, tg] = Array.from(host.querySelectorAll("a"));
    expect(mail?.getAttributeNames()).toEqual(["href"]);
    expect(tg?.getAttribute("href")).toBe("tg://resolve?domain=x");
  });

  it("escapes <script> as visible text", () => {
    const host = render("<script>alert(1)</script>");

    expect(host.querySelector("script")).toBeNull();
    expect(host.textContent).toBe("<script>alert(1)</script>");
  });

  it("escapes <img onerror> as visible text", () => {
    const host = render('<img src=x onerror="alert(1)">');

    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain("onerror");
  });

  it("escapes <a href=javascript:...>, <a> without href and an http: link", () => {
    const host = render(
      '<a href="javascript:alert(1)">bad</a><a>none</a><a href="http://x">http</a>',
    );

    expect(host.querySelector("a")).toBeNull();
    expect(host.textContent).toContain("javascript:alert(1)");
  });

  it("turns tg-spoiler and span.tg-spoiler into hidden spoilers, and escapes a plain span", () => {
    const host = render(
      '<tg-spoiler>a</tg-spoiler><span class="tg-spoiler">b</span><span class="x">c</span>',
    );

    const spoilers = host.querySelectorAll(".tg-spoiler");
    expect(spoilers).toHaveLength(2);
    expect(spoilers[0]?.hasAttribute("data-revealed")).toBe(false);
    expect(host.querySelector("span.x")).toBeNull();
  });

  it("escapes markup inside an allowed element", () => {
    const host = render("<b>x<iframe src=y></iframe></b>");

    expect(host.querySelector("iframe")).toBeNull();
    expect(host.querySelector("b")?.textContent).toContain("<iframe");
  });
});

describe("linkParts", () => {
  it("finds a link at the start, after a space or after an opening bracket", () => {
    expect(linkParts("https://a.dev (mailto:me@x.dev) tg://x")).toEqual([
      { text: "https://a.dev", href: "https://a.dev" },
      { text: " (" },
      { text: "mailto:me@x.dev", href: "mailto:me@x.dev" },
      { text: ") " },
      { text: "tg://x", href: "tg://x" },
    ]);
  });

  it("leaves a scheme inside a word as plain text", () => {
    expect(linkParts("abctg:x and xmailto:y")).toEqual([
      { text: "abctg:x and xmailto:y" },
    ]);
  });
});

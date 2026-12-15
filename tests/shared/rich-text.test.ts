/**
 * Rich text people write (core/shared/rich-text.ts): what the editors make
 * survives; scripts, handlers, dangerous URLs and unknown tags do not, and
 * every tag in the output is one the sanitizer wrote.
 */
import { describe, expect, it } from "vitest";
import { photosInHtml } from "#core/shared/html-photos";
import { sanitizeRichText as clean } from "#core/shared/rich-text";

describe("sanitizeRichText", () => {
  it("keeps the editor's formatting", () => {
    const html =
      '<h2 style="text-align: center">Why</h2><p>The <strong>lobby</strong> is <em>tired</em>, <u>very</u> <s>old</s>.</p>' +
      "<ul><li>One</li><li>Two</li></ul><ol start=\"3\"><li>Three</li></ol><blockquote><p>Quote</p></blockquote><hr><p>Line<br>break</p>" +
      '<table><tbody><tr><th colspan="2">Cost</th></tr><tr><td>A</td><td>$1</td></tr></tbody></table>';
    expect(clean(html)).toBe(html);
  });

  it("keeps safe links and images, and adds rel and target to links", () => {
    expect(clean('<a href="https://example.com/x?a=1&amp;b=2">x</a>')).toBe(
      '<a href="https://example.com/x?a=1&amp;b=2" rel="noopener noreferrer nofollow" target="_blank">x</a>'
    );
    expect(clean('<a href="mailto:board@example.com">mail</a>')).toContain('href="mailto:board@example.com"');
    const asset = "/api/directus/assets/0b0a2c33-6f0e-4a0c-9d55-111111111111";
    expect(clean(`<img src="${asset}" alt="Lobby">`)).toBe(`<img src="${asset}" alt="Lobby">`);
    expect(clean('<img src="https://cdn.example.com/a.png">')).toBe('<img src="https://cdn.example.com/a.png">');
  });

  it("drops scripts, styles and frames with their contents, and every event handler", () => {
    expect(clean("<p>Hi<script>alert(1)</script></p>")).toBe("<p>Hi</p>");
    expect(clean("<style>p{}</style><iframe src=x>inner</iframe><p>ok</p>")).toBe("<p>ok</p>");
    expect(clean('<p onclick="steal()" onmouseover=x>Hi</p>')).toBe("<p>Hi</p>");
    expect(clean('<img src="https://a.example/x.png" onerror="alert(1)">')).toBe('<img src="https://a.example/x.png">');
    expect(clean("<svg><script>alert(1)</script></svg><p>after</p>")).toBe("<p>after</p>");
  });

  it("drops javascript:, data: and protocol-relative URLs, however they are hidden", () => {
    for (const href of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:x", "jav&#x61;script:x", "java\tscript:x", "data:text/html,x", "//evil.example"]) {
      expect(clean(`<a href="${href}">x</a>`), href).toBe("<a>x</a>");
    }
    expect(clean('<img src="javascript:alert(1)">')).toBe("");
    expect(clean('<img src="http://insecure.example/x.png">')).toBe("");
    expect(clean('<img src="data:image/png;base64,AAA">')).toBe("");
  });

  it("keeps only text-align and a plain colour from a style", () => {
    expect(clean('<span style="color: #ff0000; background: url(x); position: fixed">r</span>')).toBe('<span style="color: #ff0000">r</span>');
    expect(clean('<p style="text-align: expression(alert(1))">x</p>')).toBe("<p>x</p>");
  });

  it("keeps a mention and the editors' own classes, and no other class or data", () => {
    const mention = '<p><span class="mention" data-type="mention" data-id="u1" data-label="Bo">@Bo</span></p>';
    expect(clean(mention)).toBe(mention);
    expect(clean('<span class="mention fixed inset-0" data-type="x" data-evil="1">x</span>')).toBe("<span>x</span>");
    expect(clean('<p class="mention">x</p>')).toBe("<p>x</p>");
    expect(clean(`<span data-label='"><img src=x onerror=alert(1)>'>x</span>`)).toBe('<span data-label="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">x</span>');
  });

  it("changes nothing the second time, and drops TipTap's default mention character", () => {
    const once = clean(
      '<p>AT&T <span class="mention" data-type="mention" data-id="u1" data-label="Ann &quot;A&quot; &lt;b&gt;" data-mention-suggestion-char="@">@Ann "A" &lt;b&gt;</span> <a href="https://a.example/?x=1&y=2">x</a></p>'
    );
    expect(clean(once)).toBe(once);
    expect(once).toContain('data-label="Ann &quot;A&quot; &lt;b&gt;">');
  });

  it("leaves a description's photos for photosInHtml to make buttons of", () => {
    const { html, photos } = photosInHtml(clean('<p>Leak</p><img class="tiptap-image" src="https://a.example/x.png" alt="Ceiling" onerror="x()">'));
    expect(photos).toEqual([{ src: "https://a.example/x.png", alt: "Ceiling" }]);
    expect(html).toContain('data-photo-index="0" tabindex="0" role="button" aria-label="Open photo 1: Ceiling"');
    expect(html).not.toContain("onerror");
  });

  it("keeps the column widths an editor's table was dragged to, and no other size", () => {
    const table = '<table style="min-width: 175px"><colgroup><col style="width: 150px"><col style="min-width: 25px"></colgroup><tbody><tr><td colspan="2" colwidth="150,25"><p>A</p></td></tr></tbody></table>';
    expect(clean(table)).toBe(table);
    expect(clean('<table style="width: 100vw; position: fixed"><colgroup><col style="width: 99999px" onclick="x()"></colgroup></table><p style="width: 10px">A</p>')).toBe("<table><colgroup><col></colgroup></table><p>A</p>");
  });

  it("keeps a div's line, but nothing set on it", () => {
    expect(clean('<div style="position: fixed" class="inset-0">One</div><div>Two</div>')).toBe("<div>One</div><div>Two</div>");
  });

  it("stays quick on long hostile input", () => {
    const started = Date.now();
    for (const bit of ["<a ", "<a x", "<!--", "<a x=\"", "<", "<p><b>", " "]) clean(`<a ${bit.repeat(8_000)}`);
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it("escapes stray brackets, drops unknown tags and comments, and closes what was left open", () => {
    expect(clean("<p>1 < 2 and 3 > 2</p>")).toBe("<p>1 &lt; 2 and 3 &gt; 2</p>");
    expect(clean("<form><input value=x><p>in</p></form><!-- note -->")).toBe("<p>in</p>");
    expect(clean("<p><strong>open")).toBe("<p><strong>open</strong></p>");
    expect(clean("</p>stray")).toBe("stray");
    expect(clean('<p title="x>">y</p>')).toBe("<p>y</p>");
  });

  it("is empty for nothing but whitespace or empty paragraphs", () => {
    expect(clean("")).toBe("");
    expect(clean("   ")).toBe("");
    expect(clean(null)).toBe("");
    expect(clean("<p></p>")).toBe("");
  });

  describe("adversarial review (step 6)", () => {
    const noLink = (href: string) => expect(clean(`<a href="${href}">x</a>`), href).toBe("<a>x</a>");
    // Nothing the output holds may run script: no handler attribute, no
    // script-ish scheme in href/src, no element outside the allowlist.
    const inert = (html: string) => {
      const out = clean(html);
      expect(out, html).not.toMatch(/<(script|style|iframe|object|embed|svg|math|form|input|textarea|base|meta|link|template|noscript)\b/i);
      // Inside a tag only: escaped text that reads "onerror=" is just text.
      for (const tag of out.match(/<[^>]*>/g) ?? []) {
        expect(tag, html).not.toMatch(/\son[a-z]+\s*=/i);
        expect(tag, html).not.toMatch(/(href|src)="\s*(javascript|vbscript|data):/i);
      }
      return out;
    };

    it("javascript: and data: in every encoding and whitespace variant", () => {
      for (const href of [
        "javascript&colon;alert(1)",
        "javascript&#58;alert(1)",
        "javascript&#x3a;alert(1)",
        "javascript&#x003A;alert(1)",
        "&#106;avascript:alert(1)",
        "&#106avascript:alert(1)",
        "&#0000106;&#0000097;vascript:alert(1)",
        "&#x6A;&#x61;vascript:alert(1)",
        "java&Tab;script:alert(1)",
        "java&NewLine;script:alert(1)",
        "java\nscript:alert(1)",
        "java\rscript:alert(1)",
        "\u0001\u0002javascript:alert(1)",
        "\u0000javascript:alert(1)",
        " \t javascript:alert(1)",
        "javascript\u007f:alert(1)",
        "vbscript:msgbox(1)",
        "DATA:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
        "d&#97;ta:text/html,<script>alert(1)</script>",
        "blob:https://example.com/x",
        "file:///etc/passwd",
      ]) noLink(href);
      for (const src of ["jav&#x61;script:alert(1)", "data&colon;image/svg+xml,<svg onload=alert(1)>", "//evil.example/a.png", "/api/directus/assets/../../x"]) {
        expect(clean(`<img src="${src}">`), src).toBe("");
      }
      expect(clean('<img src=" https://x.example/a.png" onerror="alert(1)">')).toBe('<img src="https://x.example/a.png">');
    });

    it("an unquoted or single-quoted scheme, and a second href behind a refused one", () => {
      noLink("javascript:alert(1)");
      expect(clean("<a href=javascript:alert(1)>x</a>")).toBe("<a>x</a>");
      expect(clean("<a href='javascript:alert(1)'>x</a>")).toBe("<a>x</a>");
      const two = clean('<a href="javascript:alert(1)" href="https://ok.example">x</a>');
      expect(two).toBe('<a href="https://ok.example" rel="noopener noreferrer nofollow" target="_blank">x</a>');
    });

    it("protocol-relative links however the slashes are written", () => {
      for (const href of ["//evil.example", "/\\evil.example", "\\\\evil.example", "\\/evil.example", " //evil.example", "/\t/evil.example"]) noLink(href);
      expect(clean('<a href="/polls/1">x</a>')).toContain('href="/polls/1"');
    });

    it("an out-of-range or surrogate numeric reference does not throw", () => {
      expect(() => clean('<a href="&#x110000;javascript:alert(1)">x</a>')).not.toThrow();
      expect(() => clean('<a href="&#99999999999;">x</a>')).not.toThrow();
      expect(() => clean('<a href="&#xD800;">x</a>')).not.toThrow();
      // U+FFFD first, as the browser reads it: a relative URL, not a scheme.
      expect(clean('<a href="&#x110000;javascript:alert(1)">x</a>')).toContain('href="\ufffdjavascript:alert(1)"');
    });

    it("attribute injection: a quote, a bracket or a handler inside a value stays inside it", () => {
      expect(clean('<a href="https://ok.example/&quot; onmouseover=&quot;alert(1)">x</a>')).toBe(
        '<a href="https://ok.example/&quot; onmouseover=&quot;alert(1)" rel="noopener noreferrer nofollow" target="_blank">x</a>'
      );
      expect(clean("<img src='https://ok.example/a.png' alt='\" onerror=\"alert(1)'>")).toBe(
        '<img src="https://ok.example/a.png" alt="&quot; onerror=&quot;alert(1)">'
      );
      inert('<p title="a" onclick="alert(1)" title=b>x</p>');
      inert('<img src="https://ok.example/a.png"onerror="alert(1)">');
      inert("<img/src=x/onerror=alert(1)>");
      inert("<a/href=javascript:alert(1)>x</a>");
      inert('<img src=`javascript:alert(1)`>');
      inert('<p style="x" ONCLICK=alert(1)>x</p>');
    });

    it("unclosed and malformed tags stay text", () => {
      expect(clean("<img src=x onerror=alert(1)")).toBe("&lt;img src=x onerror=alert(1)");
      expect(clean("<p>hi<script>alert(1)")).toBe("<p>hi</p>");
      expect(clean("<scr<script>x</script>ipt>alert(1)</script>")).toBe("&lt;script&gt;alert(1)");
      inert("<<script>alert(1)//<</script>");
      inert("<script/src=//evil.example></script>");
      inert("<a href=\"https://ok.example\"<img src=x onerror=alert(1)>");
    });

    it("comments, CDATA, processing instructions and doctypes hide nothing", () => {
      expect(clean("<!--><img src=x onerror=alert(1)>-->")).toBe("");
      expect(clean("<!-- --!><img src=x onerror=alert(1)> -->")).toBe("");
      expect(clean("<![CDATA[<img src=x onerror=alert(1)>]]><p>ok</p>")).toBe("]]&gt;<p>ok</p>");
      expect(clean("<?xml-stylesheet href=javascript:alert(1)?><p>ok</p>")).toBe("<p>ok</p>");
      expect(clean("<!DOCTYPE html><p>ok</p>")).toBe("<p>ok</p>");
      inert("<!--<img src=x onerror=alert(1)>");
    });

    it("SVG and MathML are dropped whole, namespace confusion included", () => {
      expect(clean('<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg><p>ok</p>')).toBe("<p>ok</p>");
      expect(clean("<svg onload=alert(1)><p>ok</p>")).toBe("");
      expect(clean("<svg/onload=alert(1)><p>ok</p>")).toBe("&lt;svg/onload=alert(1)&gt;<p>ok</p>");
      inert("<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>");
      inert("<svg></p><style><a id=\"</style><img src=1 onerror=alert(1)>\">");
      inert("<math><mi xlink:href=\"javascript:alert(1)\">x</mi></math>");
      inert("<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\">");
      inert("<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>");
    });

    it("style keeps nothing that can load or run", () => {
      for (const style of [
        "color: red; background: url(javascript:alert(1))",
        "color: expression(alert(1))",
        "background-color: url(https://evil.example/x)",
        "color: red;-moz-binding: url(x)",
        "behavior: url(x.htc)",
        "color: r\\65 d",
        "color: /**/red",
        "text-align: left</style><script>alert(1)</script>",
      ]) {
        const out = clean(`<span style="${style}">x</span>`);
        expect(out, style).not.toMatch(/url|expression|binding|behavior|\\|\/\*|script/i);
      }
      expect(clean('<mark data-color="#fef08a" style="background-color: #fef08a; color: inherit">hi</mark>')).toBe(
        '<mark style="background-color: #fef08a; color: inherit">hi</mark>'
      );
    });

    it("entity tricks in text stay text", () => {
      expect(clean("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>")).toBe("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
      expect(clean("<p>&#60;img src=x onerror=alert(1)&#62;</p>")).toBe("<p>&#60;img src=x onerror=alert(1)&#62;</p>");
      expect(clean("<p>AT&T & co</p>")).toBe("<p>AT&amp;T &amp; co</p>");
      inert("&lt;img src=x onerror=alert(1)&gt;");
    });

    it("elements that change the page around it are dropped: base, meta, link, form controls", () => {
      expect(clean('<base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=javascript:alert(1)"><link rel=stylesheet href=x><p>ok</p>')).toBe("<p>ok</p>");
      expect(clean('<p id="__nuxt" name="x" class="fixed inset-0">ok</p>')).toBe("<p>ok</p>");
      inert('<button formaction="javascript:alert(1)">x</button><input autofocus onfocus=alert(1)>');
    });

    it("a big hostile input finishes quickly", () => {
      const evil = "<a " + "x ".repeat(50_000) + "<!--" + "<".repeat(50_000) + "<![" + "&#".repeat(20_000);
      const t = Date.now();
      clean(evil);
      expect(Date.now() - t).toBeLessThan(1000);
    });
  });

  describe("images in the body", () => {
    it("keeps what the editor inserts: an https Directus asset URL, and the asset proxy", () => {
      // TiptapEditor inserts useDirectusFiles().getUrl(id): `${DIRECTUS_URL}/assets/<id>` (https).
      const editor = '<img class="tiptap-image" src="https://admin.example.com/assets/0b0a2c33-6f0e-4a0c-9d55-111111111111">';
      expect(clean(editor)).toBe('<img src="https://admin.example.com/assets/0b0a2c33-6f0e-4a0c-9d55-111111111111">');
      expect(clean('<p>Before</p><img src="/api/directus/assets/0b0a2c33-6f0e-4a0c-9d55-111111111111?width=800"><p>After</p>')).toBe(
        '<p>Before</p><img src="/api/directus/assets/0b0a2c33-6f0e-4a0c-9d55-111111111111?width=800"><p>After</p>'
      );
    });

    it("drops base64 (the editor does not make it) and plain http", () => {
      expect(clean('<img src="data:image/png;base64,iVBORw0KGgo=">')).toBe("");
      expect(clean('<img src="http://admin.example.com/assets/x">')).toBe("");
    });
  });
});

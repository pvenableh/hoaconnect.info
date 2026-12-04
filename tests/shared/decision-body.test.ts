/**
 * A decision's body (core/shared/decisions/body.ts): what TiptapEditor makes
 * survives; scripts, handlers, dangerous URLs and unknown tags do not, and
 * every tag in the output is one the sanitizer wrote.
 */
import { describe, expect, it } from "vitest";
import { sanitizeDecisionBody as clean } from "#core/shared/decisions/body";

describe("sanitizeDecisionBody", () => {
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
});

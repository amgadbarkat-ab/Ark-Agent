import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { GalleryFrame } from "../src/components/gallery/frame";

/** The title of a card can be the question itself, so on a narrow screen it goes on to a second line. */
test("a card's title is never cut short", () => {
  const html = renderToStaticMarkup(
    <GalleryFrame title="How should the order for the shop in Patras be paid?">
      <p>…</p>
    </GalleryFrame>,
  );
  const title = html.match(/<p class="([^"]*)">How should/)?.[1];
  expect(title).toBeDefined();
  expect(title).not.toContain("truncate");
  expect(title).toContain("break-words");
});

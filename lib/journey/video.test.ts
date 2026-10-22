import { describe, expect, it } from "vitest";
import { parseJourneyVideo } from "./video";

describe("journey video URLs", () => {
  it.each([
    "https://youtu.be/4TYv2PhG89A?si=tracking",
    "https://www.youtube.com/watch?v=4TYv2PhG89A&list=ignored",
    "https://www.youtube.com/embed/4TYv2PhG89A",
    "https://www.youtube-nocookie.com/embed/4TYv2PhG89A",
  ])("turns %s into a single privacy-enhanced player", (url) => {
    expect(parseJourneyVideo(url)).toEqual({
      url: "https://www.youtube.com/watch?v=4TYv2PhG89A",
      embedUrl:
        "https://www.youtube-nocookie.com/embed/4TYv2PhG89A?autoplay=1&playsinline=1&rel=0",
      provider: "YouTube",
    });
  });

  it.each([
    ["https://vimeo.com/76979871", "https://player.vimeo.com/video/76979871"],
    [
      "https://player.vimeo.com/video/76979871?h=abc123",
      "https://player.vimeo.com/video/76979871?h=abc123",
    ],
    [
      "https://vimeo.com/76979871/abc123",
      "https://player.vimeo.com/video/76979871?h=abc123",
    ],
  ])("embeds Vimeo link %s without losing its access hash", (url, embedUrl) => {
    expect(parseJourneyVideo(url)).toEqual({
      url: embedUrl,
      embedUrl,
      provider: "Vimeo",
    });
  });

  it("preserves OneDrive embed access parameters", () => {
    expect(
      parseJourneyVideo(
        "https://onedrive.live.com/embed?resid=ABC%21123&authkey=!xyz",
      ),
    ).toEqual({
      url: "https://onedrive.live.com/embed?resid=ABC%21123&authkey=!xyz",
      embedUrl: "https://onedrive.live.com/embed?resid=ABC%21123&authkey=!xyz",
      provider: "OneDrive",
    });
  });

  it.each([
    "javascript:alert(1)",
    "http://youtu.be/4TYv2PhG89A",
    "https://youtube.com.evil.test/watch?v=4TYv2PhG89A",
    "https://user:password@youtube.com/watch?v=4TYv2PhG89A",
    "https://youtube.com:1234/watch?v=4TYv2PhG89A",
    "https://youtu.be/bad",
    "https://vimeo.com.evil.test/76979871",
    "https://vimeo.com/not-a-video",
    "https://player.vimeo.com/video/76979871/extra",
    "https://youtube.com/playlist?list=123",
    "https://onedrive.live.com/?id=ABC",
    "https://1drv.ms/v/s!123",
    "https://onedrive.live.com/embed",
    "<iframe src='https://youtube.com'></iframe>",
  ])("refuses unsupported or unsafe input %s", (url) => {
    expect(parseJourneyVideo(url)).toBeNull();
  });
});

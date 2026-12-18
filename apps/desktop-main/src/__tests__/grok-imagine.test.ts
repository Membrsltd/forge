import path from "node:path";
import {
  emailFromGrokAuthFile,
  grokCliArgs,
  grokImagePrompt,
  grokMediaCandidates,
  grokVideoPrompt,
  mediaPathInReply,
  mimeForMedia,
  parseGrokCliOutput,
} from "../integrations/grokImagine.js";

describe("Grok Imagine helpers", () => {
  it("passes the prompt on stdin: -p is last and has no value", () => {
    const args = grokCliArgs(["image_gen"], "/tmp/x", 6);
    expect(args[args.length - 1]).toBe("-p");
    expect(args).toEqual([
      "--tools",
      "image_gen",
      "--output-format",
      "json",
      "--always-approve",
      "--max-turns",
      "6",
      "--cwd",
      "/tmp/x",
      "-p",
    ]);
  });

  it("allows only the Imagine tools for a video", () => {
    const args = grokCliArgs(["image_gen", "reference_to_video"], "/tmp/x", 10);
    expect(args[args.indexOf("--tools") + 1]).toBe("image_gen,reference_to_video");
  });

  it("asks for one image with the aspect ratio and no text", () => {
    const prompt = grokImagePrompt("  a solar sail  ", "9:16");
    expect(prompt).toContain("aspect_ratio 9:16");
    expect(prompt).toContain("a solar sail");
    expect(prompt).toContain("only the saved file's path");
  });

  it("clamps a video to 2–15 seconds", () => {
    expect(grokVideoPrompt("x", 60)).toContain("about 15 seconds");
    expect(grokVideoPrompt("x", 0)).toContain("about 2 seconds");
  });

  it("reads the CLI's JSON result (real output shape)", () => {
    const stdout = JSON.stringify({
      text: "images/hero-banner.jpg",
      stopReason: "end_turn",
      sessionId: "01a288f2-1f35-7902-94a6-1a817dbc329d",
      cwd: "/tmp/grok-test",
    });
    expect(parseGrokCliOutput(stdout)).toEqual({
      text: "images/hero-banner.jpg",
      sessionId: "01a288f2-1f35-7902-94a6-1a817dbc329d",
      cwd: "/tmp/grok-test",
      stopReason: "end_turn",
    });
  });

  it("explains a run that ran out of turns", () => {
    const stdout = JSON.stringify({ text: "", stopReason: "max_turn_requests", sessionId: "s", cwd: "/c" });
    expect(() => parseGrokCliOutput(stdout)).toThrow(/ran out of turns/);
  });

  it("rejects output that is not JSON", () => {
    expect(() => parseGrokCliOutput("")).toThrow(/no result/);
    expect(() => parseGrokCliOutput("{not json")).toThrow(/could not be read/);
  });

  it("finds the media path in a reply", () => {
    expect(mediaPathInReply("images/hero-banner.jpg")).toBe("images/hero-banner.jpg");
    expect(mediaPathInReply("Saved to `videos/clip.mp4`.")).toBe("videos/clip.mp4");
    expect(mediaPathInReply("I could not make it.")).toBeNull();
  });

  it("looks for the file in the session folder first (where the CLI really wrote it)", () => {
    const candidates = grokMediaCandidates(
      "images/hero-banner.jpg",
      { cwd: "/tmp/grok-test", sessionId: "01a288f2" },
      "/home/rahul",
      path.posix.join
    );
    expect(candidates[0]).toBe("/home/rahul/.grok/sessions/%2Ftmp%2Fgrok-test/01a288f2/images/hero-banner.jpg");
    expect(candidates).toContain("/tmp/grok-test/images/hero-banner.jpg");
  });

  it("keeps an absolute path as reported", () => {
    const candidates = grokMediaCandidates("/srv/out.png", { cwd: "/c", sessionId: "s" }, "/h", path.posix.join);
    expect(candidates[0]).toBe("/srv/out.png");
  });

  it("names the media type from the extension", () => {
    expect(mimeForMedia("a.jpg")).toBe("image/jpeg");
    expect(mimeForMedia("a.webp")).toBe("image/webp");
    expect(mimeForMedia("a.mp4")).toBe("video/mp4");
    expect(mimeForMedia("a.png")).toBe("image/png");
  });

  it("reads only the email from the CLI's account file", () => {
    const raw = JSON.stringify({
      "https://auth.x.ai::client": {
        key: "secret-token-value",
        refresh_token: "secret-refresh",
        email: "person@example.com",
      },
    });
    expect(emailFromGrokAuthFile(raw)).toBe("person@example.com");
    expect(emailFromGrokAuthFile("not json")).toBeUndefined();
    expect(emailFromGrokAuthFile("{}")).toBeUndefined();
  });
});

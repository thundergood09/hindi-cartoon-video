
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const WIDTH = 480;
const HEIGHT = 854;
const FPS = 30;
const DURATION = 179;
const TOTAL_FRAMES = FPS * DURATION;

const OUTPUT_DIR = "output";
const FRAME_DIR = path.join(OUTPUT_DIR, "frames");
const OUTPUT_VIDEO = path.join(
  OUTPUT_DIR,
  "hindi-cartoon-video.mp4"
);

function prepareFolders() {
  fs.mkdirSync(FRAME_DIR, { recursive: true });
}

function encodeVideo() {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", [
      "-y",
      "-framerate", String(FPS),
      "-i", path.join(FRAME_DIR, "frame-%06d.png"),
      "-c:v", "libx264",
      "-preset", "medium",
      "-crf", "18",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      OUTPUT_VIDEO
    ], { stdio: "inherit" });

    ffmpeg.on("error", reject);

    ffmpeg.on("close", code => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg failed: ${code}`));
    });
  });
}

async function main() {
  prepareFolders();

  if (!fs.existsSync("scene.html")) {
    throw new Error("scene.html missing");
  }

  if (!fs.existsSync("colour.png")) {
    throw new Error("colour.png missing from repository root");
  }

  console.log("Starting 2D animation renderer...");

  const browser = await chromium.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage"
    ]
  });

  try {
    const page = await browser.newPage({
      viewport: {
        width: WIDTH,
        height: HEIGHT
      },
      deviceScaleFactor: 1
    });

    page.on("pageerror", error => {
      console.error("Browser error:", error.message);
    });

    await page.goto(
      `file://${path.resolve("scene.html")}`,
      { waitUntil: "load" }
    );

    await page.waitForFunction(
      () => typeof window.renderAt === "function",
      { timeout: 30000 }
    );

    // Wait for the character artwork image.
    await page.waitForFunction(() => {
      return performance
        .getEntriesByType("resource")
        .some(entry =>
          entry.name.endsWith("/colour.png") &&
          entry.responseEnd > 0
        );
    }, { timeout: 30000 });

    // Allow image processing and canvas preparation.
    await page.waitForTimeout(1000);

    console.log("Character artwork loaded.");
    console.log(`Rendering ${TOTAL_FRAMES} frames...`);

    for (let frame = 0; frame < TOTAL_FRAMES; frame++) {
      const time = frame / FPS;

      await page.evaluate(t => {
        window.renderAt(t);
      }, time);

      await page.screenshot({
        path: path.join(
          FRAME_DIR,
          `frame-${String(frame).padStart(6, "0")}.png`
        ),
        type: "png"
      });

      if (frame % 150 === 0) {
        console.log(
          `Progress: ${frame}/${TOTAL_FRAMES}`
        );
      }
    }

    console.log("All frames rendered.");

  } finally {
    await browser.close();
  }

  console.log("Encoding MP4...");
  await encodeVideo();

  console.log("SUCCESS:", OUTPUT_VIDEO);
}

main().catch(error => {
  console.error("RENDER ERROR:", error);
  process.exit(1);
});

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";

const WIDTH = 480;
const HEIGHT = 854;
const FPS = 30;
const DURATION = 179;
const TOTAL_FRAMES = FPS * DURATION;

const ROOT = process.cwd();
const OUTPUT_DIR = path.join(ROOT, "output");
const FRAME_DIR = path.join(OUTPUT_DIR, "frames");
const OUTPUT_VIDEO = path.join(
  OUTPUT_DIR,
  "hindi-cartoon-video.mp4"
);

function prepareFolders() {
  fs.mkdirSync(FRAME_DIR, { recursive: true });
}

function startLocalServer() {
  const allowedFiles = {
    "/": "scene.html",
    "/scene.html": "scene.html",
    "/colour.png": "colour.png"
  };

  const server = http.createServer((req, res) => {
    const pathname = new URL(
      req.url,
      "http://localhost"
    ).pathname;

    const filename = allowedFiles[pathname];

    if (!filename) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const filePath = path.join(ROOT, filename);

    fs.readFile(filePath, (error, data) => {
      if (error) {
        res.writeHead(404);
        res.end("File not found: " + filename);
        return;
      }

      const contentType = filename.endsWith(".png")
        ? "image/png"
        : "text/html; charset=utf-8";

      res.writeHead(200, {
        "Content-Type": contentType,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store"
      });

      res.end(data);
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);

    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      console.log(
        "Local server started:",
        address.port
      );

      resolve({
        server,
        url: `http://127.0.0.1:${address.port}/scene.html`
      });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close(error => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function encodeVideo() {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", [
      "-y",
      "-framerate", String(FPS),
      "-i", path.join(
        FRAME_DIR,
        "frame-%06d.png"
      ),
      "-c:v", "libx264",
      "-preset", "medium",
      "-crf", "18",
      "-pix_fmt", "yuv420p",
      "-movflags", "+faststart",
      OUTPUT_VIDEO
    ], {
      stdio: "inherit"
    });

    ffmpeg.on("error", reject);

    ffmpeg.on("close", code => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(`FFmpeg failed: ${code}`)
        );
      }
    });
  });
}

async function main() {
  prepareFolders();

  for (const file of [
    "scene.html",
    "colour.png"
  ]) {
    if (!fs.existsSync(
      path.join(ROOT, file)
    )) {
      throw new Error(
        `${file} missing from repository root`
      );
    }
  }

  console.log(
    "Starting 2D animation renderer..."
  );

  const local = await startLocalServer();

  let browser;

  try {
    browser = await chromium.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage"
      ]
    });

    const page = await browser.newPage({
      viewport: {
        width: WIDTH,
        height: HEIGHT
      },
      deviceScaleFactor: 1
    });

    page.on("pageerror", error => {
      console.error(
        "Browser error:",
        error.message
      );
    });

    page.on("console", message => {
      if (message.type() === "error") {
        console.error(
          "Browser console:",
          message.text()
        );
      }
    });

    await page.goto(local.url, {
      waitUntil: "load",
      timeout: 30000
    });

    await page.waitForFunction(() => {
      const imageResource = performance
        .getEntriesByType("resource")
        .find(entry =>
          new URL(entry.name).pathname.endsWith(
            "/colour.png"
          )
        );

      return (
        typeof window.renderAt === "function" &&
        imageResource &&
        imageResource.responseEnd > 0
      );
    }, {
      timeout: 30000
    });

    await page.waitForTimeout(1000);

    const canvasCheck = await page.evaluate(() => {
      const canvas = document.getElementById(
        "screen"
      );

      const context = canvas.getContext("2d");

      try {
        context.getImageData(0, 0, 1, 1);
        return true;
      } catch (error) {
        return error.message;
      }
    });

    if (canvasCheck !== true) {
      throw new Error(
        "Canvas security check failed: " +
        canvasCheck
      );
    }

    console.log(
      "Artwork loaded. Canvas security check passed."
    );

    console.log(
      `Rendering ${TOTAL_FRAMES} frames...`
    );

    for (
      let frame = 0;
      frame < TOTAL_FRAMES;
      frame++
    ) {
      const time = frame / FPS;

      await page.evaluate(t => {
        window.renderAt(t);
      }, time);

      await page.screenshot({
        path: path.join(
          FRAME_DIR,
          `frame-${String(frame).padStart(
            6,
            "0"
          )}.png`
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
    if (browser) {
      await browser.close();
    }

    await closeServer(local.server);
  }

  console.log("Encoding MP4...");

  await encodeVideo();

  console.log(
    "SUCCESS:",
    OUTPUT_VIDEO
  );
}

main().catch(error => {
  console.error(
    "RENDER ERROR:",
    error
  );

  process.exit(1);
});
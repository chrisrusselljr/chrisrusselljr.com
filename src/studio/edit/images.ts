/** Prepares a picture or a video in the browser, then uploads it. */
import { isAnimated } from "../../../netlify/lib/posts/images";
import { call } from "../api";

const MAX_SIDE = 2000;
/** The same as in netlify/lib/posts/videos.ts, which only runs on the server. */
const MAX_VIDEO_BYTES = 20_000_000;
const PART_BYTES = 4_000_000;
/** Some browsers never say that they can't play a video. */
const PATIENCE = 15_000;

/**
 * Redrawing a photo makes it smaller and also drops hidden details that cameras
 * save in the file, such as where it was taken. One that's animated is sent as it is, to keep moving.
 */
export async function uploadImage(file: File) {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error("This browser can’t open that image. Try a JPEG or PNG.");
  });
  const isKept = file.type === "image/gif" || isAnimated(new Uint8Array(await file.arrayBuffer()));
  const scale = isKept ? 1 : Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));

  const blob = isKept ? file : await redraw(picture, width, height);
  const { url } = await call<{ url: string }>(
    "POST",
    `images?width=${width}&height=${height}`,
    blob,
  );
  return url;
}

/** Sends a video in parts, because Netlify limits each request, and then a poster made from it. */
export async function uploadVideo(file: File) {
  if (file.size > MAX_VIDEO_BYTES) throw new Error("That video is over 20 MB.");
  const poster = await drawPoster(file);
  const upload = crypto.randomUUID();
  for (let part = 0; part * PART_BYTES < file.size; part++) {
    const bytes = file.slice(part * PART_BYTES, (part + 1) * PART_BYTES, "video/mp4");
    await call("POST", `videos?upload=${upload}&part=${part}`, bytes);
  }
  const { url } = await call<{ url: string }>("POST", `videos?upload=${upload}`, poster);
  return url;
}

/** The video's first frame, as a picture. */
async function drawPoster(file: File) {
  const video = document.createElement("video");
  const src = URL.createObjectURL(file);
  try {
    await new Promise((resolve, reject) => {
      const giveUp = () =>
        reject(new Error("This browser can’t open that video. Try an MP4 in H.264."));
      setTimeout(giveUp, PATIENCE);
      video.addEventListener("error", giveUp);
      video.addEventListener("loadeddata", resolve);
      Object.assign(video, { muted: true, playsInline: true, preload: "auto", src });
    });
    return await redraw(video, video.videoWidth, video.videoHeight);
  } finally {
    URL.revokeObjectURL(src);
  }
}

async function redraw(picture: ImageBitmap | HTMLVideoElement, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(picture, 0, 0, width, height);

  // Safari can't make WebP and quietly returns a PNG, which is huge for a photo.
  const webp = await toBlob(canvas, "image/webp");
  return webp.type === "image/webp" ? webp : toBlob(canvas, "image/jpeg");
}

const toBlob = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("That image is too large."))),
      type,
      0.85,
    ),
  );

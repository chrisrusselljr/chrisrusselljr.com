/** Prepares a picture in the browser, then uploads it. */
import { call } from "./api";

const MAX_SIDE = 2000;

/**
 * Redrawing a photo makes it smaller and also drops hidden details that cameras
 * save in the file, such as where it was taken. GIFs are sent as they are, to keep moving.
 */
export async function uploadImage(file: File) {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error("This browser can't open that image. Try a JPEG or PNG.");
  });
  const isGif = file.type === "image/gif";
  const scale = isGif ? 1 : Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  const width = Math.max(1, Math.round(picture.width * scale));
  const height = Math.max(1, Math.round(picture.height * scale));

  const blob = isGif ? file : await redraw(picture, width, height);
  const { url } = await call<{ url: string }>(
    "POST",
    `images?width=${width}&height=${height}`,
    blob,
  );
  return url;
}

async function redraw(picture: ImageBitmap, width: number, height: number) {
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

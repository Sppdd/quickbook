// Phone-side image preparation: resize, contrast boost, blur and darkness check, size-capped JPEG.

/** Laplacian variance of a grayscale image: low means blurry. Exported for the test. */
export function sharpness(g: Float32Array, w: number, h: number): number {
  let sum = 0, sq = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
    sum += v; sq += v * v; n++;
  }
  return n ? sq / n - (sum / n) ** 2 : 0;
}

function canvas(w: number, h: number) { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
const toUrl = (c: HTMLCanvasElement, q: number) => c.toDataURL("image/jpeg", q);

export interface Prepared { jpeg: string; thumb: string; warn: string; ms: number; bmp: ImageBitmap }

export async function prepare(file: Blob, max = 1600): Promise<Prepared> {
  const t0 = performance.now();
  const src = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, max / Math.max(src.width, src.height));
  const c = canvas(Math.round(src.width * k), Math.round(src.height * k)), x = c.getContext("2d")!;
  x.filter = "contrast(1.15)"; // mild boost helps faint thermal prints and pencil
  x.drawImage(src, 0, 0, c.width, c.height);

  // Quality checks on a 400 px grayscale copy.
  const s = Math.min(1, 400 / Math.max(c.width, c.height)), sc = canvas(Math.round(c.width * s), Math.round(c.height * s));
  sc.getContext("2d")!.drawImage(c, 0, 0, sc.width, sc.height);
  const px = sc.getContext("2d")!.getImageData(0, 0, sc.width, sc.height).data, g = new Float32Array(sc.width * sc.height);
  let luma = 0;
  for (let i = 0; i < g.length; i++) { g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]; luma += g[i]; }
  luma /= g.length;
  const warn = [luma < 70 ? "Photo looks dark" : "", sharpness(g, sc.width, sc.height) < 60 ? "Photo looks blurry" : ""].filter(Boolean).join(" · ");

  // Firestore docs are capped at 1 MiB, so lower the quality until the base64 fits.
  let q = 0.85, jpeg = toUrl(c, q);
  while (jpeg.length > 900_000 && q > 0.4) jpeg = toUrl(c, (q -= 0.1));
  const t = Math.min(1, 220 / Math.max(c.width, c.height)), tc = canvas(Math.round(c.width * t), Math.round(c.height * t));
  tc.getContext("2d")!.drawImage(c, 0, 0, tc.width, tc.height);
  return { jpeg, thumb: toUrl(tc, 0.6), warn, ms: performance.now() - t0, bmp: await createImageBitmap(c) };
}

export const bitmapFromUrl = async (url: string) => createImageBitmap(await (await fetch(url)).blob());

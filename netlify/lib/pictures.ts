/** What to ask for when looking at a draft. netlify/functions/pictures.mts takes the pictures. */
import { z } from "zod";

export const PictureRequest = z.object({
  device: z.enum(["desktop", "phone"]).default("desktop"),
  theme: z.enum(["light", "dark"]).default("light"),
  from: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(1)
    .describe("Which part of a long post to start at. The first answer says how many there are."),
  heading: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Start at the section with this heading, and count the parts from there."),
});
export type PictureRequest = z.infer<typeof PictureRequest>;

export interface Pictures {
  parts: number;
  /** JPEGs in base64. */
  pictures: string[];
}

/** The heading that says exactly this, or the first that has it in it. Case and quotes can differ. */
export function findHeading<T extends { text: string }>(headings: T[], wanted: string) {
  const plain = (text: string) =>
    text
      .toLowerCase()
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'")
      .replace(/^#+\s*|[*_`]/g, "")
      .trim();
  const text = plain(wanted);
  return (
    headings.find((heading) => plain(heading.text) === text) ??
    headings.find((heading) => plain(heading.text).includes(text))
  );
}

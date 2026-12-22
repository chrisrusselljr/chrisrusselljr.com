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
});

export interface Pictures {
  parts: number;
  /** JPEGs in base64. */
  pictures: string[];
}

import { z } from "zod";

/** Which karaoke to make: the music only, or with the singer's voice. */
export const versionSchema = z.enum(["music", "vocals"]);
export type Version = z.infer<typeof versionSchema>;

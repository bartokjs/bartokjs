// What the guide's examples import as "./schemas.ts".
import { z } from "zod";

export const NewLink = z.object({
	url: z.url(),
	slug: z.string().min(3).max(40).optional(),
});

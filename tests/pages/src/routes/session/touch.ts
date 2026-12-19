import { serverMutation } from "@bartokjs/pages";

// Behind the layout of this folder, which asks for a session: whichever
// page it is called from.
export const touch = serverMutation(() => "touched");

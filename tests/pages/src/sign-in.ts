import { empty } from "bartokjs";
import { serverForm } from "@bartokjs/pages";

// Signs the reader in again. It is outside the folder of the pages, so it
// is behind the root layout alone: it runs for a form that is sent from a
// page of `routes/session` too, before that folder's layout refuses the
// request for having no session.
export const signIn = serverForm(() =>
	empty({
		status: 303,
		headers: { location: "/session", "set-cookie": "session=in; Path=/" },
	}),
);

// The guestbook's entries, kept by the server for as long as it runs. A
// page's module imports this for its load and for its server form alone,
// so the browser is given nothing of it.
export interface Entry {
	name: string;
	text: string;
}

export const entries: Entry[] = [];

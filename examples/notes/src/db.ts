// A store in memory, standing in for a database.

export interface User {
	id: number;
	name: string;
}

export interface Note {
	id: number;
	authorId: number;
	title: string;
	body: string;
	createdAt: string;
}

export type Db = ReturnType<typeof createDb>;

export function createDb() {
	const users: User[] = [
		{ id: 1, name: "alice" },
		{ id: 2, name: "bob" },
	];
	const tokens = new Map([
		["alice-token", 1],
		["bob-token", 2],
	]);
	const notes = new Map<number, Note>();
	let nextId = 1;

	return {
		users: {
			byToken(token: string): User | null {
				const id = tokens.get(token);
				return users.find((user) => user.id === id) ?? null;
			},
		},
		notes: {
			list(page: { limit: number; offset: number }) {
				const all = [...notes.values()].reverse();
				return {
					notes: all.slice(page.offset, page.offset + page.limit),
					total: all.length,
				};
			},
			get(id: number): Note | null {
				return notes.get(id) ?? null;
			},
			create(authorId: number, input: { title: string; body: string }): Note {
				const note: Note = {
					id: nextId++,
					authorId,
					...input,
					createdAt: new Date().toISOString(),
				};
				notes.set(note.id, note);
				return note;
			},
			delete(id: number): void {
				notes.delete(id);
			},
		},
	};
}

// What the guide's examples import as "./users.ts".
import type { BartokRequest } from "bartokjs";

export interface User {
	name: string;
	role: "admin" | "member";
}

/** The user who sent the request, or `null` if they aren't signed in. */
export function findUser(request: BartokRequest): User | null {
	const name = request.headers.get("authorization");
	return name ? { name, role: name === "admin" ? "admin" : "member" } : null;
}

/** The user with that name, if the password is theirs. */
export async function checkPassword(
	name: string,
	password: string,
): Promise<User | null> {
	return password === "secret" ? { name, role: "member" } : null;
}

/** The user that an API token was made for. */
export async function findUserByToken(token: string): Promise<User | null> {
	return token === "t0k3n" ? { name: "script", role: "member" } : null;
}

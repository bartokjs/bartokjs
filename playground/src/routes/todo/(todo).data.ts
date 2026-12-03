import { json } from "@bartokjs/bartok";
import { readAllTodos } from "../../crud.ts";

export function load() {
	return json({ todos: readAllTodos() });
}

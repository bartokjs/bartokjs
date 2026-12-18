import { useState } from "preact/hooks";
import { Todo } from "./Todo.tsx";
import css from "./page.module.css";
import { readAllTodos } from "../../crud.ts";
import { useNavigationBlocker } from "@bartokjs/preact";
import type { Levels } from "../../routes.gen.ts";

type Level = Levels["todo/(todo).page"];

export function serverLoad() {
	return { todos: readAllTodos() };
}

// From the data of the page, as its component is.
export const head: Level["head"] = ({ todos }) => ({
	title: `Todo (${todos.length}) | Rakkas demo`,
});

export default function TodoPage(props: Level["props"]) {
	const { todos } = props;

	// eslint-disable-next-line no-console
	console.log("Rendering with", props);

	const [text, setText] = useState("");

	// What was typed and not added would be lost with the page.
	const blocker = useNavigationBlocker(text !== "");

	// const { mutate: create } = useServerSideMutation(
	// 	async () => {
	// 		createTodo({ text, done: false });
	// 	},
	// 	{
	// 		onSuccess() {
	// 			client.invalidateQueries("todos");
	// 		},
	// 	},
	// );

	return (
		<main>
			<h1>Todo</h1>

			<p>This is a simple todo application that demonstrates data fetching.</p>

			<ul className={css.todoList}>
				{todos.map((todo) => (
					<Todo key={todo.id} todo={todo} />
				))}
			</ul>

			<p className={css.p}>
				<input
					className={css.input}
					value={text}
					onInput={(e) => setText(e.currentTarget.value)}
				/>

				<button
					type="button"
					className={css.addButton}
					disabled={!text}
					// onClick={() => create()}
				>
					Add
				</button>
			</p>

			{blocker.isBlocking && (
				<p role="alertdialog" className={css.p}>
					Leave without adding “{text}”?{" "}
					<button type="button" onClick={blocker.leave}>
						Leave
					</button>{" "}
					<button type="button" onClick={blocker.stay}>
						Stay
					</button>
				</p>
			)}
		</main>
	);
}

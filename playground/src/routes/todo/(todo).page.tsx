import { useState } from "preact/hooks";
import { Todo } from "./Todo.tsx";
import css from "./page.module.css";
import type { TodoItem } from "../../crud";

export default function TodoPage(props: { todos: TodoItem[] }) {
	const { todos } = props;

	// eslint-disable-next-line no-console
	console.log("Rendering with", props);

	const [text, setText] = useState("");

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
		</main>
	);
}

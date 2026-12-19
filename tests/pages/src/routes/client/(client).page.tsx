import { useState } from "react";
import styles from "./styles.module.css";

export const head = { title: "A page of the browser" };

// Nothing of the server: its document is a shell, and the browser renders
// it without asking for anything.
export default function ClientPage() {
	const [count, setCount] = useState(0);

	return (
		<main>
			<h1 className={styles.title}>Rendered in a browser</h1>
			<button onClick={() => setCount(count + 1)}>Clicked: {count}</button>
		</main>
	);
}

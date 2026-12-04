import { describe, expect, test } from "vitest";
import { createFormData, KeepingFormData } from "./keeping-form-data.ts";
import { StoredFile } from "./stored-file.ts";

const storedFile = (name: string, content = "stored") =>
	new StoredFile({
		name,
		type: "text/plain",
		size: content.length,
		async *open(start, end) {
			yield await Promise.resolve(
				new TextEncoder().encode(content.slice(start, end)),
			);
		},
	});

// A form as a list that can be compared: a file by what it is.
async function listed(form: FormData): Promise<unknown[]> {
	const list = [];
	for (const [name, value] of form) {
		list.push(
			typeof value === "string"
				? [name, value]
				: [name, "file", value.name, value.type, await value.text()],
		);
	}
	return list;
}

describe("KeepingFormData", () => {
	test("is a FormData", () => {
		const form = new KeepingFormData();
		expect(form).toBeInstanceOf(FormData);
		expect(Object.prototype.toString.call(form)).toBe("[object FormData]");
	});

	test("gives back the very file that it was given", async () => {
		const form = new KeepingFormData();
		const file = storedFile("a.txt");
		const other = storedFile("b.txt");
		form.append("title", "Hello");
		form.append("file", file);
		form.append("file", other);

		expect(form.get("file")).toBe(file);
		expect(form.getAll("file")).toEqual([file, other]);
		expect(form.getAll("file")[1]).toBe(other);
		expect([...form.values()][1]).toBe(file);
		expect([...form][2]![1]).toBe(other);
		expect(Object.fromEntries(form).file).toBe(other);
		expect((form.get("file") as File).size).toBe(6);
		expect(await (form.get("file") as File).text()).toBe("stored");

		const seen: unknown[] = [];
		form.forEach((value, name, parent) => seen.push([name, value, parent]));
		expect(seen[1]).toEqual(["file", file, form]);
		expect((seen[1] as unknown[])[1]).toBe(file);
	});

	// The same things are done to it and to the runtime's own, and the two
	// have to say the same afterwards.
	test("does what the runtime's own FormData does", async () => {
		let seed = 7;
		const random = (below: number) => {
			seed = (seed * 1103515245 + 12345) & 0x7fffffff;
			return seed % below;
		};

		const names = ["a", "b", "c", "1"];
		const values: (() => string | Blob)[] = [
			() => "text",
			() => "",
			() => new Blob(["blob"], { type: "text/x-blob" }),
			() => new File(["file"], "f.txt", { type: "text/x-file" }),
			() => 42 as unknown as string,
			() => null as unknown as string,
		];

		for (let round = 0; round < 200; round++) {
			const ours = new KeepingFormData();
			const theirs = new FormData();

			for (let step = 0; step < 12; step++) {
				const name = names[random(names.length)]!;
				const value = values[random(values.length)]!();
				const filename = random(4) === 0 ? "renamed.bin" : undefined;
				const operation = random(10);

				for (const form of [ours, theirs]) {
					if (operation < 5) {
						if (value instanceof Blob && filename !== undefined) {
							form.append(name, value, filename);
						} else form.append(name, value);
					} else if (operation < 8) {
						if (value instanceof Blob && filename !== undefined) {
							form.set(name, value, filename);
						} else form.set(name, value);
					} else {
						form.delete(name);
					}
				}

				expect(ours.has(name), `round ${round}`).toBe(theirs.has(name));
			}

			expect(await listed(ours), `round ${round}`).toEqual(
				await listed(theirs),
			);
			expect([...ours.keys()]).toEqual([...theirs.keys()]);
			expect(ours.getAll("a").length).toBe(theirs.getAll("a").length);
			expect(typeof ours.get("b")).toBe(typeof theirs.get("b"));
			expect(ours.get("missing")).toBe(null);

			// What reads the form underneath finds the same too.
			expect(
				(await new Response(ours).text()).replace(/-+formdata-\S+/g, "--"),
			).toBe(
				(await new Response(theirs).text()).replace(/-+formdata-\S+/g, "--"),
			);
		}
	});

	test("keeps the place of the first when a name is set again", () => {
		const form = new KeepingFormData();
		form.append("a", "1");
		form.append("b", "2");
		form.append("a", "3");
		form.set("a", "4");
		expect([...form]).toEqual([
			["a", "4"],
			["b", "2"],
		]);
	});
});

describe("createFormData", () => {
	test("gives a FormData that keeps a stored file", async () => {
		const form = createFormData();
		const file = storedFile("a.txt");
		form.append("file", file);

		expect(form).toBeInstanceOf(FormData);
		expect(form.get("file")).toBe(file);
		expect((form.get("file") as File).size).toBe(6);
		expect(await (form.get("file") as File).text()).toBe("stored");
	});

	test("on Node that is the runtime's own", () => {
		expect(createFormData()).not.toBeInstanceOf(KeepingFormData);
	});
});

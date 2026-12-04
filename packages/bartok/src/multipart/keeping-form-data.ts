// A `FormData` for files that are not in memory.
//
// A `FormData` is to give back the `File` that it was given. Node's and
// Deno's do. Bun's (1.4.5) copies the memory behind the file and gives a
// new, plain `File` of it, which for a `StoredFile` is an empty one, of the
// size 0: a schema's limit on a file's size then lets anything through.
//
// So there is a `FormData` that keeps what it is given, and Bun gets it.
// The other runtimes get their own, which is right there. This is a choice
// by runtime where the wrong one is wrong, not slow, so the one that keeps
// is tested on every runtime against the runtime's own.

// A string or a `File`, as the types of the runtime at hand have them.
type EntryValue = NonNullable<ReturnType<FormData["get"]>>;

type Entry = [name: string, value: EntryValue];

// What `append` and `set` make of a value, by the standard.
function entryValue(value: unknown, filename?: string): EntryValue {
	return fileOrString(value, filename) as EntryValue;
}

function fileOrString(value: unknown, filename?: string): string | File {
	if (!(value instanceof Blob)) return String(value);

	if (!(value instanceof File)) {
		return new File([value], filename ?? "blob", { type: value.type });
	}

	// Another name makes another file, which for a file that is not in
	// memory is an empty one. Nothing here does this.
	if (filename !== undefined) {
		return new File([value], filename, {
			type: value.type,
			lastModified: value.lastModified,
		});
	}

	return value;
}

/**
 * A `FormData` that gives back the very objects that it was given, kept in
 * a list of its own. It is a `FormData` to `instanceof` and to all that
 * reads one through its methods.
 *
 * It also writes to the `FormData` underneath, so what reads that instead
 * (on Bun, a `Response` or a `fetch()` that is given the form as its body)
 * finds the strings and the files that are in memory, and files without
 * content for those that are not.
 */
export class KeepingFormData extends FormData {
	#entries: Entry[] = [];

	override append(name: string, value: string | Blob, filename?: string): void {
		const entry = entryValue(value, filename);
		super.append(name, entry as string);
		this.#entries.push([String(name), entry]);
	}

	override set(name: string, value: string | Blob, filename?: string): void {
		const entry = entryValue(value, filename);
		super.set(name, entry as string);

		// The first of the name is replaced where it is, and the others go.
		name = String(name);
		const entries = this.#entries;
		const first = entries.findIndex(([key]) => key === name);
		if (first === -1) {
			entries.push([name, entry]);
			return;
		}

		entries[first] = [name, entry];
		this.#entries = entries.filter(
			([key], index) => key !== name || index === first,
		);
	}

	override delete(name: string): void {
		super.delete(name);
		name = String(name);
		this.#entries = this.#entries.filter(([key]) => key !== name);
	}

	override get(name: string): EntryValue | null {
		name = String(name);
		return this.#entries.find(([key]) => key === name)?.[1] ?? null;
	}

	override getAll(name: string): EntryValue[] {
		name = String(name);
		return this.#entries.filter(([key]) => key === name).map(([, v]) => v);
	}

	override has(name: string): boolean {
		name = String(name);
		return this.#entries.some(([key]) => key === name);
	}

	// The types have these as properties, so that is what they are here.

	override forEach = (
		callback: (value: EntryValue, key: string, parent: FormData) => void,
		thisArg?: unknown,
	): void => {
		for (const [name, value] of this.#entries) {
			callback.call(thisArg, value, name, this);
		}
	};

	override entries = (): ReturnType<FormData["entries"]> =>
		this.#entries
			.map(([name, value]): [string, EntryValue] => [name, value])
			.values() as ReturnType<FormData["entries"]>;

	override keys = (): ReturnType<FormData["keys"]> =>
		this.#entries.map(([name]) => name).values() as ReturnType<
			FormData["keys"]
		>;

	override values = (): ReturnType<FormData["values"]> =>
		this.#entries.map(([, value]) => value).values() as ReturnType<
			FormData["values"]
		>;

	override [Symbol.iterator] = (): ReturnType<FormData["entries"]> =>
		this.entries();
}

/**
 * A new, empty `FormData` that gives back the files that it is given, also
 * a `StoredFile`: the runtime's own where that does, and one that keeps
 * them where it does not, which is Bun.
 */
export const createFormData: () => FormData =
	"Bun" in globalThis ? () => new KeepingFormData() : () => new FormData();

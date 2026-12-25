import {
	chmod,
	mkdir,
	readdir,
	readFile,
	rm,
	stat,
	utimes,
	writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { storageChecks } from "../multipart/storage-checks.ts";
import { storedFile } from "../multipart/stored-file-response.ts";
import { FILE, type FileBody } from "../response.ts";
import { diskStorage } from "./disk-storage.ts";
import { diskUnderTest, removeScratch, scratch } from "./fixture-main.ts";

afterAll(removeScratch);

const encoder = new TextEncoder();

async function* textOf(text: string): AsyncGenerator<Uint8Array> {
	yield await Promise.resolve(encoder.encode(text));
}

describe("the disk storage", () => {
	test.each(Object.entries(storageChecks(() => diskUnderTest())))(
		"%s",
		(_, check) => check(),
	);
});

describe("the disk storage with a temporary directory of its own", () => {
	test.each(
		Object.entries(
			storageChecks(async () => {
				const root = await scratch();
				return diskUnderTest({
					directory: join(root, "kept"),
					temporaryDirectory: join(root, "incoming"),
				});
			}),
		),
	)("%s", (_, check) => check());
});

describe("what is on the disk", () => {
	test("a file says where it is, and its response's body is that file", async () => {
		const { storage, directory } = await diskUnderTest();
		const request = { method: "GET", headers: new Headers() };

		const file = await storage.store(textOf("the content"), {
			name: "cover.png",
			type: "image/png",
		});
		expect(file["~path"]).toBe(join(directory, ".tmp", file.key));
		expect(() => storedFile(request, file)).toThrow(TypeError);

		await file.keep();
		const path = join(directory, file.key);
		expect(file["~path"]).toBe(path);
		expect((storedFile(request, file).body as FileBody)[FILE]).toEqual({
			path,
			start: 0,
			end: 10,
			whole: true,
		});

		const found = (await storage.get(file.key))!;
		expect(found["~path"]).toBe(path);
		const part = storedFile(
			{ method: "GET", headers: new Headers({ range: "bytes=4-" }) },
			found,
		);
		expect((part.body as FileBody)[FILE]).toEqual({
			path,
			start: 4,
			end: 10,
			whole: false,
		});
		// By the time that the directory says, so the same for every request.
		expect(part.headers.get("etag")).toBe(
			storedFile(request, (await storage.get(file.key))!).headers.get("etag"),
		);
	});

	test("a file is in the temporary directory until it is kept, and then in the directory with its name beside it", async () => {
		const { storage, directory } = await diskUnderTest();

		const file = await storage.store(textOf("the content"), {
			name: "../cover.png",
			type: "image/png",
		});

		expect(file.key).toMatch(/^[0-9a-f-]{36}$/);
		expect(await readdir(directory)).toEqual([".tmp"]);
		expect(await readdir(join(directory, ".tmp"))).toEqual([file.key]);
		expect(await readFile(join(directory, ".tmp", file.key), "utf8")).toBe(
			"the content",
		);

		await file.keep();

		expect((await readdir(directory)).sort()).toEqual(
			[".tmp", file.key, `${file.key}.json`].sort(),
		);
		expect(await readdir(join(directory, ".tmp"))).toEqual([]);
		expect(await readFile(join(directory, file.key), "utf8")).toBe(
			"the content",
		);
		expect(
			JSON.parse(await readFile(join(directory, `${file.key}.json`), "utf8")),
		).toEqual({ name: "../cover.png", type: "image/png" });
	});

	test("the directories are made when they are not there, however deep", async () => {
		const root = await scratch();
		const directory = join(root, "a", "b", "c");

		const storage = diskStorage({ directory });
		// Not before a file is stored.
		expect(await readdir(root)).toEqual([]);

		await storage.store(textOf("x"), { name: "x" });
		expect(await readdir(directory)).toEqual([".tmp"]);
	});

	test("a relative directory is one from where the program was when the storage was made", async () => {
		const root = await scratch();
		const before = process.cwd();
		process.chdir(root);
		let storage;
		try {
			storage = diskStorage({ directory: "uploads" });
		} finally {
			process.chdir(before);
		}

		await storage.store(textOf("x"), { name: "x" });
		expect(await readdir(join(root, "uploads"))).toEqual([".tmp"]);
	});

	test("a kept file without what says its name has its key as its name", async () => {
		const { storage, directory } = await diskUnderTest();
		const file = await storage.store(textOf("x"), { name: "x.txt" });
		await file.keep();

		await rm(join(directory, `${file.key}.json`));
		const bare = (await storage.get(file.key))!;
		expect([bare.name, bare.type, await bare.text()]).toEqual([
			file.key,
			"",
			"x",
		]);

		// Nor is one that was not written whole a reason to give no file.
		await writeFile(join(directory, `${file.key}.json`), '{"name": "x.t');
		expect((await storage.get(file.key))!.name).toBe(file.key);

		await writeFile(join(directory, `${file.key}.json`), '{"name": 7}');
		expect((await storage.get(file.key))!.name).toBe(file.key);
	});

	test("a directory that has the name of a key is no file", async () => {
		const { storage, directory } = await diskUnderTest();
		const key = "11111111-1111-4111-8111-111111111111";
		await mkdir(join(directory, key), { recursive: true });

		expect(await storage.get(key)).toBeUndefined();
	});

	test("when a kept file was changed is what the disk says", async () => {
		const { storage, directory } = await diskUnderTest();
		const file = await storage.store(textOf("x"), { name: "x" });
		await file.keep();

		const then = new Date("2020-02-02T02:02:02Z");
		await utimes(join(directory, file.key), then, then);

		expect((await storage.get(file.key))!.lastModified).toBe(then.getTime());
	});
});

describe("keep() that fails", () => {
	test("leaves the file temporary, with nothing beside where it was to go, and can be tried again", async () => {
		const { storage, directory } = await diskUnderTest();
		const file = await storage.store(textOf("x"), { name: "x" });
		// Something is in the way: a directory that is not empty.
		await mkdir(join(directory, file.key, "in the way"), { recursive: true });

		await expect(file.keep()).rejects.toThrow();

		expect(file.kept).toBe(false);
		expect(await readdir(join(directory, ".tmp"))).toEqual([file.key]);
		expect((await readdir(directory)).sort()).toEqual(
			[".tmp", file.key].sort(),
		);
		expect(await file.text()).toBe("x");

		await rm(join(directory, file.key), { recursive: true });
		await file.keep();

		expect(file.kept).toBe(true);
		expect(await (await storage.get(file.key))!.text()).toBe("x");
	});
});

describe("sweep()", () => {
	test("leaves alone what is not the storage's own, and the kept files", async () => {
		const { storage, directory } = await diskUnderTest();
		const file = await storage.store(textOf("x"), { name: "x" });
		const kept = await storage.store(textOf("y"), { name: "y" });
		await kept.keep();
		await writeFile(join(directory, ".tmp", "README"), "not an upload");
		await mkdir(join(directory, ".tmp", "a directory"));

		const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
		for (const name of [file.key, "README"]) {
			await utimes(join(directory, ".tmp", name), old, old);
		}
		await utimes(join(directory, kept.key), old, old);

		// By the default age, an hour.
		expect(await storage.sweep()).toBe(1);
		expect((await readdir(join(directory, ".tmp"))).sort()).toEqual([
			"README",
			"a directory",
		]);
		expect(await storage.get(kept.key)).toBeDefined();
	});

	test("a file that is still written to is as young as its last chunk", async () => {
		const { storage, directory } = await diskUnderTest();
		let swept = -1;
		const slow = async function* () {
			yield encoder.encode("first");
			const [name] = await readdir(join(directory, ".tmp"));
			const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
			await utimes(join(directory, ".tmp", name!), old, old);
			yield encoder.encode(" second");
			swept = await storage.sweep();
		};

		const file = await storage.store(slow(), { name: "slow" });

		expect(swept).toBe(0);
		expect(await file.text()).toBe("first second");
	});

	test("is nothing where nothing was stored yet", async () => {
		const { storage } = await diskUnderTest();

		expect(await storage.sweep(0)).toBe(0);
	});
});

describe("what cannot be removed after a stream failed", () => {
	const root = process.getuid?.() === 0;

	test.skipIf(root || process.platform === "win32")(
		"is reported, and the error of the stream is what is thrown",
		async () => {
			const reported: unknown[] = [];
			const { storage, directory } = await diskUnderTest({
				onUnhandledError: (error) => reported.push(error),
			});
			await storage.store(textOf("x"), { name: "first" });
			const temporary = join(directory, ".tmp");

			const failure = new Error("The stream failed");
			const failing = async function* () {
				yield encoder.encode("half");
				// Nothing can be taken out of the directory any more.
				await chmod(temporary, 0o500);
				throw failure;
			};

			try {
				await expect(storage.store(failing(), { name: "half" })).rejects.toBe(
					failure,
				);
			} finally {
				await chmod(temporary, 0o700);
			}

			expect(reported).toHaveLength(1);
			expect((reported[0] as { code?: string }).code).toBe("EACCES");
			expect((await stat(temporary)).isDirectory()).toBe(true);
		},
	);
});

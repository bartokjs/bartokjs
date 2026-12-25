// What the fixtures of the disk storage run, each inside its runtime: the
// checks that every storage is to pass, and a form whose files go to a
// directory behind `serve()`. The tests start a fixture and read what it
// prints.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bartok } from "../http.ts";
import { parseFormData } from "../multipart/parse-form-data.ts";
import {
	patterned,
	storageChecks,
	type StorageUnderTest,
} from "../multipart/storage-checks.ts";
import { storedFile } from "../multipart/stored-file-response.ts";
import { StoredFile } from "../multipart/stored-file.ts";
import { BartokResponse, json } from "../response.ts";
import {
	originOf,
	QUIET,
	runChecks,
	within,
	type Check,
	type Runtime,
} from "../serve/fixture-main.ts";
import type { ServeFn } from "../serve/serve-interface.ts";
import { diskStorage, type DiskStorageOptions } from "./disk-storage.ts";

const made: string[] = [];

/** A directory of its own for a test, which `removeScratch` takes away. */
export async function scratch(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "bartok-disk-"));
	made.push(directory);
	return directory;
}

export async function removeScratch(): Promise<void> {
	for (const directory of made.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
}

function same(a: Uint8Array, b: Uint8Array, what: string): void {
	assert.equal(a.length, b.length, `${what}: the length`);
	assert.ok(
		a.every((byte, i) => byte === b[i]),
		`${what}: the bytes`,
	);
}

const namesIn = (directory: string) =>
	readdir(directory).catch(() => [] as string[]);

/** A storage in a directory of its own, with what the checks count. */
export async function diskUnderTest(
	options: Partial<DiskStorageOptions> = {},
): Promise<
	StorageUnderTest & { directory: string; temporaryDirectory: string }
> {
	const directory = options.directory ?? join(await scratch(), "files");
	const temporaryDirectory =
		options.temporaryDirectory ?? join(directory, ".tmp");

	return {
		directory,
		temporaryDirectory,
		storage: diskStorage({ ...options, directory }),
		temporary: async () => (await namesIn(temporaryDirectory)).length,
		// With what says its name, a kept file is two.
		kept: async () => {
			const names = (await namesIn(directory)).filter(
				(name) => name !== ".tmp",
			);
			const files = names.filter((name) => !name.endsWith(".json"));
			assert.deepEqual(
				names.filter((name) => name.endsWith(".json")).sort(),
				files.map((name) => name + ".json").sort(),
				"a file beside each kept file, and no other",
			);
			return files.length;
		},
	};
}

const checks: Record<string, Check> = {
	...storageChecks(() => diskUnderTest()),

	"a form's files go to the directory, and what is not kept does not stay":
		async (serve) => {
			const under = await diskUnderTest();
			const { storage } = under;

			const app = bartok()
				.post(
					"/articles",
					parseFormData({
						files: ["cover", "draft"],
						storage,
						maxFileSize: 8 * 1024 * 1024,
					}),
					async ({ body }) => {
						const cover = StoredFile.from(body.get("cover"));
						const during = [await under.temporary(), await under.kept()];
						await cover.keep();
						return json({
							key: cover.key,
							cover: [cover.name, cover.type, cover.size],
							draft: StoredFile.from(body.get("draft")).size,
							unexpected: body.has("unexpected"),
							title: body.get("title"),
							during,
						});
					},
				)
				.get("/covers/{key}", async ({ params, request }) => {
					const file = await storage.get(params.key);
					if (!file) return json(null, { status: 404 });
					const from = Number(
						new URLSearchParams(request.queryString).get("from") ?? 0,
					);
					return new BartokResponse(file.slice(from).stream(), {
						headers: { "content-type": file.type, "x-name": file.name },
					});
				})
				.get("/sent/{key}", async ({ params, request }) => {
					const file = await storage.get(params.key);
					if (!file) return json(null, { status: 404 });
					return storedFile(request, file, { download: true });
				});
			const server = serve(app, QUIET);
			await server.ready;
			const origin = originOf(server);

			const cover = patterned(3 * 1024 * 1024 + 77);
			const form = new FormData();
			form.append("title", "A title");
			form.append(
				"cover",
				new File([cover as Uint8Array<ArrayBuffer>], "cover.png", {
					type: "image/png",
				}),
			);
			form.append("unexpected", new File(["x".repeat(5000)], "x.bin"));
			form.append("draft", new File(["not kept"], "draft.txt"));

			const response = await within(
				fetch(`${origin}/articles`, { method: "POST", body: form }),
				8000,
				"the response",
			);
			assert.equal(response.status, 200);
			const answer = (await response.json()) as { key: string };
			assert.deepEqual(answer, {
				key: answer.key,
				cover: ["cover.png", "image/png", cover.length],
				draft: 8,
				unexpected: false,
				title: "A title",
				// The cover and the draft, and not what came in another field.
				during: [2, 0],
			});

			// The draft is removed behind the response.
			for (let i = 0; i < 100 && (await under.temporary()) > 0; i++) {
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			assert.deepEqual([await under.temporary(), await under.kept()], [0, 1]);

			const whole = await fetch(`${origin}/covers/${answer.key}`);
			assert.equal(whole.headers.get("content-type"), "image/png");
			assert.equal(whole.headers.get("x-name"), "cover.png");
			const bytes = new Uint8Array(await whole.arrayBuffer());
			assert.equal(bytes.length, cover.length);
			assert.ok(bytes.every((byte, i) => byte === cover[i]));

			const from = cover.length - 100_000;
			const tail = new Uint8Array(
				await (
					await fetch(`${origin}/covers/${answer.key}?from=${from}`)
				).arrayBuffer(),
			);
			assert.equal(tail.length, 100_000);
			assert.ok(tail.every((byte, i) => byte === cover[from + i]));

			assert.equal((await fetch(`${origin}/covers/..%2F.tmp`)).status, 404);

			// The same file as `storedFile()` sends it, which the runtime's
			// adapter reads from the directory by its path.
			const sent = await fetch(`${origin}/sent/${answer.key}`);
			assert.equal(sent.status, 200);
			assert.equal(sent.headers.get("content-type"), "image/png");
			assert.equal(sent.headers.get("content-length"), String(cover.length));
			assert.equal(
				sent.headers.get("content-disposition"),
				'attachment; filename="cover.png"',
			);
			same(new Uint8Array(await sent.arrayBuffer()), cover, "the whole file");

			const part = await fetch(`${origin}/sent/${answer.key}`, {
				headers: { range: `bytes=${from}-${from + 999}` },
			});
			assert.equal(part.status, 206);
			assert.equal(
				part.headers.get("content-range"),
				`bytes ${from}-${from + 999}/${cover.length}`,
			);
			same(
				new Uint8Array(await part.arrayBuffer()),
				cover.subarray(from, from + 1000),
				"a part",
			);

			const again = await fetch(`${origin}/sent/${answer.key}`, {
				headers: { "if-none-match": sent.headers.get("etag")! },
			});
			assert.equal(again.status, 304);
			await again.arrayBuffer();

			const head = await fetch(`${origin}/sent/${answer.key}`, {
				method: "HEAD",
			});
			assert.equal(head.headers.get("content-length"), String(cover.length));
			await head.arrayBuffer();

			await within(server.close({ force: true }), 2000, "close()");
		},

	"a form over a limit leaves nothing in the directory": async (serve) => {
		const under = await diskUnderTest();
		const app = bartok().post(
			"/articles",
			parseFormData({
				files: ["first", "second"],
				storage: under.storage,
				maxFileSize: 100_000,
			}),
			() => json(null),
		);
		const server = serve(app, QUIET);
		await server.ready;

		const form = new FormData();
		form.append("first", new File(["fits"], "first.txt"));
		form.append(
			"second",
			new File([patterned(400_000) as Uint8Array<ArrayBuffer>], "second.bin"),
		);

		const response = await within(
			fetch(`${originOf(server)}/articles`, { method: "POST", body: form }),
			5000,
			"the response",
		);
		assert.equal(response.status, 413);
		await response.arrayBuffer();

		for (let i = 0; i < 100 && (await under.temporary()) > 0; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		assert.deepEqual([await under.temporary(), await under.kept()], [0, 0]);

		await within(server.close({ force: true }), 2000, "close()");
	},
};

/** The names of the checks, for the tests to have one test for each. */
export const CHECKS = Object.keys(checks);

export async function main(serve: ServeFn, runtime: Runtime): Promise<never> {
	// The checks end the program themselves, so the directories go first.
	const last = CHECKS.at(-1)!;
	const all: Record<string, Check> = {
		...checks,
		[last]: async (...args) => {
			try {
				await checks[last]!(...args);
			} finally {
				await removeScratch();
			}
		},
	};
	return runChecks(all, serve, runtime);
}

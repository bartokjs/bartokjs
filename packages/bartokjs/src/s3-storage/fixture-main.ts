// What the fixtures of the S3 storage run, each inside its runtime: the
// checks that every storage is to pass, against the S3 in memory of
// `fake-s3.ts`, and against each real service that the environment names.
// The tests start a fixture and read what it prints.
//
// `BARTOK_TEST_S3` names the services, as JSON:
//
//     [{ "name": "minio", "endpoint": "http://127.0.0.1:9000",
//        "region": "us-east-1", "bucket": "bartok-test",
//        "accessKeyId": "…", "secretAccessKey": "…" }]
//
// With `"uploadsByPrefix": false` for a service that does not list the
// uploads that were begun under a prefix, as MinIO does not.
import {
	storageChecks,
	type StorageUnderTest,
} from "../multipart/storage-checks.ts";
import { runChecks, type Check, type Runtime } from "../serve/fixture-main.ts";
import type { ServeFn } from "../serve/serve-interface.ts";
import { fakeS3, type FakeS3 } from "./fake-s3.ts";
import { s3Storage, type S3StorageOptions } from "./s3-storage.ts";
import { EMPTY_HASH, encodePath, encodeQuery, sign } from "./sigv4.ts";

export interface S3Target {
	name: string;
	endpoint: string;
	region: string;
	bucket: string;
	accessKeyId: string;
	secretAccessKey: string;
	uploadsByPrefix?: boolean;
}

/** The real services that the environment names. */
export const REAL_TARGETS: S3Target[] = JSON.parse(
	process.env.BARTOK_TEST_S3 || "[]",
) as S3Target[];

let fake: Promise<FakeS3> | undefined;

/** The S3 in memory, started when it is first asked for. */
export const theFake = () => (fake ??= fakeS3());

export async function fakeTarget(): Promise<S3Target> {
	const { endpoint, region, bucket, credentials } = await theFake();
	return { name: "fake", endpoint, region, bucket, ...credentials };
}

const MEBIBYTE = 1024 * 1024;

/** A file that is three parts of the least size that a part may have. */
export const LARGE_SIZE = 11 * MEBIBYTE + 77;

// A request of the tests' own, signed.
async function ask(
	target: S3Target,
	pairs: [string, string][],
): Promise<string> {
	const url = new URL(target.endpoint);
	const path = encodePath(`/${target.bucket}`);
	const query = encodeQuery(pairs);
	const headers = await sign({
		method: "GET",
		host: url.host,
		path,
		query,
		headers: {},
		payloadHash: EMPTY_HASH,
		credentials: target,
		region: target.region,
		now: new Date(),
	});
	delete headers.host;
	const response = await fetch(`${url.origin}${path}?${query}`, { headers });
	const text = await response.text();
	if (!response.ok) throw new Error(`${response.status}: ${text}`);
	return text;
}

const keysIn = (xml: string) =>
	Array.from(xml.matchAll(/<Key>([^<]*)<\/Key>/g), (match) => match[1]!);

/** The keys of the objects under a prefix. */
export async function objectsUnder(
	target: S3Target,
	prefix: string,
): Promise<string[]> {
	return keysIn(
		await ask(target, [
			["list-type", "2"],
			["prefix", prefix],
		]),
	);
}

/** The keys of the uploads that were begun under a prefix. */
export async function uploadsUnder(
	target: S3Target,
	prefix: string,
): Promise<string[]> {
	const pairs: [string, string][] = [["uploads", ""]];
	if (target.uploadsByPrefix !== false) pairs.push(["prefix", prefix]);
	return keysIn(await ask(target, pairs)).filter((key) =>
		key.startsWith(prefix),
	);
}

/** A storage under a prefix of its own, with what the checks count. */
export function s3UnderTest(
	target: S3Target,
	options: Partial<S3StorageOptions> = {},
): StorageUnderTest & { prefix: string; temporaryPrefix: string } {
	const prefix = options.prefix ?? `test/${crypto.randomUUID()}/`;
	const temporaryPrefix = options.temporaryPrefix ?? prefix + "tmp/";

	return {
		prefix,
		temporaryPrefix,
		storage: s3Storage({
			endpoint: target.endpoint,
			region: target.region,
			bucket: target.bucket,
			credentials: target,
			partSize: 5 * MEBIBYTE,
			...options,
			prefix,
		}),
		temporary: async () =>
			(await objectsUnder(target, temporaryPrefix)).length +
			(await uploadsUnder(target, temporaryPrefix)).length,
		kept: async () =>
			(await objectsUnder(target, prefix)).filter(
				(key) => !key.startsWith(temporaryPrefix),
			).length,
	};
}

/** The checks of a storage, against a service. */
export function checksFor(
	name: string,
	target: () => Promise<S3Target>,
	real: boolean,
): Record<string, () => Promise<void>> {
	const checks = storageChecks(async () => s3UnderTest(await target()), {
		largeSize: LARGE_SIZE,
		// A real service may say when a file was changed in whole seconds.
		coarseClock: real,
	});

	return Object.fromEntries(
		Object.entries(checks).map(([check, run]) => [`${name}: ${check}`, run]),
	);
}

const checks: Record<string, Check> = {
	...checksFor("the S3 in memory", fakeTarget, false),
	...Object.assign(
		{},
		...REAL_TARGETS.map((target) =>
			checksFor(target.name, () => Promise.resolve(target), true),
		),
	),
};

/** The names of the checks, for the tests to have one test for each. */
export const CHECKS = Object.keys(checks);

export function main(serve: ServeFn, runtime: Runtime): Promise<never> {
	return runChecks(checks, serve, runtime);
}

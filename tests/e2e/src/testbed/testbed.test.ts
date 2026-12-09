// The testbed on every platform that can be started here, each in its
// turn. With `TEST_HOST` it is run against what is there already in their
// place, as what `TEST_PLATFORM` names: a deployment, or a server that was
// started by hand.
import { afterAll, beforeAll, describe } from "vitest";
import type { Target } from "./launch.ts";
import { platformNamed, platforms } from "./platforms.ts";
import { describeTestbed } from "./tests.ts";

const host = process.env.TEST_HOST;

if (host) {
	const platform = platformNamed(process.env.TEST_PLATFORM);
	const target: Target = { origin: host.replace(/\/+$/, ""), fetch };

	// Over a network a request fails now and then.
	describe(`${platform.title}, at ${target.origin}`, { retry: 2 }, () => {
		describeTestbed(platform, () => target);
	});
} else {
	for (const platform of platforms) {
		const start = platform.start;
		if (!start) continue;

		const missing = platform.missing?.();

		describe.skipIf(missing !== undefined)(
			missing === undefined ? platform.title : `${platform.title} (${missing})`,
			() => {
				let target: Target;

				beforeAll(async () => {
					target = await start();
				});

				afterAll(async () => {
					await target?.stop?.();
				});

				describeTestbed(platform, () => target);
			},
		);
	}
}

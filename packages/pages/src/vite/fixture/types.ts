// For the type checker alone: what the levels of the fixture are given, as
// the file that was written for them says it.
import type { Levels } from "./routes.gen.ts";

const text = (...values: string[]) => void values;

export function checks(
	admin: Levels["admin/layout"],
	org: Levels["admin/[org]/layout"],
	orgPage: Levels["admin/[org]/(org).page"],
	member: Levels["admin/[org]/members/[id].page"],
	rest: Levels["[...rest].page"],
) {
	// The outermost before-load has the hooks of the levels outside it, and
	// makes the locals.
	text(admin.before.site);
	// @ts-expect-error There are no locals before it.
	text(admin.before.locals);
	text(admin.ctx.locals.user.name);
	// @ts-expect-error What a level further in gives is not there.
	text(admin.ctx.locals.org);
	// @ts-expect-error Neither is a hook of a level further in.
	text(admin.ctx.region);

	// A before-load further in has its own level's hooks, and the locals as
	// they are before it.
	text(org.before.region, org.before.locals.user.name, org.before.params.org);
	// @ts-expect-error What it gives itself is not there yet.
	text(org.before.locals.org);
	text(org.ctx.locals.org.owner, org.ctx.locals.user.name);

	// A level's props are its own data, and that of the levels outside it.
	text(org.props.orgName, org.props.title);
	// @ts-expect-error The page's data is not its layout's.
	text(org.props.owner);
	text(orgPage.props.orgName, orgPage.props.owner, orgPage.props.title);
	orgPage.props.since.getTime();

	// A page has its own hooks and all the parameters of its path.
	text(member.ctx.stamp, member.ctx.site, member.ctx.locals.org.region);
	text(member.ctx.params.org, member.ctx.params.id);
	// @ts-expect-error Not a parameter of the path.
	text(member.ctx.params.user);
	// @ts-expect-error Another page's hook.
	text(orgPage.ctx.stamp);

	text(rest.ctx.params.rest, rest.ctx.site);

	// What the app has before the pages is there at every level, before
	// the level's own hooks too.
	text(admin.before.tenant, org.ctx.tenant, member.ctx.tenant, rest.ctx.tenant);
	// @ts-expect-error The app said nothing of this.
	text(rest.ctx.session);
	// @ts-expect-error No before-load is outside this page.
	text(rest.ctx.locals);
}

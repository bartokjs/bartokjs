// For the type checker alone: what the levels of the fixture are given, as
// the file that was written for them says it.
import type { ClientServices, Levels, Services } from "./routes.gen.ts";

const text = (...values: string[]) => void values;

export function checks(
	admin: Levels["admin/layout"],
	org: Levels["admin/[org]/layout"],
	orgPage: Levels["admin/[org]/(org).page"],
	member: Levels["admin/[org]/members/[id].page"],
	rest: Levels["[...rest].page"],
) {
	// The outermost before-load has the hooks of the levels outside it, and
	// no locals yet.
	text(admin.serverBeforeLoad.ctx.site);
	// @ts-expect-error There are no locals before it.
	text(admin.serverBeforeLoad.locals.user);
	// @ts-expect-error A hook of a level further in is not there.
	text(admin.ctx.region);
	// @ts-expect-error What a before-load returns is no part of the context.
	text(admin.ctx.locals);

	// A before-load further in has its own level's hooks, and the locals as
	// they are before it.
	text(
		org.serverBeforeLoad.ctx.region,
		org.serverBeforeLoad.locals.user.name,
		org.serverBeforeLoad.params.org,
	);
	// @ts-expect-error What it gives itself is not there yet.
	text(org.serverBeforeLoad.locals.org);
	// A load has what the before-loads gave, its own level's too, beside
	// the context.
	text(org.serverLoad.locals.org.owner, org.serverLoad.locals.user.name);
	text(org.serverLoad.ctx.region, org.serverLoad.params.org);
	// @ts-expect-error The context has none of it.
	text(org.ctx.locals);

	// A level's props are its own data, and that of the levels outside it.
	text(org.props.orgName, org.props.title);
	// @ts-expect-error The page's data is not its layout's.
	text(org.props.owner);
	text(orgPage.props.orgName, orgPage.props.owner, orgPage.props.title);
	orgPage.props.since.getTime();

	// A page has its own hooks and all the parameters of its path.
	text(member.ctx.stamp, member.ctx.site);
	text(member.serverLoad.ctx.stamp, member.serverLoad.locals.org.region);
	text(member.ctx.params.org, member.ctx.params.id);
	text(member.serverLoad.params.org, member.serverLoad.params.id);
	// @ts-expect-error Not a parameter of the path.
	text(member.ctx.params.user);
	// @ts-expect-error Another page's hook.
	text(orgPage.ctx.stamp);

	text(rest.ctx.params.rest, rest.ctx.site);

	// What the app has before the pages is there at every level, before
	// the level's own hooks too.
	text(admin.ctx.tenant, org.ctx.tenant, member.ctx.tenant, rest.ctx.tenant);
	// @ts-expect-error The app said nothing of this.
	text(rest.ctx.session);
	// @ts-expect-error No before-load is outside this page.
	text(rest.serverLoad.locals.user);

	// A load of the server has the request's services: the plugin's, and
	// the app's own.
	text(rest.serverLoad.services.stamp, rest.serverLoad.services.tenant.name);
	// @ts-expect-error A service of the browser alone.
	text(rest.serverLoad.services.inBrowser);
	// A before-load has them too.
	text(admin.serverBeforeLoad.services.stamp);
}

// What runs on both sides has the services that both sides have.
export function both(services: Services, browsers: ClientServices) {
	text(services.stamp, services.tenant.name, browsers.stamp);
	browsers.seen.push("");
	// @ts-expect-error The server's alone.
	text(services.onServer);
	// @ts-expect-error The browser's alone.
	text(services.seen);
}

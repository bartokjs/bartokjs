// Preact in the browser, for an app with parts that wait: `<ClientOnly>` is
// then a `Suspense` boundary of `preact/compat` too, which an app without
// such parts does not load. `pages({ suspense: true })` names this in the
// place of `./browser.ts`.
import { Suspense } from "preact/compat";
import type { BrowserRenderer } from "@bartokjs/pages/renderer";
import { browserRenderer } from "./browser.ts";
import type { Component } from "./nest.ts";

export const renderer: BrowserRenderer<Component> = browserRenderer(Suspense);

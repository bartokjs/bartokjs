// What the pages beside the guide's folder import as "./app.ts": an app to
// start a server with, or to deploy.
import { bartok, text } from "bartokjs";

export const app = bartok().get("/", () => text("Hello"));

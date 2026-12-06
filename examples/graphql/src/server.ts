import { serve } from "@bartokjs/bartok/serve";
import { app } from "./app.ts";

// On the `PORT` of the environment, or on 3000. Open /graphql in a browser
// for GraphiQL, or:
//
//     curl localhost:3000/graphql -H 'content-type: application/json' \
//       -H 'x-user: ada' -d '{"query":"{ me notes { id text } }"}'
serve(app);

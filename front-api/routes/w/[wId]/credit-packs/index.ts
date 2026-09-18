import { workspaceApp } from "@front-api/middlewares/ctx";

import purchase from "./purchase";
import status from "./status";

// Mounted at /api/w/:wId/credit-packs. Prepaid credit packs (spec #251):
// list packs, buy one (immediate card charge), poll purchase status.
const app = workspaceApp();

app.route("/purchase", purchase);
app.route("/status", status);

export default app;

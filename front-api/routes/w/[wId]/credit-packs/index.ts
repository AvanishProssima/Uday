import { workspaceApp } from "@front-api/middlewares/ctx";

import purchase from "./purchase";
import setup from "./setup";
import status from "./status";

// Mounted at /api/w/:wId/credit-packs. Prepaid credit packs (spec #251):
// list packs, capture a card, buy one (immediate charge), poll status.
const app = workspaceApp();

app.route("/purchase", purchase);
app.route("/setup", setup);
app.route("/status", status);

export default app;

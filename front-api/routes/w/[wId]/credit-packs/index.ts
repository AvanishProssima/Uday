import { workspaceApp } from "@front-api/middlewares/ctx";

import purchase from "./purchase";
import status from "./status";

// Mounted at /api/w/:wId/credit-packs. Prepaid credit packs (spec #333):
// list packs, buy one (hosted Razorpay payment link), poll status. The
// Stripe card-capture setup routes died with the card-on-file rail.
const app = workspaceApp();

app.route("/purchase", purchase);
app.route("/status", status);

export default app;

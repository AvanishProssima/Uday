import { adminAPIHandler } from "@connectors/api/admin";
import { patchConnectorConfigurationAPIHandler } from "@connectors/api/configuration";
import { createConnectorAPIHandler } from "@connectors/api/create_connector";
import { deleteConnectorAPIHandler } from "@connectors/api/delete_connector";
import {
  getConnectorAPIHandler,
  getConnectorsAPIHandler,
} from "@connectors/api/get_connector";
import { getConnectorPermissionsAPIHandler } from "@connectors/api/get_connector_permissions";
import { getNotionUrlStatusHandler } from "@connectors/api/notion_url_status";
import { pauseConnectorAPIHandler } from "@connectors/api/pause_connector";
import { setConnectorPermissionsAPIHandler } from "@connectors/api/set_connector_permissions";
import {
  getSlackChannelsLinkedWithAgentHandler,
  patchSlackChannelsLinkedWithAgentHandler,
} from "@connectors/api/slack_channels_linked_with_agent";
import { syncConnectorAPIHandler } from "@connectors/api/sync_connector";
import { unpauseConnectorAPIHandler } from "@connectors/api/unpause_connector";
import { postConnectorUpdateAPIHandler } from "@connectors/api/update_connector";
import { webhookDiscordAppHandler } from "@connectors/api/webhooks/webhook_discord_app";
import { webhookGithubAPIHandler } from "@connectors/api/webhooks/webhook_github";
import { webhookNotionAPIHandler } from "@connectors/api/webhooks/webhook_notion";
import { webhookSlackAPIHandler } from "@connectors/api/webhooks/webhook_slack";
import { webhookSlackBotAPIHandler } from "@connectors/api/webhooks/webhook_slack_bot";
import { webhookSlackBotInteractionsAPIHandler } from "@connectors/api/webhooks/webhook_slack_bot_interaction";
import { webhookSlackInteractionsAPIHandler } from "@connectors/api/webhooks/webhook_slack_interaction";
import { webhookTeamsAPIHandler } from "@connectors/api/webhooks/webhook_teams";
import { webhookWhatsAppBotAPIHandler } from "@connectors/api/webhooks/webhook_whatsapp_bot";
import {
  drainPendingWhatsAppEvents,
  WHATSAPP_PERIODIC_DRAIN_INTERVAL_MS,
} from "@connectors/api/webhooks/whatsapp_bot/durable_sink";
import { makeDbWhatsAppEventDurableStore } from "@connectors/api/webhooks/whatsapp_bot/durable_sink_db";
import { makeWhatsAppEventForwarderConfig } from "@connectors/api/webhooks/whatsapp_bot/forwarder";
import { raceProbe } from "@connectors/lib/readiness";
import {
  isInShutdown,
  markShuttingDown,
} from "@connectors/lib/shutdown_signal";
import logger from "@connectors/logger/logger";
import { authMiddleware } from "@connectors/middleware/auth";
import { connectorsSequelize } from "@connectors/resources/storage";
import { rateLimiter, setupGlobalErrorHandler } from "@connectors/types";
import bodyParser from "body-parser";
import type { NextFunction, Request, Response } from "express";
import express from "express";
import morgan from "morgan";

import {
  getConnectorConfigAPIHandler,
  setConnectorConfigAPIHandler,
} from "./api/connector_config";
import { getNotionWorkspaceIdHandler } from "./api/get_notion_workspace_id";
import { getWebhookRouterEntryHandler } from "./api/get_webhook_router_config";
import { syncWebhookRouterEntryHandler } from "./api/sync_webhook_router_config";
import { webhookFirecrawlAPIHandler } from "./api/webhooks/webhook_firecrawl";

export function startServer(port: number) {
  setupGlobalErrorHandler(logger);
  const app = express();

  // Initialize logger.
  app.use(morgan("tiny"));

  // Indicates that the app is behind a proxy / LB. req.ip will be the left-most entry in the X-Forwarded-* header.
  app.set("trust proxy", true);

  // for health check -- doesn't go through auth middleware
  app.get("/", (_req, res) => {
    res.status(200).send("OK");
  });

  // Substantive readiness (D3 #15): a real query through the Sequelize pool
  // (authenticate() = SELECT 1) raced against a 2s deadline (raceProbe owns
  // the losing-promise catch + timer cleanup - see lib/readiness.ts). The
  // ALB target group health check routes on this - a DB outage answers 503
  // naming the failed dependency instead of a green "OK".
  app.get("/ready", async (_req, res) => {
    // Drain-awareness (#138): once SIGTERM opens the stop window this task
    // must stop presenting ready — the ALB target group health check stops
    // routing here while in-flight requests drain (mirrors front-api's
    // markShuttingDown contract).
    if (isInShutdown()) {
      res.status(503).json({ status: "shutting_down" });
      return;
    }
    const READY_PROBE_TIMEOUT_MS = 2000;
    const failed = await raceProbe(
      connectorsSequelize.authenticate(),
      READY_PROBE_TIMEOUT_MS,
      "database",
      // #134: tags the probe's duration/outcome emission.
      "connectors",
      // The probe response stays minimal (dependency name only), but the
      // cause belongs in the logs.
      (error) => logger.warn({ error }, "readiness probe: database ping failed")
    );
    if (failed.length > 0) {
      res.status(503).json({ status: "unavailable", failed });
      return;
    }
    res.status(200).json({ status: "ready" });
  });

  app.use(
    bodyParser.json({
      limit: "8mb",
      verify: (req, _res, buf) => {
        // @ts-expect-error -- rawBody is not defined on Request
        // but we need it to validate webhooks signatures
        req.rawBody = buf;
      },
    })
  );

  app.use(async (req: Request, res: Response, next: NextFunction) => {
    // Apply rate limiting to webhook endpoints only
    // Other endpoints are protected by authMiddleware
    if (req.path.startsWith("/webhooks")) {
      try {
        const clientIp = req.ip;
        const remainingRequests = await rateLimiter({
          key: `rate_limit:${clientIp}`,
          maxPerTimeframe: req.path.endsWith("/notion") ? 3000 : 1000,
          timeframeSeconds: 60,
          logger: logger,
        });
        if (remainingRequests > 0) {
          next();
        } else {
          logger.info(
            { clientIp, url: req.originalUrl },
            "Connector query rate limited."
          );
          res.status(429).send("Too many requests");
        }
      } catch (error) {
        next(error);
      }
    } else {
      next();
    }
  });

  app.use(authMiddleware);
  app.use(express.urlencoded({ extended: true, limit: "8mb" })); // support encoded bodies

  app.post("/connectors/create/:connector_provider", createConnectorAPIHandler);
  app.post("/connectors/update/:connector_id/", postConnectorUpdateAPIHandler);
  app.post("/connectors/pause/:connector_id", pauseConnectorAPIHandler);
  app.post("/connectors/unpause/:connector_id", unpauseConnectorAPIHandler);
  app.delete("/connectors/delete/:connector_id", deleteConnectorAPIHandler);
  app.get("/connectors/:connector_id", getConnectorAPIHandler);
  app.get("/connectors", getConnectorsAPIHandler);
  app.post("/connectors/sync/:connector_id", syncConnectorAPIHandler);
  app.get(
    "/connectors/:connector_id/permissions",
    getConnectorPermissionsAPIHandler
  );
  app.post(
    "/connectors/:connector_id/permissions",
    setConnectorPermissionsAPIHandler
  );

  app.patch(
    "/slack/channels/linked_with_agent",
    patchSlackChannelsLinkedWithAgentHandler
  );
  app.get(
    "/slack/channels/linked_with_agent",
    getSlackChannelsLinkedWithAgentHandler
  );

  app.get("/notion/url/status", getNotionUrlStatusHandler);
  app.get(
    "/connectors/:connector_id/notion/workspace_id",
    getNotionWorkspaceIdHandler
  );

  // (legacy) "Uday Data-sync" for indexing and handling calls to the uday bot.
  app.post("/webhooks/:webhook_secret/slack", webhookSlackAPIHandler);

  // (legacy) "Uday Data-sync" (legacy) when the user interacts with the uday bot.
  app.post(
    "/webhooks/:webhook_secret/slack_interaction",
    webhookSlackInteractionsAPIHandler
  );

  // "Uday" for handling calls to the uday bot.
  app.post("/webhooks/:webhook_secret/slack_bot", webhookSlackBotAPIHandler);

  // "Uday" when the user interacts with the uday bot.
  app.post(
    "/webhooks/:webhook_secret/slack_bot_interaction",
    webhookSlackBotInteractionsAPIHandler
  );
  app.post(
    "/webhooks/:webhooks_secret/github",
    bodyParser.raw({ type: "application/json" }),
    webhookGithubAPIHandler
  );
  app.post(
    "/webhooks/:webhooks_secret/notion",
    bodyParser.raw({ type: "application/json" }),
    webhookNotionAPIHandler
  );
  app.post(
    "/webhooks/:webhooks_secret/firecrawl",
    bodyParser.raw({ type: "application/json" }),
    webhookFirecrawlAPIHandler
  );
  app.post(
    "/webhooks/:webhooks_secret/discord/app",
    bodyParser.raw({ type: "application/json" }),
    webhookDiscordAppHandler
  );

  app.post(
    "/webhooks/:webhook_secret/microsoft_teams_bot",
    webhookTeamsAPIHandler
  );

  // WhatsApp Cloud API inbound webhook (ticket #458): GET is Meta's
  // subscription verification handshake (verify token), POST is signed event
  // ingestion (X-Hub-Signature-256 over the raw body, fast-200, deduped by
  // event id). Ingestion only — later tickets consume the normalized events.
  app.get(
    "/webhooks/:webhook_secret/whatsapp_bot",
    webhookWhatsAppBotAPIHandler
  );
  app.post(
    "/webhooks/:webhook_secret/whatsapp_bot",
    webhookWhatsAppBotAPIHandler
  );

  // Boot drain + periodic drain (ticket #460): events durable-captured but
  // not yet forwarded (a crash between the ingest INSERT and the
  // post-response drain, or a drain that failed while front was down) are
  // forwarded on boot AND retried on a fixed interval — the handler answers
  // Meta 200 once the local INSERT lands, so Meta never retries, and a
  // quiet deployment after a front outage must not strand pending events
  // (STOP consent revocation rides this transport). Fire-and-forget —
  // failures keep the rows pending for the next drain. Unconfigured
  // deployments (no front API / no shared secret) skip both: null config,
  // not a placeholder that claims-and-fails.
  const whatsappForwarderConfig = makeWhatsAppEventForwarderConfig();
  if (whatsappForwarderConfig) {
    const whatsappDrainStore = makeDbWhatsAppEventDurableStore();
    void drainPendingWhatsAppEvents({
      store: whatsappDrainStore,
      forwarderConfig: whatsappForwarderConfig,
    }).catch((err) =>
      logger.error(
        { err },
        "WhatsApp boot drain failed (rows stay pending for the next drain)"
      )
    );
    const whatsappPeriodicDrain = setInterval(() => {
      void drainPendingWhatsAppEvents({
        store: whatsappDrainStore,
        forwarderConfig: whatsappForwarderConfig,
      }).catch((err) =>
        logger.error(
          { err },
          "WhatsApp periodic drain failed (rows stay pending)"
        )
      );
    }, WHATSAPP_PERIODIC_DRAIN_INTERVAL_MS);
    // Scripts/tooling that import startServer and exit must not hang on the
    // timer — the server's own lifetime keeps it alive in production.
    whatsappPeriodicDrain.unref();
  }

  app.post(
    "/webhooks_router_entries/:webhook_secret/:provider/:providerWorkspaceId",
    syncWebhookRouterEntryHandler
  );

  app.get(
    "/webhooks_router_entries/:webhook_secret/:provider/:providerWorkspaceId",
    getWebhookRouterEntryHandler
  );

  // /configuration/ is the new configration method, replacing the old /config/ method
  app.patch(
    "/connectors/:connector_id/configuration",
    patchConnectorConfigurationAPIHandler
  );

  // /config/ is the old configuration method, will disappear in the future
  app.post(
    "/connectors/:connector_id/config/:config_key",
    setConnectorConfigAPIHandler
  );

  app.get(
    "/connectors/:connector_id/config/:config_key",
    getConnectorConfigAPIHandler
  );

  app.post("/connectors/admin", adminAPIHandler);

  const server = app.listen(port, () => {
    logger.info(`Connectors API listening on port ${port}`);
  });

  const gracefulShutdown = () => {
    logger.info("[GRACEFUL] Received kill signal, shutting down gracefully.");
    // Open the drain window FIRST (#138): /ready answers 503 from here on,
    // before the server starts closing connections below.
    markShuttingDown();
    server.close(() => {
      logger.info("[GRACEFUL] Closed out remaining connections.");
      process.exit();
    });

    setTimeout(() => {
      logger.error(
        "[GRACEFUL] Could not close connections within 30s, forcefully shutting down"
      );
      process.exit(1);
    }, 30 * 1000);
  };

  // listen for TERM signal .e.g. kill
  process.on("SIGTERM", gracefulShutdown);
  // listen for INT signal e.g. Ctrl-C
  process.on("SIGINT", gracefulShutdown);
}

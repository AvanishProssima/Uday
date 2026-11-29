import { EnvironmentConfig } from "./utils/config";

export const WHITELISTABLE_FEATURES_CONFIG = {
  allow_sso: {
    description:
      "Allow this workspace to configure SSO, independently of the plan's isSSOAllowed flag. Enable on demand for Business plan workspaces.",
    stage: "on_demand",
  },
  allow_scim: {
    description:
      "Allow this workspace to configure SCIM user provisioning, independently of the plan's isSCIMAllowed flag. Enable on demand.",
    stage: "on_demand",
  },
  live_speech_to_text: {
    description:
      "Enable real-time speech-to-text in the input bar via ElevenLabs WebSocket streaming",
    stage: "uday_only",
  },
  advanced_notion_management: {
    description:
      "Advanced features for Notion workspace management shown to admins",
    stage: "on_demand",
  },
  anthropic_vertex_fallback: {
    description: "Fallback to Vertex Anthropic for some Anthropic models",
    stage: "uday_only",
  },
  anthropic_cache_diagnostics: {
    description:
      "Opt into Anthropic prompt-cache diagnostics to report cache-miss reasons on agent-loop steps",
    stage: "uday_only",
  },
  use_vertex_for_supported_models: {
    description:
      "Route LLM calls through Vertex AI when supported instead of the direct provider's API",
    stage: "uday_only",
  },
  audit_logs: {
    description: "Enable audit log emission via WorkOS",
    stage: "uday_only",
  },
  custom_model_feature: {
    description: "Access to custom models loaded from external config",
    stage: "uday_only",
  },
  uday_internal_global_agents: {
    description:
      "Access to internal global agents (uday-edge, uday-quick, uday-oai, uday-goog, custom model agents and their variants)",
    stage: "uday_only",
  },
  uday_agent_gpt_5_6_luna_default: {
    description:
      "Use GPT 5.6 Luna (high reasoning) as the default model for the default agent",
    stage: "on_demand",
  },
  uday_agent_sonnet_5_default: {
    description:
      "Use Claude Sonnet 5 as the default model for the default agent",
    stage: "uday_only",
  },
  notion_private_integration: {
    description: "Setup Notion private integration tokens",
    stage: "on_demand",
  },
  claude_4_opus_feature: {
    description: "Access to Claude 4 Opus model in the agent builder",
    stage: "on_demand",
  },
  claude_4_5_opus_feature: {
    description: "Access to Claude 4.5 Opus model in the agent builder",
    stage: "on_demand",
  },
  claude_fable_5_feature: {
    description:
      "Access to Claude Fable 5 model (served through the EAP Anthropic key)",
    stage: "uday_only",
  },
  deepseek_feature: {
    description:
      "Access to DeepSeek models (they cannot use tool so can't be selected in the agent builder)",
    stage: "on_demand",
  },
  fireworks_new_model_feature: {
    description: "Access to Fireworks new model",
    stage: "on_demand",
  },
  z_ai_byok_feature: {
    description:
      "Access to Z.ai coding-plan models (GLM-5.3 / GLM-5.3 Flash, BYOK). Enable on workspaces that have connected a Z.ai coding-plan API key and are on a BYOK plan.",
    stage: "on_demand",
  },
  dev_mcp_actions: {
    description: "MCP tools currently in development",
    stage: "uday_only",
  },
  exa_people_and_company: {
    description: "Access to Exa MCP server (search_people, search_companies)",
    stage: "uday_only",
  },
  disable_run_logs: {
    description: "Disable logging of agent runs",
    stage: "uday_only",
  },
  disable_computer_feature: {
    description: "Disable all Computer sandbox features for this workspace",
    stage: "on_demand",
  },
  disallow_agent_creation_to_users: {
    description:
      "Prevent users from creating agents, allowing only admins and builders",
    stage: "on_demand",
  },
  restrict_agents_publishing: {
    description: "Restrict publishing agents to builders and admins",
    stage: "on_demand",
  },
  restrict_agents_publishing_to_admins: {
    description: "Restrict publishing agents to admins only",
    stage: "on_demand",
  },
  google_sheets_tool: {
    description: "Google Sheets MCP tool",
    stage: "rolling_out",
  },
  http_client_tool: {
    description: "HTTP Client MCP tool for making external API requests",
    stage: "on_demand",
  },
  web_session_tools: {
    description:
      "Web session MCP tools (authenticated browser fetch + login relay)",
    stage: "on_demand",
  },
  whatsapp_integration: {
    description:
      "WhatsApp integration (spec #456): the workspace's WhatsApp Connection can send messages through the send boundary (STOP-list + monthly-cap gated). Default OFF until the pilot and the Meta runway clear.",
    stage: "uday_only",
  },
  index_private_slack_channel: {
    description: "Allow indexing of private Slack channels",
    stage: "on_demand",
  },
  labs_transcripts: {
    description: "Transcript feature (Labs)",
    stage: "on_demand",
  },
  openai_o1_feature: {
    description: "Access to OpenAI o1 model",
    stage: "on_demand",
  },
  openai_usage_mcp: {
    description: "OpenAI tool for tracking API consumption and costs",
    stage: "on_demand",
  },
  salesforce_synced_queries: {
    description: "Salesforce Connection: retrieval on Synchronized queries",
    stage: "on_demand",
  },
  self_created_slack_app_connector_rollout: {
    description:
      "Slack Connection: rollout for self-created Slack app connector",
    stage: "rolling_out",
  },
  salesforce_tool: {
    description:
      "Salesforce MCP tool (activated by default on most plans, FF to override the plan config)",
    stage: "on_demand",
  },
  show_debug_tools: {
    description: "Display debug tools in the interface",
    stage: "uday_only",
  },
  usage_data_api: {
    description:
      "API for accessing usage data (Means that any builder with an API key can access usage data of the workspace from API)",
    stage: "on_demand",
  },
  usage_page_read_only: {
    description:
      "Allow legacy-contract workspaces to view the Usage page in read-only mode (analytics and member spend visible; all actions disabled).",
    stage: "on_demand",
  },
  xai_feature: {
    description: "Access to xAI models in the agent builder",
    stage: "on_demand",
  },
  noop_model_feature: {
    description: "Access to noop model in the agent builder",
    stage: "uday_only",
  },
  slack_enhanced_default_agent: {
    description:
      "Enhanced default agent feature for Slack channels - auto-respond to all messages in channel",
    stage: "on_demand",
  },
  slack_message_splitting: {
    description:
      "Enable splitting agent responses into multiple Slack messages for Slack (instead of truncation)",
    stage: "uday_only",
  },
  legacy_uday_apps: {
    description: "Access to legacy Uday Apps (editor and associated tools)",
    stage: "on_demand",
  },
  power_bi_mcp: {
    description: "Power BI MCP tool for querying semantic models and DAX",
    stage: "on_demand",
  },
  netsuite_mcp: {
    description:
      "NetSuite MCP tool for querying records and interacting with your NetSuite account",
    stage: "on_demand",
  },
  discord_bot: {
    description:
      "Discord bot integration for workspace-level Discord integration",
    stage: "uday_only",
  },
  databricks_tool: {
    description: "Databricks MCP tool",
    stage: "on_demand",
  },
  servicenow_tool: {
    description: "ServiceNow MCP tool",
    stage: "on_demand",
  },
  workday_mcp: {
    description: "Workday MCP tool",
    stage: "on_demand",
  },
  sandbox_functions: {
    description: "Enable Pod Function invocation endpoints",
    stage: "uday_only",
  },
  run_tools_from_prompt: {
    description: "Enable /run command to directly call tools without LLM",
    stage: "uday_only",
  },
  conversations_slack_notifications: {
    description: "Enable slack notifications",
    stage: "uday_only",
  },
  reinforced_agents: {
    description:
      "Enable self-improvement (background analysis of conversations to suggest improvements to skills).",
    stage: "uday_only",
  },
  self_improvement_beta_tester: {
    description:
      "Self-improvement runs for free: consumption is not reported to billing (Metronome or programmatic usage).",
    stage: "uday_only",
  },
  collapsible_messages: {
    description: "Enable collapsible messages in conversations",
    stage: "uday_only",
  },
  poke_mcp: {
    description: "Enable the Poke MCP server for cross-workspace data access.",
    stage: "uday_only",
  },
  legacy_billing: {
    description:
      "Force this workspace to use legacy Stripe billing, bypassing Metronome credit-priced plans regardless of the global kill switch.",
    stage: "uday_only",
  },
  chat_credit_enforcement: {
    description:
      "Block chat messages when the workspace prepaid credit wallet is exhausted (spec #251/#257). Default OFF: chat usage is debited and surfaces low-balance alerts, but a paying workspace is never more restricted than the free plan.",
    stage: "uday_only",
  },
  prepaid_packs_razorpay: {
    description:
      "Enable Razorpay prepaid-pack purchases for this workspace (spec #333): the pack section shows, purchases create an INR payment link. Default OFF until Razorpay keys are live; doubles as the kill-switch.",
    stage: "uday_only",
  },
  plan_mode: {
    description:
      "Enable the Plan Mode skill: agents maintain a live plan.md for genuinely multi-step tasks, with an optional human-approval checkpoint.",
    stage: "uday_only",
  },
  allow_old_notion_mcp: {
    description:
      "Allow individual workspaces to keep using the old internal Notion MCP server alongside the official one",
    stage: "uday_only",
  },
  use_uday_keys: {
    description:
      "Force BYOK workspaces to use system-managed keys instead of customer-provided keys",
    // Not really on_demand but we want to be able to enable it for customers
    stage: "on_demand",
  },
  dummy_feature_for_flag_testing: {
    description: "Dummy feature flag used for testing feature flag behavior",
    stage: "uday_only",
  },
  browser_extension_mcp_tools: {
    description:
      "Show the browser extension MCP tools toggle in workspace access settings",
    stage: "uday_only",
  },
  sensitivity_labels: {
    description:
      "Enable Microsoft sensitivity labels for data classification on connectors and MCP servers",
    stage: "on_demand",
  },
  restricted_spaces_in_input_bar: {
    description:
      "Allow users to explicitly select Spaces from the conversation input bar.",
    stage: "uday_only",
  },
  disable_formatting_prompt: {
    description:
      "Skip injecting the OpenAI formatting meta prompt entirely (no markdown/paragraph style guidance)",
    stage: "uday_only",
  },
  admin_governance: {
    description:
      "Access to admin governance features, including assigning the manager role from the UI",
    stage: "uday_only",
  },
  admin_governance_skill_publication: {
    description:
      "Admin Governance: govern skill publication. Shows the skill state (availability) dropdown in the UI, defaults new skills to unpublished (editors-only), and allows unpublishing a skill.",
    stage: "uday_only",
  },
  pod_default_agent: {
    description:
      "Per-pod default agent: pre-select an agent for new conversations started in a project (pod).",
    stage: "uday_only",
  },
  pod_default_skills: {
    description:
      "Per-pod default skills: pre-insert skills into new conversations started in a pod.",
    stage: "uday_only",
  },
  workspace_default_agent: {
    description:
      "Workspace default agent: admins can pre-select a workspace-wide default agent for new conversations.",
    stage: "on_demand",
  },
  whitelabel_frames: {
    description:
      "Whitelabel frames: customize the workspace logo, favicon and OG image shown on shared Frames.",
    stage: "on_demand",
  },
  models_picker: {
    description:
      "Model picker in the conversation input bar: keep Auto (the agent's configured model) or pick a specific model and reasoning effort.",
    stage: "uday_only",
  },
  activation_skill: {
    description: "Enable the Activation skill for agentic user activation pods",
    stage: "uday_only",
  },
  activation_scheduler: {
    description: "Enable the per-workspace Activation scheduler workflow",
    stage: "uday_only",
  },
  group_permissions_shadow: {
    description:
      "Admin Governance: evaluate the new group_permissions checks alongside the legacy ones and log mismatches (shadow mode). Serves the legacy result; safe to toggle.",
    stage: "uday_only",
  },
  cost_dashboard: {
    description:
      "Cost & Architecture (spec #505): operator dashboard for workspace admins — AWS spend per account and service, the paid-platform ledger, the live architecture map and per-workspace cost attribution. Enable on the operator workspace only: it exposes platform-level billing data.",
    stage: "uday_only",
  },
} as const satisfies Record<string, FeatureFlag>;

export type FeatureFlagStage = "uday_only" | "rolling_out" | "on_demand";

export const FEATURE_FLAG_STAGE_LABELS: Record<FeatureFlagStage, string> = {
  uday_only: "Uday-only",
  rolling_out: "Rolling out",
  on_demand: "On demand",
};

export type FeatureFlag = {
  description: string;
  stage: FeatureFlagStage;
};

export type WhitelistableFeature = keyof typeof WHITELISTABLE_FEATURES_CONFIG;

export const WHITELISTABLE_FEATURES = Object.keys(
  WHITELISTABLE_FEATURES_CONFIG
) as WhitelistableFeature[];

export const DISABLE_COMPUTER_FEATURE =
  "disable_computer_feature" as const satisfies WhitelistableFeature;

export function isComputerFeatureEnabled(
  featureFlags: WhitelistableFeature[]
): boolean {
  // Single choke point for the global kill-switch (DISABLE_SANDBOX_TOOLS):
  // every Computer/sandbox gate (MCP servers, skills, prompt context) asks
  // this predicate, so the switch covers them all at once. Default unset =
  // enabled (local dev + post-E-phase unaffected).
  //
  // Reads the env DIRECTLY (identical semantics to
  // config.getDisableSandboxTools, which is a pure passthrough): types/shared
  // must not depend on lib/api/config, and doing so made every partial
  // vi.mock of the config module in importing tests crash this predicate
  // (front CI, 2026-08-24..09-01). Tests control the switch via the env
  // (vi.stubEnv), as operators do.
  if (
    EnvironmentConfig.getOptionalEnvVariable("DISABLE_SANDBOX_TOOLS") === "true"
  ) {
    return false;
  }
  return !featureFlags.includes(DISABLE_COMPUTER_FEATURE);
}

export function isWhitelistableFeature(
  feature: unknown
): feature is WhitelistableFeature {
  return WHITELISTABLE_FEATURES.includes(feature as WhitelistableFeature);
}

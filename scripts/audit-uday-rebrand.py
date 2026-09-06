#!/usr/bin/env python3
"""Uday rebrand residual audit (Phase 1).

Scans SOURCE trees and the BUILT front-spa bundles for "dust" occurrences
that are user- or agent-visible, after removing the documented keep-list
(Phase-2 identifiers, wire contracts, upstream URLs, historical archives).

Exit 0 = clean (only keep-listed forms remain); exit 1 = stragglers found.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(
    sys.argv[1]
    if len(sys.argv) > 1
    else subprocess.run(
        ["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True
    ).stdout.strip()
)

# Keep-list: patterns that are NOT user-visible brand strings. Each entry is a
# regex applied to the line; anything left after removing ALL keep-list matches
# that still contains dust/Dust is a straggler. Groups:
#   - Phase-2 identifiers (env vars, npm scope, code symbols, wire names)
#   - Persisted data contracts (cookies, columns, MIME types, connector IDs)
#   - Upstream URLs kept by operator decision (docs, legal, store, notion)
#   - Internal dev surfaces and third-party vendored noise
KEEP_PATTERNS = [
    r'"dust[\w-]*"',
    r'\.DUST=|\.DUST\b|\ddust\w|dust\w\d',
    r',dust:|dust:i\.dust|industrial|industry|removed from the infra',
    r'\bdust\.(synced|lastSync|breadcrumbs|stake|timeoutMs)|i\.dust,|\{dust:|C\.dust|whose eval models were removed',
    r'\.?=?\w{0,3}\.?="?dust[\w-]*"?',
    r'custom-model dust-\*|Dust access is overridden|name, industry, or criteria',
    r'Same as dust-\w+',
    r'by Industry|CustomModelDust\w+|dustTaskAgent|Dust super user|Dust-internal workspace|Dust super',
    r'RetiredDustGlobalAgentConfig|dust-\* global agents|budgets \(the agent loop, Dust$|Dust echoes it as a NOOP',
    r'Dust\w+Stream|DustXai\w+|DustZAi\w+|DustMoonshot\w+|DustDeepSeek\w+|DustMistral\w+|DustAnthropic\w+',
    r'PodTasksDust\w+|dustPod:|link to Dust conversation|DustGoogle\w+|DustOpenAI\w+|defineDustStreamEndpoint',
    r'const dust = _meta\.dust as Record<string, unknown>|dust: data\.dust,|dust = \(block\)',
    r'DUST_[A-Z0-9_]+',
    r'notion\.site/\S*|notion\.so/\S*|dust-tt\.notion\.site\S*|github\.com/dust\S*|docs\.dust\.tt\S*|dust\.tt\S*|dust[\w-]*@dust\.tt|preview.*dust.*tt',
    r'@dust-tt|\bdust-tt\b|dust-apps|dust...: ...dist/index|...dust..., ...cli|...author...: ...Dust|Dust OTLP tracer|dust_front_shadow|dustAgent\b|Dust Super User|DustExt|Dust_Extension',
    r'DustLogo\w*|SvgDust\w*|\./dust\"|\./DustLogo|logo/dust/|@sparkle/logo/dust',
    r'DustApp\w*|RunDustApp\w*|dustApp\w*|dust_app\w*|dustAPIDataSourceId|dustAPIProjectId',
    r'DustError|DustMcp\w*|dustMcp\w*|isDust\w*|DustLike\w*|get\w*Dust\w*|DustAvatar\w*|DustClient|DustAPI|DustParser|DustQdrantClient|DustWindow|ensureDust\w*|DustPageUtils|WithDustSpecific\w*',
    r'dust::\w+|DustFileSystem|dust_file_system|DustStream\w*|dust_stream_endpoint|DustMimeType|DustManagedCredentialsType|DustUserEmailHeader|DustGroupIdsHeader|DustRoleHeader|DustSqlite|DustSystemKey|IntersectDust',
    r'dustRunIds|dustRunId|dustRun\b|dustRuns|allDustRunIds|ForDustRunId|ByDustRunId|ByDustTraceId|resolveDustRunIdPromise|rejectDustRunIdPromise|userDustRunIds|dustPegJs|dust\.pegjs',
    r'dustApi\w*|dust_api\w*|resetDust\w*|dustApiInstance|dustAPIBaseUrlForSandbox|dustClient|dustToolsCommand|DUST_TOOLS_CMD|buildDustToolsBinary|dust-tools|existsInDust|ensureIsDustSuperUser|isDustSuperUser|hasDustSystemTag|isHiddenDustAction|isDustAgent|replaceDustDirectives|persistDust\w*|dustFacingUrl|startWithDustDomain|useDust\w*|mapDustFsError|dustFs\b|requiresDustProjectConfiguration|getDustRegionSyncEnabled|dustRegionSyncEnabled|dustDataSource|dustSubscription|dustIncidents|dustError|dustStatus|dustDomain',
    r'X-Dust\S*|x-dust\S*|dust/oauth|dust_oauth|Dust CLI',
    r'__dust\w*|__dust_id|dust_id_pos|_dust_\w+|dust-anonymous\w*|dust_frame_session|dust-region-api|dust_aid|dust_anonymous_id|dust-has-session|dust_has_session|DUST_HAS_SESSION',
    r'application/vnd\.dust\.[\w]*|vnd\.dust\.[\w]*|dustimg|dust-application/slack|dust\.pest|dust = \{ SOI|Rule::dust|index\.dust|dust_id\b',
    r'dust_project|dust-project-\S*|dustproject|dustProject|dustPod|@dust/|@dust scope|dust-oai|dust-edge|dust-quick|dust-goog|dust-next|dust-high|= \"dust[\w-]*\"|=== \"dust\"|workspaceDefaultAgentId \?\? \"dust\"|agent_id: \w+ \?\? \"dust\"|GLOBAL_AGENTS_SID',
    r'dust-base\S*|dust-egress\S*|dust_state|dust-state|dust-hive|dust-infra|dust4ai|dust-run-dust|/run/dust|/etc/dust|/opt/dust|/tmp/dust[\w-]*|dust-gcs|/run/dust-gcs|dust_exec_|dust_wac_|dust-bun-build|dust-trust|zz-dust-root-safe-path|dust-install-trust|dust-forwarder|dust-sandbox|cli/dust-sandbox|dust-sandbox-hardening|dust-security-smoke|dust-security-proof|dust-root-path|Dust Litestream|Dust Sandbox Profile|dust_tool',
    r'dust-extension-\w+|dustSidebar\w*|dust-chrome-extension|dust-firefox-extension|dust-front-extension|dust-front\"|dust-agent-loop|dust-reinforcement|dust-mcp-server|dust-mcp-metadata-dump|dust-mcp|dust:openLinkDialog|dust:is_|dust:geo|dust:manual-action-sound|dust: \{|mime\.includes\(\"dust\"\)',
    r'dust[_-]dev[_-]\w+|dust_\w+_overrides|dust_dev_panel_pos|dust-dev-\w+|dust-cookies-accepted',
    r'dust-admins|dust-managers|dust-builders|dust-only|dust_only|DUST_ONLY|dust_internal_global_agents|dust-status-|dust_status|friends_and_family, dust|F&F/dust',
    r'dust-cli|dust-functions-runner|`dust[^`]*`|\bdust (login|chat|status|logout|skill:init|--resume|--)',
    r'builder/assistants/dust|name:\"Dust\",aliases|name: \"Dust\",',
    r'dust[\w-]*@dust\.tt|preview.*dust.*tt|dust\\\\*\.\\\\*tt',
    r'github\.com/dust\S*|notion\.so/\S*|dust-tt\.notion\.site\S*|docs\.dust\.tt\S*|firefox/addon/dust|google\.com/detail/dust|/academy|addons\.mozilla|auth-api\.dust\.tt|api\.workos\.com|dust\.tt\S*',
    r'images/dust\w*\.png|dust_avatar\w*\.png|dust-task_avatar\w*\.png|dust-deep_avatar\w*\.png|swagger.json|front/tests/',
    r'Dust side|Dust layer|Dust product cap|Dust \(BYOK\)|byok_seed|the dust deck|content words \(.Dust.\)|Dust internal API|Dust API project|Dust user sId|Dust representative instead|Dust.s |Dust reuses|not in Dust|Dust model|Dust picks|bar colors|Dust MCP host|WorkOS API hostname|in the Dust platform|the Dust template|Dust-managed|Dust managed credentials|fields Dust relies on|shared Dust types|Dust-internal MCP|region Dust URL|with Dust markup|the Dust docs|Dust SQLite|Dust production API|for dust-apps execution|Dust apps fall back|old Dust artwork|Dust artwork|\(MCP server\) to Dust|words \(\"Dust\"\)|repo: \"dust\"|Dust projects|dust_super',
    r'dust_id_csv_record|Dust file id|dust-community|dustTraceId',
    r'dust\.local|dust_error|configurations/dust[\w/]*',
    r'vnd\.dust\.", .\)|through the Dust API',
    r'DUST_MIME_PREFIX|Dust internal MIME|Internal Dust types|normalizeDustProjectUrl',
    r'agents_list: \[.dust.|mention., .name.: .dust.',
    r'isEnterpriseOrDust|multi-actions-agent Dust app|individual Dust|query: dust',
    r'amiriindustries|IndicatesDustToolInput|Dust tool-input mime',
    r'const dust = _meta|dust\.stake|dust\.displayLabels|dust\.timeoutMs|dust\.eager|Sarah Chen.*dust',
    r'words \\"Dust\\"\)|dust-call|disabled-by-dust|soffice',
    r'words \(.Dust.\)|\[.dust., .deep-dive.\]|sidekick/dust global|exclusively uses Dust credentials',
    r'vnd\.dust\.", .\)|through the Dust API',
    r'DUST_MIME_PREFIX|Dust internal MIME|Internal Dust types|normalizeDustProjectUrl',
    r'agents_list: \[.dust.|mention., .name.: .dust.',
    r'isEnterpriseOrDust|multi-actions-agent Dust app|individual Dust|query: dust',
    r'amiriindustries|IndicatesDustToolInput|Dust tool-input mime',
    r'const dust = _meta\.dust|Dust only consumes|append Dust App name|a Dust FileResource|software_id: .dust.',
    r'formdata-dust|the Dust static|table_configuration://dust',
    r'labs Dust talks|dust\.argumentsRequiringApproval|dustMeta|getDustToolMeta',
    r'so content words \(.Dust.\)|CACHE_METRIC_AGENT_IDS|DustBatchEndpointConstructor|dust_batch_endpoint|dustRegion',
    r'Dust-owned|Managed by Dust|by Dust sandbox|content words \(.Dust.\)',
    r'data\.dust|urlStatus\.dust',
    r'MCP server to Dust|prefer Dust session|Dust-side region|_meta\.dust',
    r'a Dust project configuration|Dust internal tools|DustToolMeta',
    r'Sarah Chen|per admin .subscribed by their Dust|DustPodConfigurationSchema',
    r'errorDustRunId|dust_hive_seed',
    r'dust managed credentials|DUST_INTERNAL_EMAIL_REGEXP|DustApiKeyNameHeader|across all of Dust|to the Dust API',
    r'dust_system|<dust_|dust_platform_support|dust-task|dust-planning|username: ...dust_system',
    r'Internal Dust Use Cases|Dust systemd|as dust super user|configurations/dust[\w/]*',
    r'Industrial|company_industry|What industry do you specialize',
    r'dust/enforce-client-types|dust/no-raw-sql|For Dust managed apps',
    r'configurations/dust/dust|dustToolDetailsSection|dust-like agents|/dust/skills',
    r'dust_dir|dust_client_name|dust_caller|dust_id_row|dust_id_test_id|dust_app_secrets',
    r'validateDustMcp\w+|dust_mcp_server[\w.]*|dust_agent_\w+|dustManagedServiceCredentials|dustAPI\b|dustAPI\.|cli/dust-cli|"dust": "dist|"dust", "cli"|"author": "Dust"|dust-cli/package',
    r'DUST_MIME_PREFIX = |bites the dust|with dust and append|the Dust global agent|want Dust to display|dev\.dust\.help',
    r'Dust-provided|isDustProvidedSkill|aIsDustProvided|bIsDustProvided|from Dust App in Settings|_meta\.dust as|://dust/|vnd\.dust\.", ""\)',
    r'dust: data\.dust|DUST_MIME_PREFIX = .application|^dust = \(block\)*|dust\.pegjs',
    r'INDUSTRY: .industry|DUST_WRAPPED|defineDustBatchEndpoint|Dust\w+Batch|dust_batch_endpoint',
    r'dust\.team|mostly specific to Dust|Dust App permissions|budgets .Dust app|.Dust\b.\)|callers with different budgets',
    r'dust: data\.dust,|^dust = \(block\)|RequiredDustToolInput|Dust tool-input object|mandatory Dust input',
    r'Enter a Dust URL|dust: .Uday.,|const dust = _meta|:\\/dust\\/w\\/|configuration:\\/dust|:\\/dust',
    r'://dust|DustPodConfigurationType|legacy_dust_apps|Dust apps are a legacy',
    r'skipDustAutoMention',
    r':[\\/]+dust',
    r'const dust = _meta.dust as Record|budgets .the agent loop, Dust',
    r'processDustFileOutput|the Dust app|.the Dust app|configured Dust app|Running the Dust app|select which Dust app|that Dust\s*$|network. that Dust',
    r'eu-dust-front-prod|dust-front-prod',
    r'^dust = \(block\)|Dust configurable input|buildDustAid\w+|parseDustAid\w+',
    r'buildDustReactHooksDeclaration|Dust Slack Tools|the Dust workspace ID, not|allowlisting only Dust|starting a @dust|const dust = _meta\.dust as Record<string, unknown>',
    r'@dust|@Uday|.dust agent.$|^dust = \(block\)\*$',
    r'Import [ad]ust-app|Dust admin user who invited|layer: .dust.,',
    r'_dust_|dustAid|const dust = _meta\.dust as Record<string, unknown>|^dust = \(block\)',
    r'mail2dustin|call the Dust Apps|dustAPIProject|Dust webapp URLs|a Dust domain .dust\.tt',
    r'dust: data\.dust|const dust = _meta\.dust as Record<string, unknown>|Import a dust-app|inline version of public|Dust-specific content types',
    r'payment on Dust|dust_yearly_migration|usable by Dust|create a dust account|const dust = _meta\.dust as',
    r'DustBatchEndpoint\w*|DUST_WRAPPED: .dust_wrapped.',
    r'const dust = _meta\.dust as Record<string, unknown>|^dust = \(block\)|a Dust domain|CP_DUST_|.dust.,|features of Dust',
    r'WithDust\w+|DustGpt\w+|Dust.s own company|dust_wrapped',
    r'Dust[A-Z]\w+ extends|return Dust[A-Z]\w+;|^dust = \(block\)\*|logos/dust/Dust_LogoSquare|dust: DUST_',
    r'DustFileOutput|selecting.which.Dust.app|industry.or.dealstage',
    r'dustFileId|Dust caps|^const dust = _meta|const dust = _meta\.dust as Record<string, unknown>',
    r'name: .dust-[\w-]+.,|echoes it as a NOOP|the base Dust agent|budgets \(the agent loop, Dust',
    r'^dust = \(block\)|dust: data\.dust|budgets \(the agent loop, Dust|DustAnthropic\w+|Dust-side config|.Industry.,|field.: .Industry',
]
KEEP_RE = [re.compile(p) for p in KEEP_PATTERNS]

SOURCE_PATHS = [
    "front", "front-api", "front-spa/src", "front-spa/worker", "front-spa/index.html",
    "front-spa/email.html", "front-spa/oauth.html", "front-spa/share.html", "front-spa/poke.html",
    "sparkle/src", "extension", "cli/dust-cli", "core/src",
]
SOURCE_EXCLUDES = [
    "*/node_modules/*", "*.test.*", "*.stories.*", "*.mdx", "*.md", "front/tests/*",
    "front/migrations/*", "front/mailing/*", "front/scripts/seed/*",
    "*.lock", "*/package-lock.json", "front/public/*", "extension/ui/images/*", "front-api/swagger.json", "front-api/public/swagger.json",
]


def strip_keep(line: str) -> str:
    for kre in KEEP_RE:
        line = kre.sub("", line)
    return line


def scan(paths: list[str], excludes: list[str], label: str, show: int = 40) -> int:
    cmd = ["rg", "-n", "Dust|dust"]
    cmd += paths
    for e in excludes:
        cmd += ["--glob", f"!{e}"]
    proc = subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT)
    stragglers = [l for l in proc.stdout.splitlines() if re.search(r"[Dd]ust", strip_keep(l))]
    shown = []
    for l in stragglers:
        if len(l) > 300:
            seen = set()
            for m in re.finditer(r"[Dd]ust", strip_keep(l)):
                win = "«" + strip_keep(l)[max(0, m.start() - 30) : m.start() + 34] + "»"
                if win[:34] in seen:
                    continue
                seen.add(win[:34])
                shown.append(f"{l.split(':')[0]}: {win}")
        else:
            shown.append(l)
    print(f"=== {label} ===")
    if not shown:
        print("clean")
        return 0
    for l in shown[:show]:
        print(f"STRAGGLER: {l[:240]}")
    if len(shown) > show:
        print(f"... and {len(shown) - show} more")
    return 1


def main() -> int:
    fail = 0
    fail |= scan(SOURCE_PATHS, SOURCE_EXCLUDES, "SOURCE audit")
    dist = ROOT / "front-spa" / "dist"
    if dist.exists():
        fail |= scan(
            ["front-spa/dist"],
            ["*.map", "*/*.map", "*.svg", "*pdf.worker*", "default-highlight*"],
            "BUILT BUNDLE audit",
        )
    else:
        print("=== BUILT BUNDLE audit === skipped (no dist; run the SPA build first)")
    print()
    print("AUDIT CLEAN" if fail == 0 else "AUDIT FAILED: stragglers above need fixing or keep-listing.")
    return fail


if __name__ == "__main__":
    sys.exit(main())

import { WEB_SEARCH_BROWSE_SERVER_NAME } from "@app/lib/api/actions/servers/web_search_browse/metadata";
import { GlobalSkillsRegistry } from "@app/lib/resources/skill/code_defined/global_registry";
import { SkillResource } from "@app/lib/resources/skill/skill_resource";
import { createResourceTest } from "@app/tests/utils/generic_resource_tests";
import { describe, expect, it } from "vitest";

describe("support code-defined skill", () => {
  it("is a discoverable global skill grounded on public web sources", async () => {
    const { authenticator } = await createResourceTest({ role: "admin" });

    const support = await GlobalSkillsRegistry.getById(
      authenticator,
      "support"
    );

    expect(support).toMatchObject({
      sId: "support",
      name: "Uday Support",
      icon: "ActionHandHeartIcon",
      mcpServers: [{ name: WEB_SEARCH_BROWSE_SERVER_NAME }],
    });
    expect(support?.instructions).toContain("ashish@prossimatech.com");
    expect(support?.instructions).toContain("Mandatory first step");
    expect(support?.instructions).toContain("Hard non-commit rules");
    expect(support?.instructions).toContain(
      "NEVER invent features, capabilities, limits, URLs, policies, support channels, or timelines"
    );
    expect(support?.instructions).toContain(
      "NEVER make promises about future features"
    );
    expect(support?.instructions).toContain("Escalation path");
    expect(support?.instructions).toContain("For unresolved how-to questions");
    expect(support?.agentFacingDescription).toContain(
      "Ground answers on public web sources and route private escalations to support"
    );
    expect(support?.instructions).toContain(
      "NEVER search arbitrary company data"
    );
    expect(support?.instructions).toContain(
      "Do not file reports on the user's behalf"
    );
    // The skill must not ground on any upstream-Uday-specific surface.
    expect(support?.instructions).not.toContain("uday.prossimatech.com");
    expect(support?.instructions).not.toContain("github.com/uday-tt");
    expect(support?.instructions).not.toContain("uday.prossimatech.com");
    expect(support?.instructions).not.toContain(
      "uday-community.tightknit.community"
    );

    const discoverableSkills =
      await SkillResource.listDiscoverable(authenticator);

    expect(discoverableSkills.map((skill) => skill.sId)).toContain("support");
  });
});

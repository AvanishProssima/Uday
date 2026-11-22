import { MessagingAppToggles } from "@app/components/workspace/settings/MessagingAppToggles";
import { WhatsAppBindingsCard } from "@app/components/workspace/settings/WhatsAppBindingsCard";
import { WhatsAppConnectionCard } from "@app/components/workspace/settings/WhatsAppConnectionCard";
import type { WorkspaceType } from "@app/types/user";
import { ContextItem, Page } from "@uday-tt/sparkle";

interface IntegrationsSectionProps {
  owner: WorkspaceType;
}

export function IntegrationsSection({ owner }: IntegrationsSectionProps) {
  return (
    <Page.Vertical align="stretch" gap="md">
      <Page.H variant="h4">Integrations</Page.H>
      <ContextItem.List>
        <div className="h-full border-b border-border" />
        <MessagingAppToggles owner={owner} />
        {/* The WhatsApp Connection (ticket #459) — flag-gated inside the
            card, so it renders only when the workspace opted in. */}
        <WhatsAppConnectionCard owner={owner} />
        {/* The Phone Bindings admin surface (ticket #460) — flag-gated
            inside the card as well. */}
        <WhatsAppBindingsCard owner={owner} />
      </ContextItem.List>
    </Page.Vertical>
  );
}

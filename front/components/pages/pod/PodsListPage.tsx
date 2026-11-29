import { CreatePodModal } from "@app/components/assistant/conversation/CreatePodModal";
import { AgentSidebarMenu } from "@app/components/assistant/conversation/SidebarMenu";
import {
  useSetContentWidth,
  useSetNavChildren,
} from "@app/components/sparkle/AppLayoutContext";
import { usePodConversationsSummary } from "@app/hooks/conversations/usePodConversations";
import { useWorkspace } from "@app/lib/auth/AuthContext";
import { useAppRouter } from "@app/lib/platform";
import { getSpaceIcon } from "@app/lib/spaces";
import { getPodRoute } from "@app/lib/utils/router";
import type { PodListItemType } from "@app/types/space";
import type { WorkspaceType } from "@app/types/user";
import {
  Button,
  Icon,
  LinkWrapper,
  Page,
  Plus,
  Rocket01,
  Spinner,
  Star01,
} from "@uday-tt/sparkle";
import { useMemo, useState } from "react";

interface PodCardProps {
  owner: WorkspaceType;
  pod: PodListItemType;
}

function PodCard({ owner, pod }: PodCardProps) {
  const PodIcon = getSpaceIcon(pod);

  return (
    <LinkWrapper
      href={getPodRoute(owner.sId, pod.sId)}
      className="group flex flex-col gap-4 rounded-xl border border-border bg-panel-background p-5 transition-shadow hover:shadow-md"
    >
      <div className="flex items-start justify-between">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-hover text-muted-foreground">
          <Icon visual={PodIcon} size="sm" />
        </div>
        {pod.isStarred && (
          <span className="text-action-500" aria-label="Starred">
            <Icon visual={Star01} size="sm" />
          </span>
        )}
      </div>
      <div>
        <h3 className="text-lg font-semibold leading-snug text-foreground">
          {pod.name}
        </h3>
        <div className="mt-0.5 text-sm text-muted-foreground">
          Project pod · {pod.isRestricted ? "Restricted" : "Open"}
        </div>
      </div>
      {pod.description && (
        <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">
          {pod.description}
        </p>
      )}
      <div className="mt-auto border-t border-border pt-3 text-sm text-muted-foreground">
        {pod.archivedAt ? "Archived" : pod.isMember ? "Member" : "Not a member"}
      </div>
    </LinkWrapper>
  );
}

interface PodsGridSectionProps {
  owner: WorkspaceType;
  label: string;
  pods: PodListItemType[];
}

function PodsGridSection({ owner, label, pods }: PodsGridSectionProps) {
  if (pods.length === 0) {
    return null;
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {pods.map((pod) => (
          <PodCard key={pod.sId} owner={owner} pod={pod} />
        ))}
      </div>
    </section>
  );
}

export function PodsListPage() {
  const owner = useWorkspace();
  const router = useAppRouter();
  const [isCreatePodModalOpen, setIsCreatePodModalOpen] = useState(false);

  const navChildren = useMemo(
    () => <AgentSidebarMenu owner={owner} />,
    [owner]
  );
  useSetNavChildren(navChildren);
  useSetContentWidth("wide");

  const { summary, isLoading } = usePodConversationsSummary({
    workspaceId: owner.sId,
  });

  const { starredPods, activePods, archivedPods } = useMemo(() => {
    const pods = summary.map(({ space }) => space);
    return {
      starredPods: pods.filter((p) => p.isStarred && !p.archivedAt),
      activePods: pods.filter((p) => !p.isStarred && !p.archivedAt),
      archivedPods: pods.filter((p) => p.archivedAt !== null),
    };
  }, [summary]);

  return (
    <div className="flex w-full flex-col gap-8 pb-4">
      <Page.Header title="Pods" icon={Rocket01} />
      <Page.Vertical gap="md" align="stretch">
        <div className="flex flex-row items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            Shared spaces where your team and its agents work on a goal
            together.
          </p>
          <Button
            variant="primary"
            icon={Plus}
            label="New Pod"
            className="shrink-0"
            onClick={() => setIsCreatePodModalOpen(true)}
          />
        </div>

        {isLoading ? (
          <div className="mt-8 flex justify-center">
            <Spinner size="lg" />
          </div>
        ) : summary.length === 0 ? (
          <div className="mt-8 flex flex-col items-center gap-4 text-muted-foreground">
            <p>No pods yet.</p>
            <Button
              variant="primary"
              icon={Plus}
              label="Create your first Pod"
              onClick={() => setIsCreatePodModalOpen(true)}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            <PodsGridSection owner={owner} label="Starred" pods={starredPods} />
            <PodsGridSection owner={owner} label="All pods" pods={activePods} />
            <PodsGridSection
              owner={owner}
              label="Archived"
              pods={archivedPods}
            />
          </div>
        )}
      </Page.Vertical>

      <CreatePodModal
        isOpen={isCreatePodModalOpen}
        onClose={() => setIsCreatePodModalOpen(false)}
        onCreated={(pod) => {
          void router.push(getPodRoute(owner.sId, pod.sId));
        }}
        owner={owner}
      />
    </div>
  );
}

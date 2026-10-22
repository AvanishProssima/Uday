import config from "@app/lib/api/config";
import { useAppRouter } from "@app/lib/platform";
import type {
  LightWorkspaceType,
  UserTypeWithWorkspaces,
} from "@app/types/user";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Label,
} from "@dust-tt/sparkle";

interface WorkspacePickerRadioGroupProps {
  user: UserTypeWithWorkspaces;
  workspace: LightWorkspaceType;
  onSelectOrganization?: (organizationId: string) => void;
  onSelectWorkspace?: (workspaceId: string) => void;
}

export const WorkspacePickerRadioGroup = ({
  user,
  workspace,
  onSelectOrganization,
  onSelectWorkspace,
}: WorkspacePickerRadioGroupProps) => {
  const router = useAppRouter();

  const organizations = user.organizations ?? [];
  // Workspaces reached directly by id. A workspace with a matching WorkOS org
  // row is switched to through the org login ONLY when SSO enforcement makes
  // the full re-authentication necessary — the AuthKit round trip costs
  // seconds (hosted login in another region), while workspace access is
  // resolved from the membership, not from the session's organization. An
  // org workspace that isn't SSO-enforced is therefore opened directly,
  // exactly like org-less workspaces created through the app's own
  // create-workspace flow.
  const orgExternalIds = new Set(
    organizations
      .map((org) => org.externalId)
      .filter((externalId): externalId is string => !!externalId)
  );
  const directWorkspaces = (user.workspaces ?? []).filter(
    (ws) => !orgExternalIds.has(ws.sId)
  );
  const workspaceBySid = new Map(
    (user.workspaces ?? []).map((ws) => [ws.sId, ws])
  );

  return (
    <DropdownMenuRadioGroup value={workspace.sId}>
      {organizations.map((org) => {
        return (
          <DropdownMenuRadioItem
            key={org.id}
            // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
            value={org.externalId || ""}
            onClick={async () => {
              if (org.externalId && org.externalId !== workspace.sId) {
                if (onSelectOrganization) {
                  onSelectOrganization(org.id);
                  return;
                }
                const target = workspaceBySid.get(org.externalId);
                if (!target || target.ssoEnforced) {
                  await router.push(
                    `${config.getApiBaseUrl()}/api/workos/login?organizationId=${org.id}`
                  );
                } else {
                  await router.push(`/w/${org.externalId}/`);
                }
              }
            }}
          >
            {org.name}
          </DropdownMenuRadioItem>
        );
      })}
      {directWorkspaces.map((ws) => {
        return (
          <DropdownMenuRadioItem
            key={ws.sId}
            value={ws.sId}
            onClick={async () => {
              if (ws.sId !== workspace.sId) {
                if (onSelectWorkspace) {
                  onSelectWorkspace(ws.sId);
                } else {
                  await router.push(`/w/${ws.sId}/`);
                }
              }
            }}
          >
            {ws.name}
          </DropdownMenuRadioItem>
        );
      })}
    </DropdownMenuRadioGroup>
  );
};
interface WorkspacePickerProps {
  user: UserTypeWithWorkspaces;
  workspace: LightWorkspaceType;
}

export default function WorkspacePicker({
  user,
  workspace,
}: WorkspacePickerProps) {
  return (
    <div className="flex flex-row items-center gap-1 px-3 py-2">
      <Label className="text-xs text-muted-foreground">Workspace:</Label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            label={workspace ? workspace.name : "Select workspace"}
            variant="ghost"
            size="xs"
            isSelect
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <WorkspacePickerRadioGroup user={user} workspace={workspace} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

import { ACTION_BUTTONS_CONTAINER_ID } from "@app/components/spaces/SpacePageHeaders";
import { SpaceSearchContext } from "@app/components/spaces/search/SpaceSearchContext";
import { useActionButtonsPortal } from "@app/hooks/useActionButtonsPortal";
import { usePaginationFromUrl } from "@app/hooks/usePaginationFromUrl";
import { useQueryParams } from "@app/hooks/useQueryParams";
import {
  getMcpServerViewDescription,
  getMcpServerViewDisplayName,
} from "@app/lib/actions/mcp_helper";
import { getAvatar } from "@app/lib/actions/mcp_icons";
import type { MCPServerType } from "@app/lib/api/mcp";
import { useAppRouter } from "@app/lib/platform";
import {
  useAddMCPServerToSpace,
  useAvailableMCPServers,
  useMCPServerViews,
  useRemoveMCPServerViewFromSpace,
} from "@app/lib/swr/mcp_servers";
import { removeParamFromRouter } from "@app/lib/utils/router_util";
import { isDevelopment } from "@app/types/shared/env";
import { isString } from "@app/types/shared/utils/general";
import type { SpaceType } from "@app/types/space";
import type { LightWorkspaceType } from "@app/types/user";
import type { CellContext, ColumnDef } from "@tanstack/react-table";
import { DataTable, Spinner } from "@uday-tt/sparkle";
import type { ParsedUrlQuery } from "querystring";
import * as React from "react";

import { RequestActionsModal } from "./mcp/RequestActionsModal";
import SpaceManagedActionsViewsModel from "./SpaceManagedActionsViewsModal";

type RowData = {
  id: string;
  name: string;
  description: string;
  avatar: React.ReactNode;
  onClick?: () => void;
};

const hasToolsModalQuery = (
  query: ParsedUrlQuery
): query is ParsedUrlQuery & { modal: string } =>
  isString(query.modal) && query.modal === "tools";

interface SpaceActionsListProps {
  isAdmin: boolean;
  // Builder tier (admin, manager, or builder) — gates the Add affordance;
  // Remove stays admin-only and members keep the request flow.
  isBuilder: boolean;
  owner: LightWorkspaceType;
  space: SpaceType;
}

export const SpaceActionsList = ({
  owner,
  isAdmin,
  isBuilder,
  space,
}: SpaceActionsListProps) => {
  const router = useAppRouter();
  const { frontendListFilterQuery } = React.useContext(SpaceSearchContext);
  const { q: searchParam } = useQueryParams(["q"]);
  const searchTerm = frontendListFilterQuery ?? searchParam.value ?? "";

  const { serverViews, isMCPServerViewsLoading, mutateMCPServerViews } =
    useMCPServerViews({
      owner,
      space,
    });
  const { addToSpace } = useAddMCPServerToSpace(owner);
  const { removeFromSpace } = useRemoveMCPServerViewFromSpace(owner);
  const { mutateAvailableMCPServers } = useAvailableMCPServers({
    owner,
    space,
  });

  const [shouldOpenToolsMenu, setShouldOpenToolsMenu] = React.useState(false);
  React.useEffect(() => {
    if (!router.isReady || !isBuilder) {
      return;
    }
    const { query } = router;
    if (!hasToolsModalQuery(query)) {
      return;
    }
    setShouldOpenToolsMenu(true);
    void removeParamFromRouter(router, "modal");
  }, [router.isReady, router.query.modal, isBuilder, router]);

  const { pagination, setPagination } = usePaginationFromUrl({
    urlPrefix: "table",
  });

  const onAddServer = async (server: MCPServerType) => {
    await addToSpace(server, space);
    await mutateMCPServerViews();
    await mutateAvailableMCPServers();
  };

  const onRemoveServer = async (sId: string) => {
    await removeFromSpace(serverViews.find((view) => view.sId === sId)!, space);
    await mutateMCPServerViews();
    await mutateAvailableMCPServers();
  };

  const getTableColumns = (): ColumnDef<RowData, string>[] => {
    return [
      {
        id: "name",
        cell: (info: CellContext<RowData, string>) => (
          <DataTable.CellContent>
            <div className="flex flex-row items-center gap-4 py-2">
              <div className="shrink-0">{info.row.original.avatar}</div>
              <div className="flex-grow truncate text-[15px] font-semibold text-foreground">
                {info.getValue()}
              </div>
              {isDevelopment() && (
                <div className="text-xs text-muted-foreground">
                  {info.row.original.id}
                </div>
              )}
            </div>
          </DataTable.CellContent>
        ),
        accessorFn: (row: RowData) => row.name,
        meta: {
          className: "w-80",
        },
      },
      {
        id: "description",
        cell: (info: CellContext<RowData, string>) => (
          <DataTable.CellContent>{info.getValue()}</DataTable.CellContent>
        ),
        accessorFn: (row: RowData) => row.description,
        meta: {
          className: "w-full",
        },
      },
      {
        id: "actions",
        cell: (info: CellContext<RowData, string>) => (
          <DataTable.MoreButton
            menuItems={
              isAdmin
                ? [
                    {
                      label: "Remove tools from space",
                      onClick: async () => onRemoveServer(info.row.original.id),
                      kind: "item",
                    },
                  ]
                : []
            }
          />
        ),
        meta: {
          className: "w-14 px-2",
        },
      },
    ];
  };

  const rows: RowData[] = React.useMemo(
    () =>
      serverViews
        .map((serverView) => ({
          id: serverView.sId,
          name: getMcpServerViewDisplayName(serverView),
          description: getMcpServerViewDescription(serverView),
          avatar: getAvatar(serverView.server),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)) || [],
    [serverViews]
  );

  const { portalToHeader } = useActionButtonsPortal({
    containerId: ACTION_BUTTONS_CONTAINER_ID,
  });

  if (isMCPServerViewsLoading) {
    return (
      <div className="mt-8 flex justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  const columns = getTableColumns();

  const isEmpty = rows.length === 0;

  const actionButton = (
    <>
      {isBuilder ? (
        <>
          <SpaceManagedActionsViewsModel
            space={space}
            owner={owner}
            onAddServer={onAddServer}
            shouldOpenMenu={shouldOpenToolsMenu}
            onOpenMenuHandled={() => setShouldOpenToolsMenu(false)}
          />
        </>
      ) : (
        <RequestActionsModal owner={owner} space={space} />
      )}
    </>
  );

  return (
    <>
      {!isEmpty && portalToHeader(actionButton)}
      {isEmpty ? (
        <div className="flex h-36 w-full items-center justify-center gap-2 rounded-2xl bg-muted-background">
          {actionButton}
        </div>
      ) : (
        <DataTable
          data={rows}
          columns={columns}
          className="pb-4"
          filter={searchTerm}
          filterColumn="name"
          pagination={pagination}
          setPagination={setPagination}
        />
      )}
    </>
  );
};

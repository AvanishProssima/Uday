import { MCPError } from "@app/lib/actions/mcp_errors";
import { getDataSourceURI } from "@app/lib/actions/mcp_internal_actions/input_configuration";
import type {
  DataSourcesToolConfigurationType,
  DustPodConfigurationType,
} from "@app/lib/actions/mcp_internal_actions/input_schemas";
import { parsePodConfigurationURI } from "@app/lib/actions/mcp_internal_actions/tools/utils";
import {
  isAgentLoopRunContext,
  isSandboxFunctionRunContext,
  type ToolContext,
} from "@app/lib/actions/types";
import type { DataSourceFilter } from "@app/lib/api/assistant/configuration/types";
import { isContentNodeAttachmentType } from "@app/lib/api/assistant/conversation/attachments";
import {
  getProjectConversationFolderInternalId,
  listProjectContextAttachments,
} from "@app/lib/api/projects/context";
import { fetchProjectDataSourceView } from "@app/lib/api/projects/data_sources";
import type { Authenticator } from "@app/lib/auth";
import { ConversationResource } from "@app/lib/resources/conversation_resource";
import { SpaceResource } from "@app/lib/resources/space_resource";
import { UserResource } from "@app/lib/resources/user_resource";
import logger from "@app/logger/logger";
import { isPodConversation } from "@app/types/assistant/conversation";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { INTERNAL_MIME_TYPES } from "@dust-tt/client";

interface PodContext {
  pod: SpaceResource;
}

// Errors that surface from a caller-supplied dustPod must teach the contract:
// the dominant live failure is a model-fabricated uri, and a self-correctable
// message is what lets the model recover within the same conversation.
export const POD_URI_HINT =
  "Omit dustPod to use the conversation's Pod, or copy dustPod.uri verbatim " +
  "from a list_pods or create_pod result.";

/**
 * Fetches the pod by sId in the authenticated workspace, reporting unreadable
 * pods as not-found: `SpaceResource.fetchById` filters by workspace only, not
 * by the caller's space membership, so a caller passing an arbitrary pod id
 * could otherwise read its members, conversations, documents and tasks.
 */
async function fetchReadablePod(
  auth: Authenticator,
  podId: string
): Promise<Result<SpaceResource, MCPError>> {
  const pod = await SpaceResource.fetchById(auth, podId);
  if (!pod || !pod.canRead(auth)) {
    return new Err(
      new MCPError(`Pod not found: ${podId}. ${POD_URI_HINT}`, {
        tracked: false,
      })
    );
  }
  return new Ok(pod);
}

export async function buildProjectRetrieveDataSources(
  auth: Authenticator,
  {
    space,
    onlyGroupConversationsAndConnectedData,
  }: { space: SpaceResource; onlyGroupConversationsAndConnectedData: boolean }
): Promise<DataSourcesToolConfigurationType> {
  const owner = auth.getNonNullableWorkspace();
  const dataSources: DataSourcesToolConfigurationType = [];

  const projectDsViewRes = await fetchProjectDataSourceView(auth, space);
  if (projectDsViewRes.isOk()) {
    let filter: DataSourceFilter = { parents: null, tags: null };
    const dsView = projectDsViewRes.value.toJSON();
    if (
      onlyGroupConversationsAndConnectedData &&
      dsView.dataSource.connectorId
    ) {
      const conversationsFolderInternalId =
        getProjectConversationFolderInternalId(
          dsView.dataSource.connectorId,
          space.sId
        );
      filter = {
        parents: { in: [conversationsFolderInternalId], not: [] },
        tags: { in: ["group"], not: [], mode: "custom" },
      };
    }

    dataSources.push({
      uri: getDataSourceURI({
        workspaceId: owner.sId,
        dataSourceViewId: projectDsViewRes.value.sId,
        filter,
      }),
      mimeType: INTERNAL_MIME_TYPES.TOOL_INPUT.DATA_SOURCE,
    });
  }

  const attachments = await listProjectContextAttachments(auth, space);
  const seenContentNodeKeys = new Set<string>();
  for (const attachment of attachments) {
    if (!isContentNodeAttachmentType(attachment)) {
      continue;
    }
    const key = `${attachment.nodeDataSourceViewId}:${attachment.nodeId}`;
    if (seenContentNodeKeys.has(key)) {
      continue;
    }
    seenContentNodeKeys.add(key);
    dataSources.push({
      uri: getDataSourceURI({
        workspaceId: owner.sId,
        dataSourceViewId: attachment.nodeDataSourceViewId,
        filter: {
          parents: { in: [attachment.nodeId], not: [] },
          tags: null,
        },
      }),
      mimeType: INTERNAL_MIME_TYPES.TOOL_INPUT.DATA_SOURCE,
    });
  }

  return dataSources;
}

/**
 * Gets the spaces from the agent loop context or from the provided dustPod parameter.
 * If dustPod is provided, uses that to fetch all spaces. Otherwise, gets from conversation.
 * The conversation must be in a project (space) if dustPod is not provided.
 */
export async function getPod(
  auth: Authenticator,
  from: { toolContext?: ToolContext } | { dustPod?: DustPodConfigurationType }
): Promise<Result<PodContext, MCPError>> {
  if ("dustPod" in from && from.dustPod) {
    const { dustPod } = from;
    const authWorkspaceId = auth.getNonNullableWorkspace().sId;

    // Parse the project URI to extract workspaceId and projectId.
    const parseResult = parsePodConfigurationURI(dustPod.uri);
    if (parseResult.isErr()) {
      return new Err(
        new MCPError(`Invalid Pod URI. ${POD_URI_HINT}`, { tracked: false })
      );
    }

    const { workspaceId, podId } = parseResult.value;

    if (workspaceId !== authWorkspaceId) {
      // Models fabricate the workspace segment: they only ever see the
      // workspace NAME (never its sId) and sometimes repeat the pod id in both
      // slots. The pod id is the trustworthy half — resolve it in the
      // authenticated workspace and proceed when readable, so a guessed
      // segment degrades into the right pod instead of a dead-end error.
      const fallback = await fetchReadablePod(auth, podId);
      if (fallback.isErr()) {
        return fallback;
      }
      logger.warn(
        {
          workspaceId: authWorkspaceId,
          podId,
          uriWorkspaceSegment: workspaceId,
        },
        "dustPod.uri workspace segment mismatch: resolved pod in authenticated workspace"
      );
      return new Ok({ pod: fallback.value });
    }

    const pod = await fetchReadablePod(auth, podId);
    if (pod.isErr()) {
      return pod;
    }

    return new Ok({ pod: pod.value });
  }

  // Otherwise, use the existing logic to get space from conversation context.
  if ("toolContext" in from && from.toolContext) {
    const { toolContext } = from;
    if (isAgentLoopRunContext(toolContext.runContext)) {
      const conversationRes =
        await ConversationResource.fetchConversationWithoutContent(
          auth,
          toolContext.runContext.conversation.sId
        );

      if (conversationRes.isErr()) {
        return new Err(
          new MCPError(
            `Conversation not found: ${conversationRes.error.message}`,
            {
              tracked: false,
            }
          )
        );
      }

      const conversation = conversationRes.value;

      if (!isPodConversation(conversation)) {
        return new Err(
          new MCPError(
            "This conversation is not in a Pod. Pod context management is only available in Pod conversations.",
            { tracked: false }
          )
        );
      }

      const space = await SpaceResource.fetchById(auth, conversation.spaceId);
      if (!space) {
        return new Err(new MCPError("Pod not found", { tracked: false }));
      }

      return new Ok({ pod: space });
    }

    if (isSandboxFunctionRunContext(toolContext.runContext)) {
      const space = toolContext.runContext.invocation.sandboxFunction.space;
      return new Ok({ pod: space });
    }
  }

  return new Err(new MCPError("No Pod context available", { tracked: false }));
}

/**
 * Checks if the user has write permissions for the space.
 * Returns an error if they don't.
 */
export function checkWritePermission(
  auth: Authenticator,
  space: SpaceResource
): Result<void, MCPError> {
  if (!space.canWrite(auth)) {
    return new Err(
      new MCPError("You do not have write permissions for this Pod", {
        tracked: false,
      })
    );
  }
  return new Ok(undefined);
}

/**
 * Gets the space context and verifies write permissions for all spaces.
 * This is a convenience function that combines getProjectSpace and checkWritePermission.
 */
export async function getWritablePodContext(
  auth: Authenticator,
  from: { toolContext?: ToolContext } | { dustPod?: DustPodConfigurationType }
): Promise<Result<PodContext, MCPError>> {
  const contextRes = await getPod(auth, from);
  if (contextRes.isErr()) {
    return contextRes;
  }

  const { pod } = contextRes.value;

  // Check write permissions for all spaces.
  const permissionRes = checkWritePermission(auth, pod);
  if (permissionRes.isErr()) {
    return permissionRes;
  }

  return contextRes;
}

/**
 * Creates a success response with a JSON-formatted message.
 */
export function makeSuccessResponse(data: Record<string, unknown>): {
  type: "text";
  text: string;
}[] {
  return [
    {
      type: "text" as const,
      text: JSON.stringify(data, null, 2),
    },
  ];
}

/**
 * Wraps an async operation with standardized error handling.
 * Catches exceptions and converts them to MCPError results.
 */
export async function resolvePodUserRolesBySId(
  auth: Authenticator,
  pod: SpaceResource
): Promise<Map<string, "editor" | "member">> {
  const { groupsToProcess, allGroupMemberships } =
    await pod.fetchManualGroupsMemberships(auth, {
      shouldIncludeAllMembers: false,
    });

  const groupById = new Map(
    groupsToProcess.map((group) => [group.id, group] as const)
  );
  const membershipByUserId = new Map<number, { isEditor: boolean }>();

  for (const membership of allGroupMemberships) {
    const group = groupById.get(membership.groupId);
    if (!group) {
      continue;
    }

    const previous = membershipByUserId.get(membership.userId);
    membershipByUserId.set(membership.userId, {
      isEditor: Boolean(previous?.isEditor) || group.kind === "space_editors",
    });
  }

  const users = await UserResource.fetchByModelIds([
    ...membershipByUserId.keys(),
  ]);
  const roleByUserSId = new Map<string, "editor" | "member">();

  for (const user of users) {
    const membership = membershipByUserId.get(user.id);
    if (!membership) {
      continue;
    }
    roleByUserSId.set(user.sId, membership.isEditor ? "editor" : "member");
  }

  return roleByUserSId;
}

export async function getPodMemberAndEditorSIds(
  auth: Authenticator,
  pod: SpaceResource
): Promise<{ editorIds: string[]; memberIds: string[] }> {
  const roleByUserSId = await resolvePodUserRolesBySId(auth, pod);
  const editorIds: string[] = [];
  const memberIds: string[] = [];

  for (const [userSId, role] of roleByUserSId.entries()) {
    if (role === "editor") {
      editorIds.push(userSId);
    } else {
      memberIds.push(userSId);
    }
  }

  return { editorIds, memberIds };
}

export function partitionMembersToRemove(
  membersToRemove: string[],
  roleByUserSId: Map<string, "editor" | "member">
): { editorIds: string[]; memberIds: string[] } {
  const editorIds: string[] = [];
  const memberIds: string[] = [];

  for (const userId of membersToRemove) {
    const role = roleByUserSId.get(userId);
    if (role === "editor") {
      editorIds.push(userId);
    } else if (role === "member") {
      memberIds.push(userId);
    }
  }

  return { editorIds, memberIds };
}

export async function withErrorHandling<T>(
  operation: () => Promise<Result<T, MCPError>>,
  errorMessage: string
): Promise<Result<T, MCPError>> {
  try {
    return await operation();
  } catch (error) {
    return new Err(
      new MCPError(errorMessage, {
        cause: normalizeError(error),
      })
    );
  }
}

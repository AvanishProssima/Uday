import { Authenticator } from "@app/lib/auth";
import { DataSourceResource } from "@app/lib/resources/data_source_resource";
import { DataSourceViewResource } from "@app/lib/resources/data_source_view_resource";
import { SpaceResource } from "@app/lib/resources/space_resource";
import { WhatsAppConnectionModel } from "@app/lib/resources/storage/models/whatsapp_connection";
import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import {
  deleteSpacesActivity,
  deleteWorkspaceActivity,
} from "@app/poke/temporal/activities";
import { DataSourceViewFactory } from "@app/tests/utils/DataSourceViewFactory";
import { SpaceFactory } from "@app/tests/utils/SpaceFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { describe, expect, it, vi } from "vitest";

vi.mock("@app/lib/api/data_sources", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/lib/api/data_sources")>();
  return {
    ...actual,
    hardDeleteDataSource: vi.fn(
      async (auth: Authenticator, dataSource: DataSourceResource) => {
        const result = await dataSource.delete(auth, { hardDelete: true });
        if (result.isErr()) {
          throw result.error;
        }
      }
    ),
  };
});

vi.mock("@app/temporal/activation_scheduler/client", () => ({
  deleteActivationWorkspaceSchedule: vi.fn(async () => undefined),
}));

describe("deleteSpacesActivity", () => {
  it("deletes a data source shared with a later space", async () => {
    const workspace = await WorkspaceFactory.byok();
    const auth = await Authenticator.internalAdminForWorkspace(workspace.sId);
    const ownerSpace = await SpaceFactory.regular(workspace);
    const laterSpace = await SpaceFactory.regular(workspace);
    const defaultView = await DataSourceViewFactory.folder(
      workspace,
      ownerSpace
    );

    const sharedView =
      await DataSourceViewResource.createViewInSpaceFromDataSource(
        auth,
        laterSpace,
        defaultView.dataSource,
        ["node"]
      );
    expect(sharedView.isOk()).toBe(true);

    await deleteSpacesActivity({ workspaceId: workspace.sId });

    await expect(
      DataSourceResource.fetchById(auth, defaultView.dataSource.sId, {
        includeDeleted: true,
      })
    ).resolves.toBeNull();
    await expect(
      SpaceResource.fetchById(auth, ownerSpace.sId, { includeDeleted: true })
    ).resolves.toBeNull();
    await expect(
      SpaceResource.fetchById(auth, laterSpace.sId, { includeDeleted: true })
    ).resolves.toBeNull();
  });
});

describe("deleteWorkspaceActivity", () => {
  it("destroys the workspace's WhatsApp Connection rows — live and soft-deleted — before hard-deleting the workspace (RESTRICT FK)", async () => {
    const workspace = await WorkspaceFactory.byok();
    const auth = await Authenticator.internalAdminForWorkspace(workspace.sId);
    const workspaceId = auth.getNonNullableWorkspace().id;

    const live = await WhatsAppConnectionModel.create({
      workspaceId,
      wabaId: "102290129340398",
      phoneNumberId: "106540352301",
      oauthConnectionId: "con_whatsapp_delete_test",
      catalogState: [],
      deletedAt: null,
    });
    // A disconnect only soft-deletes: the row (and its RESTRICT FK reference)
    // survives until this activity removes it.
    await WhatsAppConnectionModel.create({
      workspaceId,
      wabaId: "102290129340398",
      phoneNumberId: "106540352302",
      oauthConnectionId: "con_whatsapp_delete_test_old",
      catalogState: [],
      deletedAt: new Date(),
    });

    await deleteWorkspaceActivity({ workspaceId: workspace.sId });

    await expect(
      WhatsAppConnectionModel.count({ where: { workspaceId } })
    ).resolves.toBe(0);
    await expect(
      WhatsAppConnectionModel.count({ where: { id: live.id } })
    ).resolves.toBe(0);
  });

  // Both tables reference workspaces with ON DELETE RESTRICT (ticket #461):
  // without the destroys in deleteWorkspaceActivity the workspace hard
  // delete fails on the foreign key.
  it("destroys the workspace's WhatsApp send-ledger and notification-queue rows before hard-deleting the workspace (RESTRICT FK)", async () => {
    const workspace = await WorkspaceFactory.byok();
    const auth = await Authenticator.internalAdminForWorkspace(workspace.sId);
    const workspaceModelId = auth.getNonNullableWorkspace().id;

    const recorded =
      await WhatsAppSendLedgerResource.recordAcceptedSendForWorkspaceModelId({
        workspaceModelId,
        wamid: "wamid_delete_test",
        kind: "task_assignment",
        templateName: "task_assigned",
        language: "en",
        bindingIdModelId: null,
        recipientPhone: "919876543210",
        dedupeKey: "task-assigned-delete-test",
      });
    expect(recorded.isOk()).toBe(true);
    const enqueued =
      await WhatsAppNotificationResource.enqueueForWorkspaceModelId(
        workspaceModelId,
        {
          kind: "reminder",
          dedupeKey: "reminder-delete-test",
          releaseAt: new Date(Date.now() + 60_000),
          payload: {},
        }
      );
    expect(enqueued.isOk() && enqueued.value.created).toBe(true);

    await deleteWorkspaceActivity({ workspaceId: workspace.sId });

    await expect(
      WhatsAppSendLedgerResource.listForWorkspaceModelId(workspaceModelId)
    ).resolves.toEqual([]);
    await expect(
      WhatsAppNotificationResource.listForWorkspaceModelId(workspaceModelId)
    ).resolves.toEqual([]);
  });
});

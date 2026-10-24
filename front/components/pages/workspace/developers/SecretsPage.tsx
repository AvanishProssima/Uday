import { useSendNotification } from "@app/hooks/useNotification";
import { useAuth, useWorkspace } from "@app/lib/auth/AuthContext";
import { useSubmitFunction } from "@app/lib/client/utils";
import { clientFetch } from "@app/lib/egress/client";
import { useUdayAppSecrets } from "@app/lib/swr/apps";
import type { UdayAppSecretType } from "@app/types/uday_app_secret";
import { PencilIcon } from "@heroicons/react/20/solid";
import {
  BookOpen01,
  Brackets,
  Button,
  Clipboard,
  Dialog,
  DialogContainer,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Page,
  Plus,
  Trash01,
} from "@uday-tt/sparkle";
import { useState } from "react";
import { useSWRConfig } from "swr";

export function SecretsPage() {
  const owner = useWorkspace();
  const { isAdmin } = useAuth();

  const { mutate } = useSWRConfig();
  const defaultSecret = { name: "", value: "" };
  const [newUdayAppSecret, setNewUdayAppSecret] =
    useState<UdayAppSecretType>(defaultSecret);
  const [secretToRevoke, setSecretToRevoke] =
    useState<UdayAppSecretType | null>(null);
  const [isNewSecretPromptOpen, setIsNewSecretPromptOpen] = useState(false);
  const [isInputNameDisabled, setIsInputNameDisabled] = useState(false);
  const sendNotification = useSendNotification();

  const { secrets } = useUdayAppSecrets(owner);

  const { submit: handleGenerate, isSubmitting: isGenerating } =
    useSubmitFunction(async (secret: UdayAppSecretType) => {
      const r = await clientFetch(`/api/w/${owner.sId}/uday_app_secrets`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: secret.name, value: secret.value }),
      });
      if (r.ok) {
        await mutate(`/api/w/${owner.sId}/uday_app_secrets`);
        setIsNewSecretPromptOpen(false);
        setNewUdayAppSecret(defaultSecret);
        sendNotification({
          type: "success",
          title: "Secret saved",
          description: "Successfully saved the secret value securely.",
        });
      } else {
        const msg = await r.text();
        sendNotification({
          type: "error",
          title: "Error saving secret",
          description: `An error occurred while saving the secret value: ${msg}`,
        });
      }
    });

  const { submit: handleRevoke, isSubmitting: isRevoking } = useSubmitFunction(
    async (secret: UdayAppSecretType) => {
      await clientFetch(
        `/api/w/${owner.sId}/uday_app_secrets/${secret.name}/destroy`,
        {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
        }
      );
      await mutate(`/api/w/${owner.sId}/uday_app_secrets`);
      setSecretToRevoke(null);
      sendNotification({
        type: "success",
        title: "Secret deleted",
        description: `Successfully deleted ${secret.name}.`,
      });
    }
  );

  const cleanSecretName = (name: string) => {
    return name.replace(/[^a-zA-Z0-9_]/g, "").toUpperCase();
  };

  const handleUpdate = (secret: UdayAppSecretType) => {
    setNewUdayAppSecret({ ...secret, value: "" });
    setIsNewSecretPromptOpen(true);
    setIsInputNameDisabled(true);
  };

  return (
    <>
      {secretToRevoke ? (
        <Dialog
          open={true}
          onOpenChange={(open) => {
            if (!open) {
              setSecretToRevoke(null);
            }
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete {secretToRevoke?.name}</DialogTitle>
            </DialogHeader>
            <DialogContainer>
              Are you sure you want to delete the secret{" "}
              <strong>{secretToRevoke?.name}</strong>?
            </DialogContainer>
            <DialogFooter
              leftButtonProps={{
                label: "Cancel",
                variant: "outline",
                onClick: () => setSecretToRevoke(null),
              }}
              rightButtonProps={{
                label: "Delete",
                variant: "warning",
                onClick: () => handleRevoke(secretToRevoke),
              }}
            />
          </DialogContent>
        </Dialog>
      ) : null}
      <Dialog
        open={isNewSecretPromptOpen}
        onOpenChange={(open) => {
          if (!open) {
            setIsNewSecretPromptOpen(false);
          }
        }}
      >
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>
              {isInputNameDisabled ? "Update" : "New"} Developer Secret
            </DialogTitle>
          </DialogHeader>
          <DialogContainer>
            <Input
              message="Secret names must be alphanumeric and underscore characters only."
              name="Secret Name"
              placeholder="SECRET_NAME"
              value={newUdayAppSecret.name}
              disabled={isInputNameDisabled}
              onChange={(e) =>
                setNewUdayAppSecret({
                  ...newUdayAppSecret,
                  name: cleanSecretName(e.target.value),
                })
              }
            />
            <Input
              // prevent autocompletion of secrets
              autoComplete="off"
              message="Secret values are encrypted and stored securely in our database."
              name="Secret value"
              placeholder="Type the secret value"
              value={newUdayAppSecret.value}
              onChange={(e) =>
                setNewUdayAppSecret({
                  ...newUdayAppSecret,
                  value: e.target.value,
                })
              }
            />
            <p className="text-xs text-muted-foreground"></p>
          </DialogContainer>
          <DialogFooter
            leftButtonProps={{
              label: "Cancel",
              variant: "outline",
              onClick: () => setIsNewSecretPromptOpen(false),
            }}
            rightButtonProps={{
              label: isInputNameDisabled ? "Update" : "Create",
              variant: "primary",
              onClick: () => handleGenerate(newUdayAppSecret),
            }}
          />
        </DialogContent>
      </Dialog>

      <Page.Vertical gap="xl" align="stretch">
        <Page.Header
          title="Developer Secrets"
          icon={Brackets}
          description="Secrets usable in Uday apps or MCP servers to safely store sensitive data."
        />{" "}
        <Page.Vertical align="stretch" gap="md">
          <Page.Horizontal align="stretch">
            <div className="w-full" />
            <Button
              label="Read the API reference"
              size="sm"
              variant="outline"
              icon={BookOpen01}
              onClick={() => {
                window.open(
                  "https://uday.prossimatech.com/reference/developer-platform-overview#developer-secrets",
                  "_blank"
                );
              }}
            />
            {isAdmin && (
              <Button
                label="Create Secret"
                variant="primary"
                onClick={async () => {
                  setNewUdayAppSecret(defaultSecret);
                  setIsInputNameDisabled(false);
                  setIsNewSecretPromptOpen(true);
                }}
                icon={Plus}
                disabled={isGenerating || isRevoking}
              />
            )}
          </Page.Horizontal>
          <div className="w-full space-y-4 divide-y divide-separator">
            <div className="flex w-full flex-col space-y-4 pt-4">
              {secrets
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((secret) => (
                  <div
                    key={secret.name}
                    className="flex items-center space-x-4"
                  >
                    <div className="flex items-center space-x-2">
                      <pre className="rounded bg-muted-background p-2 text-sm text-foreground">
                        env.secrets.{secret.name}
                      </pre>
                      <Button
                        variant="outline"
                        icon={Clipboard}
                        onClick={() => {
                          const text = `env.secrets.${secret.name}`;
                          void navigator.clipboard.writeText(text);
                          sendNotification({
                            type: "success",
                            title: "Copied to clipboard",
                            description: `Copied ${text} to clipboard.`,
                          });
                        }}
                      />
                    </div>
                    <div className="flex-grow overflow-hidden"></div>
                    {isAdmin && (
                      <>
                        <div className="flex-none px-2">
                          <Button
                            variant="outline"
                            disabled={isRevoking || isGenerating}
                            onClick={async () => {
                              handleUpdate(secret);
                            }}
                            icon={PencilIcon}
                          />
                        </div>
                        <div className="flex-none">
                          <Button
                            variant="warning"
                            disabled={isRevoking || isGenerating}
                            onClick={async () => {
                              setSecretToRevoke(secret);
                            }}
                            icon={Trash01}
                          />
                        </div>
                      </>
                    )}
                  </div>
                ))}
            </div>
          </div>
        </Page.Vertical>
      </Page.Vertical>
      <div className="h-12" />
    </>
  );
}

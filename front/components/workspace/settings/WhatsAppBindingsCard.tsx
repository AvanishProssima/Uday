import { useFeatureFlags } from "@app/lib/auth/AuthContext";
import { useMembers } from "@app/lib/swr/memberships";
import {
  addWhatsAppPhoneBinding,
  removeWhatsAppPhoneBinding,
  updateWhatsAppPhoneBindingNumber,
  useWhatsAppPhoneBindings,
} from "@app/lib/swr/whatsapp";
import type { LightUserType, WorkspaceType } from "@app/types/user";
import type { WhatsAppPhoneBindingType } from "@app/types/whatsapp";
import {
  Button,
  ContentMessage,
  ContextItem,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
} from "@uday-tt/sparkle";
import { useState } from "react";

// The Phone Bindings' admin surface (ticket #460): enter/edit/remove the
// workspace's teammates' WhatsApp numbers (E.164-normalized server-side),
// the consent state + source per binding, the Verified Number state and the
// failed-delivery flags (with actionable messaging), and the STOP list.
// Flag-gated on `whatsapp_integration` (default OFF).

interface WhatsAppBindingsCardProps {
  owner: WorkspaceType;
}

export function WhatsAppBindingsCard({ owner }: WhatsAppBindingsCardProps) {
  const { hasFeature } = useFeatureFlags();
  if (!hasFeature("whatsapp_integration")) {
    return null;
  }
  return <WhatsAppBindingsCardInner owner={owner} />;
}

function WhatsAppBindingsCardInner({ owner }: WhatsAppBindingsCardProps) {
  const { bindings, isLoading, mutateWhatsAppPhoneBindings } =
    useWhatsAppPhoneBindings({ workspaceId: owner.sId });
  const { members } = useMembers({ workspaceId: owner.sId });

  const [isAdding, setIsAdding] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [attested, setAttested] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; phone: string } | null>(
    null
  );

  const unboundMembers = members.filter(
    (member: LightUserType) =>
      !bindings.some((binding) => binding.userId === member.sId)
  );
  const userBySId = new Map<string, LightUserType>(
    members.map((member: LightUserType) => [member.sId, member])
  );

  const submitAdd = async () => {
    if (!selectedUserId || !phoneNumber.trim()) {
      setFormError("Pick a teammate and enter their phone number.");
      return;
    }
    setIsAdding(true);
    setFormError(null);
    try {
      const result = await addWhatsAppPhoneBinding({
        workspaceId: owner.sId,
        userId: selectedUserId,
        phoneNumber: phoneNumber.trim(),
        consentSource: attested ? "admin_attestation" : null,
      });
      if (result.isErr()) {
        setFormError(result.error.message);
        return;
      }
      setSelectedUserId(null);
      setPhoneNumber("");
      setAttested(false);
      await mutateWhatsAppPhoneBindings();
    } finally {
      setIsAdding(false);
    }
  };

  const submitEdit = async () => {
    if (!editing || !editing.phone.trim()) {
      return;
    }
    const result = await updateWhatsAppPhoneBindingNumber({
      workspaceId: owner.sId,
      bindingId: editing.id,
      phoneNumber: editing.phone.trim(),
    });
    if (result.isErr()) {
      setFormError(result.error.message);
      return;
    }
    setEditing(null);
    await mutateWhatsAppPhoneBindings();
  };

  const remove = async (binding: WhatsAppPhoneBindingType) => {
    const result = await removeWhatsAppPhoneBinding({
      workspaceId: owner.sId,
      bindingId: binding.sId,
    });
    if (result.isErr()) {
      setFormError(result.error.message);
      return;
    }
    await mutateWhatsAppPhoneBindings();
  };

  return (
    <ContextItem
      title="WhatsApp numbers (Phone Bindings)"
      visual={<span className="text-base">📱</span>}
      action={
        <Button
          label={isAdding ? "Adding…" : "Add number"}
          disabled={isAdding || unboundMembers.length === 0}
          variant="primary"
          onClick={() => void submitAdd()}
        />
      }
    >
      <ContextItem.Description>
        <div className="flex flex-col gap-3 pt-1 text-sm text-element-600">
          <span>
            Teammates' WhatsApp numbers. A number becomes a Verified Number when
            the workspace's first message to it is delivered; a failed delivery
            is flagged below. A teammate sending STOP revokes consent
            immediately and locks the binding.
          </span>

          {formError ? (
            <ContentMessage variant="warning">{formError}</ContentMessage>
          ) : null}

          {/* Add form: member picker + number + the attestation checkbox */}
          <div className="flex flex-wrap items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  isSelect
                  label={
                    selectedUserId
                      ? (userBySId.get(selectedUserId)?.email ?? "Teammate")
                      : "Pick a teammate"
                  }
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {unboundMembers.map((member: LightUserType) => (
                  <DropdownMenuItem
                    key={member.sId}
                    label={member.email ?? member.fullName}
                    onClick={() => setSelectedUserId(member.sId)}
                  />
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Input
              placeholder="+919876543210"
              value={phoneNumber}
              onChange={(e) => setPhoneNumber(e.target.value)}
              className="w-48"
              name="whatsapp-binding-phone"
            />
            <label className="flex items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={attested}
                onChange={(e) => setAttested(e.target.checked)}
              />
              Admin-attested consent
            </label>
          </div>

          {/* Bindings list: verification, consent, delivery flag, STOP */}
          {isLoading ? (
            <span>Loading…</span>
          ) : bindings.length === 0 ? (
            <span>No numbers yet.</span>
          ) : (
            <div className="flex flex-col gap-2">
              {bindings.map((binding) => {
                const user = userBySId.get(binding.userId);
                return (
                  <div
                    key={binding.sId}
                    className="flex flex-col gap-1 rounded-md border border-border p-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {user?.fullName ?? user?.email ?? binding.userId}
                      </span>
                      {editing?.id === binding.sId ? (
                        <>
                          <Input
                            value={editing.phone}
                            onChange={(e) =>
                              setEditing({
                                id: binding.sId,
                                phone: e.target.value,
                              })
                            }
                            className="w-40"
                            name={`whatsapp-edit-${binding.sId}`}
                          />
                          <Button
                            label="Save"
                            size="sm"
                            variant="primary"
                            onClick={() => void submitEdit()}
                          />
                          <Button
                            label="Cancel"
                            size="sm"
                            variant="outline"
                            onClick={() => setEditing(null)}
                          />
                        </>
                      ) : (
                        <>
                          <span className="font-mono">{binding.phone}</span>
                          <Button
                            label="Edit"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setEditing({
                                id: binding.sId,
                                phone: binding.phone,
                              })
                            }
                          />
                          <Button
                            label="Remove"
                            size="sm"
                            variant="outline"
                            onClick={() => void remove(binding)}
                          />
                        </>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span>
                        Consent: {binding.consentState}
                        {binding.consentSource
                          ? ` (${binding.consentSource.replace(/_/g, " ")})`
                          : ""}
                      </span>
                      <span>·</span>
                      <span>
                        {binding.verifiedAt
                          ? "Verified Number"
                          : "Not verified yet"}
                      </span>
                      {binding.stoppedAt ? (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-warning-500">
                            STOPPED — sends refused
                          </span>
                        </>
                      ) : null}
                    </div>
                    {binding.lastDeliveryError ? (
                      <ContentMessage variant="warning">
                        {binding.lastDeliveryError.message}
                      </ContentMessage>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ContextItem.Description>
    </ContextItem>
  );
}

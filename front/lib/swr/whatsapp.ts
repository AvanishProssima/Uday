import { clientFetch } from "@app/lib/egress/client";
import { useFetcher, useSWRWithDefaults } from "@app/lib/swr/swr";
import type { APIError, WithAPIErrorResponse } from "@app/types/error";
import { isAPIErrorResponse } from "@app/types/error";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import type {
  WhatsAppConnectionType,
  WhatsAppPhoneBindingType,
} from "@app/types/whatsapp";
import type { Fetcher } from "swr";

// The WhatsApp Connection's client seam (ticket #459) — every network
// operation the admin surface and the Embedded Signup launcher need
// (REACT2: network ops live in SWR files).

export interface GetWhatsAppConnectionResponseBody {
  connection: WhatsAppConnectionType | null;
}

export function useWhatsAppConnection({
  workspaceId,
  disabled,
}: {
  workspaceId: string;
  disabled?: boolean;
}) {
  const { fetcher } = useFetcher();
  const connectionFetcher: Fetcher<GetWhatsAppConnectionResponseBody> = fetcher;

  const { data, error, mutate, isLoading } = useSWRWithDefaults(
    `/api/w/${workspaceId}/whatsapp/connection`,
    connectionFetcher,
    { disabled }
  );

  return {
    connection: data?.connection ?? null,
    isError: !!error,
    isLoading,
    mutateWhatsAppConnection: mutate,
  };
}

export interface GetWhatsAppEmbeddedSignupConfigResponseBody {
  enabled: boolean;
  appId: string | null;
  configId: string | null;
}

export function useWhatsAppEmbeddedSignupConfig({
  workspaceId,
  disabled,
}: {
  workspaceId: string;
  disabled?: boolean;
}) {
  const { fetcher } = useFetcher();
  const configFetcher: Fetcher<GetWhatsAppEmbeddedSignupConfigResponseBody> =
    fetcher;

  const { data, error, isLoading } = useSWRWithDefaults(
    `/api/w/${workspaceId}/oauth/whatsapp/embedded_signup_config`,
    configFetcher,
    { disabled }
  );

  return {
    signupConfig: data ?? null,
    isError: !!error,
    isLoading,
  };
}

export interface PostWhatsAppCompleteResponseBody {
  connection: {
    connection_id: string;
    provider: string;
    status: string;
    metadata: Record<string, string>;
  };
  whatsappConnection: WhatsAppConnectionType;
}

/**
 * The Embedded Signup launcher's completion call: posts the FB.login
 * callback values; the server-side flow runs and both connection records
 * are created. The returned `connection` is the shape the connect dialog's
 * `connection_finalized` postMessage contract expects.
 */
export async function postWhatsAppEmbeddedSignupComplete({
  workspaceId,
  code,
  wabaId,
  phoneNumberId,
}: {
  workspaceId: string;
  code: string;
  wabaId: string;
  phoneNumberId: string;
}): Promise<Result<PostWhatsAppCompleteResponseBody, APIError>> {
  const res = await clientFetch(
    `/api/w/${workspaceId}/oauth/whatsapp/complete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, wabaId, phoneNumberId }),
    }
  );

  const result: WithAPIErrorResponse<PostWhatsAppCompleteResponseBody> =
    await res.json();

  if (isAPIErrorResponse(result)) {
    return new Err(result.error);
  }
  if (!res.ok) {
    return new Err({
      type: "invalid_request_error",
      message: `Failed to complete the WhatsApp connection: ${res.statusText}`,
    });
  }
  return new Ok(result);
}

export async function disconnectWhatsAppConnection({
  workspaceId,
}: {
  workspaceId: string;
}): Promise<Result<{ success: boolean }, APIError>> {
  const res = await clientFetch(`/api/w/${workspaceId}/whatsapp/connection`, {
    method: "DELETE",
  });

  const result: WithAPIErrorResponse<{ success: boolean }> = await res.json();

  if (isAPIErrorResponse(result)) {
    return new Err(result.error);
  }
  if (!res.ok) {
    return new Err({
      type: "invalid_request_error",
      message: `Failed to disconnect WhatsApp: ${res.statusText}`,
    });
  }
  return new Ok(result);
}

export interface PostWhatsAppConnectionAgentResponseBody {
  connection: WhatsAppConnectionType;
}

/**
 * Set (or, with null, clear) the workspace's WhatsApp Agent (ticket #462).
 * Returns the refreshed connection state, which carries the designation.
 */
export async function setWhatsAppConnectionAgent({
  workspaceId,
  agentConfigurationId,
}: {
  workspaceId: string;
  agentConfigurationId: string | null;
}): Promise<Result<PostWhatsAppConnectionAgentResponseBody, APIError>> {
  const res = await clientFetch(
    `/api/w/${workspaceId}/whatsapp/connection/agent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentConfigurationId }),
    }
  );

  const result: WithAPIErrorResponse<PostWhatsAppConnectionAgentResponseBody> =
    await res.json();

  if (isAPIErrorResponse(result)) {
    return new Err(result.error);
  }
  if (!res.ok) {
    return new Err({
      type: "invalid_request_error",
      message: `Failed to set the WhatsApp Agent: ${res.statusText}`,
    });
  }
  return new Ok(result);
}

// ─── Phone Bindings (ticket #460) ────────────────────────────────────────────

export interface GetWhatsAppPhoneBindingsResponseBody {
  bindings: WhatsAppPhoneBindingType[];
}

export function useWhatsAppPhoneBindings({
  workspaceId,
  disabled,
}: {
  workspaceId: string;
  disabled?: boolean;
}) {
  const { fetcher } = useFetcher();
  const bindingsFetcher: Fetcher<GetWhatsAppPhoneBindingsResponseBody> =
    fetcher;

  const { data, error, mutate, isLoading } = useSWRWithDefaults(
    `/api/w/${workspaceId}/whatsapp/phone_bindings`,
    bindingsFetcher,
    { disabled }
  );

  return {
    bindings: data?.bindings ?? [],
    isError: !!error,
    isLoading,
    mutateWhatsAppPhoneBindings: mutate,
  };
}

export interface PostWhatsAppPhoneBindingResponseBody {
  binding: WhatsAppPhoneBindingType;
}

export async function addWhatsAppPhoneBinding({
  workspaceId,
  userId,
  phoneNumber,
  consentSource,
}: {
  workspaceId: string;
  userId: string;
  phoneNumber: string;
  consentSource: "admin_attestation" | null;
}): Promise<Result<PostWhatsAppPhoneBindingResponseBody, APIError>> {
  const res = await clientFetch(
    `/api/w/${workspaceId}/whatsapp/phone_bindings`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, phoneNumber, consentSource }),
    }
  );

  const result: WithAPIErrorResponse<PostWhatsAppPhoneBindingResponseBody> =
    await res.json();

  if (isAPIErrorResponse(result)) {
    return new Err(result.error);
  }
  if (!res.ok) {
    return new Err({
      type: "invalid_request_error",
      message: `Failed to add the phone number: ${res.statusText}`,
    });
  }
  return new Ok(result);
}

export async function updateWhatsAppPhoneBindingNumber({
  workspaceId,
  bindingId,
  phoneNumber,
}: {
  workspaceId: string;
  bindingId: string;
  phoneNumber: string;
}): Promise<Result<PostWhatsAppPhoneBindingResponseBody, APIError>> {
  const res = await clientFetch(
    `/api/w/${workspaceId}/whatsapp/phone_bindings/${bindingId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber }),
    }
  );

  const result: WithAPIErrorResponse<PostWhatsAppPhoneBindingResponseBody> =
    await res.json();

  if (isAPIErrorResponse(result)) {
    return new Err(result.error);
  }
  if (!res.ok) {
    return new Err({
      type: "invalid_request_error",
      message: `Failed to update the phone number: ${res.statusText}`,
    });
  }
  return new Ok(result);
}

export async function removeWhatsAppPhoneBinding({
  workspaceId,
  bindingId,
}: {
  workspaceId: string;
  bindingId: string;
}): Promise<Result<{ success: boolean }, APIError>> {
  const res = await clientFetch(
    `/api/w/${workspaceId}/whatsapp/phone_bindings/${bindingId}`,
    { method: "DELETE" }
  );

  const result: WithAPIErrorResponse<{ success: boolean }> = await res.json();

  if (isAPIErrorResponse(result)) {
    return new Err(result.error);
  }
  if (!res.ok) {
    return new Err({
      type: "invalid_request_error",
      message: `Failed to remove the phone number: ${res.statusText}`,
    });
  }
  return new Ok(result);
}

export interface GetMeWhatsAppResponseBody {
  binding: WhatsAppPhoneBindingType | null;
}

export function useMyWhatsAppBinding({
  workspaceId,
  disabled,
}: {
  workspaceId: string;
  disabled?: boolean;
}) {
  const { fetcher } = useFetcher();
  const bindingFetcher: Fetcher<GetMeWhatsAppResponseBody> = fetcher;

  const { data, error, mutate, isLoading } = useSWRWithDefaults(
    `/api/w/${workspaceId}/me/whatsapp`,
    bindingFetcher,
    { disabled }
  );

  return {
    binding: data?.binding ?? null,
    isError: !!error,
    isLoading,
    mutateMyWhatsAppBinding: mutate,
  };
}

export async function setMyWhatsAppToggle({
  workspaceId,
  enabled,
}: {
  workspaceId: string;
  enabled: boolean;
}): Promise<Result<PostWhatsAppPhoneBindingResponseBody, APIError>> {
  const res = await clientFetch(`/api/w/${workspaceId}/me/whatsapp`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });

  const result: WithAPIErrorResponse<PostWhatsAppPhoneBindingResponseBody> =
    await res.json();

  if (isAPIErrorResponse(result)) {
    return new Err(result.error);
  }
  if (!res.ok) {
    return new Err({
      type: "invalid_request_error",
      message: `Failed to save your WhatsApp preference: ${res.statusText}`,
    });
  }
  return new Ok(result);
}

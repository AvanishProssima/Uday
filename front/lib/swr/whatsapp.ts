import { clientFetch } from "@app/lib/egress/client";
import { useFetcher, useSWRWithDefaults } from "@app/lib/swr/swr";
import type { APIError, WithAPIErrorResponse } from "@app/types/error";
import { isAPIErrorResponse } from "@app/types/error";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import type { WhatsAppConnectionType } from "@app/types/whatsapp";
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

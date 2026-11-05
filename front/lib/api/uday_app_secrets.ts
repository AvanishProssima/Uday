import type { Authenticator } from "@app/lib/auth";
import { UdayAppSecretModel } from "@app/lib/models/uday_app_secret";
import { decrypt } from "@app/types/shared/utils/encryption";
import { redactString } from "@app/types/shared/utils/string_utils";
import type { UdayAppSecretType } from "@app/types/uday_app_secret";

export async function getUdayAppSecrets(
  auth: Authenticator,
  clear = false
): Promise<UdayAppSecretType[]> {
  const owner = auth.workspace();
  if (!owner) {
    return [];
  }

  const secrets = await UdayAppSecretModel.findAll({
    where: {
      workspaceId: owner.id,
    },
    order: [["name", "DESC"]],
  });

  return secrets.map((s) => {
    const clearSecret = decrypt({
      encrypted: s.hash,
      key: owner.sId,
      useCase: "developer_secret",
    });
    return {
      name: s.name,
      value: clear ? clearSecret : redactString(clearSecret, 1),
    };
  });
}

export async function getUdayAppSecret(
  auth: Authenticator,
  name: string
): Promise<UdayAppSecretModel | null> {
  const owner = auth.workspace();
  if (!owner) {
    return null;
  }

  const secret = await UdayAppSecretModel.findOne({
    where: {
      name: name,
      workspaceId: owner.id,
    },
  });

  if (!secret) {
    return null;
  }

  return secret;
}

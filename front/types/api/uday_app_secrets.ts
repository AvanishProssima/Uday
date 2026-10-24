import type { UdayAppSecretType } from "@app/types/uday_app_secret";

export type GetUdayAppSecretsResponseBody = {
  secrets: UdayAppSecretType[];
};

export type PostUdayAppSecretsResponseBody = {
  secret: UdayAppSecretType;
};

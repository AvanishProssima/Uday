import type { AccountIdentityReader } from "@app/lib/api/costs/aws_clients";
import { awsSourceError, CostAwsError } from "@app/lib/api/costs/aws_errors";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";
import { GetCallerIdentityCommand } from "@aws-sdk/client-sts";

/**
 * The AWS account the app itself runs in. For the Cost & Architecture dashboard
 * (spec #505) that account *is* "Uday": nothing has to be configured for the
 * dashboard to tell Uday's spend apart from other linked accounts' spend.
 */
export async function fetchCurrentAccountId(
  client: AccountIdentityReader
): Promise<Result<string, CostAwsError>> {
  try {
    const identity = await client.send(new GetCallerIdentityCommand({}));
    if (identity.Account === undefined) {
      return new Err(
        new CostAwsError(
          "account_identity",
          "AWS returned no account id for the caller identity"
        )
      );
    }
    return new Ok(identity.Account);
  } catch (err) {
    return new Err(awsSourceError("account_identity", err));
  }
}

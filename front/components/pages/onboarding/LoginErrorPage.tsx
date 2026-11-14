import { UdayLogoSquare } from "@app/components/UdayBrand";
import config from "@app/lib/api/config";
import { LinkWrapper, useSearchParam } from "@app/lib/platform";
import { Button, Icon, LogIn01, Page } from "@uday-tt/sparkle";

const defaultErrorMessageClassName = "text-base text-primary-100";

function getErrorMessage(domain: string | null, reason: string | null) {
  const headerNode = (
    <Page.Header
      title={<span className="text-primary-50">We couldn't log you in.</span>}
    />
  );

  if (domain || reason === "invalid_domain") {
    return (
      <>
        {headerNode}
        <p className={defaultErrorMessageClassName}>
          The domain {domain ? `@${domain}` : ""} attached to your email address
          is not authorized to join this workspace.
          <br />
          Please contact your workspace admin to get access or contact us at
          ashish@prossimatech.com for assistance.
        </p>
      </>
    );
  }

  switch (reason) {
    case "unauthorized":
      return (
        <>
          {headerNode}
          <p className={defaultErrorMessageClassName}>
            Oops! Looks like you're not authorized to access this application
            yet.
            <br />
            To gain access, please ask your workspace administrator to add you
            or, your domain. <br />
            Need more help? Email us at ashish@prossimatech.com.
          </p>
        </>
      );

    case "blacklisted_domain":
      // Deliberately shady message, to avoid frauders to know they are
      // blacklisted and try another domain
      return (
        <>
          {headerNode}
          <p className={defaultErrorMessageClassName}>
            Unfortunately, we cannot provide access to Uday at this time.
            <br />
            Have a nice day.
          </p>
        </>
      );

    case "email_not_verified":
      return (
        <>
          <Page.Header
            title={
              <span className="text-primary-50">
                Keep an eye
                <br />
                on your inbox!
              </span>
            }
          />
          <p className={defaultErrorMessageClassName}>
            For your security, we need to verify your email address.
            <br />
            Check your inbox for a verification email.
          </p>
          <p className="text-sm font-normal italic text-primary-300">
            Not seeing it?
            <br />
            Check your spam folder.
          </p>

          <Button
            variant="outline"
            size="sm"
            label="Sign in"
            icon={LogIn01}
            onClick={() => {
              window.location.href = `${config.getApiBaseUrl()}/api/workos/login?returnTo=/api/login`;
            }}
          />
        </>
      );

    case "invalid_invitation_token":
      return (
        <>
          {headerNode}
          <p className={defaultErrorMessageClassName}>
            The invitation is no longer valid.
            <br />
            To gain access, please ask your workspace administrator to add you
            or.
            <br />
            Need more help? Email us at ashish@prossimatech.com.
          </p>
        </>
      );

    case "invitation_token_email_mismatch":
      return (
        <>
          {headerNode}
          <p className={defaultErrorMessageClassName}>
            It looks like there's a mismatch between the invitation and the
            email address provided.
            <br />
            Please verify your email or contact your workspace administrator for
            assistance.
            <br />
            Need more help? Email us at ashish@prossimatech.com.
          </p>
        </>
      );

    case "zoho_not_configured":
      return (
        <>
          {headerNode}
          <p className={defaultErrorMessageClassName}>
            Sign in with Zoho isn't set up yet.
            <br />
            Please use another sign-in method for now, or contact us at
            ashish@prossimatech.com.
          </p>
        </>
      );

    case "revoked":
      return (
        <>
          {headerNode}
          <p className={defaultErrorMessageClassName}>
            Your access to the workspace has expired!
            <br />
            Contact your workspace administrator to update your role.
            <br />
            Need more help? Email us at ashish@prossimatech.com.
          </p>
        </>
      );

    default:
      return (
        <>
          {headerNode}
          <p className={defaultErrorMessageClassName}>
            Please contact us at ashish@prossimatech.com for assistance.
          </p>
        </>
      );
  }
}

export function LoginErrorPage() {
  const domain = useSearchParam("domain");
  const reason = useSearchParam("reason");
  const errorMessage = getErrorMessage(domain, reason);

  return (
    <>
      <div className="fixed bottom-0 left-0 right-0 top-0 -z-50 bg-primary-800" />
      <main className="z-10 mx-6">
        <div className="flex h-full flex-col items-center justify-center">
          <div className="flex flex-col items-center gap-6 text-center">
            <Icon visual={UdayLogoSquare} size="lg" />
            <div className="flex flex-col items-center gap-6">
              {errorMessage}
            </div>
            <LinkWrapper href="/">
              <Button variant="primary" label="Back to homepage" size="sm" />
            </LinkWrapper>
          </div>
        </div>
      </main>
    </>
  );
}

export default LoginErrorPage;

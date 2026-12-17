import { useTranslation } from "react-i18next";

export const ERROR_LOGIN_VALIDATE_MISSINGUSERNAME = "konnect.error.login.validate.missingUsername";
export const ERROR_LOGIN_VALIDATE_MISSINGPASSWORD = "konnect.error.login.validate.missingPassword";
export const ERROR_LOGIN_FAILED = "konnect.error.login.failed";
export const ERROR_LOGIN_VALIDATE_MISSINGCODE = "konnect.error.login.validate.missingCode";
export const ERROR_LOGIN_SECOND_FACTOR_INVALID = "konnect.error.login.secondFactor.invalid";
export const ERROR_LOGIN_SECOND_FACTOR_LOCKED = "konnect.error.login.secondFactor.locked";
export const ERROR_LOGIN_SECOND_FACTOR_UNSUPPORTED = "konnect.error.login.secondFactor.unsupported";
export const ERROR_LOGIN_SECOND_FACTOR_EXPIRED = "konnect.error.login.secondFactor.expired";
export const ERROR_LOGIN_SECOND_FACTOR_PASSKEY_FAILED = "konnect.error.login.secondFactor.passkeyFailed";
export const ERROR_LOGIN_SECOND_FACTOR_PASSKEY_INVALID = "konnect.error.login.secondFactor.passkeyInvalid";
export const ERROR_HTTP_NETWORK_ERROR = "konnect.error.http.networkError";
export const ERROR_HTTP_UNEXPECTED_RESPONSE_STATUS = "konnect.error.http.unexpectedResponseStatus";
export const ERROR_HTTP_UNEXPECTED_RESPONSE_STATE = "konnect.error.http.unexpectedResponseState";

// Error with values.
export class ExtendedError extends Error {
  values: Record<string, unknown> | undefined = undefined;

  constructor(message: string, values?: Record<string, unknown>) {
    super(message);
    if (Error.captureStackTrace !== undefined) {
      Error.captureStackTrace(this, ExtendedError);
    }
    this.values = values;
  }
}

/*
 * What ErrorMessage can be handed, and what the slices keep. The message is the
 * translation key and the values are interpolated into it.
 */
export interface TranslatableError {
  message: string;
  values?: Record<string, unknown>;
}

/*
 * Turns anything caught into the shape the slices store. An Error satisfies
 * TranslatableError structurally, but storing the instance itself would put a
 * non-serialisable value in the state, which the store's own checks reject and
 * which time-travel debugging cannot carry. So the two fields that matter are
 * copied out and the instance is left behind.
 */
export function asError(value: unknown): TranslatableError {
  if (value instanceof ExtendedError) {
    return { message: value.message, values: value.values };
  }
  if (value instanceof Error) {
    return { message: value.message };
  }
  return { message: String(value) };
}

interface ErrorMessageProps {
  error?: TranslatableError | null;
  values?: Record<string, unknown>;
}

// Component to translate error text with values.
export function ErrorMessage(props: ErrorMessageProps) {
  const { error, values } = props;

  const { t } = useTranslation();

  if (!error) {
    return null;
  }

  // Values named at the call site win over those the error carried with it.
  const interpolation = { ...error.values, ...values };

  switch (error.message) {
    case ERROR_LOGIN_VALIDATE_MISSINGUSERNAME:
      return <>{t("konnect.error.login.validate.missingUsername", "Enter a valid value.", interpolation)}</>;
    case ERROR_LOGIN_VALIDATE_MISSINGPASSWORD:
      return <>{t("konnect.error.login.validate.missingPassword", "Enter your password.")}</>;
    case ERROR_LOGIN_FAILED:
      return <>{t("konnect.error.login.failed", "Logon failed. Please verify your credentials and try again.")}</>;
    case ERROR_LOGIN_VALIDATE_MISSINGCODE:
      return <>{t("konnect.error.login.validate.missingCode", "Enter your code.")}</>;
    case ERROR_LOGIN_SECOND_FACTOR_INVALID:
      return <>{t("konnect.error.login.secondFactor.invalid", "The code is not correct. Please try again.")}</>;
    case ERROR_LOGIN_SECOND_FACTOR_LOCKED:
      return (
        <>{t("konnect.error.login.secondFactor.locked", "Too many wrong codes. Please wait and try again later.")}</>
      );
    case ERROR_LOGIN_SECOND_FACTOR_PASSKEY_FAILED:
      return <>{t("konnect.error.login.secondFactor.passkeyFailed", "No passkey was used. Please try again.")}</>;
    case ERROR_LOGIN_SECOND_FACTOR_PASSKEY_INVALID:
      return (
        <>{t("konnect.error.login.secondFactor.passkeyInvalid", "The passkey was not accepted. Please try again.")}</>
      );
    case ERROR_LOGIN_SECOND_FACTOR_EXPIRED:
      return (
        <>
          {t("konnect.error.login.secondFactor.expired", "Your sign-in has expired. Please enter your password again.")}
        </>
      );
    case ERROR_LOGIN_SECOND_FACTOR_UNSUPPORTED:
      return (
        <>
          {t(
            "konnect.error.login.secondFactor.unsupported",
            "This account needs a second factor which cannot be used on this page.",
          )}
        </>
      );
    case ERROR_HTTP_NETWORK_ERROR:
      return <>{t("konnect.error.http.networkError", "Network error. Please check your connection and try again.")}</>;
    case ERROR_HTTP_UNEXPECTED_RESPONSE_STATUS:
      return (
        <>
          {t(
            "konnect.error.http.unexpectedResponseStatus",
            "Unexpected HTTP response: {{status}}. Please check your connection and try again.",
            interpolation,
          )}
        </>
      );
    case ERROR_HTTP_UNEXPECTED_RESPONSE_STATE:
      return (
        <>{t("konnect.error.http.unexpectedResponseState", "Unexpected response state: {{state}}", interpolation)}</>
      );
    default:
  }

  /*
   * Every error this application raises carries one of the keys above. Anything
   * else has no key to look up, and renders nothing: the lookup this replaces
   * asked for an absent key, which i18next answered with an empty string.
   */
  return null;
}

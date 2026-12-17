import queryString from "query-string";

import {
  asError,
  ERROR_HTTP_UNEXPECTED_RESPONSE_STATUS,
  ERROR_LOGIN_FAILED,
  ERROR_LOGIN_SECOND_FACTOR_EXPIRED,
  ERROR_LOGIN_SECOND_FACTOR_INVALID,
  ERROR_LOGIN_SECOND_FACTOR_LOCKED,
  ERROR_LOGIN_SECOND_FACTOR_PASSKEY_FAILED,
  ERROR_LOGIN_SECOND_FACTOR_PASSKEY_INVALID,
  ERROR_LOGIN_SECOND_FACTOR_UNSUPPORTED,
  ERROR_LOGIN_VALIDATE_MISSINGCODE,
  ERROR_LOGIN_VALIDATE_MISSINGPASSWORD,
  ERROR_LOGIN_VALIDATE_MISSINGUSERNAME,
  ExtendedError,
} from "../errors";
import type { FlowNavigation } from "../hooks/navigation";
import type {
  AttemptResult,
  FieldErrors,
  HelloResponse,
  LogonResponse,
  SecondFactorResponse,
  SecondFactorState,
  StateResponse,
} from "../models/api";
import { newHelloRequest } from "../models/hello";
import { receiveHello } from "../reducers/common";
import {
  receiveConsent,
  receiveLogon,
  receiveValidateLogon,
  requestConsentAllow,
  requestConsentCancel,
  requestLogon,
} from "../reducers/login";
import type { AppThunk } from "../store";
import { assertEchoedState, withClientRequestState, withSearchAndHash } from "../utils";
import type { PostJSONOptions } from "./utils";
import { isAbortError, postJSON } from "./utils";
import { SecondFactorTypeWebAuthn, webAuthnAvailable, webAuthnSecondFactor } from "./webauthn";

// Modes for logon.
export const ModeLogonUsernameEmptyPasswordCookie = "0";
export const ModeLogonUsernamePassword = "1";
// Continues a logon whose password was accepted with the ticket of its reply in
// place of the password, together with the second factor.
export const ModeLogonSecondFactorTicket = "2";

export type LogonMode =
  | typeof ModeLogonUsernameEmptyPasswordCookie
  | typeof ModeLogonUsernamePassword
  | typeof ModeLogonSecondFactorTicket;

// The second factor type this web app can use.
export const SecondFactorTypeTOTP = "totp";

/*
 * The response travels with the request options rather than as a positional
 * argument, because it belongs to one mode only and the callers which send
 * none stay as they were.
 */
export interface LogonOptions extends PostJSONOptions {
  secondFactor?: SecondFactorResponse;
}

/*
 * A TOTP code as the server expects it: the digits as bytes, without the
 * spaces some authenticator apps show for readability.
 */
export function totpSecondFactor(code: string): SecondFactorResponse {
  const digits = new TextEncoder().encode(code.replace(/\s+/g, ""));
  return { type: SecondFactorTypeTOTP, value: btoa(String.fromCharCode(...digits)) };
}

// Whether this web app can use a method the server offered.
export function canUseSecondFactorMethod(type: string): boolean {
  return type === SecondFactorTypeTOTP || (type === SecondFactorTypeWebAuthn && webAuthnAvailable());
}

/*
 * A logon whose password was accepted but which needs a second factor. A user
 * offered nothing this web app can use stays on the first step with an
 * explanation. A refused passkey is reported apart from a wrong code, since
 * there was no code to get wrong.
 */
function secondFactorAttempt(state: string, secondFactor: SecondFactorState, sentType?: string): AttemptResult {
  if (!secondFactor.methods.some((method) => canUseSecondFactorMethod(method.type))) {
    return { success: false, state, errors: { http: { message: ERROR_LOGIN_SECOND_FACTOR_UNSUPPORTED } } };
  }
  switch (secondFactor.result) {
    case "invalid":
      if (sentType === SecondFactorTypeWebAuthn) {
        return {
          success: false,
          state,
          secondFactor,
          errors: { http: { message: ERROR_LOGIN_SECOND_FACTOR_PASSKEY_INVALID } },
        };
      }
      return { success: false, state, secondFactor, errors: { code: { message: ERROR_LOGIN_SECOND_FACTOR_INVALID } } };
    case "locked":
      return { success: false, state, secondFactor, errors: { code: { message: ERROR_LOGIN_SECOND_FACTOR_LOCKED } } };
    default:
      // Being asked for a code is not a mistake to report.
      return { success: false, state, secondFactor, errors: {} };
  }
}

export function executeLogon(
  username: string,
  password: string,
  mode: LogonMode = ModeLogonUsernamePassword,
  { secondFactor, ...options }: LogonOptions = {},
): AppThunk<Promise<AttemptResult>> {
  return async (dispatch, _getState, request): Promise<AttemptResult> => {
    dispatch(requestLogon());
    dispatch(
      receiveHello({
        username,
      }),
    ); // Reset any hello state on logon.

    const { flow, query } = request;

    // Prepare params based on mode.
    const params: string[] = [];
    switch (mode) {
      case ModeLogonUsernamePassword:
      case ModeLogonSecondFactorTicket:
        // Username with password, or with the ticket of a logon whose
        // password was accepted.
        params.push(username, password, mode);
        break;

      case ModeLogonUsernameEmptyPasswordCookie:
        // Username with empty password - this only works when the user is already signed in.
        params.push(username, "", mode);
        break;

      default:
    }

    const r = withClientRequestState({
      params: params,
      hello: newHelloRequest(flow, query),
      // Left out of the JSON when there is none.
      second_factor: secondFactor,
    });
    try {
      const { status, headers, data } = await postJSON("./identifier/_/logon", r, options);

      let response: AttemptResult;
      switch (status) {
        case 200: {
          /*
           * Parsed as the shape this endpoint sends, not as the union the
           * containers read. The two differ: a locally built refusal also
           * arrives as an AttemptResult, and only replies come through here, so
           * a field the server starts sending lands in one place that has to
           * account for it.
           */
          const logon = data as LogonResponse;
          response = logon.second_factor
            ? secondFactorAttempt(logon.state, logon.second_factor, secondFactor?.type)
            : logon;
          break;
        }
        case 204:
          // login failed. The state travels in a header, because there is no
          // body to carry it. With a ticket it was the ticket which was refused,
          // usually because it expired, so the password is needed again.
          response = {
            success: false,
            state: headers.get("Kopano-Konnect-State"),
            errors: {
              http: {
                message: mode === ModeLogonSecondFactorTicket ? ERROR_LOGIN_SECOND_FACTOR_EXPIRED : ERROR_LOGIN_FAILED,
              },
            },
          };
          break;
        default:
          throw new ExtendedError(ERROR_HTTP_UNEXPECTED_RESPONSE_STATUS, { status });
      }

      assertEchoedState(r, response);

      // A reply without a hello of its own still has to leave a session behind,
      // so the outcome and the name that was tried stand in for one.
      const hello: Partial<HelloResponse> = response.hello ?? {
        success: response.success,
        username,
      };

      dispatch(receiveHello(hello));
      dispatch(receiveLogon(response));
      return response;
    } catch (error) {
      // An abort is nobody's failure to report, so it resolves to the same
      // shape without an error attached.
      if (isAbortError(error)) {
        return { success: false, errors: {} };
      }

      const errors: FieldErrors = {
        http: asError(error),
      };

      dispatch(receiveValidateLogon(errors));
      return {
        success: false,
        errors: errors,
      };
    }
  };
}

export function executeConsent(
  allow = false,
  scope = "",
  options: PostJSONOptions = {},
): AppThunk<Promise<AttemptResult>> {
  return async (dispatch, _getState, request): Promise<AttemptResult> => {
    dispatch(allow ? requestConsentAllow() : requestConsentCancel());

    const { query } = request;

    const r = withClientRequestState({
      allow,
      scope,
      client_id: query.client_id || "",
      redirect_uri: query.redirect_uri || "",
      ref: query.state || "",
      flow_nonce: query.nonce || "",
    });
    try {
      const { status, headers, data } = await postJSON("./identifier/_/consent", r, options);

      let response: AttemptResult;
      switch (status) {
        case 200:
          // This endpoint answers with the outcome and the nonce and no more,
          // so it is parsed as that rather than as the wider union.
          response = data as StateResponse;
          break;
        case 204:
          // cancel reply. The state travels in a header, because there is no
          // body to carry it.
          response = {
            success: true,
            state: headers.get("Kopano-Konnect-State"),
          };
          break;
        default:
          throw new ExtendedError(ERROR_HTTP_UNEXPECTED_RESPONSE_STATUS, { status });
      }

      assertEchoedState(r, response);

      dispatch(receiveConsent(response));
      return response;
    } catch (error) {
      // An abort is nobody's failure to report, so it resolves to the same
      // shape without an error attached.
      if (isAbortError(error)) {
        return { success: false, errors: {} };
      }

      const errors: FieldErrors = {
        http: asError(error),
      };

      dispatch(receiveValidateLogon(errors));
      return {
        success: false,
        errors: errors,
      };
    }
  };
}

// Validation reads the two fields and nothing else, so it is synchronous and
// returns what it found: an empty object when the form is complete. An
// incomplete form is an ordinary outcome rather than a failure, and expressing
// it as a rejected promise carrying domain data forced callers to treat it as
// one.
export function validateUsernamePassword(
  username: string,
  password: string,
  isSignedIn: boolean,
): AppThunk<FieldErrors> {
  return (dispatch) => {
    const errors: FieldErrors = {};

    if (!username) {
      errors.username = { message: ERROR_LOGIN_VALIDATE_MISSINGUSERNAME };
    }
    if (!password && !isSignedIn) {
      errors.password = { message: ERROR_LOGIN_VALIDATE_MISSINGPASSWORD };
    }
    dispatch(receiveValidateLogon(errors));

    return errors;
  };
}

export function executeLogonIfFormValid(
  username: string,
  password: string,
  isSignedIn: boolean,
  options: LogonOptions = {},
): AppThunk<Promise<AttemptResult>> {
  return (dispatch) => {
    const errors = dispatch(validateUsernamePassword(username, password, isSignedIn));
    if (Object.keys(errors).length > 0) {
      return Promise.resolve({
        success: false,
        errors: errors,
      });
    }

    const mode = isSignedIn ? ModeLogonUsernameEmptyPasswordCookie : ModeLogonUsernamePassword;
    return dispatch(executeLogon(username, password, mode, options));
  };
}

export function advanceLogonFlow(
  success: boolean,
  nav: FlowNavigation,
  done = false,
  extraQuery: Record<string, string | null | undefined> = {},
): AppThunk {
  return (dispatch, getState, request) => {
    if (!success) {
      return;
    }

    const { flow, query } = request;
    const { hello } = getState().common;
    const q: Record<string, string | null | undefined> = Object.assign({}, query, extraQuery);

    switch (flow) {
      case "oauth":
      case "consent":
      case "oidc":
        if (hello?.details.flow !== flow) {
          // Ignore requested flow if hello flow does not match.
          break;
        }

        if (!done && hello.details.next === "consent") {
          nav.navigate(withSearchAndHash("/consent", nav.location), { replace: true });
          return;
        }
        if (hello.details.continue_uri) {
          q.prompt = "none";
          window.location.replace(`${hello.details.continue_uri}?${queryString.stringify(q)}`);
          return;
        }

        break;

      default:
        // Legacy stupid modes.
        if (q.continue && q.continue.indexOf(document.location.origin) === 0) {
          window.location.replace(q.continue);
          return;
        }
    }

    // Default action.
    let target = "/welcome";
    if (nav.navigationType === "REPLACE") {
      target = withSearchAndHash(target, nav.location);
    }

    dispatch(receiveValidateLogon({})); // XXX(longsleep): hack to reset loading and errors.
    nav.navigate(target);
  };
}

/*
 * The second step of a logon whose password was accepted: the response to its
 * second factor, sent with the ticket of the first step instead of the
 * password.
 */
export function executeSecondFactorIfFormValid(
  username: string,
  ticket: string,
  secondFactor: SecondFactorResponse,
): AppThunk<Promise<AttemptResult>> {
  return (dispatch) => {
    if (!secondFactor.value) {
      const errors: FieldErrors = { code: { message: ERROR_LOGIN_VALIDATE_MISSINGCODE } };
      dispatch(receiveValidateLogon(errors));
      return Promise.resolve({ success: false, errors });
    }

    return dispatch(executeLogon(username, ticket, ModeLogonSecondFactorTicket, { secondFactor }));
  };
}

/*
 * The second step with a passkey: the browser is asked for it with the options
 * of the method the server offered, and its answer is sent with the ticket of
 * the first step. Cancelling, or a passkey the browser cannot use, is reported
 * without a request.
 */
export function executePasskeySecondFactor(
  username: string,
  ticket: string,
  data: string,
): AppThunk<Promise<AttemptResult>> {
  return async (dispatch) => {
    let secondFactor: SecondFactorResponse;
    try {
      secondFactor = await webAuthnSecondFactor(data);
    } catch {
      const errors: FieldErrors = { http: { message: ERROR_LOGIN_SECOND_FACTOR_PASSKEY_FAILED } };
      dispatch(receiveValidateLogon(errors));
      return { success: false, errors };
    }

    return dispatch(executeLogon(username, ticket, ModeLogonSecondFactorTicket, { secondFactor }));
  };
}

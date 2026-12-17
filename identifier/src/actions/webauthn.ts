/*
 * Passkeys (WebAuthn) as a second factor. The server offers a method of type
 * "webauthn" whose data is the JSON of the PublicKeyCredentialRequestOptions,
 * in the WebAuthn JSON format (binary fields as base64url), either as is or
 * wrapped in {"publicKey": ...} as common server libraries write it. The
 * response value is the JSON of the PublicKeyCredential the browser returns,
 * in the same format. Both travel as bytes, so base64 on the wire.
 */
import type { SecondFactorResponse } from "../models/api";

export const SecondFactorTypeWebAuthn = "webauthn";

// Whether this browser can use a passkey at all.
export function webAuthnAvailable(): boolean {
  return typeof window !== "undefined" && "PublicKeyCredential" in window && !!navigator.credentials?.get;
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function fromBase64URL(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return fromBase64(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
}

function toBase64URL(buffer: ArrayBuffer): string {
  return toBase64(new Uint8Array(buffer)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

interface RequestOptionsJSON {
  challenge: string;
  timeout?: number;
  rpId?: string;
  allowCredentials?: { id: string; type: string; transports?: string[] }[];
  userVerification?: UserVerificationRequirement;
  extensions?: AuthenticationExtensionsClientInputs;
}

// The options the server sent, decoded for navigator.credentials.get.
export function parseRequestOptions(data: string): PublicKeyCredentialRequestOptions {
  const parsed = JSON.parse(new TextDecoder().decode(fromBase64(data)));
  const json: RequestOptionsJSON = parsed.publicKey ?? parsed;
  return {
    challenge: fromBase64URL(json.challenge),
    timeout: json.timeout,
    rpId: json.rpId,
    allowCredentials: json.allowCredentials?.map((credential) => ({
      id: fromBase64URL(credential.id),
      type: "public-key",
      transports: credential.transports as AuthenticatorTransport[] | undefined,
    })),
    userVerification: json.userVerification,
    extensions: json.extensions,
  };
}

// The JSON the server expects of the credential the browser returned.
export function credentialToJSON(credential: PublicKeyCredential): object {
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    id: credential.id,
    rawId: toBase64URL(credential.rawId),
    type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
    response: {
      clientDataJSON: toBase64URL(response.clientDataJSON),
      authenticatorData: toBase64URL(response.authenticatorData),
      signature: toBase64URL(response.signature),
      userHandle: response.userHandle ? toBase64URL(response.userHandle) : undefined,
    },
    clientExtensionResults: credential.getClientExtensionResults(),
  };
}

/*
 * Asks the browser for a passkey with the options of the method the server
 * offered. Rejects when the user cancels or no passkey can be used.
 */
export async function webAuthnSecondFactor(data: string): Promise<SecondFactorResponse> {
  const credential = (await navigator.credentials.get({
    publicKey: parseRequestOptions(data),
  })) as PublicKeyCredential | null;
  if (!credential) {
    throw new Error("no passkey was used");
  }
  const json = JSON.stringify(credentialToJSON(credential));
  return { type: SecondFactorTypeWebAuthn, value: toBase64(new TextEncoder().encode(json)) };
}

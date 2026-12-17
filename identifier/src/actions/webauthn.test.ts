import { afterEach, describe, expect, it, vi } from "vitest";

import { credentialToJSON, parseRequestOptions, SecondFactorTypeWebAuthn, webAuthnSecondFactor } from "./webauthn";

// The options as a server library writes them: binary fields as base64url,
// wrapped in publicKey, and the whole as bytes, so base64 on the wire.
const optionsJSON = {
  publicKey: {
    challenge: "AP8Q-_8",
    timeout: 60000,
    rpId: "example.test",
    allowCredentials: [{ id: "Y3JlZA", type: "public-key", transports: ["internal"] }],
    userVerification: "preferred",
  },
};
const data = btoa(JSON.stringify(optionsJSON));

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

function fakeCredential(): PublicKeyCredential {
  return {
    id: "Y3JlZA",
    rawId: bytes(0x63, 0x72, 0x65, 0x64),
    type: "public-key",
    authenticatorAttachment: "platform",
    response: {
      clientDataJSON: bytes(0x7b, 0x7d),
      authenticatorData: bytes(0xff, 0xfe),
      signature: bytes(0x01),
      userHandle: bytes(0x75),
    },
    getClientExtensionResults: () => ({}),
  } as unknown as PublicKeyCredential;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseRequestOptions", () => {
  it("decodes the options of the server, wrapped or not", () => {
    for (const json of [optionsJSON, optionsJSON.publicKey]) {
      const options = parseRequestOptions(btoa(JSON.stringify(json)));

      expect(Array.from(new Uint8Array(options.challenge as ArrayBuffer))).toEqual([0x00, 0xff, 0x10, 0xfb, 0xff]);
      expect(options.rpId).toBe("example.test");
      expect(options.userVerification).toBe("preferred");
      expect(Array.from(new Uint8Array(options.allowCredentials?.[0].id as ArrayBuffer))).toEqual([
        0x63, 0x72, 0x65, 0x64,
      ]);
      expect(options.allowCredentials?.[0].transports).toEqual(["internal"]);
    }
  });
});

describe("credentialToJSON", () => {
  it("encodes binary fields as base64url", () => {
    expect(credentialToJSON(fakeCredential())).toEqual({
      id: "Y3JlZA",
      rawId: "Y3JlZA",
      type: "public-key",
      authenticatorAttachment: "platform",
      response: { clientDataJSON: "e30", authenticatorData: "__4", signature: "AQ", userHandle: "dQ" },
      clientExtensionResults: {},
    });
  });
});

describe("webAuthnSecondFactor", () => {
  it("asks the browser with the options and returns its credential as the response", async () => {
    const get = vi.fn().mockResolvedValue(fakeCredential());
    vi.stubGlobal("navigator", { credentials: { get } });

    const response = await webAuthnSecondFactor(data);

    expect(get).toHaveBeenCalledWith({ publicKey: expect.objectContaining({ rpId: "example.test" }) });
    expect(response.type).toBe(SecondFactorTypeWebAuthn);
    expect(JSON.parse(atob(response.value))).toEqual(JSON.parse(JSON.stringify(credentialToJSON(fakeCredential()))));
  });

  it("rejects when no passkey was used", async () => {
    vi.stubGlobal("navigator", { credentials: { get: vi.fn().mockResolvedValue(null) } });

    await expect(webAuthnSecondFactor(data)).rejects.toThrow();
  });
});

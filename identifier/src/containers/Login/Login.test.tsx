import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { requestLogon } from "../../reducers/login";
import {
  arriveAt,
  type Branding,
  fetchMock,
  postedBody,
  postedInit,
  postedUrl,
  renderWithProviders,
  replyEchoingState,
  stubFetch,
  type TestArrival,
} from "../../test-utils";
import Login from "./Login";

const logonBodies = (): Record<string, unknown>[] =>
  fetchMock()
    .mock.calls.map((_call: unknown[], index: number) => index)
    .filter((index) => postedUrl(index) === "./identifier/_/logon")
    .map((index) => postedBody(index));

/*
 * Material-UI v4 only wires a label to its input when the TextField is given an
 * id, and these fields have none, so getByLabelText cannot find them. The label
 * is a sibling of the input inside the form control, so look it up from there.
 * This helper is local on purpose; it encodes a quirk of the current markup.
 */
const labelOf = (text: string): HTMLLabelElement => screen.getByText(text, { selector: "label" }) as HTMLLabelElement;

const fieldOf = (label: string): HTMLInputElement => {
  const input = labelOf(label).parentElement?.querySelector("input");
  if (!input) {
    throw new Error(`no input belongs to the label "${label}"`);
  }
  return input;
};

const Subject = Login;

const renderLogin = (branding?: Branding, loading = "") =>
  renderWithProviders(<Subject />, {
    ...arriveAt("/identifier"),
    preloaded: {
      common: { hello: null, branding: branding ?? null },
      login: { loading },
    },
  });

// No request may escape the test. The stub echoes the client generated state
// nonce, because the action rejects a response whose state differs.
beforeEach(() => {
  stubFetch();
  replyEchoingState(200, { success: true, hello: null });
});

describe("Login", () => {
  it("offers a username field, a password field and a submit button", () => {
    renderLogin();

    expect(fieldOf("Username")).toBeInTheDocument();
    expect(fieldOf("Password")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeInTheDocument();
  });

  it('labels the username field "Email" when branding asks for an email hint', () => {
    renderLogin({ usernameHintText: "Email" });

    expect(labelOf("Email")).toBeInTheDocument();
    expect(screen.queryByText("Username", { selector: "label" })).not.toBeInTheDocument();
  });

  it('labels the username field "Username" when branding asks for a username hint', () => {
    renderLogin({ usernameHintText: "Username" });

    expect(labelOf("Username")).toBeInTheDocument();
  });

  it('labels the username field "Username" when branding says nothing', () => {
    renderLogin();

    expect(labelOf("Username")).toBeInTheDocument();
  });

  it("uses an unrecognised username hint verbatim as the field label", () => {
    // Any hint which is not one of the three known ones is shown as given, so a
    // deployment can label the field with its own wording.
    renderLogin({ usernameHintText: "Company account" });

    expect(labelOf("Company account")).toBeInTheDocument();
  });

  it("shows the branding sign-in page text when one is configured", () => {
    renderLogin({ signinPageText: "Use your work account." });

    expect(screen.getByText("Use your work account.")).toBeInTheDocument();
  });

  it("submits the logon when Enter is pressed in the password field (regression: the fields must stay inside a form)", async () => {
    // The abandoned modernization replaced the surrounding <form onSubmit> with
    // a plain <div>, which silently removed keyboard submission.
    renderLogin();

    await userEvent.type(fieldOf("Username"), "user1@example.test");
    await userEvent.type(fieldOf("Password"), "secret123{Enter}");

    await waitFor(() => expect(logonBodies()).toHaveLength(1));
    expect(logonBodies()[0].params).toEqual(["user1@example.test", "secret123", "1"]);
  });

  it("sends the logon to the relative endpoint with the XSRF header", async () => {
    renderLogin();

    await userEvent.type(fieldOf("Username"), "user1@example.test");
    await userEvent.type(fieldOf("Password"), "secret123{Enter}");

    await waitFor(() => expect(fetchMock()).toHaveBeenCalled());
    expect(postedUrl()).toBe("./identifier/_/logon");
    expect(postedInit().headers).toEqual({
      "Content-Type": "application/json",
      "Kopano-Konnect-XSRF": "1",
    });
  });

  it("submits the logon when the next button is clicked", async () => {
    renderLogin();

    await userEvent.type(fieldOf("Username"), "user1@example.test");
    await userEvent.type(fieldOf("Password"), "secret123");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => expect(logonBodies()).toHaveLength(1));
    expect(logonBodies()[0].params).toEqual(["user1@example.test", "secret123", "1"]);
  });

  it("refuses to submit without a username and says so", async () => {
    renderLogin();

    await userEvent.type(fieldOf("Password"), "secret123");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => expect(screen.getByText("Enter a valid value.")).toBeInTheDocument());
    expect(fetchMock()).not.toHaveBeenCalled();
  });

  it("refuses to submit without a password and says so", async () => {
    renderLogin();

    await userEvent.type(fieldOf("Username"), "user1@example.test");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => expect(screen.getByText("Enter your password.")).toBeInTheDocument());
    expect(fetchMock()).not.toHaveBeenCalled();
  });

  it("withdraws the complaint about the password as soon as one is typed", async () => {
    // The value lives in the component now, so clearing the error the store
    // still holds is the component's job. Without it a stale "enter your
    // password" stays on screen while the user is typing one.
    renderLogin();

    await userEvent.type(fieldOf("Username"), "user1@example.test");
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(screen.getByText("Enter your password.")).toBeInTheDocument());

    await userEvent.type(fieldOf("Password"), "s");

    expect(screen.queryByText("Enter your password.")).not.toBeInTheDocument();
  });

  it("hides the password until the visibility toggle is used", async () => {
    renderLogin();

    const password = fieldOf("Password");
    expect(password).toHaveAttribute("type", "password");

    await userEvent.click(screen.getByLabelText("toggle password visibility"));
    expect(password).toHaveAttribute("type", "text");

    await userEvent.click(screen.getByLabelText("toggle password visibility"));
    expect(password).toHaveAttribute("type", "password");
  });

  it("disables the next button and shows progress while a logon is in flight", () => {
    renderLogin(undefined, requestLogon.type);

    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
  });

  it("leaves the next button usable when no logon is in flight", () => {
    renderLogin();

    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  describe("login_hint prefill", () => {
    /*
     * The hint decides only whether the username field is prefilled, so the test
     * is permissive by design: the server remains the authority on what is a
     * valid identity. These pin that judgement, which was previously unpinned.
     */
    const renderWithHint = (hint?: string) => {
      return renderWithProviders(<Subject />, {
        ...arriveAt("/identifier"),
        preloaded: {
          common: { hello: null, branding: null },
          login: { loading: "" },
        },
        request: { query: hint === undefined ? {} : { login_hint: hint } },
      });
    };

    it("prefills the username from a full address", () => {
      renderWithHint("user1@example.com");

      expect(fieldOf("Username")).toHaveValue("user1@example.com");
    });

    it("prefills the username from a bare local part", () => {
      // A hint need not carry a domain; the local part alone identifies a user
      // in a directory-backed deployment.
      renderWithHint("user1");

      expect(fieldOf("Username")).toHaveValue("user1");
    });

    it("prefills the username from a name which is not ASCII", () => {
      // The reason the check is hand-written rather than an RFC 5322 grammar:
      // RFC atext is ASCII only, so a strict implementation refuses these, and
      // they are ordinary identities for this deployment.
      renderWithHint("müller@example.com");

      expect(fieldOf("Username")).toHaveValue("müller@example.com");
    });

    it("prefills the username from a bare name which is not ASCII", () => {
      renderWithHint("jörg.schmidt");

      expect(fieldOf("Username")).toHaveValue("jörg.schmidt");
    });

    it("ignores a hint whose domain has no top level part", () => {
      // A domain has to carry a dot, so user@corp does not prefill. This matches
      // what the previous implementation did.
      renderWithHint("user@corp");

      expect(fieldOf("Username")).toHaveValue("");
    });

    it("ignores a hint which cannot be an identity", () => {
      renderWithHint("not a name");

      expect(fieldOf("Username")).toHaveValue("");
    });

    it("ignores a hint carrying more than one at sign", () => {
      renderWithHint("a@b@c");

      expect(fieldOf("Username")).toHaveValue("");
    });

    it("ignores a malformed address", () => {
      renderWithHint("user..name@example.com");

      expect(fieldOf("Username")).toHaveValue("");
    });

    it("prefills the username from an international domain", () => {
      // Accepted as typed. The conversion to ASCII happens on submit, not here,
      // so the field shows the visitor what they were sent.
      renderWithHint("user@münchen.de");

      expect(fieldOf("Username")).toHaveValue("user@münchen.de");
    });

    it("leaves the field empty when no hint is given", () => {
      renderWithHint();

      expect(fieldOf("Username")).toHaveValue("");
    });
  });

  describe("an existing session", () => {
    /*
     * The mount effect decides where a visitor who already has a session goes.
     * With select_account in the prompt they pick an account rather than being
     * advanced onwards, and the parameters of the flow live in the URL, so the
     * query and the fragment have to survive that redirect.
     */
    const renderSignedIn = (arrival: TestArrival, prompt?: string) =>
      renderWithProviders(<Subject />, {
        ...arrival,
        preloaded: {
          common: {
            hello: { state: true, username: "u", displayName: "D", details: {} },
            branding: null,
          },
          login: { loading: "" },
        },
        request: { query: prompt === undefined ? {} : { prompt } },
      });

    it("sends the visitor to the account chooser when the request asks to select an account", () => {
      const { nav } = renderSignedIn(arriveAt("/identifier?flow=oidc&client_id=abc#frag"), "select_account");

      expect(nav.location.pathname).toBe("/chooseaccount");
      expect(nav.location.search).toBe("?flow=oidc&client_id=abc");
      expect(nav.location.hash).toBe("#frag");
      // It replaces rather than pushes, so going back cannot return here.
      expect(nav.entries.length).toBe(1);
    });

    it("never renders the credential form for a visitor it is only passing on", () => {
      /*
       * The redirect is scheduled as non-urgent work, so a form rendered anyway
       * would be on screen for a frame or two after the address had already
       * changed. Asserting the absence is what pins that down: a visitor who is
       * on their way to the chooser is never offered somewhere to type a
       * password.
       */
      renderSignedIn(arriveAt("/identifier?flow=oidc&client_id=abc"), "select_account");

      expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
      expect(screen.queryByText("Sign in")).not.toBeInTheDocument();
      // The chooser is one route change away, so there is nothing to wait for.
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    });

    it("waits behind an indicator while the flow advances for a visitor who already has a session", () => {
      /*
       * This branch may hand off to the client with a full page navigation, and
       * this document stays on screen until that one arrives. The indicator is
       * what the visitor waits behind instead of an empty card; it is delayed,
       * so the branches which are only a route change still show nothing.
       */
      renderSignedIn(arriveAt("/identifier?flow=oidc&client_id=abc"));

      expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
      expect(screen.queryByText("Sign in")).not.toBeInTheDocument();
      expect(screen.getByRole("progressbar")).toBeInTheDocument();
    });

    it("leaves the form alone when the visitor navigated here themselves", () => {
      // A PUSH is a deliberate in-app navigation onto the form, so an existing
      // session must not bounce the visitor straight back out of it.
      const { nav } = renderSignedIn(arriveAt("/identifier?flow=oidc#frag", "PUSH"), "select_account");

      expect(nav.location.pathname).toBe("/identifier");
    });
  });

  describe("submitting an international domain", () => {
    /*
     * The backends behind this expect a domain in its IDNA form, so the domain is
     * encoded before the username goes on the wire. The local part is untouched:
     * punycode covers domain labels only.
     */
    const submit = async (username: string) => {
      renderLogin();
      await userEvent.type(fieldOf("Username"), username);
      await userEvent.type(fieldOf("Password"), "secret123{Enter}");
      await waitFor(() => expect(logonBodies()).toHaveLength(1));

      return logonBodies()[0].params;
    };

    it("encodes an international domain to ASCII", async () => {
      expect(await submit("user@münchen.de")).toEqual(["user@xn--mnchen-3ya.de", "secret123", "1"]);
    });

    it("encodes every label of a subdomain", async () => {
      expect(await submit("user@sub.münchen.de")).toEqual(["user@sub.xn--mnchen-3ya.de", "secret123", "1"]);
    });

    it("leaves a local part which is not ASCII alone", async () => {
      // Punycode applies to the domain. A UTF-8 local part goes as it was typed,
      // exactly as it did before.
      expect(await submit("müller@example.com")).toEqual(["müller@example.com", "secret123", "1"]);
    });

    it("sends an address which is already ASCII unchanged", async () => {
      expect(await submit("user1@example.com")).toEqual(["user1@example.com", "secret123", "1"]);
    });

    it("sends a username with no domain unchanged", async () => {
      expect(await submit("user1")).toEqual(["user1", "secret123", "1"]);
    });
  });

  describe("with a second factor", () => {
    /*
     * Answered by turn: a status alone is a plain reply (200 accepted, 204
     * refused), a result is a refusal whose password was accepted. Each answer
     * echoes the request's nonce, because the action rejects a reply whose
     * state differs.
     */
    type Answer = { status: 200 | 204; result?: string; methods?: Array<{ type: string; data?: string }> };
    const totp = [{ type: "totp" }];
    const replyInTurn = (...answers: Answer[]) => {
      let n = 0;
      fetchMock().mockImplementation((_url: string, init: RequestInit) => {
        const sent = JSON.parse(String(init.body)) as { state?: string };
        const answer = answers[Math.min(n, answers.length - 1)];
        n++;
        if (answer.status === 204) {
          return Promise.resolve(
            new Response(null, { status: 204, headers: { "Kopano-Konnect-State": sent.state ?? "" } }),
          );
        }
        const body = answer.result
          ? {
              success: false,
              state: sent.state,
              hello: null,
              second_factor: { result: answer.result, methods: answer.methods ?? totp, ticket: "ticket-1" },
            }
          : { success: true, state: sent.state, hello: null };
        return Promise.resolve(
          new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }),
        );
      });
    };
    const required: Answer = { status: 200, result: "required" };

    const signIn = async () => {
      await userEvent.type(fieldOf("Username"), "user1@example.test");
      await userEvent.type(fieldOf("Password"), "secret123{Enter}");
      await waitFor(() => expect(screen.getByText("Two-factor authentication")).toBeInTheDocument());
    };

    describe("with a passkey", () => {
      const passkeyData = btoa(JSON.stringify({ publicKey: { challenge: "AA" } }));
      const passkey = { type: "webauthn", data: passkeyData };
      const credential = {
        id: "aWQ",
        rawId: new Uint8Array([0x69, 0x64]).buffer,
        type: "public-key",
        authenticatorAttachment: null,
        response: {
          clientDataJSON: new Uint8Array([0x7b, 0x7d]).buffer,
          authenticatorData: new Uint8Array([1]).buffer,
          signature: new Uint8Array([2]).buffer,
          userHandle: null,
        },
        getClientExtensionResults: () => ({}),
      };
      let get: ReturnType<typeof vi.fn>;
      beforeEach(() => {
        get = vi.fn().mockResolvedValue(credential);
        vi.stubGlobal("PublicKeyCredential", class {});
        Object.defineProperty(navigator, "credentials", { value: { get }, configurable: true });
      });
      afterEach(() => {
        vi.unstubAllGlobals();
        Object.defineProperty(navigator, "credentials", { value: undefined, configurable: true });
      });

      it("offers only the passkey to a user who has no authenticator app", async () => {
        replyInTurn({ status: 200, result: "required", methods: [passkey] }, { status: 200 });
        renderLogin();

        await signIn();

        expect(screen.getByText("Use your passkey to confirm that it is you.")).toBeInTheDocument();
        expect(screen.queryByText("Code", { selector: "label" })).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", { name: "Use passkey" }));

        await waitFor(() => expect(logonBodies()).toHaveLength(2));
        expect(get).toHaveBeenCalledTimes(1);
        expect(logonBodies()[1].params).toEqual(["user1@example.test", "ticket-1", "2"]);
        expect((logonBodies()[1].second_factor as { type: string }).type).toBe("webauthn");
      });

      it("offers the passkey and the code to a user who has both", async () => {
        replyInTurn({ status: 200, result: "required", methods: [passkey, ...totp] });
        renderLogin();

        await signIn();

        expect(screen.getByRole("button", { name: "Use passkey" })).toBeInTheDocument();
        expect(screen.getByText("Or enter the code from your authenticator app.")).toBeInTheDocument();
        expect(fieldOf("Code")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Verify" })).toBeInTheDocument();
      });

      it("says so when no passkey was used, and stays on the step", async () => {
        get.mockRejectedValue(new DOMException("cancelled", "NotAllowedError"));
        replyInTurn({ status: 200, result: "required", methods: [passkey] });
        renderLogin();

        await signIn();
        await userEvent.click(screen.getByRole("button", { name: "Use passkey" }));

        await waitFor(() => expect(screen.getByText("No passkey was used. Please try again.")).toBeInTheDocument());
        expect(logonBodies()).toHaveLength(1);
        expect(screen.getByRole("button", { name: "Use passkey" })).toBeInTheDocument();
      });
    });

    it("asks for a code after the password was accepted", async () => {
      replyInTurn(required);
      renderLogin();

      await signIn();

      expect(fieldOf("Code")).toHaveFocus();
      expect(screen.queryByText("Password", { selector: "label" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Verify" })).toBeInTheDocument();
    });

    it("sends the code with the ticket instead of the password", async () => {
      replyInTurn(required, { status: 200 });
      renderLogin();

      await signIn();
      await userEvent.type(fieldOf("Code"), "123 456{Enter}");

      await waitFor(() => expect(logonBodies()).toHaveLength(2));
      expect(logonBodies()[0]).not.toHaveProperty("second_factor");
      expect(logonBodies()[1].params).toEqual(["user1@example.test", "ticket-1", "2"]);
      expect(JSON.stringify(logonBodies()[1])).not.toContain("secret123");
      expect(logonBodies()[1].second_factor).toEqual({ type: "totp", value: btoa("123456") });
    });

    it("stays on the password and explains when no method can be used here", async () => {
      replyInTurn({ status: 200, result: "required", methods: [{ type: "webauthn" }] });
      renderLogin();

      await userEvent.type(fieldOf("Username"), "user1@example.test");
      await userEvent.type(fieldOf("Password"), "secret123{Enter}");

      await waitFor(() =>
        expect(
          screen.getByText("This account needs a second factor which cannot be used on this page."),
        ).toBeInTheDocument(),
      );
      expect(fieldOf("Password")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Verify" })).not.toBeInTheDocument();
    });

    it("says when a code is wrong and empties the field", async () => {
      replyInTurn(required, { status: 200, result: "invalid" });
      renderLogin();

      await signIn();
      await userEvent.type(fieldOf("Code"), "000000{Enter}");

      await waitFor(() => expect(screen.getByText("The code is not correct. Please try again.")).toBeInTheDocument());
      expect(fieldOf("Code")).toHaveValue("");
    });

    it("says when the second factor is locked", async () => {
      replyInTurn(required, { status: 200, result: "locked" });
      renderLogin();

      await signIn();
      await userEvent.type(fieldOf("Code"), "123456{Enter}");

      await waitFor(() =>
        expect(screen.getByText("Too many wrong codes. Please wait and try again later.")).toBeInTheDocument(),
      );
    });

    it("refuses to send an empty code and says so", async () => {
      replyInTurn(required);
      renderLogin();

      await signIn();
      await userEvent.click(screen.getByRole("button", { name: "Verify" }));

      await waitFor(() => expect(screen.getByText("Enter your code.")).toBeInTheDocument());
      expect(logonBodies()).toHaveLength(1);
    });

    it("goes back to the password with an empty password field", async () => {
      replyInTurn(required, { status: 200 });
      renderLogin();

      await signIn();
      await userEvent.click(screen.getByRole("button", { name: "Back" }));

      expect(fieldOf("Username")).toHaveValue("user1@example.test");
      expect(fieldOf("Password")).toHaveValue("");

      // The password kept for the code step went with it.
      await userEvent.click(screen.getByRole("button", { name: "Next" }));
      await waitFor(() => expect(screen.getByText("Enter your password.")).toBeInTheDocument());
      expect(logonBodies()).toHaveLength(1);
    });

    it("goes back to the password with a message when the ticket expired", async () => {
      replyInTurn(required, { status: 204 });
      renderLogin();

      await signIn();
      await userEvent.type(fieldOf("Code"), "123456{Enter}");

      await waitFor(() => expect(fieldOf("Password")).toBeInTheDocument());
      expect(screen.getByText("Your sign-in has expired. Please enter your password again.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Verify" })).not.toBeInTheDocument();
    });
  });
});

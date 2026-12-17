import { useTranslation } from "react-i18next";

import Button from "@mui/material/Button";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";

import { canUseSecondFactorMethod, SecondFactorTypeTOTP } from "../../actions/login";
import { SecondFactorTypeWebAuthn } from "../../actions/webauthn";
import BusyButton from "../../components/BusyButton";
import RequestError from "../../components/RequestError";
import { ErrorMessage } from "../../errors";
import { useAppSelector } from "../../hooks/redux";
import type { SecondFactorMethod } from "../../models/api";
import { selectErrors, selectLoading } from "../../reducers/login";

interface SecondFactorProps {
  methods: SecondFactorMethod[];
  onPasskey: () => void;
  code: string;
  onCodeChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onSubmit: (event: React.SyntheticEvent) => void;
  onBack: () => void;
}

/*
 * The second step of the logon, for users with a second factor: a passkey, the
 * code of their authenticator app, or either of them when they have both. The
 * login screen owns the code, because it is sent together with the username
 * and the ticket of the first step.
 */
function SecondFactor({ methods, onPasskey, code, onCodeChange, onSubmit, onBack }: SecondFactorProps) {
  const loading = useAppSelector(selectLoading);
  const errors = useAppSelector(selectErrors);

  const { t } = useTranslation();

  const usable = (type: string) => methods.some((method) => method.type === type) && canUseSecondFactorMethod(type);
  const passkey = usable(SecondFactorTypeWebAuthn);
  const totp = usable(SecondFactorTypeTOTP);

  // What to ask for, by the type of the method.
  const texts = {
    [SecondFactorTypeWebAuthn]: {
      headline: t("konnect.login.secondFactor.webauthn.headline", "Two-factor authentication"),
      text: t("konnect.login.secondFactor.webauthn.text", "Use your passkey to confirm that it is you."),
    },
    [SecondFactorTypeTOTP]: {
      headline: t("konnect.login.secondFactor.totp.headline", "Two-factor authentication"),
      text: passkey
        ? t("konnect.login.secondFactor.totp.alternativeText", "Or enter the code from your authenticator app.")
        : t("konnect.login.secondFactor.totp.text", "Enter the code from your authenticator app."),
    },
  };
  const first = passkey ? texts[SecondFactorTypeWebAuthn] : texts[SecondFactorTypeTOTP];

  return (
    <DialogContent>
      <Typography variant="h5" component="h3" gutterBottom>
        {first.headline}
      </Typography>
      <Typography variant="body2" gutterBottom>
        {first.text}
      </Typography>

      {passkey && (
        <BusyButton
          color="primary"
          variant="contained"
          fullWidth
          autoFocus
          disabled={!!loading}
          busy={!!loading}
          onClick={onPasskey}
          sx={{ mt: 1, mb: 2 }}
        >
          {t("konnect.login.passkeyButton.label", "Use passkey")}
        </BusyButton>
      )}

      {passkey && totp && (
        <Typography variant="body2" gutterBottom>
          {texts[SecondFactorTypeTOTP].text}
        </Typography>
      )}

      <form action="" onSubmit={onSubmit}>
        {totp && (
          <TextField
            label={t("konnect.login.codeField.label", "Code")}
            error={!!errors.code}
            helperText={<ErrorMessage error={errors.code}></ErrorMessage>}
            fullWidth
            autoFocus={!passkey}
            slotProps={{
              htmlInput: {
                autoCapitalize: "off",
                spellCheck: "false",
                // Digits on mobile keyboards, spaces as some apps show them.
                inputMode: "numeric",
                pattern: "[0-9 ]*",
              },
            }}
            value={code}
            onChange={onCodeChange}
            autoComplete="one-time-code"
            variant="outlined"
            sx={{ mt: 1, mb: 1.5 }}
          />
        )}
        <DialogActions>
          <Button color="secondary" disabled={!!loading} onClick={onBack}>
            {t("konnect.login.backButton.label", "Back")}
          </Button>
          {totp && (
            <BusyButton
              type="submit"
              color="primary"
              variant="contained"
              disabled={!!loading}
              busy={!!loading}
              onClick={onSubmit}
            >
              {t("konnect.login.verifyButton.label", "Verify")}
            </BusyButton>
          )}
        </DialogActions>

        <RequestError error={errors.http} />
      </form>
    </DialogContent>
  );
}

export default SecondFactor;

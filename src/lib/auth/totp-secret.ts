import { symmetricEncrypt } from "better-auth/crypto";
import { BETTER_AUTH_SECRET } from "./secret";

export function encryptBase32TotpSecret(secret: string): Promise<string> {
  return symmetricEncrypt({
    key: BETTER_AUTH_SECRET,
    data: `base32:${secret}`,
  });
}

export function encryptBackupCodes(codes: string[]): Promise<string> {
  return symmetricEncrypt({
    key: BETTER_AUTH_SECRET,
    data: JSON.stringify(codes),
  });
}

import { decode } from "next-auth/jwt";

export async function readCaptureOneGrant(authorization: string | null) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret || !authorization?.startsWith("Bearer ")) return null;

  const grant = await decode({
    token: authorization.slice(7),
    secret,
    salt: "capture-one-publish",
  }).catch(() => null);

  return grant?.scope === "capture-one:publish" && typeof grant.exp === "number" &&
    grant.exp * 1000 > Date.now() ? grant : null;
}

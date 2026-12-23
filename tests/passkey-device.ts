// A security key in software, for tests that don't need a browser.
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest();
const text = (data: Uint8Array) => Buffer.from(data).toString("base64url");

type Asked = {
  challenge: string;
  rpId?: string;
  rp?: { id?: string };
  user?: { id: string };
};
export function device() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const { x, y } = publicKey.export({ format: "jwk" });
  const id = randomBytes(32);
  let handle = "";
  const cose = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, new Uint8Array(Buffer.from(x!, "base64url"))],
      [-3, new Uint8Array(Buffer.from(y!, "base64url"))],
    ]) as Parameters<typeof isoCBOR.encode>[0],
  );
  const clientData = (type: string, challenge: string, origin: string) =>
    Buffer.from(
      JSON.stringify({ type, challenge, origin, crossOrigin: false }),
    );
  const about = (site: string, flags: number, count: number) => {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(count);
    return Buffer.concat([sha256(site), Buffer.from([flags]), counter]);
  };
  return {
    id: text(id),
    create(asked: Asked, origin: string, { count = 0, rk = true } = {}) {
      handle = asked.user!.id;
      const length = Buffer.alloc(2);
      length.writeUInt16BE(id.length);
      const authData = Buffer.concat([
        // Present, checked, and followed by a new key.
        about(asked.rp!.id!, 0x45, count),
        Buffer.alloc(16),
        length,
        id,
        cose,
      ]);
      const attestation = isoCBOR.encode(
        new Map<string, unknown>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", new Uint8Array(authData)],
        ]) as Parameters<typeof isoCBOR.encode>[0],
      );
      return {
        id: text(id),
        rawId: text(id),
        type: "public-key",
        clientExtensionResults: { credProps: { rk } },
        response: {
          clientDataJSON: text(
            clientData("webauthn.create", asked.challenge, origin),
          ),
          attestationObject: text(attestation),
          transports: ["internal"],
        },
      };
    },
    get(
      asked: Asked,
      origin: string,
      { count = 0, checked = true, user = handle, site = asked.rpId! } = {},
    ) {
      const authData = about(site, checked ? 5 : 1, count);
      const client = clientData("webauthn.get", asked.challenge, origin);
      return {
        id: text(id),
        rawId: text(id),
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: text(client),
          authenticatorData: text(authData),
          signature: text(
            sign(
              "sha256",
              Buffer.concat([authData, sha256(client)]),
              privateKey,
            ),
          ),
          userHandle: user,
        },
      };
    },
  };
}

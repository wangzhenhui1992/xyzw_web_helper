import { Buffer } from "node:buffer";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
export function seal(key, id, token) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(id));
  const encrypted = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
}
export function open(key, id, bytes) {
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.slice(0, 12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(bytes.slice(12, 28));
  return Buffer.concat([
    decipher.update(bytes.slice(28)),
    decipher.final(),
  ]).toString();
}

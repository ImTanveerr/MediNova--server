/* global console */
// Creates a new key pair for signing access tokens (ES256 / P-256) and prints the two .env lines.
//   Backend .env:            ACCESS_TOKEN_PRIVATE_KEY=...   (keep secret)
//   Frontend .env.local:     ACCESS_TOKEN_PUBLIC_KEY=...    (safe to share; it can only check tokens)
// Replacing the keys logs everyone out once.
import { generateKeyPairSync } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const oneLine = (pem) => pem.trim().replace(/\n/g, "\\n");

console.log("# Backend .env");
console.log(`ACCESS_TOKEN_PRIVATE_KEY="${oneLine(privateKey.export({ type: "pkcs8", format: "pem" }))}"`);
console.log("\n# Frontend .env.local");
console.log(`ACCESS_TOKEN_PUBLIC_KEY="${oneLine(publicKey.export({ type: "spki", format: "pem" }))}"`);

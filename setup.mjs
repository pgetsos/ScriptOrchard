import { randomBytes } from "node:crypto";
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
mkdirSync("private", { recursive: true });
if (!existsSync(".env")) {
  writeFileSync(
    ".env",
    "WRITER_PASSWORD=" +
      randomBytes(24).toString("base64url") +
      "\nWRITER_PORT=3017\nSECURE_COOKIE=false\nOLLAMA_MODEL=\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log("Generated a private password in .env");
} else console.log("Kept existing .env");

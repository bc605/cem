import { randomInt } from "node:crypto";
import type { Row } from "./db.js";
import { ApiError } from "./errors.js";

export async function insertWithGeneratedCode(
  insert: (code: string) => Promise<Row[]>,
) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const letters = Array.from({ length: 4 }, () =>
      String.fromCharCode(65 + randomInt(26)),
    ).join("");
    const digits = String(randomInt(10_000)).padStart(4, "0");
    const [item] = await insert(`${letters}_${digits}`);
    if (item) return item;
  }
  throw new ApiError(503, "無法產生可用代碼，請重試");
}

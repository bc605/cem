import { z } from "zod";
import { check } from "./attendance-rules.js";
import type { SqlExecutor } from "./db.js";

const limit = 5 * 1024 * 1024;
export const proofInput = z.object({
  name: z.string().trim().min(1).max(200),
  data: z
    .string()
    .min(4)
    .max(4 * Math.ceil(limit / 3)),
});
export async function saveProof(
  tx: SqlExecutor,
  proof: z.infer<typeof proofInput>,
) {
  const bytes = Buffer.from(proof.data, "base64");
  check(
    bytes.length > 0 &&
      bytes.length <= limit &&
      bytes.toString("base64") === proof.data,
    "附件內容無效或超過 5 MB",
  );
  const type =
    bytes.subarray(0, 5).toString() === "%PDF-"
      ? "application/pdf"
      : bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        ? "image/png"
        : bytes.subarray(0, 3).toString("hex") === "ffd8ff"
          ? "image/jpeg"
          : null;
  check(type, "附件請使用 PDF、PNG 或 JPEG");
  const [row] = await tx.query<{ id: number }>(
    "INSERT INTO leave_proofs(filename,media_type,content) VALUES($1,$2,decode($3,'base64')) RETURNING id",
    [proof.name, type, proof.data],
  );
  return row!.id;
}

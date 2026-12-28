/**
 * Copies the board to a file outside the database, for the website to show
 * while that is closed (src/lib/board-copy.ts). GitHub runs this after every
 * pass and publishes the file (ingest.yml).
 *
 *   npx tsx scripts/save-board.ts board.bin
 */
import "./load-env";
import { writeFileSync } from "node:fs";
import { copiedCounts, copyBoard, lockCopy } from "../src/lib/board-copy";
import { endRun, notice } from "./end-run";

async function main(): Promise<void> {
  const copy = await copyBoard();
  const counts = copiedCounts(copy);
  if (!counts.all) return notice("The board shows no jobs, so the last copy stays.");
  const file = lockCopy(copy);
  writeFileSync(process.argv[2] ?? "board.bin", file);
  console.log(`Copied the board: ${counts.all} jobs, ${counts.saved} saved, ${counts.senior} for 5+ years (${Math.round(file.length / 1000)} KB).`);
}

main().catch(endRun);

import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const ORIGINALS_DIR = fileURLToPath(new URL("../../../data/documents", import.meta.url));

/** Read once at startup. A request can only reach a file on this list, so it can never point outside the folder. */
const FILES: ReadonlyMap<string, readonly string[]> = new Map(
  existsSync(ORIGINALS_DIR)
    ? readdirSync(ORIGINALS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory())
        .map((e) => [e.name, readdirSync(`${ORIGINALS_DIR}/${e.name}`).filter((f) => f.endsWith(".svg")).map((f) => f.slice(0, -4)).sort()])
    : [],
);

/** The ids of the documents of a case that have an original file. */
export const originalsOf = (caseId: string): readonly string[] => FILES.get(caseId) ?? [];

/** Path inside the originals folder, or `null` when there is no such file. */
export const originalFile = (caseId: string, documentId: string): string | null => (originalsOf(caseId).includes(documentId) ? `${caseId}/${documentId}.svg` : null);

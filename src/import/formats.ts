/**
 * Import parsers for the app: the parsers themselves live in formats-core.ts and need no Node, so a browser page can run
 * them too (src/xray). This file adds the one platform part, opening a zip with Node's zlib, and keeps the names the rest
 * of Shrugbit imports.
 */
import { detectFormatWith, parseImportWith, type ImportFormat, type ImportInput, type ParsedImport } from './formats-core.js';
import { openZip, type VirtualFile } from './zip.js';

export * from './formats-core.js';

/**
 * Parse an export into documents. Throws ImportError (plain English) when nothing can be imported
 * at all; problems with single files end up in `skippedFiles` instead. `room`: what the documents may take (docCost); more is an error.
 */
export function parseImport(input: ImportInput, format?: ImportFormat, room?: number): ParsedImport {
  return parseImportWith(openZip, input, format, room);
}

/** Which export these files are, judged by their structure. Null when no supported format fits. */
export function detectFormat(files: VirtualFile[]): ImportFormat | null {
  return detectFormatWith(openZip, files);
}

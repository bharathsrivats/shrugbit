/**
 * A name as macOS sees it (2026-11-28, BK-1 and BK-2): its file names ignore case and the two ways an accented letter can be written,
 * and the older HFS+ volumes also ignore some invisible characters. A crafted backup holding "Grants.json" or "Standby/Pack-Key" was
 * compared by its exact spelling, so it skipped the never-in-a-backup list and the stricter-of-both merge, and was then written over
 * the very file those checks protect. Every name check in backup.ts and restore-strict.ts uses this folded form (it may fold more than a disk does: that only refuses more).
 */
export const IGNORABLE = /[\u00AD\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0]/g;
export const HAS_IGNORABLE = new RegExp(IGNORABLE.source);
export const foldName = (rel: string): string => rel.replace(IGNORABLE, '').normalize('NFKD').toUpperCase().toLowerCase().normalize('NFKD').replace(IGNORABLE, '');

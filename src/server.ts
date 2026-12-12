import http from 'node:http';
import { HOSTED_REGISTRATIONS, RegistrationLimit } from './connect/registration-limit.js';
import { Challenges, KeyLease, LEASE_CHOICES, custodyFile, newPanicCode, decoySalt, panicMatches, readCustody, saveCustody } from './secure/custody.js';
import { WebAuthnError, b64u, checkAssertion, checkRegistration, unb64u } from './secure/webauthn.js';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { shrugbitHome, ensureHome } from './home.js';
import { lastLock, protectionWords,
  MigrationUnfinished, appendLine, listNames, readText, readTextIfExists, vaultStatus, addPasskeyWrap, removePasskeyWrap, unlockWithPasskey, removeKeychainUnlock, unlockForChanges, unlockWithKeychain, lock, encryptVault, decryptVault,
  setPassphrase, newRecoveryKey, VaultError, writeFileAtomic, sweepStaleTemp, forgetRoot,
} from './secure/vault-fs.js';
import { keychainAvailable } from './secure/keychain.js';
import { BRAND_LINE, DOT_SLOTS, esc, page, partDot, STATUS_SLOT, themeFromCookie, withAdvanced, withTheme, type Part } from './ui/layout.js';
import { advancedOn, setAdvanced } from './ui/display.js';
import { renderSealCardSvg, SEAL_SLOT, sealBlock, type SealCounts } from './ui/seal.js';
import { renderAppetiteSvg, renderReceiptSvg, renderImportCardSvg, type ImportCardData } from './ui/receipt.js';
import { answerAsk, endLease, openAsks } from './connect/ask-door.js';
import { APPETITE_DAYS, appetiteFrom } from './connect/appetite.js';
import { renderWelcome } from './ui/welcome.js';
import { renderDocs } from './ui/docs.js';
import { sampleChatgptExport } from './import/sample-export.js';
import { LABEL as IMPORT_LABEL } from './import/formats.js';
import { activeWorkspace, createWorkspace, listWorkspaces } from './workspaces.js';

/** The workspace list for the Settings page, or nothing on a hosted vault or if the list cannot be read. */
function safeWorkspaces(): Array<{ name: string; color: string; port: number; default?: boolean; link?: string }> | undefined {
  if (process.env.SHRUGBIT_PUBLIC_URL) return undefined;
  // Each workspace is its own Shrugbit with its own browser key. The page carries no key: pressing the link asks this
  // Shrugbit, which hands the key over only for a workspace shown to hold its port at that moment.
  try { return listWorkspaces().map(w => ({ name: w.name, color: w.color, port: w.port, default: w.default, link: `/workspace/open?port=${w.port}` })); } catch { return undefined; }
}
import { renderLogin, renderPanic, renderUnlock, renderVault } from './ui/vault.js';
import { renderRisks } from './ui/risks.js';
import { GuardCore } from './guard/guard.js';
import { enclaveCred, enclaveId, kekFrom, newPeer, touchIdDerive, touchIdEnroll, touchIdHelper, touchIdStatus } from './secure/touchid.js';
import { debuggerDoorClosed, deviceChecks, fileVaultState } from './secure/device-check.js';
import { filingMark, renderNote, waitLabel } from './ui/note.js';
import { renderVerify } from './ui/verify.js';
import { renderDemo } from './ui/demo.js';
import { DEMO_NOTES, DEMO_WALLET } from './demo/persona.js';
import { runDemoApps } from './demo/apps.js';
import { assess, decide, dropLaneRules, getDemoCredentials, isRelayed, loadWallet, servableResponse, proofsSince, ruleOffer, setSelfValue, stopRule, submitRequest, unusedCredentials, waitingCount, walletSummary, resetMonth, readBudgets, setCategoryBudgets } from './verify/holder.js';
import { renderLedger } from './ui/ledger.js';
import { renderRecall } from './ui/recall.js';
import { noteRecall, recallView } from './connect/recall.js';
import { guardView, guardWaiting, renderGuard } from './ui/guard.js';
import { allowOnce, approveHeld, cancelOnce, HOLDS_KEEP, keepBlocked, listHolds, ONCE_MS, removeApproval, setGuardPerTool } from './guard/destinations.js';
import { guessingServers, knownGuessServer, resetGuesses } from './guard/guesses.js';
import { allowProbeQuestion, knownProbeHold, probeHolds, releaseProbeHold } from './connect/probe.js';
import { earlierVaultNote } from './earlier-vault.js';
import { modelChecks } from './doctor.js';
import { knownConfigs, planWrap, unwrapConfig, wrapConfig, wrapState } from './guard/wrap.js';
import { renderImport } from './ui/import.js';
import { renderTags } from './ui/tags.js';
import { renderWishlist } from './ui/wishlist.js';
import { renderChest, chestSelfCheck } from './ui/chest.js';
import { renderReport, reportFor } from './ui/report.js';
import { noteRef } from './ui/ref.js';
import { makeUndo, NO_WAY_BACK, UNDO_HEADER, UNDOABLE } from './ui/toast.js';
import { paletteNotes } from './ui/palette.js';
import { Sessions, TrustedDevices, clearCookie, cookieOf, deviceCookie, sessionCookie } from './secure/session.js';
import { ensureLocalKey, hasLocalKey, localCookie, localOrigin, openLink, readLocalHost, readLocalKey, safeNext, sameKey, staleLocalCookie } from './secure/local-key.js';
import { ownerLink } from './secure/owner-call.js';
import { Codes, OAuthError, approvalScope, authorizationServerMetadata, checkAuthorizeRequest, dropGrantTokens, protectedResourceMetadata, readOAuthForm, registerClient, remoteKeyFileRefusal, revokeToken, tokenGrant } from './connect/oauth.js';
import { isLaneId, laneInput, laneLabel, laneOfMetadataPath, lanePath, laneTemplate, softLanesInput } from './connect/lanes.js';
import { renderConsent, renderOAuthError } from './ui/oauth.js';
import { renderProfile } from './ui/profile.js';
import { compileProfile } from './profile/compile.js';
import { approveProfileFile, approvedProfile, readDraft, removeProfileFile, saveDraft } from './profile/store.js';
import { notesForProfile } from './profile/from-notes.js';
import { banFor, heldForPage, NeedsConfirm, planInclude, storedHeld } from './profile/leftout.js';
import { listAppNotes, saveAppNote } from './profile/app-notes.js';
import { learnedGate } from './profile/loosen-learned.js';
import { activity, addWish, boardContactAllowed, deleteWish, interest, listWishes, matches, previewWish, publish, setWishShare, type WishInput } from './demand/holder.js';
import { autoClaim, autoClaimOn, claimReward, demandSentSince, fetchOffers, revealCode, rewardsView, setAutoClaim } from './demand/holder.js';
import { TAG_THRESHOLDS } from './sentinel/tagger.js';
import { subjectCheckPasses } from './sentinel/subject-check.js';
import { askedGuesses, chooseTagArea, STRICTNESS_MARGIN, compileWhitelist, createTag, deleteTag, getSecondOpinion, getStrictness, getZeroQuestion, listTags, setSecondOpinion, setStrictFiling, setStrictness, setZeroQuestion, tagsOfBucket, TagsDamaged, teachTag, tapCounts, learnFromTap, whitelistTags, type Strictness } from './context/tags.js';
import { retrieve, DEFAULT_FLOOR } from './understand/retrieve.js';
import type { SpanView } from './sentinel/analyze.js';
import type { ContextFile } from './context/doc.js';
import { connectKit, mcpbBundle } from './connect/kit.js';
import { NoSpaceError, markAlreadyIn, prepareImport, prepareImportMany, commitImportGently, type ParsedPart, type PreparedImport, type Unread } from './import/report.js';
import { ImportError, type ImportDoc } from './import/formats.js';
import { ZipError, type VirtualFile } from './import/zip.js';
import { account, composeExport, fileGate, spanGate, viewFor, type EgressRecord } from './sentinel/policy.js';
import { ASKABLE, CHEST_KINDS, CHEST_REASON, ChestUnavailable, addChestItem, chestHits, deleteChestItem, guardEgress, guessKind, listChest, maskValue, setChestAsk, shortInChest } from './chest/chest.js';
import { bucketMatches } from './context/silo.js';
import { changeTagArea, deleteOwnTag } from './sentinel/tag-area.js';
import { grantSilos } from './connect/grants.js';
import { listContext, addItem, addPaste, importFiles, updateItem, trashItem, listTrash, restoreItem, splitReport, splitNotice, trashedNotes } from './context/vault.js';
import { segment } from './sentinel/segment.js';
import type { Preset } from './context/compose.js';
import { inferStance, KINDS, SHARES, type ContextKind, type Share, type Stance } from './context/doc.js';
import { ConnectionsDamaged, createGrant, grantActive, grantsGettingAsk, loadGrants, pauseAllAtNextOpening, pauseAllGrants, pauseAllGrantsCounted, removeLane, resumeGrantsDetail, RevokeNotSaved, revokeGrant, stoppedHere, updateGrantScope } from './connect/grants.js';
import { appWatch } from './connect/watch.js';
import { appendAccess, readAccess, type AccessEntry } from './connect/ledger.js';
import { appEntries, liveEvents } from './ui/live-strip.js';
import { publicId, rateDamaged } from './connect/mcp.js';
import { NoSuchConnection, rehearse } from './connect/rehearse.js';
import { accessSince } from './connect/access-since.js';
import { accessChainStatus } from './connect/access-chain.js';
import { isRehearsal } from './connect/owner-rehearsal.js';
import { listProposals, approveProposal, rejectProposal, sweepSuggestions } from './connect/inbox.js';
import { makeBackup, verifyBackup, restoreBackup } from './vault/backup.js';
import { reportLines } from './vault/restore-strict.js';
import { applyLines, dismiss, readProposals, runDistill } from './distill/distill.js';
import * as market from './market/market.js';
import { renderMe, type Insight } from './ui/me.js';
import { renderShare } from './ui/share.js';
import { renderMarket } from './ui/market.js';
import { renderTour } from './ui/tour.js';
import { renderSlice } from './ui/slice.js';
import { PRESETS, getPreset } from './connect/presets.js';
import { newPassphraseProblem, weakPassphrase } from './secure/passphrase.js';
import { SetupError, SetupLimiter, initVault, markSetupDone, overHttps, requestSource, setupCodeMatches, setupDone, validCodeHash } from './secure/setup.js';
import { renderConnect, renderSetup, renderSetupClosed } from './ui/setup.js';
import { previewScope, sheetExamples } from './connect/scope.js';
import { readSlice, sliceVersions, versionContent, revertSlice, clearSlice, isSliceDamaged, removeDamagedSlice } from './connect/slices.js';
import { sweep, needsModel, needsReview, needsTags, tagLayerWanted, type SweepReport } from './sentinel/sweep.js';
import { pairNotice, suggestedTag } from './sentinel/pair.js';
import { analyzeFile, analyzeVault, maskSecrets, safeTitle, summarize, tagTickBlock } from './sentinel/analyze.js';
import { privateSignOf, noteShowsLock, lockedTagOf } from './sentinel/private-sign.js';
import { ONE_ANSWER_REFUSED, OneAnswerRefused, oneAnswerCoversAll, recordAnswers, refusedAnswers } from './sentinel/one-answer.js';
import { lockedInRecord } from './sentinel/hint-hold.js';
import { pruneLessons } from './context/lessons.js';
import { agreedFill } from './sentinel/card-fill.js';
import { bringBackNothingToFile, nothingToFileNow } from './sentinel/nothing-to-file.js';
import { strictFilingView } from './sentinel/strict-filing.js';
import { AutomaticFilingNotSaved, AUTOMATIC_FILING_CONFIRM, AUTOMATIC_FILING_RECORD, automaticFilingBlocker, automaticFilingView, returnToMeasured, turnOffAutomaticFiling, turnOnAutomaticFiling } from './sentinel/automatic-filing.js';
import { CONFIRM_ACTION, UNDO_ACTION, maskLine, sameWords, oneTapArea, forgetInLastImport, readLastImport, sortedAreas, writeLastImport, type LastImport } from './review/confirm-areas.js';
import { areaOnlyDecision, loadState, recordUser, recordUserMany, sentinelPaths, appendDecisionRecord, spanKey } from './sentinel/state.js';
import { appendChained, readChain } from './sentinel/chain.js';
import { ownServerSince, ownServerWords } from './sentinel/own-server.js';
import type { SortReport } from './understand/silos.js';
import { LOCKED_SILOS, SILOS, SILO_INFO, SUBS, isBucket, isSilo, ruleSilos, type Silo } from './context/silo.js';
import { FOUND_IN_TEXT, closeAreas, closedAreas, closedView, openArea } from './context/closed.js';
import { closingEffect, previewClosing } from './connect/closing.js';
import { inferKind } from './context/doc.js';
import { renderAsk, starterArea } from './ui/ask.js';
import { renderingFor } from './ui/where.js';
import { buildIndex, pruneRemovedNotes, type Progress } from './understand/indexer.js';
import { inPlainWords } from './ui/plain-errors.js';
import { discover, endpoint, interactive } from './understand/ollama.js';
import { screenSentences } from './profile/screen.js';
import { askNotes, findPassages } from './understand/ask.js';
import { onDeviceAnswersOn, setOnDeviceAnswers } from './connect/answers-setting.js';
import { RULE_DEFAULT_BOUND, approveByHelperRule, endHelperRule, grantHelperRule, helperRuleLive, helperRuleView, noteHelperCards, ruleLevel, undoHelperRule, type RuleCandidate } from './connect/helper-rule.js';
import { everydayUnsure } from './connect/caretaker.js';
import { forgetHelper, helperAgreement, helperChoice, helperDefaultModel, refreshHelperDefault, helperWide, helperCounts, helperModel, helperOn, helperReason, helperRun, helperStored, setHelper } from './connect/helper.js';
import { askLinkOn, setAskLink } from './phone/ask-link.js';
import { logPhone } from './phone/public-entry.js';
import { agentRewardsOn, setAgentRewards } from './demand/rewards-setting.js';
import { rewardCounts } from './demand/rewards-ledger.js';
import { setRules } from './demand/rewards-pricing.js';
import { ledgerExport, makeStatement } from './demand/rewards-statement.js';
import { deviceScope, indexBehind } from './understand/retrieve.js';
import { IndexStore, closeIndex, sqliteSnapshot, takeIndexRebuilt } from './understand/store.js';
import { chunkFile } from './understand/chunk.js';
import { loadSample, removeSample } from './sample.js';
import { tourAdd, tourPreview, tourConnect, tourRevoke, tourProve, tourSummary, tourReset, type TourMemory } from './tour.js';
import { keepNotes, tidySuggestions } from './context/tidy.js';
import { ownerNames, setOwnerNames } from './profile/owner.js';
import { keepIdleConnections } from './keep-alive.js';
import { hasPracticeMarker, isPracticeVault, openPractice } from './practice.js';
import { readWanted, settleLooks } from './review/wanted.js';
import { modelOnlyLock } from './review/model-lock.js';
import { flushRefused, readRefused } from './review/refused.js';
import { renderCheck } from './ui/check.js';
import { runSelftest } from './selftest.js';
import { PhoneError, PhoneMode, cleanupStaleFunnel } from './phone/controller.js';
import { renderPhone } from './ui/phone.js';
import type { LastCheck, SorterState } from './ui/welcome.js';
import { standbySendTrouble, standbySetUp, standbyTellAtNextOpening } from './standby/sync.js';

/** A zip, by its first bytes. */
const isZipBytes = (d: Uint8Array) => d.length >= 4 && d[0] === 0x50 && d[1] === 0x4b && ((d[2] === 3 && d[3] === 4) || (d[2] === 5 && d[3] === 6));
const SWEEP_MINUTES = Math.max(1, Math.min(1440, Number(process.env.SHRUGBIT_SWEEP_MINUTES) || 10));
/** The one demand board this Shrugbit talks to. Nothing else is ever contacted for wishes. */
const DEMAND_BOARD = process.env.SHRUGBIT_DEMAND_BOARD ?? 'http://127.0.0.1:3472';

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** The person's own confirmation of the local model's sorting: never callable with an app's key. */
/**
 * Routes that hand out the vault's content beyond what an open session already shows (the whole vault as a backup file, an
 * Iron Chest value), or that make a key which outlives the session (a new app connection or an agent's lane: up to 366 days, and a
 * lane can be given health). Each takes the owner again, then and there (needYou: the passphrase on a server, Touch ID on a Mac where
 * it is on; nothing new on a Mac without Touch ID), checked once at the top of api for every route here (a session cookie alone made long-lived app keys). The OAuth approval (/oauth/authorize/decide, hosted only) takes the
 * same check in its own handler. tests/owner-reproof.test.ts fails if a route that makes a backup, reveals a chest value or makes
 * an app key is missing from this list.
 */
// '/api/wishlist/share': switching a wish on sends a signal to the demand board, an outside service; a session cookie
// alone did it.
// The Guard page's loosening routes: a same-account program holding only the local key file got a
// session cookie and approved its own held address, gave itself a one-time pass, refilled its guess budget, released or allowed its own
// held question, and widened every approval to every tool. Each now takes the owner: Touch ID where it is on, otherwise the passphrase
// (GUARD_REPROOF_ROUTES below: stricter than the rest, since the program that asks is the one held, and the CLI reset already refuses it).
export const GUARD_REPROOF_ROUTES = new Set(['/api/guard/approve', '/api/guard/allow-once', '/api/guard/reset-guesses', '/api/guard/settings', '/api/guard/release-probe', '/api/guard/allow-probe']);
/** Routes whose own work is to lock the vault or to end the session that asked: their answer is sent after that, as before. */
const ENDS_ITSELF = new Set(['/api/vault/lock', '/api/panic', '/api/passkey/remove']);
// '/api/helper/rule': a standing rule approves the helper's suggestions for a tag without the
// person's tap, so this route (it grants and ends one) takes the owner as making an app key does. Ending every rule needs no proof
// elsewhere: `shrugbit helper rule off` and turning the helper off.
export const REPROOF_ROUTES = new Set(['/api/backup', '/api/chest/reveal', '/api/grants/create', '/api/lanes/create', '/api/wishlist/share', '/api/helper/rule', ...GUARD_REPROOF_ROUTES]);
// What each app may read (by tag), the person's own tags, and the person's answers on the Review page are
// the person's own, like the area tap: a request that carries an app's key is refused before anything else.
const TAG_OWNER_ROUTES = ['/api/tags/app', '/api/tags/create', '/api/tags/delete', '/api/review/decide', '/api/review/decide-batch'];
// Every import route is the person's own (preview, sample, commit, cancel, distill too), not only the sorting ones.
const OWNER_ONLY_ROUTES = new Set(['/api/import/preview', '/api/tags/area', '/api/tags/zero-question', '/api/tags/strict-filing', '/api/import/sample', '/api/import/commit', '/api/import/cancel', '/api/import/distill', '/api/import/sorted', '/api/import/confirm-area', '/api/import/confirmed', '/api/import/confirm-undo', '/api/rewards/setting', '/api/rewards/pricing', '/api/rewards/statement', '/api/rewards/ledger', '/api/answers/preview', '/api/answers/setting', '/api/helper/setting', '/api/helper/run', '/api/helper/forget', '/api/helper/rule', '/api/helper/rule-undo', '/api/tags/automatic-filing', '/api/review/nothing-to-file/back', ...TAG_OWNER_ROUTES]);

const IMPORT_ONLY = new Set(['/api/import/preview', '/api/import/sample', '/api/import/commit', '/api/import/cancel', '/api/import/distill']);

/** A name an app gave, on one line: no control, direction or line-break characters, and no longer than 80. */
const oneLine = (s: unknown): string => String(s ?? '').replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, 80);

/** The page for an address that cannot be shown: what happened, in words, and the way back. */
function renderProblem(status: number, message: string, nonce: string): string {
  const title = status === 404 ? 'Page not found' : status === 423 ? 'Shrugbit is locked' : 'This page cannot be shown';
  const lead = status === 404 ? 'Nothing is at this address. It may be mistyped, or the note it showed was moved to the Trash.' : `${message.charAt(0).toUpperCase()}${message.slice(1)}${/[.!?]$/.test(message) ? '' : '.'}`;
  return page({ title, tab: 'start', nonce, body: `<h1>${esc(title)}</h1>\n<p class="lead">${esc(lead)}</p>\n<p><a class="btn" href="/">Back to the start</a></p>` });
}

/** Analyst notes per vault file, matched by the file's current chunks (stale notes never show). */
function analystInsight(root: string, files: ReturnType<typeof listContext>): Map<string, Insight> {
  const out = new Map<string, Insight>();
  const store = new IndexStore(root);
  try {
    const notes = store.notes();
    if (notes.size === 0) return out;
    for (const f of files) {
      const found = chunkFile(f).map(c => notes.get(c.id)).filter((n): n is NonNullable<typeof n> => !!n);
      if (!found.length) continue;
      const flagged = found.find(n => n.sensitivity === 'sensitive');
      out.set(f.id, { summary: found[0].summary, topics: found[0].topics, sensitive: !!flagged, reason: flagged?.sensitiveReason ?? '' });
    }
  } finally {
    store.close();
  }
  return out;
}

function readBody(req: http.IncomingMessage, limit: number): Promise<string> {
  return readBytes(req, limit).then(b => b.toString('utf8'));
}

/** Past a route's limit, the rest of a request is still read (and thrown away) up to this much more. */
const DRAIN_MAX = 64 * 1024 * 1024;

function readBytes(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= limit) { chunks.push(c); return; }
      // Too large: answer 413 only once the client has sent everything. Answering and hanging up while it is still
      // sending lets its system drop the answer, and it sees "connection reset" instead. Far past the limit, cut it off.
      chunks.length = 0;
      if (size > limit + DRAIN_MAX) { reject(new HttpError(413, 'request too large')); req.destroy(); }
    });
    req.on('end', () => (size > limit ? reject(new HttpError(413, 'request too large')) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

function obj(x: unknown): Record<string, unknown> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new HttpError(400, 'expected a JSON object');
  return x as Record<string, unknown>;
}

/** A wish as typed on the Market page: the person's own category, kind and details, a budget and how flexible it is. */
function wishInput(body: Record<string, unknown>): WishInput {
  const text = (v: unknown, name: string, max: number) => (v === undefined || v === null ? '' : str(v, name, max));
  return {
    category: text(body.category, 'category', 60), kind: text(body.kind, 'kind', 80), details: text(body.details, 'details', 500),
    budget: Number(body.budget), tolerance: body.tolerance === undefined ? 0 : Number(body.tolerance),
    region: str(body.region, 'city', 40), weeks: Number(body.weeks ?? 4),
  };
}

function str(v: unknown, name: string, max = 10_000): string {
  if (typeof v !== 'string') throw new HttpError(400, `${name} must be text`);
  if (v.length > max) throw new HttpError(400, `${name} is too long`);
  return v;
}

function share(v: unknown): Share {
  if (typeof v !== 'string' || !(SHARES as string[]).includes(v)) throw new HttpError(400, 'choose personal, public or private');
  return v as Share;
}

/**
 * The live note that an add from the Me page would only repeat (a retry, a double press): same kind, sharing level,
 * stance and text. It is answered with and never changed. Sample notes ('demo', 'tour') do not count: they are cleared later, and
 * the person's own note must outlive that. Imports and the other writers of addItem are not checked.
 */
function sameNote(root: string, kind: ContextKind, stance: Stance | null, text: string, level: Share): ContextFile | undefined {
  const norm = (s: string) => s.replace(/\r\n?/g, '\n').normalize('NFC').trim();
  const want = norm(text);
  if (!want) return undefined; // an unreadable note has no text either; addItem refuses the empty add
  const meansStance = inferStance(kind, stance && kind === 'preference' ? { shrugbit: { stance } } : {}, want);
  return listContext(root).find(f => f.kind === kind && f.share === level && f.stance === meansStance
    && f.source !== 'demo' && f.source !== 'tour' && norm(f.body) === want);
}

/** Trouble with the person's own folder (full, read-only, permissions changed): one plain sentence, never the system's message with a path in it. */
const FOLDER_TROUBLE = new Set(['EACCES', 'EROFS', 'ENOSPC', 'EPERM', 'EDQUOT']);
export const folderTrouble = (e: unknown): boolean => FOLDER_TROUBLE.has((e as NodeJS.ErrnoException | undefined)?.code ?? '');
const FOLDER_WORDS = 'Shrugbit could not read or write its folder: it may be full, read-only, or its permissions changed. Nothing was changed. Free some space or fix the permissions, then try again.';

/** A save of the person's decisions that was refused (decided elsewhere just now, busy, damaged): said in words as a conflict, never an "internal error". */
function saved<T>(fn: () => T): T {
  try { return safe(fn); } catch (e) { throw e instanceof HttpError && e.status === 400 ? new HttpError(409, e.message) : e; }
}
function safe<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (e instanceof HttpError) throw e;
    // One answer that would also file a private copy of the same sentence: a conflict, said in words, nothing filed.
    if (e instanceof OneAnswerRefused) throw new HttpError(409, e.message);
    // A tags file that cannot be used whole is refused in its own words, never as a bad request.
    if (e instanceof TagsDamaged) throw e;
    // A vault that closed while this request was on its way is a locked vault (423), not a bad request.
    if (e instanceof VaultError && e.code === 'locked') throw e;
    if (folderTrouble(e)) throw new HttpError(507, FOLDER_WORDS);
    throw new HttpError(400, (e as Error).message);
  }
}

/** Every file under the vault folder, for the "is my text on disk?" check. Symlinks are not followed. */
function vaultFiles(dir: string, out: string[] = []): string[] {
  for (const n of fs.readdirSync(dir)) {
    const full = path.join(dir, n);
    const st = fs.lstatSync(full);
    if (st.isDirectory()) vaultFiles(full, out);
    else if (st.isFile()) out.push(full);
  }
  return out;
}

/** The page shown to a browser that has not been given the key: plain, no script, says how to get in. */
/**
 * The page a browser without the key gets: nothing from the vault, styled like the app. Its one script (fixed, allowed
 * by its hash) moves a browser on to Shrugbit's own host. It is on a page only when the request already
 * proved the key (the open link with the right key, on plain localhost or on the own host); every page for a browser without the key
 * (401, the wrong-key 403, / without the key) has no script and no host name (on the project manager's word).
 */
const KEY_PAGE_SCRIPT = "(function(){try{var m=document.getElementById('sb-go'),h=m&&m.getAttribute('data-host'),t=m&&m.getAttribute('data-to');if(h){localStorage.setItem('shrugbit_host',h)}if(h&&/^[0-9a-f]{32}\\.localhost:[0-9]+$/.test(h)&&h.slice(h.indexOf(':')+1)===location.port&&(location.host!==h||t)){location.replace('http://'+h+(t||(location.pathname+location.search+location.hash)))}}catch(e){}})();";
const KEY_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
const KEY_GO_CSP = `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${createHash('sha256').update(KEY_PAGE_SCRIPT).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
function keyPage(title: string, message: string, go: { host: string | null; to: string | null } = { host: null, to: null }): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shrugbit</title><style>
:root{--bg:#f5f4fa;--fg:#17161f;--muted:#5d5a70;--card:#fff;--line:#dedbe9;--accent:#5a47d6;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0e0d13;--fg:#ecebf3;--muted:#a3a0b6;--card:#16151d;--line:#2a2836;--accent:#a597ff;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px 16px;background:var(--bg);color:var(--fg);font:16px/1.55 -apple-system,BlinkMacSystemFont,system-ui,sans-serif}
main{max-width:34rem;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:32px;display:grid;gap:14px}
.mark{font-weight:700;letter-spacing:.32em;font-size:13px;color:var(--accent)}h1{margin:0;font-size:24px;line-height:1.25}p{margin:0}
.muted{color:var(--muted);font-size:14px}code{font:14px ui-monospace,Menlo,monospace;background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:1px 6px}
</style></head><body><main><div class="mark">Shrugbit</div><h1>${title}</h1><p>${message}</p><p class="muted">Shrugbit answers only a browser holding a key from a file that only your account on this computer can read. Other programs and websites get this page and nothing else.</p></main>${go.host ? `<div id="sb-go" data-host="${go.host}"${go.to ? ` data-to="${go.to.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` : ''} hidden></div><script>${KEY_PAGE_SCRIPT}</script>` : ''}</body></html>`;
}

/**
 * The last "Check Shrugbit yourself" run: its time and its three counts, nothing else (the same counts its shareable copy
 * holds). Kept beside the vault folder, not in it: the checks promise to change nothing in the vault, and keep it.
 */
export const lastCheckFile = (root: string) => `${path.resolve(root)}.last-check.json`;
function readLastCheck(root: string): LastCheck | null {
  try {
    let raw: string;
    try { raw = fs.readFileSync(lastCheckFile(root), 'utf8'); } catch { return null; }
    const j = JSON.parse(raw) as { at?: unknown; counts?: { PASS?: unknown; ATTENTION?: unknown; FAIL?: unknown } };
    const n = (x: unknown) => (Number.isInteger(x) && (x as number) >= 0 ? (x as number) : null);
    const c = { PASS: n(j.counts?.PASS), ATTENTION: n(j.counts?.ATTENTION), FAIL: n(j.counts?.FAIL) };
    if (typeof j.at !== 'string' || Number.isNaN(Date.parse(j.at)) || c.PASS === null || c.ATTENTION === null || c.FAIL === null) return null;
    return { at: j.at, counts: { PASS: c.PASS, ATTENTION: c.ATTENTION, FAIL: c.FAIL } };
  } catch { return null; }
}

/**
 * What the Start page says about the sorter: the doctor's model lines from one look at the model server, at
 * most 2.5 s; a look that does not answer in time shows as not known (the page then says so, and shares nothing). The look
 * is the same one every page that needs a model makes, to the address the person set; it sends nothing but the request.
 */
async function sorterState(): Promise<SorterState> {
  const ep = endpoint();
  const m = await Promise.race([discover(ep), new Promise<null>(r => { const t = setTimeout(() => r(null), 2500); t.unref?.(); })]);
  return m ? modelChecks(m, ep) : 'unknown';
}

/**
 * The floor under every answer: nothing sniffed, framed, cached or referred, and no
 * script. The answers written outside the page helpers (the refusals for another Host and for another site, the "not let
 * in" pages, the key link, the Claude Desktop extension) had gone without some of these. The page helpers still set their
 * own policy, with a nonce, on top: headers given to writeHead take precedence over the ones set here.
 */
const FLOOR_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

export function createUiServer(opts: { port: number; mcpPort: number; root?: string; autoSweep?: boolean; publicUrl?: string; localAuth?: boolean; setupCodeSha256?: string; appConfigs?: Record<string, string>; phone?: PhoneMode; standbyWire?: () => import('./standby/sync.js').StandbyWire }): http.Server {
  const root = opts.root ?? shrugbitHome();
  // The AI apps' settings files the Guard page may change: only these, looked up by the app's name. A path never comes from
  // the browser, so no request can make Shrugbit rewrite any other file (tests pass copies; SHRUGBIT_APP_CONFIGS names a folder).
  const appConfigs = (): Record<string, string> => opts.appConfigs ?? knownConfigs();
  const appConfig = (name: unknown): { name: string; file: string } => {
    const n = str(name, 'app', 100);
    const all = appConfigs();
    if (!Object.prototype.hasOwnProperty.call(all, n)) throw new HttpError(404, 'Shrugbit does not know that app.');
    if (!fs.existsSync(all[n])) throw new HttpError(404, `${n} is not set up on this computer (its settings file was not found).`);
    return { name: n, file: all[n] };
  };
  const paths = ensureHome(root);
  const tour: TourMemory = {};
  // A practice vault (sample notes for trying Shrugbit) is the only place the demo, the tour and the sample notes may write.
  const practice = isPracticeVault(root);
  // A practice vault never touches the Mac's Keychain or its security chip: its folder is deleted on close, and a key left behind in the
  // person's real Keychain would belong to nothing ("Turn on encryption" in the practice vault wrote a real item).
  const kcAvailable = (): boolean => !practice && keychainAvailable();
  const MADE_UP = 'This adds simulated notes, so it runs in the practice vault and never in yours. Use "Open the practice vault" on this page.';
  const madeUp = () => { if (!practice) throw new HttpError(409, MADE_UP); };
  /** One import waiting for the person to look at its report. Held in memory only, never written. */
  let pendingImport: (PreparedImport & { token: string; at: number }) | null = null;
  /**
   * "Did Shrugbit sort it right?" offers only lines of the notes the last saved import added; their ids are kept
   * in the vault folder, sealed with the vault (confirm-areas.ts, readLastImport), so the offer survives a restart. `importEpoch` is
   * this process's sorting pass count when they were saved: the offer is ready once a pass that began after that has finished, or,
   * after a restart, once no pass is running and no line of those notes waits for the model. A save whose list could not be written
   * offers nothing in this process (`importListFailed`).
   */
  let importEpoch: number | null = null;
  let importListFailed = false;
  let sweepEpoch = 0;
  let sweepDoneEpoch = 0;
  // Distill (src/distill): one run at a time, in the background; the page polls its progress.
  let distillJob: { running: boolean; stage: string; done: number; total: number; error: string | null; finished: string | null } = { running: false, stage: '', done: 0, total: 0, error: null, finished: null };
  const startDistill = (source: 'import' | 'notes', docs?: ImportDoc[], fresh = false, includePrivate = false) => {
    if (distillJob.running) throw new HttpError(409, 'Already finding suggestions; wait for it to finish.');
    distillJob = { running: true, stage: 'starting', done: 0, total: 0, error: null, finished: null };
    void runDistill(root, { source, docs, fresh, includePrivate, onProgress: (done, total, stage) => { distillJob = { ...distillJob, done, total, stage }; } })
      .then(() => { distillJob = { ...distillJob, running: false, stage: 'done', finished: new Date().toISOString() }; })
      .catch(e => { distillJob = { ...distillJob, running: false, stage: 'failed', error: inPlainWords((e as Error).message) }; });
  };
  const IMPORT_TTL_MS = 30 * 60_000;
  /**
   * The counts of the last import report, for the shareable card (/import-card.svg). Counts in broad groups only, kept in
   * memory, never written: no title, no value, not even which kind of secret.
   */
  let lastImportCard: ImportCardData | null = null;
  const cardFrom = (r: PreparedImport['report']): ImportCardData => {
    const items = r.dropped.map(d => /AI replies \((\d+) items?\)/.exec(d.what)).find(Boolean);
    return {
      source: IMPORT_LABEL[r.format] ?? 'AI',
      conversations: r.docs,
      secrets: r.spansByState.secret,
      privateDetails: r.bySilo.filter(x => x.posture === 'locked').reduce((n, x) => n + x.sentences, 0),
      instructions: r.spansByState.quarantined,
      aiReplies: items ? Number(items[1]) : 0,
    };
  };
  const preview = (input: Parameters<typeof prepareImport>[0]) => {
    let prepared: PreparedImport;
    try { prepared = markAlreadyIn(prepareImport(input), root); } catch (e) {
      if (e instanceof ImportError || e instanceof ZipError) throw new HttpError(400, e.message);
      throw e;
    }
    pendingImport = { ...prepared, token: randomBytes(16).toString('hex'), at: Date.now() };
    lastImportCard = cardFrom(prepared.report);
    return { token: pendingImport.token, report: prepared.report };
  };
  /**
   * Several chosen files in one report: a ChatGPT export and a Claude export together. Each is read on its own and a
   * file that cannot be read is named in the report, not dropped. `addTo` is the token of the report these join (the page sends its files
   * one at a time, so a big export is never held in memory twice).
   */
  const previewMany = (items: Array<{ name: string; input: Parameters<typeof prepareImport>[0] }>, addTo?: string) => {
    let prior: { parts: ParsedPart[]; unread: Unread[] } | undefined;
    if (addTo !== undefined) {
      if (!pendingImport || pendingImport.token !== addTo || Date.now() - pendingImport.at > IMPORT_TTL_MS) throw new HttpError(400, 'This preview expired. Choose the files again.');
      prior = { parts: pendingImport.parts, unread: pendingImport.report.unread };
    }
    // With earlier files already read, a file that cannot be read is named in the report and the rest stands; with none, it is an error.
    let prepared: PreparedImport;
    try { prepared = markAlreadyIn(prepareImportMany(items, prior), root); } catch (e) {
      if (e instanceof ImportError || e instanceof ZipError) throw new HttpError(400, e.message);
      throw e;
    }
    pendingImport = { ...prepared, token: randomBytes(16).toString('hex'), at: Date.now() };
    lastImportCard = cardFrom(prepared.report);
    return { token: pendingImport.token, report: prepared.report };
  };
  const understanding: { running: boolean; finished: boolean; error: string | null } & Progress = { running: false, finished: false, error: null, phase: 'done', done: 0, total: 0 };
  // stage: 'sorting' while sentences are sorted, 'index' while the search index is brought up to them afterwards.
  const sorting: { running: boolean; finished: boolean; error: string | null; done: number; total: number; stage?: 'sorting' | 'practice' | 'index'; report: (SortReport & { sweep?: SweepReport }) | null } = { running: false, finished: false, error: null, done: 0, total: 0, report: null };
  /** Sort every unsorted sentence with the local model, then refresh the search index so passages follow the new buckets. */

  /**
   * Sentences Shrugbit is not sure about, held until you tap which of your tags they carry: the area sorter's small margins, and, once an
   * app is whitelisted by tag, the tag layer's doubts. Most likely to be about one of your tags first. Then the close calls that
   * put an everyday sentence in a locked area: private either way until you answer, with "Keep private" offered first.
   */
  /**
   * Lines held back only because they hold a phone number: of 29 everyday lines the rules
   * locked for three test people, 21 were the numbers of shops, services and colleagues, and a line a rule locks is never
   * asked about. Listed together, each with the area the sorter put it in, so the person files them all with one tap after
   * keeping any personal one private. A line with any other lock, a secret, a note kept private, an area of its own that is
   * private, or a decision of the person's is not listed and stays as it is.
   */
  const phoneOnlyLines = () => {
    const out: Array<{ fileId: string; key: string; title: string; text: string; silo: Silo; sub: string; area: string }> = [];
    const byId = new Map(listTags(root).map(t => [t.id, t]));
    for (const a of analyzeVault(root)) {
      if (a.file.share === 'private') continue;
      const fileUser = a.file.siloBy === 'user' && a.file.silo ? a.file.silo : null;
      for (const sp of a.spans) {
        if (sp.user || sp.unit === 'heading' || sp.secret || sp.state === 'secret' || sp.state === 'quarantined' || sp.state === 'dropped' || sp.injection || sp.hidden) continue;
        if (!sp.detections.length || sp.detections.some(d => d.reason !== 'phone number')) continue;
        // A line with any sign of a private area is never filed in bulk, whatever its sorter said: a lock it took from
        // the line before ("Mum's chemo is going badly. Call her on..."), a locked guess of either embedder or of the area sorter, a
        // protected subject named by the subject check or the reader. One answer here would drop those locks for every line it files.
        // The phone number's own lock (Identity, from the detection) is what this filing answers, so it is set aside; every other area
        // stays, and so does any lock on the line just before it (a lock it may lean on, said or not: stricter).
        const own = (x: SpanView) => x.detections.length > 0 && x.detections.every(d => d.reason === 'phone number');
        const view: SpanView = { ...sp, detections: [], silo: sp.model?.silo ?? sp.silo, silos: sp.silos.filter(x => x !== 'identity') };
        if (privateSignOf(view, byId)) continue;
        const order = a.spans.filter(x => x.unit !== 'heading');
        const prev = order[order.indexOf(sp) - 1];
        if (prev && [prev.silo, ...prev.silos, ...prev.detections.map(d => d.silo)].some(x => SILO_INFO[x]?.posture === 'locked' && !(x === 'identity' && own(prev) && prev.detections.every(d => d.silo === 'identity')))) continue;
        if (prev && (prev.secret || prev.state === 'secret' || prev.user?.hold)) continue;
        const silo = fileUser ?? sp.model?.silo;
        const sub = fileUser ? (sp.model?.silo === fileUser ? sp.model.sub : SUBS[fileUser][0]) : sp.model?.sub;
        if (!silo || !sub || SILO_INFO[silo].posture === 'locked' || (sp.model?.adj && SILO_INFO[sp.model.adj.silo].posture === 'locked')) continue;
        out.push({ fileId: a.file.id, key: sp.key, title: a.file.title, text: sp.text.slice(0, 300), silo, sub, area: SILO_INFO[silo].label });
      }
    }
    return out;
  };

  /** Lines whose only decision is an area confirmation, grouped by area and the moment it was made: what one "Looks right" filed. */
  // A note in the Trash keeps its id and its decisions, and Put back gives both back: its lines count here too, so Undo takes them
  // back while the note is away and Put back never returns a line that tap filed. A trashed note that cannot be
  // read is left out, never a reason to refuse the undo of the rest: an undo only ever takes filings back.
  const confirmedCounts = () => {
    const out = new Map<string, Array<{ fileId: string; key: string }>>();
    const seen = new Set<string>();
    const add = (fileId: string, key: string, u: Parameters<typeof areaOnlyDecision>[0]) => {
      if (!u || !areaOnlyDecision(u) || seen.has(key)) return;
      seen.add(key);
      const k = `${u.area}|${u.at}`;
      const list = out.get(k) ?? [];
      list.push({ fileId, key });
      out.set(k, list);
    };
    for (const a of analyzeVault(root)) for (const sp of a.spans) add(a.file.id, sp.key, sp.user);
    const trash = trashedNotes(root);
    if (trash.notes.length) {
      const user = loadState(root).state.user;
      for (const f of trash.notes) for (const seg of segment(f.body)) { const key = spanKey(f.id, seg.text); add(f.id, key, user[key]); }
    }
    return out;
  };

  /** The words of lines kept private in notes now in the Trash (confirm-areas.ts keptPrivateWords): their copies are not one-tap filed either. */
  const trashKeptPrivate = (): Set<string> => {
    const out = new Set<string>();
    const trash = trashedNotes(root);
    if (!trash.notes.length) return out;
    const user = loadState(root).state.user;
    for (const f of trash.notes) for (const seg of segment(f.body)) if (f.share === 'private' || user[spanKey(f.id, seg.text)]?.hold) out.add(sameWords(seg.text));
    return out;
  };

  /** Is the offer ready for this import? See importEpoch. */
  const offerReady = (li: LastImport | null): boolean => {
    if (!li) return false;
    if (importEpoch !== null && sweepDoneEpoch > importEpoch) return true;
    if (sorting.running) return false;
    const ids = new Set(li.ids);
    return analyzeVault(root).every(a => !ids.has(a.file.id) || !a.spans.some(sp => needsModel(sp)));
  };

  /**
   * Where a phone line sits, in words: its area, and its note's title only when the title says something the line does not.
   * A one-line note's title is the line itself, so the card showed the whole line twice.
   */
  const phoneWhere = (title: string, text: string, area: string) => {
    const t = title.trim();
    return t && t !== text.trim() ? `in "${t}", ${area}` : area;
  };

  // The rules' answer for a note's title, kept while the note is unchanged: worked out afresh for all 2,000 notes on
  // every Review list, it was most of the list's time (0.5 to 0.8 s) and held the apps' port meanwhile. The rules read only the text, so
  // the answer is the same; a changed note is a new object, and the same object with another title is worked out again.
  const titleRules = new WeakMap<object, { title: string; r: ReturnType<typeof ruleSilos> }>();
  const titleRulesOf = (file: { title: string }) => {
    const seen = titleRules.get(file);
    if (seen && seen.title === file.title) return seen.r;
    const r = ruleSilos(file.title);
    titleRules.set(file, { title: file.title, r });
    return r;
  };

  const reviewQueueFull = (limit: number) => {
    const tags = listTags(root);
    const byId = new Map(tags.map(t => [t.id, t]));
    // Only sentences that might belong to a tag some app is whitelisted for are worth a question; the rest no app would get anyway.
    const active = loadGrants(root).filter(g => grantActive(g));
    const wanted = new Set(active.flatMap(g => g.scope.tags ?? []));
    const tagApps = wanted.size > 0;
    // Control 292k: an unsure filing is put to the person only when an app given areas could read it once answered, or while no app is
    // connected at all (so the person can sort ahead). For apps given tags the tag doubt decides. Asking less never sends more.
    const areaApps = active.filter(g => !g.scope.tags?.length).map(g => grantSilos(g));
    const areaAsked = (sp: SpanView) => !active.length || areaApps.some(have => sp.silos.every(x => have.includes(x)));
    const confident = STRICTNESS_MARGIN[getStrictness(root)];
    // noBulk: offered on its own card only, never in a column approved at once and never with a tick box.
    type Suggest = { tag: string; name: string; reason: string; helper?: true; noBulk?: true; /** The sentence waits on an unsure filing: the helper's card for it has a record of its own (helper-rule.ts). */ unsure?: true;
      /** The whole-note reader's own tag for the line: display only, filed only by the person's tap on this card. */ reader?: true;
      /** Strict filing held a filing the line would have made by itself (sentinel/strict-filing.ts): this is that tag, offered for one tap. */ strict?: true;
      /** card fill (sentinel/card-fill.ts): both sorting models guess this tag first; offered on its own card, one line per tap. */ agree?: true;
      /** An everyday suggestion on a line with a sign of a private area: what the line may be about, and which apps could read it once approved. */ warn?: { subject: string; apps: string[] } };
    type Item = { fileId: string; key: string; title: string; text: string; kind: 'tag' | 'area' | 'locked'; choices: Array<{ tag: string; name: string; sensitive: boolean }>; why?: string; rank: number; also?: Array<{ fileId: string; key: string; title: string }>; lines?: Array<{ key: string; text: string }>; wanted?: { count: number; apps: string[] }; suggest?: Suggest; rf?: string[]; /** A sign of a private area on the line: answered one line per tap, in no batch, column, tick or quick start card. */ oneLine?: true };
    const out: Item[] = [];
    // Lines with the "nothing to file" verdict (sentinel/nothing-to-file.ts): their waiting card leaves the queue, listed apart.
    const ntfOut: Array<{ fileId: string; key: string; title: string; text: string }> = [];
    // Ask on demand (review/refused.ts): a tag or area doubt is put forward as a question only when a connected app's read came back
    // without it because the sorter was unsure. The others keep waiting, unasked, and reach no app, as before. Only connections still
    // active count. A close call into a locked area is never recorded, so it is never put forward this way. A record that cannot be
    // read (null) puts nothing forward by it and the page lists every waiting sentence instead (`fallback`).
    flushRefused(root);
    const refused = readRefused(root);
    const activeIds = new Set(loadGrants(root).filter(g => grantActive(g)).map(g => g.id));
    const refusedBy = (key: string) => (refused?.get(key) ?? []).filter(id => activeIds.has(id));
    const lockedTag = (s: Silo) => tagsOfBucket(`${s}/${SUBS[s][0]}`, tags)[0]?.id;
    const vault = analyzeVault(root);
    // How many sentences the tag layer files by itself right now: tags that came from the layer, not from an answer of the person's,
    // on a sentence a tag-whitelisted app could be given (policy.ts). Quick start shows how this number grows after a few answers.
    let selfFiled = 0;
    for (const a of vault) {
      if (a.file.share === 'private') continue;
      for (const sp of a.spans) if (sp.unit !== 'heading' && !sp.user && !!sp.tags?.length && (sp.state === 'shareable' || (sp.state === 'pending' && sp.areaUnsure))) selfFiled++;
    }
    // Waiting sentences that show any sign of a private area anywhere in what is stored about them. They never join a quick start card,
    // whatever their choices say: an extra check on top of the batch rules, never instead of them.
    const privateSign = new Set<string>();
    const cardShy = new Set<string>();
    const lockedSilo = (s: Silo) => SILO_INFO[s].posture === 'locked';
    // The signs stored about the line itself:
    // its own, leaned-on and detected areas, either embedder's first three guesses and those of the reading with the lines before, the
    // area sorter's first three areas, a protected matter the subject check or the whole-note reader named (a
    // money matter under the everyday tag Husband was offered on a card with no locked tag among the tag layer's guesses).
    const showsPrivateSign = (sp: SpanView) => privateSignOf(sp, byId)
      // A sentence that waits for any reason but an unsure everyday filing is not part of a card.
      || (sp.state === 'pending' && !everydayUnsure(sp));
    // What a line with a sign of a private area may be about, in plain words, and which connected apps could read it once
    // the person files it under `tag` (an app given that tag, or an app given areas that holds the tag's area).
    const subjectOf = (sp: SpanView): string => {
      const said = [...(sp.readerTag?.prot ?? []), ...(sp.subjectCheck?.mentions ?? []).filter(m => m.startsWith('protected:')).map(m => m.slice('protected:'.length))];
      if (said.length) return [...new Set(said)].join(', ');
      const area = [...sp.detections.map(d => d.silo), sp.silo, ...sp.silos, ...(sp.model ? [sp.model.silo] : []), ...(sp.model?.alts ?? []).slice(0, 3).map(b => b.split('/')[0] as Silo)].find(x => isSilo(x) && lockedSilo(x));
      if (area) return SILO_INFO[area].label.toLowerCase();
      const g = [...sp.tagTop.slice(0, 3), ...(sp.tagTopCtx ?? []).slice(0, 3)].map(id => byId.get(id)).find(t => !!t && (t.sensitive || (!!t.silo && lockedSilo(t.silo))));
      return g ? g.name : 'a private matter';
    };
    const appsFor = (tag: string): string[] => {
      const t = byId.get(tag);
      const area = t ? (t.silo ?? (t.buckets[0].split('/')[0] as Silo)) : null;
      return [...new Set(active.filter(g => (g.scope.tags?.length ? g.scope.tags.includes(tag) : !!area && grantSilos(g).includes(area))).map(g => g.vendor))];
    };
    const isLockedTag = (id: string) => { const t = byId.get(id); return !t || t.sensitive || (!!t.silo && lockedSilo(t.silo)); };
    /** The safeguards for any suggestion on a line with a private sign: on its own card only, with what it may be about and who could read it. */
    const guarded = (sg: Suggest, sp: SpanView, sign: boolean): Suggest => {
      if (isLockedTag(sg.tag)) return { ...sg, noBulk: true };
      if (!sign) return sg;
      return { ...sg, noBulk: true, warn: { subject: subjectOf(sp), apps: appsFor(sg.tag) } };
    };
    // How many sentences the person has filed under each tag with their own answer: a count, never the text of any of them.
    const filed = new Map<string, number>();
    for (const a of vault) for (const sp of a.spans) for (const t of sp.user?.tags ?? []) filed.set(t, (filed.get(t) ?? 0) + 1);
    const th = TAG_THRESHOLDS[getStrictness(root)];
    /**
     * The suggestion a waiting sentence is offered with, pre-selected on the review page. Only the tag layer's own first
     * guess, and only when its stored evidence says that guess is clearly ahead (it leads the runner-up by the delivery rule's margin and
     * its own score reaches the rule's floor; what it lacks is only the rule's checks for a second topic, which is why it waits). Never
     * offered for a close call into a locked area, a sentence in or near a locked area, a note that touches one, or a sensitive tag:
     * there "Keep private" stays the default. The suggestion only chooses which button is offered first; approving it is the person's
     * own tap through the same answer as the tag button, so nothing reaches an app that the person did not choose.
     */
    // Helper: with it on, a stored agreement between the person's helper model and the
    // sorter's first guess offers that same first guess too, where the evidence alone was not clear enough. It adds nothing else: the
    // tag is still only the tag layer's own first guess, and every rule below (a sensitive tag, a close call, a locked area in or near
    // the sentence, the choices on the card) is checked after it and can only take the suggestion away.
    const agreed = helperAgreement(root);
    const wide = helperWide(root);
    const suggestFor = (sp: SpanView, lockDoubt: boolean, context: string[], choices: Item['choices']): Suggest | undefined => {
      // The subject check found more, or less, than the tag in the sentence itself (control 292h): no tag is pre-selected for it.
      if (sp.subjectCheck && sp.tags?.length === 0 && !subjectCheckPasses(sp.subjectCheck.mentions, sp.subjectCheck.of, sp.subjectCheck.own)) return undefined;
      const first = sp.tagTop[0] ? byId.get(sp.tagTop[0]) : undefined;
      const ev = sp.tagEvidence;
      // The person's second switch: an agreement for one of their own tags is offered in a locked area too.
      // It is still only offered: nothing is delivered without their own tap. It loosens only for a tag filed in a locked area (or a
      // sensitive one); an everyday tag keeps every rule below, so a line in or near a locked area keeps "Keep private" as its default
      // 
      // The helper's agreement: the sorter's first guess, or (3 December) its second guess when the first was turned down.
      const ag = agreed(sp);
      const pick = ag ? byId.get(ag.tag) : undefined;
      const lockedKind = !!pick && (pick.sensitive || (!!pick.silo && SILO_INFO[pick.silo].posture === 'locked'));
      if (wide && pick && lockedKind && ev && pick.custom && choices.some(c => c.tag === pick.id)) return { tag: pick.id, name: pick.name, reason: helperReason(pick.name, ag?.first !== undefined), helper: true, noBulk: true };
      // A line whose guesses include a locked-area or sensitive tag shows a sign of a private area: a helper's everyday suggestion for it is never approved in bulk.
      const signLocked = [...sp.tagTop.slice(0, 3), ...(sp.tagTopCtx ?? []).slice(0, 3)].some(id => { const t = byId.get(id); return !!t && (t.sensitive || (!!t.silo && SILO_INFO[t.silo].posture === 'locked')); });
      if (!first || !ev || first.sensitive || lockDoubt || context.length) return undefined;
      // One eligibility rule for every page that offers a suggestion (pair.ts): with the second sorting model's evidence stored, both must put the same tag clearly ahead.
      const clear = suggestedTag({ top: sp.tagTop, margin: ev.margin, second: ev.second }, ev.pair, th) === first.id;
      const helped = !clear && !!pick && pick.custom && !pick.sensitive;
      if (!clear && !helped) return undefined;
      if (SILO_INFO[sp.silo].posture === 'locked' || sp.detections.some(d => SILO_INFO[d.silo].posture === 'locked')) return undefined;
      if (sp.model && (SILO_INFO[sp.model.silo].posture === 'locked' || (sp.model.adj && SILO_INFO[sp.model.adj.silo].posture === 'locked'))) return undefined;
      // A sentence that waits on an unsure filing: the helper's card only while every guess of the area sorter is still an everyday
      // area (caretaker.ts everydayUnsure) and no guess of the tag sorter is a locked-area or sensitive tag. Checked here again, on
      // what is true now; the card is marked so the standing rule holds it to its own record.
      const unsureCard = sp.state === 'pending' && sp.areaUnsure;
      if (helped && unsureCard && (!everydayUnsure(sp) || signLocked || ag?.unsure !== true)) return undefined;
      if (helped && pick) return choices.some(c => c.tag === pick.id) ? { tag: pick.id, name: pick.name, reason: helperReason(pick.name, ag?.first !== undefined), helper: true, ...(signLocked ? { noBulk: true as const } : {}), ...(unsureCard ? { unsure: true as const } : {}) } : undefined;
      if (!choices.some(c => c.tag === first.id)) return undefined;
      // Said from the person's own tag (its name and description) and a count, never from another sentence of their notes.
      const d = first.description.trim();
      const n = filed.get(first.id) ?? 0;
      const reason = `Best match among your tags: ${first.name}${d ? ` ("${d.length > 80 ? `${d.slice(0, 77)}...` : d}")` : ''}.${n ? ` You have filed ${n} sentence${n === 1 ? '' : 's'} under ${first.name}.` : ''}`;
      return { tag: first.id, name: first.name, reason };
    };
    const ntfNow = nothingToFileNow(root, vault);
    // What apps looked for, read before the lines: a line held only by the sorting model's locked filing is put forward when an app given
    // areas that hold the sorter's runner-up guess looked for it.
    settleLooks(root);
    const marks = readWanted(root);
    for (const a of vault) {
      // A note you keep private reaches no app, whatever its sentences carry: nothing in it is worth a question.
      if (a.file.share === 'private') continue;
      // Locked areas this note already touches, through its other sentences or its title. 
      // Only firm locks count: a rule's, a second opinion's, the person's, or the sorter's by a clear margin. A close call
      // made every question in its note offer that private area first (171 of 199
      // everyday questions, apple-cake steps offered Beliefs first).
      const closeCall = (x: SpanView) => !x.user && !!x.model?.model.startsWith('embed:') && x.model.silo === x.silo && (x.model.margin ?? 1) < confident
        && !x.detections.some(d => SILO_INFO[d.silo].posture === 'locked') && !(x.model.adj && SILO_INFO[x.model.adj.silo].posture === 'locked');
      const firm = a.spans.filter(x => x.unit !== 'heading' && x.state !== 'dropped' && x.state !== 'quarantined' && (x.user?.silo || !x.areaUnsure) && LOCKED_SILOS.includes(x.silo) && !closeCall(x));
      const noteLocked = [...new Set([...firm.map(x => x.silo), ...titleRulesOf(a.file).silos.filter(s => LOCKED_SILOS.includes(s))])];
      for (const sp of a.spans) {
        // A line filed by the bulk phone-line filing whose tag strict filing holds is asked on its own card, like any held filing.
        if ((sp.user && !(sp.user.bulk === true && sp.strictHeld?.length)) || sp.unit === 'heading') continue;
        const areaDoubt = sp.state === 'pending' && sp.areaUnsure && !!sp.model?.model.startsWith('embed:') && areaAsked(sp);
        const tagDoubt = tagApps && sp.state !== 'secret' && sp.state !== 'quarantined' && sp.state !== 'dropped' && sp.tags !== null && sp.tags.length === 0 && (askedGuesses(sp.tagTop, sp.tagEvidence).some(t => wanted.has(t)) || !!agreed(sp));
        // (A sentence the person's helper has a card for is listed too: the card is the question, whichever app it serves.)
        // A close call into a locked area: the sorter alone put it there, by a small margin, and no rule, second opinion or answer
        // of yours (for it or its note) says so. Only you can tell them apart, so you are asked, with "Keep private" first.
        const lockDoubtClose = !areaDoubt && !tagDoubt && sp.state === 'shareable' && !sp.secret && SILO_INFO[sp.silo].posture === 'locked'
          && !!sp.model?.model.startsWith('embed:') && sp.model.silo === sp.silo && (sp.model.margin ?? 1) < confident
          && !sp.detections.some(d => SILO_INFO[d.silo].posture === 'locked')
          && !(sp.model.adj && SILO_INFO[sp.model.adj.silo].posture === 'locked')
          && !(a.file.siloBy === 'user' && a.file.silo)
          // Control 292k: only where an answer could reach a connected app (an app given areas, or an app holding a tag it is asked under), or while none is connected.
          && (!active.length || areaApps.length > 0 || askedGuesses(sp.tagTop, sp.tagEvidence).some(t => wanted.has(t)));
        // Held only by the sorting model's locked filing, by any margin, and looked for by a connected app given areas that
        // hold the sorter's runner-up guess. Asked like a close call ("Keep private" first), one line per tap; nothing moves until then.
        const lockNext = !areaDoubt && !tagDoubt && !lockDoubtClose ? modelOnlyLock(a, sp) : null;
        const lockWanted = !!lockNext && (marks[sp.key]?.apps ?? []).some(id => active.some(g => g.id === id && !g.scope.tags?.length && grantSilos(g).includes(lockNext)));
        const lockDoubt = lockDoubtClose || lockWanted;
        // A card for every shown, unanswered line the whole-note reader named exactly one tag for and that does not file
        // itself, whatever the app grants, the guess floor or the area-doubt rules say; and for every line strict filing holds (a filing it
        // would have made by itself becomes a one-tap card). Never for a secret, a chest value, an instruction, a left-out or hidden line.
        const cardable = !sp.secret && !sp.hidden && !sp.injection && !sp.junk && sp.state !== 'secret' && sp.state !== 'quarantined' && sp.state !== 'dropped' && !sp.tags?.length;
        const readerT = cardable && sp.readerTag && byId.has(sp.readerTag.tag) ? sp.readerTag : null;
        const strictT = cardable && sp.strictHeld?.length && sp.strictHeld.every(t => byId.has(t)) ? sp.strictHeld : null;
        const sign = showsPrivateSign(sp);
        // card fill (sentinel/card-fill.ts): no reader tag, no held filing under one of the person's own tags, no close call into a
        // locked area and no locked line elsewhere in the note: the tag both sorting models guess first, where the owner's two card rules allow it
        // (never an everyday tag on a line with a private sign; a locked-area tag only for a line of that area).
        const strictOwn = !!strictT && (strictT.length > 1 || !!byId.get(strictT[0])?.custom);
        const fillT = cardable && !readerT && !strictOwn && !lockDoubt && !noteLocked.some(s => s !== sp.silo || sp.areaUnsure) ? agreedFill(sp, byId, sign) : null;
        if (!areaDoubt && !tagDoubt && !lockDoubt && !readerT && !strictT && !fillT) continue;
        const guesses = sp.tagTop.length ? sp.tagTop : [...new Set([sp.bucket, ...(sp.model?.alts ?? [])])].map(b => tagsOfBucket(b, tags)[0]?.id).filter((x): x is string => !!x);
        const context = noteLocked.filter(s => s !== sp.silo || sp.areaUnsure).map(lockedTag).filter((x): x is string => !!x);
        // A private area among the sorter's guesses comes first, as a close call's "Keep private" does: a third live test
        // offered an eye prescription Work first and Medical third, and a lesson price Family first.
        // For a sentence that leans on the one before, the first two guesses of the reading with the sentences before it are choices too,
        // so a tag the helper agreed on from that reading can be offered.
        const top = [...new Set([...guesses.slice(0, 3), ...(sp.tagTopCtx ?? []).slice(0, 2)])];
        const ordered = [...top.filter(id => byId.get(id)?.sensitive), ...top.filter(id => !byId.get(id)?.sensitive)];
        // The reader's tag first, then a held filing's own tag, then the rest as before.
        const lead = [...(readerT ? [readerT.tag] : []), ...(fillT ? [fillT] : []), ...(strictT && strictT.length === 1 ? strictT : [])];
        const choices = [...new Set([...lead, ...context, ...ordered])].slice(0, 4).flatMap(id => (byId.get(id) ? [{ tag: id, name: byId.get(id)!.name, sensitive: !!byId.get(id)!.sensitive }] : []));
        // Said with the tag names on the buttons ("Medical", not "Health"), and which line it is.
        const tagName = (s: Silo) => byId.get(lockedTag(s) ?? '')?.name ?? SILO_INFO[s].label;
        // A secret line (a password, an Iron Chest item) is named, never quoted: the review page showed one in plain text while
        // the note's page showed it as dots.
        const example = firm.find(x => x.key !== sp.key && !x.secret && x.state !== 'secret');
        const heldLine = !example && firm.some(x => x.key !== sp.key);
        let why = context.length ? `${example ? `"${example.text.length > 60 ? `${example.text.slice(0, 57)}...` : example.text}" (another line of this note)` : heldLine ? 'Another line of this note' : 'This note\'s title'} ${(example || heldLine) && noteLocked.length === 1 ? 'is' : 'touches'} ${noteLocked.map(tagName).join(' and ')}: private unless you give an app that tag.` : undefined;
        if (lockDoubt) {
          const next = (sp.model?.alts ?? []).map(b => b.split('/')[0] as Silo).find(s => s !== sp.silo);
          const nextTag = next ? byId.get(tagsOfBucket(`${next}/${SUBS[next][0]}`, tags)[0]?.id ?? '')?.name ?? SILO_INFO[next].label : null;
          why = lockDoubtClose ? `Filed as ${tagName(sp.silo)} on a close call${nextTag ? ` (next guess: ${nextTag})` : ''}. It stays private unless you choose an everyday tag.`
            : `Filed as ${tagName(sp.silo)} by Shrugbit's sorting model alone${nextTag ? ` (next guess: ${nextTag})` : ''}, and a connected app looked for it. It stays private unless you choose an everyday tag.`;
        }
        let suggest = suggestFor(sp, lockDoubt, context, choices);
        // The reader's own tag is the suggestion, first (display only; filed only by the person's tap on this card).
        if (readerT) suggest = { tag: readerT.tag, name: byId.get(readerT.tag)!.name, reason: `The local reader read the whole note and named ${byId.get(readerT.tag)!.name} for this line.`, reader: true };
        // The fill, only where nothing else is suggested (a held filing under a built-in tag stays among the choices); one line per tap.
        else if (!suggest && fillT && choices.some(c => c.tag === fillT)) suggest = { tag: fillT, name: byId.get(fillT)!.name, reason: `Both of Shrugbit's sorting models put ${byId.get(fillT)!.name} first for this line.`, agree: true, noBulk: true };
        // A filing strict filing held: that tag, for one tap, unless a suggestion already stands.
        else if (!suggest && strictT && strictT.length === 1) suggest = { tag: strictT[0], name: byId.get(strictT[0])!.name, reason: `Shrugbit would have filed this under ${byId.get(strictT[0])!.name} by itself. With strict filing on, it waits for your tap.`, strict: true };
        else if (suggest && strictT?.length === 1 && suggest.tag === strictT[0]) suggest = { ...suggest, strict: true };
        // The same safeguards for every suggestion, today's clear ones and the helper's included: a locked-area tag, or any line with a sign of
        // a private area, is offered on its own card only, never in bulk; an everyday one there says what the line may be about and who could read it.
        if (suggest) suggest = guarded(suggest, sp, sign);
        const rf = lockDoubt ? [] : refusedBy(sp.key);
        if (sign) privateSign.add(`${a.file.id}|${sp.key}`);
        // A line that may carry a second tag of the person's own is on no card either (every wrong card filing
        // was a two-tag line). It joins only when both embedders guess the same tag first and neither guesses another of the person's
        // own tags second. On eight simulated development people this kept 7 of 76 two-tag lines and 141 of 320 one-tag lines.
        const pairTop = sp.tagEvidence?.pair && 'top' in sp.tagEvidence.pair ? sp.tagEvidence.pair.top : [];
        const own = (id: string | undefined) => !!id && !!byId.get(id)?.custom;
        if ((pairTop.length && pairTop[0] !== sp.tagTop[0]) || own(sp.tagTop[1]) || own(pairTop[1])) cardShy.add(`${a.file.id}|${sp.key}`);
        if (ntfNow.has(`${a.file.id}|${sp.key}`)) { ntfOut.push({ fileId: a.file.id, key: sp.key, title: a.file.title, text: sp.text.slice(0, 400) }); continue; }
        out.push({ fileId: a.file.id, key: sp.key, title: a.file.title, text: sp.text.slice(0, 400), kind: lockDoubt ? 'locked' : (tagDoubt || ((readerT || strictT || fillT) && !areaDoubt)) ? 'tag' : 'area', choices, ...(why ? { why } : {}), ...(suggest ? { suggest } : {}), ...(rf.length ? { rf } : {}), ...(sign || suggest?.noBulk || lockWanted ? { oneLine: true as const } : {}), rank: lockDoubt ? 2 : sp.tagTop.length ? 0 : 1 });
      }
    }
    // Tag doubts first (an app whitelisted by tag waits on them), then note by note in the order of the notes, so a note's
    // close calls into private areas come with its other questions: ranked last, a person answering 200 questions in a
    // second live test reached 1 of them.
    // The same line in two notes (a pasted copy, a lightly edited one) is asked once, and the answer covers both: a third live
    // test asked 10 lines twice, twice with different choices. The stricter question stands: a close call into
    // a private area, and private choices first.
    const sorted = out.sort((x, y) => Math.min(x.rank, 1) - Math.min(y.rank, 1));
    const heads = new Map<string, Item>();
    const grouped: Item[] = [];
    for (const it of sorted) {
      const k = it.text.toLowerCase().replace(/\s+/g, ' ').trim();
      const head = heads.get(k);
      // Never merged across differing reader tags: each keeps its own card.
      if (head && (head.suggest?.reader || it.suggest?.reader) && head.suggest?.tag !== it.suggest?.tag) { grouped.push(it); continue; }
      if (!head) { heads.set(k, it); grouped.push(it); continue; }
      if (it.oneLine) head.oneLine = true;
      (head.also ??= []).push({ fileId: it.fileId, key: it.key, title: it.title });
      // The same words: a copy an app was refused makes the one question asked (the answer covers every copy).
      if (it.rf?.length) head.rf = [...new Set([...(head.rf ?? []), ...it.rf])];
      if (it.kind === 'locked' && head.kind !== 'locked') { head.kind = 'locked'; head.why = it.why; delete head.rf; }
      // One answer covers every copy, so a suggestion stands only when every copy has the same one, and it is for its own card
      // only when any copy's is.
      if (head.kind === 'locked' || it.suggest?.tag !== head.suggest?.tag) delete head.suggest;
      else if (head.suggest && it.suggest?.noBulk) head.suggest = { ...head.suggest, noBulk: true };
      const merged = [...head.choices, ...it.choices].filter((c, i, all) => all.findIndex(x => x.tag === c.tag) === i);
      head.choices = [...merged.filter(c => c.sensitive), ...merged.filter(c => !c.sensitive)].slice(0, 4);
    }
    // Lines of one note that the sorter reads alike are asked once: on three people's real answers, asking once
    // per note would have cut their questions by half to three quarters, but 2.6% of the lines they kept private sat in
    // notes whose other lines they shared. So a line joins only with no sign of a private area at all: not a close call
    // into one, no private tag among its choices, no line of its note locked, not a copy of a line elsewhere; and only
    // beside lines with the same first choice. Every line is shown, nothing is chosen for the person, and each can still
    // be answered on its own.
    // A line whose suggestion is for its own card (noBulk) never joins another line's card or a batch, and no line joins it.
    const safeLine = (it: Item) => it.kind !== 'locked' && !it.also?.length && !it.why && it.choices.length > 0 && it.choices.every(c => !c.sensitive) && !it.suggest?.noBulk && !it.oneLine;
    // Reader cards join another line only in the same note, with the same reader tag (safeLine has already said: everyday, no private sign).
    const sameReader = (x: Item, y: Item) => (!x.suggest?.reader && !y.suggest?.reader) || (!!x.suggest?.reader && !!y.suggest?.reader && x.suggest.tag === y.suggest.tag);
    const batched: Item[] = [];
    for (const it of grouped) {
      const head = batched[batched.length - 1];
      // A line an app was refused joins only lines it was also refused, so asking on demand never brings an unrequested line along.
      if (head && head.fileId === it.fileId && head.kind === it.kind && safeLine(head) && safeLine(it) && sameReader(head, it) && head.choices[0].tag === it.choices[0].tag && (head.lines?.length ?? 1) < 8
        && !!head.rf?.length === !!it.rf?.length) {
        if (it.rf?.length) head.rf = [...new Set([...head.rf!, ...it.rf])];
        (head.lines ??= [{ key: head.key, text: head.text }]).push({ key: it.key, text: it.text });
        // One answer covers every line of the question, so a suggestion stands only when every line has the same one.
        if (it.suggest?.tag !== head.suggest?.tag) delete head.suggest;
        continue;
      }
      batched.push(it);
    }
    // What apps looked for comes first: lines an app's search or question matched while they waited for you,
    // most looked-for first, each saying which app. The rest keep their order: answer them whenever you like, or never;
    // until then each stays held as it is now.
    const appNames = new Map(loadGrants(root).map(g => [g.id, g.vendor]));
    const markOf = (it: Item) => {
      const keys = [it.key, ...(it.lines?.map(l => l.key) ?? []), ...(it.also?.map(a => a.key) ?? [])];
      const found = keys.map(k => marks[k]).filter(Boolean);
      if (!found.length) return null;
      const ids = [...new Set(found.flatMap(m => m.apps))];
      return { count: found.reduce((n, m) => n + m.count, 0), apps: [...new Set(ids.map(id => appNames.get(id) ?? 'a connected app'))], ids, last: found.map(m => m.last).sort().at(-1) ?? '' };
    };
    const marked = batched.map(it => ({ it, m: markOf(it) }));
    // Then the lines an app's read came back without (ask on demand), then the rest, which wait unasked.
    const ordered = [...marked.filter(x => x.m).sort((a, b) => b.m!.count - a.m!.count || (a.m!.last < b.m!.last ? 1 : a.m!.last > b.m!.last ? -1 : 0)), ...marked.filter(x => !x.m && x.it.rf?.length), ...marked.filter(x => !x.m && !x.it.rf?.length)];
    // One tap for the lines one app looked for in one area: one tap answers the waiting lines of one
    // area for one app. Lines from different notes that the same app or apps looked for, with the same first choice,
    // are asked together, at most 8 at a time. Only lines with no sign of a private area join (no close call into a private area, no private choice among the guesses, no locked line in the
    // note, no copy elsewhere). Every line is shown, the person can take any line out, and nothing is chosen for them. Lines of
    // the same area that no app looked for stay quiet: adding them to the batch was measured and more than doubled the
    // questions an advanced person answered (scripts/sim-approvals.ts, BENCHMARKS section 39).
    type Line = { fileId: string; key: string; title: string; text: string; wanted: boolean };
    const batches: Array<{ id: string; apps: string[]; choice: Item['choices'][number]; choices: Item['choices']; lines: Line[]; looked: number }> = [];
    const groups = new Map<string, typeof ordered>();
    for (const x of ordered) {
      // A reader card is never asked together with lines of another note (multi-line approve only within one note).
      if (!x.m || !safeLine(x.it) || x.it.suggest?.reader) continue;
      const k = `${x.it.choices[0].tag}\u0000${[...x.m.ids].sort().join(',')}`;
      const g = groups.get(k) ?? [];
      g.push(x);
      groups.set(k, g);
    }
    for (const xs of groups.values()) {
      let cur: Line[] = [];
      let members = 0;
      const flush = () => {
        if (members >= 2) batches.push({ id: `b_${createHash('sha256').update(cur.map(l => `${l.fileId}|${l.key}`).join(',')).digest('hex').slice(0, 12)}`, apps: xs[0].m!.apps, choice: xs[0].it.choices[0], choices: xs[0].it.choices, lines: cur, looked: cur.length });
        cur = []; members = 0;
      };
      for (const x of xs) {
        // Only the lines an app looked for: a line beside one in its note stays quiet.
        const lines = (x.it.lines ?? [{ key: x.it.key, text: x.it.text }]).filter(l => !!marks[l.key]).map(l => ({ fileId: x.it.fileId, key: l.key, title: x.it.title, text: l.text, wanted: true }));
        if (lines.length > 8) continue;
        if (cur.length + lines.length > 8) flush();
        cur.push(...lines);
        members++;
      }
      flush();
    }
    // Quick start (the Review page's short setup session, offered once the person has a tag of their own): every waiting line that
    // passes the same rules as a batch, grouped by the sorter's first guess, at most 8 a card, biggest groups first. No app need
    // have looked for them. Nothing is chosen for the person: a card is filed only by their tap, and unticked lines keep waiting.
    const quick: typeof batches = [];
    if (tags.some(t => t.custom)) {
      const byGuess = new Map<string, { choice: Item['choices'][number]; blocks: Line[][]; total: number }>();
      for (const { it } of ordered) {
        if (!safeLine(it) || it.suggest?.reader || byId.get(it.choices[0].tag)?.sensitive !== false) continue;
        const lines = (it.lines ?? [{ key: it.key, text: it.text }]).filter(l => !privateSign.has(`${it.fileId}|${l.key}`) && !cardShy.has(`${it.fileId}|${l.key}`))
          .map(l => ({ fileId: it.fileId, key: l.key, title: it.title, text: l.text, wanted: !!marks[l.key] }));
        if (!lines.length || lines.length > 8) continue;
        const g = byGuess.get(it.choices[0].tag) ?? { choice: it.choices[0], blocks: [], total: 0 };
        g.blocks.push(lines);
        g.total += lines.length;
        byGuess.set(it.choices[0].tag, g);
      }
      for (const g of [...byGuess.values()].sort((a, b) => b.total - a.total || a.choice.name.localeCompare(b.choice.name))) {
        let cur: Line[] = [];
        const flush = () => {
          if (cur.length >= 2) quick.push({ id: `q_${createHash('sha256').update(`${g.choice.tag}\n${cur.map(l => `${l.fileId}|${l.key}`).join(',')}`).digest('hex').slice(0, 12)}`, apps: [], choice: g.choice, choices: [g.choice], lines: cur, looked: 0 });
          cur = [];
        };
        for (const lines of g.blocks) {
          if (cur.length + lines.length > 8) flush();
          cur.push(...lines);
        }
        flush();
      }
    }
    const asked = (it: Item) => (it.rf?.length ? { refused: { apps: [...new Set(it.rf.map(id => appNames.get(id) ?? 'a connected app'))] } } : {});
    const items = ordered.slice(0, limit).map(({ it, m }) => { const { rank: _r, rf: _f, ...rest } = it; return { ...rest, ...asked(it), ...(m ? { wanted: { count: m.count, apps: m.apps } } : {}) }; });
    // Questions: what an app looked for or was refused. `fallback`: the record could not be read, so the page lists everything waiting.
    const askedTotal = ordered.filter(x => x.m || x.it.rf?.length).length;
    return { items, batches, quick, selfFiled, askedTotal, fallback: refused === null, nothingToFile: ntfOut };
  };
  const reviewQueue = (limit: number) => reviewQueueFull(limit).items;
  /** The helper's switch as the Review page shows it: on or off, the model named, how many agreements are stored, and whether a pass runs now. */
  // With no choice saved, the helper is on while a supported model is installed on this computer: the list is asked for now and at most
  // once a minute after (a list request only; nothing is downloaded).
  void refreshHelperDefault().catch(() => undefined);
  const helperView = () => { void refreshHelperDefault().catch(() => undefined); return { on: helperOn(root), choice: helperChoice(root), found: helperDefaultModel(), model: helperModel(root), stored: helperStored(root), running: helperBusy, rule: ruleView() }; };
  /** The standing rules for the person's own page, with the words of each sentence a rule approved (never a secret's). */
  const ruleView = () => {
    const v = helperRuleView(root);
    if (!v.recent.length) return v;
    const texts = new Map<string, string>();
    try { for (const a of analyzeVault(root)) for (const sp of a.spans) texts.set(`${a.file.id}|${sp.key}`, sp.secret || sp.state === 'secret' ? '' : sp.text.slice(0, 200)); } catch { /* listed without their words */ }
    return { ...v, recent: v.recent.map(r => ({ ...r, text: texts.get(`${r.fileId}|${r.key}`) ?? '' })) };
  };
  /**
   * The helper's pass (connect/helper.ts): after a sort, and when the person asks. One at a time. What it already asked about in this
   * process is remembered here only (never written), so a sentence the model did not agree on is not asked about after every sort.
   */
  let helperBusy = false;
  const helperAsked = new Set<string>();
  const helperPass = async (limit: number, background: boolean) => {
    if (helperBusy) return { ok: false, looked: 0, offered: 0, failed: 0, left: 0, message: 'The helper is already running.' };
    helperBusy = true;
    // A vault closed after the pass began (its time ran out, the computer slept, the panic code) stops it before the next question.
    const closedAt = guardClosed;
    try {
      const r = await helperRun(root, { limit, background, asked: helperAsked, allowed: () => guardClosed === closedAt });
      // The standing rules the person granted (connect/helper-rule.ts), if any: only after a pass, only while the vault is still open.
      if (r.ok && guardClosed === closedAt) { try { if (approveByRule() > 0) startSweep(); } catch { /* nothing approved; the suggestions wait for the person's tap */ } }
      return r;
    } finally { helperBusy = false; }
  };
  /**
   * What the standing rules may approve: exactly the suggestions the Review page holds on a one-tap card at this moment (the helper's
   * own, never one marked for its own card), read from the page's own queue so every rule of that page has been applied. The rule
   * itself (helper-rule.ts) then checks the grant, its dates, the tag, the guard's mark and that the agreement came after the grant.
   */
  /** How sure a stored agreement is (helper-rule.ts ruleLevel), from the sorter's stored evidence and the neighbouring sentences of the note. */
  const cardLevel = (a: ReturnType<typeof analyzeFile>, sp: SpanView, e: { tag: string; first?: string; single?: true }): number => {
    const body = a.spans.filter(x => x.unit !== 'heading');
    const i = body.findIndex(x => x.key === sp.key);
    const near = i < 0 ? [] : [body[i - 1], body[i + 1]].filter((x): x is SpanView => !!x);
    return ruleLevel({ single: e.single === true, second: e.first !== undefined, runnerUp: sp.tagEvidence ? sp.tagEvidence.second : null, neighbourAgrees: near.some(x => x.tagTop[0] === e.tag) });
  };
  /**
   * The person's own answers to helper cards, as labelled cards for the rule's calibration: read BEFORE the answer is saved (the
   * agreement stops counting once the line is answered), counted after. `tags` is what they chose (null: kept private or an area).
   */
  const helperCardsOf = (lines: Array<{ fileId: string; key: string }>, tags: string[] | null): Array<{ level: number; right: boolean; unsure: boolean }> => {
    try {
      if (!helperOn(root)) return [];
      const agreed = helperAgreement(root);
      const files = new Map(listContext(root).map(f => [f.id, f]));
      const out: Array<{ level: number; right: boolean; unsure: boolean }> = [];
      for (const l of lines) {
        const f = files.get(l.fileId);
        const a = f ? analyzeFile(f, root) : null;
        const sp = a?.byKey.get(l.key);
        const e = sp && !sp.user ? agreed(sp) : null;
        if (a && sp && e) out.push({ level: cardLevel(a, sp, e), right: !!tags && tags.length === 1 && tags[0] === e.tag, unsure: e.unsure === true || (sp.state === 'pending' && sp.areaUnsure) });
      }
      return out;
    } catch { return []; }
  };
  const approveByRule = (): number => {
    const live = helperRuleLive(root);
    if (!listTags(root).some(t => live(t.id))) return 0;
    const agreed = helperAgreement(root);
    const byFile = new Map<string, ReturnType<typeof analyzeFile>>();
    const files = new Map(listContext(root).map(f => [f.id, f]));
    const candidates: RuleCandidate[] = [];
    for (const it of reviewQueueFull(100_000).items) {
      // A card for an unsure filing may sit under either kind of question; the rule holds it to its own record (helper-rule.ts).
      if ((it.kind !== 'tag' && !(it.kind === 'area' && it.suggest?.unsure)) || !it.suggest?.helper || it.suggest.noBulk || it.oneLine || it.also?.length || !live(it.suggest.tag)) continue;
      const f = files.get(it.fileId);
      if (!f) continue;
      if (!byFile.has(f.id)) byFile.set(f.id, analyzeFile(f, root));
      for (const key of [it.key, ...(it.lines ?? []).map(l => l.key)]) {
        const sp = byFile.get(f.id)!.byKey.get(key);
        const e = sp ? agreed(sp) : null;
        // Never a line the hint hold holds (a locked area anywhere in the sorter's record, or no record): the rule
        // stands for the person's tap only where a machine filing could stand, and analyze.ts holds such a line against a rule's approval too.
        if (sp && e && e.tag === it.suggest.tag && !lockedInRecord(sp)) candidates.push({ fileId: f.id, key, tag: e.tag, agreedAt: e.at, single: e.single === true, level: cardLevel(byFile.get(f.id)!, sp, e), unsure: !(e.unsure !== true && it.suggest.unsure !== true && !(sp.state === 'pending' && sp.areaUnsure)) });
      }
    }
    return approveByHelperRule(root, candidates).length;
  };
  /**
   * The lines still waiting for the sorting model: Review said "Nothing waiting. Everything is either sorted or
   * locked." while lines waited to be sorted, a different queue from "waiting for your OK". Every page and endpoint that reports the
   * queue says this count too, that those lines reach no app meanwhile, and what to do when no model can sort them. `count` is null
   * when the vault cannot be read (locked, damaged): the page then says it could not be read, never that nothing waits.
   */
  const unsortedCount = (): number | null => {
    try { return analyzeVault(root).reduce((n, a) => n + a.spans.filter(s => s.unit !== 'heading' && waitLabel(s) === 'waiting to be sorted').length, 0); } catch { return null; }
  };
  /** What happens to unsorted lines next, in one sentence, from one look at the local model server (the import's own wording). */
  const sortAdvice = (m: Awaited<ReturnType<typeof discover>>): string => {
    const every = `Shrugbit checks again every ${SWEEP_MINUTES} minutes`;
    // The sorter runs with the small embedding model alone (src/sentinel/sweep.ts); the language model is for answers and drafts.
    const canSort = !!(m.sortEmbed ?? m.embed) || !!m.notes;
    return !opts.autoSweep ? 'Sort them from the Notes page when you are ready.'
      : !m.reachable ? `The local model server (Ollama) is not running, so they are not sorted yet. Open Ollama; ${every}. Until then no app sees the unsorted sentences.`
        : !canSort ? `No local model is installed, so they are not sorted yet. Install the small sorting model (ollama pull embeddinggemma:300m-qat-q8_0, about 300 MB); ${every}. Until then no app sees the unsorted sentences.`
          : `Sorting starts in a few seconds, on this computer.${m.notes ? '' : ' Answers and drafts need a language model too (ollama pull granite4:tiny-h); sorting does not.'}`;
  };
  const unsortedReport = async (): Promise<{ count: number | null; running: boolean; line: string }> => {
    const count = unsortedCount();
    if (count === null) return { count, running: sorting.running, line: 'Shrugbit could not read your notes just now, so it cannot say how many lines wait to be sorted. Each stays private until it is sorted.' };
    if (!count) return { count, running: sorting.running, line: '' };
    const lines = count === 1 ? '1 line waits' : `${count} lines wait`;
    const head = `${lines} to be sorted by the local model. No app reads ${count === 1 ? 'it' : 'them'} meanwhile: ${count === 1 ? 'it stays' : 'each stays'} private until sorted.`;
    if (sorting.running) return { count, running: true, line: `${head} Sorting is running on this computer now.` };
    // The last pass found a model that is listed but will not load: the list alone would promise that sorting starts soon.
    if (sorting.error && /will not load on this Ollama version/.test(sorting.error)) return { count, running: false, line: `${head} ${sorting.error}` };
    let advice: string;
    // One look at the model server, never long: a hung server must not hold the Review page (2.5 s, as the Start page's look).
    const m = await Promise.race([discover(endpoint()).catch(() => null), new Promise<null>(r => { const t = setTimeout(() => r(null), 2500); t.unref?.(); })]);
    advice = m ? sortAdvice(m) : `The local model server did not answer in time. Check that Ollama is open; Shrugbit checks again every ${SWEEP_MINUTES} minutes.`;
    return { count, running: false, line: `${head} ${count === 1 ? advice.replace('Sort them', 'Sort it') : advice}` };
  };

  /**
   * Every waiting sentence by its suggestion, for one screen after an import: one column per suggested everyday tag, with
   * its count, five of its lines to read first, and every line, for the person to read and tick one by one; then the sentences that stay private by default
   * (a close call into a locked area, or a sensitive first guess), by area, with no approve list at all; then the sentences with no
   * clear suggestion. A line is in a tag's column only if the review queue itself offers that tag as its suggestion (suggestFor), so a
   * ticked line can never be one that sits in or near a locked area.
   */
  /**
   * May one answer given on another note's card also file this copy of the line? Only
   * when the copy shows no sign of a private area, its note shows no lock anywhere, and it occurs once in its note. Used by the one-card
   * answer (/api/review/decide) and by the grid's approve columns alike. Any doubt: no.
   */
  const copyOk = (c: { fileId: string; key: string }): boolean => {
    try {
      const cf = listContext(root).find(x => x.id === c.fileId);
      const ca = cf ? analyzeFile(cf, root) : null;
      const csp = ca?.byKey.get(c.key);
      if (!ca || !csp) return false;
      const tagsById = new Map(listTags(root).map(t => [t.id, t]));
      return !privateSignOf(csp, tagsById) && !noteShowsLock(ca) && ca.spans.filter(s => s.key === c.key && s.unit !== 'heading').length === 1;
    } catch { return false; }
  };
  /**
   * A tap that filed lines under tags also teaches the tag layer those lines (learnFromTap), after the filing is recorded.
   * The lines are judged (learnPlan) BEFORE the filing, because filing changes the record the private-sign test reads.
   * Never a line with a sign of a private area, never a heading, never under a locked-area tag; every line is re-read here, not taken
   * from the page. Nothing here can fail the filing: any doubt or error means no lesson.
   */
  const learnPlan = (lines: ReadonlyArray<{ fileId: string; key: string }>): Array<{ text: string; fileId: string }> => {
    try {
      const tagsById = new Map(listTags(root).map(t => [t.id, t]));
      const files = new Map<string, ReturnType<typeof analyzeFile> | null>();
      const out: Array<{ text: string; fileId: string }> = [];
      for (const l of lines) {
        if (!files.has(l.fileId)) { const f = listContext(root).find(x => x.id === l.fileId); files.set(l.fileId, f ? analyzeFile(f, root) : null); }
        const sp = files.get(l.fileId)?.byKey.get(l.key);
        if (!sp || sp.unit === 'heading' || privateSignOf(sp, tagsById)) continue;
        // The same test as the hint hold (lockedInRecord, one source of truth): no sorter record, or a locked area anywhere in it, teaches nothing; nor does a reader-named locked tag.
        if (lockedInRecord(sp) || (sp.readerTag && lockedTagOf(sp.readerTag.tag, tagsById))) continue;
        out.push({ text: sp.text, fileId: l.fileId });
      }
      return out;
    } catch { return []; }
  };
  const learnFromTaps = (plan: ReadonlyArray<{ text: string; fileId: string }>, tags: readonly string[], suggested: string | undefined): void => {
    try {
      const tagsById = new Map(listTags(root).map(t => [t.id, t]));
      // A tap that names any locked-area tag teaches nothing for the line, the everyday tags in it included.
      if (tags.some(tag => lockedTagOf(tag, tagsById))) return;
      for (const { text, fileId } of plan) for (const tag of tags) {
        learnFromTap(tag, text, root, suggested === undefined ? 'picked' : tag === suggested ? 'accepted' : 'corrected', fileId);
      }
    } catch { /* fail closed for learning: no lesson, and the filing stands */ }
  };
  const reviewGrid = () => {
    const { items } = reviewQueueFull(100_000);
    const sensitiveTags = new Set(listTags(root).filter(t => t.sensitive).map(t => t.id));
    type Col = { id: string; tag: string | null; name: string; approve: boolean; private: boolean; count: number; sample: string[]; lines: Array<{ fileId: string; key: string; title: string; text: string }> };
    const cols = new Map<string, Col>();
    for (const it of items) {
      const lines = [...(it.lines ?? [{ key: it.key, text: it.text }]).map(l => ({ fileId: it.fileId, key: l.key, title: it.title, text: l.text })), ...(it.also ?? []).map(a => ({ fileId: a.fileId, key: a.key, title: a.title, text: it.text }))];
      const first = it.choices[0];
      // A suggestion joins a column to approve at once only on an everyday card: never a close call into a locked area, never a line
      // whose note touches one, never a sensitive tag. The helper's locked-areas switch offers those on their own card only.
      const everyday = !!it.suggest && !it.suggest.noBulk && !it.suggest.reader && !it.oneLine && it.kind !== 'locked' && !it.why && !it.choices.find(c => c.tag === it.suggest!.tag)?.sensitive && !sensitiveTags.has(it.suggest.tag);
      const [id, tag, name, approve, priv] = everyday && it.suggest ? [`s:${it.suggest.tag}`, it.suggest.tag, it.suggest.name, true, false]
        // A close call into a locked area is named as one: its first choice may be an everyday tag (the sorter's next guess).
        : it.kind === 'locked' ? ['p:close-call', null, 'Close calls', false, true]
        : first?.sensitive ? [`p:${first.tag}`, first.tag, first.name, false, true]
          : ['unsure', null, 'No clear suggestion', false, false];
      const col = cols.get(id) ?? { id, tag, name, approve, private: priv, count: 0, sample: [], lines: [] };
      cols.set(id, col);
      col.count += lines.length;
      for (const l of lines) if (col.sample.length < 5 && !col.sample.includes(l.text)) col.sample.push(l.text);
      // The lines themselves (the person's own notes, on their own page) go with a column that can be approved, for the person to read and tick.
      // A card that stands for copies in several notes: each copy, the card's own line included, joins an approve column only when it passes
      // the one-card answer's check for copies (copyOk: no sign, its note shows no lock, once in its note); the others are answered on their own.
      if (approve) col.lines.push(...(it.also?.length ? lines.filter(l => copyOk(l)) : lines));
    }
    const rank = (c: Col) => (c.approve ? 0 : c.private ? 1 : 2);
    return { columns: [...cols.values()].sort((a, b) => rank(a) - rank(b) || b.count - a.count || a.name.localeCompare(b.name)) };
  };

  /**
   * Areas an app is not allowed, with the lines it would read if the person added one (a parent's
   * school and carpool lines sat in Family and home, which the everyday preset leaves out, and the only hint was "13 in areas
   * you did not allow"). For each active connection that reads by area: every everyday area it lacks (never a locked one, never
   * one the person closed for every app), and exactly the lines that adding it would release, computed with the same gate the
   * app's reads use, so the page cannot promise more or less than the app would get. Shown only to the person, on this page.
   */
  const areaOffers = () => {
    const out: Record<string, Array<{ silo: Silo; label: string; count: number; lines: Array<{ fileId: string; key: string; title: string; text: string }> }>> = {};
    const closed = new Set(closedView(root).areas.map(a => a.silo));
    const grants = loadGrants(root).filter(g => grantActive(g) && !stoppedHere(g) && !g.scope.tags && !g.scope.buckets && !g.lane && !g.lanes?.length && (g.mode ?? 'read') === 'read');
    if (!grants.length) return out;
    const vault = analyzeVault(root);
    for (const g of grants) {
      const have = grantSilos(g);
      const offers: (typeof out)[string] = [];
      for (const silo of SILOS) {
        if (SILO_INFO[silo].posture === 'locked' || have.includes(silo) || closed.has(silo)) continue;
        const wider = { ...g, scope: { ...g.scope, silos: [...have, silo] } };
        const lines: (typeof offers)[number]['lines'] = [];
        for (const a of vault) {
          if (fileGate(wider, a.file)) continue;
          for (const sp of a.spans) if (sp.unit !== 'heading' && spanGate(wider, sp) === null && spanGate(g, sp) !== null) lines.push({ fileId: a.file.id, key: sp.key, title: safeTitle(a), text: sp.text.slice(0, 300) });
        }
        if (lines.length) offers.push({ silo, label: SILO_INFO[silo].label, count: lines.length, lines: lines.slice(0, 40) });
      }
      if (offers.length) out[g.id] = offers.sort((x, y) => y.count - x.count);
    }
    return out;
  };
  const chestHitsFor = (text: string) => chestHits(text, root).map(h => h.item);
  const tagsView = () => {
    const tags = listTags(root);
    const taps = tapCounts(root);
    const counts = new Map<string, number>();
    const byLayer = tagLayerWanted(root);
    for (const a of analyzeVault(root)) for (const sp of a.spans) {
      if (sp.state === 'secret' || sp.state === 'quarantined' || sp.state === 'dropped' || sp.unit === 'heading') continue;
      // With the tag layer on, count what it (or you) decided; otherwise the tags the area stands for.
      for (const t of byLayer ? (sp.tags ?? []).flatMap(id => tags.filter(x => x.id === id)) : sp.state === 'shareable' ? tagsOfBucket(sp.bucket, tags) : []) counts.set(t.id, (counts.get(t.id) ?? 0) + 1);
    }
    const apps = loadGrants(root).filter(g => grantActive(g) && !stoppedHere(g)).map(g => ({ id: g.id, vendor: g.vendor, tags: whitelistTags(g.scope, root) }));
    return {
      tags: tags.map(t => ({ id: t.id, name: t.name, description: t.description, sensitive: t.sensitive, inAreas: [...new Set(t.buckets.map(b => b.split('/')[0]))], custom: t.custom, count: counts.get(t.id) ?? 0, ...(taps[t.id] ? { taps: taps[t.id] } : {}), ...(t.custom ? { silo: t.silo, areaConfirmed: t.areaConfirmed === true } : {}) })),
      areas: SILOS.map(a => ({ id: a, label: SILO_INFO[a].label, locked: SILO_INFO[a].posture === 'locked' })),
      strictness: getStrictness(root), secondOpinion: getSecondOpinion(root), zeroQuestion: getZeroQuestion(root), strictFiling: strictFilingView(root), automaticFiling: automaticFilingView(root), apps, review: reviewQueue(1000).length, unsorted: unsortedCount(),
    };
  };
  // One search-index build at a time: the one the person starts ("Understand my notes") and the ones in the background.
  let builds: Promise<unknown> = Promise.resolve();
  let buildQueued = false;
  /** Bring the search index up to the notes in the background. One waiting build covers every change made before it starts. */
  const refreshIndex = (): Promise<unknown> => {
    if (!buildQueued) {
      buildQueued = true;
      builds = builds.then(async () => {
        buildQueued = false;
        try { await buildIndex(root, {}); } catch { /* search keeps working from the last index, and finds anything newer by its words */ }
      });
    }
    return builds;
  };
  /** Whether the search index is missing sentences (a note the rules sorted alone, or a vault filled while Shrugbit was closed). */
  const behind = () => { try { return indexBehind(root) > 0; } catch { return false; } };
  let resortWaiting = false;
  // A note was added while a pass was running: that pass read the notes as they were when it began, and the request
  // for another was thrown away, so the new sentences waited for the periodic check, up to SWEEP_MINUTES. Now one more pass follows.
  let sweepAgain = false;
  const startSweep = (extra: { resortAll?: boolean } = {}) => {
    // A tag changed while a sort was running: sort everything again as soon as this one ends.
    if (sorting.running) { if (extra.resortAll) resortWaiting = true; else sweepAgain = true; return; }
    sweepAgain = false;
    Object.assign(sorting, { running: true, finished: false, error: null, done: 0, total: 0, stage: 'sorting', report: null });
    const epoch = ++sweepEpoch;
    sweep(root, { ...extra, onProgress: p => Object.assign(sorting, { ...p, stage: p.stage ?? 'sorting' }) })
      .then(async r => {
        sweepDoneEpoch = epoch;
        const report = { files: r.files, sorted: r.sorted, tightened: r.changed, keptUser: 0, unchanged: 0, failed: r.failed, ms: r.ms, sweep: r };
        Object.assign(sorting, { report });
        // Rebuild the search index when sorting changed something, or when it is behind the notes anyway (a new note whose
        // sentences the rules sorted alone changes no verdict).
        if (r.changed > 0 || (r.reviewed ?? 0) > 0 || behind()) { Object.assign(sorting, { stage: 'index' }); await refreshIndex(); }
        Object.assign(sorting, { running: false, finished: true });
        if (resortWaiting) { resortWaiting = false; startSweep({ resortAll: true }); }
        else if (sweepAgain) startSweep();
        // Helper (experimental): with its switch on, one bounded pass over what still waits. Off: nothing is called.
        else if (helperOn(root)) void helperPass(25, true).catch(() => undefined);
      })
      // A pass that failed (no model running) is not run again at once: it would fail the same way. The periodic check tries later.
      .catch(e => { sweepAgain = false; Object.assign(sorting, { running: false, finished: false, error: inPlainWords((e as Error).message) }); });
  };
  /**
   * Automatic reward claims, one at a time at random times, only while a wish is switched on and the person's switch is on. A run
   * that finds nothing to claim sends nothing. Never on a page's opening: no site can choose or time the moment.
   */
  let claimTimer: ReturnType<typeof setTimeout> | null = null;
  const planClaim = () => {
    if (claimTimer) return;
    const from = Number(process.env.SHRUGBIT_CLAIM_MIN_MS) > 0 ? Number(process.env.SHRUGBIT_CLAIM_MIN_MS) : 20 * 60_000;
    claimTimer = setTimeout(() => {
      claimTimer = null;
      if (!boardContactAllowed(root) || !autoClaimOn(root)) return;
      void autoClaim(DEMAND_BOARD, root).catch(() => undefined).finally(planClaim);
    }, from + Math.floor(Math.random() * from * 2));
    claimTimer.unref?.();
  };
  let sweepTimer: ReturnType<typeof setTimeout> | null = null;
  // Passages of notes removed while Shrugbit was closed leave the search index at start, with no model.
  try { pruneRemovedNotes(root); } catch { /* locked or unreadable: the background check tries again */ }
  // Periodic sweep: while sentences wait to be sorted, try again every few minutes. A failed try (no
  // model running) only records a message; unsorted sentences stay held back either way.
  if (opts.autoSweep) {
    const check = () => {
      if (sorting.running) return;
      // Unsorted sentences, or uncertain ones the language model has not reviewed yet (at most 50 per sweep).
      try {
        pruneRemovedNotes(root);
        if (analyzeVault(root).some(a => a.spans.some(x => needsModel(x) || needsReview(x))) || needsTags(root)) startSweep();
        else if (behind()) void refreshIndex();
      } catch { /* locked or unreadable: try next time */ }
    };
    const tick = setInterval(check, SWEEP_MINUTES * 60_000);
    tick.unref?.();
    // Once soon after starting too: notes added while Shrugbit was closed are sorted and indexed without waiting for the first tick.
    const first = setTimeout(check, 5000);
    first.unref?.();
  }
  /** With autoSweep on, new or edited notes are sorted a few seconds after the last change. */
  const soon = () => {
    if (!opts.autoSweep) return;
    if (sweepTimer) clearTimeout(sweepTimer);
    sweepTimer = setTimeout(() => { sweepTimer = null; startSweep(); }, 3000);
    sweepTimer.unref?.();
  };
  const allowedHosts = new Set([`localhost:${opts.port}`, `127.0.0.1:${opts.port}`, `[::1]:${opts.port}`]);
  const allowedOrigins = new Set([...allowedHosts].map(h => `http://${h}`));
  // Remote mode: served from a cloud server behind an HTTPS proxy on the same machine. Every page and call then needs a
  // session started with the vault's passphrase (secure/session.ts); the app itself still listens on this machine only.
  const pub = opts.publicUrl ? new URL(opts.publicUrl) : null;
  // On this computer, every page and call needs the browser's key. `shrugbit serve`
  // turns it on; a test or script that builds a server in-process may leave it off.
  const localKey = opts.localAuth && !pub ? ensureLocalKey(root) : null;
  // The browser's own host: the cookie is set there only, so no other port on plain localhost ever sees it.
  // A key without its host is refused outright: Shrugbit does not start rather than hand the cookie to plain localhost.
  const localHost = localKey ? readLocalHost(root) : null;
  if (localKey && !localHost) throw new Error('the browser\'s own host name could not be read; start Shrugbit again');
  const ownHost = localHost ? `${localHost}:${opts.port}` : null;
  // Changing how the vault opens, or turning encryption off, takes what opens it today: a session alone replaced the passphrase, made a new recovery key and could decrypt every file.
  const ownerProof = (body: Record<string, unknown>) => {
    if (!vaultStatus(root).encrypted) return;
    const current = typeof body.current === 'string' ? body.current.slice(0, 500) : '';
    if (!current) throw new HttpError(401, 'Type the current passphrase or the recovery key first.');
    // Counted like every other secret typed inside a session: a copied cookie cannot guess here at network speed.
    const r = sessions.attempt(IN_SESSION, () => unlockForChanges(root, current));
    if (r === 'paused') throw new HttpError(429, 'Too many wrong passphrases. Try again in 15 minutes.');
    if (r !== 'ok') throw new HttpError(401, 'Type the current passphrase or the recovery key first.');
  };
  if (pub && pub.protocol !== 'https:') throw new Error('SHRUGBIT_PUBLIC_URL must be an https address (put a TLS proxy such as Caddy in front)');
  if (pub) { allowedHosts.add(pub.host.toLowerCase()); allowedOrigins.add(pub.origin); }
  if (ownHost) { allowedHosts.add(ownHost); allowedOrigins.add(`http://${ownHost}`); }
  const sessions = new Sessions();
  let selftestRunning = false;
  // Kept beside the vault folder, not inside it: read before the vault is unlocked.
  const devices = pub ? new TrustedDevices(`${path.resolve(root)}.devices.json`) : null;
  const codes = new Codes();
  const mcpResource = pub ? `${pub.origin}/mcp` : '';
  // First run on a rented server (secure/setup.ts): until the vault has a passphrase, the setup page is the only thing
  // served. Closed once set (and never reopened in this process, even if encryption were later turned off).
  const setupHash = pub ? validCodeHash(opts.setupCodeSha256) : null;
  const setupLimiter = new SetupLimiter();
  let setupClosed = !pub || setupDone(root);
  // Who holds the keys (secure/custody.ts): the vault's time open, passkeys, the panic code.
  const custodyOf = () => readCustody(root, !!pub);
  if (pub && !fs.existsSync(custodyFile(root))) { try { saveCustody(root, custodyOf()); } catch { /* it is made at the next change */ } }
  const lease = new KeyLease();
  const guardSessions = new Map<string, GuardCore>();
  /** When the vault was last found closed. A question a Guard's app asked before then is not passed on after the next opening. */
  let guardClosed = 0;
  /** The latest lock seen: another process can lock and open again entirely between two requests here. */
  let lockSeen = lastLock(root);
  const challenges = new Challenges();
  const panicLimiter = new SetupLimiter();
  /** A stop started by a panic request that could not be checked (key settings damaged) is still running. */
  let damagedStop = false;
  /**
   * A setup code: the wrong-code counts are checked BEFORE the code (10 per address, 100 in all, per 15 minutes), so nobody can go on
   * guessing past the pause. Known limit, kept on purpose: a stranger's 100 wrong codes from
   * 10 addresses pause setup for everyone, the owner included, for 15 minutes. Testing the right code first would end that pause but
   * let guessing continue after it, which loosens a protection.
   */
  const setupCodeTry = (typed: string, source: string, wrongWords: string) => {
    if (!setupLimiter.allowed(source)) throw new HttpError(429, 'Too many wrong setup codes. Try again in 15 minutes.');
    if (!setupCodeMatches(typed, setupHash)) { setupLimiter.failed(source); throw new HttpError(401, wrongWords); }
  };
  /**
   * What setup must be able to write beside the vault, written BEFORE the vault is encrypted: the trusted
   * browser entry and the panic code's hash. A device entry or panic hash
   * left behind by a setup that then fails opens nothing (nobody holds that cookie or code); the next try writes new ones.
   */
  /** A new trusted-browser entry after a sign-in, or null if its file cannot be written: the sign-in stands, and the browser keeps the strangers' count. */
  const deviceSafely = (): string | null => { try { return devices!.add(); } catch (e) { console.error(`could not remember this browser: ${(e as Error).message}`); return null; } };
  const prepareSetup = (): { device: string; panic: { code: string; hash: string } } => {
    const panic = newPanicCode();
    try {
      const device = devices!.add();
      saveCustody(root, { ...custodyOf(), panic: panic.hash });
      return { device, panic };
    } catch (e) {
      console.error(`setup could not write beside the vault: ${(e as Error).message}`);
      throw new HttpError(507, 'Shrugbit could not write the small files it keeps beside the vault (the list of trusted browsers and the key settings), so nothing was set up and nothing changed. Check that the disk has space and the folder can be written, then try again with the same code.');
    }
  };
  const opened = () => {
    // No Guard session while this opening happened: what an app asked while the vault was still closed is not passed on either. A
    // question of this very millisecond was asked as it opened, not before (the reply to the unlock can be followed at once).
    if (!guardSessions.size) guardClosed = Math.max(guardClosed, Date.now() - 1);
    return lease.start(custodyOf().leaseHours);
  };
  /** Closes the vault: every session ends, and on the server kit (SHRUGBIT_HARD_LOCK) the process too, so what it read leaves memory with it. */
  const closeVault = (why: string, opts: { end?: boolean } = {}) => {
    try { appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: `vault closed: ${why}`, ids: [], bytes: 0, outcome: 'ok' }, root); } catch { /* the log is sealed with the vault */ }
    const vs = vaultStatus(root);
    if (vs.encrypted && vs.unlocked) lock(root);
    guardSessions.clear();
    guardClosed = Date.now();
    sessions.clear();
    lease.clear();
    // A previewed import holds the person's whole export in memory, and its token would still save it after the next unlock:
    // closing the vault clears it, with the card's counts.
    pendingImport = null;
    lastImportCard = null;
    // SHRUGBIT_HARD_LOCK is set by what starts it again: Docker on a server, the menu-bar app on a Mac.
    if (opts.end !== false && process.env.SHRUGBIT_HARD_LOCK === '1') setTimeout(() => process.kill(process.pid, 'SIGTERM'), 250).unref?.();
  };
  // Closes on lock or sleep unless the person said otherwise: by default once a fingerprint can open it again in a second.
  const closesOnSleep = () => { const c = custodyOf(); return c.closeOnSleep ?? !!c.enclaves?.length; };
  const leaseTick = Number(process.env.SHRUGBIT_LEASE_TICK_MS) > 0 ? Number(process.env.SHRUGBIT_LEASE_TICK_MS) : 15_000;
  let lastTick = Date.now();
  const leaseTimer = setInterval(() => {
    // A computer asleep runs no timers, so a long gap between ticks means it slept. Started from a terminal, this is how it knows.
    const now = Date.now();
    const slept = now - lastTick > (Number(process.env.SHRUGBIT_SLEEP_GAP_MS) > 0 ? Number(process.env.SHRUGBIT_SLEEP_GAP_MS) : Math.max(90_000, leaseTick * 4));
    lastTick = now;
    if (lease.due()) closeVault('its time ran out');
    else if (slept && !pub && closesOnSleep()) closeVault('this computer slept');
  }, leaseTick);
  leaseTimer.unref?.();
  // The menu-bar app sends this the moment the screen locks or the Mac goes to sleep.
  if (!pub && process.env.SHRUGBIT_CLOSE_SIGNAL === '1') process.on('SIGUSR2', () => { if (closesOnSleep()) closeVault('this Mac locked or slept'); });
  let touchIdBusy = false;
  /** The count of passphrases typed inside a session, apart from the sign-in counts. */
  const IN_SESSION = 'typed in a session';
  /** The passphrase, typed then and there, for anything that widens who can open the vault or for how long. */
  const needPassphrase = (body: Record<string, unknown>) => {
    const secret = str(body.secret, 'passphrase', 500);
    // Guesses through a session are counted as sign-in guesses are: after 10 wrong in 15 minutes, paused. A borrowed phone or a copied cookie cannot try passphrases at network speed. The pause holds even for the right one.
    const r = sessions.attempt(IN_SESSION, () => unlockForChanges(root, secret));
    if (r === 'paused') throw new HttpError(429, 'Too many wrong passphrases. Try again in 15 minutes.');
    if (r !== 'ok') throw new HttpError(401, `That passphrase does not open this vault.${(m => m ? ` ${m}` : '')(earlierVaultNote(root, true))}`);
  };
  /** For what only the person may do: a finger on a Mac with Touch ID on, the passphrase on a server. */
  /** `guard` (the Guard page's loosening routes): where no Touch ID is on, an encrypted vault, or one whose status cannot be read, takes the passphrase. */
  const needYou = async (body: Record<string, unknown>, refused: string, guard = false) => {
    if (guard && custodyOf().salt === '') throw new HttpError(503, 'Shrugbit cannot read its key settings (the file beside the vault is damaged), so nothing was changed. Restore that file from a backup or remove it, then try again.');
    if (pub) { needPassphrase(body); return; }
    const custody = custodyOf();
    // A key-settings file that cannot be read must not read as "Touch ID is off".
    if (custody.salt === '') throw new HttpError(503, 'Shrugbit cannot read its key settings (the file beside the vault is damaged), so nothing was shown or changed. Restore that file from a backup or remove it, then try again.');
    const recs = custody.enclaves ?? [];
    if (!recs.length) {
      let plain = false;
      try { plain = !vaultStatus(root).encrypted; } catch { plain = false; }
      if (guard && !plain) needPassphrase(body);
      return;
    }
    if (touchIdBusy) throw new HttpError(409, 'Touch ID is already asking. Answer it first.');
    touchIdBusy = true;
    try { (await touchIdDerive(recs[0].blob, recs[0].peer)).fill(0); }
    catch { throw new HttpError(401, refused); }
    finally { touchIdBusy = false; }
  };
  /** Stricter than needYou: where Touch ID is off, needYou asks for nothing (the open session is the person), but adding a way to approve from the internet takes the passphrase. */
  const needFingerOrPassphrase = async (body: Record<string, unknown>) => {
    if (custodyOf().enclaves?.length) { await needYou(body, 'Touch ID was not confirmed, so nothing changed.'); return; }
    if (custodyOf().salt === '') throw new HttpError(503, 'Shrugbit cannot read its key settings (the file beside the vault is damaged), so nothing was changed. Restore that file from a backup or remove it, then try again.');
    needPassphrase(body);
  };
  const wa = <T>(fn: () => T): T => { try { return fn(); } catch (e) { if (e instanceof WebAuthnError) throw new HttpError(400, e.message); throw e; } };
  const registrations = new RegistrationLimit(HOSTED_REGISTRATIONS);
  // Phone mode (src/phone): this Shrugbit on the person's own Mac, reached from their phone through Tailscale Funnel. Never on a
  // hosted vault, which is on the internet already; and only when the caller made one (`shrugbit serve` does, tests may).
  const phone = pub ? null : opts.phone ?? null;
  const phoneCall = async <T>(fn: (p: PhoneMode) => T | Promise<T>): Promise<T> => {
    if (!phone) throw new HttpError(409, pub ? 'Phone access is for Shrugbit on your own Mac; this vault runs on a server.' : 'Phone access is not available in this Shrugbit.');
    try { return await fn(phone); } catch (e) { if (e instanceof PhoneError) throw new HttpError(e.status, e.message); throw e; }
  };
  const oauthJson = (res: http.ServerResponse, status: number, body: unknown) => json(res, status, body);
  const oauthFail = (res: http.ServerResponse, e: unknown) => {
    if (e instanceof OAuthError) return json(res, e.status, { error: e.code, error_description: e.message });
    throw e;
  };
  /** Checks an authorization request; throws a message to show the person (never redirects to an address it could not check). */
  const checkAuthorize = (q: Record<string, string>) => checkAuthorizeRequest(q, root, mcpResource);

  function headers(nonce?: string, formOrigins: string[] = []): Record<string, string> {
    // Extra form targets are only ever the verified callback origins of Verify requests you are looking at.
    const extra = formOrigins.filter(o => /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i.test(o)).join(' ');
    return {
      'Content-Security-Policy': `default-src 'none'; script-src ${nonce ? `'nonce-${nonce}'` : "'none'"}; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'${extra ? ` ${extra}` : ''}; frame-ancestors 'none'; base-uri 'none'`,
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      // No other site's window can hold a reference to these pages, embed their resources, or ask for camera, microphone,
      // location, payment or devices through them.
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=()',
      ...(pub ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    };
  }
  const html = (res: http.ServerResponse, render: (nonce: string) => string, status = 200, formOrigins: string[] = []) => {
    const nonce = randomBytes(16).toString('base64');
    // Render first: a page that throws must become an error, not an empty 200.
    // The workspace this process serves, on every page and in the browser tab's title, so the wrong window is hard to miss.
    const ws = activeWorkspace();
    const badge = ws && !practice ? `<div class="ws" style="--ws:${ws.color}"><span class="ws-dot"></span>Workspace: <b>${esc(ws.name)}</b></div>` : '';
    const main = process.env.SHRUGBIT_MAIN_URL && /^http:\/\/(?:localhost|127\.0\.0\.1|[0-9a-f]{32}\.localhost):\d{2,5}$/.test(process.env.SHRUGBIT_MAIN_URL) ? process.env.SHRUGBIT_MAIN_URL : null;
    const practiceBar = practice ? `<div class="practice-bar" role="note"><b>Practice vault.</b> <details class="explain fold"><summary class="basic">Simulated</summary>Everything here is simulated, for trying Shrugbit; nothing here is yours or joins your notes.</details>${main ? ` <a href="${esc(main)}">Leave</a>` : ''}</div>` : '';
    // On a server, a page served to someone with no session (sign-in, panic, setup, an error before sign-in) says nothing about the
    // vault: no status line (which apps read it today, what waits) and no seal.
    const stranger = !!pub && !sessions.valid(cookieOf(res.req));
    // Drawn as the place it runs: a hosted Shrugbit's pages never say "this Mac" (src/ui/where.ts).
    let body = renderingFor(pub ? 'server' : 'mac', () => render(nonce)).replace(STATUS_SLOT, ((strip) => strip ? `<div class="topstrip">${strip}</div>` : '')(stranger ? practiceBar : practiceBar + badge + statusLine(root)));
    if (body.includes(SEAL_SLOT)) body = body.replace(SEAL_SLOT, stranger ? '' : sealBlockFor(root));
    // A vault on a rented server is not "on this Mac".
    if (pub) body = body.replace(BRAND_LINE, 'Your private vault, on your server');
    if (ws && !stranger) body = body.replace('<title>Shrugbit ', () => `<title>${esc(ws.name)} · Shrugbit `); // a function: "$&", "$`" or "$$" in a name stay as typed
    // The mark beside each part in the simple view's navigation, from the vault's own records; a stranger gets none.
    if (body.includes('<!--shrugbit:dot:')) { const marks = stranger ? {} : partMarks(root); body = body.replace(DOT_SLOTS, (_m, p: string) => marks[p as Part] ?? ''); }
    // How the person chose to see the pages (src/ui/display.ts): the simple view, or with "Advanced features". A display choice
    // only: the same page is sent either way, and nothing that is shared, checked, logged or refused reads it. A stranger, a
    // locked vault or a choice that cannot be read gets the simple view.
    body = withAdvanced(body, !stranger && advancedOn(root));
    // The theme this browser chose (a cookie holding exactly light or dark; src/ui/layout.ts): a mark on the root, a constant per
    // choice. Anything else, or no cookie, leaves the page to follow the computer's own setting.
    body = withTheme(body, themeFromCookie(res.req?.headers.cookie));
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers(nonce, formOrigins) });
    res.end(body);
  };
  /**
   * The marks of the simple view's navigation: for each part, whether anything there waits for the person (a triangle), nothing
   * waits (a full dot), or there is nothing there yet (a ring). Each is read from the same records its own page reads. A record
   * that cannot be read (a locked vault, a damaged file) gives a ring and the words "could not be read", never a guess that all is well.
   */
  function partMarks(r: string | undefined): Partial<Record<Part, string>> {
    const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
    // A locked vault: several of these readers come back empty rather than failing, so none is asked.
    const shut = (() => { try { return !vaultStatus(r ?? root).unlocked; } catch { return true; } })();
    const mark = (read: () => ['ok' | 'wait' | 'none', string]): string => {
      if (shut) return partDot('none', 'could not be read');
      try { const [state, words] = read(); return partDot(state, words); } catch { return partDot('none', 'could not be read'); }
    };
    return {
      notes: mark(() => { const n = listNames(paths.context).names.length; return n ? ['ok', many(n, 'note', 'notes')] : ['none', 'no notes yet']; }),
      guard: mark(() => {
        const g = guardWaiting(r, pub ? {} : appConfigs());
        const held = g.waiting + guessingServers(r).length + new Set(probeHolds(r).map(h => h.grant)).size;
        return held ? ['wait', `${held} waiting for you`] : g.protecting ? ['ok', `protecting ${many(g.protecting, 'app', 'apps')}, nothing waits for you`] : ['none', 'not protecting an app yet'];
      }),
      chest: mark(() => { const n = listChest(r).length; return n ? ['ok', `${many(n, 'thing', 'things')} locked in`] : ['none', 'nothing in it yet']; }),
      proofs: mark(() => { const n = waitingCount(r); return n ? ['wait', `${many(n, 'question waits', 'questions wait')} for you`] : ['ok', 'nothing waits for you']; }),
      market: mark(() => { const n = listWishes(r).length; return n ? ['ok', many(n, 'wish', 'wishes')] : ['none', 'no wishes yet']; }),
      apps: mark(() => {
        const asks = openAsks(r).length;
        const n = loadGrants(r).filter(g => grantActive(g) && !stoppedHere(g)).length;
        return asks ? ['wait', `${many(asks, 'app asks', 'apps ask')} for more`] : n ? ['ok', `${many(n, 'app', 'apps')} connected`] : ['none', 'no app connected yet'];
      }),
    };
  }
  /** What each app wanted and got, from the access log. */
  const appetiteNow = (r: string | undefined) => appetiteFrom(accessSince(r, Date.now() - APPETITE_DAYS * 86_400_000));
  /**
   * One true line on every page: what left this device today, from the access log. Reads by apps (search, fetch, context,
   * answers) and exports count, and so do proofs, messages to the demand board and sends to the person's own server (standby,
   * backups); a locked or unreadable log shows nothing rather than a guess.
   */
  function statusLine(r: string | undefined): string {
    // A vault written under the program's earlier name cannot be opened by this version: said first, on every page, in plain words.
    const earlier = r ? earlierVaultNote(r) : '';
    // Background standby sends that keep failing: said on every page, with the age of the last good copy.
    let sb: string | null = null;
    try { sb = r ? standbySendTrouble(r) : null; } catch { sb = 'Standby: whether sends to your standby server work could not be checked. See: shrugbit standby list'; }
    // Said here and not to whoever posts to /panic, who may be a stranger.
    let keyFile = '';
    try { if (r && custodyOf().damaged) keyFile = 'The key settings file beside the vault is damaged, so a panic code cannot be checked: any try at one pauses every app and closes the vault. Restore that file from a backup or remove it, then sign in with your passphrase.'; } catch { /* nothing to say */ }
    return (keyFile ? `<div class="status"><span class="dot held"></span><span>${esc(keyFile)}</span></div>` : '') + (earlier ? `<div class="status"><span class="dot"></span><span>${esc(earlier)}</span></div>` : '') + (sb ? `<div class="status standby-trouble"><span class="dot held"></span><span>${esc(sb)}</span></div>` : '') + statusLineBody(r);
  }
  function statusLineBody(r: string | undefined): string {
    // Questions from shops and apps wait on the Proofs page; every page says so, so a person who is elsewhere sees them.
    let ask = '';
    try { const n = openAsks(r).length; if (n) ask += `<a class="waiting" href="/share#asks">${n} ${n === 1 ? 'app asks' : 'apps ask'} for more</a>`; } catch { /* locked or unreadable: say nothing */ }
    // An app held for guessing short numbers (src/guard/guesses.ts): said on every page, since it stops that app's calls until the person resets it.
    try { const n = guessingServers(r).length; if (n) ask += `<a class="waiting" href="/guard">${n === 1 ? '1 app looks' : `${n} apps look`} like ${n === 1 ? 'it is' : 'they are'} guessing</a>`; } catch { /* locked or unreadable: say nothing */ }
    // An app held for asking the same question with many different numbers (src/connect/probe.ts).
    try { const n = new Set(probeHolds(r).map(h => h.grant)).size; if (n) ask += `<a class="waiting" href="/guard#probing">${n === 1 ? '1 app was' : `${n} apps were`} held for trying many numbers in one question</a>`; } catch { /* locked or unreadable: say nothing */ }
    try { const n = waitingCount(r); if (n) ask += `<a class="waiting" href="/verify">${n} ${n === 1 ? 'question waits' : 'questions wait'} for you</a>`; } catch { /* locked or unreadable: say nothing */ }
    try {
      const start = new Date(); start.setHours(0, 0, 0, 0); // the person's own day, not UTC's
      const entries = accessSince(r, start.getTime());
      const reads = entries.filter(e => e.outcome === 'ok' && /^(search|fetch|get_context|resources\/read|caretaker_list_unsorted|ask|export)/.test(e.action));
      // Held back and stopped, counted by the seal's own rule, so the line and Start's seal never give two numbers (F3).
      const { held, stopped } = sealCountsToday(r);
      // Proofs left this device too (a yes and a private name each), to the shop or app that asked. A wallet that cannot be read stops the
      // whole line (the catch below): no claim is better than a false "nothing".
      const proofs = proofsSince(r, start.getTime());
      // What went to the demand board (and reward codes handed out) left too: until 2026-10-28 this line did not count them.
      const demand = demandSentSince(r, start.getTime());
      // What went to the person's own server (a standby copy, its sealed key, a list of ended connections, a sealed backup) left
      // too: until 2026-11-22 this line said "Nothing has left this device today." right after a standby push.
      const own = ownServerWords(ownServerSince(r, start.getTime()));
      if (reads.length === 0 && held === 0 && stopped === 0 && proofs.length === 0 && demand.board === 0 && demand.codes === 0 && !own) return `<div class="status"><span class="dot"></span><span>Nothing has left this device today.</span><a href="/ledger">Ledger</a>${ask}</div>`;
      const names = (xs: string[], other: string) => { const u = [...new Set(xs)]; return u.length <= 2 ? u.map(a => esc(a)).join(' and ') : `${esc(u[0])} and ${u.length - 1} other ${other}`; };
      const last = reads[0];
      const ago = last ? Math.max(0, Math.round((Date.now() - new Date(last.ts).getTime()) / 60000)) : 0;
      const parts = [
        ...(reads.length ? [`${reads.length} ${reads.length === 1 ? 'read' : 'reads'} by ${names(reads.map(e => e.vendor), 'apps')}`] : []),
        ...(proofs.length ? [`${proofs.length} ${proofs.length === 1 ? 'proof' : 'proofs'} to ${names(proofs, 'askers')}`] : []),
        ...(demand.board ? [`${demand.board} ${demand.board === 1 ? 'message' : 'messages'} to the demand board`] : []),
        ...(demand.codes ? [`${demand.codes} reward ${demand.codes === 1 ? 'code' : 'codes'} shown for checkout`] : []),
        ...(own ? [esc(own)] : []),
        ...(held ? [`${held} held back`] : []),
        ...(stopped ? [`${stopped} stopped at the gate`] : []),
      ];
      return `<div class="status"><span class="dot${held || stopped ? ' held' : ' busy'}"></span><span>Today: ${parts.join(', ')}${last ? ` · last read ${ago < 1 ? 'just now' : ago < 60 ? `${ago} min ago` : `${Math.round(ago / 60)} h ago`}` : ''}.</span><a href="/ledger">Ledger</a>${ask}</div>`;
    } catch {
      return '';
    }
  }
  /**
   * Today's three counts for the seal, from the person's own day, the same records the status line and the weekly receipt read:
   * reads by apps; things held (refused reads and sends held for a new address); secrets stopped (Guard's stops of a password or an
   * Iron Chest item, and chest blocks). A record that cannot be read counts as nothing: the seal never claims more than it knows.
   */
  function sealCountsToday(r: string | undefined): SealCounts {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const since = start.getTime();
    let reads = 0; let held = 0; let stopped = 0;
    try {
      const today = accessSince(r, since);
      reads = today.filter(e => e.outcome === 'ok' && /^(search|fetch|get_context|resources\/read|caretaker_list_unsorted|ask|export)/.test(e.action)).length;
      // One rule for the seal and the status line (they counted from different sources, 2 against 1).
      // Stopped: Guard's stops of a password or an Iron Chest item (and, below, the Iron Chest's own blocks). Held back: every
      // other refusal today, Guard's included, except Guard's "held: N new destination" lines, which are the holds counted below
      // from the holds list (a hold is written to both; counted once).
      const stop = (e: { surface?: string; detail?: string }) => e.surface === 'guard' && /^would send (?:a password|an Iron Chest item)/.test(e.detail ?? '');
      const holdLine = (e: { surface?: string; detail?: string }) => e.surface === 'guard' && /^held: \d+ new destination/.test(e.detail ?? '');
      held = today.filter(e => e.outcome === 'denied' && !stop(e) && !holdLine(e)).length;
      stopped = today.filter(e => e.outcome === 'denied' && stop(e)).length;
    } catch { /* unreadable: nothing is claimed */ }
    try { held += listHolds(r, HOLDS_KEEP).filter(h => new Date(h.at).getTime() >= since).length; } catch { /* nothing claimed */ }
    try { stopped += readChain(sentinelPaths(r).egress).entries.filter(e => e.type === 'chest-block' && new Date(e.ts).getTime() >= since).length; } catch { /* nothing claimed */ }
    return { reads, held, stopped };
  }
  const sealBlockFor = (r: string | undefined) => sealBlock(sealCountsToday(r));
  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers() });
    res.end(JSON.stringify(body));
  };
  const redirect = (res: http.ServerResponse, to: string) => { res.writeHead(303, { Location: to, ...headers() }); res.end(); };

  /**
   * Titles for the notes named in some access-log lines, exactly as /me shows them (a title holding a secret reads "Untitled
   * note"). An app's id for a note is per connection, so it is worked out per connection; an id with no current note gets no
   * title. Used by the Apps page's log and Start's live strip, so both say the same thing.
   */
  const noteTitlesFor = (entries: AccessEntry[], files = listContext(root)): Record<string, string> => {
    const noteTitles: Record<string, string> = {};
    try {
      const wanted = new Set(entries.flatMap(a => a.ids));
      if (wanted.size) {
        const grantsNow = loadGrants(root);
        const usedBy = new Set(entries.filter(a => a.grantId && a.ids.some(i => i.startsWith('n_'))).map(a => a.grantId));
        for (const a of analyzeVault(root, files)) {
          const t = safeTitle(a);
          if (wanted.has(a.file.id)) noteTitles[a.file.id] = t;
          for (const g of grantsNow) if (usedBy.has(g.id)) { const pid = publicId(g, a.file.id, root); if (wanted.has(pid)) noteTitles[pid] = t; }
          // Reads made on the standby copy while the Mac was off (AUD21-14): their note ids are made from the standby connection's
          // own id (src/standby/pack.ts), which is no Mac connection, so without this they were described as removed notes.
          for (const sid of usedBy) if (typeof sid === 'string' && sid.startsWith('sb_')) { const pid = publicId({ id: sid }, a.file.id, root); if (wanted.has(pid)) noteTitles[pid] = t; }
        }
      }
    } catch { /* no titles: the page names the notes as removed rather than guessing */ }
    return noteTitles;
  };

  // Undo with toasts (Q8, src/ui/toast.ts): the state before a change, and a one-time ticket for the exact way back through the same routes.
  const undo = makeUndo({
    api: (r, b) => api(r, b),
    note: (id) => { const f = listContext(root).find(x => x.id === id); return f ? { share: f.share, kind: f.kind } : null; },
    decisions: () => ({ ...loadState(root).state.user }) as unknown as Record<string, Record<string, unknown> | null>,
    copiesOf: (fileId, key) => reviewQueueFull(100_000).items.find(x => x.fileId === fileId && x.key === key)?.also?.map(c => ({ fileId: c.fileId, key: c.key })) ?? [],
    putDecisions: (items) => { try { safe(() => recordAnswers(root, items as Parameters<typeof recordUserMany>[1], { refuse: 'all' })); } finally { pruneLessons(root); } startSweep(); },
    fail: (status, message) => new HttpError(status, message),
  });

  /**
   * The routes that can take away what a taught line stood on (its note, its sharing level or area, the line,
   * the person's decision on it). After each, every lesson whose source no longer stands is dropped (context/lessons.ts), whatever the
   * route answered.
   */
  const LESSON_ROUTES = new Set(['/api/span/set', '/api/review/decide', '/api/review/decide-batch', '/api/review/keep-note-private', '/api/review/file-phones', '/api/me/share', '/api/me/silo', '/api/me/trash', '/api/tidy/trash', '/api/helper/rule-undo', '/api/import/confirm-undo', '/api/import/confirm-area', '/api/tags/create', '/api/demo/load', '/api/demo/reset']);
  async function api(route: string, body: Record<string, unknown>, sid: string | null = null): Promise<unknown> {
    try { return await apiRoute(route, body, sid); } finally { if (LESSON_ROUTES.has(route)) pruneLessons(root); }
  }

  async function apiRoute(route: string, body: Record<string, unknown>, sid: string | null = null): Promise<unknown> {
    if (REPROOF_ROUTES.has(route)) await needYou(body, GUARD_REPROOF_ROUTES.has(route) ? 'Touch ID did not confirm it, so nothing changed.' : route === '/api/backup' ? 'Touch ID did not confirm it, so no backup was made.' : route === '/api/chest/reveal' ? 'Touch ID did not confirm it, so the value stays hidden.' : route === '/api/wishlist/share' ? 'Touch ID did not confirm it, so the wish was not changed and nothing was sent.' : route === '/api/helper/rule' ? 'Touch ID did not confirm it, so the standing rule was not changed.' : 'Touch ID did not confirm it, so no app was connected.', GUARD_REPROOF_ROUTES.has(route));
    // A vault that is not encrypted has no passphrase to ask for, and its files are open to any program of this account anyway: there
    // only Touch ID, where it is on. An encrypted vault: Touch ID where it is on, otherwise the passphrase. A status that cannot be read asks.
    switch (route) {
      // Start's live strip (src/ui/live-strip.ts): the newest app lines of the access log, in the Apps page's words. An owner
      // route like every /api call here (browser key or session, own Origin, refused while locked). "v" is the log file's size
      // and time: unchanged, the answer is only {same: true}, so asking twice a second costs one look at the file.
      case '/api/live/apps': {
        let v = 'none';
        try { const st = fs.statSync(ensureHome(root).accessLog); v = `${st.size}:${st.mtimeMs}`; } catch { v = 'none'; }
        if (typeof body.v === 'string' && body.v === v) return { same: true };
        const lines = readAccess(root, 200);
        const recent = appEntries(lines);
        const titles = noteTitlesFor(recent);
        return { v, events: liveEvents(lines, id => (Object.prototype.hasOwnProperty.call(titles, id) ? titles[id]! : null)) };
      }
      case '/api/vault/unlock': {
        const secret = str(body.secret, 'passphrase or recovery key', 500).trim();
        if (!secret) throw new HttpError(400, 'Type your passphrase or recovery key.');
        // Unlocking with a passphrase or recovery key also allows changing the unlock methods this session.
        // Counted: before, a copied cookie could guess here without limit. Touch ID, the Keychain and a
        // passkey open it without this count, and on a server signing in again opens it, so the owner is never shut out by it.
        const tried = sessions.attempt(IN_SESSION, () => unlockForChanges(root, secret));
        if (tried === 'paused') throw new HttpError(429, 'Too many wrong passphrases. Try again in 15 minutes.');
        if (tried !== 'ok') throw new HttpError(401, `That passphrase or recovery key does not unlock this vault.${(m => m ? ` ${m}` : '')(earlierVaultNote(root, true))}`);
        opened();
        return { ok: true };
      }
      case '/api/vault/unlock-keychain':
        if (!unlockWithKeychain(root)) throw new HttpError(401, 'This Mac\'s Keychain could not unlock Shrugbit. Use your passphrase or recovery key.');
        return { ok: true };
      case '/api/vault/lock':
        closeVault('you closed it');
        return process.env.SHRUGBIT_HARD_LOCK === '1' ? { ok: true, restarting: true } : { ok: true };
      // Guard for a vault that does not open by itself (guard/via-vault.ts): the checks run here, where the key is. Gone when the vault closes.
      case '/api/guard/open': {
        if (pub) throw new HttpError(400, 'Guard runs on your own computer.');
        const id = randomBytes(18).toString('base64url');
        while (guardSessions.size >= 64) guardSessions.delete(guardSessions.keys().next().value as string);
        const allowAreas = Array.isArray(body.allowAreas) ? body.allowAreas.filter((a): a is Silo => isSilo(a)) : undefined;
        guardSessions.set(id, new GuardCore({ root, name: str(body.name, 'name', 200), allowMedia: body.allowMedia === true, allowAreas, trustDestinations: body.trustDestinations === true, allowSecretsOut: body.allowSecretsOut === true, maxAnswerKb: typeof body.maxAnswerKb === 'number' ? body.maxAnswerKb : undefined, noAsk: body.noAsk === true }));
        return { session: id };
      }
      case '/api/guard/msg': {
        // Asked by the AI app before the vault was last found closed (Guard was still preparing it): not passed on now.
        if (body.op === 'fromClient' && typeof body.askedAt === 'number' && body.askedAt <= guardClosed) return { out: null, lapsed: true };
        const core = guardSessions.get(str(body.session, 'session', 64));
        if (!core) throw new HttpError(404, 'no such Guard session');
        const m = body.msg as never;
        switch (body.op) {
          case 'fromClient': return { out: core.fromClient(m) };
          case 'fromServer': return { out: core.fromServer(m, Number(body.size) || 0) };
          case 'screenLog': return { out: core.screenLog(str(body.line, 'line', 4000)) ?? { none: true } };
          case 'overdue': return { out: core.overdue() };
          // An answer too large or not readable: the session that knows the question answers for it.
          case 'unreadable': return { out: core.unreadable(body.id as never) };
          case 'recheck': return { out: core.asking() ? core.recheck() : {} };
          case 'serverGone': return { out: core.serverGone() };
          default: throw new HttpError(400, 'unknown Guard step');
        }
      }
      case '/api/vault/unlock-touchid': {
        if (pub) throw new HttpError(400, 'A server has no fingerprint sensor. Use your passphrase or a passkey.');
        if (touchIdBusy) throw new HttpError(409, 'Touch ID is already asking. Answer it first.');
        const recs = custodyOf().enclaves ?? [];
        const vid = vaultStatus(root).id;
        if (!recs.length || !vid) throw new HttpError(400, 'Touch ID is not on for this vault.');
        touchIdBusy = true;
        try {
          for (const rec of recs) {
            let shared: Buffer;
            try { shared = await touchIdDerive(rec.blob, rec.peer); } catch { continue; }
            const kek = kekFrom(shared, vid);
            shared.fill(0);
            const ok = unlockWithPasskey(root, enclaveCred(rec.id), kek);
            kek.fill(0);
            if (ok) { opened(); return { ok: true }; }
          }
        } finally { touchIdBusy = false; }
        throw new HttpError(401, 'Touch ID did not open it. Use your passphrase or recovery key.');
      }
      case '/api/touchid/add': {
        if (pub) throw new HttpError(400, 'A server has no fingerprint sensor. Use a passkey.');
        if (touchIdBusy) throw new HttpError(409, 'Touch ID is already asking. Answer it first.');
        needPassphrase(body);
        const vid = vaultStatus(root).id;
        if (!vid) throw new HttpError(400, 'This vault is not encrypted yet.');
        const c = custodyOf();
        touchIdBusy = true;
        try {
          let made: Awaited<ReturnType<typeof touchIdEnroll>>;
          try { made = await touchIdEnroll(); } catch { throw new HttpError(400, 'This Mac could not make a key in its security chip.'); }
          const { peer, shared } = newPeer(made.publicKey);
          const kek = kekFrom(shared, vid);
          shared.fill(0);
          // Used once before it counts: a finger that cannot answer is found out now, not on the day it is needed.
          let proof: Buffer;
          try { proof = await touchIdDerive(made.blob, peer); } catch { kek.fill(0); throw new HttpError(401, 'Touch ID was not confirmed, so nothing changed.'); }
          const check = kekFrom(proof, vid);
          proof.fill(0);
          if (!timingSafeEqual(check, kek)) { kek.fill(0); throw new HttpError(500, 'The chip gave a different answer, so nothing changed.'); }
          const id = enclaveId(made.publicKey);
          try { safe(() => addPasskeyWrap(root, enclaveCred(id), kek)); } finally { kek.fill(0); }
          for (const old of c.enclaves ?? []) safe(() => removePasskeyWrap(root, enclaveCred(old.id)));
          saveCustody(root, { ...c, enclaves: [{ id, blob: made.blob, peer, guard: made.guard, created: new Date().toISOString() }] });
          appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'Touch ID turned on', ids: [], bytes: 0, outcome: 'ok' }, root);
          // Silent opening goes with it unless the person kept it: with the key
          // also in the Keychain, any Shrugbit process opened the vault with no finger, so the fingerprint protected less than it said.
          // The passphrase was typed just now, so a way in other than the Keychain exists. Turning Touch ID on stands even if this fails.
          let silentOff = false;
          if (body.keepSilent !== true && vaultStatus(root).methods.includes('keychain')) {
            try {
              removeKeychainUnlock(root);
              silentOff = true;
              appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'silent opening turned off', ids: [], bytes: 0, outcome: 'ok' }, root);
            } catch { /* the answer says it is still on */ }
          }
          return { ok: true, guard: made.guard, silentOff, silentStillOn: vaultStatus(root).methods.includes('keychain') };
        } finally { touchIdBusy = false; }
      }
      case '/api/touchid/remove': {
        needPassphrase(body);
        const c = custodyOf();
        for (const old of c.enclaves ?? []) safe(() => removePasskeyWrap(root, enclaveCred(old.id)));
        saveCustody(root, { ...c, enclaves: [] });
        appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'Touch ID turned off', ids: [], bytes: 0, outcome: 'ok' }, root);
        return { ok: true };
      }
      case '/api/custody/close-on-sleep': {
        const on = body.on === true;
        // A damaged key-settings file is never written over: it already reads as "close on sleep, shortest time".
        if (custodyOf().damaged) throw new HttpError(503, 'Shrugbit cannot read its key settings (the file beside the vault is damaged), so nothing was changed. Until it is restored the vault already closes when this computer sleeps and after the shortest time. Restore that file from a backup or remove it, then try again.');
        // Staying open longer takes the passphrase; closing sooner does not.
        if (!on) needPassphrase(body);
        saveCustody(root, { ...custodyOf(), closeOnSleep: on });
        return { ok: true, on };
      }
      case '/api/vault/keychain-off': {
        needPassphrase(body);
        safe(() => removeKeychainUnlock(root));
        appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'silent opening turned off', ids: [], bytes: 0, outcome: 'ok' }, root);
        return { ok: true };
      }
      case '/api/custody/lease': {
        const hours = body.hours === null ? null : Number(body.hours);
        if (!LEASE_CHOICES.includes(hours)) throw new HttpError(400, 'choose one of the times on the page');
        needPassphrase(body);
        saveCustody(root, { ...custodyOf(), leaseHours: hours });
        lease.start(hours);
        return { ok: true, hours, ends: lease.ends };
      }
      case '/api/custody/panic-new': {
        // The panic page exists only on a hosted server. On this Mac nothing accepts a code, so none is made or kept: a code that
        // looks real and does nothing is worse than none.
        if (!pub) throw new HttpError(400, 'Panic codes work on a hosted server. On this Mac, use Lock everything.');
        needPassphrase(body);
        const p = newPanicCode();
        saveCustody(root, { ...custodyOf(), panic: p.hash });
        return { code: p.code };
      }
      case '/api/passkey/begin': {
        if (!pub) throw new HttpError(400, 'Passkeys need a vault served over HTTPS.');
        const c = custodyOf();
        return { challenge: challenges.issue(), rpId: pub.hostname, rpName: 'Shrugbit vault', userId: b64u(createHash('sha256').update(`shrugbit-vault:${vaultStatus(root).id}`).digest()), salt: c.salt, exclude: c.passkeys.map(k => k.id) };
      }
      case '/api/passkey/add': {
        if (!pub) throw new HttpError(400, 'Passkeys need a vault served over HTTPS.');
        if (!challenges.take(body.challenge)) throw new HttpError(400, 'That took too long. Try again.');
        const c = custodyOf();
        if (c.passkeys.length >= 8) throw new HttpError(400, 'Eight passkeys is the most a vault keeps. Remove one first.');
        needPassphrase(body);
        const made = wa(() => checkRegistration({ attestationObject: body.attestationObject, clientDataJSON: body.clientDataJSON, challenge: String(body.challenge), origin: pub.origin, rpId: pub.hostname }));
        const kek = wa(() => unb64u(body.kek));
        if (kek.length !== 32) throw new HttpError(400, 'This device\'s passkey cannot make a key (it has no PRF). Use another passkey, or your passphrase.');
        safe(() => addPasskeyWrap(root, made.id, kek));
        kek.fill(0);
        const name = (typeof body.name === 'string' ? body.name : '').replace(/[^\p{L}\p{N} ._'-]/gu, '').slice(0, 40).trim() || 'A passkey';
        saveCustody(root, { ...c, passkeys: [...c.passkeys.filter(k => k.id !== made.id), { id: made.id, jwk: made.jwk, counter: made.counter, name, created: new Date().toISOString() }] });
        appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'passkey added', ids: [], bytes: 0, outcome: 'ok' }, root);
        return { ok: true };
      }
      case '/api/passkey/remove': {
        needPassphrase(body);
        const id = str(body.id, 'passkey', 1400);
        const c = custodyOf();
        safe(() => removePasskeyWrap(root, id));
        saveCustody(root, { ...c, passkeys: c.passkeys.filter(k => k.id !== id) });
        // A lost phone's passkey, removed, also signs out every session that passkey started.
        const ended = sessions.endStartedBy(`passkey:${id}`);
        appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'passkey removed', ids: [], bytes: 0, outcome: 'ok' }, root);
        return { ok: true, signedOut: ended };
      }
      case '/api/vault/encrypt': {
        if (understanding.running || sorting.running) throw new HttpError(409, 'Wait for the running job to finish, then try again.');
        const passphrase = body.passphrase === undefined || body.passphrase === '' ? undefined : str(body.passphrase, 'passphrase', 500);
        // A new passphrase is typed twice and must not be a common one, here as on a server.
        const badEnc = passphrase !== undefined ? newPassphraseProblem(passphrase, body.again) : null;
        if (badEnc) throw new HttpError(400, badEnc);
        const keychain = body.keychain === true && kcAvailable();
        if (!keychain && !passphrase) throw new HttpError(400, 'Without the Keychain, choose a passphrase so you can unlock.');
        const r = safe(() => encryptVault(root, { keychain, passphrase, snapshot: sqliteSnapshot }));
        return r;
      }
      case '/api/vault/passphrase': {
        ownerProof(body);
        const next = str(body.passphrase, 'passphrase', 500);
        // Typed twice and never a common one, on this Mac as online. Online the passphrase is the
        // sign-in, and while phone access is on it approves apps at the phone address; a copied disk is guessed at for any vault.
        const badNext = newPassphraseProblem(next, body.again);
        if (badNext) throw new HttpError(400, badNext);
        safe(() => setPassphrase(root, next));
        // Whoever signed in with the old passphrase is signed out; the browser that changed it stays in.
        const ended = pub ? sessions.endAllBut(sid) : 0;
        return { ok: true, ...(pub ? { signedOut: ended } : {}) };
      }
      case '/api/vault/recovery': {
        ownerProof(body);
        const recoveryKey = safe(() => newRecoveryKey(root));
        // A new recovery key signs out every other session, as a passphrase change does.
        if (pub) sessions.endAllBut(sid);
        return { recoveryKey };
      }
      case '/api/vault/decrypt': {
        if (body.confirm !== 'turn off') throw new HttpError(400, 'confirmation missing');
        ownerProof(body);
        // Without a passphrase there is nothing to approve phone connections with: phone access ends first.
        if (phone?.isOn()) await phone.stop('encryption was turned off');
        if (understanding.running || sorting.running) throw new HttpError(409, 'Wait for the running job to finish, then try again.');
        closeIndex(root);
        return safe(() => decryptVault(root, { restoreDb: (file, data) => writeFileAtomic(file, data) }));
      }
      case '/api/vault/proof': {
        const probes = [...new Set(listContext(root).flatMap(f => [f.title, f.body.slice(0, 24)]).filter(x => x.length >= 6))];
        const files = vaultFiles(root).filter(f => path.basename(f) !== 'vault.json');
        let found = 0;
        const hits = new Set<string>();
        for (const f of files) {
          const buf = fs.readFileSync(f);
          for (const p of probes) if (!hits.has(p) && buf.includes(p)) { hits.add(p); found++; }
        }
        const noteFile = files.find(f => path.dirname(f) === paths.context);
        const sample = noteFile ? { name: path.basename(noteFile), head: fs.readFileSync(noteFile).subarray(0, 24).toString('latin1').replace(/[^\x20-\x7e]/g, '.') } : null;
        return { filesScanned: files.length, probes: probes.length, found, sample };
      }
      case '/api/demo/load': {
        madeUp();
        for (const f of listContext(root)) if (f.source === 'demo') trashItem(f.id, root);
        let notes = 0;
        for (const n of DEMO_NOTES) { addItem({ kind: n.kind, text: n.text, share: n.share, title: n.title, source: 'demo', maxChars: 5000 }, root); notes++; }
        getDemoCredentials(root, { birthDate: DEMO_WALLET.birthDate, balance: DEMO_WALLET.balance, region: DEMO_WALLET.region }, 8);
        setSelfValue(root, 'budget_usd', DEMO_WALLET.budget);
        setCategoryBudgets(root, DEMO_WALLET.budgets);
        market.updateProfile({ region: DEMO_WALLET.region }, root);
        return { notes };
      }
      case '/api/demo/summary': {
        const s = summarize(analyzeVault(root));
        return { tokens: s.tokens, spans: s.spans, byState: s.spansByState };
      }
      case '/api/demo/apps':
        madeUp();
        // The demo's answers-only app asks questions: on-device answers are turned on in a practice vault only, one that carries its own marker
        // file (madeUp also lets SHRUGBIT_PRACTICE=1 through for the demo process, which is not enough to change a setting).
        if (hasPracticeMarker(root)) setOnDeviceAnswers(true, root);
        try { return await runDemoApps(root, opts.mcpPort, { think: true }); } catch (e) { throw new HttpError(400, `The apps could not connect: ${(e as Error).message}. Is Shrugbit's connection service running?`); }
      case '/api/demo/reset': {
        // The demo turned on-device answers on in its practice vault; resetting the demo turns them off again.
        if (hasPracticeMarker(root)) setOnDeviceAnswers(false, root);
        for (const f of listContext(root)) if (f.source === 'demo') trashItem(f.id, root);
        for (const g of loadGrants(root)) if (g.vendor.endsWith('(demo)') && !g.revoked) revokeGrant(g.id, root);
        return { ok: true };
      }
      case '/api/verify/credentials': {
        const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
        const region = typeof body.region === 'string' && body.region.trim() ? body.region : undefined;
        const birthDate = typeof body.birthDate === 'string' && body.birthDate.trim() ? body.birthDate : undefined;
        const unused = safe(() => getDemoCredentials(root, { birthDate, birthYear: num(body.birthYear), balance: num(body.balance), region }));
        return { unused };
      }
      case '/api/verify/budget': {
        // An empty box, text or a negative number is refused in words; Number('') is 0 and would have stated a budget of $0.
        const raw = typeof body.budget === 'string' ? body.budget.trim() : body.budget;
        const dollars = typeof raw === 'number' || (typeof raw === 'string' && raw !== '') ? Number(raw) : NaN;
        if (!Number.isFinite(dollars)) throw new HttpError(400, 'Type your budget as a number of dollars, for example 700. Nothing was saved.');
        if (dollars < 0) throw new HttpError(400, 'A budget cannot be below zero. Nothing was saved.');
        safe(() => setSelfValue(root, 'budget_usd', dollars));
        return { ok: true };
      }
      case '/api/verify/reset':
        // The person starts a fact's count for the month again. Each app keeps its own limit.
        safe(() => resetMonth(root, str(body.attr, 'fact', 20)));
        return { ok: true };
      case '/api/verify/decide': {
        const id = str(body.id, 'request', 40);
        const decision = body.decision === 'allow' ? 'allow' : 'deny';
        // `always`: and answer this asker's same question the same way from now on; made only when offered.
        const p = safe(() => decide(root, id, decision, undefined, { always: body.always === true, confirmRelayed: body.confirmRelayed === true }));
        const cb = p.status === 'allowed' && p.source === 'web' && p.request.callback ? p.request.callback : null;
        return { status: p.status, error: p.error ?? null, callback: cb, request: cb ? p.request : null, response: servableResponse(root, p), rule: p.ruleMade ?? null };
      }
      case '/api/verify/answered': {
        // The proof a standing answer made for a site that sent the person here, to take back to that site's own callback, as Allow
        // does. Only for a question a standing answer allowed, from a website with a callback, while it can still be used.
        const p = loadWallet(root).pending[str(body.id, 'request', 40)];
        if (!p || !p.answeredBy || p.status !== 'allowed' || p.source !== 'web' || !p.request.callback || Date.parse(p.request.expires) <= Date.now()) throw new HttpError(404, 'not found');
        const response = servableResponse(root, p);
        if (!response) throw new HttpError(404, 'not found');
        return { callback: p.request.callback, request: p.request, response };
      }
      case '/api/verify/rule-stop':
        if (!safe(() => stopRule(root, str(body.id, 'standing answer', 40)))) throw new HttpError(404, 'That standing answer is not there (it may have been stopped already).');
        return { stopped: true };
      case '/api/me/add': {
        soon();
        const k = str(body.kind, 'kind', 20);
        const kind: ContextKind = k === 'more' || k === 'avoid' ? 'preference' : k as ContextKind;
        if (!KINDS.includes(kind)) throw new HttpError(400, 'unknown type');
        const stance: Stance | null = k === 'more' ? 'more' : k === 'avoid' ? 'avoid' : null;
        const text = str(body.text, 'text'), level = share(body.share);
        // No await between the look and the write, so parallel identical adds in this process make one note.
        const there = safe(() => sameNote(root, kind, stance, text, level));
        if (there) return { id: there.id, duplicate: true };
        const f = safe(() => addItem({ kind, stance, text, share: level }, root));
        return { id: f.id };
      }
      case '/api/me/paste': {
        soon();
        const text = str(body.text, 'text', 200_000);
        const files = safe(() => addPaste({ text, split: body.split === true, share: share(body.share) }, root));
        // Lines a split did not keep are counted and said (`notice`, shown by the page's api).
        const notice = body.split === true ? splitNotice(splitReport(text.replace(/\r\n?/g, '\n').trim())) : null;
        return { added: files.length, ...(notice ? { notice } : {}) };
      }
      case '/api/me/upload': {
        soon();
        if (!Array.isArray(body.files)) throw new HttpError(400, 'files must be a list');
        const files = body.files.map((f: unknown) => {
          const o = obj(f);
          return { name: str(o.name, 'name', 300), data: new Uint8Array(Buffer.from(str(o.b64, 'file data', 8_000_000), 'base64')) };
        });
        const r = importFiles(files, {}, root);
        return { added: r.added.map(f => ({ id: f.id, kind: f.kind })), rejected: r.rejected };
      }
      case '/api/import/preview': {
        if (typeof body.text === 'string') return preview({ text: str(body.text, 'text', 2_000_000) });
        if (!Array.isArray(body.files) || !body.files.length) throw new HttpError(400, 'choose a file or folder, or paste text');
        if (body.files.length > 20_000) throw new HttpError(400, 'too many files in one import');
        const files: VirtualFile[] = body.files.map((f: unknown) => {
          const o = obj(f);
          return { path: str(o.name, 'name', 1000), data: new Uint8Array(Buffer.from(str(o.b64, 'file data', 48 * 1024 * 1024), 'base64')) };
        });
        // Files the folder picker left out (PDFs, photos, anything that is not a note) are said in the report. A number only.
        const left = Number.isSafeInteger(body.skippedByPicker) ? Math.min(Math.max(body.skippedByPicker as number, 0), 10_000_000) : 0;
        const withLeftOut = <T extends { report: { notes: string[] } }>(r: T): T => {
          if (left > 0) r.report.notes.push(`${left.toLocaleString('en-US')} ${left === 1 ? 'file' : 'files'} in the folder you picked ${left === 1 ? 'was' : 'were'} not looked at because ${left === 1 ? 'it is' : 'they are'} not notes (for example PDFs or photos). Nothing from ${left === 1 ? 'it' : 'them'} will be saved.`);
          return r;
        };
        // Two or more exports at once (zips among the files): each zip is read as its own export, and the other files together as one.
        const zips = files.filter(f => isZipBytes(f.data));
        if (files.length > 1 && zips.length) {
          const rest = files.filter(f => !isZipBytes(f.data));
          return withLeftOut(previewMany([...zips.map(z => ({ name: z.path.split(/[\\/]/).pop() || z.path, input: { zip: z.data } })), ...(rest.length ? [{ name: 'the other files', input: { files: rest } }] : [])]));
        }
        return withLeftOut(preview({ files }));
      }
      case '/api/workspaces/create': {
        // On a server on the internet there is one vault; workspaces are for a person's own computer.
        if (process.env.SHRUGBIT_PUBLIC_URL) throw new HttpError(403, 'workspaces are made on your own computer, not on a hosted vault');
        try { const w = createWorkspace(str(body.name, 'name', 40)); return { name: w.name, port: w.port }; } catch (e) { throw new HttpError(400, (e as Error).message); }
      }
      case '/api/import/sample': {
        // A sample history through the same analysis as a real one. Nothing is kept but the card's counts, in memory. The
        // report comes back too (sample text only) so the Import page can show what was found; with no token, it cannot be saved.
        const t0 = performance.now();
        const prepared = prepareImport({ files: sampleChatgptExport() });
        lastImportCard = cardFrom(prepared.report);
        return { ...lastImportCard, ms: Math.round(performance.now() - t0), report: prepared.report };
      }
      case '/api/import/commit': {
        const token = str(body.token, 'token', 100);
        if (!pendingImport || pendingImport.token !== token || Date.now() - pendingImport.at > IMPORT_TTL_MS) {
          pendingImport = null;
          throw new HttpError(400, 'This preview expired. Choose the file again.');
        }
        const docs = pendingImport.docs;
        pendingImport = null;
        let r: { added: number; ids: string[]; skipped: number };
        // "Save, and let apps I connect read the everyday parts": notes at Personal, each sentence still sorted and gated.
        const share = body.share === 'personal' ? 'personal' : 'private';
        try { r = await commitImportGently(docs, root, { share, copies: body.copies === true }); } catch (e) {
          // A full disk, in a plain sentence, not the system's "ENOSPC: no space left on device, write".
          if (e instanceof NoSpaceError) throw new HttpError(507, e.written === 0
            ? 'There is not enough disk space on this computer, so nothing was imported. Free some space, then choose the files and try again.'
            : `There is not enough disk space on this computer, so only ${e.written} of ${e.total} notes were saved. Free some space, then choose the same files again: the notes already saved are skipped.`);
          throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message);
        }
        try { writeLastImport(root, { ids: r.ids, at: new Date().toISOString() }); importEpoch = sweepEpoch; importListFailed = false; } catch { importListFailed = true; }
        soon();
        const model = sortAdvice(await discover(endpoint()));
        return { added: r.added, skipped: r.skipped, total: listNames(paths.context).names.length, sorting: model, share };
      }
      case '/api/import/cancel':
        pendingImport = null;
        return { ok: true };
      case '/api/import/sorted': {
        // "Did Shrugbit sort it right?": what the local model put in each everyday area, from the notes the last
        // import added, once a sorting pass that began after the save has finished. A later pass may run meanwhile: each tap carries
        // the fingerprint of what the person saw, so a change it makes is refused, never filed unseen. With `area`, that area's lines too (the Review
        // page's "Let me check"). Owner only (OWNER_ONLY_ROUTES); the lines are the person's own, digit words masked.
        const only = body.area === undefined ? null : str(body.area, 'area', 20);
        if (only !== null && !isSilo(only)) throw new HttpError(400, 'unknown area');
        const li = importListFailed ? null : readLastImport(root);
        const ready = offerReady(li);
        const areas = ready ? sortedAreas(analyzeVault(root), new Set(li!.ids), trashKeptPrivate()).filter(a => only === null || a.area === only) : [];
        return {
          ready, sorting: sorting.running, error: sorting.error, imported: !!li,
          areas: areas.map(a => ({ area: a.area, label: a.label, count: a.count, examples: a.examples, sig: a.sig, oneTap: a.oneTap, ...(only !== null ? { lines: a.lines.map(l => ({ fileId: l.fileId, key: l.key, text: maskLine(l.text, 300) })) } : {}) })),
        };
      }
      case '/api/import/confirm-area': {
        // "Looks right" for one everyday area: every line offered for it right now, filed under that area as the person's own placement.
        // The page sends the fingerprint of what it showed; if the offer changed since (a new sort, a line kept private), nothing is filed.
        const area = str(body.area, 'area', 20);
        if (!isSilo(area) || SILO_INFO[area].posture === 'locked') throw new HttpError(400, 'Only an everyday area can be confirmed here.');
        const sig = str(body.sig, 'fingerprint', 64);
        const li = importListFailed ? null : readLastImport(root);
        const found = offerReady(li) ? sortedAreas(analyzeVault(root), new Set(li!.ids), trashKeptPrivate()).find(a => a.area === area) : undefined;
        // An area that needs care is filed one line at a time; one line names itself, and must be on offer in that area now.
        const asked = Array.isArray(body.lines) ? body.lines.map((l: unknown) => { const o = obj(l); return { fileId: str(o.fileId, 'note', 200), key: str(o.key, 'sentence', 80) }; }) : null;
        if (!oneTapArea(area) && (!asked || asked.length !== 1)) throw new HttpError(400, `Lines in ${SILO_INFO[area].label} are filed one by one on the Review page.`);
        if (asked && asked.length !== 1) throw new HttpError(400, 'send one line');
        if (!found || found.sig !== sig) throw new HttpError(409, 'What Shrugbit sorted into this area changed since you looked, so nothing was filed. Look again.');
        const offered = asked ? found.lines.filter(l => l.fileId === asked[0].fileId && l.key === asked[0].key) : found.lines;
        if (!offered.length) throw new HttpError(409, 'That line is not waiting in this area any more, so nothing was filed. Look again.');
        // A line whose words appear again in its note with a copy that may be private is not filed by this tap; it is said.
        const dupOut = refusedAnswers(root, offered.map(l => ({ fileId: l.fileId, key: l.key, d: { area } })));
        const take = offered.filter((_, i) => !dupOut.has(i));
        if (!take.length) throw new HttpError(409, ONE_ANSWER_REFUSED);
        const dupNotice = dupOut.size ? `${dupOut.size} ${dupOut.size === 1 ? 'line was' : 'lines were'} not filed: ${dupOut.size === 1 ? 'its words appear' : 'their words appear'} again in the same note, and one copy may be private. Answer ${dupOut.size === 1 ? 'it' : 'them'} on the note's page.` : null;
        const at = new Date();
        // The area only: the subtopic and any tag stay the model's, so subtopic, lane and tag apps keep waiting.
        try { recordAnswers(root, take.map(l => ({ fileId: l.fileId, key: l.key, d: { area } })), { refuse: 'all', now: at }); } catch (e) {
          // The save can fail after the area was stored (its log of decisions refused the line). Nothing stays filed that way.
          const keys = new Set(take.map(l => l.key));
          if (Object.entries(loadState(root).state.user).some(([k, d]) => keys.has(k) && d.area === area && d.at === at.toISOString())) {
            // R-C1-1: what is stored now is looked at (the log can refuse a save that was made), and the page says which it is.
            try { recordUserMany(root, take.map(l => ({ fileId: l.fileId, key: l.key, d: { hold: true } }))); } catch { /* looked at next */ }
            const after = loadState(root);
            if (!after.damaged && [...keys].some(k => !after.state.user[k]?.hold)) {
              throw new HttpError(500, 'The confirmation could not be recorded, and keeping its lines private failed too. Some may still be filed: open each one and choose "keep private", or lock Shrugbit.');
            }
            throw new HttpError(500, 'The confirmation could not be recorded, so no app is given its lines until you file them again.');
          }
          safe(() => { throw e; });
        }
        // In the person's own log. A confirmation that cannot be logged is taken back: nothing is loosened without a record.
        try {
          appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: `${CONFIRM_ACTION}${SILO_INFO[area].label}`, ids: [`${take.length} line${take.length === 1 ? '' : 's'}`, at.toISOString()], bytes: 0, outcome: 'ok' }, root);
        } catch (e) {
          try { recordUserMany(root, take.map(l => ({ fileId: l.fileId, key: l.key, d: null }))); } catch {
            // The take-back refused (a caretaker hold saved on one of the lines meanwhile): its lines are kept private instead, a
            // stricter save that is never refused, so nothing stays filed with no log line.
            try { recordUserMany(root, take.map(l => ({ fileId: l.fileId, key: l.key, d: { hold: true } }))); } catch {
              throw new HttpError(500, 'The confirmation could not be written to your log, and keeping its lines private failed too. Some may still be filed: open each one and choose "keep private", or lock Shrugbit.');
            }
            throw new HttpError(500, `The confirmation could not be written to your log, so its lines were kept private: ${(e as Error).message}`);
          }
          throw new HttpError(500, `The confirmation could not be written to your log, so it was taken back: ${(e as Error).message}`);
        }
        // No sorting pass is started: a line the person filed needs no model, and the next tap must not wait behind one.
        return { filed: take.length, area, at: at.toISOString(), ...(dupNotice ? { notice: dupNotice } : {}) };
      }
      case '/api/import/confirmed': {
        // The confirmations the person can still undo, newest first: each one's lines still filed exactly as that tap filed them.
        const counts = confirmedCounts();
        // The whole log, never its last few thousand entries: an app's own reads must not push a confirmation out of reach.
        const items = readAccess(root, Number.MAX_SAFE_INTEGER).filter(e => e.vendor === 'you' && e.grantId === null && e.action.startsWith(CONFIRM_ACTION) && typeof e.ids[1] === 'string')
          .map(e => { const label = e.action.slice(CONFIRM_ACTION.length); const area = SILOS.find(x => SILO_INFO[x].label === label); return area ? { area, label, at: e.ids[1], count: counts.get(`${area}|${e.ids[1]}`)?.length ?? 0 } : null; })
          .filter((x): x is { area: Silo; label: string; at: string; count: number } => !!x && x.count > 0);
        return { items };
      }
      case '/api/import/confirm-undo': {
        // Undo one "Looks right": only lines still filed exactly as that tap filed them go back to waiting; anything the person
        // changed since (kept private, tagged, filed elsewhere) stays as they left it.
        const area = str(body.area, 'area', 20);
        const at = str(body.at, 'time', 40);
        if (!isSilo(area)) throw new HttpError(400, 'unknown area');
        const logged = readAccess(root, Number.MAX_SAFE_INTEGER).some(e => e.vendor === 'you' && e.grantId === null && e.action === `${CONFIRM_ACTION}${SILO_INFO[area].label}` && e.ids[1] === at);
        const lines = logged ? confirmedCounts().get(`${area}|${at}`) ?? [] : [];
        if (!lines.length) throw new HttpError(404, 'Nothing from that confirmation is left to undo.');
        safe(() => recordUserMany(root, lines.map(l => ({ ...l, d: null }))));
        appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: `${UNDO_ACTION}${SILO_INFO[area].label}`, ids: [`${lines.length} line${lines.length === 1 ? '' : 's'}`, at], bytes: 0, outcome: 'ok' }, root);
        return { undone: lines.length };
      }
      case '/api/import/distill': {
        // Keep only the essentials: suggestions for the boxes apps read; the conversations themselves are not saved.
        const token = str(body.token, 'token', 100);
        if (!pendingImport || pendingImport.token !== token || Date.now() - pendingImport.at > IMPORT_TTL_MS) throw new HttpError(400, 'This preview expired. Choose the file again.');
        startDistill('import', pendingImport.docs);
        return { started: true };
      }
      case '/api/distill/notes':
        startDistill('notes', undefined, body.fresh === true, body.includePrivate === true);
        return { started: true };
      case '/api/distill/status':
        return distillJob;
      case '/api/distill/list':
        return { proposals: readProposals(root) };
      case '/api/distill/apply': {
        const box = str(body.box, 'box', 100);
        const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, 50) : [];
        // The learned loosening check (profile/loosen-learned.ts) on the box as it would read after adding the ticked
        // lines, before anything is written; if the box or the suggestions change while it runs, nothing is added.
        const after = () => {
          const chosen = readProposals(root)?.boxes.find(x => x.key === box)?.lines.filter(l => ids.includes(l.id)).map(l => l.text) ?? [];
          if (!chosen.length) return '';
          const cur = box.startsWith('profile:') ? approvedProfile(root).find(f => `profile:${f.path}` === box)?.text : listAppNotes([], root).ai.find(a => a.key === box)?.note?.text;
          return [cur ?? '', ...chosen].join('\n');
        };
        const checked = safe(after);
        const learned = checked ? await learnedGate(checked, box.startsWith('ai:') ? 'This note' : 'This profile text', root).catch(e => { throw new HttpError(400, (e as Error).message); }) : { notice: null };
        if (checked && safe(after) !== checked) throw new HttpError(409, 'The suggestions changed while they were being checked. Try again.');
        const r = safe(() => applyLines(root, box, ids));
        return learned.notice ? { ...r, warnings: [...r.warnings, learned.notice] } : r;
      }
      case '/api/distill/dismiss':
        dismiss(root, typeof body.box === 'string' ? body.box : undefined);
        return { ok: true };
      case '/api/me/share': {
        const f = safe(() => updateItem(str(body.id, 'id', 200), { share: share(body.share) }, root));
        return { id: f.id, share: f.share };
      }
      case '/api/me/kind': {
        const k = str(body.kind, 'kind', 20);
        if (!(KINDS as string[]).includes(k)) throw new HttpError(400, 'unknown section');
        const f = safe(() => updateItem(str(body.id, 'id', 200), { kind: k as ContextKind }, root));
        return { id: f.id, kind: f.kind };
      }
      case '/api/understand/start': {
        if (!understanding.running) {
          Object.assign(understanding, { running: true, finished: false, error: null, phase: 'chunking', done: 0, total: 1 });
          builds = builds
            .then(() => buildIndex(root, { onProgress: p => Object.assign(understanding, p) }))
            .then(() => Object.assign(understanding, { running: false, finished: true }))
            .catch(e => Object.assign(understanding, { running: false, finished: false, error: inPlainWords((e as Error).message) }));
        }
        return { ...understanding };
      }
      case '/api/sample/load':
        madeUp();
        return { added: Object.keys(safe(() => loadSample(root))).length };
      case '/api/sample/remove':
        return { removed: removeSample(root) };
      case '/api/understand/status':
        return { ...understanding };
      case '/api/answers/preview':
        // What turning the switch on would do: the connections that would get `ask`, for the person to read first. Owner
        // only (OWNER_ONLY_ROUTES). A list that cannot be read is an error, so the page does not turn the switch on.
        return {
          apps: grantsGettingAsk(root).map(g => ({
            id: g.id, name: oneLine(g.vendor), host: oneLine(g.agentHost ?? ''), made: oneLine(g.created).slice(0, 10), paused: !!g.paused,
            lanes: (g.lane ? [g.lane] : g.lanes ?? []).map(laneLabel),
          })),
        };
      case '/api/answers/setting': {
        // The one switch for on-device answers (connect/answers-setting.ts). Anything but an exact true is off.
        // The page sends the ids the person was shown; if the list is different by now, or no list was sent, nothing is turned on
        // (an omitted `confirmed` used to skip the check).
        if (body.on === true) {
          const now = grantsGettingAsk(root).map(g => g.id).sort();
          const seen = Array.isArray(body.confirmed) ? body.confirmed.map(String).sort() : null;
          if (!seen || JSON.stringify(seen) !== JSON.stringify(now)) throw new HttpError(409, 'The connections that would get the ask tool have changed. Press Turn on again to read the new list.');
        }
        setOnDeviceAnswers(body.on === true, root);
        return { on: onDeviceAnswersOn(root) };
      }
      case '/api/helper/setting': {
        // The helper's switch (connect/helper.ts). Anything but an exact true is off. `forget` with off also deletes what it stored.
        setHelper(body.on === true, root);
        if (body.on !== true && body.forget === true) forgetHelper(root);
        return helperView();
      }
      case '/api/helper/run': {
        if (!helperOn(root)) throw new HttpError(409, 'The helper is switched off.');
        const r = await helperPass(Math.max(1, Math.min(200, Math.floor(Number(body.limit)) || 25)), false);
        return { ...r, helper: helperView() };
      }
      case '/api/helper/rule': {
        // A standing rule for one everyday tag (connect/helper-rule.ts). Owner only (OWNER_ONLY_ROUTES). Anything but an exact true ends it.
        const tag = str(body.tag, 'tag', 60);
        // The bound the person chose, as a share (0.01 = at most 1 wrong in 100); the default when none is sent.
        if (body.on === true) safe(() => grantHelperRule(tag, root, new Date(), process.env, body.bound === undefined ? RULE_DEFAULT_BOUND : Number(body.bound))); else endHelperRule(tag, root);
        return helperView();
      }
      case '/api/helper/rule-undo': {
        // One tap takes back what a standing rule approved: the sentence waits again and the rule never approves it again.
        if (!undoHelperRule(str(body.fileId, 'note', 200), str(body.key, 'sentence', 80), root)) throw new HttpError(404, 'Nothing to take back: that sentence was not approved by a standing rule, or it was already taken back.');
        startSweep();
        return helperView();
      }
      case '/api/helper/forget': {
        const forgotten = forgetHelper(root);
        return { forgotten, helper: helperView() };
      }
      case '/api/rewards/setting': {
        // Agent-priced requests (experimental, simulated; demand/rewards-setting.ts). Anything but an exact true is off.
        setAgentRewards(body.on === true, root);
        return { on: agentRewardsOn(root) };
      }
      case '/api/rewards/pricing': {
        // Pricing rules (experimental, simulated; demand/rewards-pricing.ts): they change what a receipt says, and a floor also changes what
        // is answered: a priced question below it is refused, and a standing yes waits for the person where a floor covers the question.
        if (!agentRewardsOn(root)) throw new HttpError(409, 'Turn Agent-priced requests (experimental, simulated) on first.');
        try { return setRules({ proofPercent: body.proofPercent, floors: body.floors, fairAsker: body.fairAsker }, root); } catch (e) { throw new HttpError(400, (e as Error).message); }
      }
      case '/api/rewards/statement':
      case '/api/rewards/ledger': {
        // A local file the person saves (demand/rewards-statement.ts): answered to this page only; nothing is sent anywhere.
        try {
          return route === '/api/rewards/ledger' ? ledgerExport(root) : makeStatement(root, Object.fromEntries(loadGrants(root).map(g => [`app:${g.id}`, g.vendor])));
        } catch (e) { throw new HttpError(409, (e as Error).message); }
      }
      case '/api/ask': {
        const ep = endpoint();
        try {
          // Off (the default, and whenever the setting cannot be read): the passages the search finds, and no answer written by a model.
          const question = str(body.question, 'question', 1000);
          // One of the page's own suggested questions brings its area's notes first (retrieve.ts `area`; the owner's page only).
          const area = starterArea(question) as Silo | null;
          if (!onDeviceAnswersOn(root)) return await findPassages(root, question, { allow: deviceScope(ep), ep, ...(area ? { area } : {}) });
          return await askNotes(root, question, { allow: deviceScope(ep), audience: 'owner', ep, ...(area ? { area } : {}) });
        } catch (e) {
          // A vault closed while the model was thinking answers 423 like every other locked call.
          if (e instanceof VaultError) throw e;
          throw new HttpError(400, (e as Error).message);
        }
      }
      case '/api/silo/start': {
        startSweep();
        return { ...sorting };
      }
      case '/api/span/set': {
        const fileId = str(body.fileId, 'note', 200);
        const key = str(body.key, 'sentence', 40);
        const f = listContext(root).find(x => x.id === fileId);
        const span = f ? analyzeFile(f, root).byKey.get(key) : undefined;
        if (!f || !span) throw new HttpError(404, 'not found');
        // A page that was open before another tab or window changed this sentence's filing asks with the filing it showed (`was`);
        // when it is no longer that, nothing is changed and the person is told to reload (the later tab used to win silently).
        if ((typeof body.was === 'string' && body.was !== span.bucket) || (typeof body.mark === 'string' && body.mark !== filingMark(span))) throw new HttpError(409, 'This note changed since this page opened (in another tab or window, or by the sorter), so nothing was changed here. Reload this page to see how the sentence is filed now, then choose again.');
        if (body.clear === true) { saved(() => recordUser(root, fileId, key, null)); return { ok: true }; }
        const siloRaw = body.silo === undefined || body.silo === '' ? undefined : str(body.silo, 'silo', 20);
        if (siloRaw !== undefined && !isSilo(siloRaw)) throw new HttpError(400, 'unknown silo');
        const sub = body.sub === undefined || body.sub === '' ? undefined : str(body.sub, 'bucket', 50);
        // The answer covers every copy of this sentence in the note; refused (409, nothing filed) when one may be private.
        safe(() => recordAnswers(root, [{ fileId, key, d: { ...(siloRaw ? { silo: siloRaw as Silo } : {}), ...(sub ? { sub } : {}), ...(body.release === true ? { release: true } : {}) } }], { refuse: 'all' }));
        const after = analyzeFile(listContext(root).find(x => x.id === fileId)!, root).byKey.get(key)!;
        return { silo: after.silo, bucket: after.bucket, state: after.state, why: after.why };
      }
      case '/api/appnotes/list':
        return listAppNotes(loadGrants(root).filter(g => grantActive(g)), root);
      case '/api/appnotes/save': {
        const key = str(body.key, 'app', 60);
        const text = typeof body.text === 'string' ? body.text : '';
        // Notes an app reads get the learned loosening check first (profile/loosen-learned.ts); a feed's note stays on this
        // device. The save then runs its own checks, so the learned check can only refuse more.
        const learned = /^(?:ai|grant):/.test(key) ? await learnedGate(text, 'This note', root).catch(e => { throw new HttpError(400, (e as Error).message); }) : { notice: null };
        const r = safe(() => saveAppNote(key, text, root));
        return learned.notice ? { ...r, warnings: [...r.warnings, learned.notice] } : r;
      }
      case '/api/profile/list': {
        const d = readDraft(root);
        const sha = (t: string) => createHash('sha256').update(t).digest('hex');
        return { draft: d ? { ...d, held: heldForPage(d, root), sha: Object.fromEntries(Object.entries(d.files).map(([p, t]) => [p, sha(t)])) } : null, approved: approvedProfile(root) };
      }
      case '/api/profile/compile': {
        const text = str(body.text, 'text', 20_000);
        let r: Awaited<ReturnType<typeof compileProfile>>;
        try { r = await compileProfile(text, root); } catch (e) { throw new HttpError(400, (e as Error).message); }
        const stored = storedHeld(r.draft.held, 'typed', root);
        saveDraft({ files: r.files, flags: r.draft.flags, held: stored, ban: banFor(r.draft.held, stored, r.gate.kept, r.gate.values), model: r.model, created: new Date().toISOString() }, root);
        return { files: Object.keys(r.files), flags: r.draft.flags.length, held: r.draft.held.length, ms: r.ms };
      }
      case '/api/profile/from-notes': {
        const { text, sentences, areas, privateLeft, privateUsed } = notesForProfile(root, 6000, { includePrivate: body.includePrivate === true });
        const more = privateLeft ? ` ${privateLeft} sentence${privateLeft > 1 ? 's are' : ' is'} in notes no app may read; tick "Also use notes no app may read" to draft from them too.` : '';
        if (!sentences) throw new HttpError(400, `Nothing in your notes reads as a lasting fact about you yet. Meeting notes about other people, to-dos and passing plans are left out, and sentences still being sorted are used once they are sorted.${more}`);
        let r: Awaited<ReturnType<typeof compileProfile>>;
        try { r = await compileProfile(text, root, { source: 'notes', areas, privateUsed }); } catch (e) { throw new HttpError(400, (e as Error).message); }
        const stored = storedHeld(r.draft.held, 'notes', root);
        saveDraft({ files: r.files, flags: r.draft.flags, held: stored, ban: banFor(r.draft.held, stored, r.gate.kept, r.gate.values), model: r.model, created: new Date().toISOString() }, root);
        return { files: Object.keys(r.files), flags: r.draft.flags.length, held: r.draft.held.length, ms: r.ms, from: sentences, privateLeft, privateUsed };
      }
      case '/api/profile/approve': {
        const p = str(body.path, 'path', 120);
        const seen = typeof body.sha256 === 'string' ? body.sha256 : undefined;
        // The learned loosening check (profile/loosen-learned.ts) on the exact draft text; the approval is then pinned to that
        // text, so a draft replaced while the check ran is refused as changed, never approved unchecked.
        const text = safe(() => readDraft(root))?.files[p];
        let pin = seen;
        let notice: string | null = null;
        if (typeof text === 'string') {
          const sha = createHash('sha256').update(text).digest('hex');
          if (!seen || seen === sha) {
            notice = (await learnedGate(text, 'This profile text', root).catch(e => { throw new HttpError(400, (e as Error).message); })).notice;
            pin = sha;
          }
        }
        const file = safe(() => approveProfileFile(p, root, pin)).path;
        return notice ? { file, warnings: [notice] } : { file };
      }
      case '/api/profile/include': {
        // The person's own loosening: a line the profile gate left out goes into the draft, through every profile check. It
        // changes the draft only; no app reads anything until the person approves the file.
        const index = typeof body.index === 'number' ? body.index : -1;
        const seen = str(body.sha256, 'sha256', 100);
        const before = safe(() => readDraft(root));
        if (!before) throw new HttpError(400, 'There is no draft to include a line in.');
        const plan = safe(() => { try { return planInclude(before, index, seen, root, body.confirm === true); } catch (e) { if (e instanceof NeedsConfirm) throw new HttpError(409, e.message); throw e; } });
        // The learned loosening check on the line itself (profile/loosen-learned.ts); the draft is then written only if it
        // is exactly as it was when the line was read, so a draft replaced while the check ran takes nothing.
        const learned = await learnedGate(plan.line, 'This profile text', root).catch(e => { throw new HttpError(400, (e as Error).message); });
        // The local model's privacy screen (profile/screen.ts) on the line itself, as the compiler runs it on every kept sentence.
        // It can only refuse more; when it cannot run, the fixed rules and the learned check have, and the reply says so.
        let screenNotice: string | null = null;
        try {
          const ep = endpoint();
          const model = ep.local ? (await discover(ep)).notes : null;
          if (!model) throw new Error('no local model');
          const held = await interactive(() => screenSentences([plan.line], [0], model, ep));
          if (held.size) throw new HttpError(400, `It was not included: the privacy check read it as ${[...held.values()][0]}.`);
        } catch (e) {
          if (e instanceof HttpError) throw e;
          screenNotice = 'The local model\'s privacy check did not run, so the fixed rules and the learned check were the only second looks at this line.';
        }
        if (JSON.stringify(safe(() => readDraft(root))) !== JSON.stringify(before)) throw new HttpError(409, 'The draft changed while the line was being checked. Review it again.');
        safe(() => saveDraft(plan.draft, root));
        return { file: plan.path, line: plan.line, already: plan.already, ...(plan.flags.length ? { notes: plan.flags } : {}), ...(learned.notice || screenNotice ? { warnings: [learned.notice, screenNotice].filter((x): x is string => !!x) } : {}) };
      }
      case '/api/profile/remove':
        return { removed: removeProfileFile(str(body.path, 'path', 120), root) };
      case '/api/closed/list': {
        const v = closedView(root);
        return { ...v, needsPassphrase: !!pub, all: SILOS.map(silo => ({ silo, label: SILO_INFO[silo].label, blurb: SILO_INFO[silo].blurb, foundInText: FOUND_IN_TEXT.includes(silo) })) };
      }
      case '/api/closed/preview':
        // A whole profile is not the box: there a sentence must say by itself that something stays out, and no model is asked again.
        return await previewClosing(str(body.text, 'text', 6000), root, body.fromProfile === true ? { box: false, useModel: false, useSorter: false } : {});
      case '/api/closed/effect': {
        const silos = Array.isArray(body.silos) ? body.silos.filter((s): s is Silo => isSilo(s)) : [];
        return closingEffect(silos, root);
      }
      case '/api/closed/close': {
        const silos = Array.isArray(body.silos) ? body.silos.filter((s): s is Silo => isSilo(s)) : [];
        if (!silos.length) throw new HttpError(400, 'Tick at least one area.');
        try { return { closed: closeAreas(silos, typeof body.said === 'string' ? body.said : '', root) }; }
        catch (e) { throw new HttpError(409, (e as Error).message); }
      }
      case '/api/closed/open': {
        if (!isSilo(body.silo)) throw new HttpError(400, 'that is not an area');
        // Only the person loosens (rule 3), and a stolen session cannot.
        await needYou(body, 'Touch ID did not confirm it, so the area stays closed.');
        try { return { closed: openArea(body.silo, root) }; }
        catch (e) { throw new HttpError(409, (e as Error).message); }
      }
      case '/api/chest/list': {
        // Sentences each item holds back in the notes (counted here; the notes themselves stay where they are).
        const held = new Map<string, number>();
        const items = listChest(root);
        // An item the matcher can no longer read stops all sharing (chest.ts); the list still opens, so the person can
        // remove it and add it again, and says why.
        let problem: string | null = null;
        if (items.length) {
          try {
            for (const a of analyzeVault(root)) for (const sp of a.spans) if (sp.detections.some(d => d.reason === CHEST_REASON)) {
              for (const h of chestHitsFor(sp.text)) held.set(h, (held.get(h) ?? 0) + 1);
            }
          } catch (e) { problem = (e as Error).message; held.clear(); }
        }
        const incidents = readChain(sentinelPaths(root).egress).entries.filter(e => e.type === 'chest-block').slice(-20).reverse()
          .map(e => ({ at: e.ts, where: String((e.data as { where?: string }).where ?? 'a response') }));
        const vst = vaultStatus(root);
        return {
          // A vault whose switch is under way or stopped is not called encrypted.
          encrypted: vst.encrypted && vst.state !== 'decrypting' && vst.state !== 'migrating',
          switching: vst.encrypted && (vst.state === 'decrypting' || vst.state === 'migrating') ? protectionWords(vst) : null,
          items: items.map(it => ({ id: it.id, label: it.label, kind: it.kind, masked: maskValue(), created: it.created, ask: it.ask ?? null, askable: ASKABLE.includes(it.kind), held: held.get(it.id) ?? 0 })),
          incidents,
          problem,
        };
      }
      case '/api/chest/add': {
        const label = str(body.label, 'what it is', 60);
        const value = str(body.value, 'value', 300);
        const kindRaw = str(body.kind ?? 'auto', 'kind', 20);
        const kind = kindRaw === 'auto' ? guessKind(label, value) : kindRaw;
        if (!(CHEST_KINDS as string[]).includes(kind)) throw new HttpError(400, 'unknown kind');
        // Under 8 letters and digits the spaced-out forms are not recognised: a password is refused, anything else is kept and said.
        const short = safe(() => shortInChest(kind as (typeof CHEST_KINDS)[number], value));
        if (short === 'password') throw new HttpError(400, 'A password in the chest needs at least 8 letters and digits. A shorter one is not recognised when it is written with spaces or dashes, so Shrugbit could not hold it back. Use a longer one, or choose "words or a sentence" to keep it, caught as written only.');
        const it = safe(() => addChestItem({ label, kind: kind as (typeof CHEST_KINDS)[number], value }, root));
        const held = analyzeVault(root).reduce((n, a) => n + a.spans.filter(sp => chestHitsFor(sp.text).includes(it.id)).length, 0);
        return { item: { id: it.id, label: it.label, kind: it.kind, masked: maskValue(), held, ...(short ? { short: true } : {}) } };
      }
      case '/api/chest/reveal': {
        const it = listChest(root).find(x => x.id === str(body.id, 'item', 40));
        if (!it) throw new HttpError(404, 'not found');
        // Seeing a value takes you, not only an open vault (a stolen session gets no values): REPROOF_ROUTES, checked at the top of api.
        return { value: it.value };
      }
      case '/api/chest/delete': {
        const id = str(body.id, 'item', 40);
        if (!listChest(root).some(x => x.id === id)) throw new HttpError(404, 'not found');
        // Removing an item lifts its protection: it takes you, as Reveal does.
        await needYou(body, 'Touch ID did not confirm it, so the item stays in the chest.');
        if (!deleteChestItem(id, root)) throw new HttpError(404, 'not found');
        return { ok: true };
      }
      case '/api/chest/ask': {
        const a = body.ask && typeof body.ask === 'object' ? obj(body.ask) : null;
        // Letting apps ask yes-or-no questions about an item loosens it, so turning questions on takes you; turning them off does not.
        if (a) await needYou(body, 'Touch ID did not confirm it, so apps still cannot ask about this item.');
        const it = safe(() => setChestAsk(str(body.id, 'item', 40), a ? { name: str(a.name, 'question name', 40), limit: Number(a.limit) } : null, root));
        return { item: { id: it.id, ask: it.ask ?? null } };
      }
      case '/api/wishlist/list':
        return { wishes: listWishes(root), activity: activity(root), board: DEMAND_BOARD };
      case '/api/wishlist/add': {
        const w = safe(() => addWish(wishInput(body), root));
        return { wish: w };
      }
      case '/api/wishlist/preview':
        // What would leave this computer for this wish, and what would stay. Nothing is saved or sent.
        return safe(() => previewWish(wishInput(body), root));
      case '/api/wishlist/share': {
        const w = safe(() => setWishShare(str(body.id, 'wish', 40), body.share === true, root));
        // Switching a wish on is your go-ahead: this week's anonymous signal goes out now.
        if (w.share) {
          let sent: Awaited<ReturnType<typeof publish>>;
          try { sent = await publish(DEMAND_BOARD, root); } catch (e) {
            setWishShare(w.id, false, root);
            // A network failure arrives as "fetch failed": said in words.
            const why = (e as Error).message;
            throw new HttpError(400, /^(fetch failed|terminated)$|aborted/i.test(why) ? 'The demand board could not be reached, so this wish was switched off again. Try again later.' : why);
          }
          // The person's own click, at a moment of their choosing: one reward now when their switch says so; the rest at random
          // times (claimTimer). A claim that fails waits for next time.
          planClaim();
          const rewards = autoClaimOn(root) ? await autoClaim(DEMAND_BOARD, root).catch(() => ({ claimed: 0, codes: [] })) : { claimed: 0, codes: [] };
          return { wish: w, ...sent, rewards };
        }
        return { wish: w, sent: 0, skipped: [] };
      }
      case '/api/wishlist/delete':
        return { ok: deleteWish(str(body.id, 'wish', 40), root) };
      case '/api/wishlist/matches':
        if (!boardContactAllowed(root)) return { matches: [], offline: true };
        try {
          // Opening a page claims nothing (any website could open this page and pick the moment a claim left).
          planClaim();
          return { matches: await matches(DEMAND_BOARD, root, await fetchOffers(DEMAND_BOARD, root)) };
        } catch (e) { throw new HttpError(400, `The demand board did not answer (${(e as Error).message}).`); }
      case '/api/wishlist/rewards':
        // Rewards for your signals, from this computer only: nothing is sent.
        return rewardsView(root);
      case '/api/wishlist/claim':
        try { return await claimReward(DEMAND_BOARD, str(body.offerId, 'offer', 40), root); } catch (e) { throw new HttpError(400, (e as Error).message); }
      case '/api/wishlist/auto-claim':
        return { autoClaim: setAutoClaim(body.on === true, root) };
      case '/api/wishlist/reward-code':
        // The whole code, for the person to paste at the seller's own checkout; the first time is written to the egress log.
        return safe(() => revealCode(str(body.serial, 'code', 64), root));
      case '/api/wishlist/interest':
        try { return await interest(DEMAND_BOARD, str(body.offerId, 'offer', 40), root); } catch (e) { throw new HttpError(400, (e as Error).message); }
      case '/api/tags/list':
        return tagsView();
      case '/api/tags/sorting':
        // The Review page's one line when the second sorting model is not installed (pair.ts): one look at the model server, nothing sent but the request.
        // `second` says what the page may claim about the Second opinion setting: 'installed', 'missing', or 'unknown' when the model server cannot say.
        { const m = await discover(endpoint()); const notice = pairNotice(m); return { notice, second: notice ? 'missing' : m.reachable && m.sortEmbed ? 'installed' : 'unknown' }; }
      case '/api/tags/suggest': {
        // Step 2 of making a tag: sentences from your notes that seem to match, for you to tick.
        const q = `${str(body.name, 'name', 40)}. ${str(body.description ?? '', 'description', 200)}`;
        const ep = endpoint();
        const r = await retrieve(root, q, { allow: deviceScope(ep), k: 12, floor: DEFAULT_FLOOR, ep });
        const seen = new Set<string>();
        // The shared private-sign definition too (sentinel/private-sign.ts), so no line with any sign is offered to tick.
        const tickTags = new Map(listTags(root).map(t => [t.id, t]));
        const out: Array<{ fileId: string; key: string; text: string; title: string }> = [];
        for (const h of r.hits) {
          for (const sp of h.spans) {
            // Never offered back: a line the person keeps private, or one locked in a protected area.
            if (out.length >= 12 || seen.has(sp.key) || sp.secret || sp.state === 'quarantined' || sp.state === 'dropped' || sp.unit === 'heading' || tagTickBlock(sp) !== null || privateSignOf(sp, tickTags)) continue;
            seen.add(sp.key);
            out.push({ fileId: h.chunk.fileId, key: sp.key, text: sp.text.slice(0, 300), title: h.chunk.title });
          }
        }
        return { suggestions: out, mode: r.mode, fallback: r.fallback ?? null };
      }
      case '/api/tags/create': {
        // (silent-drop class): what the caps and the checks below did not keep is said in `notice`.
        const sentTicks = Array.isArray(body.confirmed) ? body.confirmed.length : 0;
        const sentTyped = (Array.isArray(body.examples) ? body.examples : []).filter((e: unknown) => typeof e === 'string').length;
        const confirmed = (Array.isArray(body.confirmed) ? body.confirmed : []).slice(0, 30).map((c: unknown) => { const o = obj(c); return { fileId: str(o.fileId, 'note', 200), key: str(o.key, 'sentence', 80) }; });
        const files = new Map(listContext(root).map(f => [f.id, f]));
        const spans = confirmed.map((c: { fileId: string; key: string }) => { const f = files.get(c.fileId); return f ? { f, s: analyzeFile(f, root).byKey.get(c.key) } : null; }).filter((x: unknown): x is { f: ContextFile; s: SpanView } => !!x && !!(x as { s?: SpanView }).s);
        const typed = (Array.isArray(body.examples) ? body.examples : []).filter((e: unknown): e is string => typeof e === 'string').slice(0, 20);
        // The area you picked; else the one the tag's own name, description and examples say (context/tags.ts, chooseTagArea): a
        // protected subject is locked in its area, an everyday one is not locked by a stray guess of the area sorter, unsure is locked.
        const picked = typeof body.silo === 'string' && isSilo(body.silo);
        const chosen: Silo = picked ? body.silo as Silo
          : chooseTagArea({ name: typeof body.name === 'string' ? body.name : '', description: typeof body.description === 'string' ? body.description : '', examples: [...spans.map(x => x.s.text), ...typed], exampleAreas: spans.map(x => x.s.silos.find(v => SILO_INFO[v].posture === 'locked') ?? x.s.silo), lockedSign: t => ruleSilos(t).silos }).silo;
        // A tick never moves a line the person keeps private, or one locked in a protected area, into the tag.
        // Into a tag of an everyday area, never a line with any sign of a private area (the shared definition,
        // sentinel/private-sign.ts); a tag of a locked area keeps decision D24's rule (a line locked in another locked area is skipped).
        const tickTags = new Map(listTags(root).map(t => [t.id, t]));
        const signOk = spans.filter(x => tagTickBlock(x.s, chosen) === null && (SILO_INFO[chosen].posture === 'locked' || !privateSignOf(x.s, tickTags)));
        // A ticked line whose words appear again in its note with a copy that may be private is not filed by the tick.
        const dupOut = refusedAnswers(root, signOk.map(x => ({ fileId: x.f.id, key: x.s.key, d: { silo: chosen } })));
        const allowed = signOk.filter((_, i) => !dupOut.has(i));
        // An area the product proposed files nothing by itself until the person confirms or changes it (/api/tags/area).
        const tag = safe(() => createTag({ name: str(body.name, 'name', 40), description: str(body.description ?? '', 'description', 200), silo: chosen, examples: [...allowed.map(x => x.s.text), ...typed], proposed: !picked }, root));
        try { saved(() => recordAnswers(root, allowed.map(x => ({ fileId: x.f.id, key: x.s.key, d: { silo: chosen, sub: tag.id } })), { refuse: 'all' })); } catch (e) {
          try { deleteTag(tag.id, root); } catch { /* it stays, with no line filed under it */ } // "nothing was changed" includes the tag
          throw e;
        }
        startSweep({ resortAll: true });
        const said: string[] = [];
        if (sentTyped > typed.length) said.push(`Only the first ${typed.length} of the ${sentTyped} example sentences you typed were kept.`);
        if (sentTicks > confirmed.length) said.push(`Only the first ${confirmed.length} of the ${sentTicks} lines you ticked were read; file the others on the Review page.`);
        if (confirmed.length > spans.length) said.push(`${confirmed.length - spans.length} ticked ${confirmed.length - spans.length === 1 ? 'line was' : 'lines were'} no longer in your notes and ${confirmed.length - spans.length === 1 ? 'was' : 'were'} not filed.`);
        if (spans.length > signOk.length) said.push(`${spans.length - signOk.length} ticked ${spans.length - signOk.length === 1 ? 'line was' : 'lines were'} not filed under the tag: ${spans.length - signOk.length === 1 ? 'it is' : 'they are'} kept private or in a protected area.`);
        if (dupOut.size) said.push(`${dupOut.size} ticked ${dupOut.size === 1 ? 'line was' : 'lines were'} not filed under the tag: ${dupOut.size === 1 ? 'its words appear' : 'their words appear'} again in the same note, and one copy may be private.`);
        return { tag, confirmed: allowed.length, skipped: spans.length - allowed.length, ...(said.length ? { notice: said.join(' ') } : {}) };
      }
      case '/api/tags/area': {
        // The person's one tap on a tag's area, to confirm the proposal or change it. 
        // Owner only. A change that would carry lines the person filed under the tag answers with their
        // count and the apps of the new area, and changes nothing until the request names that count (sentinel/tag-area.ts).
        const area = str(body.silo, 'area', 20);
        if (!isSilo(area)) throw new HttpError(400, 'unknown area');
        const moveLines = typeof body.moveLines === 'number' && Number.isInteger(body.moveLines) ? body.moveLines : undefined;
        const r = safe(() => changeTagArea(root, str(body.id, 'tag', 60), area, { moveLines }));
        if (r.done) startSweep({ resortAll: true });
        return r;
      }
      case '/api/tags/teach': {
        // Sentences you give a tag (starter or your own) teach it what you mean by it.
        const sent = (Array.isArray(body.examples) ? body.examples : []).filter((e: unknown): e is string => typeof e === 'string');
        const examples = sent.slice(0, 30);
        if (!examples.length) throw new HttpError(400, 'type at least one example sentence');
        const kept = { letGo: 0 };
        const t = safe(() => teachTag(str(body.id, 'tag', 60), examples, root, kept));
        // Teaching changes only the tag layer (its signature), not the area sorter: re-tag, do not re-sort areas.
        startSweep();
        // (silent-drop class): a tag keeps its last 30 examples; what was not read or was let go is said.
        const said: string[] = [];
        if (sent.length > examples.length) said.push(`Only the first ${examples.length} of the ${sent.length} sentences were read.`);
        if (kept.letGo > 0) said.push(`A tag keeps its last 30 examples, so ${kept.letGo} older ${kept.letGo === 1 ? 'example was' : 'examples were'} let go.`);
        return { tag: t, ...(said.length ? { notice: said.join(' ') } : {}) };
      }
      case '/api/tags/delete': {
        // The lines the person ticked into the tag are kept private first (never left to the area's starter tag), and
        // the answer says how many, so the page can tell the person to file them again.
        const r = safe(() => deleteOwnTag(root, str(body.id, 'tag', 60)));
        if (!r.deleted) throw new HttpError(404, 'no such tag');
        startSweep({ resortAll: true });
        // (silent-drop class): the lines kept private are said, so the person files them again.
        return { ok: true, held: r.held, ...(r.held > 0 ? { notice: `${r.held} ${r.held === 1 ? 'line' : 'lines'} you had filed under this tag ${r.held === 1 ? 'is' : 'are'} kept private now, read by no app. File ${r.held === 1 ? 'it' : 'them'} again on the Review page.` } : {}) };
      }
      case '/api/tags/strictness': {
        safe(() => setStrictness(str(body.value, 'strictness', 20) as Strictness, root));
        return tagsView();
      }
      case '/api/tags/second-opinion': {
        // The person's loosening: with it off, tags in everyday areas are decided by the first sorting model alone (pair.ts). Only an explicit true or false changes anything.
        if (body.on !== true && body.on !== false) throw new HttpError(400, 'choose on or off');
        setSecondOpinion(body.on, root);
        return tagsView();
      }
      case '/api/tags/strict-filing': {
        // Strict filing (sentinel/strict-filing.ts): on, nothing is filed to an everyday tag without the person's tap. Off is the person's
        // loosening: only this page's own request does it, and only an explicit true or false changes anything.
        if (body.on !== true && body.on !== false) throw new HttpError(400, 'choose on or off');
        // Off loosens a protection: the explicit confirmation the app uses for turning a protection off, then the
        // owner's proof (Touch ID where it is on; the passphrase on a server). On only makes things stricter and needs neither.
        if (body.on === false) {
          if (body.confirm !== 'turn off') throw new HttpError(400, 'Strict filing stays on: turning it off needs your confirmation.');
          await needYou(body, 'Touch ID did not confirm it, so strict filing stays on.');
        }
        // Changed and written to the decisions chain (the Ledger page) together; if either fails, strict filing is left on and the
        // request is refused.
        const was = strictFilingView(root).on;
        try {
          setStrictFiling(body.on, root);
          appendDecisionRecord(root, 'strict-filing', { on: body.on, was });
        } catch {
          try { setStrictFiling(true, root); } catch { /* unreadable reads as on (strict-filing.ts) */ }
          throw new HttpError(503, 'Shrugbit could not change and record this setting, so strict filing is on. Nothing else changed.');
        }
        startSweep({});
        return tagsView();
      }
      case '/api/tags/automatic-filing': {
        // Automatic filing (sentinel/automatic-filing.ts): the measured configuration, on only by the person's confirmed request.
        // On loosens (lines Shrugbit is sure about are filed without a tap): the explicit confirmation, the owner's proof, and every model the
        // runs used present on this computer; otherwise it stays off and the reason is said plainly. Off is stricter and needs neither.
        // "Return to the measured settings": only while it is on with settings that differ (the person confirmed it on already).
        if (body.measured === true) {
          if (automaticFilingView(root).state !== 'other') throw new HttpError(400, 'Automatic filing is not on with other settings, so nothing was changed.');
          try { returnToMeasured(root); }
          catch { throw new HttpError(503, 'Shrugbit could not change and record these settings, so automatic filing is off. Nothing else changed.'); }
          startSweep({});
          return tagsView();
        }
        if (body.on !== true && body.on !== false) throw new HttpError(400, 'choose on or off');
        if (body.on === true) {
          if (body.confirm !== AUTOMATIC_FILING_CONFIRM) throw new HttpError(400, 'Automatic filing stays off: turning it on needs your confirmation.');
          // The models first, so the owner is not asked for Touch ID for a change that cannot be made here.
          const blocked = await automaticFilingBlocker();
          if (blocked) throw new HttpError(409, blocked);
          await needYou(body, 'Touch ID did not confirm it, so automatic filing stays off.');
          try { turnOnAutomaticFiling(root); }
          catch { throw new HttpError(503, 'Shrugbit could not change and record this setting, so automatic filing is off. Nothing else changed.'); }
        } else {
          try { turnOffAutomaticFiling(root); }
          catch (e) {
            if (e instanceof AutomaticFilingNotSaved) throw new HttpError(503, 'Shrugbit could not save the change. Automatic filing is paused in this window, and Shrugbit keeps trying to save it off; until that works, an app connected through another Shrugbit process may still get lines it filed, and it may start again if Shrugbit restarts. Make room or fix the folder, then turn it off again.');
            throw new HttpError(503, 'Shrugbit turned automatic filing off but could not record the change in your Ledger.');
          }
        }
        startSweep({});
        return tagsView();
      }
      case '/api/tags/zero-question': {
        // The zero-question layer (sentinel/zero-question.ts), default on; the person may turn it off. Only an explicit true or false changes
        // anything; off removes every model label at the next sweep.
        if (body.on !== true && body.on !== false) throw new HttpError(400, 'choose on or off');
        setZeroQuestion(body.on, root);
        startSweep({});
        return tagsView();
      }
      case '/api/tags/app': {
        const tagIds = (Array.isArray(body.tags) ? body.tags : []).filter((t: unknown): t is string => typeof t === 'string');
        const w = compileWhitelist(tagIds, root);
        if (!w.buckets.length) throw new HttpError(400, 'tick at least one tag, or revoke the connection on the Apps page');
        const appId = str(body.id, 'connection', 40);
        // A locked area this app does not hold now (a locked tag ticked, or a ticked tag that has since
        // moved into a locked area) is given only with the person's yes for that very area, then the owner again (needYou), as opening an
        // area takes. Without it nothing changes (rule 3). A lane is left to updateGrantScope, which never opens a closed area for it.
        // Any connection not revoked (paused, ended or expired too), the same set updateGrantScope accepts, so a paused app
        // cannot be given a locked area without the yes that takes effect when it is resumed.
        const cur = loadGrants(root).find(x => x.id === appId && !x.revoked);
        if (cur && !cur.lane && !cur.lanes?.length) {
          const gained = w.silos.filter(s => SILO_INFO[s].posture === 'locked' && !grantSilos(cur).includes(s));
          if (gained.length) {
            const said = Array.isArray(body.lockedAreas) ? body.lockedAreas.filter((s: unknown): s is Silo => isSilo(s)) : [];
            const names = gained.map(s => SILO_INFO[s].label).join(' and ');
            if (!gained.every(s => said.includes(s))) {
              const which = listTags(root).filter(t => w.tags.includes(t.id) && t.buckets.some(b => gained.includes(b.split('/')[0] as Silo))).map(t => t.name).join(', ');
              throw new HttpError(409, `Saving this would let ${cur.vendor} read ${names}, a locked area, through ${which}. Nothing was changed. Confirm it to give that area, or untick ${which}.`);
            }
            await needYou(body, `Touch ID did not confirm it, so ${cur.vendor} was not given ${names}.`);
            appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: `locked area given by tag: ${names} for ${cur.vendor}`, ids: [], bytes: 0, outcome: 'ok' }, root);
          }
        }
        const g = safe(() => updateGrantScope(appId, w, root));
        // An app whitelisted by tag needs a verdict for every sentence: start the tag layer now, not at the next periodic sweep.
        startSweep();
        return { id: g.id, tags: whitelistTags(g.scope, root) };
      }
      case '/api/review/list':
        { const { items: all, batches, quick, selfFiled, askedTotal, fallback, nothingToFile } = reviewQueueFull(1000); const unsorted = await unsortedReport(); return { unsorted, items: all.slice(0, Math.max(1, Math.min(1000, Math.floor(Number(body.limit)) || 50))), total: all.length, wantedTotal: all.filter(x => x.wanted).length, askedTotal, fallback, phones: phoneOnlyLines().map(({ fileId, key, title, text, area }) => ({ fileId, key, title, text, area, where: phoneWhere(title, text, area) })), batches, quick, selfFiled, nothingToFile, sorting: sorting.running, helper: helperView() }; }
      case '/api/review/grid':
        return { columns: reviewGrid().columns.map(c => (c.approve ? c : { ...c, lines: [] })), unsorted: await unsortedReport() };
      case '/api/review/decide-batch': {
        // One answer for lines an app looked for in one area. Only lines that, right now, sit together in one batch
        // the page could have shown: each wanted, each with no sign of a private area, all with the same first choice. What the
        // page sent is a request; a batch that changed meanwhile is refused, and the person answers one by one.
        const raw = Array.isArray(body.lines) ? body.lines : [];
        if (!raw.length || raw.length > 8) throw new HttpError(400, 'send 1 to 8 lines');
        const asked = raw.map((l: unknown) => { const o = obj(l); return { fileId: str(o.fileId, 'note', 200), key: str(o.key, 'sentence', 80) }; });
        // "Approve ticked" for one suggested tag: only lines whose suggestion, right now, is that tag (reviewGrid). Any other
        // line the page sent is skipped and keeps waiting, so a suggestion that changed meanwhile, a locked area or a sensitive tag
        // is never filed by it. The person ticks each line (none is ticked for them); the page sends the ticked ones in groups of 8.
        // A quick start card (`quick` is its id): accepted only while it is, right now, one of the cards the page could show, with every
        // line sent still on it. Any change to the card changes its id, so it is refused. It files under the card's own tag, or holds.
        if (body.quick !== undefined) {
          const id = str(body.quick, 'card', 40);
          if (body.suggested !== undefined) throw new HttpError(400, 'send either a quick start card or a suggested tag, not both');
          const card = reviewQueueFull(1000).quick.find(c => c.id === id);
          if (!card || !asked.every((a: { fileId: string; key: string }) => card.lines.some(l => l.fileId === a.fileId && l.key === a.key))) throw new HttpError(409, 'That card has changed. Nothing was filed. Look at the new cards.');
          const hold = body.hold === true;
          if (hold ? body.tags !== undefined : !(Array.isArray(body.tags) && body.tags.length === 1 && body.tags[0] === card.choice.tag)) throw new HttpError(400, 'a quick start card is filed under its own tag, or kept private');
          const cards = helperCardsOf(asked, hold ? null : [card.choice.tag]);
          safe(() => recordAnswers(root, asked.map((a: { fileId: string; key: string }) => ({ fileId: a.fileId, key: a.key, d: hold ? { hold: true } : { tags: [card.choice.tag] } })), { refuse: 'all' }));
          noteHelperCards(root, cards);
          startSweep();
          return { filed: asked.length, left: reviewQueue(1000).length };
        }
        if (body.suggested !== undefined) {
          const tag = str(body.suggested, 'tag', 100);
          if (body.hold === true || body.tags !== undefined) throw new HttpError(400, 'send either a suggested tag or tags, not both');
          const col = reviewGrid().columns.find(c => c.approve && c.tag === tag);
          const ok = new Set((col?.lines ?? []).map(l => `${l.fileId}|${l.key}`));
          const inColumn = asked.filter((a: { fileId: string; key: string }) => ok.has(`${a.fileId}|${a.key}`));
          // A ticked line whose words appear again in its note with a copy that may be private is skipped and keeps waiting.
          const dupOut = refusedAnswers(root, inColumn.map((a: { fileId: string; key: string }) => ({ fileId: a.fileId, key: a.key, d: { tags: [tag] } })));
          const take = inColumn.filter((_: unknown, i: number) => !dupOut.has(i));
          const cards = helperCardsOf(take, [tag]);
          // One tap on a column approves many machine suggestions at once; it teaches nothing (a lesson comes only from a tap on one line).
          if (take.length) safe(() => recordAnswers(root, take.map((a: { fileId: string; key: string }) => ({ fileId: a.fileId, key: a.key, d: { tags: [tag] } })), { refuse: 'all' }));
          noteHelperCards(root, cards);
          startSweep();
          return { filed: take.length, skipped: asked.length - take.length, ...(dupOut.size ? { notice: `${dupOut.size} ticked ${dupOut.size === 1 ? 'line was' : 'lines were'} not filed: ${dupOut.size === 1 ? 'its words appear' : 'their words appear'} again in the same note, and one copy may be private. Answer ${dupOut.size === 1 ? 'it' : 'them'} on its own card.` } : {}) };
        }
        const together = reviewQueueFull(1000).batches.find(b => asked.every((a: { fileId: string; key: string }) => b.lines.some(l => l.fileId === a.fileId && l.key === a.key)));
        if (!together) throw new HttpError(409, 'Those lines no longer wait together. Answer them one by one.');
        let d: Parameters<typeof recordUser>[3];
        if (body.hold === true) d = { hold: true };
        else {
          const known = new Set(listTags(root).map(t => t.id));
          const chosen = Array.isArray(body.tags) ? body.tags.filter((t: unknown): t is string => typeof t === 'string') : [];
          if (!chosen.length || chosen.length > 3 || chosen.some((t: string) => !known.has(t))) throw new HttpError(400, 'unknown tag');
          d = { tags: chosen };
        }
        const cards = helperCardsOf(asked, d && Array.isArray(d.tags) ? d.tags : null);
        // An answer for several lines together teaches nothing (a lesson comes only from a tap on one line).
        safe(() => recordAnswers(root, asked.map((a: { fileId: string; key: string }) => ({ fileId: a.fileId, key: a.key, d })), { refuse: 'all' }));
        noteHelperCards(root, cards);
        startSweep();
        return { filed: asked.length, left: reviewQueue(1000).length };
      }
      case '/api/review/file-phones': {
        // Only lines that qualify right now are filed, each in the area the sorter put it in: what the page sent is a request.
        const asked = new Set((Array.isArray(body.lines) ? body.lines : []).slice(0, 1000).map((l: unknown) => { const o = obj(l); return `${str(o.fileId, 'note', 200)}|${str(o.key, 'sentence', 80)}`; }));
        const askedLines = phoneOnlyLines().filter(x => asked.has(`${x.fileId}|${x.key}`));
        // A phone line whose words appear again in its note with a copy that may be private is not filed; it is said.
        const dupOut = refusedAnswers(root, askedLines.map(x => ({ fileId: x.fileId, key: x.key, d: { silo: x.silo } })));
        const lines = askedLines.filter((_, i) => !dupOut.has(i));
        // Marked as a bulk answer (state.ts UserDecision.bulk): with strict filing on, the tag such an area stands for waits for a tap on the
        // line's own card (analyze.ts tagsFor, the strict-filing choke point); apps given areas read it as before.
        if (lines.length) safe(() => recordAnswers(root, lines.map(x => ({ fileId: x.fileId, key: x.key, d: { silo: x.silo, sub: x.sub, bulk: true as const } })), { refuse: 'all' }));
        startSweep();
        return { filed: lines.length, ...(dupOut.size ? { notice: `${dupOut.size} ${dupOut.size === 1 ? 'line was' : 'lines were'} not filed: ${dupOut.size === 1 ? 'its words appear' : 'their words appear'} again in the same note, and one copy may be private. Answer ${dupOut.size === 1 ? 'it' : 'them'} on the note's page.` } : {}) };
      }
      case '/api/review/nothing-to-file/back': {
        // One tap brings a "nothing to file" line back as a normal card. Nothing is filed; only the person's page may ask.
        const fileId = str(body.fileId, 'note', 200);
        const key = str(body.key, 'sentence', 80);
        if (!bringBackNothingToFile(root, fileId, key)) throw new HttpError(404, 'That line is not in the nothing to file list. Nothing was changed.');
        return { ok: true };
      }
      case '/api/review/decide': {
        const fileId = str(body.fileId, 'note', 200);
        const key = str(body.key, 'sentence', 80);
        const f = listContext(root).find(x => x.id === fileId);
        const analysis = f ? analyzeFile(f, root) : null;
        if (!analysis || !analysis.byKey.get(key)) throw new HttpError(404, 'not found');
        // A question that stood for several lines of this note (a batch): every one of them, and only lines of this note.
        const keys = Array.isArray(body.keys) ? [...new Set([key, ...body.keys.filter((k: unknown): k is string => typeof k === 'string')])] : [key];
        if (keys.length > 8 || keys.some(k => !analysis.byKey.get(k))) throw new HttpError(400, 'those lines are not all in this note');
        // The same test as the batch route: only lines the review queue is asking about right now can be filed under a tag or an area.
        // What the page sent is a request; a line a rule locked, a secret, a note kept private or a line nobody is asking about is refused
        // and nothing is filed. "Keep private" (hold) only makes a line stricter, so it needs no such test.
        const queue = reviewQueueFull(100_000).items;
        const mustWait = () => {
          const waiting = new Set<string>();
          for (const it of queue) {
            waiting.add(`${it.fileId}|${it.key}`);
            for (const l of it.lines ?? []) waiting.add(`${it.fileId}|${l.key}`);
            for (const c of it.also ?? []) waiting.add(`${c.fileId}|${c.key}`);
          }
          if (keys.some(k => !waiting.has(`${fileId}|${k}`))) throw new HttpError(409, 'That line is not waiting for an answer, so it cannot be filed under a tag. Nothing was filed.');
        };
        // A line with a sign of a private area: filed under a tag one line per tap. Its question files this line only, never
        // the other lines of a batch or its copies in other notes (each comes back as its own card). "Keep private" still covers them all.
        const here = queue.find(x => x.fileId === fileId && x.key === key);
        const oneLine = !!here?.oneLine || queue.some(x => x.fileId === fileId && keys.includes(x.key) && x.oneLine);
        if (oneLine && body.hold !== true && keys.length > 1) throw new HttpError(409, 'A line that may be private is filed one at a time. Nothing was filed.');
        // Several lines in one answer only when they are the lines this card showed together (its batch). A request
        // naming any other waiting line of the note is refused and nothing is filed; "Keep private" still covers them all.
        if (body.hold !== true && keys.length > 1) {
          const shown = new Set([here?.key, ...(here?.lines ?? []).map(l => l.key)].filter((k): k is string => !!k));
          if (!here || keys.some(k => !shown.has(k))) throw new HttpError(409, 'Those lines were not asked about together, so they are answered one at a time. Nothing was filed.');
        }
        // The same sentence more than once in this note shares one decision. When any occurrence shows a sign of a private
        // area, or the note shows a lock and the occurrences differ in what they follow, one answer would file the private occurrence with
        // the plain one: refused under a tag or an area; "Keep private" still covers it.
        if (body.hold !== true) {
          const tagsById = new Map(listTags(root).map(t => [t.id, t]));
          // The shared rule (sentinel/one-answer.ts), the same one every other writer of an answer uses.
          if (keys.some(k => !oneAnswerCoversAll(analysis, k, tagsById))) throw new HttpError(409, ONE_ANSWER_REFUSED);
        }
        // The copies of this line in other notes that its question stood for (and said so): the same answer for each. F3:
        // never a copy that shows a sign of a private area, or whose note shows a lock anywhere; each such copy comes back as its own card.
        // "Keep private" still covers every copy.
        const copies = body.hold === true ? here?.also ?? [] : oneLine ? [] : (here?.also ?? []).filter(copyOk);
        const all = (d: Parameters<typeof recordUser>[3]) => [...keys.map(k => ({ fileId, key: k, d })), ...copies.map(c => ({ fileId: c.fileId, key: c.key, d }))];
        // The lines that carry a helper card now, with what the person is about to choose: labelled cards for the standing rule's calibration.
        const cards = helperCardsOf(all({}).map(x => ({ fileId: x.fileId, key: x.key })), body.hold !== true && Array.isArray(body.tags) ? body.tags.filter((t: unknown): t is string => typeof t === 'string') : null);
        if (body.hold === true) recordUserMany(root, all({ hold: true }));
        else if (Array.isArray(body.tags)) {
          // Your answer: the tags this sentence carries. It decides the sentence's area too, and teaches the tag layer.
          const known = new Set(listTags(root).map(t => t.id));
          const chosen = body.tags.filter((t: unknown): t is string => typeof t === 'string');
          if (!chosen.length || chosen.length > 3 || chosen.some((t: string) => !known.has(t))) throw new HttpError(400, 'unknown tag');
          mustWait();
          // Only a tap that answers one line teaches; a card standing for several lines (a batch) teaches nothing.
          const plan = keys.length === 1 ? learnPlan(keys.map(k => ({ fileId, key: k }))) : [];
          safe(() => recordAnswers(root, all({ tags: chosen }), { refuse: 'all' }));
          learnFromTaps(plan, chosen, here?.suggest?.tag);
        } else {
          const bucket = str(body.bucket, 'tag', 60);
          if (!isBucket(bucket)) throw new HttpError(400, 'unknown tag');
          mustWait();
          const [silo, sub] = bucket.split('/') as [Silo, string];
          safe(() => recordAnswers(root, all({ silo, sub }), { refuse: 'all' }));
        }
        noteHelperCards(root, cards);
        startSweep();
        return { left: reviewQueue(1000).length };
      }
      case '/api/owner/get':
        return { names: ownerNames(root) };
      case '/api/owner/set': {
        const names = typeof body.names === 'string' ? body.names.split(',') : [];
        // (silent-drop class): every name typed is read (up to 1,000 entries); more than three different names is refused
        // with a plain sentence (setOwnerNames), never cut to the first ten in silence.
        if (names.length > 1000) throw new HttpError(400, 'give at most three names');
        return { names: safe(() => setOwnerNames(names, root)) };
      }
      case '/api/tidy/list': {
        // Copies, one-offs that have passed, and notes with nothing lasting: offered, never removed without the person.
        const t = tidySuggestions(root);
        return { items: t.items, notes: t.notes, trash: listTrash(root).slice(0, 20) };
      }
      case '/api/tidy/trash': {
        const ids = (Array.isArray(body.ids) ? body.ids : []).filter((x: unknown): x is string => typeof x === 'string').slice(0, 1000);
        let moved = 0;
        const trashed: string[] = [];
        for (const id of ids) if (safe(() => trashItem(id, root))) { moved++; trashed.push(id); }
        forgetInLastImport(root, trashed);
        return { moved };
      }
      case '/api/tidy/keep':
        return { kept: keepNotes((Array.isArray(body.keys) ? body.keys : []).filter((x: unknown): x is string => typeof x === 'string').slice(0, 1000), root) };
      case '/api/trash/restore': {
        const id = safe(() => restoreItem(str(body.name, 'name', 300), root));
        if (!id) throw new HttpError(404, 'not found');
        return { id };
      }
      case '/api/review/keep-note-private': {
        // One tap for a whole note: no app reads any of it. Undone by choosing a sharing level for it on the Notes page.
        safe(() => updateItem(str(body.fileId, 'note', 200), { share: 'private' }, root));
        return { left: reviewQueue(1000).length };
      }
      case '/api/ledger/verify': {
        const sp = sentinelPaths(root);
        const d = readChain(sp.decisions);
        const e = readChain(sp.egress);
        return {
          decisions: { entries: d.entries.length, ok: d.ok, brokenAt: d.brokenAt, reason: d.reason, unfinished: d.torn ? 1 : 0, skipped: d.skipped },
          egress: { entries: e.entries.length, ok: e.ok, brokenAt: e.brokenAt, reason: e.reason, unfinished: e.torn ? 1 : 0, skipped: e.skipped },
          access: (({ ok, entries, reads, days, since, before, brokenAt, reason, torn, skipped }) => ({ ok, entries, reads, days, since, before, brokenAt, reason, unfinished: torn ? 1 : 0, skipped }))(accessChainStatus(root)),
        };
      }
      case '/api/silo/status':
        return { ...sorting };
      case '/api/me/silo': {
        const raw = body.silo === '' || body.silo === null ? null : str(body.silo, 'silo', 20);
        if (raw !== null && !isSilo(raw)) throw new HttpError(400, 'unknown silo');
        const f = safe(() => updateItem(str(body.id, 'id', 200), { silo: raw as Silo | null, siloBy: 'user' }, root));
        return { id: f.id, silo: f.silo, effective: f.effectiveSilo };
      }
      case '/api/grants/preview': {
        const silos = Array.isArray(body.silos) ? body.silos.filter((x): x is Silo => isSilo(x)) : undefined;
        const mode = body.mode === 'answers' ? 'answers' : 'read';
        const buckets = Array.isArray(body.buckets) && body.buckets.length ? body.buckets.filter((x): x is string => typeof x === 'string').slice(0, 100) : undefined;
        const tagIds = Array.isArray(body.tags) && body.tags.length ? body.tags.filter((x: unknown): x is string => typeof x === 'string' && /^[a-z0-9-]{1,60}$/.test(x)).slice(0, 60) : undefined;
        const pv = previewScope(listContext(root), {
          kinds: (Array.isArray(body.kinds) ? body.kinds : []) as ContextKind[],
          shares: (Array.isArray(body.shares) ? body.shares : []).filter((x): x is Share => x === 'personal' || x === 'public'),
          silos, mode, buckets, ...(tagIds ? { tags: tagIds } : {}),
        }, str(body.vendor ?? 'this app', 'app name', 60), root);
        return { ...pv, bySilo: pv.bySilo.map(x => ({ ...x, label: SILO_INFO[x.silo].label })) };
      }
      case '/api/grants/sheet': {
        // The connect sheet's two columns for one preset, from the same gate a real connection uses. Read-only: it creates nothing.
        const p = getPreset(str(body.preset, 'preset', 30));
        if (!p) throw new HttpError(400, 'unknown preset');
        const ex = sheetExamples(listContext(root), { kinds: p.kinds, shares: p.shares, silos: p.silos, mode: p.mode }, root);
        // Belt and braces: a sentence that holds an Iron Chest value is never shown, even to the person on this page.
        return { ...ex, sees: ex.sees.filter(x => chestHits(x.text, root).length === 0) };
      }
      case '/api/grants/rehearse': {
        // "See what it can't get" (connect/rehearse.ts): the owner runs four reads through this app's own connection, in this process, and
        // sees three refusals and one allowed read, masked. An owner route like every /api call (browser key or session, own Origin, refused
        // while locked); a request that carries an app's key is refused before it gets here. Each read is logged in the access log as the
        // owner's rehearsal (connect/owner-rehearsal.ts), never as the app reading, and the Ledger page lists it as such.
        try { return await rehearse(root, str(body.id, 'connection', 40)); } catch (e) {
          if (e instanceof NoSuchConnection) throw new HttpError(404, e.message);
          throw e;
        }
      }
      case '/api/slice/revert': {
        const st = safe(() => revertSlice(str(body.grantId, 'connection', 40), Number(body.version), root));
        return { version: st.version };
      }
      case '/api/slice/remove': {
        // Only a damaged slice: one that reads correctly is emptied or restored instead (slices.ts removeDamagedSlice).
        safe(() => removeDamagedSlice(str(body.grantId, 'connection', 40), root));
        return { removed: true };
      }
      case '/api/slice/clear': {
        const st = safe(() => clearSlice(str(body.grantId, 'connection', 40), root));
        return { version: st?.version ?? 0 };
      }
      case '/api/slice/promote': {
        const grantId = str(body.grantId, 'connection', 40);
        const grant = loadGrants(root).find(g => g.id === grantId);
        if (!grant) throw new HttpError(404, 'not found');
        const sentLines = (Array.isArray(body.lines) ? body.lines : []).filter((x): x is string => typeof x === 'string').map(x => x.trim()).filter(Boolean);
        const lines = sentLines.slice(0, 50);
        if (lines.length === 0) throw new HttpError(400, 'choose at least one line');
        const level = body.share === 'private' ? 'private' : 'personal';
        let added = 0, long = 0;
        for (const text of lines) {
          if (text.length > 300) { long++; continue; }
          const clean = text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '');
          addItem({ kind: inferKind('', {}, clean), text: clean, share: level, source: `slice:${grant.vendor}`.slice(0, 60) }, root);
          added++;
        }
        // (silent-drop class): lines past the first 50, lines over 300 characters and a share level other than asked are said.
        const said: string[] = [];
        if (sentLines.length > lines.length) said.push(`Only the first 50 of the ${sentLines.length} lines were read.`);
        if (long) said.push(`${long} ${long === 1 ? 'line is' : 'lines are'} over 300 characters and ${long === 1 ? 'was' : 'were'} not copied.`);
        if (typeof body.share === 'string' && body.share !== level) said.push(`They were saved as ${level}, not ${body.share.slice(0, 20)}.`);
        return { added, ...(said.length ? { notice: said.join(' ') } : {}) };
      }
      case '/api/tour/add': {
        madeUp();
        const step = body.step === 'private' ? 'private' : body.step === 'fact' ? 'fact' : null;
        if (!step) throw new HttpError(400, 'unknown step');
        return safe(() => tourAdd(step, str(body.text, 'text', 1000), root));
      }
      case '/api/tour/preview':
        return tourPreview(root);
      case '/api/tour/connect':
        madeUp();
        try { return await tourConnect(root, opts.mcpPort, tour); } catch (e) { throw new HttpError(400, (e as Error).message); }
      case '/api/tour/revoke':
        try { return await tourRevoke(root, opts.mcpPort, tour); } catch (e) { throw new HttpError(400, (e as Error).message); }
      case '/api/tour/prove':
        madeUp();
        return safe(() => tourProve(root));
      case '/api/practice/open': {
        // Opens the practice vault: here already when this is one, else its own process on its own ports.
        const where = ['/', '/demo', '/tour', '/ask'].includes(String(body.path)) ? String(body.path) : '/';
        if (practice) return { url: where };
        try {
          // The way back names THIS vault's own host: that is where this browser holds its key, so the link lands signed in. Plain
          // localhost holds none, and a link there is a 401 page. The host is a name, never the key.
          const r = await openPractice({ mainUrl: ownHost ? `http://${ownHost}` : `http://localhost:${opts.port}` });
          // The practice vault has its own key: this Shrugbit hands it to the browser through the open link, only once it is shown
          // to be the practice vault's own process on that port.
          const made = await ownerLink(r.home, where);
          if (!('url' in made) || made.port !== r.port) throw new Error('The practice vault could not be confirmed on its port, so your browser was not given its key. Try again in a moment.');
          // The browser is sent straight to the practice vault's own host (it holds that vault's key there). The link on plain localhost
          // is a move from one site to another, which the server turns back at the front page (a 401 page with no way on);
          // the own host's /open is the one cross-site entry it lets through, and it still needs the key in the link.
          const pHost = readLocalHost(r.home);
          return { url: pHost ? made.url.replace(`http://localhost:${made.port}/`, `${localOrigin(pHost, made.port)}/`) : made.url, started: r.started };
        } catch (e) { throw new HttpError(409, (e as Error).message); }
      }
      case '/api/tour/summary':
        return tourSummary(root);
      case '/api/tour/reset':
        return tourReset(root, tour);
      case '/api/me/trash': {
        // The name of the Trash entry comes back so the page can offer Put back where the note was (restore takes that name).
        const before = new Set(listTrash(root).map(t => t.name));
        if (!trashItem(str(body.id, 'id', 200), root)) throw new HttpError(404, 'not found');
        forgetInLastImport(root, [String(body.id)]);
        // This note's own entry ends with its file name, so a removal of another note at the same instant is never picked.
        const id = String(body.id);
        const fresh = listTrash(root).filter(t => !before.has(t.name));
        const moved = fresh.find(t => t.name.endsWith(`-${id}.md`)) ?? (fresh.length === 1 ? fresh[0] : undefined);
        return { ok: true, name: moved ? moved.name : null };
      }
      case '/api/inbox/approve': {
        const f = safe(() => approveProposal(str(body.id, 'id', 40), share(body.share), root));
        return { id: f.id };
      }
      case '/api/inbox/reject':
        if (!rejectProposal(str(body.id, 'id', 40), root)) throw new HttpError(404, 'not found');
        return { ok: true };
      case '/api/export/preview': {
        const preset = str(body.preset, 'preset', 20) as Preset;
        if (!['device', 'shareable', 'public'].includes(preset)) throw new HttpError(400, 'unknown preset');
        const budget = Number(body.budget);
        if (!Number.isInteger(budget) || budget < 200 || budget > 50_000) throw new HttpError(400, 'size must be 200 to 50000 tokens');
        const audience = str(body.audience ?? 'this assistant', 'audience', 80);
        const c = composeExport(analyzeVault(root), preset, { maxTokens: budget, audience, closed: closedAreas(root) });
        try { guardEgress(c.markdown, 'export preview', root); } catch { throw new HttpError(409, 'The export would have included something from your Iron Chest, so it was stopped. See the Chest page.'); }
        // EX-F2: the preview carries the whole export to the page, where Copy moves it on; it is recorded like the download,
        // and the record comes first (a log that cannot be written stops the preview).
        appendAccess({ grantId: null, vendor: `preview for ${oneLine(audience).slice(0, 60) || 'this assistant'}`, surface: 'export', action: `export preview ${preset}`, ids: c.receipt.included.map(i => i.id), bytes: Buffer.byteLength(c.markdown), outcome: 'ok' }, root);
        return { markdown: c.markdown, receipt: c.receipt };
      }
      case '/api/grants/create': {
        const terms = typeof body.terms === 'object' && body.terms !== null ? body.terms as Record<string, unknown> : {};
        const retention = Number(terms.retentionDays ?? 30);
        const { grant, token } = safe(() => createGrant({
          vendor: str(body.vendor, 'app name', 60),
          kinds: (Array.isArray(body.kinds) ? body.kinds : []) as ContextKind[],
          shares: (Array.isArray(body.shares) ? body.shares : []) as Share[],
          days: Number(body.days ?? 30),
          allowProposals: body.allowProposals === true,
          // Omitted means off: asking is on only when the page or caller says so in so many words.
          allowAnswers: body.allowAnswers === true,
          silos: Array.isArray(body.silos) ? body.silos.filter((x): x is Silo => isSilo(x)) : undefined,
          buckets: Array.isArray(body.buckets) && body.buckets.length ? body.buckets.filter((x): x is string => typeof x === 'string') : undefined,
          mode: body.mode === 'answers' ? 'answers' : 'read',
          allowSlice: body.allowSlice === true,
          preset: typeof body.preset === 'string' && body.preset ? body.preset.slice(0, 30) : undefined,
          terms: {
            noTraining: terms.noTraining !== false,
            noResale: terms.noResale !== false,
            retentionDays: Number.isInteger(retention) && retention >= 0 && retention <= 3650 ? retention : 30,
          },
        }, root));
        const { tokenHash: _hidden, ...publicGrant } = grant;
        void _hidden;
        return { grant: publicGrant, token, kit: connectKit({ mcpUrl: `http://127.0.0.1:${opts.mcpPort}/mcp`, token, projectDir: process.cwd(), home: root }) };
      }
      case '/api/lanes/create': {
        // A lane for one thread of an agent (connect/lanes.ts), or several lanes on one address (soft lanes). Only the
        // locked areas a lane is for may be opened, and only those the person ticked.
        const agent = str(body.agent, 'agent name', 40);
        const open = Array.isArray(body.open) ? body.open : [];
        if (open.some((x: unknown) => typeof x !== 'string' || !isSilo(x))) throw new HttpError(400, 'unknown area');
        const ids: unknown[] = Array.isArray(body.lanes) ? body.lanes : [str(body.lane, 'lane', 20)];
        if (!ids.length || ids.some(x => !isLaneId(x))) throw new HttpError(400, 'unknown lane');
        const lanes = ids as Parameters<typeof softLanesInput>[0];
        const beyond = (open as Silo[]).filter(s => !lanes.some(l => laneTemplate(l)!.mayOpen.includes(s)));
        if (beyond.length) throw new HttpError(400, `no lane chosen here reads ${beyond.map(s => SILO_INFO[s].label).join(', ')}`);
        const input = safe(() => (Array.isArray(body.lanes) ? softLanesInput(lanes, agent, { open: open as Silo[] }) : laneInput(lanes[0], agent, { open: open as Silo[] })));
        const { grant, token } = safe(() => createGrant(input, root));
        const { tokenHash: _hidden, ...publicGrant } = grant;
        void _hidden;
        const at = grant.lane && isLaneId(grant.lane) ? lanePath(grant.lane) : '/mcp';
        const base = pub ? pub.origin : `http://127.0.0.1:${opts.mcpPort}`;
        const online = pub ? null : phone?.status().url ? `${phone.status().url}${at}` : null;
        return { grant: publicGrant, token, url: `${base}${at}`, online };
      }
      case '/api/lanes/remove': {
        const id = str(body.id, 'id', 40);
        const lane = str(body.lane, 'lane', 20);
        const what = safe(() => removeLane(id, lane, root));
        if (what === 'revoked') dropGrantTokens(id, root);
        // Its standing answers go with it, so a lane of that name added later starts with cards again.
        // Matching is by lane already, so a wallet that cannot be read here (locked) leaves nothing that answers a removed lane.
        try { dropLaneRules(root, id, lane); } catch { /* see above */ }
        return { ok: true, revoked: what === 'revoked' };
      }
      case '/api/asks/answer': {
        const id = str(body.id, 'id', 64);
        const decision = str(body.decision, 'decision', 10);
        if (decision !== 'yes' && decision !== 'not-now' && decision !== 'never') throw new HttpError(400, 'choose an answer');
        const areas = Array.isArray(body.areas) ? (body.areas as unknown[]).filter(isSilo) : undefined;
        const days = typeof body.days === 'number' ? body.days : undefined;
        return { ok: true, ...safe(() => answerAsk(id, { decision, days, areas }, root)) };
      }
      case '/api/asks/end': {
        const id = str(body.id, 'id', 64);
        const silo = str(body.silo, 'silo', 20);
        if (!isSilo(silo)) throw new HttpError(400, 'unknown area');
        safe(() => endLease(id, silo, root));
        return { ok: true };
      }
      case '/api/grants/add-area': {
        // The person's own tap on the Apps page: one everyday area added to one connection that reads by area. Never a locked
        // area (those open only through a lane or the app's own request, each with its own box), never an area the person closed
        // for every app, never a connection that reads by tag, by bucket or answers only. Logged like the person's other acts.
        const id = str(body.id, 'connection', 40);
        const silo = str(body.silo, 'area', 20);
        if (!isSilo(silo) || SILO_INFO[silo].posture === 'locked') throw new HttpError(400, 'That area can only be opened when a connection is made, with its own box ticked.');
        if (closedView(root).areas.some(a => a.silo === silo)) throw new HttpError(409, `${SILO_INFO[silo].label} is closed for every app. Open it on the Profile page first.`);
        const g = loadGrants(root).find(x => x.id === id && grantActive(x));
        if (!g || g.scope.tags || g.scope.buckets || g.lane || g.lanes?.length || (g.mode ?? 'read') !== 'read') throw new HttpError(404, 'no active connection that reads by area');
        const u = safe(() => updateGrantScope(id, { silos: [...new Set([...grantSilos(g), silo])] }, root));
        appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: `area added: ${SILO_INFO[silo].label} for ${g.vendor}`, ids: [], bytes: 0, outcome: 'ok' }, root);
        return { id: u.id, silos: grantSilos(u) };
      }
      case '/api/grants/remove-area': {
        // Stricter only: one everyday area taken away from a connection; at least one area stays.
        const id = str(body.id, 'connection', 40);
        const silo = str(body.silo, 'area', 20);
        if (!isSilo(silo)) throw new HttpError(400, 'unknown area');
        const g = loadGrants(root).find(x => x.id === id && grantActive(x));
        if (!g || g.scope.tags || g.lane || g.lanes?.length) throw new HttpError(404, 'no active connection that reads by area');
        const left = grantSilos(g).filter(s => s !== silo);
        if (!left.length) throw new HttpError(400, 'An app needs at least one area. To stop it reading anything, revoke it.');
        const u = safe(() => updateGrantScope(id, { silos: left, ...(g.scope.buckets ? { buckets: g.scope.buckets } : {}) }, root));
        appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: `area removed: ${SILO_INFO[silo].label} for ${g.vendor}`, ids: [], bytes: 0, outcome: 'ok' }, root);
        return { id: u.id, silos: grantSilos(u) };
      }
      case '/api/grants/revoke':
      {
        const id = str(body.id, 'id', 40);
        try { if (!revokeGrant(id, root)) throw new HttpError(404, 'no active connection with that id'); } catch (e) {
          if (!(e instanceof RevokeNotSaved)) throw e;
          // Not saved: said plainly, with whether the app is stopped, and its sign-in keys go as on any revoke.
          try { dropGrantTokens(id, root); } catch { /* said below either way */ }
          throw new HttpError(503, e.message);
        }
        dropGrantTokens(id, root);
        return { ok: true };
      }
      case '/api/panic': {
        // Lock everything: every connection paused at once, then the vault locked when it is encrypted. Logged first,
        // because the log is sealed with the vault. Nothing is deleted: Resume lets the apps back in, unlocking opens the vault.
        // Phone access closes its door first (synchronously; Tailscale's side finishes in the background).
        if (phone?.isOn()) void phone.stop('Lock everything');
        // If the connections cannot be written (a damaged file, a full disk), the vault still locks and the stop is kept for
        // the next opening: until 2026-11-06 the error ended the request first and the vault stayed open.
        let paused = 0;
        let later = false;
        // How many of those are an agent's lanes, which the simple view folds away: counted in the same loop
        // and lock as the pause (grants.ts pauseAllGrantsCounted), so the reply can say how many the person will not see listed.
        let lanes = 0;
        try { ({ paused, lanes } = pauseAllGrantsCounted(root)); } catch { later = true; try { pauseAllAtNextOpening(root); } catch { /* it locks anyway */ } }
        try { appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'lock everything', ids: [later ? 'connections to be paused at the next opening' : `${paused} connection${paused === 1 ? '' : 's'} paused`], bytes: 0, outcome: 'ok' }, root); } catch { /* the lock comes first */ }
        // Standby: the person's own server is told before the vault locks (the standby settings are sealed with
        // it), waiting at most two seconds; if it did not answer, the reply says so plainly and the next opening tells it.
        let standby: { on: boolean; told: boolean; message: string } = { on: false, told: true, message: '' };
        try {
          const { standbyPanic } = await import('./standby/sync.js');
          const { homeWire } = await import('./standby/command.js');
          standby = await standbyPanic(root, opts.standbyWire ?? (() => homeWire(root)), new Date(), undefined, { holdAll: later });
        } catch (e) { standby = { on: true, told: false, message: `Standby server not told (${(e as Error).message.slice(0, 120)}): its copy stays readable until the opening ends or you press Close now there.` }; }
        const vs = vaultStatus(root);
        closeVault('lock everything');
        const sb = standby.on ? { standby: { told: standby.told, message: standby.message } } : {};
        const shownLater = later ? 0 : lanes;
        // Only when some were lanes, so a vault without lanes gets the same reply as before (tests/panic.test.ts pins it).
        const ln = shownLater ? { lanes: shownLater } : {};
        return process.env.SHRUGBIT_HARD_LOCK === '1' ? { paused, ...ln, locked: vs.encrypted, restarting: true, ...sb } : { paused, ...ln, locked: vs.encrypted, ...sb };
      }
      case '/api/panic/resume': {
        const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, 500) : 'all';
        // Counted as resumed only when the app can read again; the paused ones that cannot are named for the page to say so.
        const { resumed, cannot } = resumeGrantsDetail(ids, root);
        appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'resume connections', ids: [`${resumed} resumed`, ...(cannot.length ? [`${cannot.length} could not`] : [])], bytes: 0, outcome: 'ok' }, root);
        return cannot.length ? { resumed, cannot: cannot.map(c => c.vendor) } : { resumed };
      }
      case '/api/backup': {
        // The whole vault (notes, Trash, Iron Chest, profile, tags, settings, logs), sealed under the passphrase.
        // App connections only when asked for: a restore after a lost laptop must not quietly switch every app back on.
        const pass = str(body.passphrase, 'passphrase', 1000);
        // Never a common one, as on the command line: the backup file is what a thief copies and guesses at offline.
        const weakBackup = weakPassphrase(pass);
        if (weakBackup) throw new HttpError(400, `${weakBackup} Nothing was saved.`);
        const t0 = performance.now();
        const { blob, manifest } = safe(() => makeBackup(root, pass, { withConnections: body.withConnections === true }));
        const ms = Math.round(performance.now() - t0);
        const buf = Buffer.from(blob);
        const probes = listContext(root).flatMap(f => [f.title, f.body.slice(0, 24)]).filter(x => x.length >= 6);
        const found = probes.filter(p => buf.includes(p)).length;
        const notes = manifest.files.filter(f => f.path.startsWith('context/')).length;
        appendAccess({ grantId: null, vendor: 'encrypted backup (download)', surface: 'export', action: 'backup', ids: [`${manifest.files.length} files`], bytes: blob.length, outcome: 'ok' }, root);
        return {
          b64: buf.toString('base64'), bytes: blob.length, files: manifest.files.length, notes, withConnections: manifest.withConnections,
          unreadable: manifest.unreadable, ms, headHex: buf.subarray(0, 24).toString('hex'), titlesChecked: probes.length, titlesFound: found,
        };
      }
      case '/api/backup/verify': {
        // Opens a backup in memory and checks every file against its checksum. Nothing is written.
        const pass = str(body.passphrase, 'passphrase', 1000);
        const raw = Buffer.from(str(body.b64, 'backup', 96 * 1024 * 1024), 'base64');
        const c = safe(() => verifyBackup(new Uint8Array(raw), pass));
        return { counts: c.counts, files: c.manifest.files.length, bytes: c.bytes, created: c.manifest.created, sourceEncrypted: c.manifest.sourceEncrypted, withConnections: c.manifest.withConnections, unreadable: c.manifest.unreadable };
      }
      case '/api/market/profile': {
        const budgets: Record<string, number> = {};
        if (body.budgets && typeof body.budgets === 'object') {
          for (const [k, v] of Object.entries(body.budgets as Record<string, unknown>)) budgets[k] = Number(v);
        }
        safe(() => market.updateProfile({ budgets, region: typeof body.region === 'string' ? body.region : undefined }, root));
        return { ok: true };
      }
      case '/api/market/credentials':
        // A plain refusal when the person has not stated a region yet.
        return { unused: safe(() => market.issueCredentials(5, root)) };
      case '/api/market/respond':
        return safe(() => market.respondToOffer(str(body.offerId, 'offer', 40), root));
      case '/api/market/signal':
        return safe(() => market.postSignal(str(body.category, 'category', 20), Number(body.floor), root));
      case '/api/market/pack':
        return { added: safe(() => market.addPack(str(body.packId, 'pack', 40), root)) };
      // Phone access (src/phone): turned on and off, and new connections allowed, only from this Shrugbit's own pages or `shrugbit phone`.
      case '/api/phone/status':
        return phoneCall(p => p.status());
      case '/api/phone/start':
        return phoneCall(p => p.start(typeof body.passphrase === 'string' ? body.passphrase : undefined, body.duration));
      case '/api/phone/stop':
        return phoneCall(p => p.stop());
      case '/api/phone/extend':
        // "Keep it on 1 more hour": a POST from this app's own page with the browser key, checked above like Start (a GET never reaches here).
        return phoneCall(p => p.extend());
      case '/api/phone/allow':
        return phoneCall(p => p.allow());
      case '/api/phone/close':
        return phoneCall(p => p.closeWindow());
      // Face ID for approving on the phone (src/phone/faceid.ts): added and removed only here, by the person at this Mac (a finger where Touch ID is on, else the passphrase).
      case '/api/phone/faceid/enroll':
        return phoneCall(p => p.faceIdEnroll(body.name, () => needFingerOrPassphrase(body)));
      case '/api/phone/faceid/remove':
        return phoneCall(p => p.faceIdRemove(body.id, () => needFingerOrPassphrase(body)));
      case '/api/phone/faceid/cancel':
        return phoneCall(p => p.faceIdCancel());
      // EXPERIMENTAL (src/phone/ask-link.ts): approving one app's ask on the phone with Face ID. On takes the same proof as adding Face ID; off takes none.
      case '/api/phone/ask-link':
        return phoneCall(async () => {
          if (body.on === true) await needFingerOrPassphrase(body);
          setAskLink(body.on === true, root);
          logPhone(root, `phone ask link: turned ${body.on === true ? 'on' : 'off'} on this Mac`, 'ok');
          return { on: askLinkOn(root) };
        });
      case '/api/phone/keep-awake':
        return phoneCall(p => p.keepAwake(body.on === true));
      // The Guard page (src/ui/guard.ts): approving a held address takes one click per address; only an address Guard held
      // for that tool server can be approved, and nothing is ever approved by being held.
      case '/api/guard/approve': {
        const server = str(body.server, 'tool server', 200);
        const value = str(body.value, 'address', 1000);
        // `everywhere`: for every tool Guard protects, unless the person keeps approvals per tool. Absent: this tool only.
        return { approved: safe(() => approveHeld(root, server, value, { domain: body.domain === true, everywhere: body.everywhere === true })) };
      }
      // The Guard page's default answer: approves nothing; the question goes away until a send there is held again.
      case '/api/guard/keep-blocked': {
        const server = str(body.server, 'tool server', 200);
        const value = str(body.value, 'address', 1000);
        safe(() => keepBlocked(root, server, value));
        return { kept: true };
      }
      // "Allow once" (control 224): the next send by this tool, through this tool server, to this held address may go, within ten
      // minutes, and never again. Written to the chained log first.
      case '/api/guard/allow-once': {
        const server = str(body.server, 'tool server', 200);
        const tool = str(body.tool, 'tool', 200);
        const value = str(body.value, 'address', 1000);
        safe(() => allowOnce(root, server, tool, value));
        return { once: true, minutes: ONCE_MS / 60_000 };
      }
      // "Cancel the pass": every open one-time pass for this address is cancelled (only tightens).
      case '/api/guard/cancel-once': {
        const value = str(body.value, 'address', 1000);
        return { cancelled: safe(() => cancelOnce(root, value)) };
      }
      // Only the person resets a tool server's guess count (src/guard/guesses.ts): the count and the hold of that server's app are cleared.
      case '/api/guard/reset-guesses': {
        const server = str(body.server, 'tool server', 200);
        // Only a tool server Guard keeps counts or a hold for: any other name creates no file and writes nothing to the log.
        if (!safe(() => knownGuessServer(root, server))) throw new HttpError(404, 'Guard has no guess count for that tool server, so there is nothing to reset. Nothing was changed.');
        safe(() => resetGuesses(root, server));
        return { reset: server };
      }
      // Only the person lets an app ask a held question again (src/connect/probe.ts): one held question of one app is cleared, with its count.
      case '/api/guard/release-probe': {
        const grant = str(body.grant, 'app', 200);
        const code = str(body.code, 'question', 64);
        if (!safe(() => knownProbeHold(root, grant, code))) throw new HttpError(404, 'Shrugbit holds no such question for that app, so there is nothing to release. Nothing was changed.');
        safe(() => releaseProbeHold(root, grant, code));
        return { released: true };
      }
      // Only the person lets a held question carry many numbers for good (src/connect/probe.ts): the same checks as a release, only a held question.
      case '/api/guard/allow-probe': {
        const grant = str(body.grant, 'app', 200);
        const code = str(body.code, 'question', 64);
        if (grant === '*' || !safe(() => knownProbeHold(root, grant, code))) throw new HttpError(404, 'Shrugbit holds no such question for that app, so there is nothing to allow. Nothing was changed.');
        safe(() => allowProbeQuestion(root, grant, code));
        return { allowed: true };
      }
      // "Advanced features" (src/ui/display.ts): how the pages are drawn, and nothing else. Only a yes or a no; anything else changes nothing.
      case '/api/display/advanced':
        if (typeof body.on !== 'boolean') throw new HttpError(400, 'on must be true or false');
        return { advanced: safe(() => setAdvanced(body.on as boolean, root)) };
      case '/api/guard/settings':
        // Only a yes or a no: anything else changes nothing (a malformed call must never widen what an approval covers).
        if (typeof body.perTool !== 'boolean') throw new HttpError(400, 'perTool must be true or false');
        return { perTool: safe(() => setGuardPerTool(root, body.perTool as boolean)) };
      case '/api/guard/remove': {
        const list = str(body.list, 'list', 64);
        const entry = str(body.entry, 'approval', 1000);
        if (!safe(() => removeApproval(root, list, entry))) throw new HttpError(404, 'That approval is not on the list (it may have been removed already).');
        return { removed: true };
      }
      // Protect my desktop AI: wrap or unwrap a known AI app's settings file, on this computer only.
      case '/api/guard/protect': {
        if (pub) throw new HttpError(403, 'This Shrugbit runs on a server, so it cannot change the AI apps on your computer.');
        const { name, file } = appConfig(body.app);
        if (wrapState(file).wrapped) throw new HttpError(409, `Guard already protects ${name}. Press Undo first if you want to start again.`);
        const r = safe(() => wrapConfig(file));
        const message = r.wrap.length
          ? `Protected: ${r.wrap.join(', ')}. The copy from before is at ${r.backup}. Quit and reopen ${name} so it starts them through Guard.`
          : `Nothing to protect in ${name}: no tool it starts on this computer is left unguarded. Nothing was changed.`;
        return { message, wrapped: r.wrap, backup: r.backup || null, plan: planWrap(file) };
      }
      case '/api/guard/undo': {
        if (pub) throw new HttpError(403, 'This Shrugbit runs on a server, so it cannot change the AI apps on your computer.');
        const { name, file } = appConfig(body.app);
        if (!wrapState(file).wrapped) throw new HttpError(409, `Guard has not changed the settings of ${name}, so there is nothing to undo.`);
        const r = safe(() => unwrapConfig(file));
        const message = r.restored === 'backup'
          ? `Put back exactly as it was before Guard. Quit and reopen ${name}.`
          : `Put back ${r.servers.join(', ')} as they were; the other changes made to the file since were kept. Quit and reopen ${name}.`;
        let plan: ReturnType<typeof planWrap> | null = null;
        try { plan = planWrap(file); } catch { plan = null; }
        return { message, restored: r.restored, servers: r.servers, plan };
      }
      case '/correct': {
        const entry ={ ts: new Date().toISOString(), sessionId: str(body.sessionId, 'session', 40), slot: Number(body.slot), direction: body.direction === 'up' || body.direction === 'down' ? body.direction : null };
        appendLine(path.join(root, 'corrections.jsonl'), JSON.stringify(entry));
        return { ok: true };
      }
      default:
        throw new HttpError(404, 'not found');
    }
  }

  const server = keepIdleConnections(http.createServer(async (req, res) => {
    try {
      for (const [k, v] of Object.entries(FLOOR_HEADERS)) res.setHeader(k, v);
      // Served over the internet: every answer, refusals included, tells the browser to use HTTPS only.
      if (pub) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      // DNS rebinding guard: a hostile page that resolves its own name to 127.0.0.1 still sends its own Host.
      if (!allowedHosts.has((req.headers.host ?? '').toLowerCase())) {
        res.writeHead(421, { 'Content-Type': 'text/plain' });
        res.end('misdirected request');
        return;
      }
      const url = new URL(req.url ?? '/', `http://localhost:${opts.port}`);

      // Another website may only navigate here (a shop sending you to Verify); it may not make this server read your vault
      // for an image or a script it embeds (a cross-site <img src=/me> made Shrugbit read the whole vault each time).
      if (req.headers['sec-fetch-site'] === 'cross-site' && !(req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document')) {
        res.writeHead(403, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
        res.end('cross-site request refused');
        return;
      }
      // And only to the pages a site has a reason to send a person to: Verify, a sign-in, and the front page. Any other page may
      // do something when it opens (the Wishlist reads the board), and another site must not pick that moment.
      // The open link's last step goes from plain localhost to the own host, which a browser counts as another site: /open
      // is let through there only, and it does nothing without the key in the link.
      if (req.headers['sec-fetch-site'] === 'cross-site' && !(url.pathname === '/' || url.pathname === '/verify' || url.pathname.startsWith('/oauth/') || (url.pathname === '/open' && ownHost !== null && (req.headers.host ?? '').toLowerCase() === ownHost))) {
        res.writeHead(303, { Location: '/', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }

      // Liveness for a process supervisor (Docker's HEALTHCHECK, systemd): it says only that this process answers. Nothing
      // about the vault, not even whether it is locked: a hosted vault is locked after every restart until its owner signs
      // in, and a health answer that depended on that would have it restarted in a loop.
      if (url.pathname === '/healthz') {
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" });
        res.end(req.method === 'HEAD' ? undefined : '{"status":"ok"}');
        return;
      }

      // Routes only the person may call: a request that carries an app's key is refused outright, before any
      // other check, whatever else it carries. The person's own page never sends an Authorization header.
      if (OWNER_ONLY_ROUTES.has(url.pathname) && req.headers.authorization !== undefined) throw new HttpError(403, url.pathname.startsWith('/api/rewards/') ? 'Only you can change this setting. An app\'s key cannot.' : url.pathname.startsWith('/api/answers/') ? 'Only you can see or change this setting. An app\'s key cannot.' : IMPORT_ONLY.has(url.pathname) ? 'Only you can import notes. An app\'s key cannot.' : TAG_OWNER_ROUTES.includes(url.pathname) ? 'Only you can change your tags, what each app may read, or how your notes are filed. An app\'s key cannot.' : 'Only you can confirm how your notes were sorted. An app\'s key cannot.');

      // This computer: the browser's key first. The open link hands it over; nothing else is served without it.
      if (localKey) {
        if (req.method === 'GET' && url.pathname === '/open') {
          if (!sameKey(url.searchParams.get('k'), localKey)) {
            res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': KEY_PAGE_CSP });
            res.end(keyPage('This link is not for this Shrugbit', 'Open Shrugbit from its menu-bar app, or run <code>shrugbit open</code> in a terminal.'));
            return;
          }
          const onOwnHost = (req.headers.host ?? '').toLowerCase() === ownHost;
          if (!onOwnHost) {
            // The link is opened on plain localhost (the menu-bar app and `shrugbit open` print that). The cookie is never set here:
            // this page, shown only for the right key, keeps the own host's name in this port's own storage and goes on to it (the one place a script runs).
            const to = `/open?k=${localKey}&next=${encodeURIComponent(safeNext(url.searchParams.get('next')))}`;
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': KEY_GO_CSP, 'Set-Cookie': staleLocalCookie(opts.port) });
            res.end(keyPage('Opening Shrugbit', `One moment. If nothing happens, <a href="${localOrigin(localHost!, opts.port)}${to}">open Shrugbit here</a>.`, { host: ownHost!, to }));
            return;
          }
          // On the own host: the cookie is set here, and this page moves on to the page asked for. A redirect would still count as
          // the other site's move and land on the front page; the page's own move is this site's.
          const next = safeNext(url.searchParams.get('next'));
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': localCookie(opts.port, localKey), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': KEY_GO_CSP });
          res.end(keyPage('Opening Shrugbit', `One moment. If nothing happens, <a href="${next.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">continue</a>.`, { host: ownHost!, to: next }));
          return;
        }
        // The key counts only on the own host: a browser sends it nowhere else, so the same key with Host
        // localhost:<port>, 127.0.0.1:<port> or [::1]:<port> is a program that copied it, and is refused like no key at all.
        if ((req.headers.host ?? '').toLowerCase() !== ownHost || !hasLocalKey(req, opts.port, localKey)) {
          if (req.method === 'GET' && !url.pathname.startsWith('/api/')) {
            // No script and no own-host name on any page for a browser without the key: it says how to get in, nothing more.
            const stale = (req.headers.host ?? '').toLowerCase() !== ownHost && /(?:^|;\s*)shrugbit_local_/.test(req.headers.cookie ?? '');
            res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': KEY_PAGE_CSP, ...(stale ? { 'Set-Cookie': staleLocalCookie(opts.port) } : {}) });
            res.end(keyPage('Open Shrugbit from its app', 'This browser has not been let in yet. Open Shrugbit from its menu-bar app, or run <code>shrugbit open</code> in a terminal: it opens this browser with the key, once. No password needed.', { host: null, to: null }));
            return;
          }
          throw new HttpError(401, 'open Shrugbit from its app or with "shrugbit open" first');
        }
      }

      if (pub && !setupClosed && !vaultStatus(root).encrypted) {
        // Not set up yet: nothing but the setup page, and only over HTTPS. No vault page, no app sign-in, no OAuth.
        const host = pub.host;
        if (!overHttps(req)) {
          if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return html(res, n => renderSetupClosed('not-https', host, n), 403);
          throw new HttpError(403, `Set up at https://${host}/setup: the setup page answers only over HTTPS.`);
        }
        if (!setupHash) {
          if (req.method === 'GET' && !url.pathname.startsWith('/api/')) return html(res, n => renderSetupClosed('no-code', host, n), 503);
          throw new HttpError(503, 'This vault is not set up, and this server has no setup code.');
        }
        if (url.pathname === '/setup' && req.method === 'GET') return html(res, n => renderSetup(n));
        // Bringing a vault from another computer: the encrypted backup file, opened here with its own passphrase, then sealed under
        // the new passphrase. The code is checked from a header before a byte of the body is read.
        if (url.pathname === '/setup/restore' && req.method === 'POST') {
          if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
          const source = requestSource(req);
          setupCodeTry(String(req.headers['x-setup-code'] ?? ''), source, 'That setup code is not right. It is on the server\'s console, and it works once.');
          if (setupClosed) throw new HttpError(409, 'This vault is already set up.');
          let body: Record<string, unknown>;
          try { body = obj(JSON.parse(await readBody(req, 256 * 1024 * 1024))); } catch { throw new HttpError(400, 'That file is too large or could not be read. The most this page takes is about 190 MB.'); }
          const passphrase = str(body.passphrase, 'passphrase', 500);
          if (passphrase !== body.again) throw new HttpError(400, 'The two passphrases differ. Nothing changed.');
          if (body.accepted !== true) throw new HttpError(400, 'Read what a server can see, and tick the box, before setting this up. Nothing changed.');
          const weak = weakPassphrase(passphrase);
          if (weak) throw new HttpError(400, `${weak} Nothing changed.`);
          const backupPass = str(body.backupPassphrase, 'backup passphrase', 1000);
          const blob = Buffer.from(str(body.backup, 'backup', 256 * 1024 * 1024), 'base64');
          // Only the empty folders a fresh start makes are cleared; rmdir refuses anything holding a file, and restore then refuses too.
          if (setupClosed) throw new HttpError(409, 'This vault is already set up.');
          setupClosed = true;
          let prep: ReturnType<typeof prepareSetup>;
          try { prep = prepareSetup(); } catch (e) { setupClosed = false; throw e; }
          const emptied = ['context', 'inbox', 'trash'].filter(d => { try { fs.rmdirSync(path.join(root, d)); return true; } catch { return false; /* restore decides */ } });
          let done: ReturnType<typeof restoreBackup>;
          try { done = restoreBackup(blob, backupPass, root, { encrypt: true, passphrase, current: null }); } catch (e) {
            if (!vaultStatus(root).encrypted) {
              for (const d of emptied) { try { fs.mkdirSync(path.join(root, d), { recursive: true, mode: 0o700 }); } catch { /* made again at first use */ } }
              setupClosed = false;
              throw new HttpError(400, `That backup could not be opened: ${(e as Error).message} Nothing changed.`);
            }
            // The restore encrypts the new folder, then writes the files. A write that fails after that
            // (a full disk on a large restore) left an encrypted part-copy with no recovery key, setup closed, and an answer saying
            // "Nothing changed". The folder was empty before (restore refuses any other), so everything in it is the failed restore's:
            // it is locked, set aside beside the vault (never deleted), and the server is back where it was, setup page open.
            const aside = `${path.resolve(root)}.restore-failed-${new Date().toISOString().replace(/[:.]/g, '-')}`;
            try {
              try { lock(root); } catch { /* set aside below either way */ }
              forgetRoot(root);
              fs.renameSync(root, aside);
              fs.mkdirSync(root, { recursive: true, mode: 0o700 });
              for (const d of emptied) fs.mkdirSync(path.join(root, d), { recursive: true, mode: 0o700 });
              forgetRoot(root);
            } catch (e2) {
              // Could not be put back: the part-copy stays, locked, and setup stays closed. Said as it is.
              try { lock(root); } catch { /* nothing more to do */ }
              console.error(`a failed restore could not be set aside: ${(e2 as Error).message}`);
              throw new HttpError(507, `The restore stopped partway (${(e as Error).message}) and could not be undone. The vault on this server now holds part of the backup, locked with the passphrase you just chose; no recovery key was made. Sign in with that passphrase and make a recovery key on the Keys page, or start again on a fresh server.`);
            }
            if (vaultStatus(root).encrypted) throw new HttpError(507, 'The restore stopped partway and the server could not be put back as it was. Start again on a fresh server.');
            setupClosed = false;
            throw new HttpError(507, `The restore stopped partway: ${(e as Error).message} Nothing was kept: the part that arrived was locked and set aside beside the vault, and this page is open again. Check that the disk has space, then try again with the same code.`);
          }
          try { markSetupDone(root); } catch (e) { console.error(`could not write the setup marker (the vault is encrypted, so setup stays closed): ${(e as Error).message}`); }
          const panic = prep.panic;
          opened();
          const id = sessions.create();
          res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': [sessionCookie(id), deviceCookie(prep.device)], ...headers() });
          // A server being set up has no vault before this one: the backup applies, and every connection in it comes back paused (restore-strict.ts).
          res.end(JSON.stringify({ recoveryKey: done.recoveryKey, panicCode: panic.code, restored: done.counts, paused: done.strict.paused, notes: reportLines(done.strict), next: '/connect' }));
          return;
        }
        if (url.pathname === '/setup' && req.method === 'POST') {
          if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
          const source = requestSource(req);
          let body: Record<string, unknown>;
          try { body = obj(JSON.parse(await readBody(req, 4096))); } catch { throw new HttpError(400, 'invalid JSON'); }
          // After the body, in the same step as the code test, so late bodies cannot all slip past the count.
          setupCodeTry(typeof body.code === 'string' ? body.code : '', source, 'That setup code is not right. It is on the server\'s console, at your hosting company.');
          const passphrase = str(body.passphrase, 'passphrase', 500);
          if (passphrase !== body.again) throw new HttpError(400, 'The two passphrases differ. Nothing changed.');
          if (body.accepted !== true) throw new HttpError(400, 'Read what a server can see, and tick the box, before setting this up. Nothing changed.');
          // Closed before the vault is touched: a second request with the same code, even at the same moment, finds it shut.
          if (setupClosed) throw new HttpError(409, 'This vault is already set up.');
          setupClosed = true;
          let prep: ReturnType<typeof prepareSetup>;
          try { prep = prepareSetup(); } catch (e) { setupClosed = false; throw e; }
          let recoveryKey: string;
          try { ({ recoveryKey } = initVault(root, passphrase)); } catch (e) {
            if (!vaultStatus(root).encrypted) setupClosed = false;
            if (e instanceof SetupError) throw new HttpError(e.status, e.message);
            throw e;
          }
          try { markSetupDone(root); } catch (e) { console.error(`could not write the setup marker (the vault is encrypted, so setup stays closed): ${(e as Error).message}`); }
          // The panic code: shown once, kept only as a hash (saved before encryption, prepareSetup). It stops everything from any browser and opens nothing.
          const panic = prep.panic;
          opened();
          // Signed in at once, on a browser now known to this vault (its own count of wrong passphrases).
          const id = sessions.create();
          res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': [sessionCookie(id), deviceCookie(prep.device)], ...headers() });
          res.end(JSON.stringify({ recoveryKey, panicCode: panic.code, next: '/connect' }));
          return;
        }
        if (req.method === 'GET' && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/.well-known/')) return redirect(res, '/setup');
        throw new HttpError(503, 'This vault is not set up yet. Its owner sets it up at /setup.');
      }

      // Remote mode: sign in first. Only the sign-in page and call are open; everything else needs a live session.
      // The session this request was checked as (hosted only): the one api is told, read once.
      let checkedSid: string | null = null;
      // A session can end while a request's body is still on its way (sign-out, another session changing the passphrase). Every body
      // read behind the sign-in goes through these two, which test the session again once the body is in.
      // A session that ended because the vault was locked is answered as locked (423, control 9), so a client asks the person to unlock;
      // one that ended by sign-out is answered 401.
      const stillSignedIn = () => {
        if (checkedSid === null || sessions.valid(checkedSid)) return;
        let closed = false; try { const v = vaultStatus(root); closed = v.encrypted && !v.unlocked; } catch { closed = false; }
        throw closed ? new HttpError(423, 'Shrugbit is locked. Unlock it to continue.') : new HttpError(401, 'Sign in first.');
      };
      const ownBody = async (limit: number) => { const raw = await readBody(req, limit); stillSignedIn(); return raw; };
      const ownBytes = async (limit: number) => { const raw = await readBytes(req, limit); stillSignedIn(); return raw; };
      if (pub) {
        // OAuth for apps that sign in over the internet: discovery, registration, token and revocation are open (the
        // callers are servers, not browsers: no Origin, no session); approving an app needs the person's session below.
        if (req.method === 'GET' && (url.pathname === '/.well-known/oauth-protected-resource' || url.pathname === '/.well-known/oauth-protected-resource/mcp')) return oauthJson(res, 200, protectedResourceMetadata(pub.origin));
        // Each lane's address has its own document (lanes.ts), naming that address as the resource.
        if (req.method === 'GET' && laneOfMetadataPath(url.pathname)) return oauthJson(res, 200, protectedResourceMetadata(pub.origin, laneOfMetadataPath(url.pathname)!));
        if (req.method === 'GET' && url.pathname === '/.well-known/oauth-authorization-server') return oauthJson(res, 200, authorizationServerMetadata(pub.origin));
        // After a restart the vault (and the sign-in store in it) is closed until its owner signs in: apps are told to come
        // back, and nothing is read, used up or revoked meanwhile.
        if (req.method === 'POST' && ['/oauth/register', '/oauth/token', '/oauth/revoke'].includes(url.pathname) && vaultStatus(root).encrypted && !vaultStatus(root).unlocked) {
          res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '60', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ error: 'temporarily_unavailable', error_description: 'The vault is locked. Its owner opens it by signing in.' }));
          return;
        }
        if (req.method === 'POST' && url.pathname === '/oauth/register') {
          // Registration counts nothing and stores nothing: the client id is the registration itself, signed, and an app is kept
          // only after the owner approves it, so no stranger can use up a limit and stop the owner connecting a new app.
          const source = requestSource(req);
          if (!registrations.allowed(source, Date.now())) return json(res, 429, { error: 'too_many_requests', error_description: 'too many registrations; try again later' });
          let body: Record<string, unknown>;
          try { body = obj(JSON.parse(await readBody(req, 16 * 1024))); } catch { return json(res, 400, { error: 'invalid_client_metadata', error_description: 'the body must be JSON' }); }
          // Again after the body: from here to the count is synchronous, so late bodies cannot all slip past.
          if (!registrations.allowed(source, Date.now())) return json(res, 429, { error: 'too_many_requests', error_description: 'too many registrations; try again later' });
          try {
            const c = registerClient(body, root);
            registrations.record(source, Date.now());
            return oauthJson(res, 201, { client_id: c.client_id, client_id_issued_at: Math.floor(Date.parse(c.created) / 1000), client_name: c.client_name, redirect_uris: c.redirect_uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
          } catch (e) { return oauthFail(res, e); }
        }
        if (req.method === 'POST' && (url.pathname === '/oauth/token' || url.pathname === '/oauth/revoke')) {
          const raw = await readBody(req, 16 * 1024);
          const ctype = String(req.headers['content-type'] ?? '');
          try {
            const f = readOAuthForm(raw, ctype);
            if (url.pathname === '/oauth/revoke') { if (f.token) revokeToken(f.token, root); return oauthJson(res, 200, {}); }
            // The connection exists from here: an approval the app never completes leaves nothing on the Apps page.
            return oauthJson(res, 200, tokenGrant(f, { codes, root, mcpResource }));
          } catch (e) { return oauthFail(res, e); }
        }
        const sid = cookieOf(req);
        checkedSid = sid;
        // The panic page: anyone holding the code can stop everything, from any browser, with no sign-in. It cannot open anything.
        if (url.pathname === '/panic') {
          if (req.method === 'GET') return html(res, n => renderPanic(n));
          if (req.method !== 'POST') throw new HttpError(405, 'method not allowed');
          if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
          const source = requestSource(req);
          let code: unknown;
          try { code = obj(JSON.parse(await readBody(req, 4096))).code; } catch { throw new HttpError(400, 'invalid JSON'); }
          // `keepPlainRunning`: see the damaged key settings below (R5E-5).
          const stopAll = async (keepPlainRunning = false) => {
            // A closed vault cannot mark its sealed connections paused, so the stop is kept as a plain mark and applied at the
            // next opening (connect/grants.ts PAUSE_ALL_MARK). Until 2026-11-06 it was lost, and every app read again then.
            const vs = vaultStatus(root);
            let paused = 0;
            let later = !(vs.unlocked || !vs.encrypted);
            if (!later) { try { paused = pauseAllGrants(root); } catch { later = true; } }
            let kept = !later;
            if (later) { try { pauseAllAtNextOpening(root); kept = true; } catch { /* it closes anyway; the answer says the stop was not kept */ } }
            // Standby: the person's own standby server is told too, before the vault closes, as the panic button
            // does; with the vault already closed, a plain mark makes the first tick after the next opening tell it. Said plainly either way.
            let standby: { on: boolean; told: boolean; message: string } = { on: false, told: true, message: '' };
            try {
              const { standbyPanicHere } = await import('./standby/sync.js');
              const { homeWire } = await import('./standby/command.js');
              // Readable means the vault was open when the code was typed (not "the pause worked": a failed pause on an open vault still tells it).
              const readable = vs.unlocked || !vs.encrypted;
              standby = await standbyPanicHere(root, readable, opts.standbyWire ?? (() => homeWire(root)), new Date(), undefined, { holdAll: later && readable });
            } catch (e) { standby = { on: true, told: false, message: `Standby server not told (${(e as Error).message.slice(0, 120)}): its copy stays readable until the opening ends or you press Close now there.` }; }
            // Read again after the standby wait: encryption turned on meanwhile ends the process as for any encrypted vault; a
            // state that cannot be read ends it too (fail closed).
            const plainNow = (() => { try { return !vaultStatus(root).encrypted; } catch { return false; } })();
            closeVault('the panic code', { end: !(keepPlainRunning && kept && !vs.encrypted && plainNow) });
            return { paused, later, kept, standby };
          };
          // The right code always works: a stranger flooding wrong ones must not be able to stop the owner stopping everything. At 79 bits, guessing gets nowhere regardless.
          // A key-settings file that cannot be read holds no code to check against: the stop must never fail
          // open, so a panic request then stops everything and closes the vault. Stopping is the stricter side, but the caller may be a
          // stranger: the answer is a wrong code's, word for word, with no count, no standby server and nothing about the file
          // (the owner's own pages say that, statusLine); a wrong code's limits apply; and past them nothing is closed or sent again. It
          // runs after the answer, one at a time, so the wait for a standby server tells the caller nothing either.
          if (custodyOf().damaged) {
            // A signed-in owner is never counted or refused (R5E-4): strangers' tries must not stop the owner stopping everything.
            const stranger = !sessions.valid(sid);
            if (stranger) {
              if (!panicLimiter.allowed(source)) throw new HttpError(429, 'Too many wrong codes. Try again in 15 minutes.');
              panicLimiter.failed(source);
            }
            // The vault already closed: only the stop for the next opening is marked (and the plain mark that has the
            // standby server told then). Nothing is closed again, no process ends and nothing is sent, so on the server kit a stranger
            // gets at most one restart for each opening by the owner, and cannot keep the sign-in page down or the counts cleared.
            if (!damagedStop) {
              const vs = (() => { try { return vaultStatus(root); } catch { return null; } })();
              if (vs && vs.encrypted && !vs.unlocked) {
                try { pauseAllAtNextOpening(root); } catch { /* closed already; the owner's pages say the file is damaged */ }
                try { if (standbySetUp(root)) standbyTellAtNextOpening(root); } catch { /* as above */ }
              } else {
                damagedStop = true;
                // An unencrypted vault: a hosted start refuses one, so a stranger's request that ended the process
                // kept the server down until repaired over SSH. Every app is paused and every sign-in ended, and the process stays; only
                // a pause that could not be saved still ends it, as that end is then what stops the apps.
                void stopAll(stranger).catch(() => { try { closeVault('the panic code', { end: !!vs }); } catch { /* nothing more to close */ } }).finally(() => { damagedStop = false; });
              }
            }
            throw new HttpError(401, 'That is not the panic code.');
          }
          if (!panicMatches(code, custodyOf().panic)) {
            if (!panicLimiter.allowed(source)) throw new HttpError(429, 'Too many wrong codes. Try again in 15 minutes.');
            panicLimiter.failed(source);
            throw new HttpError(401, 'That is not the panic code.');
          }
          const { paused, later, kept, standby } = await stopAll();
          const sbWarn = standby.on && !standby.told ? standby.message : '';
          const warn = [kept ? '' : 'The vault is closed, but the stop could not be saved for the next opening. Pause the apps on the Apps page when you open it.', sbWarn].filter(Boolean).join(' ');
          return json(res, 200, { ok: true, paused, closed: true, pausedAtNextOpening: later && kept, ...(standby.on ? { standby: { told: standby.told, message: standby.message } } : {}), ...(warn ? { warning: warn } : {}) });
        }
        // A passkey opens the vault, and starts a session, as the passphrase does.
        if (url.pathname === '/login/passkey/options' && req.method === 'POST') {
          if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
          return json(res, 200, { challenge: challenges.issue(), rpId: pub.hostname, salt: custodyOf().salt || decoySalt(root) });
        }
        if (url.pathname === '/login/passkey' && req.method === 'POST') {
          if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
          const bucket = devices!.bucket(req);
          let body: Record<string, unknown>;
          try { body = obj(JSON.parse(await readBody(req, 16 * 1024))); } catch { throw new HttpError(400, 'invalid JSON'); }
          // After the body, as at /login: everything from here to the count is synchronous, so late bodies cannot all slip past.
          if (!sessions.allowed(bucket)) throw new HttpError(429, 'Too many failed tries. Try again in 15 minutes.');
          const c = custodyOf();
          const rec = c.passkeys.find(k => k.id === body.id);
          const refuse = () => { sessions.failed(bucket); return new HttpError(401, 'That passkey does not open this vault.'); };
          // A challenge that was never issued here, is over two minutes old, or was used proves nothing about a guess (no signature is
          // checked against it), so it is refused without counting (a stranger's flood once made the owner's own
          // right answer count as a wrong try). The same answer whatever the passkey id, so it tells nobody which ids exist.
          if (!challenges.fresh(body.challenge)) throw new HttpError(401, 'That sign-in request has expired. Try again.');
          if (!rec) throw refuse();
          let counter: number;
          let kek: Buffer;
          try {
            counter = checkAssertion({ authenticatorData: body.authenticatorData, clientDataJSON: body.clientDataJSON, signature: body.signature, challenge: String(body.challenge), origin: pub.origin, rpId: pub.hostname, jwk: rec.jwk, counter: rec.counter });
            kek = unb64u(body.kek);
          } catch { throw refuse(); }
          // Spent only now, after a right signature: a stranger cannot use up anyone's challenge, and a replayed answer finds it spent.
          if (!challenges.spend(body.challenge)) { kek.fill(0); throw new HttpError(401, 'That sign-in request has expired. Try again.'); }
          // The counter was saved AFTER the unlock and before the lease, so a save that failed (a full or
          // read-only disk) answered "Nothing was changed" with the vault left open and no lease to close it, for good. Now an opening
          // this request made is closed again on any failure before its lease starts, and the lease starts in the same step as the save.
          const wasOpen = vaultStatus(root).unlocked;
          const ok = unlockWithPasskey(root, rec.id, kek);
          kek.fill(0);
          if (!ok) throw refuse();
          try {
            saveCustody(root, { ...c, passkeys: c.passkeys.map(k => (k.id === rec.id ? { ...k, counter } : k)) });
          } catch (e) {
            if (!wasOpen) closeVault('a passkey sign-in could not be saved');
            throw e;
          }
          opened();
          const id = sessions.create(undefined, `passkey:${rec.id}`);
          const cookies = [sessionCookie(id)];
          if (bucket === 'unknown') { const d = deviceSafely(); if (d) cookies.push(deviceCookie(d)); }
          res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': cookies, ...headers() });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (url.pathname === '/login') {
          if (req.method === 'GET') return html(res, n => renderLogin(n));
          if (req.method !== 'POST') throw new HttpError(405, 'method not allowed');
          if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
          // A browser that signed in before has its own count: strangers guessing cannot lock the owner out.
          const bucket = devices!.bucket(req);
          let secret = '';
          try { secret = String(obj(JSON.parse(await readBody(req, 4096))).secret ?? ''); } catch { throw new HttpError(400, 'invalid JSON'); }
          // The count is checked and taken in the same step as the passphrase test, after the body is in:
          // checked before the body, 39 requests with late bodies were all tested against a limit of 10.
          // Only an encrypted vault can be signed in to (startServer refuses remote mode otherwise); the passphrase that unlocks it is the sign-in.
          const tried = sessions.attempt(bucket, () => vaultStatus(root).encrypted && !!secret && unlockForChanges(root, secret));
          if (tried === 'paused') throw new HttpError(429, 'Too many wrong passphrases. Try again in 15 minutes.');
          if (tried !== 'ok') throw new HttpError(401, `That passphrase does not open this vault.${(m => m ? ` ${m}` : '')(earlierVaultNote(root, true))}`);
          opened();
          const id = sessions.create();
          const cookies = [sessionCookie(id)];
          if (bucket === 'unknown') { const d = deviceSafely(); if (d) cookies.push(deviceCookie(d)); }
          res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': cookies, ...headers() });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (!sessions.valid(sid)) {
          // An app's sign-in waits for the person to sign in first, then comes back here (only to this page: no open redirect).
          if (req.method === 'GET' && url.pathname === '/oauth/authorize') return redirect(res, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
          if (req.method === 'GET' && !url.pathname.startsWith('/api/') && !url.pathname.endsWith('.md')) return redirect(res, '/login');
          throw new HttpError(401, 'Sign in first.');
        }
        if (url.pathname === '/oauth/authorize' && req.method === 'GET') {
          const q = Object.fromEntries(url.searchParams);
          try {
            const { client, redirectUri, lane } = await checkAuthorize(q);
            const keep = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'resource', 'scope'];
            return html(res, n => renderConsent({ known: loadGrants(root).filter(g => grantActive(g)), clientName: client.client_name, nameMarks: !!client.name_marks, redirectHost: new URL(redirectUri).host, kind: client.kind, clientId: client.client_id, params: Object.fromEntries(keep.filter(k => q[k] !== undefined).map(k => [k, q[k]])), presets: PRESETS, lane }, n));
          } catch (e) { return html(res, n => renderOAuthError((e as Error).message, n), 400); }
        }
        if (url.pathname === '/oauth/authorize/decide' && req.method === 'POST') {
          if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
          let body: Record<string, unknown>;
          try { body = obj(JSON.parse(await ownBody(16 * 1024))); } catch { throw new HttpError(400, 'invalid JSON'); }
          const q = Object.fromEntries(Object.entries(body).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
          let checked: Awaited<ReturnType<typeof checkAuthorize>>;
          try { checked = await checkAuthorize(q); } catch (e) { throw new HttpError(400, (e as Error).message); }
          const back = new URL(checked.redirectUri);
          if (q.state) back.searchParams.set('state', q.state);
          back.searchParams.set('iss', pub.origin);
          if (body.allow !== true) { back.searchParams.set('error', 'access_denied'); return json(res, 200, { redirect: back.toString() }); }
          // A lane's address makes that lane only (lanes.ts); /mcp makes the preset the person picked, as before.
          const scope = approvalScope(checked.lane, body, id => !!getPreset(id)?.remote);
          if ('refused' in scope) throw new HttpError(400, scope.refused);
          // The approval makes an app key that outlives this session: it takes the owner again, as REPROOF_ROUTES do. On a server that is the vault passphrase, counted with the other in-session guesses; a refusal issues no code.
          await needYou(body, 'Touch ID did not confirm it, so no app was connected.');
          stillSignedIn();
          back.searchParams.set('code', codes.issue({ clientId: checked.client.client_id, clientName: checked.client.client_name, redirectUri: checked.redirectUri, challenge: q.code_challenge, resource: checked.resource, ...scope }));
          return json(res, 200, { redirect: back.toString() });
        }
        if (url.pathname === '/logout' && req.method === 'POST') {
          if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
          sessions.drop(sid);
          res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': clearCookie(), ...headers() });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
      }

      // A lock since the last request, by any process, even one already opened again: every Guard session ends.
      const latest = lastLock(root);
      if (latest !== lockSeen) { lockSeen = latest; guardSessions.clear(); guardClosed = Date.now(); }
      // Locked: only the unlock page and the unlock call work. Nothing else can read the vault anyway.
      const vs = vaultStatus(root);
      // Found closed, however it was closed (this server, or another process's lock): every Guard session ends here, so no answer to a
      // question from before is passed on after the next opening. The unlock request itself arrives while closed, so every opening
      // made here passes this line.
      if (vs.encrypted && !vs.unlocked) { guardSessions.clear(); guardClosed = Date.now(); }
      if (vs.encrypted && !vs.unlocked && url.pathname !== '/api/vault/unlock' && url.pathname !== '/api/vault/unlock-keychain' && url.pathname !== '/api/vault/unlock-touchid') {
        if (req.method === 'GET') { const touchId = !pub && !!custodyOf().enclaves?.length && !!touchIdHelper(); return html(res, n => renderUnlock(vs, n, { touchId }), 423); }
        throw new HttpError(423, 'Shrugbit is locked. Unlock it to continue.');
      }

      // No answer leaves after the person stopped it. A request can wait (a body, a model, a second check) while
      // the vault is locked by any process or its session ends. Every answer that is not an error passes here, whatever route made it,
      // just before it is written. The routes whose own work is to lock or to end the session answer as they did.
      const openedUnlocked = !vs.encrypted || vs.unlocked;
      if (!ENDS_ITSELF.has(url.pathname)) {
        const write = res.writeHead.bind(res) as (...a: unknown[]) => http.ServerResponse;
        (res as { writeHead: unknown }).writeHead = (...a: unknown[]) => {
          if ((a[0] as number) < 400) {
            stillSignedIn();
            const now = vaultStatus(root);
            if (lastLock(root) !== latest || (openedUnlocked && now.encrypted && !now.unlocked)) throw new HttpError(423, 'Shrugbit is locked. Unlock it to continue.');
          }
          return write(...a);
        };
      }

      // The Privacy Report (src/ui/report.ts, a page) and the Iron Chest check (chestSelfCheck in src/ui/chest.ts, a POST): the owner's
      // alone, after the browser key or sign-in and the lock above. A request that carries an app's key (any Authorization header) is
      // refused, whatever else it holds. Both answer with counts, form names and fixed words only, never a value or a sentence.
      if (url.pathname === '/report' || url.pathname === '/api/chest/test') {
        if (req.headers.authorization !== undefined) throw new HttpError(403, 'This is for the vault\'s owner, on their own page. An app\'s key cannot open it.');
        if (url.pathname === '/report') {
          if (req.method !== 'GET') throw new HttpError(405, 'method not allowed');
          return html(res, n => renderReport(reportFor(root), n));
        }
        if (req.method !== 'POST') throw new HttpError(405, 'method not allowed');
        if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
        let body: Record<string, unknown>;
        try { body = obj(JSON.parse(await ownBody(4096))); } catch { throw new HttpError(400, 'invalid JSON'); }
        const check = chestSelfCheck(root, str(body.id, 'item', 40));
        if (!check) throw new HttpError(404, 'not found');
        return json(res, 200, check);
      }

      // "Check Shrugbit yourself" runs only when asked from Shrugbit's own page (a POST with its Origin), never by a link or an image.
      if (url.pathname === '/api/selftest' && req.method !== 'POST') throw new HttpError(405, 'method not allowed: the checks run from the page "Check Shrugbit yourself"');
      if (req.method === 'POST') {
        // Cross-site request guard: every write must come from this app's own pages.
        if (!allowedOrigins.has(req.headers.origin ?? '')) throw new HttpError(403, 'cross-origin request refused');
        if (url.pathname === '/api/selftest') {
          await ownBody(4096);
          if (selftestRunning) throw new HttpError(409, 'The checks are already running; wait for them to finish.');
          selftestRunning = true;
          // The person's own cookie goes with the knock that tests the Origin check: a stranger's Origin must be refused even with the key.
          try {
            const report = await runSelftest({ root, server: { port: opts.port, pid: process.pid, cookie: String(req.headers.cookie ?? '') }, inProcess: true });
            // Its time and counts, for the Start page, beside the vault (never a check's details, never in the vault).
            try { writeFileAtomic(lastCheckFile(root), JSON.stringify({ at: report.at, counts: { PASS: report.counts.PASS, ATTENTION: report.counts.ATTENTION, FAIL: report.counts.FAIL } })); } catch { /* the page then offers to run them again */ }
            return json(res, 200, report);
          } finally { selftestRunning = false; }
        }
        if (url.pathname === '/api/import/preview' && (req.headers['content-type'] ?? '').startsWith('application/octet-stream')) {
          // A single export file, sent as raw bytes: a ChatGPT zip can be hundreds of megabytes.
          let name = 'upload';
          try { name = decodeURIComponent(String(req.headers['x-file-name'] ?? 'upload')).slice(0, 300); } catch { /* keep the default */ }
          const data = new Uint8Array(await ownBytes(256 * 1024 * 1024));
          const isZip = /\.zip$/i.test(name) || (data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04);
          const addTo = req.headers['x-import-add-to'];
          return json(res, 200, previewMany([{ name: name.split(/[\\/]/).pop() || 'upload', input: isZip ? { zip: data } : { files: [{ path: name.split(/[\\/]/).pop() || 'upload', data }] } }], typeof addTo === 'string' ? addTo : undefined));
        }
        // The rehearsal is the owner's alone: a request that carries an app's key (an Authorization header of any kind) is refused, whatever
        // else it holds. Apps reach Shrugbit at the connection address, never here; this says so in code too.
        if (url.pathname === '/api/grants/rehearse' && req.headers.authorization !== undefined) throw new HttpError(403, 'This is for the vault\'s owner, on their own page. An app\'s key cannot run it.');
        if (url.pathname.startsWith('/api/') || url.pathname === '/correct') {
          const limit = url.pathname === '/api/guard/msg' ? 12 * 1024 * 1024 : url.pathname === '/api/me/upload' ? 8 * 1024 * 1024 : url.pathname === '/api/import/preview' || url.pathname === '/api/backup/verify' ? 64 * 1024 * 1024 : 256 * 1024;
          const raw = await ownBody(limit);
          let body: Record<string, unknown>;
          try { body = obj(JSON.parse(raw)); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'invalid JSON'); }
          // The command palette's own note titles (Q7, src/ui/palette.ts) and the toast's Undo (Q8, src/ui/toast.ts). Only the page's
          // api asks for a toast (its header); every other caller gets exactly the answer it got before.
          if (url.pathname === '/api/palette/notes') return json(res, 200, { notes: paletteNotes(listContext(root), id => noteRef(id, root)) });
          if (url.pathname === '/api/undo') return json(res, 200, await undo.run(body.token));
          const wantsToast = req.headers[UNDO_HEADER] === '1' && ([...UNDOABLE, ...NO_WAY_BACK] as readonly string[]).includes(url.pathname);
          const was = wantsToast ? undo.before(url.pathname, body) : null;
          const out = await api(url.pathname, body, checkedSid);
          const offer = wantsToast ? undo.after(url.pathname, body, out, was) : null;
          return json(res, 200, offer && out && typeof out === 'object' && !Array.isArray(out) ? { ...out, undo: offer } : out);
        }
        throw new HttpError(404, 'not found');
      }
      if (req.method !== 'GET') throw new HttpError(405, 'method not allowed');

      if (url.pathname.startsWith('/note/')) {
        let id = '';
        try { id = decodeURIComponent(url.pathname.slice('/note/'.length)); } catch { throw new HttpError(404, 'not found'); }
        const f = listContext(root).find(x => noteRef(x.id, root) === id);
        if (!f) throw new HttpError(404, 'not found');
        const a = analyzeFile(f, root);
        const apps = loadGrants(root).filter(g => grantActive(g) && !stoppedHere(g)).map(g => ({ id: g.id, vendor: g.vendor, mode: g.mode ?? 'read', view: viewFor(g, a, (g.mode ?? 'read') === 'read') }));
        // Who has received anything from this note, from the logs as they are (data recall, connect/recall.ts). Read only.
        const seen = noteRecall(a, root);
        return html(res, n => renderNote({ analysis: a, apps, seen }, n));
      }

      if (url.pathname.startsWith('/slice/')) {
        let grantId = '';
        try { grantId = decodeURIComponent(url.pathname.slice('/slice/'.length)); } catch { throw new HttpError(404, 'not found'); }
        const grant = loadGrants(root).find(g => g.id === grantId);
        if (!grant || !grant.allowSlice) throw new HttpError(404, 'not found');
        // A damaged slice (its text does not match its record) is shown as damaged with nothing from it, never part of it.
        let view: ReturnType<typeof readSlice> = null;
        let damaged = false;
        try { view = readSlice(grantId, root); } catch (e) { if (!isSliceDamaged(e)) throw e; damaged = true; }
        return html(res, n => renderSlice({
          grant: { id: grant.id, vendor: grant.vendor, active: grantActive(grant) },
          current: view,
          damaged,
          versions: damaged ? [] : sliceVersions(grantId, root),
          gone: damaged ? [] : sliceVersions(grantId, root).map(v => v.v).filter(n => versionContent(grantId, n, root) === null),
          previews: damaged ? {} : Object.fromEntries(sliceVersions(grantId, root).slice(0, 12).map(v => [v.v, (versionContent(grantId, v.v, root) ?? '').slice(0, 400)])),
        }, n));
      }

      switch (url.pathname) {
        case '/': { const sorter = await sorterState(); return html(res, n => renderWelcome({ notes: listNames(paths.context).names.length, lastCheck: readLastCheck(root), sorter, decisionsDamaged: loadState(root).damaged }, n)); }
        case '/tour': {
          const offer = market.OFFERS.find(o => o.id === 'o-desk')!;
          // The budget the shop step proves: the one stated, or the demo's, which the step states in a practice vault.
          const budget = readBudgets(root).byCategory.furniture ?? DEMO_WALLET.budgets.furniture;
          return html(res, n => renderTour({ furnitureBudget: budget, deskPrice: offer.price, deskMin: offer.minBudget, practice, tourNotes: listContext(root).filter(f => f.source === 'tour').length }, n));
        }
        case '/import-card.svg': {
          if (!lastImportCard) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...headers() }); return res.end('No import yet: open an export or try the sample first.'); }
          res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store', ...headers() });
          return res.end(renderImportCardSvg(lastImportCard));
        }
        case '/start': return redirect(res, '/');
        // The shipped documents, read from this copy's own files by a fixed list (src/ui/docs.ts); the phone door answers 404 for it.
        case '/docs': return html(res, n => renderDocs(url.searchParams.get('d'), n));
        case '/import': return html(res, n => renderImport({ notes: listNames(paths.context).names.length, sorting: sorting.running, hosted: !!pub }, n));
        case '/tags': return html(res, n => renderTags(n));
        case '/check': return html(res, n => renderCheck(n, loadState(root).damaged));
        case '/phone': return html(res, n => renderPhone({ phone: phone?.status() ?? null, unavailable: pub ? 'This vault runs on a server, so it is on the internet already: apps connect at its own address (Apps page). Phone access is for Shrugbit on your own Mac.' : 'Phone access is not available in this Shrugbit. Start Shrugbit with "shrugbit serve" or from its menu-bar app.', workspace: activeWorkspace()?.name ?? null, practice, fingerOnMac: !!custodyOf().enclaves?.length }, n));
        case '/wishlist': return html(res, n => renderWishlist(n, { autoClaim: autoClaimOn(root) }));
        case '/chest': return html(res, n => renderChest(n, { hosted: !!pub, keychainAvailable: !pub && !vaultStatus(root).encrypted && kcAvailable(), busy: understanding.running || sorting.running, practice }));
        // On a server: the address AI apps connect to (after setup, and from the Apps page).
        case '/connect': if (!pub) throw new HttpError(404, 'not found'); return html(res, n => renderConnect({ origin: pub.origin }, n));
        case '/connect/shrugbit.mcpb': {
          // The Claude Desktop extension. It holds no token and no notes, only the relay and its settings form.
          const bytes = mcpbBundle(`http://127.0.0.1:${opts.mcpPort}/mcp`);
          res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="shrugbit.mcpb"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(bytes.length) });
          res.end(Buffer.from(bytes));
          return;
        }
        case '/profile': return html(res, n => renderProfile(n));
        case '/me': {
          const files = listContext(root);
          const insight = analystInsight(root, files);
          const indexReplaced = takeIndexRebuilt(root);
          const sentences = new Map(analyzeVault(root, files).map(a => [a.file.id, {
            total: a.spans.length,
            locked: a.spans.filter(s => s.state === 'shareable' && ['identity', 'health', 'money', 'beliefs'].includes(s.silo)).length,
            pending: a.spans.filter(s => waitLabel(s) === 'waiting to be sorted').length,
            unsure: a.spans.filter(s => waitLabel(s) === 'waiting for your OK').length,
            held: a.spans.filter(s => waitLabel(s) === 'kept private by you').length,
            quarantined: a.spans.filter(s => s.state === 'quarantined').length,
            dropped: a.spans.filter(s => s.state === 'dropped').length,
            secret: a.spans.filter(s => s.state === 'secret').length,
            chest: a.spans.filter(s => s.state === 'secret' && s.detections.some(d => d.reason === CHEST_REASON)).length,
            ref: noteRef(a.file.id, root),
            // A secret line (a password, an Iron Chest item) shows as dots here, as on the note's own page.
            masked: { title: safeTitle(a), body: maskSecrets(a) },
          }]));
          const waiting = reviewQueue(1000);
          try { sweepSuggestions(root); } catch { /* the page still lists what is live */ }
          return html(res, n => renderMe(files, listProposals(root), paths.context, n, insight, { running: sorting.running }, sentences, vaultStatus(root).encrypted, { waiting: waiting.length, locked: waiting.filter(x => x.kind === 'locked').length }, indexReplaced));
        }
        case '/ask': {
          const files = listContext(root);
          const models = await discover();
          const ep = endpoint();
          const store = new IndexStore(root);
          let chunks = 0; let noted = 0; let lastRun: { at: string; ms: number; notesFailed: number } | null = null;
          try {
            const live = new Set(files.map(f => f.id));
            const rows = store.chunks().filter(c => live.has(c.fileId));
            const notes = store.notes();
            chunks = rows.length;
            noted = rows.filter(c => notes.has(c.id)).length;
            const last = store.getMeta('lastReport');
            if (last) { const r = JSON.parse(last); lastRun = { at: r.at, ms: r.ms, notesFailed: r.notesFailed }; }
          } finally { store.close(); }
          const insight = analystInsight(root, files);
          const sensitive = files.filter(f => f.share !== 'private' && insight.get(f.id)?.sensitive)
            .map(f => ({ fileId: f.id, title: f.title, share: f.share, reason: insight.get(f.id)!.reason }));
          // Names and counts of everyday areas only (never a locked area, never any text), for the suggested first questions; nothing if it cannot be read.
          const areas = (() => {
            try {
              const n = new Map<string, number>();
              for (const a of analyzeVault(root)) for (const sp of a.spans) {
                if (sp.unit === 'heading' || sp.state === 'secret' || sp.state === 'quarantined' || sp.state === 'dropped' || SILO_INFO[sp.silo].posture === 'locked') continue;
                n.set(sp.silo, (n.get(sp.silo) ?? 0) + 1);
              }
              return [...n].map(([silo, count]) => ({ silo, count }));
            } catch { return []; }
          })();
          return html(res, n => renderAsk({
            hosted: !!pub, areas, reachable: models.reachable, modelError: models.error, endpointUrl: ep.url, endpointLocal: ep.local,
            embedModel: models.embed, notesModel: models.notes, installed: models.installed, loaded: models.loaded,
            chunks, noted, files: files.length, lastRun, running: understanding.running, sensitive,
            sampleLoaded: files.some(f => f.source === 'sample'), practice, answersOn: onDeviceAnswersOn(root),
          }, n));
        }
        case '/share': {
          const files = listContext(root);
          const access = accessSince(root, 0);
          // Titles for the newest 30 log lines, exactly as /me shows them (a title holding a secret reads "Untitled note").
          // An app's id for a note is per connection, so it is worked out per connection; an id with no current note gets no title.
          const noteTitles = noteTitlesFor(access.slice(0, 30), files);
          return html(res, n => renderShare({
            // The whole log: the Reads column counts every read of each app (the table below shows the newest 30).
            grants: loadGrants(root), access, noteTitles, areaOffers: (() => { try { return areaOffers(); } catch { return {}; } })(), closed: closedView(root).areas.map(a => a.label),
            mcpUrl: pub ? `${pub.origin}/mcp` : `http://127.0.0.1:${opts.mcpPort}/mcp`, projectDir: process.cwd(), home: root, hosted: !!pub,
            lanes: { base: pub ? pub.origin : `http://127.0.0.1:${opts.mcpPort}`, online: pub ? pub.origin : phone?.status().url ?? null },
            counts: {
              shareable: files.filter(f => f.shareExplicit && f.share !== 'private').length,
              privateCount: files.filter(f => f.shareExplicit && f.share === 'private').length,
              unreviewed: files.filter(f => !f.shareExplicit).length,
            },
            presets: PRESETS,
            slices: Object.fromEntries(loadGrants(root).filter(g => g.allowSlice).map(g => { try { const st = readSlice(g.id, root); return [g.id, st ? { version: st.version, bytes: st.bytes } : null]; } catch (e) { if (!isSliceDamaged(e)) throw e; return [g.id, { version: 0, bytes: 0, damaged: true as const }]; } })),
            watch: Object.fromEntries(loadGrants(root).filter(g => grantActive(g)).map(g => [g.id, appWatch(g.id, root)])),
            rateDamaged: new Set(loadGrants(root).filter(g => !g.revoked && rateDamaged(g.id, root)).map(g => g.id)),
            asks: openAsks(root).filter(a => loadGrants(root).some(g => g.id === a.grantId && grantActive(g))),
            appetite: appetiteNow(root),
            encrypted: vaultStatus(root).encrypted,
          }, n));
        }
        case '/appetite.svg': {
          // Counts only. App names only when the person opens it with ?names=1, cleaned first (appetite.ts, cardName).
          const names = new URL(req.url ?? '', 'http://x').searchParams.get('names') === '1';
          const svg = renderAppetiteSvg(appetiteNow(root), { names, asOf: new Date().toISOString().slice(0, 10) });
          res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store', ...headers() });
          res.end(svg);
          return;
        }
        case '/seal.svg': {
          // Counts and the person's own date only: see src/ui/seal.ts.
          const svg = renderSealCardSvg(sealCountsToday(root), new Date().toLocaleDateString('en-CA'));
          res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store', ...headers() });
          res.end(svg);
          return;
        }
        case '/receipt.svg': {
          // Counts only: see src/ui/receipt.ts. No script, no text from the vault, no app names.
          const analyses = analyzeVault(root);
          const spans = analyses.flatMap(a => a.spans.filter(sp => sp.unit !== 'heading'));
          const weekAgo = Date.now() - 7 * 86_400_000;
          const week = accessSince(root, weekAgo);
          const reads = week.filter(e => e.outcome === 'ok' && /^(search|fetch|get_context|resources\/read|caretaker_list_unsorted|ask|export)/.test(e.action));
          let chestBlocks = 0;
          try { chestBlocks = readChain(sentinelPaths(root).egress).entries.filter(e => e.type === 'chest-block' && new Date(e.ts).getTime() >= weekAgo).length; } catch { chestBlocks = 0; }
          // Guard's week, counted the way the Guard page reads them: sends held from guard/holds, lines withheld and
          // secrets stopped from the access log's Guard entries (src/guard/guard.ts, log). Counts only.
          const guardWeek = week.filter(e => e.surface === 'guard');
          const withheld = guardWeek.reduce((n, e) => n + (e.detail?.startsWith('withheld ') ? [...e.detail.matchAll(/(\d+) /g)].reduce((s, m) => s + Number(m[1]), 0) : 0), 0);
          const stopped = guardWeek.filter(e => e.outcome === 'denied' && /^would send (?:a password|an Iron Chest item)/.test(e.detail ?? '')).length;
          let heldSends = 0;
          try { heldSends = listHolds(root, HOLDS_KEEP).filter(h => new Date(h.at).getTime() >= weekAgo).length; } catch { heldSends = 0; }
          const svg = renderReceiptSvg({
            sentences: spans.length,
            ordinary: spans.filter(sp => sp.state === 'shareable' && SILO_INFO[sp.silo].posture !== 'locked').length,
            locked: spans.filter(sp => sp.state === 'shareable' && SILO_INFO[sp.silo].posture === 'locked').length,
            secrets: spans.filter(sp => sp.state === 'secret').length,
            quarantined: spans.filter(sp => sp.state === 'quarantined').length,
            chest: listChest(root).length,
            apps: loadGrants(root).filter(g => grantActive(g) && !stoppedHere(g)).length,
            reads: reads.length,
            notesRead: new Set(reads.flatMap(e => e.ids)).size,
            held: week.filter(e => e.outcome === 'denied').length,
            chestBlocks,
            guard: { withheld, held: heldSends, stopped },
            weekOf: new Date().toLocaleDateString('en-CA'), // the person's own date, not UTC's
          });
          res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store', ...headers() });
          return res.end(svg);
        }
        case '/market': { const prof = market.loadProfile(root); const bk = readBudgets(root); return html(res, n => renderMarket(prof, bk, unusedCredentials(root, 'region', prof.region), n)); }
        case '/demo': {
          const files = listContext(root);
          const demo = files.filter(f => f.source === 'demo');
          const s = demo.length ? summarize(analyzeVault(root, files)) : null;
          return html(res, n => renderDemo({
            loaded: demo.length > 0, notes: demo.length, memoId: ((m) => (m ? noteRef(m.id, root) : null))(demo.find(f => f.title === 'Q3 pricing sync')),
            summary: s ? { tokens: s.tokens, spans: s.spans, byState: s.spansByState } : null,
            shopsUrl: process.env.SHRUGBIT_SHOP_URL ?? 'http://127.0.0.1:3470', encrypted: vaultStatus(root).encrypted, switching: ((st) => st.encrypted && (st.state === 'decrypting' || st.state === 'migrating') ? protectionWords(st) : null)(vaultStatus(root)), practice,
          }, n));
        }
        case '/verify': {
          const reqParam = url.searchParams.get('req');
          if (reqParam) {
            // A site sent you here with a signed question. It is checked, queued, and shown to you; nothing is sent yet.
            // Only a page you open queues one: a picture, frame or script on another site cannot fill your Proofs page.
            const dest = req.headers['sec-fetch-dest'];
            const mode = req.headers['sec-fetch-mode'];
            if ((dest !== undefined && dest !== 'document') || (mode !== undefined && mode !== 'navigate')) throw new HttpError(403, 'Open the link yourself to see this question.');
            let parsed: unknown;
            try { parsed = JSON.parse(Buffer.from(reqParam, 'base64url').toString('utf8')); } catch { throw new HttpError(400, 'that link does not hold a readable request'); }
            // A standing answer only when the person came from the site that asks. A link anyone can make would otherwise have a proof made
            // for a stranger's session with no card and no click. From anywhere else: the card.
            const cameFrom = (() => { try { return new URL(String(req.headers.referer ?? '')).origin; } catch { return ''; } })();
            const asks = (() => { try { return new URL(String((parsed as { rp?: { id?: unknown } })?.rp?.id ?? '')).origin; } catch { return null; } })();
            const p = safe(() => submitRequest(root, parsed, 'web', undefined, new Date(), undefined, cameFrom !== '' && cameFrom === asks));
            // Answered by the person's standing answer: the page says so and takes them back to the site.
            return redirect(res, p.answeredBy ? `/verify?answered=${encodeURIComponent(p.id)}` : `/verify#${p.id}`);
          }
          market.migrateLegacyProfile(root);
          const summary = walletSummary(root);
          const w = loadWallet(root);
          const vendors = new Map(loadGrants(root).map(g => [g.id, g.vendor]));
          // Only questions that can still be answered: one past its time could only fail ("the request expired").
          const cards = Object.values(w.pending).filter(p => p.status === 'pending' && Date.parse(p.request.expires) > Date.now()).map(p => ({ p, ...assess(root, p), via: isRelayed(p) ? vendors.get(p.grantId!) ?? 'a connected app' : null, offer: { allow: ruleOffer(root, p.id, 'allow'), deny: ruleOffer(root, p.id, 'deny') } }));
          // A question a standing answer just answered, to say so and take the person back to the site (only one it answered).
          const answeredId = url.searchParams.get('answered');
          const done = answeredId ? w.pending[answeredId] : undefined;
          const answered = done && done.answeredBy && (done.status === 'allowed' || done.status === 'denied') && Date.parse(done.request.expires) > Date.now() ? done : null;
          const origins = [...cards.filter(c => c.p.source === 'web' && c.p.request.callback).map(c => new URL(c.p.request.callback!).origin), ...(answered?.status === 'allowed' && answered.source === 'web' && answered.request.callback ? [new URL(answered.request.callback).origin] : [])];
          return html(res, n => renderVerify({ summary, cards, focus: url.searchParams.get('id'), vendors: Object.fromEntries(vendors), practice, shopsUrl: process.env.SHRUGBIT_SHOP_URL ?? 'http://127.0.0.1:3470', answered, rewards: rewardCounts(root) }, n), 200, [...new Set(origins)]);
        }
        case '/ledger': {
          const analyses = analyzeVault(root);
          const summary = summarize(analyses);
          const byBucket = new Map<string, { silo: Silo; tokens: number }>();
          for (const a of analyses) for (const s of a.spans) {
            if (s.state !== 'shareable' && s.state !== 'pending') continue;
            const b = byBucket.get(s.bucket) ?? { silo: s.silo, tokens: 0 };
            b.tokens += s.tokens;
            byBucket.set(s.bucket, b);
          }
          const buckets = [...byBucket.entries()].map(([bucket, x]) => ({ bucket, ...x })).sort((x, y) => y.tokens - x.tokens);
          const apps = loadGrants(root).filter(g => grantActive(g) && !stoppedHere(g)).map(g => {
            const reads = (g.mode ?? 'read') === 'read';
            const accounting = account(analyses.map(a => viewFor(g, a, reads)));
            const allowed = Object.fromEntries(buckets.map(b => [b.bucket, grantSilos(g).includes(b.silo) && (!g.scope.buckets || g.scope.buckets.some(r => bucketMatches(r, b.bucket)))]));
            return { id: g.id, vendor: g.vendor, mode: g.mode ?? 'read', accounting, allowed };
          });
          const sp = sentinelPaths(root);
          const eg = readChain<EgressRecord>(sp.egress);
          const dc = readChain(sp.decisions);
          void spanGate;
          return html(res, n => renderLedger({
            summary, buckets, apps, egress: eg.entries.filter(e => e.type !== 'read-held').slice(-40).reverse(), decisionsDamaged: loadState(root).damaged,
            // Held reads (nothing left) are entries of the same chain but not rows of what left: the line says how many (AUD21-23).
            chains: { decisions: { entries: dc.entries.length, ok: dc.ok, reason: dc.reason }, egress: { entries: eg.entries.length, ok: eg.ok, reason: eg.reason, held: eg.entries.filter(e => e.type === 'read-held').length }, access: accessChainStatus(root) },
            // The owner's rehearsals, labelled as theirs (owner-rehearsal.ts); a log that cannot be read shows none rather than a guess.
            rehearsals: (() => { try { return readAccess(root, 2000).filter(isRehearsal).slice(0, 12); } catch { return []; } })(),
            helper: { on: helperOn(root), counts: helperCounts(root) },
            strictFiling: { ...strictFilingView(root), changes: dc.ok || dc.entries.length ? dc.entries.filter(e => e.type === 'strict-filing').slice(-10).reverse().map(e => ({ at: e.ts, on: (e.data as { on?: unknown })?.on === true })) : null },
            automaticFiling: { ...automaticFilingView(root), changes: dc.ok || dc.entries.length ? dc.entries.filter(e => e.type === AUTOMATIC_FILING_RECORD).slice(-10).reverse().map(e => ({ at: e.ts, on: (e.data as { on?: unknown })?.on === true })) : null },
            encrypted: vaultStatus(root).encrypted,
          }, n));
        }
        case '/recall': {
          // What is private now but left before, with a request to delete per app. Read only; Shrugbit sends nothing.
          const v = recallView(root);
          return html(res, n => renderRecall({ ...v, refs: new Map(v.notes.map(x => [x.noteId, noteRef(x.noteId, root)])) }, n));
        }
        case '/guard': return html(res, n => renderGuard({ ...guardView(root, appConfigs(), !!pub), closed: closedView(root).areas.map(a => a.label) }, n));
        case '/risks': return html(res, n => renderRisks(n, !!pub));
        case '/workspace/open': {
          // Pressed on this Shrugbit's own page, and only there: another port of this computer counts as the same site to a browser.
          if (req.headers['sec-fetch-site'] !== 'same-origin') throw new HttpError(403, 'Open a workspace from this page itself.');
          const asked = Number(url.searchParams.get('port'));
          const w = pub ? undefined : listWorkspaces().find(x => x.port === asked);
          if (!w) throw new HttpError(404, 'no workspace at that port');
          const made = await ownerLink(w.root);
          if (!('url' in made) || made.port !== w.port) throw new HttpError(409, `The Shrugbit for the workspace "${w.name}" is not running on port ${w.port}, or what answers there could not be confirmed to be it, so your browser was not given its key. Start that workspace from the Shrugbit menu, or with shrugbit serve --workspace "${w.name}", then try again.`);
          // The browser holds each workspace's key only on that workspace's own host, so the link names it; plain localhost holds none and
          // the cross-site move there is turned back at the front page, a 401 page (as the tour link was). Same rewrite.
          const wHost = readLocalHost(w.root);
          const to = wHost ? made.url.replace(`http://localhost:${made.port}/`, `${localOrigin(wHost, made.port)}/`) : made.url;
          res.writeHead(303, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
          res.end();
          return;
        }
        case '/vault': {
          const st = !pub && !practice ? await touchIdStatus() : { enclave: false, fingerprint: false };
          const offered = !pub && st.enclave && !!touchIdHelper();
          const status = vaultStatus(root);
          const checks = pub ? null : deviceChecks({ root, encrypted: status.encrypted, methods: status.methods, touchIdOffered: offered, leaseHours: custodyOf().leaseHours, closeOnSleep: closesOnSleep(), fileVault: fileVaultState(), phoneOn: !!phone?.isOn(), debuggerClosed: debuggerDoorClosed() });
          return html(res, n => renderVault({ checks, custody: { onServer: !!pub, leaseHours: custodyOf().leaseHours, ends: lease.ends, passkeys: custodyOf().passkeys.map(k => ({ id: k.id, name: k.name, created: k.created })), panicSet: !!custodyOf().panic, touchId: { offered, fingerprint: st.fingerprint, on: !!custodyOf().enclaves?.length }, closeOnSleep: closesOnSleep(), silentOpen: status.methods.includes('keychain') }, touchIdOffered: offered, workspaces: safeWorkspaces(), current: activeWorkspace()?.name ?? null, status: vaultStatus(root), keychainAvailable: kcAvailable(), practice, notes: listContext(root).length, busy: understanding.running || sorting.running }, n));
        }
        case '/export.md': {
          // A download starts from Shrugbit's own pages or the address bar, never from another site: a page elsewhere could
          // otherwise make the browser save a copy of these notes into Downloads, and write a sample name into the log.
          const site = String(req.headers['sec-fetch-site'] ?? '');
          if (site && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'Downloads start from Shrugbit\'s own pages.');
          const preset = (url.searchParams.get('preset') ?? 'shareable') as Preset;
          if (!['device', 'shareable', 'public'].includes(preset)) throw new HttpError(400, 'unknown preset');
          const budget = Math.max(200, Math.min(50_000, Number(url.searchParams.get('budget')) || 4000));
          const audience = (url.searchParams.get('for') ?? 'this assistant').replace(/[^\p{L}\p{N} .,'&()_-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'this assistant';
          const { markdown, receipt } = composeExport(analyzeVault(root), preset, { maxTokens: budget, audience, closed: closedAreas(root) });
          try { guardEgress(markdown, 'export', root); } catch { throw new HttpError(409, 'The export would have included something from your Iron Chest, so it was stopped.'); }
          appendAccess({ grantId: null, vendor: `download for ${audience}`, surface: 'export', action: `export ${preset}`, ids: receipt.included.map(i => i.id), bytes: Buffer.byteLength(markdown), outcome: 'ok' }, root);
          res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': 'attachment; filename="context.md"', ...headers() });
          res.end(markdown);
          return;
        }
        default: throw new HttpError(404, 'not found');
      }
    } catch (e) {
      const locked = e instanceof VaultError && e.code === 'locked';
      // A list of connections or an Iron Chest that cannot be read: refused, in words, never a bare "internal error".
      const damaged = e instanceof ConnectionsDamaged || e instanceof ChestUnavailable || e instanceof TagsDamaged;
      const trouble = !(e instanceof HttpError) && folderTrouble(e);
      const status = e instanceof HttpError ? e.status : locked ? 423 : damaged ? 503 : trouble ? 507 : 500;
      const message = e instanceof HttpError ? e.message : e instanceof MigrationUnfinished ? e.message : locked ? 'Shrugbit is locked. Unlock it to continue.' : damaged ? `${(e as Error).message[0].toUpperCase()}${(e as Error).message.slice(1)}.` : trouble ? FOLDER_WORDS : 'internal error';
      if (status === 413) res.setHeader('Connection', 'close');
      if (status === 500) console.error(`internal error on ${req.method} ${(req.url ?? '').split('?')[0]}: ${(e as Error)?.message}`);
      // A page a person opened (a mistyped address, an old link) gets a page, not raw JSON; calls to /api/ keep JSON.
      const path0 = (req.url ?? '/').split('?')[0];
      const opened = req.method === 'GET' && !path0.startsWith('/api/') && (req.headers['sec-fetch-dest'] === 'document' || String(req.headers.accept ?? '').includes('text/html'));
      if (!res.headersSent && opened && status !== 500 && status !== 413) {
        try { return html(res, n => renderProblem(status, inPlainWords(message), n), status); } catch { /* fall through to the plain answer */ }
      }
      if (!res.headersSent) json(res, status, { error: inPlainWords(message) });
      else res.end();
    }
  }));
  // Quitting closes the phone door too (its Funnel command also ends by itself when this process ends, however it ends).
  if (phone) server.once('close', () => { void phone.dispose(); });
  server.once('close', () => clearInterval(leaseTimer));
  return server;
}

/** `server`'s requests answered on [::1] at the same port too. A computer without::1 is left as it is; the port held there by another
 * program is the server's error (it does not start). Closing the server closes this with it. */
function alsoOnSecondLoopback(server: http.Server, port: number): void {
  const six = keepIdleConnections(http.createServer((req, res) => { server.emit('request', req, res); }));
  six.on('error', (e: NodeJS.ErrnoException) => { if (e.code !== 'EADDRNOTAVAIL' && e.code !== 'EAFNOSUPPORT') server.emit('error', e); });
  six.listen({ port, host: '::1', ipv6Only: true });
  const close = server.close.bind(server), all = server.closeAllConnections.bind(server), idle = server.closeIdleConnections.bind(server);
  server.close = (done?: (err?: Error) => void) => { six.close(); return close(done); };
  server.closeAllConnections = () => { six.closeAllConnections(); all(); };
  server.closeIdleConnections = () => { six.closeIdleConnections(); idle(); };
}

export function startServer(port = 3456, mcpPort = port + 1): http.Server {
  // On a cloud server (SHRUGBIT_PUBLIC_URL, behind an HTTPS proxy) the vault must be encrypted with a passphrase: that
  // passphrase is the sign-in, and an unencrypted vault would sit readable on someone else's disk.
  const publicUrl = process.env.SHRUGBIT_PUBLIC_URL || undefined;
  // The one-paste server setup gives the setup code's hash (never the code): then a vault that was never set up waits
  // for its owner on the setup page instead of refusing to start (secure/setup.ts).
  const setupCodeSha256 = process.env.SHRUGBIT_SETUP_CODE_SHA256 || undefined;
  let firstRun = false;
  if (publicUrl) {
    // Before anything opens the vault: reading its status would already let the key file open it.
    const keyFile = remoteKeyFileRefusal(publicUrl);
    if (keyFile) throw new Error(keyFile);
    const vs = vaultStatus(shrugbitHome());
    firstRun = !vs.encrypted && !setupDone(shrugbitHome()) && !!validCodeHash(setupCodeSha256);
    if (!firstRun && (!vs.encrypted || !vs.methods.includes('passphrase'))) throw new Error('Remote mode (SHRUGBIT_PUBLIC_URL) needs an encrypted vault with a passphrase. Set one up first: node dist/index.js vault-init (with Docker: docker compose run --rm shrugbit node dist/index.js vault-init).');
  }
  // Temporary files from a process that died mid-write (the finished files are intact; these are leftovers).
  try { const n = sweepStaleTemp(shrugbitHome()); if (n) console.log(`Removed ${n} unfinished temporary file${n === 1 ? '' : 's'} left by an earlier stop.`); } catch { /* never blocks starting */ }
  // New and imported notes are sorted a few seconds after they arrive. Without a local model the sort
  // stops with a message, and unsorted sentences stay held back from every app.
  // Phone access, off until the person turns it on (Phone page or `shrugbit phone start`). An earlier run of this vault that
  // could not close its public address (a power cut) is cleaned up first; Tailscale is asked only when such a run left a note.
  const phone = publicUrl ? undefined : new PhoneMode(shrugbitHome(), { workspace: activeWorkspace()?.name ?? null });
  if (phone) void cleanupStaleFunnel(shrugbitHome()).then(r => { if (r.message) console.log(r.message); }).catch(() => { /* reported on the Phone page when it is used */ });
  const server = createUiServer({ port, mcpPort, autoSweep: true, publicUrl, localAuth: !publicUrl, setupCodeSha256, phone });
  // Never SO_REUSEPORT here: a second program sharing this socket could receive the owner's browser key.
  // The same server on::1 as well: a browser given a "localhost" link tries::1 first, and holding that address here keeps any other
  // program from answering there.
  if (!publicUrl && port !== 0) alsoOnSecondLoopback(server, port);
  server.listen(port, '127.0.0.1', () => {
    // The link carries this browser's key (secure/local-key.ts): open it once per browser. `shrugbit open` prints it again.
    const key = publicUrl ? null : readLocalKey(shrugbitHome());
    if (firstRun) { console.log(`Shrugbit is waiting to be set up at ${new URL(publicUrl!).origin}/setup (the setup code is on the server's console)`); return; }
    // The browser key is printed only when standard output is a screen: a launcher, a service manager or a saved log keeps what it is joined to.
    console.log(key && process.stdout.isTTY ? `Shrugbit running at http://localhost:${port}  (open it once with ${openLink(port, key)} , or run "shrugbit open"; new here? the first page is a 5-click tour)` : `Shrugbit running at http://localhost:${port}  (${key ? 'run "shrugbit open" to open it in a browser; ' : ''}new here? that page is a 5-click tour)`);
  });
  return server;
}

import { randomUUID } from "node:crypto";
import { GESTURE_NAMES, type AvatarService } from "./avatar.ts";
import { findActivityTags, findAvatarTags, findImageTags, findOutfitTags, normalizeTags } from "./avatar-tags.ts";
import { coldCache, formatIdle, formatTokens, type ConversationState } from "./cache-guard.ts";
import { demoMessage } from "./demo.ts";
import { gestureNote, type FramePack } from "./frame-pack.ts";
import { TAG_SKIPPING_BRAINS, lookRequest, refuses, wantedActivity, wantsActivityEnd, type WorkNeed } from "./intent.ts";
import type { ImageInput } from "./images.ts";
import { CONTINUE_TEXT } from "./providers/ollama.ts";
import type { createCardService } from "./card-service.ts";
import type { createMemoryService } from "./memory-service.ts";
import type { createPersonaService } from "./persona-service.ts";
import type { createStudioService } from "./studio-service.ts";
import type { createNotes } from "./notes.ts";
import type { createQueueService } from "./queue-service.ts";
import type { createSkillsService } from "./skills-service.ts";
import type { Limit } from "./providers/claude-stream.ts";
import type { PermissionRequest, Provider, ProviderEvent } from "./providers/types.ts";
import type { Broadcast, Say } from "./server-types.ts";
import { checkShownImage } from "./shown-images.ts";
import type { ShownRecord, Transcript } from "./transcript.ts";

/** What a turn needs from the server around it. */
export interface TurnDeps {
  /** A reply begins; the returned function says it has ended (the built-in browser's timing). */
  timeReply?: () => () => void;
  provider(): Provider;
  /** The brain's name in settings ("claude", "ollama", …). */
  brain(): string;
  avatar: AvatarService;
  transcript: Transcript;
  /** The picture pack in use, if any. */
  activePack(): FramePack | null;
  /** She wrote `[outfit name]`: change into that outfit of her character, or ask to download it. */
  wearOutfit(name: string): void;
  /** She wrote `[activity name]` (or `[activity end]`, null): `outfitChosen` is true when the same reply already named an outfit. Chat mode only; the caller decides. */
  activity(name: string | null, outfitChosen: boolean): void;
  /** The names of the starting characters (for "become Linnea"), and the activities she has now and the one that is on: what a clear request in words can name (src/intent.ts). */
  presets(): string[];
  knownActivities(): string[];
  currentActivity(): string | null;
  /** Whether activities are allowed now: chat mode only, as with her notes (a file she reads in work mode must not be able to start one). */
  chatMode(): boolean;
  /** What this message needs work mode for, when she is in chat mode and could switch; `remote` is a phone. */
  workNeed(text: string, remote: boolean): WorkNeed | null;
  /** The chosen work folder, to fill in the question. */
  workFolder(): string | null;
  /** Switches to work mode in that folder (or the chosen one), saying why when it cannot. */
  switchToWork(folder: string, say: Say): Promise<void>;
  /** The short scene that is on, told again with each message, or null. */
  sceneNote(): string | null;
  /** She wrote `[play end]`: the scene is over. Chat only; the caller decides. */
  sceneEndedByHer(): void;
  /** Her resting picture, once after a pack comes on or a conversation starts, for a brain that can read it; otherwise nothing. */
  takeLookPicture(): ImageInput[];
  /** Why a message cannot be sent right now (no model chosen for Ollama, say), or null. Such a message is not kept in the log. */
  notReady(): string | null;
  emotionNames(): string[];
  /** The folder she works in: pictures she names are looked up there. */
  folder(): string;
  broadcast: Broadcast;
  /** Saves the visible log soon. */
  persist(): void;
  convo: ConversationState;
  /** What the footer shows about the account; the limits arrive with a reply. */
  account: { model: string | null; session: Limit | null; week: Limit | null; limitsAt: number | null };
  /** Approvals waiting for an answer, so a reloaded tab can show them again. */
  pendingPermissions: Map<string, PermissionRequest>;
  meterInfo(): unknown;
  looksInfo(): unknown;
  notes: ReturnType<typeof createNotes>;
  memory: ReturnType<typeof createMemoryService>;
  persona: ReturnType<typeof createPersonaService>;
  studio: ReturnType<typeof createStudioService>;
  cards: ReturnType<typeof createCardService>;
  skills: ReturnType<typeof createSkillsService>;
  queue: ReturnType<typeof createQueueService>;
}

/** `[demo]` in a reply: she was asked to show all her emotions and gestures (see `src/demo.ts`). */
const DEMO_TAG = /\[demo\]/;

const MAX_SHOWN_PER_REPLY = 8;

/**
 * One turn from start to finish: what is sent to the brain (with the notes that wait), how its reply is shown as it streams (tags for
 * her look and her notes, pictures she names), what is saved and said when it ends, and the question when a long-idle conversation
 * would cost a full read. Her memory of a long conversation sits in Claude's prompt cache, which expires after about an hour; a message
 * sent after that has to send the whole conversation again, which for a long one is a big part of the usage limit. So the message waits
 * while the user chooses: send it as it is, summarise first (Claude Code's /compact), or hold it back.
 */
export function createTurnService(deps: TurnDeps) {
  /** A message waiting for the user to decide how to pay for a cold cache. */
  let held: { text: string; images: ImageInput[] } | null = null;
  /** A message that needs work mode, waiting for the user to say whether to switch. */
  let offered: { text: string; images: ImageInput[]; need: WorkNeed } | null = null;
  /** The step limit her last reply stopped at, while the page offers to continue. */
  let stoppedAt: number | null = null;
  const stepCard = () => ({ type: "step-offer", steps: stoppedAt });
  function resolveSteps(choice: string): void {
    if (stoppedAt === null) return;
    stoppedAt = null;
    deps.broadcast({ type: "step-resolved", choice });
  }

  /** Applies each new complete [avatar ...] tag of a reply as it arrives. */
  function makeTagApplier(): (reply: string) => void {
    let seen = 0;
    let outfitDone = false;
    let activityDone = false;
    let activityEnded = false;
    return (reply) => {
      // One outfit change per reply: the first complete tag counts, so a reply cannot flip between outfits or pile up download questions.
      if (!outfitDone) {
        const wanted = findOutfitTags(reply)[0];
        if (wanted) {
          outfitDone = true;
          deps.wearOutfit(wanted);
        }
      }
      // One activity change per reply as well: the first complete tag counts. Except that an `[activity end]` first is only the end of the old one: a model that
      // moves from tennis to swimming writes `[activity end][activity swimming]`, and the start after it counts too (once).
      if (!activityDone && deps.chatMode()) {
        const found = findActivityTags(reply);
        if (found.length && !activityEnded) {
          activityEnded = found[0] === null;
          activityDone = !activityEnded;
          deps.activity(found[0], outfitDone);
        }
        const next = activityEnded ? found.find((name) => name !== null) : undefined;
        if (next) {
          activityEnded = false;
          activityDone = true;
          deps.activity(next, outfitDone);
        }
      }
      const tags = findAvatarTags(reply);
      for (; seen < tags.length; seen++) {
        if (deps.activePack()) {
          deps.notes.pushOnce(`Your look is a fixed set of pictures now: [avatar ...] tags change nothing, so do not use them. ${gestureNote(deps.activePack())}`);
          continue;
        }
        void applyAvatarTag(tags[seen]);
      }
    };
  }

  /** One `[avatar …]` change: applied, said to the page and written in the log; what was refused goes to her on her next message. Resolves when it has landed. */
  function applyAvatarTag(tag: Record<string, string>): Promise<string[]> {
    return deps.avatar
      .applyPatch(tag)
      .then(({ applied, rejected }) => {
        if (applied.length) {
          deps.transcript.look(applied);
          deps.broadcast({ type: "avatar", version: deps.avatar.version, applied });
          deps.broadcast(deps.looksInfo());
        }
        if (rejected.length) deps.notes.push("Your avatar tag had problems: " + rejected.map((r) => `${r.key}: ${r.reason}`).join("; ") + ".");
        return applied;
      })
      .catch((err) => {
        console.error("avatar patch failed:", err);
        return [];
      });
  }

  /**
   * A clear request in the user's words that her reply did not carry out because she wrote no tag for it (a small model answering in words alone): the app does it, once, and
   * tells her on her next message so she knows. Chat mode, the brains in TAG_SKIPPING_BRAINS, never when her reply says no or already wrote the tag (src/intent.ts).
   */
  async function carryOutRequest(userText: string, reply: string): Promise<void> {
    if (!deps.chatMode() || !TAG_SKIPPING_BRAINS.includes(deps.brain()) || refuses(reply)) return;
    const wroteActivity = findActivityTags(reply).length > 0;
    if (!wroteActivity) {
      const active = deps.currentActivity();
      if (wantsActivityEnd(userText, active)) {
        deps.activity(null, false);
        deps.broadcast({ type: "notice", text: `The app ended ${active} for you: her reply had no tag for it.` });
        deps.notes.push(`The user asked to stop "${active}" and your reply had no [activity end] tag, so the app ended it. Write [activity end] yourself when the user is done.`);
        return;
      }
      const wanted = wantedActivity(userText, deps.knownActivities());
      if (wanted && wanted !== active) {
        deps.activity(wanted, false);
        deps.broadcast({ type: "notice", text: `The app started ${wanted} for you: her reply had no tag for it.` });
        deps.notes.push(`The user asked for "${wanted}" and your reply had no [activity ${wanted}] tag, so the app started it. Write the tag yourself when the user asks for an activity.`);
        return;
      }
    }
    if (deps.activePack() || findAvatarTags(reply).length > 0) return;
    const tags = lookRequest(userText, deps.presets());
    if (!tags.length) return;
    const applied: string[] = [];
    for (const tag of tags) applied.push(...(await applyAvatarTag(tag)));
    if (applied.length) deps.notes.push(`The user asked for a change to your look (${applied.join(", ")}) and your reply had no [avatar …] tag, so the app made it. Write the tag yourself when the user asks for a change.`);
  }

  /** The pictures named by `[image path]` tags in a finished reply, checked and registered. */
  async function collectShownImages(reply: string): Promise<ShownRecord[]> {
    const records: ShownRecord[] = [];
    const problems: string[] = [];
    const wanted = [...new Set(findImageTags(reply))];
    if (wanted.length > MAX_SHOWN_PER_REPLY) {
      problems.push(`only ${MAX_SHOWN_PER_REPLY} pictures can be shown per reply, so the last ${wanted.length - MAX_SHOWN_PER_REPLY} were left out; show them in a follow-up message`);
    }
    for (const requested of wanted.slice(0, MAX_SHOWN_PER_REPLY)) {
      const checked = await checkShownImage(requested, deps.folder());
      if ("error" in checked) problems.push(checked.error);
      else records.push({ id: randomUUID(), name: checked.name, path: checked.path, root: checked.root, mime: checked.mime });
    }
    if (problems.length) deps.notes.push(`Your image tag had problems: ${problems.join("; ")}.`);
    return records;
  }

  /** The message as the brain gets it: with a note in front when something waits to be said. */
  function withNotes(userText: string): string {
    const background = [deps.memory.note(userText), deps.persona.note(), deps.studio.note(), deps.cards.loreNote(userText), deps.sceneNote()].filter((n): n is string => Boolean(n));
    const waiting = [...background, ...deps.notes.take()];
    return waiting.length ? `(system note, not from the user: ${waiting.join(" ")})\n\n${userText}` : userText;
  }

  /** The event handler for one turn: streams the reply, applies any [avatar ...] tags as they complete. */
  function turnHandler(userText: string, opts: { raw?: boolean; onFinish?: (event: ProviderEvent) => void }): (event: ProviderEvent) => void {
    let reply = "";
    const applyNewTags = makeTagApplier();
    const applyMemory = deps.memory.makeApplier();
    const applyPersona = deps.persona.makeApplier();
    const applyStudio = deps.studio.makeApplier();
    const replyEnded = deps.timeReply?.();
    let limit: number | null = null;

    return (event) => {
      if (event.type === "delta") {
        reply += event.text;
        deps.transcript.delta(event.text);
        applyNewTags(normalizeTags(reply));
        applyMemory(normalizeTags(reply));
        applyPersona(normalizeTags(reply));
        applyStudio(normalizeTags(reply));
        deps.broadcast(event);
      } else if (event.type === "tool") {
        deps.skills.noticeToolUse(event);
        deps.transcript.tool({ type: "tool", id: event.id, name: event.name, summary: event.summary, status: event.status, ...(event.error ? { error: event.error } : {}) });
        deps.broadcast(event);
      } else if (event.type === "permission") {
        deps.pendingPermissions.set(event.request.id, event.request);
        deps.broadcast(event);
      } else if (event.type === "permission-cancelled") {
        deps.pendingPermissions.delete(event.id);
        deps.broadcast(event);
      } else if (event.type === "status" || event.type === "notice") {
        deps.broadcast(event);
      } else if (event.type === "step-limit") {
        limit = event.steps;
      } else if (event.type === "limits") {
        deps.account.session = event.session;
        deps.account.week = event.week;
        deps.account.limitsAt = Date.now();
        deps.broadcast(deps.meterInfo());
      } else if (event.type === "model") {
        deps.account.model = event.name;
        deps.broadcast(deps.meterInfo());
      } else {
        replyEnded?.();
        deps.pendingPermissions.clear();
        applyNewTags(reply);
        applyMemory(reply);
        applyPersona(reply);
        applyStudio(reply);
        // Let queued avatar changes land before the turn is reported finished.
        deps.avatar.settled().finally(async () => {
          deps.transcript.flush();
          // Pictures she named are shown under her message, once the files exist (she may just have made them).
          const images = event.type === "done" ? await collectShownImages(reply).catch(() => []) : [];
          if (images.length) {
            deps.transcript.images(images);
            deps.broadcast({ type: "images", images: images.map(({ id, name }) => ({ id, name })) });
          }
          if (event.type === "done" && !opts.raw) await carryOutRequest(userText, reply).catch((err) => console.error("request fallback failed:", err));
          if (event.type === "done") {
            // After a /compact, the size the CLI reports still describes the conversation before it.
            const compacted = opts.raw && /^\/compact\b/.test(userText);
            deps.convo.contextTokens = compacted ? null : deps.provider().usage?.contextTokens ?? null;
            deps.convo.lastReplyAt = Date.now();
          }
          deps.persist();
          deps.broadcast(event);
          deps.broadcast(deps.meterInfo()); // the context grew
          if (event.type === "done" && limit !== null) {
            stoppedAt = limit;
            deps.broadcast(stepCard());
          }
          // She was asked to show off: the page plays the sequence once her reply is done.
          if (event.type === "done" && DEMO_TAG.test(reply)) deps.broadcast(demoMessage(deps.emotionNames(), GESTURE_NAMES, deps.activePack()));
          if (event.type === "done" && deps.chatMode() && /\[play\s+end\]/i.test(reply)) deps.sceneEndedByHer();
          opts.onFinish?.(event);
          deps.skills.applyPending();
          // A failed reply does not send what was queued behind it; a good one lets the next message go.
          if (event.type === "done") deps.queue.drain();
          else deps.queue.drop();
        });
      }
    };
  }

  /** Runs one turn: the message goes to the brain, and the reply is shown as it streams. */
  function run(userText: string, opts: { raw?: boolean; images?: ImageInput[]; onFinish?: (event: ProviderEvent) => void } = {}): void {
    resolveSteps("dropped"); // whatever is sent next, the offer to continue the last reply is over
    // Slash commands go to Claude Code as they are: a note in front would stop it seeing the command.
    const toModel = opts.raw ? userText : withNotes(userText);
    const look = opts.raw ? [] : deps.takeLookPicture();
    deps.provider().send(toModel, turnHandler(userText, opts), look.length ? [...look, ...(opts.images ?? [])] : opts.images);
  }

  /** Shows the user's message in the log and sends it to the brain. */
  function send(text: string, images: ImageInput[], onFinish?: (event: ProviderEvent) => void): void {
    deps.transcript.user(text, images.length);
    deps.broadcast({ type: "user", text, images: images.map((i) => `data:${i.mediaType};base64,${i.data}`) });
    run(text, { images, onFinish });
  }

  const coldCard = (cold: { tokens: number; idleMinutes: number }) => ({
    type: "cold-cache",
    tokens: formatTokens(cold.tokens),
    idle: formatIdle(cold.idleMinutes),
    text: held?.text ?? "",
  });

  const workCard = () => ({ type: "work-offer", need: offered?.need, folder: deps.workFolder() ?? "", text: offered?.text ?? "" });

  /** Sends a message, unless its cold cache has to be asked about first. */
  function sendOrAsk(text: string, images: ImageInput[]): void {
    const cold = deps.brain() === "claude" ? coldCache(deps.convo) : null;
    if (cold) {
      held = { text, images };
      return deps.broadcast(coldCard(cold));
    }
    send(text, images);
  }

  return {
    run,
    send,
    turnHandler,

    /** A message from the user: held for a question, queued behind a reply, asked about (work mode, cold cache), or sent. `typed` is set for one the user wrote. */
    submit(text: string, images: ImageInput[], say: Say, typed?: { remote: boolean }): void {
      const notReady = deps.notReady();
      if (notReady) return say(notReady);
      if (held || offered) return say("Decide what to do with your earlier message first (the question above).");
      if (deps.provider().busy) return deps.queue.enqueue(text, images, say);
      const need = typed ? deps.workNeed(text, typed.remote) : null;
      if (need) {
        offered = { text, images, need };
        return deps.broadcast(workCard());
      }
      sendOrAsk(text, images);
    },

    /** True while a message waits for the user's decision. */
    holding: () => held !== null || offered !== null,

    /** The question again, for a page that connects while one is open. */
    heldQuestion(): unknown | null {
      if (offered) return workCard();
      if (stoppedAt !== null) return stepCard();
      return held ? coldCard(coldCache(deps.convo) ?? { tokens: deps.convo.contextTokens ?? 0, idleMinutes: 0 }) : null;
    },

    /** A new conversation does not keep a held message. */
    dropHeld(): void {
      resolveSteps("dropped");
      if (offered) {
        offered = null;
        deps.broadcast({ type: "work-resolved", choice: "dropped" });
      }
      if (!held) return;
      held = null;
      deps.broadcast({ type: "cold-resolved", choice: "dropped" });
    },

    /** The user answered the work-mode question. Switching can fail (no folder, a bad one): the question then stays open. */
    async answerWork(choice: string, folder: string, say: Say): Promise<void> {
      const message = offered;
      if (!message) return;
      if (choice !== "switch" && choice !== "chat" && choice !== "cancel") return;
      if (deps.provider().busy) return say("Wait for her to finish the current reply first.");
      if (choice === "switch") {
        await deps.switchToWork(folder, say);
        if (offered !== message || deps.chatMode()) return;
      }
      offered = null;
      deps.broadcast({ type: "work-resolved", choice });
      if (choice === "cancel") return;
      const notReady = deps.notReady();
      if (notReady) return say(notReady);
      sendOrAsk(message.text, message.images);
    },

    /** The user answered the card shown when she used up her steps. */
    answerSteps(choice: string, say: Say): void {
      if (stoppedAt === null || (choice !== "continue" && choice !== "stop")) return;
      if (choice === "stop") return resolveSteps("stop");
      if (deps.provider().busy) return say("Wait for her to finish the current reply first.");
      if (held || offered) return say("Decide what to do with your earlier message first (the question above).");
      // Only a local model in work mode has tools to continue with.
      if (deps.brain() !== "ollama" || deps.chatMode()) return resolveSteps("dropped");
      const notReady = deps.notReady();
      if (notReady) return say(notReady);
      resolveSteps("continue");
      send(CONTINUE_TEXT, []);
    },

    /** The user answered the cold-cache question. */
    answerCold(choice: string, say: Say): void {
      const message = held;
      if (!message) return;
      if (choice !== "send" && choice !== "summarise" && choice !== "cancel") return;
      if (deps.provider().busy) return say("Wait for her to finish the current reply first.");
      held = null;
      deps.broadcast({ type: "cold-resolved", choice });
      if (choice === "send") return send(message.text, message.images);
      if (choice === "cancel") return;
      deps.transcript.user("/compact");
      deps.broadcast({ type: "user", text: "/compact" });
      run("/compact", {
        raw: true,
        onFinish: (event) => {
          if (event.type === "done") return send(message.text, message.images);
          // The summary did not happen: do not spend a cold read on the message behind the user's back.
          deps.broadcast({ type: "notice", text: `The summary failed, so this was not sent: ${message.text}` });
        },
      });
    },
  };
}

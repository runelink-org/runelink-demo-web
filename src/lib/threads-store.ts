import { resourceKey, serverRefOf, textChannelRefOf } from "@runelink/sdk";
import type {
  Message,
  NewServerThread,
  ResourceKey,
  ServerChannel,
  ServerChannelId,
  ServerId,
  ServerRef,
  ServerThread,
  ServerThreadId,
  ServerThreadPage,
  ServerThreadPageCursor,
  ServerThreadRef,
  ServerThreadUpdate,
} from "@runelink/sdk";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { appAtomRegistry, getState, setState } from "@/lib/atom-registry";
import { fetchUntilCurrent } from "@/lib/fetch-until-current";
import { replyPreview } from "@/lib/message-cache";
import { storePostStarter } from "@/lib/post-starters-store";
import { omitRecordKey } from "@/lib/record";
import {
  forgetStartedThread,
  removeTextChannelState,
} from "@/lib/messages-store";
import {
  applyReadPositions,
  isLaterPosition,
  loadJoinedReadPosition,
  noteThreadArchival,
  removeReadPositions,
} from "@/lib/read-positions-store";
import { compareResourceVersions } from "@/lib/resource-version";
import { request, SessionChangedError } from "@/lib/runelink-session";
import type { RequestEffect } from "@/lib/runelink-session";
import { fetchServerWithChannels, serversAtom } from "@/lib/servers-store";
import { bindStoreToActiveAccount } from "@/lib/runelink-store-utils";
import type { ParentServerChannel } from "@/lib/runelink-store-utils";
import {
  findThreadOfStarter,
  findThreadOfTextChannel,
  initialThreadsState,
  isThreadOf,
  threadsAtom,
  unloadedThreadActivityAtom,
} from "@/lib/thread-state";
import { cacheThreadUsers } from "@/lib/users-store";

// Changes with each account, so loads started for one are dropped
let accountGeneration = 0;
// Counts the threads that changed, so that a list whose reply may predate one
// is fetched again. Deleting one doesn't count, as deleted threads aren't
// stored again.
let changes = 0;
// Deleted threads, so that replies that predate deletion don't bring them back
let deletedKeys = new Set<ResourceKey<ServerThreadId>>();
// Threads fetched for their starter messages, each once
let fetchedForStarters = new Set<ResourceKey<ServerThreadId>>();
// Servers whose threads are loading, each done once they have
let serverThreadLoads = new Map<
  ResourceKey<ServerId>,
  Deferred.Deferred<void>
>();

// Messages don't change a thread's version, so of two copies of a version,
// the one with the later message is newer
function newestThread(
  incoming: ServerThread,
  current: ServerThread | undefined
): ServerThread {
  if (current === undefined) return incoming;
  const order = compareResourceVersions(current, incoming);
  const newest =
    order > 0 ||
    (order === 0 &&
      isLaterPosition(current.latest_message, incoming.latest_message))
      ? current
      : incoming;
  // Nor does deleting its starter, which stays deleted, as messages do
  return current.starter_preview?.deleted_at == null
    ? newest
    : { ...newest, starter_preview: current.starter_preview };
}

/** Stores listed threads, keeping the newer copy of each. */
export function storeThreads(threads: readonly ServerThread[]): void {
  cacheThreadUsers(threads);
  setState(threadsAtom, (state) => {
    const threadByKey = { ...state.threadByKey };
    for (const thread of threads) {
      const key = resourceKey(thread);
      if (deletedKeys.has(key)) continue;
      threadByKey[key] = newestThread(thread, state.threadByKey[key]);
    }
    return { threadByKey };
  });
}

// Whether a server, or a channel in it, is still loaded, so that a list that
// replies after it was deleted or left doesn't bring its threads back
function isLoaded(serverRef: ServerRef, channelId?: ServerChannelId): boolean {
  const server =
    getState(serversAtom).serverWithChannelsByKey[resourceKey(serverRef)];
  return (
    server !== undefined &&
    (channelId === undefined ||
      server.channels.some((channel) => channel.id === channelId))
  );
}

/** Whether a thread is in a forum, going by its loaded server. */
export function isPost(thread: ServerThread): boolean {
  return (
    getState(serversAtom).serverWithChannelsByKey[
      resourceKey(serverRefOf(thread))
    ]?.channels.some(
      (channel) =>
        channel.id === thread.parent_channel_id && channel.kind === "forum"
    ) ?? false
  );
}

export function applyThreadUpsert(thread: ServerThread): void {
  changes += 1;
  const key = resourceKey(thread);
  const known = getState(threadsAtom).threadByKey[key];
  storeThreads([thread]);
  const stored = getState(threadsAtom).threadByKey[key];
  if (stored === undefined) return;
  // One not loaded before may have been archived or reopened, unless it's new
  const isArchivalChanged =
    known === undefined
      ? stored.updated_at !== stored.created_at
      : (known.archived_at === null) !== (stored.archived_at === null);
  if (isArchivalChanged) noteThreadArchival(stored);
}

// The most threads a page lists, which is the host's maximum
export const THREAD_PAGE_LIMIT = 100;

/** Loads every thread beneath a channel, archived ones included. */
export const loadChannelThreads = Effect.fn("Threads.loadChannel")(function* (
  channel: Pick<ServerChannel, "host" | "id" | "server_id">
) {
  const started = accountGeneration;
  // Each page after the one before it, until the last, oldest first so that
  // activity meanwhile doesn't move threads between pages
  const listAll = Effect.gen(function* () {
    const listed: ServerThread[] = [];
    let cursor: ServerThreadPageCursor | undefined;
    for (;;) {
      const page: ServerThreadPage = (yield* request({
        type: "threads_get_by_channel",
        data: {
          channel_ref: { host: channel.host, id: channel.id },
          sort: "created",
          direction: "ascending",
          limit: THREAD_PAGE_LIMIT,
          ...cursor,
        },
      })).data;
      listed.push(...page.threads);
      if (page.next === null) return listed;
      cursor = page.next;
    }
  });
  yield* fetchUntilCurrent(
    () => changes,
    () =>
      accountGeneration !== started ||
      !isLoaded(serverRefOf(channel), channel.id),
    listAll,
    (listed, isCurrent) => {
      // A list that may predate a thread can't show that one was deleted
      if (isCurrent) {
        const listedKeys = new Set(listed.map((thread) => resourceKey(thread)));
        for (const thread of Object.values(getState(threadsAtom).threadByKey)) {
          if (
            isThreadOf(thread, serverRefOf(channel), channel.id) &&
            !listedKeys.has(resourceKey(thread))
          ) {
            removeDeletedThread(thread);
          }
        }
      }
      storeThreads(listed);
    }
  );
});

/**
 * Loads a server's threads that aren't archived, leaving out those in
 * forums, which their lists load. Since those are all it lists, the text
 * channels of threads loaded before that it misses, such as those archived or
 * deleted while disconnected, are listed again, and the threads of channels
 * that are gone are dropped. The reply is applied once `beforeApplying`
 * finishes.
 */
export const loadServerThreads = Effect.fn("Threads.loadServer")(function* (
  serverRef: ServerRef,
  beforeApplying: Effect.Effect<void> = Effect.void
) {
  const started = accountGeneration;
  const listed = yield* fetchUntilCurrent(
    () => changes,
    () => accountGeneration !== started || !isLoaded(serverRef),
    request({
      type: "threads_get_by_server",
      data: { server_ref: serverRef },
    }).pipe(Effect.tap(beforeApplying)),
    ({ data }) => {
      storeThreads(data);
    }
  );
  if (Option.isNone(listed)) return;
  const listedKeys = new Set(
    listed.value.data.map((thread) => resourceKey(thread))
  );
  const missedChannelIds = new Set(
    Object.values(getState(threadsAtom).threadByKey)
      .filter(
        (thread) =>
          isThreadOf(thread, serverRef) &&
          !isPost(thread) &&
          !listedKeys.has(resourceKey(thread))
      )
      .map((thread) => thread.parent_channel_id)
  );
  // First, so that their changes don't have the lists fetched again
  for (const channelId of missedChannelIds) {
    if (!isLoaded(serverRef, channelId)) {
      removeThreadsOf(serverRef, channelId);
      missedChannelIds.delete(channelId);
    }
  }
  yield* Effect.forEach(
    missedChannelIds,
    (channelId) =>
      Effect.gen(function* () {
        // Not as an account switched to meanwhile
        if (accountGeneration !== started) return;
        yield* loadChannelThreads({
          host: serverRef.host,
          id: channelId,
          server_id: serverRef.id,
        }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Failed to load a channel's threads", error)
          )
        );
      }),
    { concurrency: 4, discard: true }
  );
});

/**
 * Loads a server's channels and its threads that aren't archived at once,
 * applying both together so that the threads don't move what already shows.
 * The replies are applied once `beforeApplying` finishes. Threads that fail to
 * load are only logged.
 */
export const loadServerWithThreads = Effect.fn("Threads.loadWithServer")(
  function* (
    serverRef: ServerRef,
    beforeApplying: Effect.Effect<void> = Effect.void
  ) {
    const key = resourceKey(serverRef);
    const loads = serverThreadLoads;
    const threadsLoaded: Deferred.Deferred<void> = Deferred.makeUnsafe();
    const threadsReplied: Deferred.Deferred<void> = Deferred.makeUnsafe();
    const channelsLoaded: Deferred.Deferred<void> = Deferred.makeUnsafe();
    loads.set(key, threadsLoaded);
    const loadThreads = loadServerThreads(
      serverRef,
      Deferred.succeed(threadsReplied, undefined).pipe(
        Effect.andThen(Deferred.await(channelsLoaded))
      )
    ).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Failed to load threads", error)
      ),
      Effect.ensuring(Deferred.succeed(threadsReplied, undefined))
    );
    const loadChannels = fetchServerWithChannels(
      serverRef,
      Deferred.await(threadsReplied).pipe(Effect.andThen(beforeApplying))
    ).pipe(Effect.tap(Deferred.succeed(channelsLoaded, undefined)));
    yield* Effect.all([loadThreads, loadChannels], {
      concurrency: "unbounded",
      discard: true,
    }).pipe(
      Effect.ensuring(
        Effect.suspend(() => {
          if (loads.get(key) === threadsLoaded) loads.delete(key);
          return Deferred.succeed(threadsLoaded, undefined);
        })
      )
    );
  }
);

export const fetchThread = Effect.fn("Threads.fetch")(function* (
  thread: Pick<ServerThread, "host" | "id">
) {
  const started = accountGeneration;
  yield* fetchUntilCurrent(
    () => changes,
    () => accountGeneration !== started,
    request({
      type: "threads_get_by_id",
      data: { thread_ref: { host: thread.host, id: thread.id } },
    }),
    ({ data }, isCurrent) => {
      // A reply that may predate a message only adds a thread not loaded
      if (
        isCurrent ||
        !(resourceKey(data) in getState(threadsAtom).threadByKey)
      ) {
        applyThreadUpsert(data);
      }
    }
  );
});

/**
 * Fetches threads that a list was expected to have and didn't, removing those
 * that were deleted. Others are kept current, as when one is now filtered out.
 */
export const checkMissingThreads = Effect.fn("Threads.checkMissing")(function* (
  threads: readonly ServerThread[]
) {
  const started = accountGeneration;
  yield* Effect.forEach(
    threads,
    (thread) =>
      Effect.suspend(() =>
        // Not as an account switched to meanwhile
        accountGeneration === started ? fetchThread(thread) : Effect.void
      ).pipe(
        Effect.catchTags({
          RunelinkNotFoundError: () =>
            Effect.sync(() => {
              // Not from another account's store
              if (accountGeneration === started) removeDeletedThread(thread);
            }),
        }),
        Effect.catch((error) =>
          Effect.logWarning("Failed to check a thread", error)
        )
      ),
    { concurrency: 4, discard: true }
  );
});

export const createThread = Effect.fn("Threads.create")(function* (
  channel: ParentServerChannel,
  newThread: NewServerThread
) {
  const reply = yield* request({
    type: "threads_create",
    data: {
      channel_ref: { host: channel.host, id: channel.id },
      new_thread: newThread,
    },
  });
  applyThreadUpsert(reply.data.thread);
  // Its creator joined it, which the host may say after the reply, at the
  // first message if one was sent
  applyReadPositions([
    {
      text_channel_ref: textChannelRefOf(reply.data.thread),
      message: reply.data.first_message,
      marks: [],
    },
  ]);
  return reply.data;
});

export const updateThread = Effect.fn("Threads.update")(function* (
  thread: ServerThread,
  update: Omit<ServerThreadUpdate, "expected_updated_at">
) {
  const reply = yield* request({
    type: "threads_update",
    data: {
      thread_ref: { host: thread.host, id: thread.id },
      thread_update: { ...update, expected_updated_at: thread.updated_at },
    },
  });
  applyThreadUpsert(reply.data);
});

/** Removes a thread and everything loaded for it. */
function removeThreadState(
  thread: Pick<ServerThread, "host" | "id" | "text_channel_id">
): void {
  fetchedForStarters.delete(resourceKey(thread));
  setState(threadsAtom, (state) => ({
    threadByKey: omitRecordKey(state.threadByKey, resourceKey(thread)),
  }));
  const textChannelRef = textChannelRefOf(thread);
  removeTextChannelState([resourceKey(textChannelRef)]);
  removeReadPositions([textChannelRef]);
  forgetStartedThread(thread);
}

/** Removes a deleted thread, which replies from before then can't restore. */
export function removeDeletedThread(
  thread: Pick<ServerThread, "host" | "id" | "text_channel_id">
): void {
  deletedKeys.add(resourceKey(thread));
  removeThreadState(thread);
}

/** Removes the threads of a channel or server deleted or left. */
export function removeThreadsOf(
  serverRef: ServerRef,
  channelId?: ServerChannelId
): void {
  // A list of the server's threads may still have them
  changes += 1;
  for (const thread of Object.values(getState(threadsAtom).threadByKey)) {
    if (isThreadOf(thread, serverRef, channelId)) removeThreadState(thread);
  }
}

export const deleteThread = Effect.fn("Threads.delete")(function* (
  thread: ServerThread
) {
  yield* request({
    type: "threads_delete",
    data: { thread_ref: { host: thread.host, id: thread.id } },
  }).pipe(
    // Already deleted, such as by another admin or tab
    Effect.catchTags({ RunelinkNotFoundError: () => Effect.void })
  );
  removeDeletedThread(thread);
});

/**
 * Joins a thread, and loads its read position, since joining again sends no
 * update for one that a failed fetch left unknown.
 */
export const joinThread = Effect.fn("Threads.join")(function* (
  thread: ServerThread
) {
  yield* request({
    type: "threads_join",
    data: { thread_ref: { host: thread.host, id: thread.id } },
  });
  yield* loadJoinedReadPosition(textChannelRefOf(thread));
});

export const leaveThread = Effect.fn("Threads.leave")(function* (
  thread: ServerThread
) {
  yield* request({
    type: "threads_leave",
    data: { thread_ref: { host: thread.host, id: thread.id } },
  }).pipe(
    // Already left, such as in another tab
    Effect.catchTags({ RunelinkNotFoundError: () => Effect.void })
  );
  removeReadPositions([textChannelRefOf(thread)]);
});

/**
 * Keeps threads current with a message, which hosts don't send threads again
 * for: a message in a thread after its latest one is new, a deletion takes
 * one away, and a starter message is its thread's preview.
 * `isServerOrDm` tells whether its text channel is a DM's or a loaded
 * server channel's.
 */
export function noteThreadMessage(
  message: Message,
  isServerOrDm: boolean
): void {
  const state = getState(threadsAtom);
  const textChannelRef = textChannelRefOf(message);
  const thread = findThreadOfTextChannel(state, textChannelRef);
  const started = findThreadOfStarter(state, message.host, message.id);
  // A list that is loading may predate a message in, or starting, a thread
  // not loaded yet, so it's fetched again. Before servers load, any message
  // may be one, which costs a few fetches at most.
  if (
    (thread === undefined && !isServerOrDm) ||
    (started === undefined && message.thread_id !== null)
  ) {
    changes += 1;
  }
  if (thread === undefined && !isServerOrDm) {
    appAtomRegistry.update(unloadedThreadActivityAtom, (count) => count + 1);
  }
  const updated: ServerThread[] = [];
  if (thread !== undefined) {
    if (message.deleted_at !== null) {
      updated.push({
        ...thread,
        message_count: Math.max(thread.message_count - 1, 0),
      });
    } else if (isLaterPosition(message, thread.latest_message)) {
      updated.push({
        ...thread,
        message_count: thread.message_count + 1,
        latest_message: { id: message.id, created_at: message.created_at },
      });
    }
  }
  if (started !== undefined) {
    if (isPost(started)) storePostStarter(message);
    updated.push({ ...started, starter_preview: replyPreview(message) });
  }
  if (updated.length === 0) return;
  changes += 1;
  setState(threadsAtom, (current) => ({
    threadByKey: {
      ...current.threadByKey,
      ...Object.fromEntries(
        updated.map((next) => [resourceKey(next), next] as const)
      ),
    },
  }));
}

/**
 * Fetches the thread a starter message names, unless it is loaded, as an
 * archived one isn't. If its server's threads are loading, waits for them,
 * since they likely include it. Each is fetched once unless that fails, which
 * is only logged. A starter loaded after its thread was deleted no longer
 * names it.
 */
export const fetchThreadOfStarter = Effect.fn("Threads.fetchOfStarter")(
  function* (serverRef: ServerRef, threadRef: ServerThreadRef) {
    const started = accountGeneration;
    const loading = serverThreadLoads.get(resourceKey(serverRef));
    if (loading) yield* Deferred.await(loading);
    if (accountGeneration !== started) return;
    const key = resourceKey(threadRef);
    if (deletedKeys.has(key)) {
      forgetStartedThread(threadRef);
      return;
    }
    if (
      fetchedForStarters.has(key) ||
      key in getState(threadsAtom).threadByKey
    ) {
      return;
    }
    fetchedForStarters.add(key);
    yield* fetchThread(threadRef).pipe(
      Effect.catchTags({
        RunelinkNotFoundError: () =>
          Effect.sync(() => {
            // Another request may have loaded it meanwhile
            const cached = getState(threadsAtom).threadByKey[key];
            if (cached === undefined) {
              deletedKeys.add(key);
            } else {
              removeDeletedThread(cached);
            }
            forgetStartedThread(threadRef);
          }),
      }),
      Effect.catch((error) =>
        Effect.logWarning("Failed to load a starter's thread", error).pipe(
          // So that it's tried again the next time the starter is shown
          Effect.andThen(
            Effect.sync(() => {
              fetchedForStarters.delete(key);
            })
          )
        )
      )
    );
  }
);

/**
 * Acts on each of several threads, so that one failure doesn't stop the
 * rest, as the account that started, returning the failures.
 */
export const forEachThread = Effect.fn("Threads.forEach")(function* <A>(
  threads: readonly ServerThread[],
  action: (thread: ServerThread) => RequestEffect<A>
) {
  const started = accountGeneration;
  const [, failures] = yield* Effect.partition(
    threads,
    (thread) =>
      Effect.suspend(() =>
        // Not as an account switched to meanwhile
        accountGeneration === started
          ? action(thread)
          : Effect.fail(new SessionChangedError())
      ),
    { concurrency: 4 }
  );
  return failures;
});

bindStoreToActiveAccount(() => {
  accountGeneration += 1;
  deletedKeys = new Set();
  fetchedForStarters = new Set();
  serverThreadLoads = new Map();
  setState(threadsAtom, initialThreadsState);
});

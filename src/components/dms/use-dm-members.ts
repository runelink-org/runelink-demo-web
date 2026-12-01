import { resourceKey } from "@runelink/sdk";
import type { DmChannel, DmChannelMember } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { useEffect, useState } from "react";
import { dmChannelsAtom, fetchDmMembers } from "@/lib/dm-channels-store";
import { requestFailureMessage } from "@/lib/request-failure";
import { connectionAtom } from "@/lib/runelink-session";
import { runPromise } from "@/lib/runtime";

const NO_MEMBERS: readonly DmChannelMember[] = [];

/**
 * A group's members, which are listed once it is shown, such as in the DM list
 * or when it opens. Like a server's, they are kept up to date by updates
 * rather than listed again after reconnecting, and a failed listing is tried
 * again after reconnecting or showing the group again. A one-to-one DM channel
 * has none, since it names its users.
 */
export function useDmMembers(dmChannel: DmChannel | null) {
  const group = dmChannel?.kind === "group" ? dmChannel : null;
  const key = group ? resourceKey(group) : null;
  const connectionStatus = useAtomValue(
    connectionAtom,
    (state) => state.status
  );
  const members = useAtomValue(dmChannelsAtom, (state) =>
    key === null ? undefined : state.membersByDmChannelKey[key]
  );
  const isLoading = useAtomValue(dmChannelsAtom, (state) =>
    key === null ? false : (state.isLoadingMembersByDmChannelKey[key] ?? false)
  );
  const [failure, setFailure] = useState<{
    key: string | null;
    connectionStatus: string;
    error: string | null;
  }>({ key, connectionStatus, error: null });
  if (failure.key !== key || failure.connectionStatus !== connectionStatus) {
    setFailure({ key, connectionStatus, error: null });
  }
  const { error } = failure;

  useEffect(() => {
    if (
      group === null ||
      connectionStatus !== "connected" ||
      members !== undefined ||
      isLoading ||
      error !== null
    ) {
      return;
    }
    const failedKey = resourceKey(group);
    void runPromise(
      fetchDmMembers(group).pipe(
        Effect.asVoid,
        Effect.catch((error_) =>
          Effect.sync(() => {
            setFailure((current) =>
              current.key === failedKey
                ? { ...current, error: requestFailureMessage(error_) }
                : current
            );
          })
        )
      )
    );
  }, [connectionStatus, error, group, isLoading, members]);

  // The members are shared, so a listing another caller made replaces this
  // one's failure
  return {
    members: members ?? NO_MEMBERS,
    isLoading,
    error: members === undefined ? error : null,
  };
}

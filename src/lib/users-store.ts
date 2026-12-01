import type { User, UserRef } from "@runelink/sdk";
import * as Effect from "effect/Effect";
import { setState, stateAtom } from "@/lib/atom-registry";
import { request } from "@/lib/runelink-session";
import {
  bindStoreToActiveAccount,
  userRefKey,
} from "@/lib/runelink-store-utils";

type UsersState = {
  userByRefKey: Record<string, User>;
};

const initialState: UsersState = { userByRefKey: {} };

export const usersAtom = stateAtom(initialState);

export const fetchUserByRef = Effect.fn("Users.fetchByRef")(function* (
  userRef: UserRef
) {
  const reply = yield* request({
    type: "users_get_by_ref",
    data: { user_ref: userRef },
  });

  setState(usersAtom, (state) => ({
    userByRefKey: {
      ...state.userByRefKey,
      [userRefKey(reply.data)]: reply.data,
    },
  }));

  return reply.data;
});

/** Which of the users don't exist, such as after a DM couldn't find one. */
export const findMissingUsers = Effect.fn("Users.findMissing")(function* (
  userRefs: readonly UserRef[]
) {
  const isMissing = yield* Effect.forEach(
    userRefs,
    (userRef) =>
      fetchUserByRef(userRef).pipe(
        Effect.as(false),
        Effect.catchTags({ RunelinkNotFoundError: () => Effect.succeed(true) })
      ),
    { concurrency: "unbounded" }
  );
  return userRefs.filter((_, index) => isMissing[index]);
});

bindStoreToActiveAccount(() => {
  setState(usersAtom, initialState);
});

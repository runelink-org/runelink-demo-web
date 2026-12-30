import { resourceKey } from "@runelink/sdk";
import type { TextChannelRef, UserRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { sameUserRef } from "@/lib/account-storage";
import { userRefKey } from "@/lib/runelink-store-utils";
import { cn } from "@/lib/utils";
import { typingAtom } from "@/lib/typing-store";
import { PlaceContext, serverRefOfPlace } from "@/lib/place-context";
import { shownUserName } from "@/lib/profiles-store";
import { useNameSources } from "@/lib/use-user-name";
import { useContext } from "react";

type TypingIndicatorProps = {
  textChannelRef: TextChannelRef;
  activeAccount: UserRef | null;
};

const NO_USERS: readonly UserRef[] = [];

/** Who else is typing in a channel, just above its message input. */
export function TypingIndicator({
  textChannelRef,
  activeAccount,
}: TypingIndicatorProps) {
  const key = resourceKey(textChannelRef);
  const userRefs = useAtomValue(
    typingAtom,
    (state) => state.userRefsByTextChannelKey[key] ?? NO_USERS
  ).filter((userRef) => !sameUserRef(userRef, activeAccount));

  // Sits in the message list's bottom padding, just above the input's top
  // border, so it never moves the layout, and fades out the messages scrolled
  // behind it
  return (
    <div
      aria-live="polite"
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-full mb-px px-4 pt-3 select-none sm:px-6",
        userRefs.length > 0 &&
          "bg-linear-to-t from-background from-50% to-transparent"
      )}
    >
      {userRefs.length === 0 ? null : (
        <p className="flex h-6 items-center gap-2 text-xs text-muted-foreground">
          <TypingDots />
          <span className="truncate">
            <TypingText userRefs={userRefs} />
          </span>
        </p>
      )}
    </div>
  );
}

function TypingDots() {
  return (
    <span aria-hidden className="flex shrink-0 items-center gap-0.5">
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          className="size-1.5 animate-typing-dot rounded-full bg-muted-foreground motion-reduce:animate-none"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  );
}

const listFormat = new Intl.ListFormat("en");

function TypingText({ userRefs }: { userRefs: readonly UserRef[] }) {
  const sources = useNameSources();
  const serverRef = serverRefOfPlace(useContext(PlaceContext));
  if (userRefs.length > 3) return "Several people are typing…";
  const verb = userRefs.length === 1 ? "is" : "are";
  // The list's names, in the order its parts name them
  const named = userRefs.values();
  const parts = listFormat.formatToParts(
    userRefs.map((userRef) => shownUserName(sources, serverRef, userRef))
  );
  return (
    <>
      {parts.map((part) => {
        if (part.type === "literal") return part.value;
        const userRef = named.next().value;
        return (
          <bdi
            key={userRef === undefined ? part.value : userRefKey(userRef)}
            className="font-semibold text-foreground"
          >
            {part.value}
          </bdi>
        );
      })}{" "}
      {verb} typing…
    </>
  );
}

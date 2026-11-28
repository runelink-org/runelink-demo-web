import { resourceKey } from "@runelink/sdk";
import type { TextChannelRef, UserRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { sameUserRef } from "@/lib/account-storage";
import { typingAtom } from "@/lib/typing-store";

type TypingIndicatorProps = {
  textChannelRef: TextChannelRef;
  activeAccount: UserRef | null;
};

const NO_USERS: readonly UserRef[] = [];

/** Who else is typing in a channel, below its message input. */
export function TypingIndicator({
  textChannelRef,
  activeAccount,
}: TypingIndicatorProps) {
  const key = resourceKey(textChannelRef);
  const userRefs = useAtomValue(
    typingAtom,
    (state) => state.userRefsByTextChannelKey[key] ?? NO_USERS
  ).filter((userRef) => !sameUserRef(userRef, activeAccount));

  return (
    <p
      aria-live="polite"
      className="h-5 truncate px-4 pt-0.5 text-xs text-muted-foreground"
    >
      {typingText(userRefs.map((userRef) => userRef.name))}
    </p>
  );
}

const listFormat = new Intl.ListFormat("en");

function typingText(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length > 3) return "Several people are typing…";
  const verb = names.length === 1 ? "is" : "are";
  return `${listFormat.format(names)} ${verb} typing…`;
}

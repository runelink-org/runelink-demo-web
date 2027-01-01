import { resourceKey } from "@runelink/sdk";
import type { TextChannelRef, UserRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { UserNames } from "@/components/members/UserNames";
import { sameUserRef } from "@/lib/account-storage";
import { cn } from "@/lib/utils";
import { typingAtom } from "@/lib/typing-store";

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

function TypingText({ userRefs }: { userRefs: readonly UserRef[] }) {
  if (userRefs.length > 3) return "Several people are typing…";
  return (
    <>
      <UserNames
        userRefs={userRefs}
        nameClassName="font-semibold text-foreground"
      />{" "}
      {userRefs.length === 1 ? "is" : "are"} typing…
    </>
  );
}

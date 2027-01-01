import { useAtomValue } from "@effect/atom-react";
import { resourceKey } from "@runelink/sdk";
import type { ActiveMessage } from "@runelink/sdk";
import { ReactionNames } from "./ReactionUsers";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  reactionLabel,
  reactionsAtom,
  setReaction,
} from "@/lib/reactions-store";
import { runOrToast } from "@/lib/toast-failure";
import { cn } from "@/lib/utils";

/** The emoji that people reacted to a message with, which toggle the active
 * account's own. */
export function MessageReactions({ message }: { message: ActiveMessage }) {
  const key = resourceKey(message);
  const reactions = useAtomValue(reactionsAtom, (state) => state[key]);
  if (reactions === undefined || reactions.counts.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {reactions.counts.map(({ emoji, count }) => {
        const isOwn = reactions.own[emoji]?.reacted ?? false;
        return (
          <Tooltip key={emoji}>
            <TooltipTrigger
              delay={300}
              closeOnClick={false}
              render={
                <Button
                  variant="outline"
                  size="xs"
                  className={cn(
                    "rounded-full tabular-nums pointer-coarse:h-8 pointer-coarse:px-3",
                    isOwn &&
                      "border-primary/50 bg-primary/14 hover:bg-primary/20 dark:border-primary/50 dark:bg-primary/14 dark:hover:bg-primary/20"
                  )}
                  aria-pressed={isOwn}
                  aria-label={reactionLabel(emoji, count)}
                  onClick={() => {
                    runOrToast(
                      isOwn
                        ? "Couldn't remove reaction"
                        : "Couldn't add reaction",
                      setReaction(message, emoji, !isOwn)
                    );
                  }}
                />
              }
            >
              {/* Hosts could send longer text */}
              <span className="max-w-24 truncate text-sm leading-normal">
                {emoji}
              </span>
              {count}
            </TooltipTrigger>
            <TooltipContent>
              {/* Hosts could send long names */}
              <span className="line-clamp-6 wrap-anywhere">
                <ReactionNames
                  messageRef={message}
                  emoji={emoji}
                  count={count}
                  isOwn={isOwn}
                />
              </span>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

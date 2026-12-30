import type { ServerRef } from "@runelink/sdk";
import { useAtomValue } from "@effect/atom-react";
import { MessageCircle, Pencil, XIcon } from "lucide-react";
import { useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  ROLE_LABELS,
  ROLE_TEXT_CLASS_NAMES,
} from "@/components/members/member-display";
import { EditServerProfileDialog } from "@/components/profiles/EditServerProfileDialog";
import { PlaceUserActionsMenu } from "@/components/profiles/PlaceUserActionsMenu";
import { ProfileView } from "@/components/profiles/ProfileView";
import { useMemberInPlace } from "@/components/profiles/use-member-in-place";
import { useShownProfile } from "@/components/profiles/use-shown-profile";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverClose, PopoverContent } from "@/components/ui/popover";
import { sameUserRef } from "@/lib/account-storage";
import { authAtom, getActiveAccount } from "@/lib/auth-store";
import { OpenDmContext } from "@/lib/open-dm-context";
import { PlaceContext, serverRefOfPlace } from "@/lib/place-context";
import type { Place } from "@/lib/place-context";
import {
  ProfileActionsContext,
  useProfileActions,
} from "@/lib/profile-actions-context";
import type {
  ProfileActions,
  ProfileSubject,
} from "@/lib/profile-actions-context";
import type { Bio } from "@/lib/use-bio";
import { cn } from "@/lib/utils";
import { userRefKey } from "@/lib/runelink-store-utils";
import { usersAtom } from "@/lib/users-store";

// Below Tailwind's `sm` breakpoint, where there is no room beside what opens a
// card
const mobileQuery = window.matchMedia("(max-width: 39.99rem)");

// They stay set while closing, as what closes still shows them
type OpenCard = {
  isOpen: boolean;
  subject: ProfileSubject;
  place: Place | null;
  anchor: HTMLElement;
};
type OpenFull = {
  isOpen: boolean;
  subject: ProfileSubject;
  place: Place | null;
};

function closed<T extends { isOpen: boolean }>(shown: T | null): T | null {
  return shown && { ...shown, isOpen: false };
}

/**
 * Shows the profiles that anything inside opens: as a card beside it, or in
 * full. There is one of each, so that lists needn't mount their own.
 */
export function ProfileProvider({
  page,
  onEditProfile,
  children,
}: {
  // What profiles are opened from, which they close with
  page: string;
  onEditProfile: () => void;
  children: ReactNode;
}) {
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const [card, setCard] = useState<OpenCard | null>(null);
  const [full, setFull] = useState<OpenFull | null>(null);
  const [editedServerRef, setEditedServerRef] = useState<ServerRef | null>(
    null
  );
  const [shownPage, setShownPage] = useState(page);
  if (page !== shownPage) {
    setShownPage(page);
    setCard(null);
    setFull(null);
    setEditedServerRef(null);
  }

  // Such as when its message is deleted
  const openAnchor = card?.isOpen ? card.anchor : null;
  useEffect(() => {
    if (openAnchor === null) return undefined;
    const observer = new MutationObserver(() => {
      if (!openAnchor.isConnected) setCard(closed);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
    };
  }, [openAnchor]);

  const actions = useMemo<ProfileActions>(() => {
    const openFull: ProfileActions["openFull"] = (subject, place) => {
      setCard(closed);
      setFull({ isOpen: true, subject, place });
    };
    return {
      openFull,
      openCard: (subject, place, anchor) => {
        if (mobileQuery.matches) {
          openFull(subject, place);
          return;
        }
        setCard((previous) =>
          previous?.isOpen && previous.anchor === anchor
            ? closed(previous)
            : { isOpen: true, subject, place, anchor }
        );
      },
      editServerProfile: (serverRef) => {
        setCard(closed);
        setFull(closed);
        setEditedServerRef(serverRef);
      },
    };
  }, []);

  const close = () => {
    setCard(closed);
    setFull(closed);
  };
  const editProfile = () => {
    close();
    onEditProfile();
  };

  return (
    <ProfileActionsContext value={actions}>
      {children}
      <Popover
        modal="trap-focus"
        open={card?.isOpen ?? false}
        onOpenChange={(open, { event, reason }) => {
          if (open) return;
          // A click on what opened it closes it, not the press before that
          if (
            reason === "outside-press" &&
            event.target instanceof Node &&
            card?.anchor.contains(event.target)
          ) {
            return;
          }
          setCard(closed);
        }}
      >
        {card === null ? null : (
          <PopoverContent
            anchor={card.anchor}
            side="right"
            align="start"
            sideOffset={8}
            collisionPadding={8}
            // A press elsewhere, or what the card opened, takes the focus itself
            finalFocus={(closeType) =>
              closeType === "keyboard" &&
              !full?.isOpen &&
              editedServerRef === null
                ? card.anchor
                : false
            }
            aria-label="Profile"
            className="max-h-(--available-height) w-75 gap-0 overflow-y-auto rounded-xl p-0"
          >
            <PlaceContext value={card.place}>
              <UserProfile
                subject={card.subject}
                onEditProfile={editProfile}
                onClose={close}
              />
            </PlaceContext>
            {/* The way out of the trap for touch screen readers */}
            <PopoverClose className="sr-only">Close</PopoverClose>
          </PopoverContent>
        )}
      </Popover>
      <Dialog
        open={full?.isOpen ?? false}
        onOpenChange={(open) => {
          if (!open) setFull(closed);
        }}
      >
        {full === null ? null : (
          <DialogContent
            showCloseButton={false}
            className="max-h-[calc(var(--app-height)-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-lg"
          >
            <DialogTitle className="sr-only">Profile</DialogTitle>
            <PlaceContext value={full.place}>
              <UserProfile
                subject={full.subject}
                isFull
                onEditProfile={editProfile}
                onClose={close}
              />
            </PlaceContext>
          </DialogContent>
        )}
      </Dialog>
      {activeAccount !== null && editedServerRef !== null ? (
        <EditServerProfileDialog
          account={activeAccount}
          serverRef={editedServerRef}
          onClose={() => {
            setEditedServerRef(null);
          }}
        />
      ) : null}
    </ProfileActionsContext>
  );
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function BioText({
  bio: { bio, error },
  className,
}: { bio: Bio } & {
  className?: string;
}) {
  if (bio === null) return null;
  if (bio === undefined) {
    return error === null ? null : (
      <p className="text-sm text-muted-foreground">
        Couldn&apos;t load the bio.
      </p>
    );
  }
  return (
    <p className={cn("text-sm break-words whitespace-pre-wrap", className)}>
      {bio}
    </p>
  );
}

function UserProfile({
  subject,
  isFull = false,
  onEditProfile,
  onClose,
}: {
  subject: ProfileSubject;
  isFull?: boolean;
  onEditProfile: () => void;
  onClose: () => void;
}) {
  const { userRef, messageProfile } = subject;
  const { openFull, editServerProfile } = useProfileActions();
  const openDm = useContext(OpenDmContext);
  const place = useContext(PlaceContext);
  const serverRef = serverRefOfPlace(place);
  const activeAccount = useAtomValue(authAtom, getActiveAccount);
  const { name, bio } = useShownProfile(subject);
  const member = useMemberInPlace(userRef);
  const createdAt = useAtomValue(
    usersAtom,
    (state) => state.userByRefKey[userRefKey(userRef)]?.created_at
  );
  const isMessageProfile = messageProfile != null;
  const isActiveAccount = sameUserRef(activeAccount, userRef);
  const isOpenDm = place?.kind === "dm" && place.dmChannel.kind !== "group";

  const canMessage = !isActiveAccount && openDm !== null && !isOpenDm;

  return (
    <ProfileView
      userRef={userRef}
      name={name}
      isLarge={isFull}
      showsPresence={!isMessageProfile}
      badge={
        member?.role === "admin" && !isOpenDm && !isMessageProfile ? (
          <Badge
            variant="secondary"
            className={ROLE_TEXT_CLASS_NAMES[member.role]}
          >
            {ROLE_LABELS[member.role]}
          </Badge>
        ) : null
      }
      actions={
        <>
          <PlaceUserActionsMenu
            userRef={userRef}
            hidesProfile={isFull && !isMessageProfile}
          />
          {isFull ? (
            <DialogClose
              render={<Button variant="ghost" size="icon" />}
              aria-label="Close"
            >
              <XIcon />
            </DialogClose>
          ) : null}
        </>
      }
      onOpen={
        isFull
          ? undefined
          : () => {
              openFull(subject);
            }
      }
    >
      {isFull ? (
        <dl className="mt-4 space-y-4 rounded-xl border border-border/60 bg-muted/30 p-4 empty:hidden">
          {bio.bio == null && bio.error === null ? null : (
            <div className="space-y-1">
              <dt className="text-xs font-semibold text-muted-foreground">
                About Me
              </dt>
              <dd>
                <BioText bio={bio} />
              </dd>
            </div>
          )}
          {isMessageProfile || createdAt === undefined ? null : (
            <div className="space-y-1">
              <dt className="text-xs font-semibold text-muted-foreground">
                Member Since
              </dt>
              <dd className="text-sm">
                {dateFormat.format(new Date(createdAt))}
              </dd>
            </div>
          )}
          {isMessageProfile ||
          serverRef === null ||
          member === undefined ? null : (
            <div className="space-y-1">
              <dt className="text-xs font-semibold text-muted-foreground">
                Joined Server
              </dt>
              <dd className="text-sm">
                {dateFormat.format(new Date(member.joined_at))}
              </dd>
            </div>
          )}
        </dl>
      ) : (
        <BioText bio={bio} className="mt-3 line-clamp-6" />
      )}
      {isMessageProfile || !(isActiveAccount || canMessage) ? null : (
        <div
          className={cn("mt-4 grid gap-2", isFull && "sm:flex sm:flex-wrap")}
        >
          {canMessage ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onClose();
                openDm(userRef);
              }}
            >
              <MessageCircle />
              Message
            </Button>
          ) : null}
          {isActiveAccount && serverRef !== null ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                editServerProfile(serverRef);
              }}
            >
              <Pencil />
              Edit Server Profile
            </Button>
          ) : null}
          {isActiveAccount ? (
            <Button type="button" variant="secondary" onClick={onEditProfile}>
              {serverRef === null ? <Pencil /> : null}
              {serverRef === null ? "Edit Profile" : "Edit Main Profile"}
            </Button>
          ) : null}
        </div>
      )}
    </ProfileView>
  );
}

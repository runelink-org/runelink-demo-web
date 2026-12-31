import * as Effect from "effect/Effect";
import { useRef, useState } from "react";
import { toggleCheckbox } from "@/lib/markdown";
import type { RequestEffect } from "@/lib/runelink-session";
import { runOrToast } from "@/lib/toast-failure";
import { ToggleCheckboxContext } from "@/lib/toggle-checkbox-context";
import { MessageText } from "./MessageText";

/** Text whose checkboxes can be clicked, which saves it. */
export function EditableMessageText({
  version,
  onSave,
}: {
  version: { body: string; updated_at: string };
  onSave: (update: {
    body: string;
    expected_updated_at: string;
  }) => RequestEffect<{ updated_at: string }>;
}) {
  // The body with clicks that aren't saved yet, also in a ref for the save to
  // read
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const unsavedRef = useRef<string | null>(null);

  // One at a time, since each save replaces the version from the one before.
  // Clicks during a save are saved together after it.
  function save() {
    runOrToast(
      "Couldn't save the checklist",
      Effect.gen(function* () {
        let { body, updated_at } = version;
        while (unsavedRef.current !== null && unsavedRef.current !== body) {
          body = unsavedRef.current;
          ({ updated_at } = yield* onSave({
            body,
            expected_updated_at: updated_at,
          }));
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            unsavedRef.current = null;
            setUnsaved(null);
          })
        )
      )
    );
  }

  function toggle(offset: number) {
    const isSaving = unsavedRef.current !== null;
    const body = toggleCheckbox(unsavedRef.current ?? version.body, offset);
    unsavedRef.current = body;
    setUnsaved(body);
    if (!isSaving) save();
  }

  return (
    <ToggleCheckboxContext value={toggle}>
      <MessageText body={unsaved ?? version.body} />
    </ToggleCheckboxContext>
  );
}

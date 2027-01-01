import { ArrowDown, ArrowUp, ArrowUpDown, ListFilter } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { SearchInput } from "@/components/SearchInput";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { PostListQuery } from "@/lib/post-list-query";
import { cn } from "@/lib/utils";

// How long typing in a text filter waits before filtering
const TEXT_FILTER_DELAY_MS = 400;

type Choice<T> = { value: T; label: string };

const SORTS: readonly Choice<PostListQuery["sort"]>[] = [
  { value: "latest_activity", label: "Latest activity" },
  { value: "created", label: "Created" },
];

const DIRECTIONS: readonly Choice<PostListQuery["direction"]>[] = [
  { value: "descending", label: "Newest first" },
  { value: "ascending", label: "Oldest first" },
];

const STATUSES: readonly Choice<PostListQuery["status"]>[] = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
];

const JOINED: readonly Choice<PostListQuery["joined"]>[] = [
  { value: "any", label: "Any" },
  { value: "joined", label: "Joined" },
  { value: "not_joined", label: "Not joined" },
];

/** Choices in a row, with one picked. */
function SegmentedControl<T extends string>({
  label,
  choices,
  value,
  onChange,
  className,
}: {
  label: string;
  choices: readonly Choice<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      value={[value]}
      onValueChange={([picked]) => {
        // None when the picked one is pressed again, which stays picked
        const choice = choices.find((other) => other.value === picked);
        if (choice !== undefined) onChange(choice.value);
      }}
      className={className}
    >
      {choices.map((choice) => (
        <ToggleGroupItem key={choice.value} value={choice.value}>
          {choice.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function SortMenu({
  query,
  onChange,
}: {
  query: PostListQuery;
  onChange: (patch: Partial<PostListQuery>) => void;
}) {
  const sort = SORTS.find(({ value }) => value === query.sort)?.label;
  const direction = DIRECTIONS.find(
    ({ value }) => value === query.direction
  )?.label;
  const Arrow = query.direction === "ascending" ? ArrowUp : ArrowDown;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            className="@max-md:size-8 @max-md:px-0"
            aria-label={`Sort: ${sort}, ${direction?.toLowerCase()}${query.isUnreadFirst ? ", unread first" : ""}`}
          />
        }
      >
        <ArrowUpDown className="@md:hidden" />
        <span className="@max-md:hidden">{sort}</span>
        <Arrow className="size-3.5 text-muted-foreground @max-md:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuRadioGroup
          value={query.sort}
          onValueChange={(value: PostListQuery["sort"]) => {
            onChange({ sort: value });
          }}
        >
          {SORTS.map(({ value, label }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={query.direction}
          onValueChange={(value: PostListQuery["direction"]) => {
            onChange({ direction: value });
          }}
        >
          {DIRECTIONS.map(({ value, label }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={query.isUnreadFirst}
          onCheckedChange={(isUnreadFirst) => {
            onChange({ isUnreadFirst });
          }}
        >
          Unread first
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** How a forum's list is sorted and filtered, to change it. */
export function PostListControls({
  query,
  onChange,
}: {
  query: PostListQuery;
  onChange: (query: PostListQuery) => void;
}) {
  const authorId = useId();
  const exactId = useId();
  // Kept here, as closing the popover removes the author's input
  const [titleInput, setTitleInput] = useState(query.title);
  const [authorInput, setAuthorInput] = useState(query.creator);
  // Of the inputs. Another query than one chosen here, as on going back,
  // replaces their text.
  const [inputQuery, setInputQuery] = useState(query);
  if (query !== inputQuery) {
    setInputQuery(query);
    setTitleInput(query.title);
    setAuthorInput(query.creator);
  }
  const title = titleInput.trim();
  const creator = authorInput.trim();
  const filterCount =
    (query.joined === "any" ? 0 : 1) + (query.creator === "" ? 0 : 1);

  function update(patch: Partial<PostListQuery>) {
    // Along with text still being typed
    const next = { ...query, title, creator, ...patch };
    setInputQuery(next);
    onChange(next);
  }

  // Filters once the user stops typing
  const filterByText = useEffectEvent(() => {
    update({});
  });
  useEffect(() => {
    if (title === query.title && creator === query.creator) return undefined;
    const timeout = window.setTimeout(() => {
      filterByText();
    }, TEXT_FILTER_DELAY_MS);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [title, creator, query]);

  return (
    // Laid out by its own width, which the sidebars take from
    <div className="@container">
      <div className="flex flex-wrap items-center gap-1">
        <SegmentedControl
          label="Status"
          choices={STATUSES}
          value={query.status}
          onChange={(status) => {
            update({ status });
          }}
          className="mr-auto"
        />
        <SearchInput
          aria-label="Search titles"
          placeholder="Search titles"
          value={titleInput}
          onChange={(event) => {
            setTitleInput(event.target.value);
          }}
          className="@max-2xl:order-first @max-2xl:mb-2 @max-2xl:basis-full @2xl:mx-2 @2xl:flex-1"
        />
        <SortMenu query={query} onChange={update} />
        <Popover>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                className={cn(
                  filterCount === 0 && "@max-md:size-8 @max-md:px-0"
                )}
                aria-label={
                  filterCount === 0 ? "Filter" : `Filter, ${filterCount} active`
                }
              />
            }
          >
            <ListFilter />
            <span className="@max-md:hidden">Filter</span>
            {filterCount === 0 ? null : (
              <span className="flex size-4 items-center justify-center rounded-full bg-primary text-[0.65rem] text-primary-foreground">
                {filterCount}
              </span>
            )}
          </PopoverTrigger>
          <PopoverContent
            aria-label="Filters"
            align="end"
            className="gap-4 p-4"
          >
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Joined
              </p>
              <SegmentedControl
                label="Joined"
                choices={JOINED}
                value={query.joined}
                onChange={(joined) => {
                  update({ joined });
                }}
                className="w-full"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor={authorId}
                className="block text-xs font-medium text-muted-foreground"
              >
                Author
              </label>
              <SearchInput
                id={authorId}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={authorInput}
                onChange={(event) => {
                  setAuthorInput(event.target.value);
                }}
                placeholder="name or @host"
              />
              <div className="flex items-center gap-2 pt-1.5">
                <Switch
                  id={exactId}
                  size="sm"
                  checked={query.isCreatorExact}
                  disabled={creator === ""}
                  onCheckedChange={(isCreatorExact) => {
                    update({ isCreatorExact });
                  }}
                />
                <Label htmlFor={exactId} className="text-xs">
                  Exact match
                </Label>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

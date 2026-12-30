import { ServerThreadSortSchema, SortDirectionSchema } from "@runelink/sdk";
import type { ServerThreadSort, SortDirection } from "@runelink/sdk";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const StatusSchema = Schema.Literals(["open", "closed", "all"]);
const JoinedSchema = Schema.Literals(["any", "joined", "not_joined"]);

/** How a forum's list is sorted and filtered, which is part of its URL. */
export type PostListQuery = {
  sort: ServerThreadSort;
  direction: SortDirection;
  status: typeof StatusSchema.Type;
  joined: typeof JoinedSchema.Type;
  // Text in a title, without spaces around it
  title: string;
  // Text in a display name, username or `name@host`, without spaces around it
  creator: string;
  // Whether the creator is a whole one of those, or an `@host`
  isCreatorExact: boolean;
  // Whether unread posts come before the others
  isUnreadFirst: boolean;
};

export const DEFAULT_POST_LIST_QUERY: PostListQuery = {
  sort: "latest_activity",
  direction: "descending",
  status: "open",
  joined: "any",
  title: "",
  creator: "",
  isCreatorExact: false,
  isUnreadFirst: true,
};

const decodeSort = Schema.decodeUnknownOption(ServerThreadSortSchema);
const decodeDirection = Schema.decodeUnknownOption(SortDirectionSchema);
const decodeStatus = Schema.decodeUnknownOption(StatusSchema);
const decodeJoined = Schema.decodeUnknownOption(JoinedSchema);

/** The URL parameters of a query, without those that are the default. */
export function postListParams(query: PostListQuery): Record<string, string> {
  const defaults = DEFAULT_POST_LIST_QUERY;
  return {
    ...(query.status !== defaults.status && { status: query.status }),
    ...(query.sort !== defaults.sort && { sort: query.sort }),
    ...(query.direction !== defaults.direction && {
      direction: query.direction,
    }),
    ...(!query.isUnreadFirst && { unread_first: "false" }),
    ...(query.joined !== defaults.joined && { joined: query.joined }),
    ...(query.title !== "" && { title: query.title }),
    ...(query.creator !== "" && { creator: query.creator }),
    ...(query.creator !== "" &&
      query.isCreatorExact && { creator_exact: "true" }),
  };
}

/**
 * The query in a URL's parameters, with the default for those that are missing
 * or invalid, or null if it's all the default.
 */
export function parsePostListQuery(search: string): PostListQuery | null {
  const params = new URLSearchParams(search);
  const defaults = DEFAULT_POST_LIST_QUERY;
  const creator = params.get("creator")?.trim() ?? "";
  const query: PostListQuery = {
    sort: Option.getOrElse(decodeSort(params.get("sort")), () => defaults.sort),
    direction: Option.getOrElse(
      decodeDirection(params.get("direction")),
      () => defaults.direction
    ),
    status: Option.getOrElse(
      decodeStatus(params.get("status")),
      () => defaults.status
    ),
    joined: Option.getOrElse(
      decodeJoined(params.get("joined")),
      () => defaults.joined
    ),
    title: params.get("title")?.trim() ?? "",
    creator,
    isCreatorExact: creator !== "" && params.get("creator_exact") === "true",
    isUnreadFirst: params.get("unread_first") !== "false",
  };
  return Object.keys(postListParams(query)).length === 0 ? null : query;
}

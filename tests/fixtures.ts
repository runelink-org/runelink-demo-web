import {
  CallParticipantIdSchema,
  ChannelCallSchema,
  ActiveMessageSchema,
  DmChannelMemberSchema,
  DmChannelRefSchema,
  DmChannelSchema,
  HostSchema,
  LoginSchema,
  MessageIdSchema,
  MessageSchema,
  ServerChannelIdSchema,
  ServerChannelSchema,
  ServerIdSchema,
  ServerRefSchema,
  ServerSchema,
  ServerThreadIdSchema,
  ServerThreadSchema,
  SfuIdSchema,
  TextChannelIdSchema,
  UserRefSchema,
} from "@runelink/sdk";
import * as Schema from "effect/Schema";

// Fixtures are decoded through the SDK's schemas, which brand their IDs.
export const callParticipantId = Schema.decodeUnknownSync(
  CallParticipantIdSchema
);
export const sfuId = Schema.decodeUnknownSync(SfuIdSchema);
export const channelCall = Schema.decodeUnknownSync(ChannelCallSchema);
export const host = Schema.decodeUnknownSync(HostSchema);
export const userRef = Schema.decodeUnknownSync(UserRefSchema);
export const serverId = Schema.decodeUnknownSync(ServerIdSchema);
export const serverChannelId = Schema.decodeUnknownSync(ServerChannelIdSchema);
export const textChannelId = Schema.decodeUnknownSync(TextChannelIdSchema);
export const messageId = Schema.decodeUnknownSync(MessageIdSchema);
export const threadId = Schema.decodeUnknownSync(ServerThreadIdSchema);
export const thread = Schema.decodeUnknownSync(ServerThreadSchema);
export const serverRef = Schema.decodeUnknownSync(ServerRefSchema);
export const dmChannelRef = Schema.decodeUnknownSync(DmChannelRefSchema);
export const dmChannel = Schema.decodeUnknownSync(DmChannelSchema);
export const dmChannelMember = Schema.decodeUnknownSync(DmChannelMemberSchema);
export const login = Schema.decodeUnknownSync(LoginSchema);
export const server = Schema.decodeUnknownSync(ServerSchema);
export const serverChannel = Schema.decodeUnknownSync(ServerChannelSchema);
export const message = Schema.decodeUnknownSync(MessageSchema);
export const activeMessage = Schema.decodeUnknownSync(ActiveMessageSchema);

/** A readable UUID for fixtures, such as `uuid(1)`. */
export function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

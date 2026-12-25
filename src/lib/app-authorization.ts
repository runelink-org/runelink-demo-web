import { AppAuthorizationRequestSchema, HostSchema } from "@runelink/sdk";
import type { AppAuthorizationRequest, Host } from "@runelink/sdk";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parseUrl } from "@/lib/message-links";

const decodeRequest = Schema.decodeUnknownOption(AppAuthorizationRequestSchema);
const decodeHost = Schema.decodeUnknownOption(HostSchema);

/** An app's request to be connected to an account on a host. */
export type AppAuthorizationTarget = {
  host: Host;
  request: AppAuthorizationRequest;
};

/** Reads the query that hosts send the users of apps here with. */
export function parseAppAuthorization(
  search: string
): AppAuthorizationTarget | null {
  const params = new URLSearchParams(search);
  return Option.all({
    host: decodeHost(params.get("host")),
    request: decodeRequest(
      Object.fromEntries(
        Object.keys(AppAuthorizationRequestSchema.fields).map((name) => [
          name,
          params.get(name),
        ])
      )
    ),
  }).pipe(Option.getOrNull);
}

/** Who an app is, which its client ID proves, as a URL that it controls. */
export function appDomain(clientId: string): string {
  return Option.match(parseUrl(clientId), {
    onNone: () => clientId,
    onSome: (url) => url.host,
  });
}

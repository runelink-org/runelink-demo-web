import * as Option from "effect/Option";
import { LinkifyIt, REBuilder } from "linkify-it";

// The top-level domains as of 2010, as in Signal, and popular newer ones, without
// those more common as file extensions (md, pm, py, rs, sh, and tf). Only these and
// encoded ones link without a protocol.
const TLDS =
  "ac ad ae aero af ag ai al am an ao app aq ar arpa art as asia at au aw ax az ba bb bd be bf bg bh bi biz bj bl blog bm bn bo bq br bs bt bv bw by bz ca cat cc cd cf cg ch chat ci ck cl cloud club cm cn co com coop cr cu cv cw cx cy cz de design dev dj dk dm do dz ec edu ee eg er es et eu fi fj fk fm fo fr fun ga gb gd ge gf gg gh gi gl gm gn gov gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in info int io iq ir is it je jm jo jobs jp ke kg kh ki km kn kp kr kw ky kz la lb lc li link live lk lr ls lt lu lv ly ma mc me mf mg mh mil mk ml mm mn mo mobi mp mq mr ms mt mu museum mv mw mx my mz na name nc ne net news nf ng ni nl no np nr nu nz om org pa page pe pf pg ph pk pl pn pr pro ps pt pw qa re ro ru rw sa sb sc sd se sg shop si site sj sk sl sm sn so social space sr st su sv sx sy sz tc td tech tel tg th tj tk tl tm tn to tp tr travel tt tv tw tz ua ug uk um us uy uz va vc ve vg vi vn vu website wf wiki world ws xyz ye yt za zm zw 中国 中國 ලංකා 香港 台湾 台灣 امارات الاردن السعودية ไทย рф تونس مصر قطر இலங்கை فلسطين";

/** Also matches ports after domains without a protocol. */
class PortREBuilder extends REBuilder {
  override get_tld(): RegExp {
    // oxlint-disable-next-line require-unicode-regexp -- linkify-it's patterns are written without the flag
    return (this.cache.tld_with_port ??= new RegExp(
      `(?:${super.get_tld().source})${this.get_port().source}`
    ));
  }
}

const linkify = new LinkifyIt({
  rebuilder: new PortREBuilder(),
  fuzzyLink: true,
  // Matches credentials too, so that isSuspicious rejects the whole URL
  urlAuth: true,
  tlds: TLDS.split(" "),
});

// Bounds how much one message can render
const MAX_BODY_LENGTH = 20_000;
const MAX_HREF_LENGTH = 4096;
const DIRECTIONAL_OVERRIDES = /[\u202C-\u202E]/u;
const BOX_DRAWING_AND_SHAPES = /[\u2500-\u25FF]/u;
const EMOJI =
  /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}](?:\p{Emoji_Modifier}|\u200D|\uFE0F|[\u{E0020}-\u{E007F}])*|[#*\d]\uFE0F?\u20E3/gu;

// Markdown that keeps linkify-it from finding a link: marks before it, and marks
// right after its host, since a path may contain them
const MARKS_AROUND_LINKS =
  /(?<=(?:^|\s)[("]?)(?:[*_]|~~|\|\|)+(?=\S)|(?<=(?:^|\s)[("]?(?:[*_]|~~|\|\|)*(?:https?:\/\/)?[\p{L}\p{N}.:-]{1,255})(?:[*_]|~~|\|\|)+(?=[!"),.:;?]*(?:\s|$))/gimu;

export const parseUrl = Option.liftThrowable((url: string) => new URL(url));

export type MessageSegment = {
  /** Its position in the body. */
  start: number;
  text: string;
  href?: string;
};

function blank(match: string): string {
  return " ".repeat(match.length);
}

function isPunycode(label: string): boolean {
  return label.startsWith("xn--");
}

/** Whether a link is malformed, or may lead elsewhere than it seems to. */
function isSuspicious(href: string): boolean {
  if (href.length > MAX_HREF_LENGTH || BOX_DRAWING_AND_SHAPES.test(href)) {
    return true;
  }
  const url = Option.getOrNull(parseUrl(href));
  if (url === null || url.username !== "" || url.password !== "") return true;
  const labels = url.hostname.split(".");
  if (labels.includes("")) return true;
  // Such as localhost, which only links to the app itself
  if (labels.length < 2 && url.host !== window.location.host) return true;
  // Mixing ASCII with other characters allows lookalikes of other domains.
  // Punycode keeps a label's ASCII characters ahead of its last hyphen.
  return (
    labels.some(isPunycode) &&
    labels.some((label) => !isPunycode(label) || label.includes("-", 4))
  );
}

/** Whether a body is short enough, and safe, to show as more than its text. */
export function canFormat(body: string): boolean {
  return body.length <= MAX_BODY_LENGTH && !DIRECTIONAL_OVERRIDES.test(body);
}

/** Whether text seems to be a link itself, however it hides that. */
export function looksLikeLink(text: string): boolean {
  return linkify.test(
    text
      .normalize("NFKC")
      .replaceAll(EMOJI, blank)
      .replaceAll(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
  );
}

/**
 * Splits a message's body into its links and the text around them, based on
 * Signal's rules for what links.
 */
export function splitMessageLinks(body: string): MessageSegment[] {
  if (!canFormat(body)) return [{ start: 0, text: body }];
  // Emoji end links. Blanks of the same length keep the matches' positions.
  const matches = linkify.match(
    body.replaceAll(EMOJI, blank).replaceAll(MARKS_AROUND_LINKS, blank)
  );
  const segments: MessageSegment[] = [];
  let end = 0;
  for (const { schema, index, lastIndex, raw } of matches ?? []) {
    if (!["", "http:", "https:"].includes(schema)) continue;
    const href = schema === "" ? `http://${raw}` : raw;
    if (isSuspicious(href)) continue;
    if (index > end) {
      segments.push({ start: end, text: body.slice(end, index) });
    }
    segments.push({ start: index, text: raw, href });
    end = lastIndex;
  }
  if (end < body.length) {
    segments.push({ start: end, text: body.slice(end) });
  }
  return segments;
}

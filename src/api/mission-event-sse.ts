export interface MissionSseFrame {
  readonly id: string | null;
  readonly event: string;
  readonly data: string;
}

export interface MissionSseDecoderOptions {
  readonly onFrame: (frame: MissionSseFrame) => void;
  readonly maxLineCharacters?: number;
  readonly maxFrameCharacters?: number;
}

const DEFAULT_MAX_LINE_CHARACTERS = 16_384;
const DEFAULT_MAX_FRAME_CHARACTERS = 32_768;

/**
 * Incremental, transport-neutral SSE framing parser.
 *
 * The authenticated host owns the HTTP connection and UTF-8 decoding. This
 * parser accepts decoded text chunks, handles chunk boundaries and CR/LF
 * variants, and bounds untrusted server input before dispatching frames.
 */
export function createMissionSseDecoder(options: MissionSseDecoderOptions) {
  const maxLineCharacters = options.maxLineCharacters ?? DEFAULT_MAX_LINE_CHARACTERS;
  const maxFrameCharacters = options.maxFrameCharacters ?? DEFAULT_MAX_FRAME_CHARACTERS;
  if (!Number.isSafeInteger(maxLineCharacters) || maxLineCharacters < 1 || maxLineCharacters > 65_536)
    throw new Error("SSE line limit must be between 1 and 65536 characters");
  if (!Number.isSafeInteger(maxFrameCharacters) || maxFrameCharacters < maxLineCharacters || maxFrameCharacters > 131_072)
    throw new Error("SSE frame limit must be between the line limit and 131072 characters");

  let buffer = "";
  let eventName = "";
  let lastEventId: string | null = null;
  let dataLines: string[] = [];
  let frameCharacters = 0;
  let skipLeadingLf = false;
  let closed = false;

  function resetFrame(): void {
    eventName = "";
    dataLines = [];
    frameCharacters = 0;
  }

  function dispatch(): void {
    if (dataLines.length > 0) {
      options.onFrame({
        id: lastEventId,
        event: eventName || "message",
        data: dataLines.join("\n"),
      });
    }
    resetFrame();
  }

  function processLine(line: string): void {
    if (line.length > maxLineCharacters) throw new Error("MISSION_SSE_LINE_TOO_LARGE");
    frameCharacters += line.length + 1;
    if (frameCharacters > maxFrameCharacters) throw new Error("MISSION_SSE_FRAME_TOO_LARGE");

    if (line === "") {
      dispatch();
      return;
    }
    if (line.startsWith(":")) return;

    const separator = line.indexOf(":");
    const field = separator < 0 ? line : line.slice(0, separator);
    let value = separator < 0 ? "" : line.slice(separator + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    switch (field) {
      case "event":
        eventName = value;
        break;
      case "data":
        dataLines.push(value);
        break;
      case "id":
        if (!value.includes("\0")) lastEventId = value;
        break;
      // `retry` is deliberately ignored; reconnect policy belongs to the bounded feed.
      default:
        break;
    }
  }

  function drainLines(): void {
    while (true) {
      const lf = buffer.indexOf("\n");
      const cr = buffer.indexOf("\r");
      let boundary = -1;
      if (lf >= 0 && cr >= 0) boundary = Math.min(lf, cr);
      else boundary = Math.max(lf, cr);
      if (boundary < 0) break;
      const line = buffer.slice(0, boundary);
      const trailingCarriageReturn = buffer[boundary] === "\r" && boundary === buffer.length - 1;
      const terminatorLength = buffer[boundary] === "\r" && buffer[boundary + 1] === "\n" ? 2 : 1;
      buffer = buffer.slice(boundary + terminatorLength);
      if (trailingCarriageReturn) skipLeadingLf = true;
      processLine(line);
    }
    if (buffer.length > maxLineCharacters) throw new Error("MISSION_SSE_LINE_TOO_LARGE");
  }

  return {
    push(chunk: string): void {
      if (closed) throw new Error("MISSION_SSE_DECODER_CLOSED");
      if (typeof chunk !== "string") throw new Error("MISSION_SSE_CHUNK_MUST_BE_TEXT");
      if (skipLeadingLf && chunk.length > 0) {
        if (chunk.startsWith("\n")) chunk = chunk.slice(1);
        skipLeadingLf = false;
      }
      buffer += chunk;
      drainLines();
    },
    /** Discard a truncated final frame; only blank-line-terminated events are trusted. */
    finish(): void {
      if (closed) return;
      closed = true;
      buffer = "";
      resetFrame();
    },
    state(): Readonly<{ bufferedCharacters: number; frameCharacters: number; closed: boolean }> {
      return { bufferedCharacters: buffer.length, frameCharacters, closed };
    },
  };
}

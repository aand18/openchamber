import { z } from "zod"
import type { JsonValue } from "@/lib/opencode/model"
import { EVENT_STREAM_WS_DEFLATE_TAG } from "./event-stream-compression"

const wsFrameSchema = z.object({
  type: z.enum(["ready", "event", "error", "backpressure", "upstream-unavailable"]),
  replayReset: z.boolean().optional(),
  replayed: z.boolean().optional(),
  cursor: z.string().optional(),
  payload: z.custom<JsonValue>(() => true).optional(),
  eventId: z.string().optional(),
  directory: z.string().optional(),
  message: z.string().optional(),
})

type WsFrame = z.infer<typeof wsFrameSchema>

export interface EventStreamWsFrameHandlers {
  onReady(frame: WsFrame): void
  onErrorFrame(message: string): void
  onBackpressure(): void
  onUpstreamUnavailable(): void
  onEventFrame(eventId: string | undefined, payload: JsonValue | undefined, directory: string | undefined): void
}

export interface EventStreamWsFrameConsumer {
  push(data: string | ArrayBuffer): boolean
  close(): void
}

export function createEventStreamWsFrameConsumer(handlers: EventStreamWsFrameHandlers): EventStreamWsFrameConsumer {
  let chain: Promise<void> = Promise.resolve()
  let closed = false
  let failed = false
  let writer: WritableStreamDefaultWriter<BufferSource> | null = null
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  let decoder: TextDecoder | null = null
  let pendingText = ""

  const dispatch = (raw: JsonValue) => {
    const parsed = wsFrameSchema.safeParse(raw)
    if (!parsed.success) return
    const frame = parsed.data
    if (frame.type === "ready") {
      handlers.onReady(frame)
      return
    }
    if (frame.type === "error") {
      handlers.onErrorFrame(frame.message ?? "")
      return
    }
    if (frame.type === "backpressure") {
      handlers.onBackpressure()
      return
    }
    if (frame.type === "upstream-unavailable") {
      handlers.onUpstreamUnavailable()
      return
    }
    handlers.onEventFrame(frame.eventId, frame.payload, frame.directory)
  }

  const pushBinary = (bytes: Uint8Array<ArrayBuffer>): boolean => {
    if (closed || failed) return false
    if (bytes.length === 0 || bytes[0] !== EVENT_STREAM_WS_DEFLATE_TAG) {
      console.warn("[event-pipeline] Dropped an untagged binary frame on the event stream")
      return false
    }
    chain = chain.then(async () => {
      if (closed || failed) return
      try {
        if (!writer || !reader || !decoder) {
          const inflater = new DecompressionStream("deflate-raw")
          writer = inflater.writable.getWriter()
          reader = inflater.readable.getReader()
          decoder = new TextDecoder()
        }
        await writer.write(bytes.subarray(1))
        for (;;) {
          const result = await reader.read()
          if (result.done) break
          pendingText += decoder.decode(result.value, { stream: true })
          let raw: JsonValue
          try {
            raw = JSON.parse(pendingText)
          } catch {
            continue
          }
          pendingText = ""
          dispatch(raw)
          return
        }
      } catch (error) {
        failed = true
        console.warn("[event-pipeline] Failed to inflate an event stream frame", error)
      }
    })
    return true
  }

  const consumer: EventStreamWsFrameConsumer = {
    push(data) {
      if (closed) return false
      if (data instanceof ArrayBuffer) {
        return pushBinary(new Uint8Array(data))
      }
      let raw: JsonValue
      try {
        raw = JSON.parse(data)
      } catch (error) {
        console.warn("[event-pipeline] Failed to parse WS frame", error)
        return true
      }
      dispatch(raw)
      return true
    },
    close() {
      closed = true
      const pending = writer?.close()
      pending?.catch(() => undefined)
    },
  }

  return consumer
}
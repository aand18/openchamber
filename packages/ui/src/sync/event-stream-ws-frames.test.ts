import { describe, expect, test } from "bun:test"

import {
  COMPRESSED_WS_FIXTURE_PLAIN,
  COMPRESSED_WS_FIXTURE_WIRE,
} from "./event-stream-ws-frames.fixture"
import { createEventStreamWsFrameConsumer } from "./event-stream-ws-frames"

const wireBytes = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))

type Dispatch = { type: string; detail: unknown }

// The fixture's heartbeat frame is not a wire frame type and is dropped by the
// schema, exactly as it is on the text path: three frames dispatch, the fourth
// only proves stream activity.
const FIXTURE_DISPATCHES = 3

const createRecorder = (expectedDispatches: number) => {
  const dispatches: Dispatch[] = []
  let resolved!: () => void
  const done = new Promise<void>((resolve) => { resolved = resolve })
  const record = (dispatch: Dispatch) => {
    dispatches.push(dispatch)
    if (dispatches.length >= expectedDispatches) resolved()
  }
  const consumer = createEventStreamWsFrameConsumer({
    onReady: (frame) => record({ type: "ready", detail: frame }),
    onErrorFrame: (message) => record({ type: "error", detail: message }),
    onBackpressure: () => record({ type: "backpressure", detail: null }),
    onUpstreamUnavailable: () => record({ type: "upstream-unavailable", detail: null }),
    onEventFrame: (eventId, payload, directory) => record({ type: "event", detail: { eventId, payload, directory } }),
  })
  return { dispatches, done, consumer }
}

describe("createEventStreamWsFrameConsumer", () => {
  test('counts liveness only for frames it can use', () => {
    const { consumer } = createRecorder(1)
    expect(consumer.push(JSON.stringify({ type: 'ready', scope: 'global' }))).toBe(true)
    // An untagged binary frame is dropped, so it must not count as stream activity.
    expect(consumer.push(Uint8Array.from([0x02, 0x00]).buffer)).toBe(false)
    consumer.close()
    expect(consumer.push(JSON.stringify({ type: 'ready', scope: 'global' }))).toBe(false)
  })

  test("dispatches text frames by type, exactly as the socket handler did", () => {
    const { dispatches, consumer } = createRecorder(5)
    consumer.push(JSON.stringify({ type: "ready", scope: "global", cursor: "evt_9" }))
    consumer.push(JSON.stringify({ type: "event", payload: { type: "session.text.delta" }, eventId: "evt_9", directory: "/repo" }))
    consumer.push(JSON.stringify({ type: "backpressure", bufferedBytes: 1, maxBytes: 2 }))
    consumer.push(JSON.stringify({ type: "upstream-unavailable" }))
    consumer.push(JSON.stringify({ type: "error", message: "boom" }))
    consumer.push(JSON.stringify({ type: "not-a-frame" }))
    consumer.push("{not json")
    expect(dispatches).toEqual([
      { type: "ready", detail: { type: "ready", cursor: "evt_9" } },
      { type: "event", detail: { eventId: "evt_9", payload: { type: "session.text.delta" }, directory: "/repo" } },
      { type: "backpressure", detail: null },
      { type: "upstream-unavailable", detail: null },
      { type: "error", detail: "boom" },
    ])
    consumer.close()
  })

  test("inflates the real server wire bytes into the same frames as the plain feed", async () => {
    const wire = createRecorder(FIXTURE_DISPATCHES)
    for (const frame of COMPRESSED_WS_FIXTURE_WIRE) {
      wire.consumer.push(wireBytes(frame).buffer)
    }
    await wire.done
    const plain = createRecorder(FIXTURE_DISPATCHES)
    for (const frame of COMPRESSED_WS_FIXTURE_PLAIN) plain.consumer.push(frame)
    plain.consumer.close()

    expect(wire.dispatches).toEqual(plain.dispatches)
    wire.consumer.close()
  })
})
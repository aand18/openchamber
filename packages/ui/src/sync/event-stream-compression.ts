export const EVENT_STREAM_DEFLATE_CAPABILITY = "deflate-stream"

export const EVENT_STREAM_WS_DEFLATE_TAG = 0x01

export const eventStreamCompressionCapable = () =>
  "DecompressionStream" in globalThis
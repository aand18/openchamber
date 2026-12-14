import { describe, expect, test } from 'bun:test'
import { openRuntimeWebSocket } from './runtime-socket'

describe('openRuntimeWebSocket', () => {
  test('delivers binary frames as ArrayBuffer when the caller asks for it', () => {
    const socket = openRuntimeWebSocket('ws://127.0.0.1:1/test', undefined, { binaryType: 'arraybuffer' })
    expect(socket.binaryType).toBe('arraybuffer')
  })
})
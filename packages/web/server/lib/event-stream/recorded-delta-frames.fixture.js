// Shape-faithful reconstruction of the 2026-12-14 live capture of
// /api/global/event/ws (498 frames / 205 KB, thinking-heavy window):
// the capture file itself was in /tmp and is gone, so these frames carry
// the measured wire shape (~400 B envelopes, doubled event ids, dominant
// reasoning deltas) and deterministic content. Byte-ratio claims stay
// measured on the live GlassWire/capture protocol in QA.md, not here.
const DIRECTORY = '/home/dev/openchamber';
const SESSION = 'ses_019b7c2e4f8a0d3c6b5a4928f1';
const MESSAGE = 'msg_019b7c2e4f8a0d3c6b5a4928f1';
const PHRASES = ['the ', 'quick ', 'brown ', 'fox ', 'jumps ', 'over ', 'lazy ', 'dog. '];

const evtId = (i) => `evt_019b7c2e4f8a0d3c6b5a49${String(i).padStart(4, '0')}`;

const eventFrame = (i, type, data) => JSON.stringify({
  type: 'event',
  payload: {
    id: evtId(i),
    type,
    created: 1797245000000 + i * 90,
    data: { sessionID: SESSION, assistantMessageID: MESSAGE, ...data },
    location: { directory: DIRECTORY },
  },
  eventId: evtId(i),
  directory: DIRECTORY,
});

export const RECORDED_DELTA_FRAMES = [
  ...Array.from({ length: 40 }, (_, i) =>
    eventFrame(i, 'session.reasoning.delta', { ordinal: i, delta: PHRASES[i % PHRASES.length] })),
  ...Array.from({ length: 10 }, (_, i) =>
    eventFrame(100 + i, 'session.text.delta', { ordinal: i, delta: PHRASES[(i + 3) % PHRASES.length] })),
  ...Array.from({ length: 5 }, (_, i) =>
    eventFrame(200 + i, 'session.tool.input.delta', { id: `tool_${i}`, delta: PHRASES[i % PHRASES.length] })),
  JSON.stringify({ type: 'ready', scope: 'global', cursor: evtId(39) }),
  JSON.stringify({ type: 'openchamber:heartbeat', timestamp: 1797245004000 }),
  JSON.stringify({ type: 'upstream-unavailable' }),
];
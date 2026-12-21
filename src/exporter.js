import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

// Offline, frame-by-frame video export. Every frame is rendered at the target
// resolution and encoded with WebCodecs, so the result is perfectly smooth no
// matter how slow the machine is.

const CANDIDATES = [
  { codec: 'avc1.640034', muxer: 'avc' }, // H.264 High, level 5.2
  { codec: 'avc1.4d0034', muxer: 'avc' }, // H.264 Main, level 5.2
  { codec: 'avc1.640033', muxer: 'avc' },
  { codec: 'avc1.640028', muxer: 'avc' },
  { codec: 'vp09.00.51.08', muxer: 'vp9' },
  { codec: 'av01.0.12M.08', muxer: 'av1' },
];

function bitrateFor(width, height, fps) {
  return Math.min(Math.round(width * height * fps * 0.2), 60_000_000);
}

export async function findMp4Config(width, height, fps) {
  if (!('VideoEncoder' in window)) return null;
  for (const c of CANDIDATES) {
    const config = {
      codec: c.codec,
      width,
      height,
      framerate: fps,
      bitrate: bitrateFor(width, height, fps),
      bitrateMode: 'variable',
      latencyMode: 'quality',
    };
    if (c.muxer === 'avc') config.avc = { format: 'avc' };
    try {
      const res = await VideoEncoder.isConfigSupported(config);
      if (res.supported) return { config, muxerCodec: c.muxer };
    } catch {
      // try the next candidate
    }
  }
  return null;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function abortError() {
  return new DOMException('Eksport przerwany', 'AbortError');
}

export async function encodeMp4({ width, height, fps, frames, renderFrame, onProgress, signal }) {
  const found = await findMp4Config(width, height, fps);
  if (!found) throw new Error('Ta przeglądarka nie obsługuje kodowania MP4 w tej rozdzielczości.');

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: found.muxerCodec, width, height, frameRate: fps },
    fastStart: 'in-memory',
  });

  let encodeError = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => (encodeError = e),
  });
  encoder.configure(found.config);

  const frameDur = 1e6 / fps;
  try {
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw abortError();
      if (encodeError) throw encodeError;
      const canvas = await renderFrame(i);
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(i * frameDur),
        duration: Math.round(frameDur),
      });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 4) await tick();
      onProgress?.((i + 1) / frames);
      if (i % 2 === 0) await tick();
    }
    await encoder.flush();
    if (encodeError) throw encodeError;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  muxer.finalize();
  return new Blob([muxer.target.buffer], { type: 'video/mp4' });
}

// Fallback for browsers without WebCodecs: deterministic frames pushed into a
// MediaRecorder at real-time pace.
export async function recordWebm({ canvas, width, height, fps, frames, renderFrame, onProgress, signal }) {
  const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
    MediaRecorder.isTypeSupported(m),
  );
  if (!mimeType) throw new Error('Ta przeglądarka nie obsługuje nagrywania wideo.');

  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0];
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrateFor(width, height, fps) });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));
  rec.start();

  const frameMs = 1000 / fps;
  let next = performance.now();
  try {
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw abortError();
      await renderFrame(i);
      track.requestFrame();
      onProgress?.((i + 1) / frames);
      next += frameMs;
      await new Promise((r) => setTimeout(r, Math.max(0, next - performance.now())));
    }
  } finally {
    rec.stop();
    await stopped;
    track.stop();
  }
  return new Blob(chunks, { type: 'video/webm' });
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

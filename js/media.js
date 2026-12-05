// Shrinks files before they are added to a note, so the notes repo stays small.
// - Photos: at most 1600 px on the long side, JPEG.
// - Audio: re-encoded to mono Opus at 24 kbit/s in an .ogg file (about 180 KB a minute, still
//   clear for speech and readable by Whisper). Uses the browser's own encoder (WebCodecs);
//   where that is missing the original file is kept.
// - Anything else (video, PDF, ...) is kept as it is.

export const MAX_BYTES = 25 * 1024 * 1024; // larger files are refused

const AUDIO_EXT = /^(ogg|opus|oga|m4a|mp3|wav|aac|amr|3gp|flac|weba)$/i;
const ext = (name) => (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || 'bin';

export async function prepareFile(file) {
  const name = (file.name || 'file').replace(/[[\]()\n]/g, ' ').trim();
  const type = file.type || '';
  if (type.startsWith('image/') && !/gif|svg/.test(type)) {
    return { blob: await resizeImage(file), ext: 'jpg', alt: '', kind: 'image' };
  }
  if (type.startsWith('audio/') || AUDIO_EXT.test(ext(name))) {
    const small = await toOpus(file).catch(() => null);
    if (small && small.size < file.size) return { blob: small, ext: 'ogg', alt: name.replace(/\.[^.]+$/, ''), kind: 'audio' };
    return { blob: file, ext: ext(name), alt: name.replace(/\.[^.]+$/, ''), kind: 'audio' };
  }
  return { blob: file, ext: ext(name), alt: name.replace(/\.[^.]+$/, ''), kind: type.startsWith('video/') ? 'video' : 'file' };
}

export async function resizeImage(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.8));
}

// ---------------------------------------------------------------- audio -> Ogg Opus

const RATE = 48000;

async function toOpus(file) {
  if (typeof AudioEncoder === 'undefined') return null;
  const config = { codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate: 24000 };
  if (!(await AudioEncoder.isConfigSupported(config)).supported) return null;

  // Decode (any format the phone can play) at 48 kHz and mix down to one channel.
  const decoded = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
  const pcm = new Float32Array(decoded.length);
  for (let c = 0; c < decoded.numberOfChannels; c++) {
    const ch = decoded.getChannelData(c);
    for (let i = 0; i < pcm.length; i++) pcm[i] += ch[i] / decoded.numberOfChannels;
  }

  const packets = [];
  let failed = null;
  const enc = new AudioEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push({ data, samples: Math.round(((chunk.duration || 20000) * RATE) / 1e6) });
    },
    error: (e) => { failed = e; },
  });
  enc.configure(config);
  for (let i = 0; i < pcm.length; i += RATE) {
    const part = pcm.subarray(i, Math.min(i + RATE, pcm.length));
    const frame = new AudioData({ format: 'f32', sampleRate: RATE, numberOfFrames: part.length, numberOfChannels: 1, timestamp: Math.round((i / RATE) * 1e6), data: part });
    enc.encode(frame);
    frame.close();
  }
  await enc.flush();
  enc.close();
  if (failed || !packets.length) return null;
  return oggOpus(packets);
}

// Minimal Ogg container for Opus (RFC 7845): header page, tags page, then audio pages.
function oggOpus(packets) {
  const serial = (Math.random() * 0xffffffff) >>> 0;
  const pages = [];
  let seq = 0;
  const page = (segs, granule, flags) => pages.push(oggPage(segs, granule, flags, serial, seq++));

  const head = new Uint8Array(19);
  head.set(new TextEncoder().encode('OpusHead'));
  const hv = new DataView(head.buffer);
  head[8] = 1; head[9] = 1;         // version, channels
  hv.setUint16(10, 312, true);       // pre-skip (libopus default)
  hv.setUint32(12, RATE, true);      // original sample rate
  page([head], 0, 2);                // 2 = first page

  const vendor = new TextEncoder().encode('notes-app');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(new TextEncoder().encode('OpusTags'));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  page([tags], 0, 0);

  let granule = 0, group = [], lacing = 0;
  packets.forEach((p, i) => {
    const need = Math.floor(p.data.length / 255) + 1;
    if (group.length && lacing + need > 255) { page(group, granule, 0); group = []; lacing = 0; }
    group.push(p.data); lacing += need; granule += p.samples;
    if (i === packets.length - 1) page(group, granule, 4); // 4 = last page
  });
  return new Blob(pages, { type: 'audio/ogg' });
}

function oggPage(segs, granule, flags, serial, seq) {
  const table = [];
  for (const s of segs) { let n = s.length; while (n >= 255) { table.push(255); n -= 255; } table.push(n); }
  const size = segs.reduce((a, s) => a + s.length, 0);
  const out = new Uint8Array(27 + table.length + size);
  const v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53]); // "OggS"
  out[5] = flags;
  v.setUint32(6, granule % 0x100000000, true);
  v.setUint32(10, Math.floor(granule / 0x100000000), true);
  v.setUint32(14, serial, true);
  v.setUint32(18, seq, true);
  out[26] = table.length;
  out.set(table, 27);
  let o = 27 + table.length;
  for (const s of segs) { out.set(s, o); o += s.length; }
  v.setUint32(22, crc(out), true);
  return out;
}

let CRC_TABLE;
function crc(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let r = i << 24;
      for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
      CRC_TABLE[i] = r >>> 0;
    }
  }
  let c = 0;
  for (const b of bytes) c = ((c << 8) ^ CRC_TABLE[((c >>> 24) ^ b) & 0xff]) >>> 0;
  return c;
}

export function sizeText(n) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

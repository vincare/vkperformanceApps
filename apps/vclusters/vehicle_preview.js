'use strict';

const zlib = require('zlib');
const { setImage } = require('./kit/record');

const IMAGE_ID = 0x5643;
const MAX_BYTES = 4 * 1024 * 1024;
const PNG = '89504e470d0a1a0a';

function paeth(a, b, c) {
    const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

async function decodePng(bytes) {
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    const type = bytes[25];
    if (bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(8) !== 13 ||
        !width || !height || width > 2048 || height > 2048 ||
        bytes[24] !== 8 || (type !== 2 && type !== 6) || bytes[26] || bytes[27] || bytes[28]) {
        throw new Error('Unsupported BMW preview PNG');
    }
    const chunks = [];
    for (let p = 8; p + 12 <= bytes.length;) {
        const length = bytes.readUInt32BE(p), name = bytes.toString('ascii', p + 4, p + 8);
        const end = p + 8 + length;
        if (end + 4 > bytes.length) throw new Error('Truncated BMW preview PNG');
        if (name === 'IDAT') chunks.push(bytes.slice(p + 8, end));
        if (name === 'IEND') break;
        p = end + 4;
    }
    const channels = type === 6 ? 4 : 3, stride = width * channels;
    const raw = Buffer.alloc((stride + 1) * height);
    await new Promise((resolve, reject) => {
        const inflate = zlib.createInflate();
        let offset = 0;
        inflate.on('data', (chunk) => {
            if (offset + chunk.length > raw.length) {
                inflate.destroy(new Error('BMW preview PNG exceeds declared dimensions'));
                return;
            }
            chunk.copy(raw, offset);
            offset += chunk.length;
        });
        inflate.on('error', reject);
        inflate.on('end', () => offset === raw.length ? resolve() : reject(new Error('Incomplete BMW preview pixels')));
        inflate.end(Buffer.concat(chunks));
    });
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        const start = y * (stride + 1) + 1, filter = raw[start - 1];
        if (filter > 4) throw new Error('Invalid BMW preview PNG filter');
        for (let x = 0; x < stride; x++) {
            const i = start + x;
            const a = x >= channels ? raw[i - channels] : 0;
            const b = y ? raw[i - stride - 1] : 0;
            const c = y && x >= channels ? raw[i - stride - 1 - channels] : 0;
            let predictor = 0;
            if (filter === 1) predictor = a;
            else if (filter === 2) predictor = b;
            else if (filter === 3) predictor = (a + b) >> 1;
            else if (filter === 4) predictor = paeth(a, b, c);
            raw[i] += predictor;
        }
        for (let x = 0; x < width; x++) {
            const from = start + x * channels, to = (y * width + x) * 4;
            pixels[to] = raw[from];
            pixels[to + 1] = raw[from + 1];
            pixels[to + 2] = raw[from + 2];
            pixels[to + 3] = channels === 4 ? raw[from + 3] : 255;
        }
    }
    const scale = Math.min(1, 720 / width, 330 / height);
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    if (w === width && h === height) return { w, h, data: pixels };
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
        const row = Math.floor((y + 0.5) * height / h) * width;
        for (let x = 0; x < w; x++) {
            const from = (row + Math.floor((x + 0.5) * width / w)) * 4;
            data.set(pixels.subarray(from, from + 4), (y * w + x) * 4);
        }
    }
    return { w, h, data };
}

async function load(signals, proxy, size, current) {
    const read = async (startIndex, count) => {
        const reply = await signals.call(proxy, 'requestModelData', { startIndex, count }, 3000);
        if (!reply || (reply.result !== 0 && reply.result !== 'NO_ERROR')) throw new Error('BMW model request: ' + (reply && reply.result));
        const data = reply.buffer;
        if (!(Buffer.isBuffer(data) || Array.isArray(data) || data instanceof Uint8Array) || data.length !== count) {
            throw new Error('Incomplete BMW model data');
        }
        return Buffer.from(data);
    };
    const header = await read(0, Math.min(64, size));
    if (!current()) return null;
    if (header.toString('hex', 0, 8) !== PNG) throw new Error('BMW model is not a PNG (header ' + header.toString('hex', 0, 8) + ')');
    if (size < 33 || size > MAX_BYTES) throw new Error('BMW preview PNG size outside supported range');
    const chunks = [header];
    for (let offset = header.length; offset < size && current();) {
        const chunk = await read(offset, Math.min(64000, size - offset));
        chunks.push(chunk);
        offset += chunk.length;
    }
    if (!current()) return null;
    const image = await decodePng(Buffer.concat(chunks));
    if (!current()) return null;
    setImage(IMAGE_ID, image.w, image.h, image.data);
    return { id: IMAGE_ID, w: image.w, h: image.h };
}

module.exports = { load };

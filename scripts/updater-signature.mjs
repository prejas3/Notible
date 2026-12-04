import { createHash, createPublicKey, verify } from 'node:crypto';

const ed25519Spki = Buffer.from('302a300506032b6570032100', 'hex');
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function decodeBase64(value) {
  if (typeof value !== 'string' || value.length === 0) throw new Error('Missing base64 data');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new Error('Invalid base64 data');
  return bytes;
}

function algorithm(packet) {
  return packet.subarray(0, 2).toString('latin1');
}

export function updaterVerifier(encodedKey) {
  const [, keyLine] = utf8.decode(decodeBase64(encodedKey)).split(/\r?\n/);
  const keyPacket = decodeBase64(keyLine);
  if (keyPacket.length !== 42 || !['Ed', 'ED'].includes(algorithm(keyPacket))) {
    throw new Error('Invalid Minisign public key');
  }
  const key = createPublicKey({
    key: Buffer.concat([ed25519Spki, keyPacket.subarray(10)]),
    format: 'der',
    type: 'spki',
  });

  return (content, encodedSignature) => {
    const [, signatureLine, comment, globalLine] = utf8.decode(decodeBase64(encodedSignature)).split(/\r?\n/);
    const packet = decodeBase64(signatureLine);
    const globalSignature = decodeBase64(globalLine);
    const prefix = 'trusted comment: ';
    if (packet.length !== 74 || globalSignature.length !== 64 || !comment?.startsWith(prefix)) {
      throw new Error('Invalid Minisign signature');
    }
    const mode = algorithm(packet);
    if (!['Ed', 'ED'].includes(mode)) throw new Error('Unsupported Minisign signature algorithm');
    if (!keyPacket.subarray(2, 10).equals(packet.subarray(2, 10))) {
      throw new Error('Signature key ID does not match the shipped public key');
    }
    // CCS/1 RULE: mirror Tauri's Minisign verification, including the signed trusted comment.
    const message = mode === 'ED' ? createHash('blake2b512').update(content).digest() : content;
    const signature = packet.subarray(10);
    const trustedData = Buffer.concat([signature, Buffer.from(comment.slice(prefix.length), 'utf8')]);
    if (!verify(null, message, key, signature) || !verify(null, trustedData, key, globalSignature)) {
      throw new Error('Signature does not verify against the shipped public key');
    }
  };
}

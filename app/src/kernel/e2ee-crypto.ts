/**
 * 端到端加密的密码学原语。全部用浏览器原生 WebCrypto，不引入第三方库。
 *
 * 设计（只用于私聊）：
 *
 *   身份密钥对   ECDH P-256，每台设备一对，公钥经服务端交换
 *   会话密钥     ECDH(自己私钥, 对方公钥) → HKDF-SHA256 → AES-256-GCM
 *   私钥保护     密码 → PBKDF2-SHA256(310k 轮) → AES-256-GCM 包裹私钥
 *   跨设备       包裹后的私钥放「与自己的私聊」快照，随账号同步
 *
 * 服务端只看到密文与公钥。它没有密码，也没有任何私钥，因此解不开正文。
 *
 * 诚实的边界：
 * - 公钥经服务端分发，所以**必须核对指纹**才能排除中间人。UI 会给出指纹。
 * - 忘记密码 = 私钥无法解开 = 历史消息永久不可读。没有找回后门。
 * - 没有前向保密（每会话固定密钥）。做到 Signal 级别需要双棘轮，不在本次范围。
 */

const PBKDF2_ROUNDS = 310_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export type WrappedKey = {
  /** base64 盐。 */
  salt: string;
  /** base64 IV。 */
  iv: string;
  /** base64 密文（PKCS#8 私钥被 AES-GCM 包裹）。 */
  data: string;
  rounds: number;
};

export type IdentityPublic = {
  /** base64 raw 公钥（P-256 未压缩点，65 字节）。 */
  key: string;
  /** 指纹：公钥 SHA-256 前 16 字节，冒号分隔十六进制。 */
  fingerprint: string;
};

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) out[index] = binary.charCodeAt(index);
  return out;
}

/** 公钥指纹：让人能口头/扫码核对，排除中间人。 */
export async function fingerprintOf(rawPublicKey: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', rawPublicKey);
  return [...new Uint8Array(digest).slice(0, 16)]
    .map((byte) => byte.toString(16).padStart(2, '0').toUpperCase())
    .join(':');
}

/** 生成一对身份密钥。私钥导出为 PKCS#8，随后立刻被密码包裹。 */
export async function generateIdentity(): Promise<{
  publicKey: IdentityPublic;
  privateKeyPkcs8: ArrayBuffer;
}> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits'
  ]);
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  return {
    publicKey: { key: toBase64(raw), fingerprint: await fingerprintOf(raw) },
    privateKeyPkcs8: pkcs8
  };
}

/** 密码 → 包裹密钥。盐随机，轮数固定并写进结果以便将来调整。 */
async function deriveWrappingKey(password: string, salt: Uint8Array, rounds: number) {
  const material = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveKey'
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: rounds, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapPrivateKey(
  privateKeyPkcs8: ArrayBuffer,
  password: string
): Promise<WrappedKey> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveWrappingKey(password, salt, PBKDF2_ROUNDS);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, privateKeyPkcs8);
  return { salt: toBase64(salt), iv: toBase64(iv), data: toBase64(data), rounds: PBKDF2_ROUNDS };
}

/** 解不开就抛错——密码错了或数据被改过，两者都不该静默降级。 */
export async function unwrapPrivateKey(
  wrapped: WrappedKey,
  password: string
): Promise<ArrayBuffer> {
  const key = await deriveWrappingKey(password, fromBase64(wrapped.salt), wrapped.rounds);
  try {
    return await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(wrapped.iv) as BufferSource },
      key,
      fromBase64(wrapped.data) as BufferSource
    );
  } catch {
    throw new Error('密码不正确，无法解锁加密身份');
  }
}

async function importPrivate(pkcs8: ArrayBuffer): Promise<CryptoKey> {
  return crypto.subtle.importKey('pkcs8', pkcs8, { name: 'ECDH', namedCurve: 'P-256' }, false, [
    'deriveBits'
  ]);
}

async function importPublic(base64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    fromBase64(base64) as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
}

/**
 * 双方 ECDH 协商出同一把会话密钥。
 *
 * info 里绑定房间 id 与双方公钥指纹（排序后拼接），确保：
 * - 不同房间的密钥不同
 * - 换了对端公钥就换密钥，不会误用
 */
export async function deriveConversationKey(
  privateKeyPkcs8: ArrayBuffer,
  peerPublicKeyBase64: string,
  roomId: string,
  selfFingerprint: string,
  peerFingerprint: string
): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await importPublic(peerPublicKeyBase64) },
    await importPrivate(privateKeyPkcs8),
    256
  );
  const material = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const identities = [selfFingerprint, peerFingerprint].sort().join('|');
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode(`chatcraft-e2ee-v1:${roomId}`),
      info: enc.encode(identities)
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** 加密正文。每条消息独立随机 IV，绝不复用。 */
export async function encryptText(
  key: CryptoKey,
  plaintext: string
): Promise<{ iv: string; data: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    enc.encode(plaintext) as BufferSource
  );
  return { iv: toBase64(iv), data: toBase64(data) };
}

export async function decryptText(
  key: CryptoKey,
  payload: { iv: string; data: string }
): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(payload.iv) as BufferSource },
    key,
    fromBase64(payload.data) as BufferSource
  );
  return dec.decode(plain);
}

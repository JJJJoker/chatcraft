// 用 Node 的 WebCrypto 验证原语：协商一致、加解密往返、错密码失败。
// Node 26 已内置全局 crypto（WebCrypto），直接用。
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (b) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const fails = [];
const check = (n, ok, d='') => { console.log(`${ok?'PASS':'FAIL'}  ${n}${d?` — ${d}`:''}`); if(!ok) fails.push(n); };

async function identity() {
  const pair = await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'}, true, ['deriveBits']);
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const digest = await crypto.subtle.digest('SHA-256', raw);
  const fp = [...new Uint8Array(digest).slice(0,16)].map(x=>x.toString(16).padStart(2,'0').toUpperCase()).join(':');
  return { pub: b64(raw), fp, pkcs8 };
}
async function wrap(pkcs8, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const m = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const k = await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:310000,hash:'SHA-256'}, m, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
  const data = await crypto.subtle.encrypt({name:'AES-GCM',iv}, k, pkcs8);
  return { salt:b64(salt), iv:b64(iv), data:b64(data), rounds:310000 };
}
async function unwrap(w, password) {
  const m = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const k = await crypto.subtle.deriveKey({name:'PBKDF2',salt:unb64(w.salt),iterations:w.rounds,hash:'SHA-256'}, m, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
  return crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(w.iv)}, k, unb64(w.data));
}
async function conv(privPkcs8, peerPub, roomId, fpA, fpB) {
  const priv = await crypto.subtle.importKey('pkcs8', privPkcs8, {name:'ECDH',namedCurve:'P-256'}, false, ['deriveBits']);
  const pub = await crypto.subtle.importKey('raw', unb64(peerPub), {name:'ECDH',namedCurve:'P-256'}, false, []);
  const shared = await crypto.subtle.deriveBits({name:'ECDH',public:pub}, priv, 256);
  const m = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode(`chatcraft-e2ee-v1:${roomId}`),info:enc.encode([fpA,fpB].sort().join('|'))}, m, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt']);
}

const A = await identity(), B = await identity();
check('指纹格式正确', /^[0-9A-F]{2}(:[0-9A-F]{2}){15}$/.test(A.fp), A.fp.slice(0,23));
check('双方指纹不同', A.fp !== B.fp);

const w = await wrap(A.pkcs8, 'Correct!Pass123');
const back = await unwrap(w, 'Correct!Pass123');
check('包裹后可解回', new Uint8Array(back).length === new Uint8Array(A.pkcs8).length);
let wrongFailed = false;
try { await unwrap(w, 'WrongPass!123'); } catch { wrongFailed = true; }
check('错密码解不开', wrongFailed);

const room = 'Rtest123456';
const kA = await conv(A.pkcs8, B.pub, room, A.fp, B.fp);
const kB = await conv(B.pkcs8, A.pub, room, B.fp, A.fp);
const text = '这是端到端加密的正文 🔐 with unicode';
const iv = crypto.getRandomValues(new Uint8Array(12));
const ct = await crypto.subtle.encrypt({name:'AES-GCM',iv}, kA, enc.encode(text));
const pt = dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv}, kB, ct));
check('双方协商出同一密钥（可互相解密）', pt === text, pt);

const kOther = await conv(A.pkcs8, B.pub, 'Rother999', A.fp, B.fp);
let crossFailed = false;
try { await crypto.subtle.decrypt({name:'AES-GCM',iv}, kOther, ct); } catch { crossFailed = true; }
check('换房间密钥不同（跨房间解不开）', crossFailed);

const C = await identity();
const kImpostor = await conv(A.pkcs8, C.pub, room, A.fp, C.fp);
let mitmFailed = false;
try { await crypto.subtle.decrypt({name:'AES-GCM',iv}, kImpostor, ct); } catch { mitmFailed = true; }
check('换对端公钥解不开（指纹绑定生效）', mitmFailed);

// 篡改密文必须失败（GCM 认证）
const tampered = new Uint8Array(ct); tampered[0] ^= 0xff;
let tamperFailed = false;
try { await crypto.subtle.decrypt({name:'AES-GCM',iv}, kB, tampered); } catch { tamperFailed = true; }
check('密文被篡改则解密失败', tamperFailed);

console.log(fails.length ? `\nRESULT: FAILED (${fails.length})` : '\nRESULT: OK');
process.exitCode = fails.length ? 1 : 0;

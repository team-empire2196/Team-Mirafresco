/*
 * decrypt.js - Opens password-protected Excel files (ECMA-376 "Agile" encryption,
 * the default for Excel 2010+) entirely in the browser.
 *  - Password hashing: pure-JS SHA-512 (fast, synchronous; 100k spins).
 *  - AES-CBC: WebCrypto (crypto.subtle).
 *  - OLE container: SheetJS's bundled CFB reader (XLSX.CFB).
 * Nothing is stored; the password only lives in memory during the call.
 * Works in browsers and Node 18+ (globalThis.crypto.subtle).
 */
(function (root) {
  'use strict';

  // ---------- SHA-512 (pure JS, hi/lo 32-bit words) ----------
  var K = [
    0x428a2f98, 0xd728ae22, 0x71374491, 0x23ef65cd, 0xb5c0fbcf, 0xec4d3b2f, 0xe9b5dba5, 0x8189dbbc,
    0x3956c25b, 0xf348b538, 0x59f111f1, 0xb605d019, 0x923f82a4, 0xaf194f9b, 0xab1c5ed5, 0xda6d8118,
    0xd807aa98, 0xa3030242, 0x12835b01, 0x45706fbe, 0x243185be, 0x4ee4b28c, 0x550c7dc3, 0xd5ffb4e2,
    0x72be5d74, 0xf27b896f, 0x80deb1fe, 0x3b1696b1, 0x9bdc06a7, 0x25c71235, 0xc19bf174, 0xcf692694,
    0xe49b69c1, 0x9ef14ad2, 0xefbe4786, 0x384f25e3, 0x0fc19dc6, 0x8b8cd5b5, 0x240ca1cc, 0x77ac9c65,
    0x2de92c6f, 0x592b0275, 0x4a7484aa, 0x6ea6e483, 0x5cb0a9dc, 0xbd41fbd4, 0x76f988da, 0x831153b5,
    0x983e5152, 0xee66dfab, 0xa831c66d, 0x2db43210, 0xb00327c8, 0x98fb213f, 0xbf597fc7, 0xbeef0ee4,
    0xc6e00bf3, 0x3da88fc2, 0xd5a79147, 0x930aa725, 0x06ca6351, 0xe003826f, 0x14292967, 0x0a0e6e70,
    0x27b70a85, 0x46d22ffc, 0x2e1b2138, 0x5c26c926, 0x4d2c6dfc, 0x5ac42aed, 0x53380d13, 0x9d95b3df,
    0x650a7354, 0x8baf63de, 0x766a0abb, 0x3c77b2a8, 0x81c2c92e, 0x47edaee6, 0x92722c85, 0x1482353b,
    0xa2bfe8a1, 0x4cf10364, 0xa81a664b, 0xbc423001, 0xc24b8b70, 0xd0f89791, 0xc76c51a3, 0x0654be30,
    0xd192e819, 0xd6ef5218, 0xd6990624, 0x5565a910, 0xf40e3585, 0x5771202a, 0x106aa070, 0x32bbd1b8,
    0x19a4c116, 0xb8d2d0c8, 0x1e376c08, 0x5141ab53, 0x2748774c, 0xdf8eeb99, 0x34b0bcb5, 0xe19b48a8,
    0x391c0cb3, 0xc5c95a63, 0x4ed8aa4a, 0xe3418acb, 0x5b9cca4f, 0x7763e373, 0x682e6ff3, 0xd6b2b8a3,
    0x748f82ee, 0x5defb2fc, 0x78a5636f, 0x43172f60, 0x84c87814, 0xa1f0ab72, 0x8cc70208, 0x1a6439ec,
    0x90befffa, 0x23631e28, 0xa4506ceb, 0xde82bde9, 0xbef9a3f7, 0xb2c67915, 0xc67178f2, 0xe372532b,
    0xca273ece, 0xea26619c, 0xd186b8c7, 0x21c0c207, 0xeada7dd6, 0xcde0eb1e, 0xf57d4f7f, 0xee6ed178,
    0x06f067aa, 0x72176fba, 0x0a637dc5, 0xa2c898a6, 0x113f9804, 0xbef90dae, 0x1b710b35, 0x131c471b,
    0x28db77f5, 0x23047d84, 0x32caab7b, 0x40c72493, 0x3c9ebe0a, 0x15c9bebc, 0x431d67c4, 0x9c100d4c,
    0x4cc5d4be, 0xcb3e42b6, 0x597f299c, 0xfc657e2a, 0x5fcb6fab, 0x3ad6faec, 0x6c44198c, 0x4a475817
  ];
  var W = new Int32Array(160);

  function sha512(msg) {
    var h = [0x6a09e667, 0xf3bcc908, 0xbb67ae85, 0x84caa73b, 0x3c6ef372, 0xfe94f82b, 0xa54ff53a, 0x5f1d36f1,
      0x510e527f, 0xade682d1, 0x9b05688c, 0x2b3e6c1f, 0x1f83d9ab, 0xfb41bd6b, 0x5be0cd19, 0x137e2179];
    var len = msg.length, blocks = Math.ceil((len + 17) / 128), buf = new Uint8Array(blocks * 128);
    buf.set(msg); buf[len] = 0x80;
    var bits = len * 8, dv = new DataView(buf.buffer);
    dv.setUint32(buf.length - 4, bits >>> 0); dv.setUint32(buf.length - 8, Math.floor(bits / 4294967296));
    for (var b = 0; b < blocks; b++) {
      var off = b * 128, i;
      for (i = 0; i < 32; i++) W[i] = dv.getInt32(off + i * 4);
      for (i = 32; i < 160; i += 2) {
        var xh = W[i - 30], xl = W[i - 29];
        var s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
        var s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25));
        xh = W[i - 4]; xl = W[i - 3];
        var s1h = ((xh >>> 19) | (xl << 13)) ^ ((xl >>> 29) | (xh << 3)) ^ (xh >>> 6);
        var s1l = ((xl >>> 19) | (xh << 13)) ^ ((xh >>> 29) | (xl << 3)) ^ ((xl >>> 6) | (xh << 26));
        var l = (s0l >>> 0) + (W[i - 13] >>> 0) + (s1l >>> 0) + (W[i - 31] >>> 0);
        var hh = s0h + W[i - 14] + s1h + W[i - 32] + Math.floor(l / 4294967296);
        W[i] = hh | 0; W[i + 1] = l | 0;
      }
      var ah = h[0], al = h[1], bh = h[2], bl = h[3], ch = h[4], cl = h[5], dh = h[6], dl = h[7],
        eh = h[8], el = h[9], fh = h[10], fl = h[11], gh = h[12], gl = h[13], hh2 = h[14], hl = h[15];
      for (i = 0; i < 160; i += 2) {
        var S1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
        var S1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
        var chh = (eh & fh) ^ (~eh & gh), chl = (el & fl) ^ (~el & gl);
        var t1l = (hl >>> 0) + (S1l >>> 0) + (chl >>> 0) + (K[i + 1] >>> 0) + (W[i + 1] >>> 0);
        var t1h = hh2 + S1h + chh + K[i] + W[i] + Math.floor(t1l / 4294967296);
        var S0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
        var S0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
        var mjh = (ah & bh) ^ (ah & ch) ^ (bh & ch), mjl = (al & bl) ^ (al & cl) ^ (bl & cl);
        var t2l = (S0l >>> 0) + (mjl >>> 0), t2h = S0h + mjh + Math.floor(t2l / 4294967296);
        hh2 = gh; hl = gl; gh = fh; gl = fl; fh = eh; fl = el;
        var nel = (dl >>> 0) + (t1l >>> 0); eh = (dh + t1h + Math.floor(nel / 4294967296)) | 0; el = nel | 0;
        dh = ch; dl = cl; ch = bh; cl = bl; bh = ah; bl = al;
        var nal = (t1l >>> 0) + (t2l >>> 0); ah = (t1h + t2h + Math.floor(nal / 4294967296)) | 0; al = nal | 0;
      }
      var add = [ah, al, bh, bl, ch, cl, dh, dl, eh, el, fh, fl, gh, gl, hh2, hl];
      for (i = 0; i < 16; i += 2) {
        var lo = (h[i + 1] >>> 0) + (add[i + 1] >>> 0);
        h[i] = (h[i] + add[i] + Math.floor(lo / 4294967296)) | 0; h[i + 1] = lo | 0;
      }
    }
    var out = new Uint8Array(64), odv = new DataView(out.buffer);
    for (var j = 0; j < 16; j++) odv.setInt32(j * 4, h[j]);
    return out;
  }

  function concat() {
    var n = 0, i; for (i = 0; i < arguments.length; i++) n += arguments[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < arguments.length; i++) { out.set(arguments[i], o); o += arguments[i].length; }
    return out;
  }
  function b64(s) {
    if (typeof atob === 'function') { var bin = atob(s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
    return new Uint8Array(Buffer.from(s, 'base64'));
  }
  function le32(n) { var u = new Uint8Array(4); new DataView(u.buffer).setUint32(0, n, true); return u; }
  function utf16le(s) { var u = new Uint8Array(s.length * 2); for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); u[i * 2] = c & 255; u[i * 2 + 1] = c >> 8; } return u; }
  function fix(buf, n, pad) { if (buf.length >= n) return buf.slice(0, n); var o = new Uint8Array(n).fill(pad); o.set(buf); return o; }
  function eq(a, b) { if (a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }

  // AES-CBC decrypt WITHOUT padding using WebCrypto (which always expects PKCS#7):
  // append one extra block that decrypts to a full padding block, then let WebCrypto strip it.
  async function aesCbcRaw(keyBytes, iv, data) {
    var subtle = root.crypto.subtle;
    var key = await subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']);
    var last = data.slice(data.length - 16);
    var pad = new Uint8Array(16).fill(16);
    var extra = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: last }, key, pad)).slice(0, 16);
    var plain = await subtle.decrypt({ name: 'AES-CBC', iv: iv }, key, concat(data, extra));
    return { bytes: new Uint8Array(plain), key: key };
  }

  function attr(xml, el, name) {
    var m = new RegExp('<(?:\\w+:)?' + el + '\\b[^>]*?\\s' + name + '="([^"]*)"').exec(xml);
    return m ? m[1] : null;
  }

  function isZip(u8) { return u8[0] === 0x50 && u8[1] === 0x4b; }
  function isOle(u8) { return u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0; }

  /**
   * decryptWorkbook(bytes, password, onProgress) -> Uint8Array (plain .xlsx zip)
   * Throws Error with .code = 'WRONG_PASSWORD' | 'NOT_EXCEL' | 'UNSUPPORTED_ENCRYPTION' | 'PASSWORD_REQUIRED'
   */
  async function decryptWorkbook(bytes, password, onProgress) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var prog = onProgress || function () {};
    if (isZip(u8)) return u8; // not encrypted
    if (!isOle(u8)) throw Object.assign(new Error('This is not an Excel (.xlsx) file.'), { code: 'NOT_EXCEL' });
    var CFB = (root.XLSX && root.XLSX.CFB) || root.CFB;
    var cfb = CFB.read(u8, { type: 'array' });
    var infoE = CFB.find(cfb, 'EncryptionInfo'), pkgE = CFB.find(cfb, 'EncryptedPackage');
    if (!infoE || !pkgE) throw Object.assign(new Error('This looks like an old .xls file, not an encrypted .xlsx. Please save it as .xlsx.'), { code: 'NOT_EXCEL' });
    if (!password) throw Object.assign(new Error('This workbook is password protected. Please type the Excel password.'), { code: 'PASSWORD_REQUIRED' });
    var info = new Uint8Array(infoE.content), pkg = new Uint8Array(pkgE.content);
    var vMajor = info[0] | (info[1] << 8), vMinor = info[2] | (info[3] << 8);
    if (!(vMajor === 4 && vMinor === 4)) throw Object.assign(new Error('Unsupported Excel encryption (version ' + vMajor + '.' + vMinor + '). Re-save the file in a recent Excel with a password.'), { code: 'UNSUPPORTED_ENCRYPTION' });
    var xml = new TextDecoder('utf-8').decode(info.slice(8));
    var kdSalt = b64(attr(xml, 'keyData', 'saltValue'));
    var kdBlock = +attr(xml, 'keyData', 'blockSize');
    var kdKeyBits = +attr(xml, 'keyData', 'keyBits');
    var kdHash = attr(xml, 'keyData', 'hashAlgorithm');
    var encHash = attr(xml, 'encryptedKey', 'hashAlgorithm');
    if (kdHash !== 'SHA512' || encHash !== 'SHA512' || attr(xml, 'keyData', 'cipherAlgorithm') !== 'AES') {
      throw Object.assign(new Error('Unsupported encryption settings (' + kdHash + '). Re-save the file in a recent Excel.'), { code: 'UNSUPPORTED_ENCRYPTION' });
    }
    var spin = +attr(xml, 'encryptedKey', 'spinCount');
    var pSalt = b64(attr(xml, 'encryptedKey', 'saltValue'));
    var pKeyBits = +attr(xml, 'encryptedKey', 'keyBits');
    var pHashSize = +attr(xml, 'encryptedKey', 'hashSize');
    var pSaltSize = +attr(xml, 'encryptedKey', 'saltSize');
    var encVerIn = b64(attr(xml, 'encryptedKey', 'encryptedVerifierHashInput'));
    var encVerHash = b64(attr(xml, 'encryptedKey', 'encryptedVerifierHashValue'));
    var encKeyVal = b64(attr(xml, 'encryptedKey', 'encryptedKeyValue'));

    prog('Checking password...');
    var h = sha512(concat(pSalt, utf16le(password)));
    var buf = new Uint8Array(68);
    for (var i = 0; i < spin; i++) { buf.set(le32(i), 0); buf.set(h, 4); h = sha512(buf); }
    function derive(blockKey) { return fix(sha512(concat(h, new Uint8Array(blockKey))), pKeyBits / 8, 0x36); }
    var kIn = derive([0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79]);
    var kHash = derive([0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e]);
    var kVal = derive([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]);
    var verIn = (await aesCbcRaw(kIn, pSalt, encVerIn)).bytes.slice(0, pSaltSize);
    var verHash = (await aesCbcRaw(kHash, pSalt, encVerHash)).bytes.slice(0, pHashSize);
    if (!eq(sha512(verIn).slice(0, pHashSize), verHash)) {
      throw Object.assign(new Error('Wrong Excel password. Please check and try again.'), { code: 'WRONG_PASSWORD' });
    }
    var secret = (await aesCbcRaw(kVal, pSalt, encKeyVal)).bytes.slice(0, kdKeyBits / 8);

    prog('Password OK. Decrypting workbook...');
    var size = new DataView(pkg.buffer, pkg.byteOffset, 8).getUint32(0, true) + new DataView(pkg.buffer, pkg.byteOffset, 8).getUint32(4, true) * 4294967296;
    var body = pkg.subarray(8), SEG = 4096, nSeg = Math.ceil(body.length / SEG);
    var out = new Uint8Array(nSeg * SEG);
    var subtle = root.crypto.subtle;
    var key = await subtle.importKey('raw', secret, { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']);
    var pad = new Uint8Array(16).fill(16);
    for (var s = 0; s < nSeg; s++) {
      var seg = body.subarray(s * SEG, Math.min(body.length, (s + 1) * SEG));
      var iv = sha512(concat(kdSalt, le32(s))).slice(0, kdBlock);
      var lastB = seg.slice(seg.length - 16);
      var extra = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: lastB }, key, pad)).slice(0, 16);
      var plain = new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv: iv }, key, concat(seg, extra)));
      out.set(plain, s * SEG);
      if (s % 400 === 0) prog('Decrypting... ' + Math.round(s * 100 / nSeg) + '%');
    }
    var result = out.slice(0, size);
    if (!isZip(result)) throw Object.assign(new Error('Wrong Excel password. Please check and try again.'), { code: 'WRONG_PASSWORD' });
    return result;
  }

  var api = { decryptWorkbook: decryptWorkbook, sha512: sha512, isZip: isZip, isOle: isOle };
  root.TEDecrypt = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

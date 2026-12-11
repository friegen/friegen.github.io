/*
  エンコード・デコードのツール（4ページ共通の動き）
    /dev-tools/base64/      … Base64 エンコード・デコード（data-tool="base64"）
    /dev-tools/url-encode/  … URL エンコード・デコード（data-tool="url"）
    /dev-tools/jwt-decode/  … JWT デコード（data-tool="jwt"）
    /dev-tools/unix-time/   … Unix 時間 ⇄ 日時（data-tool="unix"）
  ページの #ed-root の data-tool を見て、そのツールの動きだけを始める。
  入力はすべてブラウザの中だけで処理し、どこにも送らない（保存もしない）。
  見た目は style.css（共通）と encode-decode.css。
*/
(function (global) {
  "use strict";

  /* ================= 共通の部品 ================= */

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function num(n) { return Number(n).toLocaleString("ja-JP"); }

  function formatBytes(n) {
    if (n < 1024) return num(n) + " バイト";
    if (n < 1024 * 1024) return num(n) + " バイト（" + (n / 1024).toFixed(1) + " KB）";
    return num(n) + " バイト（" + (n / 1024 / 1024).toFixed(1) + " MB）";
  }

  // 何文字目かを「N 行目・M 文字目」で
  function lineCol(text, index) {
    var before = text.slice(0, index).split("\n");
    return before.length + " 行目・" + (before[before.length - 1].length + 1) + " 文字目";
  }

  // 目に見えない文字はコードで見せる
  function showChar(ch) {
    var cp = ch.codePointAt(0);
    var code = "U+" + cp.toString(16).toUpperCase().padStart(4, "0");
    if (cp < 0x21 || cp === 0x7f || (cp >= 0x80 && cp < 0xa1) || cp === 0x3000 || cp === 0xfeff) return code;
    return "「" + ch + "」（" + code + "）";
  }

  /* ---------- 文字コード（UTF-8・Shift_JIS・EUC-JP） ----------
    ブラウザの TextEncoder は UTF-8 にしか変換できないので、Shift_JIS・EUC-JP は
    TextDecoder で全部の2バイトの組を読み、逆引きの表を作る（はじめて使うときに1回だけ）。
    重なる文字の選び方は WHATWG Encoding（ブラウザがフォームを送るとき）と同じにする。 */
  var CHARSET_LABEL = { "utf-8": "UTF-8", "shift_jis": "Shift_JIS", "euc-jp": "EUC-JP" };
  var legacyTables = {};

  function buildLegacyTable(cs) {
    var pairs = [], lead, trail;
    if (cs === "shift_jis") {
      for (lead = 0x81; lead <= 0xfc; lead++) {
        if (lead >= 0xa0 && lead <= 0xdf) continue; // 半角カナ（1バイト）
        if (lead >= 0xed && lead <= 0xef) continue; // NEC 選定 IBM 拡張。FA〜FC と同じ文字なので、そちらを使う
        for (trail = 0x40; trail <= 0xfc; trail++) if (trail !== 0x7f) pairs.push(lead, trail);
      }
    } else {
      for (lead = 0xa1; lead <= 0xfe; lead++) for (trail = 0xa1; trail <= 0xfe; trail++) pairs.push(lead, trail);
    }
    var count = pairs.length / 2, i, map = new Map(), decoder = new TextDecoder(cs);
    // 組ごとに改行をはさんで1回で読む（速い）。読めない組は U+FFFD になる
    var buf = new Uint8Array(count * 3);
    for (i = 0; i < count; i++) { buf[i * 3] = pairs[i * 2]; buf[i * 3 + 1] = pairs[i * 2 + 1]; buf[i * 3 + 2] = 0x0a; }
    var parts = decoder.decode(buf).split("\n");
    if (parts.length !== count + 1) {
      parts = [];
      for (i = 0; i < count; i++) parts.push(decoder.decode(new Uint8Array([pairs[i * 2], pairs[i * 2 + 1]])));
    }
    for (i = 0; i < count; i++) {
      var ch = parts[i];
      if (ch && ch.length === 1 && ch !== "\ufffd" && !map.has(ch)) map.set(ch, (pairs[i * 2] << 8) | pairs[i * 2 + 1]);
    }
    return map;
  }

  /* ブラウザの表（Windows の CP932 と同じ）にないが、JIS X 0208 では同じ位置にある文字。
    Mac などで入力した 〜（波ダッシュ U+301C）など。ブラウザは表せない文字として扱うが、
    サーバーの多くは CP932 で読むので、同じ位置の文字（～ U+FF5E など）として変換し、お知らせする */
  var JIS_COMPAT = { 0x301c: "\uff5e", 0x2016: "\u2225", 0x00a2: "\uffe0", 0x00a3: "\uffe1", 0x00ac: "\uffe2" };

  // 文字列 → バイト。表せない文字は bad に（同じ文字は1回だけ、最大 20 個）。JIS_COMPAT で置き換えた文字は subst に
  function encodeText(str, cs) {
    if (cs === "utf-8") return { bytes: new TextEncoder().encode(str), bad: [], badCount: 0, subst: [] };
    var map = legacyTables[cs] || (legacyTables[cs] = buildLegacyTable(cs));
    var out = new Uint8Array(str.length * 3), n = 0, bad = [], badCount = 0, subst = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) { out[n++] = c; continue; }
      if (c === 0xa5) { out[n++] = 0x5c; continue; }
      if (c === 0x203e) { out[n++] = 0x7e; continue; }
      if (c >= 0xff61 && c <= 0xff9f) { if (cs === "euc-jp") out[n++] = 0x8e; out[n++] = c - 0xff61 + 0xa1; continue; }
      var ch = c === 0x2212 ? "\uff0d" : str.charAt(i);
      var code = map.get(ch);
      if (code === undefined && JIS_COMPAT[c]) {
        code = map.get(JIS_COMPAT[c]);
        if (code !== undefined && subst.indexOf(str.charAt(i)) < 0) subst.push(str.charAt(i));
      }
      if (code === undefined) {
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) { ch = str.substr(i, 2); i++; }
        badCount++;
        if (bad.length < 20 && bad.indexOf(ch) < 0) bad.push(ch);
        continue;
      }
      out[n++] = code >> 8; out[n++] = code & 0xff;
    }
    return { bytes: out.subarray(0, n), bad: bad, badCount: badCount, subst: subst };
  }

  // JIS_COMPAT で置き換えた文字のお知らせ
  function substNote(cs, subst) {
    return { kind: "info", text: subst.map(function (ch) { return ch + "（U+" + ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0") + "）"; }).join("・") +
      " は、" + CHARSET_LABEL[cs] + " の同じ位置の文字にしました（Windows やブラウザでは " + subst.map(function (ch) { return JIS_COMPAT[ch.charCodeAt(0)]; }).join("・") + " として読まれます）。" };
  }

  // バイト → 文字列。fatal なら読めないバイトで例外
  function decodeText(bytes, cs, fatal) {
    return new TextDecoder(cs, { fatal: !!fatal }).decode(bytes);
  }

  function tryDecode(bytes, cs) {
    try { return decodeText(bytes, cs, true); } catch (e) { return null; }
  }

  // 日本語の文字が多いか（ほかの文字コードとして読めたときに、すすめるかどうか）
  function looksJapanese(s) {
    if (!s || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/.test(s)) return false;
    var jp = (s.match(/[\u3040-\u30ff\u4e00-\u9fff\uff66-\uff9f]/g) || []).length;
    return jp >= 2 && jp >= s.replace(/[\x00-\x7f]/g, "").length * 0.6;
  }

  /* ---------- Base64 ---------- */

  function bytesToBase64(bytes) {
    var parts = [], CH = 0x6000; // 3 の倍数で区切る
    for (var i = 0; i < bytes.length; i += CH) parts.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + CH))));
    return parts.join("");
  }

  // 正しい文字だけで、長さが 4 の倍数（= 付き）の Base64 → バイト
  function base64ToBytes(b64) {
    var pad = b64.slice(-2) === "==" ? 2 : b64.slice(-1) === "=" ? 1 : 0;
    var out = new Uint8Array(b64.length / 4 * 3 - pad), n = 0, CH = 0x8000;
    for (var i = 0; i < b64.length; i += CH) {
      var bin = atob(b64.slice(i, i + CH));
      for (var j = 0; j < bin.length; j++) out[n++] = bin.charCodeAt(j);
    }
    return out;
  }

  function toBase64Url(b64) { return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }

  function wrapLines(s, width) {
    if (!width || s.length <= width) return s;
    var out = [];
    for (var i = 0; i < s.length; i += width) out.push(s.slice(i, i + width));
    return out.join("\n");
  }

  /*
    貼り付けた Base64 を読む。改行・空白は無視し、URL セーフ（- _）と = のないものも読む。
    data URL（data:image/png;base64,...）なら先頭を外して種類を覚える。
    → { ok: true, bytes, urlSafe, noPadding, mime, dataUrl } / { ok: false, message }
  */
  function parseBase64(text) {
    var s = text, offset = 0, mime = null, dataUrl = false;
    var m = /^\s*data:([^,]*),/i.exec(s.slice(0, 500));
    if (m) {
      if (!/;base64$/i.test(m[1])) return { ok: false, message: "data URL ですが、Base64 ではありません（「;base64,」がありません）。" };
      dataUrl = true;
      mime = m[1].replace(/;base64$/i, "").split(";")[0].trim().toLowerCase() || null;
      offset = m[0].length;
      s = s.slice(offset);
    }
    var bad = /[^A-Za-z0-9+/=_\-\s]/.exec(s);
    if (bad) {
      return { ok: false, message: lineCol(text, offset + bad.index) + "に、Base64 で使わない文字 " + showChar(String.fromCodePoint(s.codePointAt(bad.index))) + " があります。Base64 で使う文字は A〜Z・a〜z・0〜9・+ /（URL セーフでは - _）と、最後の = だけです。" };
    }
    s = s.replace(/\s+/g, "");
    if (!s) return { ok: false, empty: true };
    var hasStd = /[+/]/.test(s), hasUrl = /[-_]/.test(s);
    if (hasStd && hasUrl) return { ok: false, message: "ふつうの Base64 の文字（+ /）と URL セーフの文字（- _）が混ざっています。別々の Base64 をつなげていないか確かめてください。" };
    var eq = s.indexOf("="), body = s, padLen = 0;
    if (eq >= 0) {
      if (!/^=+$/.test(s.slice(eq))) return { ok: false, message: "「=」は最後にしか付きません。途中に「=」があります（" + (eq + 1) + " 文字目。改行・空白は数えません）。2つの Base64 をつなげていないか確かめてください。" };
      body = s.slice(0, eq); padLen = s.length - eq;
      if (!body) return { ok: false, message: "「=」だけで、デコードする中身がありません。" };
      if (padLen > 2) return { ok: false, message: "最後の「=」が多すぎます（" + padLen + " 個。多くても 2 個です）。" };
    }
    if (body.length % 4 === 1) return { ok: false, message: "文字の数が合いません（" + num(body.length) + " 文字。4 で割って 1 余る長さは Base64 になりません）。最後が切れていないか確かめてください。" };
    if (hasUrl) body = body.replace(/-/g, "+").replace(/_/g, "/");
    var need = (4 - body.length % 4) % 4;
    return {
      ok: true,
      bytes: base64ToBytes(body + "==".slice(0, need)),
      urlSafe: hasUrl,
      noPadding: need > 0 && padLen === 0,
      mime: mime,
      dataUrl: dataUrl
    };
  }

  // ファイルの先頭のバイトから種類を当てる
  function sniff(b) {
    function at(i, arr) { for (var k = 0; k < arr.length; k++) if (b[i + k] !== arr[k]) return false; return true; }
    function ascii(i, s) { for (var k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false; return true; }
    if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png", label: "PNG 画像" };
    if (at(0, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg", label: "JPEG 画像" };
    if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return { mime: "image/gif", ext: "gif", label: "GIF 画像" };
    if (ascii(0, "RIFF") && ascii(8, "WEBP")) return { mime: "image/webp", ext: "webp", label: "WebP 画像" };
    if (ascii(4, "ftypavif")) return { mime: "image/avif", ext: "avif", label: "AVIF 画像" };
    if (ascii(4, "ftypheic") || ascii(4, "ftypheix") || ascii(4, "ftypmif1")) return { mime: "image/heic", ext: "heic", label: "HEIC 画像" };
    if (ascii(4, "ftyp")) return { mime: "video/mp4", ext: "mp4", label: "MP4 などの動画・音声" };
    if (ascii(0, "%PDF-")) return { mime: "application/pdf", ext: "pdf", label: "PDF" };
    if (at(0, [0x50, 0x4b, 0x03, 0x04])) return { mime: "application/zip", ext: "zip", label: "ZIP（または docx・xlsx・apk など）" };
    if (at(0, [0x1f, 0x8b])) return { mime: "application/gzip", ext: "gz", label: "gzip で圧縮したデータ" };
    if (ascii(0, "wOF2")) return { mime: "font/woff2", ext: "woff2", label: "WOFF2 フォント" };
    if (ascii(0, "ID3") || at(0, [0xff, 0xfb])) return { mime: "audio/mpeg", ext: "mp3", label: "MP3 音声" };
    return null;
  }

  var MIME_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "application/pdf": "pdf", "application/json": "json", "text/plain": "txt", "text/html": "html", "text/css": "css", "font/woff2": "woff2" };

  // 制御文字（タブ・改行を除く）が入っていたらテキストではないとみなす
  function isProbablyText(s) {
    if (s.indexOf("\u0000") >= 0) return false;
    var ctl = (s.match(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/g) || []).length;
    return ctl === 0 || ctl < s.length * 0.01;
  }

  function hexDump(bytes, limit) {
    var lines = [], n = Math.min(bytes.length, limit);
    for (var i = 0; i < n; i += 16) {
      var hex = [], asc = "";
      for (var j = i; j < i + 16; j++) {
        if (j < n) { hex.push((bytes[j] < 16 ? "0" : "") + bytes[j].toString(16).toUpperCase()); asc += bytes[j] >= 0x20 && bytes[j] < 0x7f ? String.fromCharCode(bytes[j]) : "."; }
        else hex.push("  ");
      }
      lines.push(i.toString(16).toUpperCase().padStart(8, "0") + "  " + hex.slice(0, 8).join(" ") + "  " + hex.slice(8).join(" ") + "  " + asc);
    }
    if (bytes.length > limit) lines.push("…（先頭の " + num(limit) + " バイトだけを表示。全部で " + num(bytes.length) + " バイト）");
    return lines.join("\n");
  }

  /* ---------- URL エンコード（パーセントエンコーディング） ---------- */

  var URL_METHODS = {
    component: /[A-Za-z0-9\-_.!~*'()]/,          // encodeURIComponent と同じ
    uri: /[A-Za-z0-9\-_.!~*'();,/?:@&=+$#]/,     // encodeURI と同じ
    form: /[A-Za-z0-9*\-._]/,                     // application/x-www-form-urlencoded（空白は +）
    rfc3986: /[A-Za-z0-9\-._~]/                   // RFC 3986 の非予約文字だけを残す
  };
  var urlTables = {};
  function urlTable(method) {
    if (urlTables[method]) return urlTables[method];
    var t = new Array(256), keep = URL_METHODS[method];
    for (var b = 0; b < 256; b++) {
      var ch = String.fromCharCode(b);
      t[b] = b < 128 && keep.test(ch) ? ch : "%" + (b < 16 ? "0" : "") + b.toString(16).toUpperCase();
    }
    if (method === "form") t[0x20] = "+";
    return (urlTables[method] = t);
  }

  function percentEncode(str, method, cs) {
    var enc = encodeText(str, cs), t = urlTable(method), bytes = enc.bytes, parts = [], CH = 0x10000;
    for (var i = 0; i < bytes.length; i += CH) {
      var piece = new Array(Math.min(CH, bytes.length - i));
      for (var j = 0; j < piece.length; j++) piece[j] = t[bytes[i + j]];
      parts.push(piece.join(""));
    }
    return { text: parts.join(""), bad: enc.bad, badCount: enc.badCount, subst: enc.subst };
  }

  /*
    %XX と ASCII の文字をまとめてバイトにし、選んだ文字コードで読む。
    Shift_JIS では 2 バイトめが ASCII の文字のまま残ることがある（ア → %83A）ので、%XX だけを切り出して読んではいけない。
    ASCII 以外の文字（そのまま書いた日本語など）はそのまま。
    → { text, count（%XX の数）, strayPercent（%XX になっていない % の数）, invalid（読めないバイトがあった）, plus（空白にした + の数） }
  */
  function isHexCode(c) { return (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102); }
  function percentDecode(str, cs, plusSpace) {
    var out = [], buf = new Uint8Array(str.length), n = 0, count = 0, stray = 0, invalid = false, plus = 0;
    function flush() {
      if (!n) return;
      var bytes = buf.subarray(0, n), s = tryDecode(bytes, cs);
      if (s === null) { invalid = true; s = decodeText(bytes, cs, false); }
      out.push(s);
      n = 0;
    }
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c === 0x25) {
        if (i + 2 < str.length && isHexCode(str.charCodeAt(i + 1)) && isHexCode(str.charCodeAt(i + 2))) {
          buf[n++] = parseInt(str.substr(i + 1, 2), 16); count++; i += 2;
        } else { stray++; buf[n++] = c; }
      } else if (c === 0x2b && plusSpace) { plus++; buf[n++] = 0x20; }
      else if (c < 0x80) buf[n++] = c;
      else {
        flush();
        var j = i + 1;
        while (j < str.length && str.charCodeAt(j) >= 0x80) j++;
        out.push(str.slice(i, j));
        i = j - 1;
      }
    }
    flush();
    return { text: out.join(""), count: count, strayPercent: stray, invalid: invalid, plus: plus };
  }

  // URL・クエリ文字列から「キー=値」を取り出す
  function parseQuery(text, cs, plusSpace) {
    var s = text.trim(), q, qi = s.indexOf("?");
    if (qi >= 0) q = s.slice(qi + 1);
    else if (/^[^\s=&?#/]+=/.test(s) && !/\s/.test(s)) q = s;
    else return null;
    var hi = q.indexOf("#");
    if (hi >= 0) q = q.slice(0, hi);
    var pairs = q.split("&").filter(Boolean);
    if (!pairs.length) return null;
    return pairs.map(function (p) {
      var i = p.indexOf("=");
      return [percentDecode(i < 0 ? p : p.slice(0, i), cs, plusSpace).text, i < 0 ? "" : percentDecode(p.slice(i + 1), cs, plusSpace).text];
    });
  }

  /* ---------- 日時 ---------- */

  var WEEK = "日月火水木金土";
  var JST = 9 * 60;
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function pad3(n) { return n < 10 ? "00" + n : n < 100 ? "0" + n : "" + n; }

  // zone: "jst" / "utc" / "local"
  function offsetOf(ms, zone) {
    if (zone === "jst") return JST;
    if (zone === "utc") return 0;
    return -new Date(ms).getTimezoneOffset();
  }
  function partsOf(ms, zone) {
    var d = new Date(ms + offsetOf(ms, zone) * 60000);
    var y = d.getUTCFullYear();
    return { y: y, M: d.getUTCMonth() + 1, D: d.getUTCDate(), h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(), ms: d.getUTCMilliseconds(), w: d.getUTCDay() };
  }
  function yearStr(y) { return y < 0 ? "-" + String(-y).padStart(4, "0") : y > 9999 ? "+" + y : String(y).padStart(4, "0"); }
  function formatDate(ms, zone, withMs) {
    var p = partsOf(ms, zone);
    return yearStr(p.y) + "/" + pad2(p.M) + "/" + pad2(p.D) + "（" + WEEK.charAt(p.w) + "） " + pad2(p.h) + ":" + pad2(p.m) + ":" + pad2(p.s) + (withMs ? "." + pad3(p.ms) : "");
  }
  function formatOffset(min) {
    if (min === 0) return "Z";
    var a = Math.abs(min);
    return (min < 0 ? "-" : "+") + pad2(Math.floor(a / 60)) + ":" + pad2(a % 60);
  }
  // ISO 8601 で 0〜9999 年の外は ±6 桁（JavaScript の toISOString と同じ形）
  function isoYear(y) { return y >= 0 && y <= 9999 ? String(y).padStart(4, "0") : (y < 0 ? "-" : "+") + String(Math.abs(y)).padStart(6, "0"); }
  function formatIso(ms, zone, withMs) {
    var p = partsOf(ms, zone);
    return isoYear(p.y) + "-" + pad2(p.M) + "-" + pad2(p.D) + "T" + pad2(p.h) + ":" + pad2(p.m) + ":" + pad2(p.s) + (withMs ? "." + pad3(p.ms) : "") + formatOffset(offsetOf(ms, zone));
  }
  // 今からどのくらい前・後か
  function relative(ms, now) {
    var diff = ms - now, a = Math.abs(diff), sec = Math.floor(a / 1000);
    if (sec < 1) return "今";
    var d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60, t;
    if (d >= 365) t = "約 " + num(Math.round(d / 365.2425 * 10) / 10) + " 年";
    else if (d >= 1) t = d + " 日" + (h ? " " + h + " 時間" : "");
    else if (h >= 1) t = h + " 時間" + (m ? " " + m + " 分" : "");
    else if (m >= 1) t = m + " 分" + (s ? " " + s + " 秒" : "");
    else t = s + " 秒";
    return diff < 0 ? t + "前" : "あと " + t;
  }
  function localZoneName() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { return ""; }
  }

  var MAX_MS = 8.64e15; // JavaScript の Date で表せる範囲（±1 億日）
  var UNIT = {
    s: { f: 1000, label: "秒" }, ms: { f: 1, label: "ミリ秒" },
    us: { f: 0.001, label: "マイクロ秒" }, ns: { f: 0.000001, label: "ナノ秒" }
  };

  /*
    Unix 時間の数字を読む。unit が "auto" なら桁数で決める
    （11 桁までは秒、12〜14 桁はミリ秒、15〜17 桁はマイクロ秒、18 桁からはナノ秒）。
    → { ok, ms, unit, digits, exact（小数のない秒か） } / { ok: false, message }
  */
  function parseUnix(text, unit) {
    var s = String(text).normalize("NFKC").trim().replace(/[,_\s]/g, "").replace(/^−/, "-");
    if (!s) return { ok: false, empty: true };
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) return { ok: false, message: "数字だけを入れてください（例: 1700000000）。日時から Unix 時間にするときは、右（下）の「日時 → Unix 時間」を使います。" };
    var digits = s.replace(/^[+-]/, "").split(".")[0].replace(/^0+/, "").length;
    var u = unit;
    if (u === "auto") u = digits <= 11 ? "s" : digits <= 14 ? "ms" : digits <= 17 ? "us" : "ns";
    var value = Number(s), ms = value * UNIT[u].f;
    if (!isFinite(ms) || Math.abs(ms) > MAX_MS) return { ok: false, message: "大きすぎて日時にできません（表せるのは 1970 年の前後 約 27 万年まで）。単位が合っているか確かめてください。" };
    // 小数点以下の誤差（0.1 秒 → 100.00000000000001 ミリ秒 など）をミリ秒でそろえる
    ms = Math.round(ms * 1000) / 1000;
    return { ok: true, ms: ms, unit: u, digits: digits, auto: unit === "auto" };
  }

  /*
    日時の文字列を読む。例: 2026-12-11 13:00:00 / 2026/12/11 13:00 / 2026年12月11日 13時5分
    / 2026-12-11T04:00:00Z / 2026-12-11T13:00:00+09:00。時刻がなければ 0 時。
    時差が書いていなければ zone（jst / utc / local）で読む。
  */
  // Date.UTC は 0〜99 年を 1900 年代にしてしまうので、年はあとから入れる
  function utcMs(y, M, D, h, mi, sec) {
    var d = new Date(Date.UTC(2000, M - 1, D, h, mi, sec));
    d.setUTCFullYear(y, M - 1, D);
    return d.getTime();
  }
  // ブラウザの時間帯での日時 → ms（0〜99 年も）
  function localMs(y, M, D, h, mi, sec) {
    var d = new Date(2000, M - 1, D, h, mi, sec);
    d.setFullYear(y, M - 1, D);
    return d.getTime();
  }
  var MONTHS_EN = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?(\s|,|-|\d|$)/i;

  function parseDateInput(text, zone) {
    var raw = String(text).normalize("NFKC").trim();
    if (!raw) return { ok: false, empty: true };
    // 午前・午後・AM・PM（12 時間制）
    var ampm = null, orig = raw;
    var ap = /(午前|午後|\b[ap]\.?m\.?(?=\s|$))/i.exec(raw);
    if (ap) { ampm = /午後|^p/i.test(ap[1]) ? "pm" : "am"; var apJa = /^午/.test(ap[1]); raw = (raw.slice(0, ap.index) + " " + raw.slice(ap.index + ap[1].length)).trim(); }
    var s = raw
      .replace(/[(（][日月火水木金土](曜日?)?[)）]/g, " ")
      .replace(/年|月/g, "-").replace(/日/g, " ").replace(/時/g, ":").replace(/分/g, ":").replace(/秒/g, "")
      .replace(/\s+/g, " ").replace(/:(\s|$)/g, "$1").trim();
    var m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]\s*(\d{1,2})(?::(\d{1,2})(?::(\d{1,2})(?:[.,](\d{1,9}))?)?)?)?\s*(Z|UTC|GMT|JST|[+-]\d{2}(?::?\d{2})?)?$/i.exec(s);
    if (!m) {
      /* 英語の形（Fri, 11 Dec 2026 04:00:00 GMT など）はブラウザに読ませる。
         ブラウザの読み取りはゆるく、「hello 2026」も 2026 年 1 月 1 日にしてしまうので、月の名前があるときだけ */
      if (MONTHS_EN.test(orig) && /\d{4}/.test(orig)) {
        var t = Date.parse(orig);
        if (!isNaN(t)) {
          if (/(\bGMT|\bUTC|\bZ\b|[+-]\d{2}:?\d{2}\b|\b[A-Z]{2,4}T\b)/.test(orig)) return { ok: true, ms: t, zoneUsed: "text", note: "英語の日時の形として、書いてある時差で読みました。" };
          // 時差が書いていないときは、選んだ時間帯で読み直す（ブラウザは自分の時間帯で読むため）
          var ld = new Date(t);
          if (zone !== "local") {
            var off = zone === "jst" ? JST : 0;
            t = utcMs(ld.getFullYear(), ld.getMonth() + 1, ld.getDate(), ld.getHours(), ld.getMinutes(), ld.getSeconds()) + ld.getMilliseconds() - off * 60000;
          }
          return { ok: true, ms: t, zoneUsed: zone, note: "英語の日時の形として、" + (zone === "jst" ? "日本時間" : zone === "utc" ? "UTC" : "ブラウザの時間帯") + "で読みました。" };
        }
      }
      return { ok: false, message: "日時の形が読み取れません。例: 2026-12-11 13:00:00、2026/12/11 13:00、2026年12月11日 13時5分、2026年12月11日 午後3時、2026-12-11T04:00:00Z" };
    }
    var y = +m[1], M = +m[2], D = +m[3], h = m[4] ? +m[4] : 0, mi = m[5] ? +m[5] : 0, sec = m[6] ? +m[6] : 0;
    if (ampm) {
      if (!m[4] || h > 12) return { ok: false, message: "午前・午後（AM・PM）を付けるときは、時を 0〜12 で入れてください。" };
      // 「午前12時」「午後12時」は正午か夜中の 0 時か、人によって読み方が違う（英語の 12 AM・12 PM は決まっている）
      if (apJa && h === 12) return { ok: false, message: "「" + ap[1] + "12時」は、正午とも夜中の 0 時とも読めます。24 時間制（正午は 12時、夜中は 0時）で入れてください。" };
      h = h % 12 + (ampm === "pm" ? 12 : 0);
    }
    var frac = m[7] ? Number(("0." + m[7])) * 1000 : 0;
    if (M < 1 || M > 12) return { ok: false, message: M + " 月はありません。" };
    var dim = new Date(Date.UTC(2000, M, 0)).getUTCDate();
    if (M === 2) dim = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
    if (D < 1 || D > dim) return { ok: false, message: y + " 年 " + M + " 月に " + D + " 日はありません。" };
    if (h > 23) return { ok: false, message: "時は 0〜23 で入れてください。" };
    if (mi > 59) return { ok: false, message: "分は 0〜59 で入れてください。" };
    if (sec > 59) return { ok: false, message: sec === 60 ? "うるう秒（60 秒）は Unix 時間では表せません（Unix 時間はうるう秒を数えません）。" : "秒は 0〜59 で入れてください。" };
    var tz = m[8] ? m[8].toUpperCase() : null, offset, zoneUsed = zone;
    var utc = utcMs(y, M, D, h, mi, sec) + Math.round(frac * 1000) / 1000;
    if (tz) {
      zoneUsed = "text";
      if (tz === "Z" || tz === "UTC" || tz === "GMT") offset = 0;
      else if (tz === "JST") offset = JST;
      else { var om = /([+-])(\d{2}):?(\d{2})?/.exec(tz); offset = (om[1] === "-" ? -1 : 1) * (+om[2] * 60 + (om[3] ? +om[3] : 0)); }
      return { ok: true, ms: utc - offset * 60000, zoneUsed: zoneUsed, offset: offset };
    }
    if (zone === "local") {
      return { ok: true, ms: localMs(y, M, D, h, mi, sec) + Math.round(frac * 1000) / 1000, zoneUsed: "local" };
    }
    offset = zone === "jst" ? JST : 0;
    return { ok: true, ms: utc - offset * 60000, zoneUsed: zone, offset: offset };
  }

  /* ---------- JWT ---------- */

  // JWT の部分は Base64URL（- _・= なし）。ふつうの Base64（+ /・=）でも読むが、jwtLoose に印を付ける
  var jwtLoose = false;
  function b64urlToBytes(part, name) {
    if (/[^A-Za-z0-9_\-+/=]/.test(part)) {
      var i = part.search(/[^A-Za-z0-9_\-+/=]/);
      throw new Error(name + "に、Base64URL で使わない文字 " + showChar(String.fromCodePoint(part.codePointAt(i))) + " があります。");
    }
    var r = parseBase64(part);
    if (!r.ok) throw new Error(name + "を Base64URL として読めません。" + (r.message || ""));
    if (/[+/=]/.test(part)) jwtLoose = true;
    return r.bytes;
  }

  /*
    JSON の文字列を、元の字句のまま字下げして整形する（JSON.parse してから JSON.stringify すると、
    JavaScript の数値で表せない大きな数（12345678901234567890 → …67000）や 1e400（→ null）が変わってしまうため）。
    JSON.parse で正しいと確かめたものだけを渡す。いちばん外側のオブジェクトの値の字句も返す（raw）
  */
  function prettyJson(text) {
    var out = [], depth = 0, raw = {}, i = 0, n = text.length, lastKey = null, prev = "", stack = [];
    function nl() { return "\n" + "  ".repeat(depth); }
    while (i < n) {
      var c = text.charAt(i), tok;
      if (c === " " || c === "\t" || c === "\n" || c === "\r") { i++; continue; }
      if (c === '"') {
        var j = i + 1;
        while (j < n && text.charAt(j) !== '"') j += text.charAt(j) === "\\" ? 2 : 1;
        tok = text.slice(i, j + 1); i = j + 1;
      } else if ("{}[],:".indexOf(c) >= 0) { tok = c; i++; }
      else { var k = i; while (k < n && !/[\s{}\[\],:"]/.test(text.charAt(k))) k++; tok = text.slice(i, k); i = k; }
      if (tok === "{" || tok === "[") {
        var m = i; while (m < n && /\s/.test(text.charAt(m))) m++;
        if (text.charAt(m) === (tok === "{" ? "}" : "]")) { out.push(tok + text.charAt(m)); i = m + 1; prev = "v"; continue; }
        stack.push(tok); depth++; out.push(tok + nl()); prev = tok; continue;
      }
      if (tok === "}" || tok === "]") { stack.pop(); depth--; out.push(nl() + tok); prev = "v"; continue; }
      if (tok === ",") { out.push("," + nl()); prev = ","; continue; }
      if (tok === ":") { out.push(": "); prev = ":"; continue; }
      // 文字列・数・true / false / null
      if (depth === 1 && stack[0] === "{") {
        if (prev === ":") raw[lastKey] = tok;
        else { try { lastKey = JSON.parse(tok); } catch (e) { lastKey = null; } }
      }
      out.push(tok); prev = "v";
    }
    return { text: out.join(""), raw: raw };
  }

  function decodeJsonPart(part, name) {
    var bytes = b64urlToBytes(part, name), text;
    try { text = decodeText(bytes, "utf-8", true); }
    catch (e) { throw new Error(name + "が UTF-8 の文字として読めません（JWT のヘッダー・ペイロードは UTF-8 の JSON です）。"); }
    var value;
    try { value = JSON.parse(text); } catch (e) { return { json: false, text: text }; }
    var pretty = prettyJson(text);
    return { json: true, value: value, text: text, pretty: pretty.text, raw: pretty.raw };
  }

  /*
    JWT（JWS のコンパクト形式「ヘッダー.ペイロード.署名」）を読む。署名は確かめない。
    5 つに分かれていれば JWE（暗号化された JWT）とみなし、ヘッダーだけ読む。
  */
  function decodeJwt(text) {
    var s = String(text).trim()
      .replace(/^authorization\s*:\s*/i, "").replace(/^bearer\s+/i, "")
      .replace(/^["'`]+|["'`]+$/g, "").replace(/\s+/g, "");
    if (!s) return { state: "empty" };
    var parts = s.split(".");
    jwtLoose = false;
    try {
      if (parts.length === 5) {
        var jh = decodeJsonPart(parts[0], "ヘッダー");
        return { state: "jwe", header: jh };
      }
      if (parts.length !== 3) {
        return { state: "error", message: "JWT は「.」で区切られた 3 つの部分（ヘッダー.ペイロード.署名）からできています。今の入力は " + parts.length + " つに分かれています。" + (parts.length === 1 ? "トークンの一部だけを貼り付けていないか確かめてください。" : "") };
      }
      if (!parts[0]) return { state: "error", message: "ヘッダー（1 つめ）が空です。" };
      var header = decodeJsonPart(parts[0], "ヘッダー（1 つめ）");
      if (!header.json || !header.value || typeof header.value !== "object" || Array.isArray(header.value)) {
        return { state: "error", message: "ヘッダー（1 つめ）が JSON のオブジェクトではありません。JWT ではないかもしれません。読めた中身: " + (header.text || "").slice(0, 80) };
      }
      var payload = parts[1] ? decodeJsonPart(parts[1], "ペイロード（2 つめ）") : { json: false, text: "" };
      // 署名が壊れていても、ヘッダー・ペイロードは見せる
      var sigBytes = 0, sigError = null;
      if (parts[2]) { try { sigBytes = b64urlToBytes(parts[2], "署名（3 つめ）").length; } catch (e) { sigError = e.message; } }
      return { state: "ok", header: header, payload: payload, signature: parts[2], signatureBytes: sigBytes, signatureError: sigError, loose: jwtLoose, parts: parts };
    } catch (e) {
      return { state: "error", message: e.message };
    }
  }

  var core = {
    escapeHtml: escapeHtml, encodeText: encodeText, decodeText: decodeText,
    bytesToBase64: bytesToBase64, base64ToBytes: base64ToBytes, parseBase64: parseBase64, toBase64Url: toBase64Url, wrapLines: wrapLines, sniff: sniff,
    percentEncode: percentEncode, percentDecode: percentDecode, parseQuery: parseQuery,
    parseUnix: parseUnix, parseDateInput: parseDateInput, formatDate: formatDate, formatIso: formatIso, relative: relative,
    decodeJwt: decodeJwt, prettyJson: prettyJson
  };
  global.FriegenEncode = core;
  if (typeof module !== "undefined" && module.exports) module.exports = core;
  if (typeof document === "undefined") return;

  /* ================= 画面の共通の動き ================= */

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
    }
    fallbackCopy(text);
    return Promise.resolve();
  }
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (e) { /* 何もしない */ }
    document.body.removeChild(ta);
  }
  function copyWithFeedback(btn, text) {
    if (!text) return;
    copyText(text).then(function () {
      var orig = btn.getAttribute("data-label") || btn.textContent;
      btn.setAttribute("data-label", orig);
      btn.textContent = "✓ コピーしました";
      clearTimeout(btn._edTimer);
      btn._edTimer = setTimeout(function () { btn.textContent = orig; }, 1200);
    });
  }

  function debounce(fn, getDelay) {
    var timer = null;
    return function () { clearTimeout(timer); timer = setTimeout(fn, getDelay()); };
  }

  /*
    ツールの下に出すお知らせ。notes: [{ kind: "info" | "warn" | "err" | "ok", text, html, actions: [{ label, run }] }]
  */
  function renderNotes(el, notes) {
    el._edActions = [];
    el.innerHTML = notes.map(function (n) {
      var acts = (n.actions || []).map(function (a) {
        el._edActions.push(a.run);
        return '<button type="button" data-note-action="' + (el._edActions.length - 1) + '">' + escapeHtml(a.label) + "</button>";
      }).join("");
      return '<p class="ed-note ed-note-' + n.kind + '">' + (n.html || escapeHtml(n.text)) + (acts ? ' <span class="ed-note-actions">' + acts + "</span>" : "") + "</p>";
    }).join("");
  }
  function bindNotes(el) {
    el.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("button[data-note-action]");
      if (b && el._edActions) el._edActions[+b.getAttribute("data-note-action")]();
    });
  }

  // 大きい結果は先頭だけを欄に表示する（数 MB を丸ごと入れると、欄の描画で数秒固まるため）。全体は el._full に持つ
  var SHOW_LIMIT = 1000000;
  function setLargeValue(el, text) {
    el._full = text;
    var cut = text.length > SHOW_LIMIT;
    el.value = cut ? text.slice(0, SHOW_LIMIT) : text;
    return cut;
  }
  function fullValue(el) { return el._full != null ? el._full : el.value; }
  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
  }
  function bigNote(text, name) {
    return { kind: "info", text: "結果が大きいので（" + num(text.length) + " 文字）、欄には先頭の " + num(SHOW_LIMIT) + " 文字だけを表示しています。全体は「コピー」か、ここから保存して取り出せます。",
      actions: [{ label: "テキストファイルとして保存", run: function () { downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), name); } }] };
  }

  function role(root, name) { return root.querySelector('[data-role="' + name + '"]'); }

  // 「エンコード / デコード」のラジオ
  function modeOf(root) {
    var r = root.querySelector('input[name="ed-mode"]:checked');
    return r ? r.value : "encode";
  }
  function setMode(root, mode) {
    var r = root.querySelector('input[name="ed-mode"][value="' + mode + '"]');
    if (r) r.checked = true;
    root.classList.toggle("ed-is-decode", mode === "decode");
  }

  function charsetHint(cs) { return CHARSET_LABEL[cs] || cs; }

  /* ================= Base64 ================= */

  function initBase64(root) {
    var input = role(root, "input"), output = role(root, "output"), notesEl = role(root, "notes");
    var inputLabel = role(root, "input-label"), outputLabel = role(root, "output-label");
    var inputStat = role(root, "input-stat"), outputStat = role(root, "output-stat");
    var formatSel = role(root, "format"), wrapSel = role(root, "wrap"), csSel = role(root, "charset");
    var fileInput = role(root, "file"), fileChip = role(root, "file-chip"), preview = role(root, "preview");
    var dropZone = role(root, "drop");
    var MAX_FILE = 20 * 1024 * 1024;
    var file = null;       // { name, type, bytes }
    var binary = null;     // デコードした結果がテキストではないとき { bytes, mime, ext, label }
    var objectUrls = [];
    bindNotes(notesEl);

    function revoke() { objectUrls.forEach(function (u) { URL.revokeObjectURL(u); }); objectUrls = []; }
    function blobUrl(bytes, mime) { var u = URL.createObjectURL(new Blob([bytes], { type: mime || "application/octet-stream" })); objectUrls.push(u); return u; }

    function showPreview(bytes, mime, name, label) {
      revoke();
      var html = "";
      if (mime && /^image\//.test(mime) && bytes.length) {
        html += '<img src="' + blobUrl(bytes, mime) + '" alt="' + escapeHtml((name || "デコードした画像") + " のプレビュー") + '">';
      }
      if (!html && !label) { preview.hidden = true; preview.innerHTML = ""; return; }
      preview.innerHTML = html;
      preview.hidden = !html;
    }

    function setOutput(text, isHex) {
      var cut = setLargeValue(output, text);
      output.classList.toggle("ed-hex", !!isHex);
      output.setAttribute("wrap", isHex ? "off" : "soft");
      return cut;
    }

    function syncControls() {
      var fmt = formatSel.value;
      wrapSel.disabled = fmt !== "std";
      var decode = modeOf(root) === "decode";
      root.classList.toggle("ed-is-decode", decode);
      inputLabel.textContent = decode ? "Base64（デコードする文字列）" : file ? "ファイル" : "テキスト（エンコードする文字列）";
      outputLabel.textContent = decode ? (binary ? "デコードした結果（16 進数で表示）" : "デコードした結果（テキスト）") : fmt === "data" ? "data URL" : fmt === "url" ? "Base64URL" : "Base64";
      input.placeholder = decode ? "ここに Base64 を貼り付け　例: 44GT44KT44Gr44Gh44GvIEJhc2U2NA==" : "ここに文字を入力・貼り付け（ファイルはこの欄にドロップ）";
    }

    function update() {
      var decode = modeOf(root) === "decode", cs = csSel.value, notes = [];
      binary = null;
      input.classList.remove("dt-error");
      input.setAttribute("aria-invalid", "false");
      fileChip.hidden = !file || decode;
      input.hidden = !!file && !decode;
      if (decode && file) file = null;
      syncControls();
      var text = input.value;

      if (!decode) {
        var bytes, mime;
        if (file) {
          bytes = file.bytes; mime = file.type || "application/octet-stream";
          inputStat.textContent = formatBytes(bytes.length);
          showPreview(bytes, file.type, file.name);
        } else {
          showPreview(null);
          if (!text) { setOutput(""); inputStat.textContent = ""; outputStat.textContent = ""; renderNotes(notesEl, []); return; }
          var enc = encodeText(text, cs);
          bytes = enc.bytes; mime = "text/plain;charset=" + (cs === "utf-8" ? "UTF-8" : charsetHint(cs));
          inputStat.textContent = num(text.length) + " 文字・" + formatBytes(bytes.length);
          if (enc.badCount) {
            notes.push({ kind: "err", text: charsetHint(cs) + " で表せない文字が " + num(enc.badCount) + " 個あるので、とばしました: " + enc.bad.join(" ") + (enc.bad.length < enc.badCount ? " …" : "") + "（絵文字や、JIS にない漢字など）" });
          }
          if (enc.subst.length) notes.push(substNote(cs, enc.subst));
          if (text.length >= 16 && text.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(text.trim())) {
            notes.push({ kind: "info", text: "入力が Base64 のように見えます。デコードしたいときは「デコード」に切り替えてください。", actions: [{ label: "デコードに切り替える", run: function () { setMode(root, "decode"); update(); } }] });
          }
        }
        var b64 = bytesToBase64(bytes), fmt = formatSel.value, out;
        if (fmt === "url") out = toBase64Url(b64);
        else if (fmt === "data") out = "data:" + mime + ";base64," + b64;
        else out = wrapLines(b64, +wrapSel.value);
        if (setOutput(out)) notes.push(bigNote(out, "base64.txt"));
        outputStat.textContent = num(out.length) + " 文字";
        if (fmt === "url") notes.push({ kind: "info", text: "URL セーフ（Base64URL）: + を -、/ を _ に変え、最後の = を付けていません。JWT や URL のパラメーターで使う形です。" });
        renderNotes(notesEl, notes);
        return;
      }

      // デコード
      showPreview(null);
      inputStat.textContent = text ? num(text.length) + " 文字" : "";
      if (!text.trim()) { setOutput(""); outputStat.textContent = ""; renderNotes(notesEl, []); return; }
      var r = parseBase64(text);
      if (!r.ok) {
        setOutput("");
        outputStat.textContent = "";
        if (r.empty) { renderNotes(notesEl, []); return; }
        input.classList.add("dt-error");
        input.setAttribute("aria-invalid", "true");
        renderNotes(notesEl, [{ kind: "err", text: "Base64 として読めません。" + r.message }]);
        return;
      }
      var b = r.bytes, kind = sniff(b), textOut = null;
      if (r.urlSafe) notes.push({ kind: "info", text: "URL セーフの Base64（Base64URL。- と _ を使う形）として読みました。" });
      else if (r.noPadding) notes.push({ kind: "info", text: "最後の = が省かれていたので、補って読みました。" });
      var mimeIsText = r.mime && (/^text\//.test(r.mime) || /json|xml|svg|javascript/.test(r.mime));
      if (!kind && (!r.mime || mimeIsText)) {
        var t = tryDecode(b, cs);
        if (t !== null && isProbablyText(t)) textOut = t;
        else if (cs === "utf-8") {
          ["shift_jis", "euc-jp"].some(function (alt) {
            var at = tryDecode(b, alt);
            if (at !== null && looksJapanese(at)) {
              notes.push({ kind: "warn", text: "UTF-8 では読めませんが、" + charsetHint(alt) + " の日本語として読めます。", actions: [{ label: charsetHint(alt) + " で読む", run: function () { csSel.value = alt; update(); } }] });
              return true;
            }
            return false;
          });
        }
      }
      if (textOut !== null) {
        if (setOutput(textOut)) notes.push(bigNote(textOut, "decoded.txt"));
        outputStat.textContent = num(textOut.length) + " 文字・" + formatBytes(b.length);
        if (r.mime && /svg/.test(r.mime)) showPreview(b, "image/svg+xml", "SVG");
        renderNotes(notesEl, notes);
        return;
      }
      var mime = (kind && kind.mime) || r.mime || "application/octet-stream";
      var ext = (kind && kind.ext) || MIME_EXT[mime] || "bin";
      var label = (kind && kind.label) || (r.mime ? r.mime : "テキストではないデータ");
      binary = { bytes: b, mime: mime, ext: ext };
      syncControls();
      setOutput(hexDump(b, 4096), true);
      outputStat.textContent = formatBytes(b.length);
      var hinted = notes.some(function (n) { return n.kind === "warn"; });
      notes[hinted ? "push" : "unshift"]({
        kind: "ok", text: "デコードしました: " + label + "・" + formatBytes(b.length) + "。テキストではないので 16 進数で表示しています。",
        actions: [{ label: "ファイルとして保存（." + ext + "）", run: function () {
          downloadBlob(new Blob([b], { type: mime }), "decoded." + ext);
        } }]
      });
      showPreview(b, mime, "デコードした画像", label);
      renderNotes(notesEl, notes);
    }

    var schedule = debounce(update, function () { return input.value.length > 1000000 ? 400 : 120; });
    input.addEventListener("input", schedule);
    [formatSel, wrapSel, csSel].forEach(function (el) { el.addEventListener("change", update); });
    root.querySelectorAll('input[name="ed-mode"]').forEach(function (r) {
      r.addEventListener("change", function () { if (modeOf(root) === "decode") file = null; update(); });
    });

    function loadFile(f) {
      if (!f) return;
      if (f.size > MAX_FILE) { renderNotes(notesEl, [{ kind: "err", text: "ファイルが大きすぎます（" + formatBytes(f.size) + "）。20 MB までにしてください。" }]); return; }
      var reader = new FileReader();
      if (modeOf(root) === "decode") {
        reader.onload = function () { input.value = String(reader.result); update(); };
        reader.readAsText(f);
        return;
      }
      reader.onload = function () {
        file = { name: f.name, type: f.type, bytes: new Uint8Array(reader.result) };
        fileChip.querySelector("[data-role=file-name]").textContent = f.name + "（" + formatBytes(f.size) + (f.type ? "・" + f.type : "") + "）";
        if (/^image\//.test(f.type) && formatSel.value === "std") formatSel.value = "data";
        update();
      };
      reader.onerror = function () { renderNotes(notesEl, [{ kind: "err", text: "ファイルを読み込めませんでした。" }]); };
      reader.readAsArrayBuffer(f);
    }
    fileInput.addEventListener("change", function () { loadFile(fileInput.files[0]); fileInput.value = ""; });
    ["dragenter", "dragover"].forEach(function (t) {
      dropZone.addEventListener(t, function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0) { e.preventDefault(); dropZone.classList.add("ed-drop"); } });
    });
    ["dragleave", "drop"].forEach(function (t) { dropZone.addEventListener(t, function () { dropZone.classList.remove("ed-drop"); }); });
    dropZone.addEventListener("drop", function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); loadFile(e.dataTransfer.files[0]); }
    });

    root.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest("button[data-action]");
      if (!btn) return;
      var action = btn.getAttribute("data-action");
      if (action === "copy") copyWithFeedback(btn, fullValue(output));
      else if (action === "file") fileInput.click();
      else if (action === "file-clear") { file = null; update(); input.focus(); }
      else if (action === "clear") { file = null; input.value = ""; update(); input.focus(); }
      else if (action === "sample") {
        file = null;
        if (modeOf(root) === "decode") { csSel.value = "utf-8"; input.value = "44GT44KT44Gr44Gh44Gv44CBQmFzZTY0IOOBp+OBmeOAggrmlLnooYzjgoLjgZ3jga7jgb7jgb7lhaXjgorjgb7jgZnwn46J"; }
        else input.value = "こんにちは、Base64 です。\n改行もそのまま入ります🎉";
        update();
      } else if (action === "swap") {
        if (binary || file) return;
        var out = fullValue(output);
        setMode(root, modeOf(root) === "decode" ? "encode" : "decode");
        input.value = out;
        update();
      }
    });
    update();
  }

  /* ================= URL エンコード ================= */

  function initUrl(root) {
    var input = role(root, "input"), output = role(root, "output"), notesEl = role(root, "notes");
    var methodSel = role(root, "method"), csSel = role(root, "charset"), plusChk = role(root, "plus");
    var inputLabel = role(root, "input-label"), outputLabel = role(root, "output-label");
    var inputStat = role(root, "input-stat"), outputStat = role(root, "output-stat");
    var queryWrap = role(root, "query"), queryBody = role(root, "query-body"), queryCount = role(root, "query-count");
    bindNotes(notesEl);

    var METHOD_NOTE = {
      component: "encodeURIComponent と同じ: 英数字と - _ . ! ~ * ' ( ) 以外をすべて %XX にします。クエリの値やパスの一部など、URL の「部品」に使います。",
      uri: "encodeURI と同じ: : / ? # & = などの URL の区切りの記号は残します。URL 全体を一度に変えるときに使います（値の中の & や = は変わらないので注意）。",
      form: "フォームの送信と同じ（application/x-www-form-urlencoded）: 空白を + にし、英数字と * - . _ 以外を %XX にします。",
      rfc3986: "RFC 3986 に沿った形: 英数字と - . _ ~ 以外をすべて %XX にします（! ' ( ) * も変えます）。OAuth の署名などで使います。"
    };

    function showQuery(text, cs) {
      // クエリの値は、サーバー（URLSearchParams など）と同じく + を空白として読む
      var q = modeOf(root) === "decode" && text.length < 200000 ? parseQuery(text, cs, true) : null;
      if (!q) { queryWrap.hidden = true; queryBody.innerHTML = ""; return; }
      queryWrap.hidden = false;
      queryCount.textContent = q.length + " 個";
      queryBody.innerHTML = q.slice(0, 300).map(function (kv) {
        return "<tr><th scope=\"row\">" + escapeHtml(kv[0]) + "</th><td>" + (kv[1] === "" ? '<span class="ed-muted">（空）</span>' : escapeHtml(kv[1])) + "</td></tr>";
      }).join("") + (q.length > 300 ? '<tr><td colspan="2" class="ed-muted">…（最初の 300 個だけを表示）</td></tr>' : "");
    }

    function update() {
      var decode = modeOf(root) === "decode", cs = csSel.value, text = input.value, notes = [];
      root.classList.toggle("ed-is-decode", decode);
      inputLabel.textContent = decode ? "エンコードされた文字列（%XX）" : "元の文字列";
      outputLabel.textContent = decode ? "デコードした結果" : "エンコードした結果";
      input.placeholder = decode ? "ここに URL や %XX の文字列を貼り付け　例: https://example.com/search?q=%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF" : "ここに文字や URL を入力・貼り付け　例: こんにちは 世界";
      input.classList.remove("dt-error");
      input.setAttribute("aria-invalid", "false");
      inputStat.textContent = text ? num(text.length) + " 文字" : "";
      if (!text) { setLargeValue(output, ""); outputStat.textContent = ""; renderNotes(notesEl, []); showQuery("", cs); return; }

      if (!decode) {
        var r = percentEncode(text, methodSel.value, cs);
        if (setLargeValue(output, r.text)) notes.push(bigNote(r.text, "encoded.txt"));
        outputStat.textContent = num(r.text.length) + " 文字";
        if (r.badCount) notes.push({ kind: "err", text: charsetHint(cs) + " で表せない文字が " + num(r.badCount) + " 個あるので、とばしました: " + r.bad.join(" ") + (r.bad.length < r.badCount ? " …" : "") + "（絵文字や、JIS にない漢字など）" });
        if (r.subst.length) notes.push(substNote(cs, r.subst));
        if (/%[0-9A-Fa-f]{2}/.test(text)) {
          notes.push({ kind: "warn", text: "入力にすでに %XX があります。このままエンコードすると % が %25 になります（二重のエンコード）。", actions: [{ label: "デコードに切り替える", run: function () { setMode(root, "decode"); update(); } }] });
        }
        notes.push({ kind: "info", text: METHOD_NOTE[methodSel.value] });
        renderNotes(notesEl, notes);
        showQuery("", cs);
        return;
      }

      var plus = plusChk.checked, d = percentDecode(text, cs, plus);
      if (setLargeValue(output, d.text)) notes.push(bigNote(d.text, "decoded.txt"));
      outputStat.textContent = num(d.text.length) + " 文字";
      if (d.invalid) {
        input.classList.add("dt-error");
        input.setAttribute("aria-invalid", "true");
        var alt = null;
        ["utf-8", "shift_jis", "euc-jp"].some(function (c) {
          if (c === cs) return false;
          var t = percentDecode(text, c, plus);
          if (!t.invalid && (c === "utf-8" || looksJapanese(t.text.replace(/[\x00-\x7f]/g, "")))) { alt = c; return true; }
          return false;
        });
        notes.push({ kind: "err", text: charsetHint(cs) + " として読めないバイトがあったので、「�」にしました。" + (alt ? charsetHint(alt) + " でエンコードされているようです。" : "文字コードが違うか、%XX の一部が欠けていないか確かめてください。"),
          actions: alt ? [{ label: charsetHint(alt) + " で読む", run: function () { csSel.value = alt; update(); } }] : [] });
      }
      if (d.strayPercent) notes.push({ kind: "warn", text: "%XX の形になっていない「%」が " + d.strayPercent + " 個あったので、そのまま残しました。" });
      if (!d.count && !d.plus) notes.push({ kind: "info", text: "デコードするところ（%XX）がありません。" + (/\+/.test(text) && !plus ? "「+」を空白にするときは「+ を空白にする」をオンにしてください。" : "") });
      else if (!plus && /\+/.test(text)) {
        notes.push({ kind: "info", text: "「+」が含まれています。フォームの送信や検索の URL では、+ は空白の意味のことがあります。", actions: [{ label: "+ を空白にする", run: function () { plusChk.checked = true; update(); } }] });
      }
      if (/%[0-9A-Fa-f]{2}/.test(d.text)) {
        notes.push({ kind: "warn", text: "結果にまだ %XX があります。二重にエンコードされているかもしれません。", actions: [{ label: "もう一度デコードする", run: function () { input.value = fullValue(output); update(); } }] });
      }
      renderNotes(notesEl, notes);
      showQuery(text, cs);
    }

    var schedule = debounce(update, function () { return input.value.length > 1000000 ? 400 : 120; });
    input.addEventListener("input", schedule);
    [methodSel, csSel, plusChk].forEach(function (el) { el.addEventListener("change", update); });
    root.querySelectorAll('input[name="ed-mode"]').forEach(function (r) { r.addEventListener("change", update); });
    root.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest("button[data-action]");
      if (!btn) return;
      var action = btn.getAttribute("data-action");
      if (action === "copy") copyWithFeedback(btn, fullValue(output));
      else if (action === "clear") { input.value = ""; update(); input.focus(); }
      else if (action === "sample") {
        if (modeOf(root) === "decode") input.value = "https://example.com/search?q=%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF+%E4%B8%96%E7%95%8C&lang=ja&redirect=https%3A%2F%2Fexample.com%2F%3Fa%3D1%26b%3D2";
        else input.value = "東京都 千代田区 & カフェ（100%）";
        update();
      } else if (action === "swap") {
        var out = fullValue(output);
        setMode(root, modeOf(root) === "decode" ? "encode" : "decode");
        input.value = out;
        update();
      }
    });
    update();
  }

  /* ================= JWT ================= */

  var HEADER_INFO = {
    alg: "署名の方式", typ: "トークンの種類", kid: "鍵の ID（どの鍵で署名したか）", cty: "中身の種類",
    jku: "公開鍵の一覧（JWK Set）の URL", jwk: "公開鍵そのもの", x5u: "証明書の URL", x5c: "証明書", x5t: "証明書の指紋（SHA-1）", "x5t#S256": "証明書の指紋（SHA-256）",
    enc: "中身を暗号化した方式（JWE）", zip: "圧縮の方式", crit: "必ず理解しないといけない項目"
  };
  var CLAIM_INFO = {
    iss: "発行者（トークンを作ったサービス）", sub: "主体（だれのトークンか。ユーザー ID など）", aud: "受け手（このトークンを受け取るサービス）",
    exp: "有効期限（この時刻を過ぎたら使えない）", nbf: "有効になる時刻（これより前は使えない）", iat: "発行した時刻", jti: "トークンの ID（使い回しを防ぐ）",
    auth_time: "ログインした時刻", updated_at: "ユーザーの情報を更新した時刻", nonce: "リプレイ攻撃を防ぐための値", azp: "トークンを受け取ったクライアント",
    at_hash: "アクセストークンのハッシュ", c_hash: "認可コードのハッシュ", s_hash: "state のハッシュ", sid: "セッション ID", acr: "認証の強さ", amr: "認証の方法",
    scope: "許可された範囲（スコープ）", scp: "許可された範囲（スコープ）", client_id: "クライアント ID", cid: "クライアント ID", uid: "ユーザー ID",
    name: "名前", given_name: "名", family_name: "姓", nickname: "ニックネーム", preferred_username: "ユーザー名", email: "メールアドレス",
    email_verified: "メールアドレスを確かめたか", phone_number: "電話番号", picture: "プロフィール画像の URL", locale: "言語・地域", zoneinfo: "時間帯",
    roles: "役割（ロール）", groups: "グループ", tid: "テナント ID（Microsoft Entra ID）", oid: "オブジェクト ID（Microsoft Entra ID）", upn: "ユーザー プリンシパル名",
    firebase: "Firebase Authentication の情報", user_id: "ユーザー ID", typ: "トークンの種類", ver: "バージョン", appid: "アプリの ID", "cognito:username": "ユーザー名（Amazon Cognito）",
    token_use: "トークンの用途（Amazon Cognito）", realm_access: "レルムの役割（Keycloak）", resource_access: "クライアントごとの役割（Keycloak）", session_state: "セッションの状態"
  };
  var TIME_CLAIMS = { exp: 1, nbf: 1, iat: 1, auth_time: 1, updated_at: 1 };
  function algInfo(alg) {
    if (!alg) return "";
    if (/^none$/i.test(alg)) return "署名なし";
    if (/^HS/.test(alg)) return "HMAC（共通の秘密の鍵）+ SHA-" + alg.slice(2);
    if (/^RS/.test(alg)) return "RSA（秘密鍵で署名・公開鍵で検証）+ SHA-" + alg.slice(2);
    if (/^PS/.test(alg)) return "RSA-PSS + SHA-" + alg.slice(2);
    if (/^ES/.test(alg)) return "ECDSA（楕円曲線）+ SHA-" + alg.slice(2).replace("K", "");
    if (/^EdDSA$/i.test(alg) || /^Ed25519$/i.test(alg)) return "EdDSA（Ed25519 など）";
    return "";
  }

  function highlightJson(json) {
    return json.replace(/("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, function (m, str, colon, lit) {
      if (str) return colon ? '<span class="ed-j-key">' + escapeHtml(str) + "</span>" + colon : '<span class="ed-j-str">' + escapeHtml(str) + "</span>";
      if (lit) return '<span class="ed-j-lit">' + m + "</span>";
      return '<span class="ed-j-num">' + m + "</span>";
    });
  }

  function initJwt(root) {
    var input = role(root, "input"), notesEl = role(root, "notes"), statusEl = role(root, "status");
    var headerOut = role(root, "header"), payloadOut = role(root, "payload"), sigOut = role(root, "signature");
    var claimsWrap = role(root, "claims"), claimsBody = role(root, "claims-body"), algEl = role(root, "alg");
    var current = null, texts = { header: "", payload: "" };
    bindNotes(notesEl);

    function placeholder(el, text) { el.innerHTML = '<span class="dt-msg">' + escapeHtml(text) + "</span>"; }

    function timeCell(v, now) {
      if (typeof v !== "number" || !isFinite(v)) return null;
      var ms = v * 1000, note = "";
      if (v > 1e11) { ms = v; note = '<br><span class="ed-warn-text">ミリ秒のようです。JWT の時刻は秒で書く決まりです（RFC 7519）。</span>'; }
      if (Math.abs(ms) > MAX_MS) return null;
      return '<span class="ed-time">' + escapeHtml(formatDate(ms, "jst")) + ' <span class="ed-muted">日本時間</span></span>' +
        '<br><span class="ed-muted">' + escapeHtml(formatDate(ms, "utc")) + " UTC・</span><span class=\"ed-rel\" data-ms=\"" + ms + "\">" + escapeHtml(relative(ms, now)) + "</span>" + note;
    }

    // raw: 元の字句。JavaScript の数値にすると変わってしまう数（大きな整数・1e400 など）は、元の字句のまま見せる
    function valueText(v, raw) {
      if (typeof v === "string") return escapeHtml(v);
      if (typeof v === "number" && raw != null && changedNumber(raw, v)) {
        return '<code class="ed-inline-json">' + escapeHtml(raw) + '</code><br><span class="ed-warn-text">JavaScript の数値では正確に表せない数です（元の字のまま表示しています）。</span>';
      }
      return '<code class="ed-inline-json">' + escapeHtml(JSON.stringify(v)) + "</code>";
    }
    function changedNumber(raw, v) {
      if (!isFinite(v)) return true;
      if (/^-?\d+$/.test(raw)) return !Number.isSafeInteger(v);
      return false;
    }

    function renderStatus(now) {
      if (!current || current.state !== "ok" || !current.payload.json) { statusEl.innerHTML = ""; return; }
      var p = current.payload.value || {}, html = [];
      var exp = typeof p.exp === "number" ? (p.exp > 1e11 ? p.exp : p.exp * 1000) : null;
      var nbf = typeof p.nbf === "number" ? (p.nbf > 1e11 ? p.nbf : p.nbf * 1000) : null;
      if (p.exp !== undefined && exp === null) html.push('<span class="ed-badge ed-badge-warn">exp が数値ではありません（期限を判定できません）</span>');
      else if (exp !== null && exp <= now) html.push('<span class="ed-badge ed-badge-err">期限切れ（' + escapeHtml(relative(exp, now)) + "）</span>");
      else if (nbf !== null && nbf > now) html.push('<span class="ed-badge ed-badge-warn">まだ使えない（nbf: ' + escapeHtml(relative(nbf, now)) + "から）</span>");
      else if (exp !== null) html.push('<span class="ed-badge ed-badge-ok">有効期限内（' + escapeHtml(relative(exp, now)) + "まで）</span>");
      else html.push('<span class="ed-badge ed-badge-warn">有効期限（exp）なし</span>');
      html.push('<span class="ed-badge ed-badge-muted">署名は検証していません</span>');
      statusEl.innerHTML = html.join(" ");
    }

    function renderClaims(now) {
      if (!current || (current.state !== "ok" && current.state !== "jwe")) { claimsWrap.hidden = true; claimsBody.innerHTML = ""; return; }
      var rows = [];
      function add(group, obj, info, raw) {
        Object.keys(obj).forEach(function (k, i) {
          var v = obj[k], t = TIME_CLAIMS[k] ? timeCell(v, now) : null;
          var desc = info[k] || "";
          if (TIME_CLAIMS[k] && group === "ペイロード" && typeof v !== "number") desc += "（数値ではないので日時にできません。RFC 7519 では Unix 時間の数値で書きます）";
          if (k === "alg" && group === "ヘッダー") desc += algInfo(v) ? "：" + algInfo(v) : "";
          rows.push("<tr>" + (i === 0 ? '<th scope="rowgroup" class="ed-group" rowspan="' + Object.keys(obj).length + '">' + group + "</th>" : "") +
            '<th scope="row"><code>' + escapeHtml(k) + "</code></th><td>" + (t || valueText(v, raw && raw[k])) + "</td><td>" + escapeHtml(desc) + "</td></tr>");
        });
      }
      var h = current.header && current.header.json ? current.header.value : null;
      if (h && typeof h === "object") add("ヘッダー", h, HEADER_INFO, current.header.raw);
      if (current.state === "ok" && current.payload.json && current.payload.value && typeof current.payload.value === "object" && !Array.isArray(current.payload.value)) add("ペイロード", current.payload.value, CLAIM_INFO, current.payload.raw);
      claimsWrap.hidden = !rows.length;
      claimsBody.innerHTML = rows.join("");
    }

    function tick() {
      if (!current || current.state !== "ok") return;
      var now = Date.now();
      renderStatus(now);
      claimsBody.querySelectorAll(".ed-rel").forEach(function (el) { el.textContent = relative(+el.getAttribute("data-ms"), now); });
    }
    setInterval(tick, 1000);

    function update() {
      var r = decodeJwt(input.value), now = Date.now(), notes = [];
      current = r;
      texts = { header: "", payload: "" };
      input.classList.toggle("dt-error", r.state === "error");
      input.setAttribute("aria-invalid", r.state === "error" ? "true" : "false");
      algEl.textContent = "";
      sigOut.textContent = "";
      if (r.state === "empty" || r.state === "error") {
        placeholder(headerOut, "JWT を入れると、ヘッダーがここに出ます");
        placeholder(payloadOut, "JWT を入れると、ペイロード（中身）がここに出ます");
        placeholder(sigOut, "JWT を入れると、署名がここに出ます");
        if (r.state === "error") notes.push({ kind: "err", text: "JWT として読めません。" + r.message });
        renderNotes(notesEl, notes); renderStatus(now); renderClaims(now);
        return;
      }
      var hv = r.header.value;
      texts.header = r.header.pretty;
      headerOut.innerHTML = highlightJson(texts.header);
      if (r.state === "jwe") {
        placeholder(payloadOut, "暗号化された JWT（JWE）なので、鍵がないと中身は読めません");
        placeholder(sigOut, "JWE には署名の部分がありません");
        notes.push({ kind: "warn", text: "5 つに分かれた JWT は、中身を暗号化した JWE です。ヘッダーだけ表示しています（中身を読むには、受け取る側の鍵が要ります）。" });
        renderNotes(notesEl, notes); renderStatus(now); renderClaims(now);
        return;
      }
      if (hv.alg) algEl.textContent = hv.alg + (algInfo(hv.alg) ? "（" + algInfo(hv.alg) + "）" : "");
      if (r.payload.json) {
        texts.payload = r.payload.pretty;
        payloadOut.innerHTML = highlightJson(texts.payload);
      } else {
        texts.payload = r.payload.text;
        payloadOut.textContent = r.payload.text;
        if (r.payload.text) notes.push({ kind: "info", text: "ペイロードが JSON ではないので、文字のまま表示しています。" });
        else notes.push({ kind: "info", text: "ペイロードが空です（detached payload の JWS かもしれません）。" });
      }
      if (r.signature) sigOut.textContent = r.signature;
      else placeholder(sigOut, "署名がありません");
      if (r.signatureError) notes.push({ kind: "warn", text: r.signatureError + "（ヘッダー・ペイロードは読めたので表示しています。トークンの最後が欠けていないか確かめてください）" });
      if (r.loose) notes.push({ kind: "warn", text: "Base64URL ではなく、ふつうの Base64 の文字（+ / =）が入っています。読みましたが、JWT の決まり（RFC 7515）では - _ を使い、= は付けません。" });
      if (/^none$/i.test(hv.alg || "") || !r.signature) {
        notes.push({ kind: "err", text: "このトークンには署名がありません（alg: " + (hv.alg || "なし") + "）。だれでも中身を書き換えられるので、受け取る側は信用してはいけません。" });
      }
      renderNotes(notesEl, notes);
      renderStatus(now);
      renderClaims(now);
    }

    function b64url(obj) { return toBase64Url(bytesToBase64(new TextEncoder().encode(JSON.stringify(obj)))); }
    function sample() {
      var now = Math.floor(Date.now() / 1000);
      var head = b64url({ alg: "HS256", typ: "JWT" });
      var body = b64url({ iss: "https://auth.example.com", sub: "user-1234", aud: "my-app", name: "山田 太郎", email: "taro@example.com", roles: ["editor"], iat: now - 600, nbf: now - 600, exp: now + 3000 });
      // 署名はサンプル用のでたらめな値（このツールは署名を確かめないため）
      return head + "." + body + ".c2FtcGxlLXNpZ25hdHVyZS1ub3QtdmVyaWZpZWQ";
    }

    input.addEventListener("input", debounce(update, function () { return 80; }));
    root.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest("button[data-action]");
      if (!btn) return;
      var action = btn.getAttribute("data-action");
      if (action === "clear") { input.value = ""; update(); input.focus(); }
      else if (action === "sample") { input.value = sample(); update(); }
      else if (action === "copy") copyWithFeedback(btn, texts[btn.getAttribute("data-target")]);
    });
    update();
  }

  /* ================= Unix 時間 ================= */

  function initUnix(root) {
    var nowSec = role(root, "now-sec"), nowMs = role(root, "now-ms"), nowJst = role(root, "now-jst");
    var unixIn = role(root, "unix-input"), unitSel = role(root, "unit"), unixOut = role(root, "unix-out");
    var dateIn = role(root, "date-input"), zoneSel = role(root, "zone"), dateOut = role(root, "date-out");
    var localName = localZoneName();
    var localDiffers = function (ms) { return offsetOf(ms, "local") !== JST; };
    var zoneLocalOpt = zoneSel.querySelector('option[value="local"]');
    if (zoneLocalOpt && localName) zoneLocalOpt.textContent = "ブラウザの時間帯（" + localName + "）";

    function rows(list) {
      return '<dl class="ed-rows">' + list.map(function (r) {
        return '<div class="ed-row' + (r.main ? " ed-row-main" : "") + '"><dt>' + escapeHtml(r.k) + "</dt><dd><span class=\"ed-row-v\"" + (r.rel ? ' data-rel="' + r.rel + '"' : "") + ">" + escapeHtml(r.v) + "</span>" +
          (r.copy !== false ? '<button type="button" data-copy="' + escapeHtml(r.v) + '" aria-label="' + escapeHtml(r.k) + "をコピー\">コピー</button>" : "") + "</dd></div>";
      }).join("") + "</dl>";
    }
    function msg(el, text, kind) { el.innerHTML = '<p class="ed-note ed-note-' + (kind || "info") + '">' + escapeHtml(text) + "</p>"; }

    function updateUnix() {
      var r = parseUnix(unixIn.value, unitSel.value);
      unixIn.classList.toggle("dt-error", !r.ok && !r.empty);
      unixIn.setAttribute("aria-invalid", !r.ok && !r.empty ? "true" : "false");
      if (r.empty) { msg(unixOut, "Unix 時間（例: 1700000000）を入れると、日本時間・UTC・ISO 8601 で表示します。"); return; }
      if (!r.ok) { msg(unixOut, r.message, "err"); return; }
      var withMs = r.ms % 1000 !== 0, now = Date.now();
      var list = [
        { k: "日本時間（JST）", v: formatDate(r.ms, "jst", withMs), main: true },
        { k: "UTC（協定世界時）", v: formatDate(r.ms, "utc", withMs) },
        { k: "ISO 8601（UTC）", v: formatIso(r.ms, "utc", withMs) },
        { k: "ISO 8601（日本時間）", v: formatIso(r.ms, "jst", withMs) }
      ];
      if (localDiffers(r.ms)) list.push({ k: "ブラウザの時間帯" + (localName ? "（" + localName + "）" : ""), v: formatIso(r.ms, "local", withMs) });
      list.push({ k: "今から", v: relative(r.ms, now), rel: r.ms, copy: false });
      list.push({ k: "秒", v: String(r.ms / 1000) });
      list.push({ k: "ミリ秒", v: String(r.ms) });
      var note = r.auto ? r.digits + " 桁なので" + UNIT[r.unit].label + "として読みました。違うときは「単位」を選んでください。" : UNIT[r.unit].label + "として読みました。";
      // 12 桁は、秒なら 5138〜33658 年、ミリ秒なら 1973〜2001 年。どちらもありうるので、もう一方も見せる
      if (r.auto && r.digits === 12 && Math.abs(r.ms * 1000) <= MAX_MS) note += "（秒として読むと " + formatDate(r.ms * 1000, "jst") + " 日本時間）";
      unixOut.innerHTML = rows(list) + '<p class="ed-note ed-note-info">' + escapeHtml(note) + "</p>";
    }

    function updateDate() {
      var r = parseDateInput(dateIn.value, zoneSel.value);
      dateIn.classList.toggle("dt-error", !r.ok && !r.empty);
      dateIn.setAttribute("aria-invalid", !r.ok && !r.empty ? "true" : "false");
      if (r.empty) { msg(dateOut, "日時（例: 2026-12-11 13:00:00）を入れると、Unix 時間にします。"); return; }
      if (!r.ok) { msg(dateOut, r.message, "err"); return; }
      if (!isFinite(r.ms) || Math.abs(r.ms) > MAX_MS) { msg(dateOut, "表せる範囲を超えています。", "err"); return; }
      var withMs = r.ms % 1000 !== 0;
      var sec = withMs ? String(r.ms / 1000) : String(Math.floor(r.ms / 1000));
      var list = [
        { k: "Unix 時間（秒）", v: sec, main: true },
        { k: "Unix 時間（ミリ秒）", v: String(r.ms) },
        { k: "日本時間（JST）", v: formatDate(r.ms, "jst", withMs) },
        { k: "UTC（協定世界時）", v: formatDate(r.ms, "utc", withMs) },
        { k: "ISO 8601（UTC）", v: formatIso(r.ms, "utc", withMs) }
      ];
      var how = r.note ? r.note : r.zoneUsed === "text" ? "入力に書いてある時差（" + formatOffset(r.offset) + "）で読みました。" :
        r.zoneUsed === "jst" ? "日本時間として読みました。" : r.zoneUsed === "utc" ? "UTC として読みました。" : "ブラウザの時間帯" + (localName ? "（" + localName + "）" : "") + "として読みました。";
      dateOut.innerHTML = rows(list) + '<p class="ed-note ed-note-info">' + escapeHtml(how) + "</p>";
    }

    function tick() {
      var now = Date.now();
      nowSec.textContent = String(Math.floor(now / 1000));
      nowMs.textContent = String(now);
      nowJst.textContent = formatDate(now, "jst");
      root.querySelectorAll("[data-rel]").forEach(function (el) { el.textContent = relative(+el.getAttribute("data-rel"), now); });
    }
    var lastSec = -1;
    setInterval(function () { var s = Math.floor(Date.now() / 1000); if (s !== lastSec) { lastSec = s; tick(); } }, 200);

    function nowDateString(zone) {
      var p = partsOf(Date.now(), zone);
      return yearStr(p.y) + "-" + pad2(p.M) + "-" + pad2(p.D) + " " + pad2(p.h) + ":" + pad2(p.m) + ":" + pad2(p.s);
    }

    unixIn.addEventListener("input", updateUnix);
    unitSel.addEventListener("change", updateUnix);
    dateIn.addEventListener("input", updateDate);
    zoneSel.addEventListener("change", updateDate);
    root.addEventListener("click", function (e) {
      var c = e.target.closest && e.target.closest("button[data-copy]");
      if (c) { copyWithFeedback(c, c.getAttribute("data-copy")); return; }
      var btn = e.target.closest && e.target.closest("button[data-action]");
      if (!btn) return;
      var action = btn.getAttribute("data-action");
      if (action === "copy-now-sec") copyWithFeedback(btn, String(Math.floor(Date.now() / 1000)));
      else if (action === "copy-now-ms") copyWithFeedback(btn, String(Date.now()));
      else if (action === "unix-now") { unixIn.value = String(Math.floor(Date.now() / 1000)); unitSel.value = "auto"; updateUnix(); }
      else if (action === "date-now") { var z = zoneSel.value === "utc" ? "utc" : zoneSel.value === "local" ? "local" : "jst"; dateIn.value = nowDateString(z); updateDate(); }
    });
    tick();
    unixIn.value = String(Math.floor(Date.now() / 1000));
    dateIn.value = nowDateString("jst");
    updateUnix();
    updateDate();
  }

  /* ================= 始める ================= */

  var root = document.getElementById("ed-root");
  if (!root) return;
  var tool = root.getAttribute("data-tool");
  var init = { base64: initBase64, url: initUrl, jwt: initJwt, unix: initUnix }[tool];
  if (init) init(root);
})(typeof window !== "undefined" ? window : globalThis);

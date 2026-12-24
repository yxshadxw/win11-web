// Web proxy used by the in-site Chrome app.
// Public deployment, so: only http(s), no private/loopback targets (checked at connect time
// to stop DNS rebinding), per-IP rate limit, size/time limits, cookies held on the server, and
// every proxied page is sandboxed to an opaque origin so it can't touch the desktop's storage.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import { randomBytes } from 'node:crypto';

export const PROXY_PATH = '/proxy';
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;
const RATE_WINDOW_MS = 60_000;
// Page loads are limited tightly; the stylesheets, scripts, images and fonts a page pulls in
// (often 100+ per page) get a separate, much higher budget. Sharing one budget made a few page
// loads turn stylesheets into 429 HTML pages, which browsers then refuse to apply.
const RATE_MAX = 240;
export const RATE_MAX_ASSETS = 3000;
const RATE_MAX_POST = 240;
const MAX_POST_BYTES = 1024 * 1024;
// Cookie jars live in this server's memory, one per browsing session (see jarFor).
const SESSION_TTL_MS = 2 * 60 * 60_000;
const MAX_SESSIONS = 500;
const MAX_COOKIES = 100;

// A proxied page may load from and submit to this server only, so the visitor's network never
// sees a connection to the site itself. No popups: a new window could leave the proxy.
const SANDBOX_CSP = "sandbox allow-scripts allow-forms; default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; form-action 'self'";
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

export class ProxyError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const BLOCKED_V4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([base, bits]) => [ipv4ToInt(base), bits]);

export function isBlockedAddress(ip) {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return BLOCKED_V4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (base & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const b = ipv6Bytes(ip);
    if (!b) return true;
    const zero = (from, to) => b.slice(from, to).every((x) => x === 0);
    const v4 = () => `${b[12]}.${b[13]}.${b[14]}.${b[15]}`;
    // Forms that embed an IPv4 address, in any spelling (::ffff:7f00:1, ::ffff:127.0.0.1, ...):
    if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return isBlockedAddress(v4()); // ::ffff:0:0/96 mapped
    if (zero(0, 12)) return isBlockedAddress(v4());                                     // ::/96 compatible, ::, ::1
    if (zero(0, 8) && b[8] === 0xff && b[9] === 0xff && zero(10, 12)) return true;      // ::ffff:0:0:0/96 SIIT
    if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return true;  // 64:ff9b::/32 NAT64
    if (b[0] === 0x20 && b[1] === 0x02) return true;                                    // 2002::/16 6to4
    if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return true;        // 2001::/32 Teredo
    if ((b[0] & 0xfe) === 0xfc) return true;                                            // fc00::/7 unique local
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;                           // fe80::/10 link local
    if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true;                           // fec0::/10 site local
    if (b[0] === 0xff) return true;                                                     // multicast
    return false;
  }
  return true;
}

/** Parses any valid IPv6 spelling (compressed, zone id, dotted IPv4 tail) into 16 bytes. */
function ipv6Bytes(ip) {
  let s = ip.toLowerCase().replace(/%.*$/, '');
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const p = tail[1].split('.').map(Number);
    s = s.slice(0, -tail[1].length) + `${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  const groups = [...head, ...Array(fill).fill('0'), ...rest];
  if (groups.length !== 8) return null;
  const bytes = [];
  for (const g of groups) {
    const n = parseInt(g, 16);
    if (!/^[0-9a-f]{1,4}$/.test(g) || Number.isNaN(n)) return null;
    bytes.push(n >> 8, n & 0xff);
  }
  return bytes;
}

export function normalizeTarget(raw) {
  let input = String(raw || '').trim();
  if (!input) throw new ProxyError(400, '주소가 비어 있습니다.');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(input)) input = `https://${input}`;
  let url;
  try { url = new URL(input); } catch { throw new ProxyError(400, '올바른 주소가 아닙니다.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ProxyError(400, 'http, https 주소만 열 수 있습니다.');
  }
  if (url.username || url.password) throw new ProxyError(400, '계정 정보가 포함된 주소는 열 수 없습니다.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new ProxyError(403, '내부 주소는 열 수 없습니다.');
  }
  if (net.isIP(host) && isBlockedAddress(host)) throw new ProxyError(403, '내부 주소는 열 수 없습니다.');
  url.hash = '';
  return url;
}

// dns.lookup replacement handed to http.request: the socket connects to exactly the
// addresses we validated here.
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: options.family || 4 }];
    if (!list.length || list.some((a) => isBlockedAddress(a.address))) {
      return callback(new ProxyError(403, '내부 주소는 열 수 없습니다.'));
    }
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

export function proxify(target, base, sid = null) {
  const value = String(target).trim();
  if (!value || /^(#|javascript:|data:|blob:|mailto:|tel:|about:)/i.test(value)) return value;
  try {
    const abs = new URL(value, base);
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return value;
    return `${PROXY_PATH}?url=${encodeURIComponent(abs.href)}${sid ? `&s=${sid}` : ''}`;
  } catch {
    return value;
  }
}

function decodeAttr(v) {
  return v.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

function encodeAttr(v) {
  return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/**
 * Browsers refuse to apply a stylesheet whose MIME type is not CSS (the proxy also sends
 * nosniff). Many sites serve CSS as text/plain or application/octet-stream, so when the browser
 * says the request is for a stylesheet, label the response as CSS. HTML error pages stay HTML.
 */
export function stylesheetType(upstreamType, fetchDest) {
  if (fetchDest !== 'style' || /text\/html|application\/xhtml/i.test(upstreamType) || /text\/css/i.test(upstreamType)) return upstreamType;
  return 'text/css; charset=utf-8';
}

/**
 * ES module static and dynamic imports with relative or root-relative specifiers resolve against
 * the module's own (proxied) URL, which lands on this server's root. Rewrite them to proxy URLs.
 */
export function rewriteModule(js, base) {
  // `from "x"`, `import "x"`, `import("x")`; not `.from("x")` calls on other objects.
  return js.replace(/((?<![.\w$])(?:from\s*|import\s*\(\s*|import\s+))(["'])(\.{0,2}\/[^"'\n\r]+)\2/g,
    (m, pre, q, u) => `${pre}${q}${proxify(u, base)}${q}`);
}

export function isScriptType(type) {
  return /(?:java|ecma)script|module/i.test(type) && !/text\/html/i.test(type);
}

/**
 * Same problem as stylesheetType, for scripts: some sites serve .js as text/plain or
 * application/octet-stream (misconfigured servers, some CDNs). With this proxy's nosniff
 * header, the browser then refuses to run a <script> whose response isn't labeled as
 * JavaScript, even though it would run fine as-is. Relabel it when the browser says the
 * request is for a script.
 */
export function scriptType(upstreamType, fetchDest) {
  if (fetchDest !== 'script' || /text\/html|application\/xhtml/i.test(upstreamType) || isScriptType(upstreamType)) return upstreamType;
  return 'text/javascript; charset=utf-8';
}

export function rewriteCss(css, base) {
  return css
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)/gi, (m, d, s, bare) => {
      const q = d !== undefined ? '"' : s !== undefined ? "'" : '';
      return `url(${q}${proxify(d ?? s ?? bare, base)}${q})`;
    })
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, u) => `@import ${q}${proxify(u, base)}${q}`);
}

// A sandboxed page gets a SecurityError from document.cookie, localStorage and friends, which
// stops most sites' scripts at the first line that touches them. This runs inside the page and
// stands in for them, and keeps navigation and requests inside the proxy.
function pageRuntime(P, B, S, cookies) {
  var here = location.origin;
  function report() { try { parent.postMessage({ type: 'win11web-proxy-nav', url: B, title: document.title, sid: S }, here); } catch (e) {} }
  function px(u) {
    try {
      var a = new URL(u, B);
      // Root-relative addresses the page resolved against this server belong to the real site.
      if (a.origin === here) { if (a.pathname === P) return a.href; a = new URL(a.pathname + a.search + a.hash, B); }
      if (a.protocol !== 'http:' && a.protocol !== 'https:') return null;
      var hash = a.hash; a.hash = '';
      return P + '?url=' + encodeURIComponent(a.href) + (S ? '&s=' + S : '') + hash;
    } catch (e) { return null; }
  }
  function pxv(v) {
    var s = String(v);
    if (!s || /^(#|javascript:|data:|blob:|mailto:|tel:|about:)/i.test(s) || s.indexOf(P + '?') === 0) return v;
    return px(s) || v;
  }
  function define(obj, name, descriptor) {
    descriptor.configurable = true;
    try { Object.defineProperty(obj, name, descriptor); } catch (e) {}
  }

  var jar = new Map(cookies);
  var send = window.fetch;
  define(document, 'cookie', {
    get: function () { return Array.from(jar, function (c) { return c[0] ? c[0] + '=' + c[1] : c[1]; }).join('; '); },
    set: function (line) {
      line = String(line);
      var pair = line.split(';')[0], cut = pair.indexOf('='), name = pair.slice(0, Math.max(cut, 0)).trim();
      var age = /;\s*max-age\s*=\s*(-?\d+)/i.exec(line), until = /;\s*expires\s*=\s*([^;]+)/i.exec(line);
      if ((age && Number(age[1]) <= 0) || (!age && until && Date.parse(until[1]) <= Date.now())) jar.delete(name);
      else jar.set(name, pair.slice(cut + 1).trim());
      if (S && send) send.call(window, P + '?url=' + encodeURIComponent(B) + '&s=' + S + '&setcookie=1', { method: 'POST', body: line, keepalive: true, credentials: 'omit' }).catch(function () {});
    },
  });

  function memoryStorage() {
    var data = new Map();
    var api = {
      getItem: function (k) { return data.has(String(k)) ? data.get(String(k)) : null; },
      setItem: function (k, v) { data.set(String(k), String(v)); },
      removeItem: function (k) { data.delete(String(k)); },
      clear: function () { data.clear(); },
      key: function (i) { return Array.from(data.keys())[i] ?? null; },
    };
    return new Proxy(api, {
      get: function (t, k) { return k === 'length' ? data.size : k in t ? t[k] : data.get(k); },
      set: function (t, k, v) { data.set(String(k), String(v)); return true; },
      has: function (t, k) { return k in t || data.has(k); },
      deleteProperty: function (t, k) { data.delete(k); return true; },
      ownKeys: function () { return Array.from(data.keys()); },
      getOwnPropertyDescriptor: function (t, k) { return data.has(k) ? { value: data.get(k), writable: true, enumerable: true, configurable: true } : undefined; },
    });
  }
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try { if (window[name]) return; } catch (e) {}
    var store = memoryStorage();
    define(window, name, { get: function () { return store; } });
  });
  try { delete Navigator.prototype.serviceWorker; } catch (e) {}
  try { delete window.caches; } catch (e) {}

  // Single-page apps change the address with pushState, which an opaque origin refuses.
  ['pushState', 'replaceState'].forEach(function (name) {
    var original = history[name];
    history[name] = function (state, title, url) {
      if (url != null) {
        try {
          var next = new URL(url, B);
          // Scripts often hand back location.pathname + search, which is this proxy's own address.
          if (next.origin === here) next = new URL((next.pathname === P && next.searchParams.get('url')) || next.pathname + next.search + next.hash, B);
          B = next.href;
        } catch (e) {}
      }
      try { original.call(history, state, title); } catch (e) {}
      report();
    };
  });

  report();
  addEventListener('DOMContentLoaded', report);
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (e.defaultPrevented || (f.getAttribute('method') || 'get').toLowerCase() !== 'get') return;
    e.preventDefault();
    var a = new URL(f.getAttribute('data-orig-action') || f.getAttribute('action') || B, B);
    a.search = new URLSearchParams(Array.from(new FormData(f)).filter(function (p) { return typeof p[1] === 'string'; }));
    var t = px(a.href);
    if (t) location.href = t;
  });
  // Links that scripts added after the page was rewritten.
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    if (a.target) a.target = '_self';
    var href = a.getAttribute('href'), next = pxv(href);
    if (next !== href) a.setAttribute('href', href);
  }, true);

  // New windows are blocked, so open in this one.
  window.open = function (u) { if (u) location.href = pxv(String(u)); return null; };
  // WebRTC connects around the policy above.
  ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport'].forEach(function (name) { try { delete window[name]; } catch (e) {} });
  // Images and styles that scripts insert as HTML are blocked from loading directly; send them
  // through the proxy instead.
  function reroute(el) {
    var attr = el.tagName === 'LINK' ? (el.rel === 'stylesheet' ? 'href' : null) : /^(IMG|SOURCE|VIDEO|AUDIO|IFRAME)$/.test(el.tagName) ? 'src' : null;
    if (!attr) return;
    var value = el.getAttribute(attr);
    if (value && pxv(value) !== value) setAttribute.call(el, attr, pxv(value));
    var set = el.getAttribute('srcset');
    if (!set) return;
    var next = set.trim().split(/,\s+|,(?=https?:|\/)/).map(function (part) {
      var bits = part.trim().split(/\s+/);
      bits[0] = pxv(bits[0]);
      return bits.join(' ');
    }).join(', ');
    if (next !== set) setAttribute.call(el, 'srcset', next);
  }
  new MutationObserver(function (changes) {
    changes.forEach(function (change) {
      if (change.type === 'attributes') return reroute(change.target);
      change.addedNodes.forEach(function (node) {
        if (node.nodeType !== 1) return;
        reroute(node);
        node.querySelectorAll('img,source,video,audio,iframe,link').forEach(reroute);
      });
    });
  }).observe(document, { subtree: true, childList: true, attributeFilter: ['src', 'srcset', 'href'] });
  // Scripts, styles and data that a page builds in JavaScript (GitHub's chunks, for one) are
  // addressed by URLs that never went through rewriteHtml. Route them through the proxy too.
  if (send) window.fetch = function (input, init) {
    var options = Object.assign({}, init, { credentials: 'omit' });
    if (typeof Request !== 'undefined' && input instanceof Request) {
      var url = String(pxv(input.url));
      var req = input;
      var body = /^(GET|HEAD)$/.test(req.method) ? Promise.resolve(undefined) : req.clone().blob();
      return body.then(function (b) {
        return send.call(window, url, Object.assign({ method: req.method, headers: req.headers, body: b, signal: req.signal }, options));
      });
    }
    return send.call(window, pxv(String(input)), options);
  };
  var xhr = XMLHttpRequest.prototype;
  var xhrOpen = xhr.open;
  xhr.open = function () { var a = [].slice.call(arguments); a[1] = pxv(String(a[1])); return xhrOpen.apply(this, a); };
  // Credentialed requests are refused against Access-Control-Allow-Origin: *.
  define(xhr, 'withCredentials', { get: function () { return false; }, set: function () {} });
  var beacon = navigator.sendBeacon;
  if (beacon) navigator.sendBeacon = function (u, d) { return beacon.call(navigator, pxv(String(u)), d); };
  [[HTMLScriptElement, 'src'], [HTMLLinkElement, 'href'], [HTMLImageElement, 'src'], [HTMLIFrameElement, 'src'], [HTMLSourceElement, 'src'], [HTMLMediaElement, 'src']].forEach(function (c) {
    var d = Object.getOwnPropertyDescriptor(c[0].prototype, c[1]);
    if (d && d.set) define(c[0].prototype, c[1], { enumerable: d.enumerable, get: d.get, set: function (v) { d.set.call(this, pxv(String(v))); } });
  });
  var setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (n, v) {
    var name = String(n).toLowerCase();
    // Only attributes that load something; <a href> is handled on click, SVG <use> stays as is.
    if ((name === 'src' && this instanceof HTMLElement) || (name === 'href' && this instanceof HTMLLinkElement)) v = pxv(String(v));
    return setAttribute.call(this, n, v);
  };
}

function injectedScript(pageUrl, sid, cookies) {
  const args = [PROXY_PATH, pageUrl, sid || '', cookies].map((a) => JSON.stringify(a).replace(/</g, '\\u003c'));
  return `<script>(${pageRuntime})(${args.join(',')});</script>`;
}

// Comments, whole <script>/<style> elements, or one tag. Text and script bodies are never
// treated as markup, and a ">" inside a quoted attribute does not end the tag.
const TAG = String.raw`(?:=\s*"[^"]*"|=\s*'[^']*'|=(?!\s*["'])|[^>=])*>`;
const HTML_TOKEN = new RegExp(String.raw`<!--[\s\S]*?-->|(<(script|style)\b${TAG})([\s\S]*?)(<\/\2\s*>)|<[a-z]${TAG}`, 'gi');
const ATTRIBUTE = /(\s+)([^\s=/>"']+)(?:(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const URL_ATTRIBUTES = new Set(['href', 'src', 'poster', 'data-src', 'background', 'formaction']);

function rewriteTag(tag, pageUrl, base, sid) {
  const name = /^<([^\s/>]+)/.exec(tag)[1].toLowerCase();
  if (name === 'base') return '';
  if (name === 'meta') {
    if (/http-equiv\s*=\s*["']?(?:content-security-policy|x-frame-options)/i.test(tag)) return '';
    if (/http-equiv\s*=\s*["']?refresh/i.test(tag)) {
      return tag.replace(/(\bcontent\s*=\s*(["'])\s*[\d.]+\s*[;,]\s*url\s*=\s*['"]?)([^"'>]+)/i,
        (m, pre, q, u) => pre + encodeAttr(proxify(decodeAttr(u), base, sid)));
    }
    return tag;
  }
  return tag.replace(ATTRIBUTE, (m, space, attr, eq, double, single, bare) => {
    const key = attr.toLowerCase();
    // integrity no longer matches rewritten files; crossorigin would make the sandbox's
    // credentialed requests fail.
    if (key === 'integrity' || key === 'nonce' || key === 'crossorigin') return '';
    if (eq === undefined) return m;
    const q = single !== undefined ? "'" : '"';
    const raw = double ?? single ?? bare;
    const value = decodeAttr(raw);
    const wrap = (v) => `${space}${attr}=${q}${encodeAttr(v)}${q}`;
    if (key === 'action' && name === 'form') {
      let original = pageUrl;
      try { original = new URL(value || pageUrl, value ? base : pageUrl).href; } catch { return m; }
      return `${wrap(proxify(original, base, sid))} data-orig-action=${q}${encodeAttr(original)}${q}`;
    }
    if (URL_ATTRIBUTES.has(key)) return wrap(proxify(value, base, sid));
    if (key === 'srcset' || key === 'data-srcset' || key === 'imagesrcset') {
      return wrap(value.trim().split(/,\s+|,(?=https?:|\/)/).map((part) => {
        const [u, ...rest] = part.trim().split(/\s+/);
        return [proxify(u, base, sid), ...rest].join(' ');
      }).join(', '));
    }
    if (key === 'style') return wrap(rewriteCss(value, base));
    if (key === 'target') return wrap('_self');
    return m;
  });
}

export function rewriteHtml(html, pageUrl, sid = null, cookies = []) {
  // <base href> decides what the page's relative URLs mean.
  let base = pageUrl;
  const declared = /<base\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(html);
  if (declared) { try { base = new URL(decodeAttr(declared[1] ?? declared[2] ?? declared[3]), pageUrl).href; } catch { /* keep pageUrl */ } }

  const out = html.replace(HTML_TOKEN, (token, open, element, body, close) => {
    if (token.startsWith('<!--')) return token;
    if (!element) return rewriteTag(token, pageUrl, base, sid);
    let content = body;
    if (element.toLowerCase() === 'style') content = rewriteCss(body, base);
    else if (/\stype\s*=\s*["']?module\b/i.test(open)) content = rewriteModule(body, base);
    return rewriteTag(open, pageUrl, base, sid) + content + close;
  });

  const script = injectedScript(pageUrl, sid, cookies);
  if (/<head\b[^>]*>/i.test(out)) return out.replace(/<head\b[^>]*>/i, (h) => h + script);
  // Keep the doctype first, or the page renders in quirks mode.
  const doctype = /^\s*<!doctype[^>]*>/i.exec(out)?.[0] ?? '';
  return doctype + script + out.slice(doctype.length);
}

const hits = new Map();
export function rateLimited(ip, now = Date.now(), max = RATE_MAX) {
  const entry = hits.get(ip);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    hits.set(ip, { start: now, count: 1, max });
    if (hits.size > 10_000) {
      for (const [key, e] of hits) if (now - e.start > RATE_WINDOW_MS) hits.delete(key);
    }
    return false;
  }
  entry.count += 1;
  return entry.count > (entry.max ?? RATE_MAX);
}

// Keep-alive reuses connections (and TLS sessions) across a page's many asset requests.
// Reused sockets were opened through safeLookup, so they already passed the address check.
const agents = {
  'http:': new http.Agent({ keepAlive: true, maxSockets: 64 }),
  'https:': new https.Agent({ keepAlive: true, maxSockets: 64 }),
};

function request(url, method, headers, body) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, {
      method, headers, lookup: safeLookup, timeout: TIMEOUT_MS, agent: agents[url.protocol],
    }, resolve);
    req.on('timeout', () => req.destroy(new ProxyError(504, '응답 시간이 초과되었습니다.')));
    req.on('error', reject);
    req.end(body);
  });
}

// ---------- sessions and cookies ----------
// A browsing session (one per tab) carries its cookies on the server, keyed by a random id that
// the proxy puts in every link and form as s=. Browsers would refuse third-party cookies from the
// sandboxed frame, and the cookies never reach the visitor's browser at all.
export function newSessionId() {
  return randomBytes(16).toString('hex');
}

export function validSession(value) {
  return typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : null;
}

const jars = new Map();

function jarFor(sid) {
  let jar = jars.get(sid);
  if (!jar) {
    const now = Date.now();
    for (const [key, j] of jars) if (now - j.time > SESSION_TTL_MS) jars.delete(key);
    if (jars.size >= MAX_SESSIONS) jars.delete(jars.keys().next().value);
    jar = { time: now, cookies: new Map() };
    jars.set(sid, jar);
  }
  jar.time = Date.now();
  return jar;
}

// Cookies are kept per tab *and* per site. A proxied page knows its own session id and can ask
// the proxy for any address with it, so one shared jar would let it read another site's logins.
const SHARED_SUFFIXES = /^(github\.io|gitlab\.io|onrender\.com|vercel\.app|netlify\.app|pages\.dev|workers\.dev|herokuapp\.com|web\.app|firebaseapp\.com|blogspot\.com|tistory\.com|cloudfront\.net|amazonaws\.com|azurewebsites\.net)$/;

export function siteOf(hostname) {
  if (net.isIP(hostname.replace(/^\[|\]$/g, ''))) return hostname;
  const labels = hostname.toLowerCase().replace(/\.$/, '').split('.');
  const two = labels.slice(-2).join('.');
  // co.kr, or.kr, com.au and the like, and hosts that give each customer a subdomain.
  const wide = SHARED_SUFFIXES.test(two) || /^(co|or|ne|ac|go|re|pe|com|net|org|edu|gov)\.[a-z]{2}$/.test(two);
  return labels.slice(wide ? -3 : -2).join('.');
}

/** Whether `sid` holds cookies for this address's site. */
export function sessionOwns(sid, url) {
  return jars.get(sid)?.site === siteOf(url.hostname);
}

/** For a page load: the session this tab uses on `url`'s site. */
export function sessionFor(sid, url) {
  const site = siteOf(url.hostname);
  const jar = jarFor(sid);
  if (!jar.site) { jar.site = site; jar.tab = new Map([[site, sid]]); }
  if (jar.site === site) return sid;
  let other = jar.tab.get(site);
  if (!other || !jars.has(other)) {
    other = newSessionId();
    Object.assign(jarFor(other), { site, tab: jar.tab });
    jar.tab.set(site, other);
  }
  return other;
}

function defaultPath(pathname) {
  return pathname.slice(0, pathname.lastIndexOf('/') + 1) || '/';
}

// Many sites build asset URLs from a script's own address or document.baseURI at runtime
// (webpack's auto public-path, for one), stripping everything from "?" on first. Since the
// page's and every script's real address is a /proxy?url=...&s=... URL, that computation lands
// the asset request on our own host at a bare path (often the filename alone, any directory
// lost too), with the real target's whole origin -- and usually its directory -- gone. GitHub
// serves every script and style from one flat directory on a separate CDN host
// (github.githubassets.com/assets/), so recovering just the origin and keeping the broken
// request's own (wrong, or missing) path is not enough: what the browser kept intact across
// every variant we saw was only the filename.
//
// So each session remembers, as soon as a request for a script or stylesheet names its real,
// external target (recorded at request time -- not after the fetch completes, so a misdirected
// request that races a correct one for a different asset is not left with nothing): assetBase,
// the directory that request's URL lives in; and docOrigin, the page's own origin (from the
// document load), as a weaker fallback for a site that serves everything from one host and has
// no separate asset directory to speak of. Recovering a lost request means assetBase + its own
// filename, falling back to docOrigin + its own path only when no assetBase is known yet.
export const SID_COOKIE = 'win11wsid';

export function rememberOrigin(sid, origin) {
  if (!sid) return;
  jarFor(sid).docOrigin = origin;
}

/** `url`'s directory, e.g. https://x.com/assets/foo.js -> https://x.com/assets/ */
function dirOf(url) {
  return url.origin + url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1);
}

// A sandboxed iframe without allow-same-origin -- what every proxied page runs in -- cannot
// read or send cookies for its own (opaque) origin at all, confirmed in this session's own
// testing: a request with no proxy wrapper and no query string of any kind carries neither a
// session id nor the win11wsid cookie, so there is no way to know which browsing session it
// came from. The win11wsid cookie is still set and read, for a browser or embedding that does
// allow it, but as a last resort for a completely unidentifiable request this one shared,
// global fallback is used instead: the most recent asset directory seen across all sessions.
// On a single-visitor or low-traffic site this is right far more often than the alternative,
// which is a guaranteed failure; on a busier one it can occasionally guess another session's
// asset host, which only risks a 404, same as doing nothing would.
let globalAssetBase = null;

export function rememberAssetBase(sid, url) {
  globalAssetBase = dirOf(url);
  if (!sid) return;
  jarFor(sid).assetBase = globalAssetBase;
}

/** The absolute URL a lost request (its own path and search, as received) most likely meant. */
export function recallTarget(sid, pathname, search = '') {
  const jar = sid && jars.get(sid);
  if (jar) {
    jar.time = Date.now();
    if (jar.assetBase) return jar.assetBase + pathname.slice(pathname.lastIndexOf('/') + 1) + search;
    if (jar.docOrigin) return jar.docOrigin + pathname + search;
  }
  if (globalAssetBase) return globalAssetBase + pathname.slice(pathname.lastIndexOf('/') + 1) + search;
  return null;
}

/** The win11wsid value from a visitor's Cookie header, if any looks valid. */
export function sidFromCookieHeader(header) {
  const m = /(?:^|;\s*)win11wsid=([0-9a-f]{32})/.exec(String(header || ''));
  return m ? m[1] : null;
}

/** One Set-Cookie header, parsed for the response's host. Returns null when it is not allowed. */
export function parseSetCookie(line, url) {
  const parts = String(line).split(';');
  const eq = parts[0].indexOf('=');
  if (eq < 1) return null;
  const cookie = {
    name: parts[0].slice(0, eq).trim(), value: parts[0].slice(eq + 1).trim(),
    domain: url.hostname, hostOnly: true, path: defaultPath(url.pathname), secure: false, httpOnly: false, expires: 0, remove: false,
  };
  let maxAge = null;
  for (const raw of parts.slice(1)) {
    const cut = raw.indexOf('=');
    const key = (cut < 0 ? raw : raw.slice(0, cut)).trim().toLowerCase();
    const val = cut < 0 ? '' : raw.slice(cut + 1).trim();
    if (key === 'domain') {
      const d = val.replace(/^\./, '').toLowerCase();
      // A site may only set cookies for its own domain, never for a bare top-level domain.
      if (!d.includes('.') || !(url.hostname === d || url.hostname.endsWith(`.${d}`))) return null;
      cookie.domain = d;
      cookie.hostOnly = false;
    } else if (key === 'path' && val.startsWith('/')) cookie.path = val;
    else if (key === 'secure') cookie.secure = true;
    else if (key === 'httponly') cookie.httpOnly = true;
    else if (key === 'max-age') maxAge = Number(val);
    else if (key === 'expires' && maxAge === null) {
      const t = Date.parse(val);
      if (!Number.isNaN(t)) cookie.expires = t;
    }
  }
  if (maxAge !== null && !Number.isNaN(maxAge)) cookie.expires = maxAge > 0 ? Date.now() + maxAge * 1000 : 1;
  if (cookie.expires && cookie.expires <= Date.now()) cookie.remove = true;
  return cookie;
}

export function storeCookies(sid, url, setCookies) {
  for (const line of [].concat(setCookies || [])) {
    const cookie = parseSetCookie(line, url);
    if (!cookie) continue;
    const key = `${cookie.domain}|${cookie.path}|${cookie.name}`;
    if (cookie.remove) { jars.get(sid)?.cookies.delete(key); continue; }
    const jar = jarFor(sid);
    jar.cookies.set(key, cookie);
    if (jar.cookies.size > MAX_COOKIES) jar.cookies.delete(jar.cookies.keys().next().value);
  }
}

function matchingCookies(sid, url, now) {
  const jar = jars.get(sid);
  if (!jar) return [];
  jar.time = now;
  const matching = [];
  for (const [key, c] of jar.cookies) {
    if (c.expires && c.expires < now) { jar.cookies.delete(key); continue; }
    const host = c.hostOnly ? url.hostname === c.domain : url.hostname === c.domain || url.hostname.endsWith(`.${c.domain}`);
    if (!host || !url.pathname.startsWith(c.path)) continue;
    if (c.secure && url.protocol !== 'https:') continue;
    matching.push(c);
  }
  return matching.sort((a, b) => b.path.length - a.path.length);
}

/** The Cookie header this session sends to `url`. */
export function cookieHeader(sid, url, now = Date.now()) {
  return matchingCookies(sid, url, now).map((c) => `${c.name}=${c.value}`).join('; ');
}

/** A Set-Cookie from page script: it can neither create nor replace an HttpOnly cookie. */
export function storeScriptCookie(sid, url, line) {
  const cookie = parseSetCookie(line, url);
  if (!cookie || cookie.httpOnly) return;
  if (jars.get(sid)?.cookies.get(`${cookie.domain}|${cookie.path}|${cookie.name}`)?.httpOnly) return;
  storeCookies(sid, url, [line]);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_POST_BYTES) {
        reject(new ProxyError(413, '보내는 내용이 너무 큽니다.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function decompress(res) {
  const enc = String(res.headers['content-encoding'] || '').toLowerCase();
  if (enc === 'gzip' || enc === 'x-gzip') return res.pipe(zlib.createGunzip());
  if (enc === 'deflate') return res.pipe(zlib.createInflate());
  if (enc === 'br') return res.pipe(zlib.createBrotliDecompress());
  return res;
}

async function readLimited(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new ProxyError(413, '페이지가 너무 큽니다.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The header's charset, else (for HTML) the one the document declares, as old Korean sites do. */
export function charsetOf(type, body) {
  const m = /charset=["']?([\w-]+)/i.exec(type)
    || (body && /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString('latin1')));
  try { return new TextDecoder(m ? m[1] : 'utf-8'); } catch { return new TextDecoder('utf-8'); }
}

export function errorPage(status, message) {
  const safe = String(message).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!doctype html><meta charset="utf-8"><title>열 수 없음</title>
<style>body{font-family:"Segoe UI","Malgun Gothic",sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#f3f3f3;color:#1b1b1b}
@media(prefers-color-scheme:dark){body{background:#202020;color:#fff}}div{max-width:420px;text-align:center}h1{font-size:20px;font-weight:600}</style>
<div><h1>이 페이지를 열 수 없습니다</h1><p>${safe}</p><p style="opacity:.7">코드 ${status}</p></div>`;
}

/** GETs a URL with the same safety checks and redirect handling as the proxy; returns decoded text. */
export async function fetchText(target) {
  let url = normalizeTarget(target);
  for (let i = 0; ; i++) {
    const upstream = await request(url, 'GET', { 'user-agent': UA, 'accept-language': 'ko-KR,ko;q=0.9', 'accept-encoding': 'gzip, deflate, br' });
    const loc = upstream.headers.location;
    if (upstream.statusCode >= 300 && upstream.statusCode < 400 && loc) {
      upstream.resume();
      if (i >= MAX_REDIRECTS) throw new ProxyError(508, '리다이렉트가 너무 많습니다.');
      url = normalizeTarget(new URL(loc, url).href);
      continue;
    }
    if (upstream.statusCode >= 400) { upstream.resume(); throw new ProxyError(502, `원본 사이트가 ${upstream.statusCode} 오류를 반환했습니다.`); }
    const body = await readLimited(decompress(upstream));
    return charsetOf(String(upstream.headers['content-type'] || '')).decode(body);
  }
}

// Small in-memory cache for static assets (images, scripts, fonts) shared by all visitors.
const ASSET_TTL_MS = 10 * 60_000;
const ASSET_MAX_ITEM = 1024 * 1024;
const ASSET_MAX_TOTAL = 64 * 1024 * 1024;
const assetCache = new Map();
let assetBytes = 0;

function cacheGet(key) {
  const hit = assetCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.time > ASSET_TTL_MS) { assetCache.delete(key); assetBytes -= hit.body.length; return null; }
  assetCache.delete(key); // re-insert to mark as recently used
  assetCache.set(key, hit);
  return hit;
}

function cachePut(key, status, headers, body) {
  if (body.length > ASSET_MAX_ITEM || status !== 200) return;
  if (/no-store|private/i.test(headers['cache-control'] || '')) return;
  assetCache.set(key, { time: Date.now(), status, headers, body });
  assetBytes += body.length;
  for (const [k, v] of assetCache) {
    if (assetBytes <= ASSET_MAX_TOTAL) break;
    assetCache.delete(k);
    assetBytes -= v.body.length;
  }
}

export async function handleProxy(req, res, clientIp) {
  const sendError = (status, message) => {
    res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': SANDBOX_CSP, 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
    res.end(errorPage(status, message));
  };
  const method = req.method;
  // The sandboxed page has an opaque origin, so its JSON and custom-header requests preflight.
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, HEAD, POST, PUT, PATCH, DELETE',
      'access-control-allow-headers': req.headers['access-control-request-headers'] || '*',
      'access-control-max-age': '600',
    });
    return res.end();
  }
  if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    return sendError(405, '지원하지 않는 요청 방식입니다.');
  }
  const sendsBody = method !== 'GET' && method !== 'HEAD';
  // A page load is a document request; everything else is a sub-resource of some page.
  const dest = String(req.headers['sec-fetch-dest'] || 'document');
  const isDocument = dest === 'document' || dest === 'iframe' || dest === 'frame';
  const key = sendsBody ? `${clientIp}|post` : isDocument ? clientIp : `${clientIp}|assets`;
  const max = sendsBody ? RATE_MAX_POST : isDocument ? RATE_MAX : RATE_MAX_ASSETS;
  if (rateLimited(key, Date.now(), max)) {
    return sendError(429, '요청이 너무 많습니다. 잠시 후 다시 시도하세요.');
  }

  try {
    const params = new URL(req.url, 'http://local').searchParams;
    let url = normalizeTarget(params.get('url'));
    // Documents always get a session (their links carry it); other requests only when they have one,
    // either from their own s= (wrapped by us) or, failing that, the visitor's win11wsid cookie
    // (set below) for requests a page issued in a way we could not rewrite at all.
    let sid = validSession(params.get('s')) || sidFromCookieHeader(req.headers.cookie) || (isDocument ? newSessionId() : null);
    // Only the browser can say a request is a page load; page scripts cannot forge this header,
    // and the win11wsid cookie alone never unlocks a jar.
    const isNavigation = /^(document|iframe|frame)$/.test(req.headers['sec-fetch-dest'] || '');
    const fromQuery = Boolean(validSession(params.get('s'))) || !sidFromCookieHeader(req.headers.cookie);
    // A page that computes its own asset address at runtime (document.baseURI, location.origin)
    // sometimes lands the request back on our own host instead of the real one. Recover it from
    // what we remember of this session's real assets or page.
    const ownHost = String(req.headers.host || '').split(':')[0].toLowerCase();
    if (sid && ownHost && url.hostname.toLowerCase() === ownHost) {
      const real = recallTarget(sid, url.pathname, url.search);
      if (real) url = normalizeTarget(real);
    }
    // Recorded from the request's own URL, not its response or Sec-Fetch-Dest (unreliable --
    // absent entirely in some browsers), so a lost request racing a good one for a different
    // asset is never left with stale or missing information: whichever arrives first wins.
    if (sid && url.hostname.toLowerCase() !== ownHost && /\.(?:m?js|css)(?:[?#]|$)/i.test(url.pathname)) {
      rememberAssetBase(sid, url);
    }
    // document.cookie writes from the page (see pageRuntime).
    if (params.has('setcookie')) {
      const sessionId = validSession(params.get('s'));
      if (method === 'POST' && sessionId && sessionOwns(sessionId, url)) storeScriptCookie(sessionId, url, (await readBody(req)).toString().slice(0, 4096));
      res.writeHead(204, { 'access-control-allow-origin': '*' });
      return res.end();
    }
    // A page's address shows its s=, so a page must never be served under another site's session:
    // send the browser to this site's own session first (307 keeps a form's body).
    const redirect = (status, target, session) => {
      res.writeHead(status, { location: proxify(target.href, target, session), 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
      res.end();
    };
    if (sid && isNavigation) {
      const own = sessionFor(sid, url);
      if (own !== validSession(params.get('s')) && validSession(params.get('s'))) return redirect(307, url, own);
      sid = own;
    }
    let payload = sendsBody ? await readBody(req) : undefined;
    const cached = method === 'GET' && !sid ? cacheGet(url.href) : null;
    if (cached) {
      res.writeHead(cached.status, { ...cached.headers, 'x-proxy-cache': 'hit' });
      return res.end(cached.body);
    }
    const cacheKey = url.href;
    let upstream;
    let sendMethod = method;
    for (let i = 0; ; i++) {
      const headers = {
        'user-agent': UA,
        accept: req.headers.accept || '*/*',
        'accept-language': req.headers['accept-language'] || 'ko-KR,ko;q=0.9,en;q=0.8',
        'accept-encoding': 'gzip, deflate, br',
      };
      const trusted = sid && fromQuery && sessionOwns(sid, url);
      const cookie = trusted ? cookieHeader(sid, url) : '';
      if (cookie) headers.cookie = cookie;
      // The page's own API headers (X-Requested-With, CSRF tokens, Authorization...).
      for (const [name, value] of Object.entries(req.headers)) {
        if (name === 'authorization' || (name.startsWith('x-') && !/^x-(forwarded|real|render|request-start)/.test(name))) headers[name] = value;
      }
      if (isDocument) headers['upgrade-insecure-requests'] = '1';
      else headers.referer = `${(sid && jars.get(sid)?.docOrigin) || url.origin}/`;
      if (sendMethod !== 'GET' && sendMethod !== 'HEAD') {
        headers['content-type'] = req.headers['content-type'] || 'application/x-www-form-urlencoded';
        headers['content-length'] = String(payload.length);
        headers.origin = url.origin;
        headers.referer = `${url.origin}/`;
      }
      upstream = await request(url, sendMethod, headers, payload);
      if (trusted && upstream.headers['set-cookie']) storeCookies(sid, url, upstream.headers['set-cookie']);
      const loc = upstream.headers.location;
      if (upstream.statusCode >= 300 && upstream.statusCode < 400 && loc) {
        upstream.resume();
        if (i >= MAX_REDIRECTS) throw new ProxyError(508, '리다이렉트가 너무 많습니다.');
        // As in browsers: after a POST, 301-303 continue with GET; 307/308 resend the body.
        if (sendMethod !== 'GET' && sendMethod !== 'HEAD' && upstream.statusCode < 307) { sendMethod = 'GET'; payload = undefined; }
        const next = normalizeTarget(new URL(loc, url).href);
        // Page loads hand redirects to the browser, so the address (and its s=) stays right.
        if (isNavigation && sid) return redirect(upstream.statusCode >= 307 ? upstream.statusCode : 303, next, sessionFor(sid, next));
        if (next.host !== url.host) delete req.headers.authorization;
        url = next;
        continue;
      }
      break;
    }

    const type = scriptType(
      stylesheetType(String(upstream.headers['content-type'] || ''), req.headers['sec-fetch-dest']),
      req.headers['sec-fetch-dest'],
    );
    if (isDocument && sid) rememberOrigin(sid, url.origin);
    const headers = {
      'content-type': type || 'application/octet-stream',
      'content-security-policy': SANDBOX_CSP,
      'x-content-type-options': 'nosniff',
      'access-control-allow-origin': '*',
      'referrer-policy': 'no-referrer',
      'x-dns-prefetch-control': 'off',
      'cache-control': upstream.headers['cache-control'] || 'no-cache',
      'x-proxied-url': encodeURI(url.href),
    };
    // So a request a page issues without going through our rewriting (document.baseURI /
    // location.origin-based asset paths, which land on our own host with no s= at all) can
    // still be traced back to the right session and origin, via recallOrigin above.
    if (isDocument && sid) headers['set-cookie'] = `${SID_COOKIE}=${sid}; Path=/; Max-Age=7200; SameSite=None; Secure`;

    if (/text\/html|application\/xhtml/i.test(type) || /text\/css/i.test(type) || isScriptType(type)) {
      const body = await readLimited(decompress(upstream));
      const isHtml = /text\/html|application\/xhtml/i.test(type);
      const text = charsetOf(type, isHtml ? body : undefined).decode(body);
      let rewritten;
      if (isScriptType(type)) rewritten = rewriteModule(text, url.href);
      else if (/css/i.test(type) && !/html/i.test(type)) rewritten = rewriteCss(text, url.href);
      else {
        const visible = sid && fromQuery && sessionOwns(sid, url) ? matchingCookies(sid, url, Date.now()).filter((c) => !c.httpOnly).map((c) => [c.name, c.value]) : [];
        rewritten = rewriteHtml(text, url.href, sid, visible);
      }
      // The body is re-encoded as UTF-8, whatever it was before.
      headers['content-type'] = `${type.split(';')[0]}; charset=utf-8`;
      res.writeHead(upstream.statusCode, headers);
      // Shared cache only for responses that do not depend on a visitor's cookies.
      if (method === 'GET' && !sid && /css/i.test(type) && !/html/i.test(type)) cachePut(cacheKey, upstream.statusCode, headers, Buffer.from(rewritten));
      return res.end(method === 'HEAD' ? undefined : rewritten);
    }

    const len = Number(upstream.headers['content-length'] || 0);
    if (len > MAX_BYTES) { upstream.resume(); throw new ProxyError(413, '파일이 너무 큽니다.'); }
    if (upstream.headers['content-encoding']) headers['content-encoding'] = upstream.headers['content-encoding'];
    if (len) headers['content-length'] = String(len);
    if (method === 'GET' && !sid && len && len <= ASSET_MAX_ITEM && upstream.statusCode === 200) {
      const body = await readLimited(upstream); // still compressed: stored and sent as-is
      cachePut(cacheKey, 200, headers, body);
      res.writeHead(200, headers);
      return res.end(body);
    }
    res.writeHead(upstream.statusCode, headers);
    let sent = 0;
    upstream.on('data', (chunk) => {
      sent += chunk.length;
      if (sent > MAX_BYTES) { upstream.destroy(); res.destroy(); }
    });
    upstream.pipe(res);
  } catch (err) {
    if (res.headersSent) return res.destroy();
    if (err instanceof ProxyError) return sendError(err.status, err.message);
    const message = err.code === 'ENOTFOUND' ? '사이트 주소를 찾을 수 없습니다.' : '사이트에 연결하지 못했습니다.';
    sendError(502, message);
  }
}

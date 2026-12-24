import test from 'node:test';
import assert from 'node:assert/strict';
import { isBlockedAddress, normalizeTarget, proxify, rewriteHtml, rewriteCss, ProxyError } from '../proxy.mjs';

test('blocks private, loopback and link-local addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.10',
    '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1']) {
    assert.equal(isBlockedAddress(ip), true, ip);
  }
});

test('blocks IPv4 embedded in IPv6 in every spelling', () => {
  for (const ip of ['::ffff:7f00:1', '::ffff:0a00:0001', '0:0:0:0:0:ffff:7f00:1', '::7f00:1', '::127.0.0.1',
    '::ffff:a9fe:a9fe', '::ffff:0:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:0:4136:e378::1', 'fec0::1', 'fe80::1%eth0']) {
    assert.equal(isBlockedAddress(ip), true, ip);
  }
  // Node's URL parser rewrites the dotted form to hex; the normalized host must still be blocked.
  assert.throws(() => normalizeTarget('http://[::ffff:127.0.0.1]/'), ProxyError);
  assert.throws(() => normalizeTarget('http://[::ffff:169.254.169.254]/'), ProxyError);
  assert.equal(isBlockedAddress('::ffff:808:808'), false); // 8.8.8.8 mapped is public
});

test('allows public addresses', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) {
    assert.equal(isBlockedAddress(ip), false, ip);
  }
});

test('normalizeTarget adds https and rejects non-http schemes and internal hosts', () => {
  assert.equal(normalizeTarget('example.com').href, 'https://example.com/');
  assert.equal(normalizeTarget('http://example.com/a#x').href, 'http://example.com/a');
  for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://x.com', 'http://127.0.0.1/',
    'http://localhost:3000', 'http://[::1]/', 'http://user:pw@example.com', '']) {
    assert.throws(() => normalizeTarget(bad), ProxyError, bad);
  }
});

test('proxify resolves relative URLs and leaves special schemes alone', () => {
  assert.equal(proxify('/a?b=1', 'https://x.com/p/'), '/proxy?url=' + encodeURIComponent('https://x.com/a?b=1'));
  assert.equal(proxify('img.png', 'https://x.com/p/'), '/proxy?url=' + encodeURIComponent('https://x.com/p/img.png'));
  assert.equal(proxify('#top', 'https://x.com/'), '#top');
  assert.equal(proxify('javascript:void 0', 'https://x.com/'), 'javascript:void 0');
  assert.equal(proxify('data:image/png;base64,AA', 'https://x.com/'), 'data:image/png;base64,AA');
});

test('rewriteHtml routes links, assets and forms through the proxy', () => {
  const html = '<html><head><meta http-equiv="Content-Security-Policy" content="x"><base href="/z/"></head>'
    + '<body><a href="/next">n</a><img src="i.png" srcset="a.png 1x, b.png 2x">'
    + '<form action="/search"><input name="q"></form><div style="background:url(bg.png)"></div>'
    + '<script src="s.js" integrity="sha-1"></script></body></html>';
  const out = rewriteHtml(html, 'https://x.com/dir/page');
  const p = (u) => '/proxy?url=' + encodeURIComponent(u);
  assert.ok(out.includes(`href="${p('https://x.com/next')}"`));
  assert.ok(out.includes(`src="${p('https://x.com/z/i.png')}"`));
  assert.ok(out.includes(`${p('https://x.com/z/b.png')} 2x`));
  assert.ok(out.includes(`action="${p('https://x.com/search')}"`));
  assert.ok(out.includes('data-orig-action="https://x.com/search"'));
  assert.ok(out.includes(`url(${p('https://x.com/z/bg.png')})`));
  assert.ok(!/Content-Security-Policy/i.test(out));
  assert.ok(!/<base/i.test(out));
  assert.ok(!/integrity=/.test(out));
  assert.ok(out.includes('win11web-proxy-nav'));
});

test('rewriteCss rewrites url() and @import', () => {
  const out = rewriteCss('@import "a.css"; body{background:url(\'/b.png\')}', 'https://x.com/c/main.css');
  assert.ok(out.includes('@import "/proxy?url=' + encodeURIComponent('https://x.com/c/a.css') + '"'));
  assert.ok(out.includes("url('/proxy?url=" + encodeURIComponent('https://x.com/b.png') + "')"));
});

test('stylesheet requests get a CSS type even when the site labels it otherwise', async () => {
  const { stylesheetType } = await import('../proxy.mjs');
  assert.equal(stylesheetType('text/plain', 'style'), 'text/css; charset=utf-8');
  assert.equal(stylesheetType('application/octet-stream', 'style'), 'text/css; charset=utf-8');
  assert.equal(stylesheetType('text/css; charset=utf-8', 'style'), 'text/css; charset=utf-8');
  assert.equal(stylesheetType('text/html', 'style'), 'text/html', 'an HTML error page is not restyled');
  assert.equal(stylesheetType('text/plain', 'image'), 'text/plain', 'other requests are untouched');
  assert.equal(stylesheetType('text/plain', undefined), 'text/plain');
});

test('page loads and sub-resources have separate rate budgets', async () => {
  const { rateLimited } = await import('../proxy.mjs');
  const now = Date.now();
  // 240 document requests are fine, the 241st is limited.
  for (let i = 0; i < 240; i++) assert.equal(rateLimited(`doc-${now}`, now, 240), false);
  assert.equal(rateLimited(`doc-${now}`, now, 240), true);
  // A page's ~250 sub-resources under the asset budget do not hit the document limit.
  for (let i = 0; i < 250; i++) assert.equal(rateLimited(`doc-${now}|assets`, now, 3000), false);
});

test('cookies are scoped per host, path and session, and never leak across sessions', async () => {
  const { storeCookies, cookieHeader, newSessionId, validSession, parseSetCookie } = await import('../proxy.mjs');
  const site = new URL('https://login.example.com/session');
  const a = newSessionId();
  const b = newSessionId();
  assert.equal(validSession(a), a);
  assert.equal(validSession('../../x'), null);
  storeCookies(a, site, ['user_session=abc; Path=/; Secure; HttpOnly', 'theme=dark; Domain=example.com; Path=/']);
  assert.equal(cookieHeader(a, new URL('https://login.example.com/other')), 'user_session=abc; theme=dark');
  assert.equal(cookieHeader(a, new URL('https://other.org/')), '', 'no cookies for other sites');
  assert.equal(cookieHeader(a, new URL('http://login.example.com/')), 'theme=dark', 'secure cookies need https');
  assert.equal(cookieHeader(b, new URL('https://login.example.com/')), '', 'another session sees nothing');
  // a site may not set cookies for a bare top-level domain or for a foreign domain
  assert.equal(parseSetCookie('x=1; Domain=com', site), null);
  assert.equal(parseSetCookie('x=1; Domain=evil.net', site), null);
  // Max-Age=0 removes the cookie
  storeCookies(a, site, ['user_session=; Max-Age=0; Path=/']);
  assert.equal(cookieHeader(a, new URL('https://login.example.com/')), 'theme=dark');
});

test('documents carry their session id into links and forms', () => {
  const sid = 'a'.repeat(32);
  const html = rewriteHtml('<head></head><a href="/next">x</a><form action="/session"></form>', 'https://github.com/login', sid);
  assert.match(html, new RegExp(`href="/proxy\\?url=https%3A%2F%2Fgithub\\.com%2Fnext&amp;s=${sid}"`));
  assert.match(html, new RegExp(`action="/proxy\\?url=https%3A%2F%2Fgithub\\.com%2Fsession&amp;s=${sid}"`));
  assert.match(html, new RegExp(`\\("/proxy","https://github\\.com/login","${sid}",`), 'the page script knows its session');
});

test('script requests get a JS type even when the site labels it otherwise', async () => {
  const { scriptType } = await import('../proxy.mjs');
  assert.equal(scriptType('text/plain', 'script'), 'text/javascript; charset=utf-8');
  assert.equal(scriptType('application/octet-stream', 'script'), 'text/javascript; charset=utf-8');
  assert.equal(scriptType('application/javascript; charset=utf-8', 'script'), 'application/javascript; charset=utf-8');
  assert.equal(scriptType('text/html', 'script'), 'text/html', 'an HTML error page is not restyled');
  assert.equal(scriptType('text/plain', 'image'), 'text/plain', 'other requests are untouched');
  assert.equal(scriptType('text/plain', undefined), 'text/plain');
});

test('recallTarget falls back to the page\'s own origin when no asset directory is known', async () => {
  const { rememberOrigin, recallTarget, newSessionId } = await import('../proxy.mjs');
  const sid = newSessionId();
  assert.equal(recallTarget(sid, '/foo.css', ''), null, 'nothing remembered yet');
  rememberOrigin(sid, 'https://example.org');
  assert.equal(recallTarget(sid, '/foo.css', '?v=1'), 'https://example.org/foo.css?v=1');
  assert.equal(recallTarget(newSessionId(), '/foo.css'), null, 'a different session sees nothing');
  assert.equal(recallTarget(null, '/foo.css'), null);
});

test('recallTarget prefers the directory a real script or style actually came from', async () => {
  const { rememberOrigin, rememberAssetBase, recallTarget, newSessionId } = await import('../proxy.mjs');
  const sid = newSessionId();
  rememberOrigin(sid, 'https://github.com');
  // GitHub serves every script and style from one flat directory on a separate CDN host; a lost
  // request keeps only its own filename, so only the filename (not the broken path) is reused.
  rememberAssetBase(sid, new URL('https://github.githubassets.com/assets/foo-abc123.js'));
  assert.equal(
    recallTarget(sid, '/bar-def456.module.css', '?v=2'),
    'https://github.githubassets.com/assets/bar-def456.module.css?v=2',
    'the asset directory wins over the page\'s own origin, and only the filename carries over',
  );
  // A later asset from the same directory keeps it; one from elsewhere replaces it.
  rememberAssetBase(sid, new URL('https://github.githubassets.com/assets/other-789.js'));
  assert.equal(recallTarget(sid, '/baz.css'), 'https://github.githubassets.com/assets/baz.css');
});

test('sidFromCookieHeader reads win11wsid out of a Cookie header', async () => {
  const { sidFromCookieHeader } = await import('../proxy.mjs');
  const sid = 'b'.repeat(32);
  assert.equal(sidFromCookieHeader(`win11wsid=${sid}`), sid);
  assert.equal(sidFromCookieHeader(`theme=dark; win11wsid=${sid}; other=1`), sid);
  assert.equal(sidFromCookieHeader('win11wsid=not-hex-and-too-short'), null);
  assert.equal(sidFromCookieHeader(''), null);
  assert.equal(sidFromCookieHeader(undefined), null);
});

test('recallTarget falls back to a shared global asset base when no session is known', async () => {
  const { rememberAssetBase, recallTarget, newSessionId } = await import('../proxy.mjs');
  const someSid = newSessionId();
  rememberAssetBase(someSid, new URL('https://cdn.example.com/static/app-xyz.js'));
  // A completely unidentifiable request (no session id at all) still gets a best guess, since a
  // sandboxed iframe without allow-same-origin cannot send a cookie to tell sessions apart.
  assert.equal(recallTarget(null, '/lost-chunk.js'), 'https://cdn.example.com/static/lost-chunk.js');
  assert.equal(recallTarget(undefined, '/lost.css', '?v=1'), 'https://cdn.example.com/static/lost.css?v=1');
});

test('rewriteHtml handles unquoted attributes and leaves script bodies alone', () => {
  const html = '<!DOCTYPE html><link rel=stylesheet href=/a.css crossorigin><a title="a>b" href="/n" target=_top>x</a>'
    + '<script>var t = \'<a href="/keep">\'; el.src = "/keep.js";</script>';
  const out = rewriteHtml(html, 'https://x.com/');
  const p = (u) => '/proxy?url=' + encodeURIComponent(u);
  assert.ok(out.startsWith('<!DOCTYPE html><script>'));
  assert.ok(out.includes(`href="${p('https://x.com/a.css')}"`));
  assert.ok(out.includes(`href="${p('https://x.com/n')}" target="_self"`));
  assert.ok(!/<link[^>]*crossorigin/.test(out));
  assert.ok(out.includes('var t = \'<a href="/keep">\'; el.src = "/keep.js";'));
});

test('charsetOf falls back to the charset the document declares', async () => {
  const { charsetOf } = await import('../proxy.mjs');
  assert.equal(charsetOf('text/html', Buffer.from('<meta charset="euc-kr">')).encoding, 'euc-kr');
  assert.equal(charsetOf('text/html; charset=utf-8', Buffer.from('<meta charset="euc-kr">')).encoding, 'utf-8');
});

test('page scripts cannot overwrite HttpOnly cookies', async () => {
  const { storeCookies, storeScriptCookie, cookieHeader, newSessionId } = await import('../proxy.mjs');
  const sid = newSessionId();
  const url = new URL('https://x.com/');
  storeCookies(sid, url, ['session=real; Path=/; HttpOnly']);
  storeScriptCookie(sid, url, 'session=fake; Path=/');
  storeScriptCookie(sid, url, 'consent=yes; Path=/');
  assert.equal(cookieHeader(sid, url), 'session=real; consent=yes');
});

test('a tab keeps a separate session for each site', async () => {
  const { sessionFor, sessionOwns, siteOf, storeCookies, cookieHeader, newSessionId } = await import('../proxy.mjs');
  assert.equal(siteOf('nid.naver.com'), 'naver.com');
  assert.equal(siteOf('www.example.co.kr'), 'example.co.kr');
  assert.notEqual(siteOf('a.github.io'), siteOf('b.github.io'));
  const bank = new URL('https://bank.com/');
  const evil = new URL('https://evil.net/');
  const first = sessionFor(newSessionId(), bank);
  storeCookies(first, bank, ['login=1; Path=/']);
  const second = sessionFor(first, evil);
  assert.notEqual(second, first);
  assert.equal(sessionOwns(second, bank), false);
  assert.equal(cookieHeader(second, bank), '');
  assert.equal(sessionFor(second, bank), first, 'going back finds the login again');
  assert.equal(sessionFor(first, new URL('https://www.bank.com/')), first);
});

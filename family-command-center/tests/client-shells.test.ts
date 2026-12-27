import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import type { FastifyReply } from 'fastify';
import { sendPublicConnectScript } from '../server/http/public-welcome.js';

test('Android discovery lists several servers safely, deduplicates addresses and connects only after selection', () => {
  class Element {
    textContent = ''; value = ''; hidden = true; disabled = false; type = ''; className = '';
    children: Element[] = []; events: Record<string, () => void> = {};
    appendChild(child: Element) { this.children.push(child); }
    addEventListener(name: string, callback: () => void) { this.events[name] = callback; }
    querySelector() { return button; }
  }
  const button = new Element();
  const elements: Record<string, Element> = Object.fromEntries(['connect', 'server', 'error', 'nearby', 'find-servers', 'discovery-status', 'discovered-servers'].map(id => [id, new Element()]));
  const calls: string[] = []; let searches = 0;
  const window: any = { FCCAndroid: { findServers() { searches += 1; }, saveServer(origin: string) { calls.push(origin); return true; } } };
  const html = readFileSync('android/assets/setup.html', 'utf8');
  runInNewContext(/<script>([\s\S]*?)<\/script>/.exec(html)![1], { window, URL, document: {
    getElementById: (id: string) => elements[id], createElement: () => new Element(),
  } });
  assert.equal(searches, 1, 'search starts when an unconfigured phone opens setup');
  assert.equal(elements.nearby.hidden, false);
  window.fccDiscoveryUpdate({ searching: true });
  assert.equal(elements['find-servers'].disabled, true);
  window.fccDiscoveryUpdate({ origin: 'http://192.168.1.2:8123', name: '<img src=x onerror=alert(1)>' });
  window.fccDiscoveryUpdate({ origin: 'http://192.168.1.2:8123', name: 'duplicate' });
  window.fccDiscoveryUpdate({ origin: 'http://192.168.1.3:8124', name: 'Second household' });
  assert.equal(elements['discovered-servers'].children.length, 2);
  assert.equal(elements['discovered-servers'].children[0].children[0].textContent, '<img src=x onerror=alert(1)>', 'peer text stays literal');
  assert.deepEqual(calls, [], 'discovery never chooses or authenticates a household automatically');
  window.fccDiscoveryUpdate({ searching: false });
  assert.equal(elements['find-servers'].disabled, false);
  elements['discovered-servers'].children[1].events.click();
  assert.deepEqual(calls, ['http://192.168.1.3:8124']);
  elements['find-servers'].events.click();
  window.fccDiscoveryUpdate({ searching: false });
  assert.match(elements['discovery-status'].textContent, /No servers found/);
  assert.equal(elements.server.value, 'http://192.168.1.3:8124', 'failed search does not erase the selected/manual address');
});

test('Android setup submits HTTPS origins and recovers from bridge rejection without losing the entered address', () => {
  const html = readFileSync('android/assets/setup.html', 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
  let submit: (event: { preventDefault: () => void }) => void = () => {};
  const input = { value: 'https://family.example.org/' };
  const button = { disabled: false, textContent: 'Connect' };
  const error = { textContent: '' };
  const calls: string[] = [];
  let accepted = false;
  const form = { querySelector: () => button, addEventListener: (_name: string, callback: typeof submit) => { submit = callback; } };
  const window = { FCCAndroid: { saveServer: (value: string) => { calls.push(value); return accepted; } } };
  runInNewContext(script, { window, document: { getElementById: (id: string) => ({ connect: form, server: input, error })[id as 'connect'] } });
  submit({ preventDefault() {} });
  assert.deepEqual(calls, ['https://family.example.org']);
  assert.equal(button.disabled, false);
  assert.match(error.textContent, /not an FCC server/);
  accepted = true;
  submit({ preventDefault() {} });
  assert.equal(error.textContent, '');
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, 'Connecting…');
  assert.equal(input.value, 'https://family.example.org/');
});

test('native Android origin parser accepts the reported HTTPS host, rejects credentials and secret-bearing URLs', (t) => {
  const javaDir = existsSync('.tools/jdk17/bin/javac') ? path.resolve('.tools/jdk17/bin') : '';
  const javac = javaDir ? path.join(javaDir, 'javac') : 'javac';
  if (spawnSync(javac, ['-version']).status !== 0) { t.skip('JDK unavailable'); return; }
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-android-origin-'));
  writeFileSync(path.join(dir, 'OriginTest.java'), `
    import com.familycommandcenter.app.ServerAddress;
    import com.familycommandcenter.app.ConnectionLink;
    public class OriginTest {
      public static void main(String[] args) {
        String[][] valid = {{"https://family.example.org", "https://family.example.org"},
          {" HTTPS://FCC.EXAMPLE.ORG/ ", "https://fcc.example.org"}, {"http://192.168.40.164:8123", "http://192.168.40.164:8123"}};
        for (String[] pair : valid) if (!pair[1].equals(ServerAddress.normalize(pair[0]))) throw new AssertionError(pair[0]);
        for (String invalid : new String[]{"https://name:password@fcc.example.org", "https://fcc.example.org/household-invite#secret",
          "https://fcc.example.org?token=secret", "file:///etc/hosts", "https://fcc.example.org:99999", "https://fcc.example.org:0", "not an address"})
          if (ServerAddress.normalize(invalid) != null) throw new AssertionError(invalid);
        for (String document : new String[]{"https://FCC.EXAMPLE.ORG:443/calendar?day=today#event", "https://fcc.example.org/tv-connect"})
          if (!ServerAddress.isSameOrigin(document, "https://fcc.example.org")) throw new AssertionError("same-origin " + document);
        for (String document : new String[]{"https://fcc.example.org.attacker.invalid/", "http://fcc.example.org/", "https://fcc.example.org:8123/", "https://fcc.example.org@attacker.invalid/", "https://attacker@fcc.example.org/", "file:///android_asset/other.html", "javascript:alert(1)", "not a URL"})
          if (ServerAddress.isSameOrigin(document, "https://fcc.example.org")) throw new AssertionError("untrusted document " + document);
        String token = new String(new char[43]).replace('\\0', 'a');
        String invite = "https://fcc.example.org/household-invite#" + token;
        ConnectionLink link = ConnectionLink.parse(invite);
        if (link == null || !link.kind.equals("invite") || !link.server.equals("https://fcc.example.org") || !link.startUrl().equals(invite)) throw new AssertionError("invitation");
        ConnectionLink qr = ConnectionLink.parse("fcc://connect?server=http%3A%2F%2F192.168.40.164%3A8123");
        if (qr == null || !qr.server.equals("http://192.168.40.164:8123")) throw new AssertionError("local QR");
        ConnectionLink appInvite = ConnectionLink.parse("fcc://invite?server=https%3A%2F%2Ffcc.example.org#" + token);
        if (appInvite == null || !appInvite.startUrl().equals(invite)) throw new AssertionError("native invitation");
        ConnectionLink approval = ConnectionLink.parse("https://fcc.example.org/device-approve#" + token);
        if (!approval.approvalUrlFor("http://192.168.40.164:8123").equals("http://192.168.40.164:8123/device-approve#" + token)) throw new AssertionError("approval stays on saved LAN origin");
        if (approval.approvalUrlFor(null) != null) throw new AssertionError("unconfigured phone cannot approve");
        for (String invalid : new String[]{"fcc://connect?server=https%3A%2F%2Ffcc.example.org&other=1", "https://name:password@fcc.example.org/connect",
          "https://fcc.example.org/household-invite#short", "https://fcc.example.org/other#"+token, "fcc://invite?server=javascript%3Aalert(1)#"+token})
          if (ConnectionLink.parse(invalid) != null) throw new AssertionError(invalid);

      }
    }`);
  const compiled = spawnSync(javac, ['-d', dir, 'android/src/com/familycommandcenter/app/ServerAddress.java', 'android/src/com/familycommandcenter/app/ConnectionLink.java', path.join(dir, 'OriginTest.java')], { encoding: 'utf8' });
  assert.equal(compiled.status, 0, compiled.stderr);
  const result = spawnSync(javaDir ? path.join(javaDir, 'java') : 'java', ['-cp', dir, 'OriginTest'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('public connection form only opens a matching private invitation and preserves TV mode', () => {
  let script = '';
  sendPublicConnectScript({ type() { return this; }, send(value: string) { script = value; } } as unknown as FastifyReply);
  let submit: (event: { preventDefault: () => void }) => void = () => {};
  const input = { value: '', blur() {} }, status = { textContent: '' }, change = { hidden: true };
  const navigations: string[] = [];
  const window = { location: { origin: 'https://fcc.example.org', search: '?tv=1', assign: (value: string) => navigations.push(value) } };
  runInNewContext(script, { window, URL, URLSearchParams, document: { addEventListener() {}, activeElement: null, documentElement: { setAttribute() {} },
    querySelector(selector: string) { return selector === 'form' ? { addEventListener(_name: string, callback: typeof submit) { submit = callback; } } : selector === 'input' ? input : selector === '[role="status"]' ? status : change; },
  } });
  const token = 'a'.repeat(43);
  for (const invalid of [`https://evil.example/household-invite#${token}`, `https://fcc.example.org/?token=${token}`, 'javascript:alert(1)']) {
    input.value = invalid; submit({ preventDefault() {} }); assert.equal(navigations.length, 0);
  }
  input.value = `https://fcc.example.org/household-invite#${token}`;
  submit({ preventDefault() {} });
  assert.deepEqual(navigations, [`https://fcc.example.org/household-invite?tv=1#${token}`]);
  assert.equal(input.value, '', 'secret is removed from the connection form');
  assert.equal(change.hidden, true, 'native controls stay hidden in ordinary browsers');
});


test('package and shell settings pin downloaded tools and tighten TV and WebView access', () => {
  const linuxBuild = readFileSync('scripts/build-linux.mjs', 'utf8');
  assert.doesNotMatch(linuxBuild, /\/continuous\//, 'the Linux build no longer downloads the mutable continuous appimagetool');
  assert.match(linuxBuild, /APPIMAGETOOL_VERSION = '1\.9\.1'/);
  assert.match(linuxBuild, /ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0/);
  assert.match(linuxBuild, /appimagetool download checksum did not match/);
  assert.doesNotMatch(linuxBuild, /spawnSync\('appimagetool'/, 'the Linux build does not run an unpinned system appimagetool');
  assert.match(linuxBuild, /appimagetool override checksum did not match/);

  const tizen = readFileSync('tizen/config.xml', 'utf8');
  assert.doesNotMatch(tizen, /unsafe-inline|unsafe-eval/, 'the Tizen shell CSP does not allow inline scripts or eval');
  assert.doesNotMatch(tizen, /default-src \*/, 'the Tizen shell CSP has a default-src restriction');
  assert.match(tizen, /default-src 'self'/);
  assert.match(tizen, /script-src 'self'/);
  assert.match(tizen, /connect-src http: https:/);

  const main = readFileSync('android/src/com/familycommandcenter/app/MainActivity.java', 'utf8');
  assert.match(main, /setAllowFileAccess\(false\)/, 'the phone WebView does not expose the file system');
  assert.match(main, /MIXED_CONTENT_NEVER_ALLOW/, 'the phone WebView does not load mixed content');
  const tv = readFileSync('android/src/com/familycommandcenter/app/GoogleTvActivity.java', 'utf8');
  assert.match(tv, /setAllowFileAccess\(false\)/, 'the TV WebView does not expose the file system');
  assert.match(tv, /MIXED_CONTENT_NEVER_ALLOW/, 'the TV WebView does not load mixed content');
});

test('distributable TV packages reject household presets, including reused older builds', async () => {
  const { assertGenericTizenConfig } = await import('../scripts/lib/distribution.mjs');
  assert.doesNotThrow(() => assertGenericTizenConfig('window.FCC_DEFAULT_SERVER = "";'));
  for (const source of ['window.FCC_DEFAULT_SERVER = "https://fcc.example.org";', 'window.FCC_DEFAULT_SERVER = "http://192.168.40.164:8123";', 'window.FCC_DEFAULT_SERVER = custom;']) {
    assert.throws(() => assertGenericTizenConfig(source), /preset server address/);
  }
});

test('Google TV setup discovers servers, handles remote focus and preserves explicit server selection',()=>{
  class Element {
    value='';textContent='';disabled=false;type='button';tagName='BUTTON';children:Element[]=[];onclick:(()=>void)|null=null;onsubmit:((event:any)=>void)|null=null;
    appendChild(child:Element){this.children.push(child);}
    focus(){document.activeElement=this;}
    click(){this.onclick?.();}
  }
  const ids=['search','address','status','error','results','form','connect','exit'];
  const elements:Record<string,Element>=Object.fromEntries(ids.map(id=>[id,new Element()]));elements.address.tagName='INPUT';
  let keydown:(event:any)=>void=()=>{};let searches=0,exits=0;const connected:string[]=[];
  const document={activeElement:null as Element|null,getElementById:(id:string)=>elements[id],createElement:(tag:string)=>{const e=new Element();e.tagName=tag.toUpperCase();return e;},addEventListener:(_name:string,callback:typeof keydown)=>{keydown=callback;},querySelectorAll:()=>[elements.search,...elements.results.children,elements.address,elements.connect,elements.exit].filter(e=>!e.disabled)};
  const window:any={FCCGoogleTV:{findServers(){searches++;},connect(origin:string){connected.push(origin);},exitApp(){exits++;}}};
  const source=readFileSync('android/assets/tv-setup.html','utf8');
  runInNewContext(/<script>([\s\S]*?)<\/script>/.exec(source)![1],{window,document,URL});
  assert.equal(searches,1);assert.equal(elements.search.disabled,true);
  window.fccTvSetup('https://family.example.org','');assert.equal(elements.address.value,'https://family.example.org');
  window.fccTvDiscovery({origin:'http://192.168.1.2:8123',name:'<b>Family</b>'});
  window.fccTvDiscovery({origin:'http://192.168.1.2:8123',name:'duplicate'});
  assert.equal(elements.results.children.length,1);assert.equal(elements.results.children[0].children[0].textContent,'<b>Family</b>');
  assert.deepEqual(connected,[]);
  window.fccTvDiscovery({done:true});assert.equal(elements.search.disabled,false);
  elements.results.children[0].focus();keydown({key:'Enter',preventDefault(){}});
  assert.deepEqual(connected,['http://192.168.1.2:8123']);
  elements.address.value='https://name:password@family.example.org';elements.form.onsubmit!({preventDefault(){}});
  assert.equal(connected.length,1,'credentials in a server address are rejected');
  elements.exit.click();assert.equal(exits,1);
});

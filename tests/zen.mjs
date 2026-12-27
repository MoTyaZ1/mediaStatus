// Run with node tests/zen.mjs. Uses a new, disposable headless profile only.
import {spawn} from "node:child_process";
import {createServer, createConnection} from "node:net";
import {once} from "node:events";
import {setTimeout as wait} from "node:timers/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {mkdtempSync, writeFileSync, readFileSync, cpSync, rmSync, mkdirSync} from "node:fs";
import {createServer as http} from "node:http";
import assert from "node:assert/strict";

const root = mkdtempSync(join(tmpdir(),"media-status-zen-"));
const profile = join(root, "profile");
const extension = resolve("MediaStatus");
const local = join(root, "extension");
const userscript = process.argv.includes("--userscript");
mkdirSync(profile);
const portProbe = createServer().listen(0, "127.0.0.1");
await once(portProbe, "listening");
const port = portProbe.address().port;
await new Promise(r => portProbe.close(r));
writeFileSync(join(profile,"user.js"), Object.entries({
  "marionette.port":port, "browser.shell.checkDefaultBrowser":false,
  "browser.startup.page":0, "browser.startup.homepage":"about:blank",
  "browser.aboutwelcome.enabled":false, "zen.welcome-screen.seen":true,
  "media.autoplay.default":0, "media.volume_scale":"0.0",
  "browser.tabs.warnOnClose":false
}).map(([k,v]) => 'user_pref(' + JSON.stringify(k) + ', ' + JSON.stringify(v) + ');').join("\n"));

const server = http((req, res) => {
  const url = new URL(req.url,"http://127.0.0.1");
  if (url.pathname === "/videoplayback") {
    const delay = Number(url.searchParams.get("delay") ?? 1200);
    const audio = url.searchParams.has("audio");
    const count = audio ? 8 : 24;
    const block = Buffer.alloc(32768, audio ? 0 : 79);
    const header = Buffer.alloc(44);
    const bytes = count * block.length;
    header.write("RIFF"); header.writeUInt32LE(bytes + 36,4); header.write("WAVEfmt ",8);
    header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22);
    header.writeUInt32LE(44100,24); header.writeUInt32LE(88200,28); header.writeUInt16LE(2,32);
    header.writeUInt16LE(16,34); header.write("data",36); header.writeUInt32LE(bytes,40);
    setTimeout(() => {
      if (res.destroyed) return;
      res.writeHead(200, {
        "Content-Type": audio ? "audio/wav" : "application/octet-stream",
        "Content-Length": bytes + (audio ? header.length : 0), "Cache-Control":"no-store"
      });
      if (audio) res.write(header);
      let i=0;
      const interval = setInterval(() => {
        if (res.destroyed) return clearInterval(interval);
        res.write(block);
        if (++i === count) { clearInterval(interval); res.end(); }
      }, 100);
    }, delay);
    return;
  }
  res.setHeader("Content-Type","text/html; charset=utf-8");
  if (url.pathname === "/native" || url.pathname === "/native-music") {
    // Like the YouTube player, the stationary wrapper has zero height.
    // Its absolutely positioned child draws a rotating circle.
    res.end(`<!doctype html><meta charset="utf-8"><style>
      body {margin:0;background:#0b0b0c}
      #movie_player {position:relative;width:100vw;height:100vh;overflow:hidden;background:#101012}
      video {width:100%;height:100%;background:radial-gradient(ellipse at 70% 15%,#20212a,transparent 65%),linear-gradient(145deg,#16191f,#0b0c10)}
      .ytp-spinner{display:none;position:absolute;top:calc(50% - 32px);left:calc(50% - 32px);width:64px}
      .ytp-spinner-container{position:absolute;width:64px;height:64px}
      .ytp-spinner-container::before{content:"";position:absolute;inset:4px;box-sizing:border-box;border:5px solid white;border-radius:50%;border-left-color:transparent;animation:rotate 1s linear infinite}
      @keyframes rotate {to {transform:rotate(360deg)}}
      ytmusic-player-bar{display:block;position:fixed;bottom:0;width:100%;height:76px;background:#222}
      #buffering-spinner{display:none;position:absolute;left:92px;bottom:30px;width:16px;height:16px;border:2px solid #fff;border-left-color:transparent;box-sizing:border-box;border-radius:50%}
    </style><div class="html5-video-player" id="movie_player"><video></video><div class="ytp-spinner"><div class="ytp-spinner-container"></div></div></div>` +
    (url.pathname === "/native-music" ? '<ytmusic-player-bar><div id="buffering-spinner"></div></ytmusic-player-bar>' : ''));
    return;
  }
  res.end('<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#171c25;color:white}video{display:block;width:760px;height:430px;margin:20px auto;background:#080b10}ytmusic-player-bar{display:block;position:fixed;bottom:0;width:100%;height:75px;background:#282c32}</style><video></video>' +
    (url.pathname === "/music" ? '<ytmusic-player-bar></ytmusic-player-bar>' : ''));
}).listen(0,"127.0.0.1");
await once(server,"listening");
const base = "http://127.0.0.1:" + server.address().port;

// Add *only* the loopback test host in a disposable copy. The distributable stays unchanged.
cpSync(extension, local, {recursive:true});
const manifest = JSON.parse(readFileSync(join(local,"manifest.json")));
const scriptOnly = join(root, "userscript");
if (userscript) {
  // Use only the userscript in the page world, with no background process or
  // access to extension APIs. Keep a pristine copy for checks on YouTube.
  delete manifest.background;
  delete manifest.browser_action;
  manifest.permissions = [];
  manifest.content_scripts[0].js = ["MediaStatus.user.js"];
  manifest.content_scripts[0].world = "MAIN";
  writeFileSync(join(local, "MediaStatus.user.js"), readFileSync(resolve("MediaStatus.user.js")));
  writeFileSync(join(local, "manifest.json"), JSON.stringify(manifest));
  cpSync(local, scriptOnly, {recursive:true});
}
manifest.permissions.push("http://127.0.0.1/*");
manifest.content_scripts[0].matches.push("http://127.0.0.1/*");
writeFileSync(join(local,"manifest.json"), JSON.stringify(manifest));
for (const file of userscript ? ["MediaStatus.user.js"] : ["player.js","background.js"]) {
  const p = join(local,file);
  writeFileSync(p, readFileSync(p,"utf8")
    .replace("const youtube = ", 'const youtube = location.pathname !== "/generic" || ')
    .replace("const music = ", 'const music = location.pathname.endsWith("music") || ')
    .replace("return /^\\/videoplayback", 'if (url.origin === location.origin && url.pathname === "/videoplayback") return true; return /^\\/videoplayback')
    .replace("urls: [", 'urls: ["http://127.0.0.1/videoplayback*", '));
}

let socket, child;
async function openTestSession() {
  child = spawn(process.env.ZEN_BINARY || "C:\\Program Files\\Zen Browser\\zen.exe",
    ["-headless","-no-remote","-profile",profile,"-marionette","about:blank"],
    {windowsHide:true,stdio:["ignore","pipe","pipe"],env:{...process.env,MOZ_HEADLESS:"1",MOZ_HEADLESS_WIDTH:"920",MOZ_HEADLESS_HEIGHT:"640"}});
  child.stderr.on("data", d => {if (/error|fail/i.test(d)) console.log(d.toString().slice(0,400));});
  child.stdout.on("data", d => {if (/Marionette|MediaStatus|player\.js|background\.js|meter\.js/i.test(d)) console.log(d.toString().slice(0,400));});
  for (let n=0; n<120; n++) {
    await wait(180);
    if (child.exitCode !== null) throw new Error("Zen exited early " + child.exitCode);
    try {
      socket=createConnection(port, "127.0.0.1");
      await once(socket,"connect");
      break;
    } catch { socket.destroy(); socket=null; }
  }
  if (!socket) throw new Error("Marionette did not start");
  let incoming = Buffer.alloc(0), seq = 0;
  const pending = new Map();
  socket.on("data",chunk => {
    incoming = Buffer.concat([incoming,chunk]);
    for (;;) {
      const colon = incoming.indexOf(58);
      if (colon<0) return;
      const end=colon+1+Number(incoming.subarray(0,colon).toString());
      if (incoming.length<end) return;
      const msg=JSON.parse(incoming.subarray(colon+1,end).toString());
      incoming=incoming.subarray(end);
      if (Array.isArray(msg)) {
        const [,id,error,result] = msg;
        pending.get(id)?.(error,result);
        pending.delete(id);
      }
    }
  });
  const call = (cmd,params={}) => new Promise((ok,fail) => {
    const id=++seq, json=JSON.stringify([0,id,cmd,params]);
    const timeout=setTimeout(()=>fail(new Error("Timeout " + cmd)),35000);
    pending.set(id,(err,res)=>{clearTimeout(timeout); if(err)fail(new Error(cmd+" "+JSON.stringify(err)));else ok(res);});
    socket.write(Buffer.byteLength(json)+":"+json);
  });
  await call("WebDriver:NewSession",{capabilities:{alwaysMatch:{pageLoadStrategy:"eager"}}});
  console.log("Session opened");
  return call;
}

try {
  let call = await openTestSession();
  const js = async script => (await call("WebDriver:ExecuteScript",{script,args:[],newSandbox:false,sandbox:null})).value;
  const nav = url => call("WebDriver:Navigate",{url});
  const install = path => call("Addon:Install",{path, temporary:true});
  const report = async () => js('return document.getElementById("media-load-status")?.shadowRoot?.querySelector(".box")?.textContent || ""');
  const inspectSpinners = async () => {
    if (!process.argv.includes("--layout")) return;
    console.log("Player layout",await js(`return [...document.querySelectorAll(".html5-video-player,.ytp-spinner,.ytp-spinner-container,ytmusic-player-bar [id*=spinner],ytmusic-player-bar [id*=loading],ytmusic-player-bar tp-yt-paper-spinner-lite")].slice(0,12).map(node=>{
      const style=getComputedStyle(node),r=node.getBoundingClientRect();
      return [node.tagName,node.id,node.classList[0],node.parentElement.classList[0],[r.x,r.y,r.width,r.height].join(","),style.display,style.visibility,style.opacity,style.overflow,style.animationName,style.transform,style.width,style.height]
    })`));
  };
  const verifySiteSpinner = async () => {
    // Exercise the real YouTube spinner on a paused test page without
    // changing the production extension or the user's own browser profile.
    const available=await js(`const r=document.querySelector("#movie_player .ytp-spinner");
      if (!r || !r.closest("#movie_player").offsetWidth) return false;
      r.style.setProperty("display","block","important");
      r.style.setProperty("visibility","visible","important");
      r.style.setProperty("opacity","1","important");
      return true`);
    if (!available) return;
    await wait(450);
    const check=await js(`const s=document.querySelector("#movie_player .ytp-spinner");
      const r=s.getBoundingClientRect(),h=document.querySelector("#media-load-status");
      const b=h?.getBoundingClientRect();
      return {visible:s.checkVisibility({visibilityProperty:true,opacityProperty:true}), width:r.width, height:r.height,
        xError:b? b.left+b.width/2-r.left-r.width/2:null,gap:b?b.top-r.top-Math.max(r.width,r.height):null}`);
    console.log("Live spinner geometry",check);
    if (check.visible && check.width) {
      assert.ok(check.xError !== null && Math.abs(check.xError)<1);
      assert.equal(Math.round(check.gap),12);
    }
    await js('document.querySelector("#movie_player .ytp-spinner").style.setProperty("display","none","important")');
    await wait(150);
    assert.equal(await report(),"");
  };
  const screenshot = async file => {
    const data = (await call("WebDriver:TakeScreenshot",{full:false})).value;
    writeFileSync(join(tmpdir(),file+".png"), Buffer.from(data,"base64"));
  };
  const packagePath = resolve("MediaStatus-" + manifest.version + ".zip");
  if (process.argv.includes("--check-install")) {
    // Ask Zen to enforce its normal add-on installation checks in this disposable profile.
    const unsigned = join(root, "MediaStatus.xpi");
    cpSync(packagePath, unsigned);
    try {
      const result = await call("Addon:Install", { path: unsigned, temporary: false });
      console.log("Normal install accepted by test profile", result);
      await call("Addon:Uninstall",{id:manifest.browser_specific_settings.gecko.id});
    } catch (error) {
      console.log("Normal install rejected by test profile", error.message.slice(0,320));
    }
  }
  const signed = process.argv.includes("--signed");
  const production = signed ? resolve("MediaStatus-" + manifest.version + ".xpi") :
    userscript ? scriptOnly : process.argv.includes("--package") ? packagePath : extension;
  if (signed) {
    assert.ok(!userscript, "--signed requires the extension");
    const id = manifest.browser_specific_settings.gecko.id;
    await call("Addon:Install", {path:production, temporary:false});
    const exited = once(child, "exit", {signal:AbortSignal.timeout(15000)});
    await call("Marionette:Quit", {flags:["eForceQuit"]});
    await exited;
    socket.destroy();
    call = await openTestSession();
    const registry = JSON.parse(readFileSync(join(profile,"extensions.json"),"utf8"));
    const record = registry.addons.find(addon => addon.id === id);
    assert.equal(record?.version, manifest.version);
    assert.equal(record.location, "app-profile");
    assert.equal(record.active, true);
    assert.ok(record.signedState > 0);
    assert.deepEqual(readFileSync(record.path), readFileSync(production));
    console.log("Signed extension active after restart", id, record.version);
  } else {
    console.log("Production extension", production, await install(production));
  }
  if (process.argv.includes("--sites")) {
    for (const site of ["https://www.youtube.com/","https://music.youtube.com/"]) {
      await nav(site);
      await wait(1500);
      if (await js('return location.hostname==="consent.youtube.com"')) {
        const rejected=await js('const b=[...document.querySelectorAll("button")].find(el=>/^(Reject all|Отклонить все)$/i.test(el.innerText.trim()));if(b)b.click();return Boolean(b)');
        if (rejected) await wait(3300);
      }
      console.log("Page", await js('return [location.hostname,document.title,document.querySelectorAll("video,audio").length]'));
      await inspectSpinners();
      assert.equal(await js("return location.hostname"),new URL(site).hostname);
      await js('const fixture=document.createElement("video");fixture.style.cssText="position:fixed;top:10px;left:10px;width:580px;height:360px;background:#151515";document.body.append(fixture);fixture.muted=true;fixture.src=URL.createObjectURL(new MediaSource());fixture.play().catch(()=>{});');
      await wait(850);
      // The service may also prefetch real segments in this frame.
      const observed = await report();
      console.log("Real page synthetic waiting",observed);
      assert.match(observed,/Загружаем|Подключаемся|Ждём ответа/);
    }
    await nav("about:blank");
  }
  if (process.argv.includes("--video")) {
    // Public, spoken 19-second clip. The disposable profile is muted.
    await nav("https://www.youtube.com/watch?v=jNQXAC9IVRw");
    await wait(1250);
    await js('const m = document.querySelector("#movie_player video");if(m){m.muted=true;m.play().catch(()=>{});}');
    await wait(7000);
    const playback='const m = document.querySelector("#movie_player video");return {site:location.hostname, time:m?.currentTime,ready:m?.readyState,paused:m?.paused,loginRequired:/confirm you.re not a bot|подтвердите, что вы не бот/i.test(document.body.innerText),indicator:Boolean(document.getElementById("media-load-status"))}';
    const played = await js(playback);
    await inspectSpinners();
    console.log("YouTube playback",played);
    if(!played.time) {
      await call("Addon:Uninstall",{id:manifest.browser_specific_settings.gecko.id});
      await call("WebDriver:Refresh");
      await wait(1400);
      await js('const m = document.querySelector("#movie_player video");if(m){m.muted=true;m.play().catch(()=>{});}');
      await wait(7000);
      const baseline=await js(playback);
      console.log("YouTube baseline without extension",baseline);
      await install(production);
      if (baseline.time>0) {
        await call("WebDriver:Refresh");
        await wait(1400);
        await js('const m = document.querySelector("#movie_player video");if(m){m.muted=true;m.play().catch(()=>{});}');
        await wait(7000);
        console.log("YouTube recheck with extension",await js(playback));
      }
    }
    await verifySiteSpinner();
    await nav("about:blank");
  }
  await call("Addon:Uninstall",{id:manifest.browser_specific_settings.gecko.id});
  console.log("Test extension",await install(local));
  const simulate = 'const v=document.querySelector("video");v.muted=true;v.src=URL.createObjectURL(new MediaSource());v.play().catch(()=>{});';
  await nav(base+"/native");
  await js(simulate);
  await wait(540);
  assert.equal(await report(),"");
  await js(`document.querySelector(".ytp-spinner").style.display="block";
    window.fetch("/videoplayback?delay=1850").then(async r=>{
      const reader=r.body.getReader();
      let n=0, correct=true;
      while(true) {
        const {done,value}=await reader.read();
        if(done)break;
        correct=correct&&value.every(x=>x===79);
        n+=value.length;
      }
      document.title=n+"/"+correct;
    }).catch(e=>document.title=e.toString());`);
  await wait(200);
  assert.match(await report(),/Подключаемся к серверу видео|Загружаем видео/);
  const align=async()=>js(`const r=document.querySelector(".ytp-spinner").getBoundingClientRect();
    const h=document.getElementById("media-load-status"),b=h.getBoundingClientRect();
    return [Math.round(b.left+b.width/2-r.left-r.width/2),Math.round(b.top-r.top-r.width),h.shadowRoot.querySelector(".box").classList.contains("fallback")]`);
  assert.deepEqual(await align(),[0,12,false]);
  await wait(1120);
  console.log("Pending",await report());
  await screenshot("zen-waiting");
  assert.match(await report(),/Ждём ответа/);
  await wait(1650);
  console.log("Receiving",await report());
  await screenshot("zen-speed");
  assert.match(await report(),/КБ\/с/);
  await wait(1750);
  const bytes = await js("return document.title");
  console.log("Payload verified",bytes);
  assert.equal(bytes,"786432/true");
  await js('document.querySelector(".ytp-spinner").style.display="none"');
  await wait(140);
  assert.equal(await report(),"");
  await js('document.querySelector("video").pause();const s=document.querySelector(".ytp-spinner");s.style.left="320px";s.style.display="block";');
  await wait(180);
  assert.deepEqual(await align(),[0,12,false]);
  await js('document.querySelector(".ytp-spinner").remove()');
  await wait(140);
  assert.equal(await report(),"");
  console.log("Native circle shown, repositioned and removed without media events OK");
  if (userscript) {
    await nav(base+"/native");
    await js(`document.querySelector(".ytp-spinner").style.display="block";
      const xhr=new XMLHttpRequest();
      xhr.open("GET","/videoplayback?delay=550");
      xhr.responseType="arraybuffer";
      xhr.onload=()=>document.title=String(xhr.response.byteLength);
      xhr.send();`);
    await wait(340);
    assert.match(await report(),/Подключаемся/);
    await wait(1350);
    assert.match(await report(),/КБ\/с/);
    await wait(1750);
    assert.equal(await js("return document.title"),"786432");
    console.log("Userscript XHR progress and payload OK");
  }
  await nav(base+"/native-music");
  await js('document.getElementById("buffering-spinner").style.display="block"');
  await wait(230);
  assert.match(await report(),/Загружаем аудио/);
  assert.equal(await js('const b=document.getElementById("media-load-status").getBoundingClientRect(),r=document.getElementById("buffering-spinner").getBoundingClientRect();return b.top>r.bottom && b.bottom<=innerHeight && Math.abs(b.x+b.width/2-r.left-r.width/2)<1'),true);
  await js('document.getElementById("buffering-spinner").style.display="none"');
  await wait(130);
  assert.equal(await report(),"");
  console.log("Native tiny music spinner OK");
  await nav(base+"/music");
  await js(simulate);
  await wait(640);
  assert.match(await report(),/Загружаем аудио/);
  assert.equal(await js('return document.getElementById("media-load-status").getBoundingClientRect().bottom < document.querySelector("ytmusic-player-bar").getBoundingClientRect().top'),true);
  await js('document.querySelector("video").dispatchEvent(new Event("pause"))');
  assert.equal(await report(),"");
  console.log("Music bar placement and pause OK");
  await nav(base+"/generic");
  await js(simulate);
  await wait(620);
  assert.match(await report(),/Загружаем видео/);
  await js('document.querySelector("video").remove()');
  await wait(420);
  assert.equal(await report(),"");
  console.log("Generic player, detached element OK");
  await nav(base+"/video");
  await js(simulate+'const ctrl=new AbortController();window.stopTest=()=>ctrl.abort();fetch("/videoplayback?delay=10500",{signal:ctrl.signal}).catch(()=>{});');
  await wait(680);
  assert.match(await report(),/Подключаемся к серверу видео/);
  await js('document.addEventListener("keydown",()=>document.body.requestFullscreen().catch(()=>{}),{once:true})');
  await call("WebDriver:PerformActions",{actions:[{type:"key",id:"kb",actions:[{type:"keyDown",value:"f"},{type:"keyUp",value:"f"}]}]});
  await wait(870);
  assert.equal(await js('return document.fullscreenElement?.contains(document.getElementById("media-load-status"))'),true);
  console.log("Fullscreen OK");
  await js('document.exitFullscreen()');
  await wait(7100);
  console.log("Delayed request",await report());
  assert.match(await report(),/Сервер видео не отвечает/);
  await js("window.stopTest()");
  await wait(590);
  assert.match(await report(),/Долгая буферизация/);
  await js('document.querySelector("video").pause()');
  assert.equal(await report(),"");
  console.log("Abort and pause OK");
  await nav(base+"/music");
  await js('const a=document.createElement("audio");a.controls=true;a.muted=true;document.body.append(a);a.src="/videoplayback?audio&delay=1700";a.play().catch(e=>document.title=e.message);');
  await wait(920);
  console.log("Native audio wait",await report());
  assert.match(await report(),userscript ? /Загружаем аудио/ : /Подключаемся к серверу аудио/);
  await wait(2200);
  console.log("Native audio playback",await js('return [document.querySelector("audio").currentTime, document.title]'));
  assert.ok(await js('return document.querySelector("audio").currentTime>0'));
  assert.equal(await report(),"");
  console.log("Zen smoke tests passed");
  await call("Marionette:Quit",{flags:["eForceQuit"]});
} finally {
  socket?.destroy();
  server.closeAllConnections();
  server.close();
  if (child && child.exitCode===null) {
    await Promise.race([once(child,"exit"),wait(1200)]);
    if (child.exitCode===null) child.kill();
  }
  // Restrict cleanup to the freshly created temporary test profile.
  if (root.startsWith(join(tmpdir(),"media-status-zen-"))) {
    try { rmSync(root,{recursive:true,force:true,maxRetries:4}); } catch { console.warn("Could not remove test profile",root); }
  }
}

/* ================= 基础工具 ================= */
const $ = id => document.getElementById(id);
const KEY = 'amao_run_v1';
const VER = 'v2.9';
let state = { students: [], events: [], cfg: { cooldown: 30, thr: 0.45, targetLaps: 0, lapClass: '', warnedWake: 0 } };
let modelsReady = false;

function toast(msg, kind){
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast ' + (kind || '');
  t.style.display = 'block';
  clearTimeout(t._tm);
  t._tm = setTimeout(()=>{ t.style.display = 'none'; }, kind === 'err' ? 3200 : 2000);
}
function save(){
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch(e){ toast('存不下了，先导出备份再删人', 'err'); }
}
function load(){
  try{
    const raw = localStorage.getItem(KEY);
    if(raw){ const d = JSON.parse(raw); state.students = d.students || []; state.events = d.events || []; state.cfg = Object.assign(state.cfg, d.cfg||{}); }
  }catch(e){}
}
function pad2(n){ return String(n).padStart(2,'0'); }
function fmtTime(ts){
  const d = new Date(ts);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
}
function dist(a, b){
  let s = 0;
  for(let i=0;i<a.length;i++){ const d = a[i]-b[i]; s += d*d; }
  return Math.sqrt(s);
}

/* ================= 页面切换 ================= */
let curPage = 'roster';
document.querySelectorAll('nav button').forEach(btn=>{
  btn.onclick = ()=>{
    // 计圈进行中切到别的页签 → 识别会立刻停、计时冻结，先问一句，别误触
    if(lapRunning && btn.dataset.page !== 'lap'){
      if(!confirm('本次计圈还在进行。\n切走会立刻停止识别、计时冻结，回来要重新点「开始计圈」。\n\n确定切走吗？')) return;
    }
    document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on', b===btn));
    document.querySelectorAll('section.page').forEach(s=>s.classList.remove('on'));
    curPage = btn.dataset.page;
    $('page-' + curPage).classList.add('on');
    stopLapLoop();
    if(curPage !== 'lap' && streamLap){ closeStream(streamLap); streamLap = null; if($('lapBadge')) $('lapBadge').textContent = '未开始'; }
    if(curPage !== 'enroll') stopEnroll();
    syncAwake();
    if(curPage === 'roster') renderRoster();
    if(curPage === 'enroll') renderEnroll();
    if(curPage === 'lap'){ renderClassPicker(); renderLapList(); }
    if(curPage === 'data'){ renderRank(); renderFix(); }
  };
});

/* ================= 模型加载 ================= */
async function loadModels(){
  if(modelsReady) return true;
  const badge = $('enBadge');
  try{
    if(badge) badge.textContent = '模型加载中…';
    await faceapi.nets.tinyFaceDetector.loadFromUri('./models');
    await faceapi.nets.faceLandmark68TinyNet.loadFromUri('./models');
    await faceapi.nets.faceRecognitionNet.loadFromUri('./models');
    modelsReady = true;
    if(badge) badge.textContent = '模型就绪';
    return true;
  }catch(e){
    console.error(e);
    toast('模型加载失败，检查 models 文件夹是否一起上传了', 'err');
    if(badge) badge.textContent = '模型加载失败';
    return false;
  }
}

/* ================= 名单 ================= */
function normGender(v){
  v = (v || '').trim();
  if(!v) return '';
  if(/^(男|男生|m|male|1)$/i.test(v)) return '男';
  if(/^(女|女生|f|female|0|2)$/i.test(v)) return '女';
  return v.slice(0, 4);
}
/* 每行顺序：学号,班级,姓名,性别（只给两列时按 学号,姓名） */
function parseBulk(text){
  const rows = [];
  text.split(/\r?\n/).forEach(line=>{
    line = line.trim();
    if(!line) return;
    const parts = line.split(/[,，\t;]+|\s{2,}|\s+/).filter(Boolean);
    if(parts.length < 2) return;
    if(/^(学号|号码)$/.test(parts[0])) return;          // 表头行
    const sid = parts[0].trim();
    let cls = '', name = '', gender = '';
    if(parts.length >= 3){
      cls = (parts[1] || '').trim();
      name = (parts[2] || '').trim();
      gender = normGender(parts[3]);
      // 兜底：仍然按老的「学号,姓名,班级」粘进来的，自动换回来
      if(parts.length === 3 && /班|年级/.test(name) && !/班|年级/.test(cls)){
        const t = name; name = cls; cls = t;
      }
    }else{
      name = (parts[1] || '').trim();
    }
    if(!sid || !name) return;
    rows.push({ sid, name, cls, gender });
  });
  return rows;
}

function importRoster(){
  const rows = parseBulk($('bulk').value);
  if(!rows.length){ toast('没认出名单，每行要有学号和姓名', 'err'); return; }
  let add = 0, skip = 0;
  rows.forEach(r=>{
    if(state.students.some(s=>s.sid === r.sid)){ skip++; return; }
    state.students.push({ sid: r.sid, name: r.name, cls: r.cls, gender: r.gender, desc: null, photo: '' });
    add++;
  });
  save();
  $('bulk').value = '';
  renderRoster(); renderClassPicker();
  toast('导入 ' + add + ' 人' + (skip ? '，跳过重复 ' + skip + ' 人' : '') + '，下一步去「② 拍脸」', 'ok');
}

function renderRoster(){
  const box = $('rosterBox');
  const total = state.students.length;
  const bound = state.students.filter(s=>s.desc).length;
  $('stTotal').textContent = total;
  $('stBound').textContent = bound;
  $('stNo').textContent = total - bound;
  $('rosterCount').textContent = total;
  const nx = document.querySelector('#page-roster [data-go]');
  if(nx){
    nx.disabled = !total;
    nx.textContent = total ? '下一步 ② 拍脸 · 给每个学生拍张脸 ›' : '先在上面导入名单，才能往下走';
  }
  if(!total){ box.innerHTML = '<div class="empty">还没有名单，先在上面粘贴导入</div>'; return; }
  let h = '<table><tr><th>照片</th><th>学号</th><th>班级</th><th>姓名</th><th>性别</th><th></th></tr>';
  state.students.forEach((s, i)=>{
    h += '<tr><td>' + (s.photo ? '<img class="face" src="' + s.photo + '">' : '<span class="face" style="display:inline-block"></span>') + '</td>'
      +  '<td>' + s.sid + '</td><td class="muted">' + (s.cls || '—') + '</td><td>' + s.name + '</td>'
      +  '<td class="muted">' + (s.gender || '—') + '</td>'
      +  '<td style="text-align:right"><button class="pill" data-del="' + i + '">删</button></td></tr>';
  });
  h += '</table>';
  box.innerHTML = h;
  box.querySelectorAll('[data-del]').forEach(b=>{
    b.onclick = ()=>{
      const i = +b.dataset.del;
      const s = state.students[i];
      if(!confirm('删掉 ' + s.name + '（含已拍的脸）？')) return;
      state.students.splice(i, 1);
      save(); renderRoster(); renderEnroll();
    };
  });
}

/* ================= 相机通用 ================= */
let streamEn = null, streamLap = null;

function camErrText(e){
  const n = (e && e.name) || '';
  if(n === 'TimeoutError') return '点了之后一直没有反应。检查两件事：① 屏幕上方／地址栏有没有弹出「允许使用相机」，有就点允许；② 浏览器设置里把这个网址的相机权限改成允许。然后刷新页面重来。';
  if(n === 'NotAllowedError' || n === 'SecurityError') return '浏览器拒绝了摄像头权限。点地址栏左边的锁／相机图标，把「相机」改成允许，然后刷新页面重来。';
  if(n === 'NotFoundError' || n === 'DevicesNotFoundError') return '这台手机没有找到摄像头。';
  if(n === 'NotReadableError' || n === 'TrackStartError') return '摄像头被别的程序占着（相机、微信视频、会议软件）。先全关掉，再点下面重试。';
  if(n === 'OverconstrainedError') return '摄像头不支持这个分辨率，重试会自动降一档。';
  if(n === 'TypeError') return '这个浏览器不让网页用摄像头。如果是微信／豆包／QQ 里点开的，请换 Chrome 或 Safari 打开。';
  if(n === 'AbortError') return '系统打断了摄像头启动，再点一次就好。';
  return '打不开相机：' + (n || (e && e.message) || '未知错误');
}

function withTimeout(p, ms, name){
  return new Promise((res, rej)=>{
    let done = false;
    const t = setTimeout(()=>{
      if(done) return;
      done = true;
      const e = new Error('timeout');
      e.name = name;
      rej(e);
    }, ms);
    p.then(v=>{
      if(done){ try{ v.getTracks().forEach(x=>x.stop()); }catch(_){} return; }
      done = true; clearTimeout(t); res(v);
    }).catch(e=>{
      if(done) return;
      done = true; clearTimeout(t); rej(e);
    });
  });
}

async function openCam(videoEl, preferBack){
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    const err = new Error('no mediaDevices');
    err.name = 'TypeError';
    throw err;
  }
  const want = preferBack ? 'environment' : 'user';
  const tries = [
    { video: { facingMode: { ideal: want }, width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } }, audio: false },
    { video: { facingMode: want, frameRate: { ideal: 30 } }, audio: false },
    { video: true, audio: false }
  ];
  let last = null;
  for(const c of tries){
    try{
      const st = await withTimeout(navigator.mediaDevices.getUserMedia(c), 9000, 'TimeoutError');
      videoEl.srcObject = st;
      videoEl.muted = true;
      try{ await videoEl.play(); }catch(e){}
      return st;
    }catch(e){
      last = e;
      if(e && e.name === 'TimeoutError') break;   // 权限没回应，再试也是等
    }
  }
  throw last || new Error('摄像头没有响应');
}
function closeStream(st){
  if(st){ st.getTracks().forEach(t=>t.stop()); }
}

/* ================= 拍脸 ================= */
let enVideo = null;
let enIdx = -1;
let enBusy = false;
let enFail = 0;
let enPending = null;
let enSeq = 0;                       // 每次换人/跳过 +1，用来作废正在跑的倒数
let shotMode = 'auto';               // auto=倒数3秒自动拍  manual=自己按
let retakeSid = null;                // 正在重拍谁：旧脸一直留着，新脸拍成功才覆盖
let enOpening = false;               // 正在开相机，防止连点/重拍时开出两条流

function enrollList(){ return state.students.filter(s=>!s.desc); }

/* 这一轮该拍谁：重拍优先，其次正常待拍队列 */
function shotTarget(){
  if(retakeSid){
    const s = state.students.find(x=>x.sid === retakeSid);
    if(s) return s;
    retakeSid = null;
  }
  const todo = enrollList();
  if(!todo.length) return null;
  if(enIdx < 0) enIdx = 0;
  return todo[Math.min(enIdx, todo.length - 1)];
}

function renderEnroll(){
  const todo = enrollList();
  const total = state.students.length;
  const bound = state.students.filter(s=>s.desc).length;
  $('enProg').textContent = bound + '/' + total;
  $('btnEnCam').disabled = false;
  const nx2 = document.querySelector('#page-enroll [data-go]');
  if(nx2){
    nx2.disabled = !bound;
    nx2.textContent = bound ? '下一步 ③ 计圈 · 手机架到跑道边 ›' : '先给至少一个学生拍脸';
  }
  if(!total){
    $('enName').textContent = '—';
    $('enMeta').textContent = '先去「名单」导入';
    $('enErrMsg').textContent = '还没有学生名单。先点下面的「📋 名单」，把学号、姓名粘进去导入，再回来拍脸。';
    $('enErr').style.display = 'flex';
    $('enErr').dataset.kind = 'noRoster';
    return;
  }
  if($('enErr').dataset.kind === 'noRoster'){
    $('enErr').style.display = 'none';
    $('enErr').dataset.kind = '';
  }
  if(!todo.length && !retakeSid){
    $('enName').textContent = '🗉 全部拍完了';
    $('enMeta').textContent = '共 ' + total + ' 人，可以切到「计圈」';
    $('btnEnShoot').style.display = 'none';
    return;
  }
  const s = shotTarget();
  if(!s){
    $('enName').textContent = '🗉 全部拍完了';
    $('enMeta').textContent = '共 ' + total + ' 人，可以切到「计圈」';
    $('btnEnShoot').style.display = 'none';
    return;
  }
  if(enIdx < 0 || !todo[enIdx]) enIdx = 0;
  $('enName').textContent = s.name;
  $('enMeta').textContent = (s.cls || '') + (s.gender ? ' · ' + s.gender : '') + ' · 学号 ' + s.sid;
  $('btnEnShoot').style.display = (shotMode === 'manual' && streamEn) ? 'block' : 'none';
  $('btnEnShoot').textContent = retakeSid ? '📸 拍这张新脸（替换旧的）' : '📸 现在就拍';
}

async function startEnrollCam(){
  if(enOpening) return;                       // 正在开就别再开，免得两条流打架把摄像头卡住
  enOpening = true;
  enVideo = $('camEn');
  if(!state.students.length){
    $('enErrMsg').textContent = '还没有学生名单。先去「名单」把学号、姓名粘进去，再回来拍脸。';
    $('enErr').style.display = 'flex';
    toast('先去「名单」导入学生', 'err');
    enOpening = false;
    return;
  }
  if(streamLap){ closeStream(streamLap); streamLap = null; }   // 手机只有一个摄像头，先放开
  if(streamEn){ closeStream(streamEn); streamEn = null; }
  $('enErr').style.display = 'none';
  $('enBadge').textContent = '正在打开相机…';
  try{
    streamEn = await openCam(enVideo, true);
    $('enStage').classList.remove('off');
    $('enBadge').textContent = '相机已开';
    $('btnEnCam').textContent = '重开相机';
    syncAwake();
    await loadModels();
    enIdx = 0; enFail = 0;
    renderEnroll();
    shotLoop();
    startEnScan();
  }catch(e){
    console.error(e);
    $('enBadge').textContent = '相机未开';
    $('enErrMsg').textContent = camErrText(e);
    $('enErr').style.display = 'flex';
    toast(camErrText(e), 'err');
  }
  enOpening = false;
}
function stopEnroll(){
  enScanGen++;
  enOpening = false;
  retakeSid = null;                    // 关相机＝放弃这次重拍，旧脸原样保留
  closeStream(streamEn);
  streamEn = null;
  $('count').style.display = 'none';
  $('btnEnShoot').style.display = 'none';
  if($('enErr')) $('enErr').style.display = 'none';
  if($('enBadge')) $('enBadge').textContent = '相机未开';
  $('enStage').classList.add('off');
  setEnMask('', '把脸放进框里');
  syncAwake();
}

function countdown(sec){
  const box = $('count');
  const my = enSeq;
  let n = sec;
  box.style.display = 'flex';
  box.querySelector('b').textContent = n;
  return new Promise(res=>{
    const tick = ()=>{
      if(my !== enSeq){ box.style.display = 'none'; res('abort'); return; }   // 中途换人/跳过，作废
      n--;
      if(n > 0){ box.querySelector('b').textContent = n; setTimeout(tick, 1000); }
      else { box.style.display = 'none'; res('done'); }
    };
    setTimeout(tick, 1000);
  });
}

/* ===== 拍脸取景框：脸要基本填满这个椭圆才算合格 ===== */
const EN_BOX = { cx: 0.50, cy: 0.48, w: 0.30, h: 0.42 };
let enScanGen = 0, enScanBusy = false, enMaskState = '\u0000';

function setEnMask(state, hint){
  const m = $('enMask');
  if(m && enMaskState !== state){ m.className = state; enMaskState = state; }
  const h = $('enHint');
  if(h && hint && h.textContent !== hint) h.textContent = hint;
}

/* 实时看画面里有没有脸、够不够大，只改框的颜色和提示，不拍照 */
function startEnScan(){
  const my = ++enScanGen;
  (async function tick(){
    while(my === enScanGen){
      await new Promise(r=>setTimeout(r, 260));
      if(my !== enScanGen) return;
      if(curPage !== 'enroll' || !streamEn || !enVideo || !enVideo.videoWidth) continue;
      if(enBusy || enScanBusy) continue;
      enScanBusy = true;
      try{
        const c = document.createElement('canvas'); c.width = 320; c.height = 320;
        const vw = enVideo.videoWidth, vh = enVideo.videoHeight, cut = Math.min(vw, vh);
        c.getContext('2d').drawImage(enVideo, (vw - cut) / 2, (vh - cut) / 2, cut, cut, 0, 0, 320, 320);
        const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.40 });
        const res = await faceapi.detectAllFaces(c, opts);
        if(my !== enScanGen){ enScanBusy = false; return; }
        if(!res.length){ setEnMask('', '把脸放进框里'); }
        else if(res.length > 1){ setEnMask('o', '画面里 ' + res.length + ' 张脸，请单独拍'); }
        else{
          const b = res[0].box, fw = b.width / 320;
          const fx = (b.x + b.width / 2) / 320, fy = (b.y + b.height / 2) / 320;
          const inX = Math.abs(fx - EN_BOX.cx) <= EN_BOX.w / 2 + 0.10;
          const inY = Math.abs(fy - EN_BOX.cy) <= EN_BOX.h / 2 + 0.10;
          if(!inX || !inY) setEnMask('o', '把脸移到框里');
          else if(fw < 0.22) setEnMask('o', '再靠近一点');
          else if(fw > 0.66) setEnMask('o', '有点近了，退后一点');
          else setEnMask('g', '✓ 可以拍了');
        }
      }catch(e){ /* 单帧失败不影响下一帧 */ }
      enScanBusy = false;
    }
  })();
}

/* 抓一帧 + 质量判断 + 算特征 */
async function shootOnce(){
  const v = enVideo;
  if(!v || !v.videoWidth) return { ok: false, msg: '相机还没准备好' };
  // 预览那一路可能正在算，等它让出再抢，免得两个一起挤着卡住
  for(let i = 0; i < 12 && enScanBusy; i++) await new Promise(r=> setTimeout(r, 40));
  const c = document.createElement('canvas');
  const W = 640, H = 640;                              // 正方形抓帧，横竖屏一致、脸更大
  const vw = v.videoWidth, vh = v.videoHeight, cut = Math.min(vw, vh);
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.drawImage(v, (vw - cut) / 2, (vh - cut) / 2, cut, cut, 0, 0, W, H);

  const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 });
  const res = await faceapi.detectAllFaces(c, opts).withFaceLandmarks(true).withFaceDescriptors();
  if(!res.length) return { ok: false, msg: '没看到脸，把脸放进中间' };
  if(res.length > 1) return { ok: false, msg: '画面里有 ' + res.length + ' 张脸，请单独拍' };

  const r = res[0];
  const b = r.detection.box;
  if(b.width < W * 0.20) return { ok: false, msg: '太远了，再靠近一点' };
  if(b.width > W * 0.70) return { ok: false, msg: '有点近了，退后一点' };
  const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
  if(Math.abs(cx - W * EN_BOX.cx) > W * 0.30 || Math.abs(cy - H * EN_BOX.cy) > H * 0.34) return { ok: false, msg: '脸偏了，把脸放进框里' };
  if(b.x < 6 || b.y < 6 || b.x + b.width > W - 6 || b.y + b.height > H - 6) return { ok: false, msg: '脸贴边了，退一点点' };

  // 清晰度 + 亮度（灰度 Laplacian 方差，简化版）
  const gw = Math.max(8, Math.round(b.width)), gh = Math.max(8, Math.round(b.height));
  const gc = document.createElement('canvas'); gc.width = gw; gc.height = gh;
  gc.getContext('2d').drawImage(c, b.x, b.y, b.width, b.height, 0, 0, gw, gh);
  const px = gc.getContext('2d').getImageData(0, 0, gw, gh).data;
  let mean = 0;
  const gray = new Float32Array(gw * gh);
  for(let i=0, j=0; j<gray.length; i+=4, j++){ gray[j] = (px[i]*0.299 + px[i+1]*0.587 + px[i+2]*0.114); mean += gray[j]; }
  mean /= gray.length;
  if(mean < 42) return { ok: false, msg: '太暗了，面向亮处' };
  let lapSum = 0, lapN = 0;
  for(let y=1;y<gh-1;y++){
    for(let x=1;x<gw-1;x++){
      const i = y*gw + x;
      const v2 = -4*gray[i] + gray[i-1] + gray[i+1] + gray[i-gw] + gray[i+gw];
      lapSum += v2*v2; lapN++;
    }
  }
  if(lapN && lapSum/lapN < 22) return { ok: false, msg: '有点糊，拿稳别晃' };

  // 缩略图（存名单里给老师认人）
  const tc = document.createElement('canvas'); tc.width = 132; tc.height = 132;
  const tctx = tc.getContext('2d');
  const side = Math.min(b.width, b.height) * 1.15;
  tctx.drawImage(c, b.x + b.width/2 - side/2, b.y + b.height/2 - side/2, side, side, 0, 0, 132, 132);
  const photo = tc.toDataURL('image/jpeg', 0.72);

  return { ok: true, desc: Array.from(r.descriptor), photo };
}

async function shotLoop(){
  if(curPage !== 'enroll' || enBusy || !enVideo) return;
  const s = shotTarget();
  if(!s){
    $('enBadge').textContent = '全部拍完';
    $('btnEnShoot').style.display = 'none';
    return;
  }
  if(shotMode === 'manual'){
    $('btnEnShoot').style.display = 'block';
    $('btnEnShoot').disabled = false;
    $('enBadge').textContent = '站好，点下面「现在就拍」';
    return;
  }
  $('btnEnShoot').style.display = 'none';
  enBusy = true;
  $('enBadge').textContent = '倒数 3 秒…';
  const st = await countdown(3);
  if(st === 'abort'){ enBusy = false; setTimeout(shotLoop, 250); return; }   // 中途被跳过/换人
  if(curPage !== 'enroll'){ enBusy = false; return; }
  $('enBadge').textContent = '拍照中…';
  const r = await shotTimeout(shootOnce(), 9000, { ok: false, msg: '这一下卡住了，再等一秒' });
  enBusy = false;
  handleShot(s, r);
}

/* 拍完一帧后的统一处理：质量不合格→重来；查重→等确认；合格→存下一位 */
function handleShot(s, r){
  if(!r.ok){
    enFail++;
    $('enBadge').textContent = r.msg;
    if(enFail >= 3){ enFail = 0; toast('重新来，站好别动', 'err'); setTimeout(shotLoop, 900); return; }
    setTimeout(shotLoop, 700);
    return;
  }
  enFail = 0;
  $('btnEnForce').style.display = 'none';
  const dup = state.students.find(x=>x.desc && x.sid !== s.sid && dist(x.desc, r.desc) < 0.42);
  if(dup){
    enPending = { s, desc: r.desc, photo: r.photo };
    $('enBadge').textContent = '像「' + dup.name + '」，是本人吗？';
    $('btnEnForce').textContent = '是 ' + s.name + ' 本人，照样用这张';
    $('btnEnForce').style.display = 'block';
    toast('这张脸和「' + dup.name + '」很像，确认不是同一个人就点上面的按钮', 'err');
    return;
  }

  const isRetake = (retakeSid === s.sid);
  s.desc = r.desc;
  s.photo = r.photo;
  enPending = null;
  save();
  if(navigator.vibrate) navigator.vibrate(80);
  if(isRetake){
    retakeSid = null;
    enFail = 0;
    enSeq++;
    renderEnroll();
    $('enBadge').textContent = '✅ 已重拍：' + s.name;
    toast('「' + s.name + '」的脸已换成新的', 'ok');
    const rest = enrollList();
    if(rest.length) setTimeout(shotLoop, 900);
    return;
  }
  $('enBadge').textContent = '✅ 拍好了：' + s.name;
  enIdx++;
  enSeq++;
  renderEnroll();
  const left = enrollList();
  if(!left.length){ toast('全部拍完了，下一步去「③ 计圈」', 'ok'); return; }
  setTimeout(shotLoop, 800);
}

/* 切换：自动倒数 / 手动按 */
function setShotMode(m){
  shotMode = m;
  state.cfg.shotMode = m;
  save();
  enSeq++;                                  // 作废正在跑的倒数
  $('count').style.display = 'none';
  enBusy = false;
  $('btnModeAuto').classList.toggle('on', m === 'auto');
  $('btnModeManual').classList.toggle('on', m === 'manual');
  $('btnEnShoot').style.display = (m === 'manual' && streamEn) ? 'block' : 'none';
  $('enBadge').textContent = m === 'manual' ? '手动模式：站好，点「现在就拍」' : '自动模式：倒数 3 秒自动拍';
  if(streamEn && curPage === 'enroll') setTimeout(shotLoop, 200);
}
/* ================= 计圈 ================= */
let lapRunning = false;
let lapBusy = false;
let lastSeen = {};      // 上一次看到这个人的时间
let lastLapAt = {};     // 上一次给他记圈的时间
let voteBox = {};       // 多帧投票：很像但差一点时先攒票，攒够了才算经过
let fpsN = 0, fpsT = Date.now(), fpsShown = 0;
let lapStartTs = 0;     // 本次开始计时
let lapStopTs = 0;      // 本次结束时间，0 表示还在跑
let wakeLock = null;
let observeOnly = false;   // 恢复识别后的第一帧只认人、不算经过
let lastFrameOkAt = 0;     // 最近一次成功识别的时间（看门狗用）
let lastRecoverAt = 0;
let recovering = false;
let hiddenAt = 0;
let lapGen = 0;            // 识别循环的“轮次”，重连/重启时 +1，让旧循环自己退出
let lapStarting = false;   // 正在倒数启动，防止连点开两套
const LEAVE_GAP = 2200;   // 离开画面超过 2.2 秒才算“重新经过”

/* 相机开着或正在识别，就保持屏幕常亮 */
function syncAwake(){
  if(lapRunning || streamLap || streamEn){ keepAwake(); }
  else { releaseAwake(); }
}

async function startLapCam(){
  const v = $('camLap');
  if(streamEn) stopEnroll();                                  // 手机只有一个摄像头，先放开
  if(streamLap) closeStream(streamLap);
  $('lapErr').style.display = 'none';
  $('lapBadge').textContent = '正在打开相机…';
  try{
    streamLap = await openCam(v, true);   // 计圈优先后置摄像头
    $('lapBadge').textContent = '相机已开';
    syncAwake();
    await loadModels();
    if(!state.students.some(s=>s.desc)){
      toast('还没有拍过脸，先去「拍脸」', 'err');
    }
  }catch(e){
    console.error(e);
    $('lapBadge').textContent = '相机未开';
    $('lapErrMsg').textContent = camErrText(e);
    $('lapErr').style.display = 'flex';
    toast(camErrText(e), 'err');
  }
}

async function keepAwake(){
  try{
    if('wakeLock' in navigator && !wakeLock){ wakeLock = await navigator.wakeLock.request('screen'); }
  }catch(e){}
}
function releaseAwake(){
  try{ if(wakeLock){ wakeLock.release(); wakeLock = null; } }catch(e){}
}
/* 这台手机支不支持“屏幕常亮”；不支持就延迟弹提示，别被“开始计时”那句顶掉 */
function checkWakeSupport(){
  if('wakeLock' in navigator) return true;
  if(!state.cfg.warnedWake){
    state.cfg.warnedWake = 1; save();
    setTimeout(()=>{
      toast('这台手机的浏览器不支持屏幕常亮：请到系统设置把「自动锁屏」改成「永不」，否则一熄屏就停了', 'err');
    }, 2600);
  }
  return false;
}

/* ===== 切后台 / 锁屏 / 识别卡住 —— 自动把识别接回来 ===== */
async function recoverLap(){
  if(recovering || !lapRunning) return;
  recovering = true;
  const v = $('camLap');
  const away = hiddenAt ? Math.round((Date.now() - hiddenAt) / 1000) : 0;
  hiddenAt = 0;
  $('lapBadge').textContent = '恢复识别中…';
  try{
    let needReopen = !streamLap || !v.srcObject;
    if(!needReopen){
      const tr = streamLap.getVideoTracks()[0];
      if(!tr || tr.readyState !== 'live') needReopen = true;
    }
    if(!needReopen){
      try{ await v.play(); }catch(_){}
      await new Promise(r=> setTimeout(r, 350));
      if(!v.videoWidth) needReopen = true;
    }
    if(needReopen){
      if(streamLap){ closeStream(streamLap); streamLap = null; }
      streamLap = await openCam(v, true);
    }
    lapGen++;                        // 作废还在跑的那一代循环，避免新旧两条并行
    observeOnly = true;              // 回来后第一帧只认人，不算“又跑过一圈”
    lapBusy = false;
    lastFrameOkAt = Date.now();
    lapRunning = true;
    $('lapErr').style.display = 'none';
    $('lapBadge').textContent = '正在识别';
    $('btnLapCam').textContent = '■ 结束计圈';
    $('btnLapCam').classList.add('warn');
    syncAwake();
    lapLoop();
    toast(away > 5 ? ('已自动恢复识别（刚才离开 ' + away + ' 秒，这段时间没记圈）') : '已自动恢复识别', away > 5 ? 'err' : 'ok');
  }catch(e){
    console.error(e);
    lapRunning = false;
    stopLapLoop();
    $('lapErrMsg').textContent = camErrText(e);
    $('lapErr').style.display = 'flex';
    toast('相机没能恢复，识别已停止，请重新点「开始计圈」', 'err');
  }finally{
    recovering = false;
  }
}

document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState === 'hidden'){ hiddenAt = Date.now(); return; }
  syncAwake();
  if(lapRunning) recoverLap();
});

/* 看门狗：相机开着却连续出不了帧 → 自动重连（60 秒内最多一次） */
setInterval(()=>{
  if(!lapRunning || recovering) return;
  const now = Date.now();
  if(lastFrameOkAt && now - lastFrameOkAt > 8000 && now - lastRecoverAt > 60000){
    lastRecoverAt = now;
    recoverLap();
  }
}, 2500);

function stopLapLoop(){
  lapRunning = false;
  lapGen++;                                                // 正在跑的那一代循环作废
  if(lapStartTs && !lapStopTs) lapStopTs = Date.now();     // 计时停在这里
  lastFrameOkAt = 0;
  observeOnly = false;
  tickClock();
  if($('lapBadge')) $('lapBadge').textContent = lapStartTs ? '已结束' : '未开始';
  if($('lapFps')) $('lapFps').textContent = '—';
  if($('lapDraw')){ $('lapDraw').style.display = 'none'; $('lapDraw').getContext('2d').clearRect(0, 0, 640, 640); }
  if($('btnLapCam')){
    $('btnLapCam').textContent = '▶ 开始计圈';
    $('btnLapCam').classList.remove('warn');
  }
  syncAwake();
}

/* —— 本次参与识别的范围：只认选中的班 —— */
function lapTarget(){ const t = Math.floor(Number(state.cfg.targetLaps) || 0); return t > 0 ? Math.min(99, t) : 0; }
function lapClassCur(){ return state.cfg.lapClass || ''; }
function pool(){
  const c = lapClassCur();
  return state.students.filter(s=> s.desc && (!c || s.cls === c));
}
function lapCount(sid){
  let n = 0;
  state.events.forEach(e=>{ if(e.sid === sid) n++; });
  return n;
}
/* 侧脸判定：脸太窄，或鼻尖明显偏离两眼中心 → 判为侧脸，匹配时收紧标准 */
function facePose(r){
  const b = r.detection.box;
  if(b.height && b.width / b.height < 0.50) return { side: true };
  const lm = r.landmarks && r.landmarks.positions;
  if(lm && lm.length >= 68 && lm[30] && lm[36] && lm[45]){
    const mid = (lm[36].x + lm[45].x) / 2;
    if(Math.abs(lm[30].x - mid) > b.width * 0.24) return { side: true };
  }
  return { side: false };
}

/* 不管认不认得上，先找出“最像谁、差多少”，用来分黄框等级 */
function nearestOne(desc){
  let best = null, bestD = 99, secondD = 99;
  pool().forEach(s=>{
    if(!s.desc) return;
    const d = dist(s.desc, desc);
    if(d < bestD){ secondD = bestD; bestD = d; best = s; }
    else if(d < secondD){ secondD = d; }
  });
  return best ? { s: best, d: bestD, secondD: secondD } : null;
}

function matchOne(desc, thrOverride){
  let best = null, bestD = 99, secondD = 99;
  pool().forEach(s=>{
    const d = dist(s.desc, desc);
    if(d < bestD){ secondD = bestD; bestD = d; best = s; }
    else if(d < secondD){ secondD = d; }
  });
  if(!best) return null;
  const base = Number(state.cfg.thr) || 0.45;
  const thr = (thrOverride == null) ? base : Math.min(base, thrOverride);
  const margin = (thrOverride == null) ? 0.08 : 0.12;
  if(bestD > thr) return null;
  if(secondD - bestD < margin) return null;   // 两个人太像，宁可不认
  return { s: best, d: bestD };
}

function recordLap(sid){
  const now = Date.now();
  state.events.push({ sid, ts: now });
  save();
  const s = state.students.find(x=>x.sid === sid);
  const n = lapCount(sid);
  const t = lapTarget();
  if(t && n >= t){
    toast('🏁 ' + (s ? s.name : sid) + ' 跑完了 · ' + n + ' 圈', 'ok');
    if(navigator.vibrate) navigator.vibrate([90, 70, 90, 70, 200]);
  }else{
    toast('✅ ' + (s ? s.name : sid) + ' 第 ' + n + ' 圈' + (t ? '/' + t : ''), 'ok');
    if(navigator.vibrate) navigator.vibrate(60);
  }
  renderLapList();
}

async function lapLoop(){
  const gen = lapGen;                    // 记下这一轮属于哪一代
  if(!lapRunning || gen !== lapGen) return;
  if(lapBusy){ setTimeout(()=>{ if(gen === lapGen) lapLoop(); }, 120); return; }
  const v = $('camLap');
  if(!v || !v.videoWidth){ setTimeout(()=>{ if(gen === lapGen) lapLoop(); }, 300); return; }

  lapBusy = true;
  try{
    const W = 640, H = 640;                              // 固定抓正方形：横屏竖屏都不变形，人脸也更大
    const vw = v.videoWidth, vh = v.videoHeight, cut = Math.min(vw, vh);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    c.getContext('2d').drawImage(v, (vw - cut) / 2, (vh - cut) / 2, cut, cut, 0, 0, W, H);

    const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.35 });
    const res = await faceapi.detectAllFaces(c, opts).withFaceLandmarks(true).withFaceDescriptors();
    const now = Date.now();

    /* 1) 每张脸先算出像谁；太小的脸、侧脸单独处理 */
    const cands = [];
    res.forEach(r=>{
      const b = r.detection.box;
      if(b.width < W * 0.05){ r._skip = 'small'; return; }  // 太小的脸不算（0.07 太严，快跑时脸在边缘就检不到了）
      const pose = facePose(r);
      const m = matchOne(r.descriptor, pose.side ? 0.40 : null);
      if(!m){
        r._skip = 'nomatch';
        const nr = nearestOne(r.descriptor);            // 最近像谁、差多少：用来区分“差一点”和“路人”
        r._near = nr ? nr.d : 99;
        /* 多帧投票：不是侧脸、很像某个人（≤0.60）、比别人明显更像 → 攒一票，2 秒内攒够 3 票就算经过 */
        if(nr && !pose.side && nr.d <= 0.60 && (nr.secondD - nr.d) >= 0.10){
          const v = voteBox[nr.s.sid] || (voteBox[nr.s.sid] = { n: 0, first: now });
          if(now - v.first > 2000){ v.n = 0; v.first = now; }
          v.n++;
          if(v.n >= 3){
            v.n = 0; v.first = now;
            r._sid = nr.s.sid; r._name = nr.s.name; r._skip = '';
            cands.push({ s: nr.s, d: nr.d });
          }
        }
        return;
      }
      r._sid = m.s.sid; r._name = m.s.name;
      cands.push({ s: m.s, d: m.d });
    });
    /* 2) 按像的程度排序，一个人这一帧只领一次，避免同框两人抢成同一人 */
    cands.sort((a, b)=> a.d - b.d);
    const t = lapTarget();
    const claimed = {};
    cands.forEach(cd=>{
      const sid = cd.s.sid;
      if(claimed[sid]) return;
      claimed[sid] = 1;

      const leftLongEnough = now - (lastSeen[sid] || 0) > LEAVE_GAP;
      lastSeen[sid] = now;                                  // 先记“这一帧看见过”
      if(observeOnly) return;                               // 恢复识别后的第一帧只认人、不算经过
      if(!leftLongEnough) return;
      if(now - (lastLapAt[sid] || 0) <= (Number(state.cfg.cooldown) || 30) * 1000) return;
      if(t && lapCount(sid) >= t) return;                   // 已经跑满目标圈数，不再记
      lastLapAt[sid] = now;
      recordLap(sid);
    });
    observeOnly = false;
    lastFrameOkAt = Date.now();

    drawLapBoxes(res.map(r=>({
      b: r.detection.box,
      ok: !!r._sid,
      near: r._skip === 'nomatch' && r._near < 0.62,
      small: r._skip === 'small',
      label: r._sid ? r._name : (r._skip === 'small' ? '' : (r._skip === 'nomatch' && r._near < 0.62 ? '?' : '×'))
    })));

    fpsN++;
    if(now - fpsT > 1000){
      fpsShown = Math.round(fpsN * 1000 / (now - fpsT));
      fpsN = 0; fpsT = now;
      $('lapFps').textContent = '识别 ' + fpsShown + ' 帧/秒 · 源 ' + vw + '×' + vh + ' · 脸 ' + res.length + ' · 认出 ' + Object.keys(claimed).length;
    }
  }catch(e){
    console.error(e);
    observeOnly = false;
  }
  if(gen !== lapGen) return;             // 期间已被重连替代，这一代交棒退出，不碰 lapBusy
  lapBusy = false;
  if(lapRunning) setTimeout(()=>{ if(gen === lapGen) lapLoop(); }, 0);
}

function renderLapList(){
  const box = $('lapList');
  if(!state.events.length){
    box.innerHTML = '<div class="muted" style="padding:6px 0">还没有人跑过圈</div>';
    return;
  }
  const bySid = {};
  state.events.forEach(e=>{ (bySid[e.sid] = bySid[e.sid] || []).push(e.ts); });
  const rows = Object.keys(bySid).map(sid=>{
    const s = state.students.find(x=>x.sid === sid) || { name: sid, cls: '' };
    const ts = bySid[sid].slice().sort((a,b)=>a-b);
    return { name: s.name, cls: s.cls, laps: ts.length, last: ts[ts.length-1] };
  }).sort((a,b)=> b.laps - a.laps || a.last - b.last);

  const t = lapTarget();
  const doneN = t ? rows.filter(r=> r.laps >= t).length : 0;
  let h = '';
  if(t){
    h += '<div class="li" style="border-bottom:1px solid rgba(255,255,255,.2)">'
      +  '<span class="muted" style="font-size:11px">目标 ' + t + ' 圈</span>'
      +  '<span class="lapdone" style="font-size:11px">跑完 ' + doneN + '/' + rows.length + ' 人</span></div>';
  }
  rows.slice(0, 12).forEach((r, i)=>{
    const hit = t && r.laps >= t;
    h += '<div class="li"><span>' + (i+1) + '. ' + r.name + ' <span class="muted" style="font-size:11px">' + (r.cls||'') + '</span></span>'
      +  '<span><b style="color:' + (hit ? '#ffd18a' : '#7fe0a6') + '">' + r.laps + '</b>'
      +  (t ? '<span class="muted" style="font-size:11px">/' + t + '</span>' : '') + ' 圈 '
      +  '<span class="muted" style="font-size:11px">' + fmtTime(r.last) + '</span></span></div>';
  });
  box.innerHTML = h;
}

function fmtDur(ms){
  const s = Math.max(0, Math.floor(ms / 1000));
  return pad2(Math.floor(s/3600)) + ':' + pad2(Math.floor(s/60) % 60) + ':' + pad2(s % 60);
}
function tickClock(){
  if(!lapStartTs){ $('lapClock').textContent = '00:00:00'; return; }
  const end = lapStopTs || Date.now();
  $('lapClock').textContent = fmtDur(end - lapStartTs);
}
/* 某人最后一圈，距开跑 00:00:00 有多久 */
function lapOrigin(){
  if(lapStartTs) return lapStartTs;
  const real = state.events.filter(e=> !e.manual);
  if(real.length) return Math.min.apply(null, real.map(e=> e.ts));
  return 0;
}
function lapUse(ts){
  const o = lapOrigin();
  if(!o || !ts) return '—';
  return fmtDur(ts - o);
}

/* ================= 导出 ================= */
function download(name, content, type){
  const blob = new Blob([content], { type: type || 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 800);
}

function stamp(){
  const d = new Date();
  return '' + d.getFullYear() + pad2(d.getMonth()+1) + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes());
}

/* 汇总：谁跑了几圈、最后一圈什么时候 */
function buildSummary(){
  const bySid = {};
  state.events.forEach(e=>{ (bySid[e.sid] = bySid[e.sid] || []).push(e); });
  const sum = [];
  Object.keys(bySid).forEach(sid=>{
    const s = state.students.find(x=>x.sid === sid) || { name: sid, cls: '', gender: '' };
    const arr = bySid[sid].slice().sort((a,b)=> a.ts - b.ts);
    const real = arr.filter(e=> !e.manual);          // 手动补的没有真实时刻，不算用时
    sum.push({ sid, name: s.name, cls: s.cls || '', gender: s.gender || '', laps: arr.length,
      last: real.length ? real[real.length - 1].ts : 0 });
  });
  sum.sort((a,b)=> b.laps - a.laps || (a.last || 1e15) - (b.last || 1e15));
  return sum;
}

/* 数据页顶部的名次表，进页面就渲染 */
function renderRank(){
  const old = document.querySelector('.rankbox');
  if(old) old.remove();
  const summary = buildSummary();
  const box = document.createElement('div');
  box.className = 'rankbox';
  if(!summary.length){
    box.innerHTML = '<div class="card"><h2>本次名次</h2>'
      + '<div class="muted" style="font-size:13px;line-height:1.8">还没有圈数记录。先去「③ 计圈」点「▶ 开始计圈」，跑完回来这里会自动出成绩。</div></div>';
  }else{
    let h = '<div class="card"><h2>本次名次</h2><table><tr><th>#</th><th>姓名</th><th class="n">圈数</th><th class="n">用时</th></tr>';
    const t = lapTarget();
    summary.forEach((r, i)=>{
      const hit = t && r.laps >= t;
      h += '<tr><td>' + (i+1) + '</td><td>' + r.name + (hit ? ' <span class="done" style="font-size:11px">✓</span>' : '') + '</td>'
        +  '<td class="n">' + r.laps + (t ? '<span class="muted" style="font-size:11px">/' + t + '</span>' : '') + '</td>'
        +  '<td class="n" style="font-variant-numeric:tabular-nums">' + lapUse(r.last) + '</td></tr>';
    });
    h += '</table></div>';
    box.innerHTML = h;
  }
  $('page-data').insertBefore(box, $('page-data').firstChild);
}

/* —— 计圈页：只认哪个班 —— */
function classOptions(){
  const out = [];
  state.students.forEach(s=>{ if(s.cls && out.indexOf(s.cls) < 0) out.push(s.cls); });
  return out;
}
function renderClassPicker(){
  const sel = $('lapClass');
  if(!sel) return;
  const list = classOptions();
  const cur = state.cfg.lapClass || '';
  let h = '<option value="">全部学生</option>';
  list.forEach(c=>{ h += '<option value="' + c + '">' + c + '</option>'; });
  sel.innerHTML = h;
  const valid = (cur && list.indexOf(cur) >= 0) ? cur : '';
  sel.value = valid;
  if(valid !== cur){ state.cfg.lapClass = valid; save(); }   // 那个班被删光了，配置跟着回退，别“显示全部却按旧班过滤”
}
/* 开跑前再读一次输入框，防止键盘没收起、change 没触发 */
function readLapCfg(){
  const t = Math.max(0, Math.min(99, Math.floor(Number($('lapTarget').value) || 0)));
  $('lapTarget').value = t;
  state.cfg.targetLaps = t;
  state.cfg.lapClass = $('lapClass').value || '';
  save();
}
/* 把「实际抓取的正方形区域」画成取景框：框外的画面程序不看，人要在框里才算 */
function layoutGrabMask(){
  const st = $('lapStage'), v = $('camLap'), mask = $('grabMask');
  if(!st || !v || !mask || !v.videoWidth) return;
  const sw = st.clientWidth, sh = st.clientHeight;
  if(!sw || !sh) return;
  const k = Math.min(sw / v.videoWidth, sh / v.videoHeight);
  const dw = v.videoWidth * k, dh = v.videoHeight * k;
  const side = Math.min(dw, dh);
  const left = ((sw - dw) / 2 + (dw - side) / 2), top = ((sh - dh) / 2 + (dh - side) / 2);
  mask.style.display = 'block';
  mask.style.width = side + 'px';
  mask.style.height = side + 'px';
  mask.style.left = left + 'px';
  mask.style.top = top + 'px';
  const dr = $('lapDraw');
  if(dr){
    dr.style.display = 'block';
    dr.style.left = left + 'px';
    dr.style.top = top + 'px';
    dr.style.width = side + 'px';
    dr.style.height = side + 'px';
  }
}
/* 把每张脸画出来：绿=认出来了、橙=像某人但差一点、灰×=不像名单里任何人、灰=太小 */
function drawLapBoxes(list){
  const cv = $('lapDraw');
  if(!cv) return;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  list.forEach(o=>{
    const b = o.b;
    const col = o.ok ? '#4ade80' : (o.near ? '#fb923c' : '#9ca3af');
    ctx.lineWidth = o.ok ? 4 : 3;
    ctx.strokeStyle = col;
    ctx.strokeRect(b.x, b.y, b.width, b.height);
    if(!o.label) return;
    ctx.font = 'bold 26px sans-serif';
    const tw = Math.min(ctx.measureText(o.label).width + 16, 300);
    const ty = Math.max(0, b.y - 32);
    ctx.fillStyle = o.ok ? 'rgba(74,222,128,.92)' : (o.near ? 'rgba(251,146,60,.94)' : 'rgba(156,163,175,.8)');
    ctx.fillRect(b.x, ty, tw, 30);
    ctx.fillStyle = '#0b1611';
    ctx.fillText(o.label, b.x + 8, ty + 23);
  });
}
window.addEventListener('resize', ()=>{ if(lapRunning) layoutGrabMask(); });
window.addEventListener('orientationchange', ()=>{ setTimeout(()=>{ if(lapRunning) layoutGrabMask(); }, 400); });
function resetTrack(){ lastSeen = {}; lastLapAt = {}; voteBox = {}; }

/* —— 数据页：手动补圈 —— */
function renderFix(){
  const box = $('fixBox');
  if(!box) return;
  if(!state.students.length){ box.innerHTML = '<div class="muted" style="font-size:13px">还没有名单</div>'; return; }
  const t = lapTarget();
  let h = '<table>';
  state.students.forEach(s=>{
    const n = lapCount(s.sid);
    h += '<tr><td style="font-size:12px">' + s.name
      +  '<span class="muted" style="font-size:11px"> ' + (s.cls || '') + (s.desc ? '' : ' · 未拍脸') + '</span></td>'
      +  '<td class="n" style="width:52px"><b class="' + ((t && n >= t) ? 'done' : '') + '">' + n + '</b>'
      +  (t ? '<span class="muted" style="font-size:11px">/' + t + '</span>' : '') + '</td>'
      +  '<td style="width:88px;text-align:right;white-space:nowrap">'
      +  '<button class="fixbtn" data-minus="' + s.sid + '">−</button>'
      +  '<button class="fixbtn plus" data-plus="' + s.sid + '">＋</button></td></tr>';
  });
  h += '</table>';
  box.innerHTML = h;
  box.querySelectorAll('[data-plus]').forEach(b=>{ b.onclick = ()=> addManual(b.dataset.plus, 1); });
  box.querySelectorAll('[data-minus]').forEach(b=>{ b.onclick = ()=> addManual(b.dataset.minus, -1); });
}
function addManual(sid, d){
  const s = state.students.find(x=>x.sid === sid);
  if(d > 0){
    state.events.push({ sid, ts: Date.now(), manual: 1 });
    if(navigator.vibrate) navigator.vibrate(30);
  }else{
    let idx = -1;
    for(let i = state.events.length - 1; i >= 0; i--){ if(state.events[i].sid === sid && state.events[i].manual){ idx = i; break; } }
    if(idx < 0){ for(let i = state.events.length - 1; i >= 0; i--){ if(state.events[i].sid === sid){ idx = i; break; } } }
    if(idx < 0){ toast((s ? s.name : '这名学生') + ' 还没有圈数', 'err'); return; }
    state.events.splice(idx, 1);
  }
  save();
  renderFix(); renderRank(); renderLapList();
  toast((s ? s.name : sid) + ' 现在 ' + lapCount(sid) + ' 圈');
}

function exportCsv(){
  if(!state.events.length){ toast('还没有圈数记录', 'err'); return; }
  const bySid = {};
  state.events.forEach(e=>{ (bySid[e.sid] = bySid[e.sid] || []).push(e); });
  const detail = [['学号','班级','姓名','性别','第几圈','时间']];
  Object.keys(bySid).forEach(sid=>{
    const s = state.students.find(x=>x.sid === sid) || { name: sid, cls: '', gender: '' };
    bySid[sid].slice().sort((a,b)=> a.ts - b.ts).forEach((ev, i)=>{
      detail.push([sid, s.cls || '', s.name, s.gender || '', i+1, ev.manual ? '手动补记' : fmtTime(ev.ts)]);
    });
  });
  const summary = buildSummary();

  const esc = v => {
    v = String(v == null ? '' : v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  const lines = [];
  lines.push('跑圈成绩明细');
  detail.forEach(r=>lines.push(r.map(esc).join(',')));
  lines.push('');
  lines.push('圈数汇总');
  lines.push(['排名','学号','班级','姓名','性别','圈数','用时','最后一圈'].map(esc).join(','));
  summary.forEach((r, i)=>lines.push([i+1, r.sid, r.cls, r.name, r.gender, r.laps, lapUse(r.last), fmtTime(r.last)].map(esc).join(',')));

  download('跑圈记录_' + stamp() + '.csv', '\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8');

  renderRank();
  toast('已导出 ' + summary.length + ' 人的成绩', 'ok');
}

/* ================= 按钮绑定 ================= */
function gotoPage(p){
  const b = document.querySelector('nav button[data-page="' + p + '"]');
  if(b) b.click();
}
document.querySelectorAll('[data-go]').forEach(b=>{ b.onclick = ()=> gotoPage(b.dataset.go); });
/* 说明书弹窗：第一次自动弹一次，之后点右上角「?」随时看 */
function closeHelp(){ $('help').classList.remove('on'); state.cfg.seenHelp = 1; save(); }
$('btnHelp').onclick = ()=>{ $('help').classList.add('on'); };
$('btnHelpOk').onclick = closeHelp;
$('help').onclick = e=>{ if(e.target.id === 'help') closeHelp(); };
$('btnImport').onclick = importRoster;
$('btnSample').onclick = ()=>{
  $('bulk').value = '20230101,初三(1)班,张三,男\n20230102,初三(1)班,李四,女\n20230103,初三(1)班,王五,男\n20230104,初三(2)班,赵六,女';
};
$('btnClearRoster').onclick = ()=>{
  if(!confirm('清空全部名单、人脸和成绩？不可恢复')) return;
  state = { students: [], events: [], cfg: state.cfg };
  save(); renderRoster(); renderEnroll(); renderLapList(); renderRank(); renderFix(); renderClassPicker();
};
$('btnEnCam').onclick = startEnrollCam;
$('btnEnForce').onclick = ()=>{
  if(!enPending) return;
  const s = enPending.s;
  const isRetake = (retakeSid === s.sid);
  s.desc = enPending.desc;
  s.photo = enPending.photo;
  enPending = null;
  enFail = 0;
  $('btnEnForce').style.display = 'none';
  save();
  if(isRetake){
    retakeSid = null;
    enSeq++;
    renderEnroll();
    $('enBadge').textContent = '✅ 已重拍：' + s.name;
    toast('「' + s.name + '」的脸已换成新的', 'ok');
    return;
  }
  $('enBadge').textContent = '✅ 拍好了：' + s.name;
  enIdx++;
  enSeq++;
  renderEnroll();
  const left = enrollList();
  if(!left.length){ toast('全部拍完了，下一步去「③ 计圈」', 'ok'); return; }
  setTimeout(shotLoop, 900);
};
$('btnEnSkip').onclick = ()=>{
  const todo = enrollList();
  if(!todo.length){ toast('没有待拍的人了', 'err'); return; }
  if(todo.length === 1){ toast('只剩「' + todo[0].name + '」没拍，跳过了就没人可拍', 'err'); return; }
  const cur = todo[Math.min(enIdx, todo.length - 1)];
  enIdx++;
  if(enIdx >= todo.length) enIdx = 0;
  enSeq++;                        // 作废正在跑的倒数，避免把这人拍给上一位
  enFail = 0;
  enPending = null;
  $('count').style.display = 'none';
  $('btnEnForce').style.display = 'none';
  renderEnroll();
  const nxt = enrollList()[Math.min(enIdx, enrollList().length - 1)];
  toast('已跳过 ' + cur.name + '，现在拍 ' + nxt.name);
  if(!enBusy && streamEn && curPage === 'enroll') setTimeout(shotLoop, 300);
};
/* 给一次识别加个上限：万一卡住也要把按钮解锁，不能让人一直点不动 */
function shotTimeout(p, ms, fallback){
  return new Promise(resolve=>{
    let done = false;
    const t = setTimeout(()=>{ if(done) return; done = true; resolve(fallback); }, ms);
    const fin = v=>{ if(done) return; done = true; clearTimeout(t); resolve(v); };
    p.then(fin, e=> fin({ ok: false, msg: '识别出错：' + ((e && e.message) || e) }));
  });
}

$('btnEnShoot').onclick = async ()=>{
  if(enBusy || !streamEn) return;
  const s = shotTarget();                       // 重拍时优先拍重拍对象，不用待拍队列
  if(!s){ toast('现在没有要拍的人', 'err'); return; }
  enBusy = true;
  $('btnEnShoot').disabled = true;
  $('enBadge').textContent = '拍照中…';
  const r = await shotTimeout(shootOnce(), 9000, { ok: false, msg: '这一下卡住了，再按一次' });
  enBusy = false;
  $('btnEnShoot').disabled = false;
  if(curPage !== 'enroll') return;
  handleShot(s, r);
};
$('btnModeAuto').onclick = ()=> setShotMode('auto');
$('btnModeManual').onclick = ()=> setShotMode('manual');
/* ============ 重拍：搜人 → 确认 → 重拍 ============ */
let rtPickSid = null;

function rtPool(){ return state.students.filter(s=>s.desc); }

/* 输姓名、或学号任意几位（含后六位）都能搜到；按班级、学号排 */
function rtSearch(q){
  const k = String(q || '').trim().toLowerCase();
  if(!k) return [];
  const dig = k.replace(/[^0-9]/g, '');
  const nameHit = [], sidHit = [];
  rtPool().forEach(s=>{
    if(String(s.name || '').toLowerCase().includes(k)) nameHit.push(s);
    else if(dig && String(s.sid || '').toLowerCase().includes(dig)) sidHit.push(s);
  });
  const byClsSid = (a, b)=>{
    const c = String(a.cls || '').localeCompare(String(b.cls || ''));
    if(c) return c;
    return String(a.sid || '').localeCompare(String(b.sid || ''), 'zh', { numeric: true });
  };
  return nameHit.sort(byClsSid).concat(sidHit.sort(byClsSid));
}

function rtAvatar(s, cls){
  if(s.photo){
    const img = document.createElement('img'); img.src = s.photo; img.alt = ''; return img;
  }
  const d = document.createElement('div'); d.className = 'rtno'; d.textContent = '?'; return d;
}

function rtRow(s){
  const row = document.createElement('div'); row.className = 'rtrow';
  row.appendChild(rtAvatar(s));
  const box = document.createElement('div');
  const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = s.name || '（无姓名）';
  const sb = document.createElement('div'); sb.className = 'sb';
  sb.textContent = (s.cls ? s.cls + ' · ' : '') + (s.gender || '') + ' · 学号 ' + s.sid;
  box.appendChild(nm); box.appendChild(sb); row.appendChild(box);
  row.onclick = ()=> rtSelect(s);
  return row;
}

/* 选中某人 → 出确认卡 */
function rtSelect(s){
  rtPickSid = s.sid;
  $('rtList').style.display = 'none';
  $('rtEmpty').style.display = 'none';
  const ph = $('rtPhoto');
  if(s.photo){ ph.src = s.photo; ph.style.display = 'block'; }
  else { ph.removeAttribute('src'); ph.style.display = 'none'; }
  $('rtName').textContent = s.name || '（无姓名）';
  $('rtMeta').textContent = (s.cls ? s.cls + ' · ' : '') + (s.gender || '未知') + ' · 学号 ' + s.sid;
  $('rtConfirm').style.display = 'block';
}

function rtFindMatch(){
  const raw = $('rtInput').value;
  $('rtConfirm').style.display = 'none';
  $('rtList').innerHTML = '';
  rtPickSid = null;
  if(!raw.trim()){ $('rtList').style.display = 'none'; $('rtEmpty').style.display = 'none'; return; }
  const list = rtSearch(raw);
  if(!list.length){ $('rtList').style.display = 'none'; $('rtEmpty').style.display = 'block'; return; }
  $('rtEmpty').style.display = 'none';
  if(list.length === 1){ rtSelect(list[0]); return; }      // 只搜到一个，直接出确认卡
  $('rtList').style.display = 'block';
  list.forEach(s=> $('rtList').appendChild(rtRow(s)));
}

function rtOpen(){
  if(!rtPool().length){ toast('还没有人拍过脸，先在「拍脸」里拍', 'err'); return; }
  rtPickSid = null;
  $('rtInput').value = '';
  $('rtList').innerHTML = '';
  $('rtList').style.display = 'none';
  $('rtConfirm').style.display = 'none';
  $('rtEmpty').style.display = 'none';
  $('rtMask').classList.add('on');
  setTimeout(()=>{ try{ $('rtInput').focus(); }catch(e){} }, 80);
}

function rtClose(){ $('rtMask').classList.remove('on'); }

$('btnEnRetake').onclick = rtOpen;
$('rtInput').oninput = rtFindMatch;
$('rtCancel').onclick = rtClose;
$('rtMask').onclick = e=>{ if(e.target.id === 'rtMask') rtClose(); };
$('rtBack').onclick = ()=>{
  rtPickSid = null;
  $('rtConfirm').style.display = 'none';
  const list = rtSearch($('rtInput').value);
  $('rtList').innerHTML = '';
  list.forEach(s=> $('rtList').appendChild(rtRow(s)));
  $('rtList').style.display = list.length ? 'block' : 'none';
  try{ $('rtInput').focus(); }catch(e){}
};
$('rtGo').onclick = ()=>{
  const s = state.students.find(x=>x.sid === rtPickSid);
  if(!s) return;
  rtClose();
  retakeSid = s.sid;
  enFail = 0;
  enSeq++;                                   // 作废正在跑的倒数
  enBusy = false;
  $('btnEnForce').style.display = 'none';
  if(curPage !== 'enroll'){
    const tab = document.querySelector('nav button[data-page="enroll"]');
    if(tab) tab.click();
  }
  setTimeout(()=>{
    if(curPage !== 'enroll') return;
    renderEnroll();
    if(streamEn){
      enBusy = false;                          // 清掉上一轮可能残留的锁，保证一进来就能拍
      $('enBadge').textContent = '重拍「' + s.name + '」，站好别动';
      shotLoop();
    }else{
      startEnrollCam();
    }
  }, 300);
};
$('btnLapRetry').onclick = startLapCam;
$('btnEnRetry').onclick = startEnrollCam;
/* 换班 / 改目标：立刻生效；识别中就先空一帧，免得把画面里的人误记一圈 */
$('lapClass').onchange = ()=>{
  state.cfg.lapClass = $('lapClass').value || '';
  save();
  resetTrack();
  if(lapRunning){ observeOnly = true; }
  renderLapList();
  toast('现在只认：' + (state.cfg.lapClass || '全部学生'));
};
$('lapTarget').onchange = ()=>{
  readLapCfg();
  if(lapRunning){ observeOnly = true; }
  renderLapList(); renderFix(); renderRank();
};

/* 一个按钮当开关：▶ 开始计圈  ⇄  ■ 结束计圈 */
$('btnLapCam').onclick = lapToggle;

async function lapToggle(){
  if(lapRunning){                                   // —— 结束 ——
    const dur = lapStartTs ? ((lapStopTs || Date.now()) - lapStartTs) : 0;
    stopLapLoop();
    if(streamLap){ closeStream(streamLap); streamLap = null; $('camLap').srcObject = null; }
    $('grabMask').style.display = 'none';
    if($('lapDraw')) $('lapDraw').style.display = 'none';
    syncAwake();
    toast('已结束 · 本次 ' + fmtDur(dur) + '，去「④ 数据」导出', 'ok');
    return;
  }
  if(lapStarting){ toast('正在启动，等它数完 3 秒'); return; }   // 防止连点开出两套
  lapStarting = true;
  try{
  // —— 开始 ——
  readLapCfg();
  if(!modelsReady){ await loadModels(); }
  if(!state.students.some(s=>s.desc)){ toast('还没有拍过脸，先去「拍脸」', 'err'); return; }
  if(!pool().length){ toast('「' + (lapClassCur() || '全部') + '」里还没有人拍过脸，换个班或者先去拍脸', 'err'); return; }
  if(!streamLap || !$('camLap').srcObject){ await startLapCam(); }
  if(!streamLap || !$('camLap').srcObject){ toast('相机没打开，点画面里的「再试一次」', 'err'); return; }
  layoutGrabMask();

  // 开跑前留 3 秒，让人退到旁边
  const c = $('lapCount');
  $('btnLapCam').textContent = '3 秒后开始…';
  c.style.display = 'flex';
  for(let n = 3; n > 0; n--){
    c.querySelector('b').textContent = n;
    await new Promise(r=>setTimeout(r, 1000));
  }
  c.style.display = 'none';
  if(!streamLap){ $('btnLapCam').textContent = '▶ 开始计圈'; return; }

  resetTrack();
  lapGen++;
  observeOnly = false;
  lastFrameOkAt = Date.now();
  lapStartTs = Date.now(); lapStopTs = 0;            // 计时从 00:00:00 起走
  $('lapClock').textContent = '00:00:00';
  lapRunning = true;
  $('btnLapCam').textContent = '■ 结束计圈';
  $('btnLapCam').classList.add('warn');
  $('lapBadge').textContent = '正在识别';
  syncAwake();
  checkWakeSupport();
  toast(lapTarget() ? ('开始计时 · 目标 ' + lapTarget() + ' 圈') : '开始计时，手机架好别动', 'ok');
  lapLoop();
  }finally{
    lapStarting = false;
  }
}
$('btnLapClear').onclick = ()=>{
  if(!state.events.length){ toast('已经没记录了'); return; }
  if(!confirm('清掉本次 ' + state.events.length + ' 条圈数记录？（名单和人脸不动）')) return;
  state.events = [];
  resetTrack();                                   // 忘了这一步的话，刚清完的那 30 秒会不记圈
  if(lapRunning){ lapStartTs = Date.now(); lapStopTs = 0; }   // 识别中清空 = 从这一刻重新计时
  else { lapStartTs = 0; lapStopTs = 0; }
  save(); renderLapList(); renderRank(); renderFix(); tickClock();
  toast('已清空本次成绩', 'ok');
};
$('btnCsv').onclick = exportCsv;
$('btnBackup').onclick = ()=>{
  download('跑圈备份_' + stamp() + '.json', JSON.stringify(state));
  toast('备份已下载', 'ok');
};
$('btnRestore').onclick = ()=> $('fileRestore').click();
$('fileRestore').onchange = async (e)=>{
  const f = e.target.files[0];
  if(!f) return;
  try{
    const d = JSON.parse(await f.text());
    if(!d.students || !Array.isArray(d.students)) throw new Error('文件不对');
    if(!confirm('恢复会覆盖当前名单和成绩，继续？')) return;
    state = { students: d.students, events: d.events || [], cfg: Object.assign({ cooldown: 30, thr: 0.45, targetLaps: 0, lapClass: '', seenHelp: 1 }, d.cfg || {}) };
    save();
    shotMode = (state.cfg.shotMode === 'manual') ? 'manual' : 'auto';
    $('btnModeAuto').classList.toggle('on', shotMode === 'auto');
    $('btnModeManual').classList.toggle('on', shotMode === 'manual');
    $('cfgCool').value = state.cfg.cooldown;
    $('cfgThr').value = state.cfg.thr;
    $('lapTarget').value = state.cfg.targetLaps || 0;
    renderRoster(); renderEnroll(); renderLapList(); renderRank(); renderFix(); renderClassPicker();
    toast('已恢复 ' + state.students.length + ' 人', 'ok');
  }catch(err){ toast('恢复失败：' + err.message, 'err'); }
  e.target.value = '';
};
$('btnSaveCfg').onclick = ()=>{
  state.cfg.cooldown = Math.max(5, Number($('cfgCool').value) || 30);
  state.cfg.thr = Math.min(0.7, Math.max(0.3, Number($('cfgThr').value) || 0.45));
  $('cfgCool').value = state.cfg.cooldown;
  $('cfgThr').value = state.cfg.thr;
  save();
  toast('参数已保存', 'ok');
};

/* ================= 启动 ================= */
load();
$('cfgCool').value = state.cfg.cooldown;
$('cfgThr').value = state.cfg.thr;
shotMode = (state.cfg.shotMode === 'manual') ? 'manual' : 'auto';
$('btnModeAuto').classList.toggle('on', shotMode === 'auto');
$('btnModeManual').classList.toggle('on', shotMode === 'manual');
$('enBadge').textContent = shotMode === 'manual' ? '手动模式：点「开启相机」' : '相机未开';
$('lapTarget').value = state.cfg.targetLaps || 0;
$('ver').textContent = VER;
renderRoster();
renderEnroll();
renderLapList();
renderClassPicker();
renderFix();
tickClock();
setInterval(tickClock, 1000);
// 空闲时先把模型热起来
setTimeout(()=>{ loadModels(); }, 900);
// 第一次打开自动弹一次说明书
if(!state.cfg.seenHelp) setTimeout(()=>{ $('help').classList.add('on'); }, 700);

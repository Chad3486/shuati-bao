/* ========== 主应用：hash 路由 + 页面渲染 ========== */
const App = (() => {
  const VERSION = '1.13.0'; // 与 apk-src/app/build.gradle 的 versionName 保持一致（build-single.mjs 会按 tag 覆盖）
  let session = null; // 当前答题会话

  const $view = () => document.getElementById('view');
  const $topbar = () => document.getElementById('topbar');
  const $tabbar = () => document.getElementById('tabbar');

  /* ================= 路由 ================= */
  const routes = {
    '': pageHome, 'home': pageHome,
    'canon': pageCanon,
    'import': pageImport,
    'answers': pageAnswers,
    'bank': pageBankQuestions,
    'recycle': pageRecycle,
    'quiz-setup': pageQuizSetup,
    'quiz': pageQuiz,
    'quiz-sheet': pageQuizSheet,
    'quiz-result': pageQuizResult,
    'wrong': pageWrong,
    'star': pageStar,
    'wrong-setup': () => pageReviewSetup('wrong'),
    'star-setup': () => pageReviewSetup('star'),
    'search': pageSearch,
    'history': pageHistory,
    'stats': pageStats,
    'audit': pageAudit,
    'daily': pageDaily,
    'notes': pageNotes,
    'me': pageMe,
    'settings': pageSettings
  };

  function parseHash() {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, ...params] = h.split('/');
    return { path: path || 'home', params };
  }

  function navigate(hash) { location.hash = hash; }

  /* ---- 后台保活桥（第二期）：AI 长任务进行时拉起 Android 前台服务——
     锁屏后进程不被冻结/杀掉，通知栏实时进度，结束自动撤通知释放唤醒锁。
     仅 APK 内生效（AndroidBridge 注入时）；浏览器/单文件版全部静默 no-op。 ---- */
  const BG = {
    on() {
      try { return typeof AndroidBridge !== 'undefined' && AndroidBridge.isAvailable(); }
      catch (e) { return false; }
    },
    start(text) { if (BG.on()) try { AndroidBridge.keepAliveStart(text || '任务进行中'); } catch (e) {} },
    update(text) { if (BG.on()) try { AndroidBridge.keepAliveUpdate(text); } catch (e) {} },
    stop() { if (BG.on()) try { AndroidBridge.keepAliveStop(); } catch (e) {} }
  };

  /* ---- 全局任务中心（v1.7.1）：AI 长任务的"仪表盘" ----
     病根：进度只写在当前页局部 DOM 上，切个页就随视图销毁；流式只给"已生成 X 字"的字数。
     做法：面板直接挂在 body（不在 #view 内），换页/锁屏回来都常驻可见；
     进度条 + 耗时 + 实时流式输出（真实内容，非字数）一键展开；
     通知栏（BG）由这里统一 start/update/stop，各任务不再各管一套。 ---- */
  const TC = {
    wrap: null, t0: 0, tick: null, title: '',
    ensure() {
      if (this.wrap && document.body.contains(this.wrap)) return;
      const w = document.createElement('div');
      w.id = 'tc-panel';
      w.style.cssText = 'position:fixed;left:12px;right:12px;bottom:78px;z-index:97;display:none;pointer-events:none;';
      w.innerHTML =
        '<div style="pointer-events:auto;background:#202634;color:#e8eaf0;border-radius:12px;padding:10px 12px;box-shadow:0 6px 24px rgba(0,0,0,.35);font-size:13px;line-height:1.5;">' +
          '<div style="display:flex;align-items:center;gap:8px;min-width:0;">' +
            '<span data-tc-icon style="flex:none;">⏳</span>' +
            '<b data-tc-title style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></b>' +
            '<span data-tc-time style="flex:none;color:#8b93a7;font-variant-numeric:tabular-nums;">0:00</span>' +
            '<button data-tc-toggle style="flex:none;border:0;border-radius:6px;padding:2px 8px;background:#313a4d;color:#cfd6e4;font-size:12px;">输出</button>' +
          '</div>' +
          '<div style="height:4px;background:rgba(255,255,255,.14);border-radius:2px;margin:8px 0 6px;overflow:hidden;">' +
            '<div data-tc-bar style="height:100%;width:0;background:#4f8cff;transition:width .3s;"></div>' +
          '</div>' +
          '<div data-tc-note style="color:#aab2c5;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-height:1.2em;"></div>' +
          '<pre data-tc-out style="display:none;max-height:170px;overflow:auto;margin:8px 0 0;padding:8px;background:#161b26;border-radius:8px;white-space:pre-wrap;word-break:break-all;font-size:12px;color:#a8e0a8;"></pre>' +
        '</div>';
      document.body.appendChild(w);
      this.wrap = w;
      w.querySelector('[data-tc-toggle]').onclick = () => {
        const out = w.querySelector('[data-tc-out]');
        out.style.display = out.style.display === 'none' ? 'block' : 'none';
        if (out.style.display === 'block') out.scrollTop = out.scrollHeight;
      };
    },
    q(sel) { return this.wrap ? this.wrap.querySelector(sel) : null; },
    start(title) {
      this.ensure();
      this.title = title;
      const q = s => this.q(s);
      q('[data-tc-title]').textContent = title;
      q('[data-tc-icon]').textContent = '⏳';
      q('[data-tc-bar]').style.width = '0%';
      q('[data-tc-note]').textContent = '准备中…';
      q('[data-tc-out]').textContent = '';
      q('[data-tc-time]').textContent = '0:00';
      this.wrap.style.display = 'block';
      clearInterval(this.tick);
      this.t0 = Date.now();
      this.tick = setInterval(() => {
        const s = Math.round((Date.now() - this.t0) / 1000);
        const el = this.q('[data-tc-time]');
        if (el) el.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      }, 1000);
      BG.start(title); // 通知栏同步：任务开始即拉前台服务
    },
    set(done, total, note) {
      if (!this.wrap) return;
      if (total) this.q('[data-tc-bar]').style.width = Math.min(100, Math.round(done / total * 100)) + '%';
      if (note != null) this.q('[data-tc-note]').textContent = note;
      BG.update(`${this.title} · ${done}/${total}${note ? ' · ' + note : ''}`);
    },
    note(text) { if (this.wrap && text != null) this.q('[data-tc-note]').textContent = text; },
    /* 流式实时输出：显示真实内容（末尾 1500 字），用户上翻查看时不抢滚动条 */
    delta(acc) {
      if (!this.wrap) return;
      const out = this.q('[data-tc-out]');
      acc = acc || '';
      const tail = acc.length > 1500 ? '…' + acc.slice(-1500) : acc;
      const stick = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
      out.textContent = tail || '（等待模型输出…）';
      if (stick) out.scrollTop = out.scrollHeight;
      // v1.7.3：acc 为空 = 重试后清屏，此时不覆盖 note——保留「第 N/4 次重试 · 原因」提示
      if (acc) this.note(`流式生成中 · 已 ${acc.length} 字`);
    },
    finish(ok, summary) {
      if (!this.wrap) return;
      clearInterval(this.tick);
      this.q('[data-tc-icon]').textContent = ok ? '✓' : '⚠';
      this.q('[data-tc-note]').textContent = summary || '';
      this.q('[data-tc-bar]').style.width = '100%';
      BG.stop(); // 通知栏撤了；面板保留 8 秒让人看清结果再自动收起
      setTimeout(() => { if (this.wrap) this.wrap.style.display = 'none'; }, 8000);
    }
  };

  /* ---- 逐批入库器（v1.7.1）：每片范式文本一到手就解析入库，不等整份转完 ----
     「等了半天题库还是空的」的病根就是旧版全部转/识别完才统一入库，
     中途网络一抖、解析一挂，全白等。现在第 1 片转完题库列表马上就有题；
     片内解析不出的先攒着，收尾 flush() 时合并再试一次（跨片断题兜底）。 */
  function pieceSaver(name, source) {
    let bank = null, total = 0, noAns = 0, sections = [], loose = [];
    const insert = async r => {
      if (!bank) {
        bank = { id: DB.uid(), name, createdAt: Date.now(), count: 0, source, sections: null };
        await DB.bankAdd(bank);
      }
      r.questions.forEach(q => { delete q._srcLine; q.bankId = bank.id; });
      await DB.questionAddMany(r.questions);
      total += r.questions.length;
      noAns += r.questions.filter(q => !q.answer).length;
      if (r.sections && r.sections.length) sections.push(...r.sections);
      bank.count = total;
      bank.sections = sections.length ? sections : null;
      await DB.bankAdd(bank); // 覆盖写：题库列表的题数实时在涨
    };
    return {
      add: async piece => {
        if (!piece) return 0;
        let r = null;
        try { r = Canon.parse(piece); } catch (e) { r = null; }
        if (!r || !r.questions.length) { loose.push(piece); return 0; }
        await insert(r);
        return r.questions.length;
      },
      /* 收尾：没解析出题的片合并起来最后再试一次；返回这轮补入的题数 */
      flush: async () => {
        if (!loose.length) return 0;
        let r = null;
        try { r = Canon.parse(loose.join('\n\n')); } catch (e) { r = null; }
        loose = [];
        if (r && r.questions.length) { await insert(r); return r.questions.length; }
        return 0;
      },
      stats: () => ({ total, noAns })
    };
  }

  function render() {
    const { path, params } = parseHash();
    clearExamTimer();   // 离开答题页就停掉倒计时，避免计时器写已移除的 DOM
    clearQuizClock();   // 同理：练习计时器
    const page = routes[path] || pageHome;
    const tabs = ['home', 'quiz-setup', 'wrong', 'stats', 'me'];
    const active = tabs.includes(path) ? path
      : path.startsWith('quiz') ? 'quiz-setup'
      : path === 'star' || path === 'star-setup' || path === 'wrong-setup' ? 'wrong'
      : path === 'history' ? 'stats'
      : path === 'settings' ? 'me'
      : 'home';
    renderTabbar(active);
    page(params);
    window.scrollTo(0, 0);
  }

  /* ================= 通用 UI ================= */
  function topbar(title, back = null) {
    $topbar().innerHTML = `
      ${back ? `<button class="topbar-back" onclick="App.navigate('${back}')">‹</button>` : '<span class="topbar-spacer"></span>'}
      <span class="topbar-title">${title}</span>
      <span class="topbar-spacer"></span>`;
    $topbar().classList.toggle('has-back', !!back);
  }

  function renderTabbar(active) {
    const items = [
      ['home', '题库', 'M4 6h16M4 12h16M4 18h10'],
      ['quiz-setup', '练习', 'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4'],
      ['wrong', '复习', 'M12 8v4m0 4h.01M12 3l9 16H3l9-16z'],
      ['stats', '统计', 'M4 20V10m6 10V4m6 16v-7m4 7H2'],
      ['me', '我的', 'M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z']
    ];
    $tabbar().innerHTML = items.map(([id, label, d]) => {
      const on = id === active;
      return `<button class="tab ${on ? 'on' : ''}" onclick="App.navigate('#/${id}')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>
        <span>${label}</span></button>`;
    }).join('');
  }

  function toast(msg, ms = 2200) {
    let el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), ms);
  }

  /* ================= 自定义弹窗（v1.12.0：替换原生 confirm / prompt） =================
     原生 window.confirm 在 WebView 里会顶出「网址为 file:// 的网页显示：」这种系统白框，
     标题栏、圆角、深色模式全都不跟界面走，点起来很突兀。这里统一换成主题化的居中模态框：
       confirmDialog(msg, opts)        -> Promise<boolean>
       promptDialog(title, initial)    -> Promise<string | null>
     行为与原生保持一致：Esc / 点遮罩 = 取消，Enter = 确定；打开期间锁住页面滚动。 */
  function uiDialog(o) {
    return new Promise(resolve => {
      const hasInput = o.input !== undefined && o.input !== null;
      const mask = document.createElement('div');
      mask.className = 'dlg-mask';
      mask.innerHTML = `
        <div class="dlg" role="dialog" aria-modal="true">
          ${o.title ? '<div class="dlg-title"></div>' : ''}
          <div class="dlg-msg"></div>
          ${hasInput ? '<input class="dlg-input" type="text" autocomplete="off">' : ''}
          <div class="dlg-actions">
            <button type="button" class="dlg-btn" data-a="cancel"></button>
            <button type="button" class="dlg-btn ${o.danger ? 'danger' : 'primary'}" data-a="ok"></button>
          </div>
        </div>`;
      /* 文本一律走 textContent：题库名、题干里常有 < > &，不能当 HTML 解析 */
      const titleEl = mask.querySelector('.dlg-title');
      if (titleEl) titleEl.textContent = o.title;
      const msgEl = mask.querySelector('.dlg-msg');
      const msgText = String(o.message == null ? '' : o.message);
      msgText.split('\n').forEach((line, i) => {
        if (i) msgEl.appendChild(document.createElement('br'));
        msgEl.appendChild(document.createTextNode(line));
      });
      /* 长说明（费用预估、回收站提示）左对齐更好读，短句居中 */
      if (msgText.length > 36 || msgText.split('\n').length > 2) msgEl.classList.add('long');
      if (!o.message) msgEl.style.display = 'none';
      const inputEl = mask.querySelector('.dlg-input');
      if (inputEl) {
        inputEl.value = o.input;
        if (o.placeholder) inputEl.placeholder = o.placeholder;
        if (o.maxlength) inputEl.maxLength = o.maxlength;
      }
      mask.querySelector('[data-a="cancel"]').textContent = o.cancelText || '取消';
      mask.querySelector('[data-a="ok"]').textContent = o.confirmText || '确定';

      let done = false;
      const close = (val) => {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        mask.classList.add('out');
        setTimeout(() => mask.remove(), 160);
        resolve(val);
      };
      const ok = () => close(hasInput ? inputEl.value : true);
      const cancel = () => close(hasInput ? null : false);
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        else if (e.key === 'Enter') { e.preventDefault(); ok(); }
      }
      mask.querySelector('[data-a="ok"]').onclick = ok;
      mask.querySelector('[data-a="cancel"]').onclick = cancel;
      mask.onclick = e => { if (e.target === mask) cancel(); };
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(mask);
      /* 输入框直接聚焦（改名场景要打字）；确认类弹窗不抢焦点，避免手机上键盘乱弹 */
      if (inputEl) { try { inputEl.focus(); inputEl.select(); } catch (e) { /* 忽略 */ } }
    });
  }

  async function confirmDialog(msg, opts = {}) {
    return uiDialog({ title: '提示', message: msg, confirmText: '确定', cancelText: '取消', ...opts });
  }

  async function promptDialog(title, initial = '', opts = {}) {
    return uiDialog({ title, message: opts.message || '', input: initial, placeholder: opts.placeholder, maxlength: opts.maxlength, confirmText: opts.confirmText || '确定', cancelText: '取消' });
  }

  /* v1.8.16 兜底：旧进度被新练习顶掉前，自动存一条「练习（未完成）」进练习记录，永不真丢 */
  async function archivePartialSession(data) {
    try {
      const s = await QuizSession.restore(data);
      if (!s || !s.total) return;
      const rows = s.list.map(q => {
        const a = s.answered.get(q.id);
        if (a) return { qid: q.id, ua: a.userAnswer, status: a.correct ? 'ok' : 'bad' };
        const ua = s.examAnswers.has(q.id) ? s.examAnswers.get(q.id) : null;
        if (ua != null && String(ua).trim() && q.answer) return { qid: q.id, ua, status: QuizSession.judge(q, ua) ? 'ok' : 'bad' };
        return { qid: q.id, ua: ua || null, status: 'none' };
      });
      const answeredN = rows.filter(x => x.status !== 'none').length;
      if (!answeredN) return;
      const correctN = rows.filter(x => x.status === 'ok').length;
      const wrongN = rows.filter(x => x.status === 'bad').length;
      await historyPush({
        id: DB.uid(), at: s.startTime || Date.now(), partial: true, exam: !!s.exam,
        label: s.exam ? '考试（未交卷·自动保存）' : '练习（未完成·自动保存）',
        total: s.total, answered: answeredN, correct: correctN, wrong: wrongN,
        unanswered: s.total - answeredN,
        acc: s.exam ? Math.round(correctN / s.total * 100) : Math.round(correctN / answeredN * 100),
        timeUsed: Math.max(0, Math.round((Date.now() - (s.startTime || Date.now())) / 1000)),
        rows
      });
      toast('上一份未完成进度已自动存入练习记录');
    } catch (e) { /* 存档失败不拦新练习 */ }
  }

  /* v1.8.15 防误覆盖：还有没做完的练习时，开新练习前先确认一次，
     防止手滑开新练习把上次的答题进度顶掉（已交卷/没答过的不拦） */
  async function guardUnfinishedSession() {
    let data = null;
    try { data = await DB.metaGet('lastSession'); } catch (e) { return true; }
    if (!data || !Array.isArray(data.ids) || data.graded) return true;
    const answered = (data.answered || []).length + (data.examAnswers || []).length;
    if (!answered) return true;
    if (answered < data.ids.length) {
      const go = await confirmDialog(`上次有没做完的练习（已答 ${answered}/${data.ids.length} 题）。\n开始新练习会丢掉这份进度，确定继续？`, { title: '放弃上次进度？', confirmText: '继续开新练习' });
      if (!go) return false;
    }
    try { await archivePartialSession(data); } catch (e) { /* 静默 */ }
    return true;
  }

  /* v1.8.16 顺序偏好：练习设置页选过「随机/顺序」后记住，题库直开 / 章节直练也按它来。
     默认随机（乱序含选项）；设置页切换时写入 DB meta 'prefShuffle' */
  async function prefShuffle() {
    try {
      const v = await DB.metaGet('prefShuffle');
      return v === null || v === undefined ? true : !!v;
    } catch (e) { return true; }
  }
  async function savePrefShuffle(on) { try { await DB.metaSet('prefShuffle', !!on); } catch (e) { /* 静默 */ } }

  /* v1.8.37：弹层打开时锁住后面页面滚动。
     用户反馈「划选择列表时后面页面跟着滑、还容易误触」——Android WebView 没有滚动穿透隔离，
     弹层滚到底后会继续把页面滚走。这里：① 有弹层时把页面锁住（html.sheet-open 上 overflow:hidden）
     ② .pick-body / .sheet-panel 加 overscroll-behavior:contain，滚到底不再链式滚动。 */
  const sheetLock = { mask: false, inline: false };
  function applyPageLock() {
    try { document.documentElement.classList.toggle('sheet-open', sheetLock.mask || sheetLock.inline); } catch (e) {}
  }
  function setInlineLock(on) { sheetLock.inline = !!on; applyPageLock(); }
  function setupSheetScrollLock() {
    const sync = () => {
      sheetLock.mask = !!document.querySelector('.sheet-mask, .dlg-mask');
      applyPageLock();
    };
    try { new MutationObserver(sync).observe(document.body, { childList: true }); } catch (e) { /* 老内核忽略 */ }
    sync();
  }

  /* v1.8.34：记住「开始练习」页上次的选择（题库范围 / 章节 / 题型 / 模式 / 顺序 / 时长）。
     以前每次从首页进来都重置成「全部题库 + 全部章节 + 学习模式」，只想练固定几个库
     的用户每回都要重新勾一遍。状态存 meta 'prefQuizSetup'，进页面先还原，改了就存。 */
  const SETUP_TYPES = ['all', 'choice', 'fill'];
  const SETUP_ORDERS = ['order', 'shuffle'];
  const SETUP_MODES = ['learn', 'exam'];
  const SETUP_TIMES = ['auto', 'none', 'custom'];
  const SETUP_COUNT_MODES = ['20', '50', '100', 'all', 'custom'];
  async function setupPref() {
    let p = null;
    try { p = await DB.metaGet('prefQuizSetup'); } catch (e) { p = null; }
    p = p && typeof p === 'object' ? p : {};
    const mins = parseInt(p.minutes, 10);
    const count = parseInt(p.count, 10);
    return {
      banks: Array.isArray(p.banks) ? p.banks.filter(x => typeof x === 'string') : null,
      secs: Array.isArray(p.secs) ? p.secs.filter(x => typeof x === 'string') : null,
      type: SETUP_TYPES.includes(p.type) ? p.type : null,
      order: SETUP_ORDERS.includes(p.order) ? p.order : null,
      mode: SETUP_MODES.includes(p.mode) ? p.mode : 'learn',
      time: SETUP_TIMES.includes(p.time) ? p.time : 'auto',
      minutes: Number.isFinite(mins) && mins > 0 ? Math.min(600, mins) : 60,
      countMode: SETUP_COUNT_MODES.includes(String(p.countMode)) ? String(p.countMode) : '50',
      count: Number.isFinite(count) && count > 0 ? Math.min(9999, count) : 50
    };
  }
  async function saveSetupPref(patch) {
    try {
      const cur = await setupPref();
      const next = Object.assign({}, cur, patch);
      await DB.metaSet('prefQuizSetup', next);
    } catch (e) { /* 静默 */ }
  }

  /* ---- 文件小工具（浏览器 / APK 通用） ---- */
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const url = fr.result || '';
        const i = url.indexOf(',');
        resolve(i >= 0 ? url.slice(i + 1) : '');
      };
      fr.onerror = () => reject(fr.error || new Error('读取失败'));
      fr.readAsDataURL(blob);
    });
  }

  /* 保存二进制文件（Blob）：APK 走 JS 桥接写系统 Download 目录，浏览器走 <a download> */
  async function saveBlobFile(fileName, blob) {
    const bridge = typeof window !== 'undefined' && window.AndroidBridge;
    const isApk = bridge && typeof bridge.isAvailable === 'function' && bridge.isAvailable();
    if (isApk) {
      const b64 = await blobToBase64(blob);
      if (!b64) throw new Error('文件内容为空');
      const res = ('' + (bridge.saveFile(fileName, b64) || '')).trim();
      if (res.startsWith('OK:')) return { path: res.slice(3) };
      if (res.startsWith('NEED_PERMISSION:')) throw new Error(res.slice(16) + '（授予后再点一次）');
      throw new Error(res || '原生保存失败');
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(a.href);
    return { path: fileName };
  }

  /* 保存文本文件 */
  async function saveTextFile(fileName, text, mime = 'text/plain') {
    return saveBlobFile(fileName, new Blob([text], { type: mime + ';charset=utf-8' }));
  }

  /* 保存范式 .docx（Canon.buildDocx → Uint8Array） */
  async function saveDocxFile(fileName, text) {
    const bytes = Canon.buildDocx(text);
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    return saveBlobFile(fileName, blob);
  }

  /* 读任意题库文件为纯文本（.txt/.md 直读；DOCX 走提取器） */
  async function readAnyText(file) {
    const n = file.name.toLowerCase();
    if (/\.(txt|md|markdown|text)$/.test(n)) return await file.text();
    return await Extractor.extract(file);
  }

  /* ---- AI 功能通用：确认已配置 API Key（未配置则引导去设置页） ---- */
  async function ensureApiKey() {
    const cfg = await LLM.getConfig();
    if (cfg.apiKey) return true;
    toast('请先到「设置」配置 API Key');
    navigate('#/settings');
    return false;
  }

  /* ---- 文件 → 范式文本：本地抽文字（免费）→ 已是范式就直接用 → 否则 AI 只做排版 ----
     AI 只负责「重排格式」，答案一律从原卷照抄，不做题：产物丢给本地 Canon.parse 预览后导入 */
  async function aiCanonFromFiles(files, ui = {}) {
    const say = ui.onStatus || (() => {});
    const prog = ui.onProgress || (() => {});
    const texts = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      say(`提取文字 ${i + 1}/${files.length}：${f.name}（本地解析，不花 API）…`);
      const raw = await Extractor.extract(f, (p, t) => say(`提取 ${f.name}：${p}/${t} 页`));
      texts.push(Extractor.cleanText(raw));
    }
    const raw = texts.join('\n\n').trim();
    if (raw.replace(/\s/g, '').length < 50) throw new Error('没提取到文字（可能是图片型 / 扫描件文件，请改用含可复制文字的文档）');
    const local = Canon.convert(raw);
    if (local.passthrough) {
      say('✓ 这份文档已经是范式格式，直接使用（0 次 API 调用）');
      prog(1);
      return local.text;
    }
    /* v1.7.3：先走「AI 只出标注」快速通道（输出量零头，快 5~10 倍）；
       标注路线没走通再退回全量重排。两条路产物都是范式文本，交给下方预览页人工核对 */
    const liteRetry = (att, cool, why) => say(`第 ${att}/4 次重试 · ${why || '网络波动'}${cool > 0 ? `，冷却 ${cool}s` : ''}`);
    let text = '';
    try {
      text = await LLM.fileToCanonLite(raw, {
        onProgress: (done, total, note) => {
          prog(total ? done / total : 0);
          say(`AI 标注转换中：${note || ''} · AI 只出定位和答案，题干本地照抄`);
        },
        onRetry: liteRetry,
        onDelta: ui.onDelta || null
      });
      say('✓ 快速通道完成 · 请核对下方范式（题干为原文照抄）');
    } catch (e) {
      console.warn('标注快速通道失败，退回全量重排：', e);
    }
    if (!text) {
      text = await LLM.fileToCanon(raw,
        (done, total, note) => {
          prog(total ? done / total : 0);
          say(`AI 转换中：${note || ''} · 只做排版，答案从原卷照抄`);
        },
        liteRetry,
        ui.onDelta || null);
    }
    prog(1);
    return text;
  }

  /* 复制到剪贴板（APK WebView 可能没有 clipboard API，降级用临时 textarea） */
  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 降级 */ }
    try {
      const t = document.createElement('textarea');
      t.value = text;
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.appendChild(t);
      t.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(t);
      return ok;
    } catch (e) { return false; }
  }

  const typeLabel = { single: '单选', multi: '多选', judge: '判断', fill: '填空' };

  /* ---- 主题：auto 跟随系统 / light / dark，存 meta，class 驱动 ---- */
  async function applyTheme() {
    const t = (await DB.metaGet('theme')) || 'auto';
    const sysDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const dark = t === 'dark' || (t === 'auto' && sysDark);
    document.documentElement.classList.toggle('dark', dark);
    const mc = document.querySelector('meta[name="theme-color"]');
    if (mc) mc.setAttribute('content', dark ? '#12151d' : '#1652f0');
    return t;
  }

  /* ---- 断点续做：进度自动保存 ---- */
  let _saveTimer = null;
  function saveProgress() {
    if (!session || !session.list.length) return;
    clearTimeout(_saveTimer);
    _saveTimer = setTimeout(async () => {
      try {
        const s = session;
        if (!s) return;
        await DB.metaSet('lastSession', s.serialize());
        /* v1.8.33：每日一练整组都答完了、但用户没点「完成」就退出去 —— 也算做完，
           当场落记录 + 标今天已完成（否则回到每日一练页还是「开始」，用户会觉得没算数）。 */
        if (s._daily && !s._recorded && !s.exam && s.answered.size >= s.list.length) {
          await recordSession(s, true);
        }
      } catch (e) { /* 静默 */ }
    }, 400);
  }
  async function resumeLast() {
    const data = await DB.metaGet('lastSession');
    if (!data || !data.ids?.length) return false;
    session = await QuizSession.restore(data);
    if (!session.total) return false;
    navigate('#/quiz');
    return true;
  }

  /* ---- 考试倒计时 / 交卷 ---- */
  let examTimer = null;
  function clearExamTimer() { if (examTimer) { clearInterval(examTimer); examTimer = null; } }
  function fmtClock(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
  function tickExamTimer() {
    const el = document.getElementById('exam-timer');
    if (!el || !session || !session.inExam || !session.deadline) return;
    const left = session.deadline - Date.now();
    el.textContent = '⏱ ' + fmtClock(left);
    el.classList.toggle('warn', left <= 60000);
    if (left <= 0) submitExam(true);
  }
  function startExamTimer() {
    clearExamTimer();
    tickExamTimer();
    examTimer = setInterval(tickExamTimer, 1000);
  }

  /* ---- 练习计时（v1.13.1）：非考试模式的答题页显示「已用时 mm:ss」；
     考试有倒计时就显示倒计时。离开答题页由 render() 统一清掉。 ---- */
  let quizClock = null;
  function clearQuizClock() { if (quizClock) { clearInterval(quizClock); quizClock = null; } }
  function tickQuizClock() {
    const el = document.getElementById('quiz-clock');
    if (!el || !session) return;
    const used = Math.max(0, Math.round((Date.now() - session.startTime) / 1000));
    el.textContent = '⏱ ' + fmtClock(used * 1000);
  }
  function startQuizClock() {
    clearQuizClock();
    tickQuizClock();
    quizClock = setInterval(tickQuizClock, 1000);
  }
  /** 交卷：统一判分 → 出成绩单（auto=true 为时间到自动交卷） */
  function submitExam(auto) {
    if (!session) return navigate('#/quiz-setup');
    if (!session.inExam) return navigate('#/quiz-result');
    if (!auto) {
      const left = session.total - session.progress.done;
      const msg = left ? `还有 ${left} 题未作答（未答按错计）。` : '已全部作答。';
      confirmDialog(msg, { title: '确定交卷？', confirmText: '交卷' }).then(ok => { if (ok) doSubmitExam(false); });
      return;
    }
    doSubmitExam(true);
  }

  function doSubmitExam(auto) {
    /* 确认框开着的时候倒计时可能刚好到点自动交卷，再点「交卷」不能判第二次 */
    if (!session || session._examSubmitted) return;
    session._examSubmitted = true;
    clearExamTimer();
    const r = session.grade();
    DB.metaSet('lastSession', null);
    toast(auto ? '时间到，已自动交卷' : `已交卷 · ${r.acc} 分`);
    navigate('#/quiz-result');
  }

  /** 提交当前题库（答题卡页按钮）：考试模式=交卷判分；学习/背题模式=结束本次练习直接出成绩单 */
  function submitSession() {
    if (!session) return navigate('#/quiz-setup');
    if (session.inExam) return submitExam(false);
    const p = session.progress;
    const left = session.total - p.done;
    const msg = left
      ? `已答 ${p.done} 题，还有 ${left} 题未作答（未答不计入统计）。`
      : `已全部作答（${p.done} 题）。`;
    confirmDialog(msg, { title: '确定提交本次题库？', confirmText: '提交' }).then(ok => { if (ok) doSubmitSession(); });
  }

  function doSubmitSession() {
    if (!session || session._submitted) return;
    clearExamTimer();
    session._submitted = true; // 防止提交后返回答题页继续作答
    DB.metaSet('lastSession', null);
    toast(`已提交 · 已答 ${session.progress.done} 题`);
    navigate('#/quiz-result');
  }

  /* ================= 页面：题库首页 ================= */
  async function pageHome() {
    topbar('我的题库');
    const banks = await DB.bankList();
    const total = banks.reduce((s, b) => s + (b.count || 0), 0);
    const last = await DB.metaGet('lastSession');
    const recycle = await DB.recycleList();

    /* v1.13.1 性能：首页不再把「所有题库的所有题目」读进内存。
       一万多题时 getAll 会一次构造上万个对象（几 MB），手机上是明显的一卡；
       现在首帧只用题库元数据画，缺答案数改成逐库游标计数（内存 O(1)），
       每日一练卡直接用本地缓存的今日题单算，不碰题目表。 */
    const naCache = {};        // 题库 id → 缺答案数（算过的才写）
    let naQueue = [], naBusy = false;

    // 列表工具状态：题库多时不用一直往下翻（搜索 + 排序 + 折叠）
    let sortBy = 'recent', keyword = '', expanded = false;
    const LIMIT = 6;
    const secTotal = banks.reduce((s, b) => s + (b.sections || []).length, 0);

    $view().innerHTML = `
      <section class="hm-hero">
        <div class="hm-hero-main">
          <div class="hm-hero-label">题目总量</div>
          <div class="hm-hero-num">${total}<span>题</span></div>
          <div class="hm-hero-meta">${banks.length} 个题库${secTotal ? ` · ${secTotal} 章` : ''}</div>
        </div>
        ${last ? `
        <div class="hm-resume">
          <div class="hm-resume-info">上次做到 <b>${Math.min(last.index + 1, last.ids.length)}/${last.ids.length}</b> 题</div>
          <button class="hm-resume-link" onclick="App.clearProgress()">重来</button>
          <button class="hm-resume-btn" onclick="App.resumeLast()">继续</button>
        </div>` : ''}
      </section>
      <div id="daily-slot"></div>
      <div class="quick-card">
        <button class="quick-tile" onclick="App.navigate('#/star')">
          <span class="quick-ico" style="--c:#d97706">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>
          </span>
          <span class="quick-label">收藏夹</span>
        </button>
        <button class="quick-tile" onclick="App.navigate('#/canon')">
          <span class="quick-ico" style="--c:#7c3aed">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 11h6"/><path d="M9 15h4"/></svg>
          </span>
          <span class="quick-label">粘贴导入</span>
        </button>
        <button class="quick-tile" onclick="App.navigate('#/search')">
          <span class="quick-ico" style="--c:#0e9f6e">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
          </span>
          <span class="quick-label">搜题</span>
        </button>
        <button class="quick-tile" onclick="App.wrongRedo()">
          <span class="quick-ico" style="--c:#e05656">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/></svg>
          </span>
          <span class="quick-label">错题重做</span>
        </button>
      </div>
      <div class="bank-section-head"><b>题库列表</b><span>${banks.length} 个题库</span></div>
      ${banks.length > LIMIT ? `
      <div class="list-tools">
        <input id="bank-search" class="search-input" placeholder="搜索题库名称…" value="">
        <div class="chips" id="bank-sort">
          <button class="chip on" data-v="recent">最近导入</button>
          <button class="chip" data-v="name">按名称</button>
          <button class="chip" data-v="count">按题量</button>
        </div>
      </div>` : ''}
      <div class="bank-list" id="bank-list"></div>
      <button class="btn ghost big" id="bank-more" style="display:none"></button>`;

    const listEl = document.getElementById('bank-list');
    const moreBtn = document.getElementById('bank-more');
    const searchEl = document.getElementById('bank-search');
    const sortEl = document.getElementById('bank-sort');

    function matched() {
      const kw = keyword.trim().toLowerCase();
      let arr = banks.filter(b => !kw || String(b.name).toLowerCase().includes(kw));
      if (sortBy === 'name') arr = arr.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh'));
      else if (sortBy === 'count') arr = arr.slice().sort((a, b) => (b.count || 0) - (a.count || 0));
      else arr = arr.slice().sort((a, b) => b.createdAt - a.createdAt);
      // 冻结的题库永远沉到最后（其它排序在各自内部保持）
      return arr.slice().sort((a, b) => (a.frozen ? 1 : 0) - (b.frozen ? 1 : 0));
    }

    /* 题库头像：取名字首字 + 按名字哈希固定配色（同一个库每次进来颜色一样） */
    function avaOf(name) {
      const s = String(name == null ? '' : name).trim();
      let h = 0;
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
      return { ch: (s[0] || '题').toUpperCase(), c: h % 6 };
    }

    function cardHtml(b) {
      const na = naCache[b.id] || 0;
      const secs = (b.sections || []).length;
      const ava = avaOf(b.name);
      return `
        <div class="bank-card${b.frozen ? ' frozen' : ''}" data-bid="${b.id}">
          <div class="bank-main" onclick="App.startBank('${b.id}')">
            <span class="bank-ava c${ava.c}">${escapeHtml(ava.ch)}</span>
            <div class="bank-txt">
              <div class="bank-name">${escapeHtml(b.name)}${b.frozen ? '<span class="bank-tag">冻结</span>' : ''}</div>
              <div class="bank-meta">${b.count || 0} 题${secs ? ` · ${secs} 章` : ''} · ${fmtDate(b.createdAt)}${na ? ` · <b class="na-badge">${na} 题缺答案</b>` : ''}</div>
            </div>
          </div>
          ${b.count ? `<button class="bank-go" onclick="event.stopPropagation();App.navigate('#/bank/${b.id}')">选题</button>` : ''}
          <button class="bank-menu" aria-label="题库操作" onclick="event.stopPropagation();App.bankMenu('${b.id}')">
            <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>
          </button>
        </div>`;
    }

    function renderList() {
      const arr = matched();
      const show = expanded ? arr : arr.slice(0, LIMIT);
      listEl.innerHTML = arr.length
        ? show.map(cardHtml).join('') + (arr.length > LIMIT && !expanded
          ? `<div class="muted small center" style="margin-top:10px">已显示 ${show.length} / ${arr.length} 个题库</div>` : '')
        : (banks.length
          ? `<div class="empty" style="padding:30px 0">没有匹配的题库<br><span class="muted small">清空搜索框可看全部</span></div>`
          : `<div class="empty" style="padding:34px 0">还没有题库<br><span class="muted small">用上面的「粘贴导入」把题目导进来</span></div>`);
      if (!moreBtn) return;
      if (arr.length > LIMIT) {
        moreBtn.style.display = '';
        moreBtn.textContent = expanded ? '收起列表' : `展开全部 ${arr.length} 个题库`;
      } else moreBtn.style.display = 'none';
    }

    /* 缺答案数：只算「当前渲染出来的那几张卡」，一次一个库、算完让出主线程，
       既不会让首屏卡住，也不会为了 13 个题库把整张题目表读进内存。 */
    const idle = (fn) => (window.requestIdleCallback
      ? window.requestIdleCallback(fn, { timeout: 400 })
      : setTimeout(fn, 32));
    function paintNa(el, bid) {
      const n = naCache[bid];
      if (!n || !el.isConnected) return;
      const metaEl = el.querySelector('.bank-meta');
      if (metaEl && !metaEl.querySelector('.na-badge')) {
        const tag = document.createElement('b');
        tag.className = 'na-badge';
        tag.textContent = `${n} 题缺答案`;
        metaEl.appendChild(tag);
      }
    }
    async function runNa() {
      if (naBusy) return;
      naBusy = true;
      while (naQueue.length) {
        if (!listEl.isConnected) { naBusy = false; return; }
        const bid = naQueue.shift();
        if (naCache[bid] != null) continue;
        try { naCache[bid] = await DB.noAnswerCount(bid); } catch (e) { naCache[bid] = 0; }
        const el = listEl.querySelector(`.bank-card[data-bid="${bid}"]`);
        if (el) paintNa(el, bid);
        await new Promise(r => idle(r));   // 每个库之间让一帧，滚动不掉帧
      }
      naBusy = false;
    }
    function scheduleNa() {
      listEl.querySelectorAll('.bank-card[data-bid]').forEach(el => {
        const bid = el.dataset.bid;
        if (naCache[bid] != null) paintNa(el, bid);
        else if (!naQueue.includes(bid)) naQueue.push(bid);
      });
      runNa();
    }

    let searchTimer = 0;
    if (searchEl) searchEl.oninput = () => {
      keyword = searchEl.value; expanded = false;
      clearTimeout(searchTimer);          // 防抖：连打时不要每敲一个字就重建整个列表
      searchTimer = setTimeout(renderList, 120);
    };
    if (sortEl) sortEl.onclick = (e) => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      sortEl.querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      sortBy = b.dataset.v;
      renderList();
    };
    if (moreBtn) moreBtn.onclick = () => { expanded = !expanded; renderList(); };
    renderList();
    scheduleNa();

    /* ---- 首帧之后再补两张卡（都不读题目表） ---- */
    setTimeout(async () => {
      const view0 = $view();
      const alive = () => view0 && view0.isConnected && !!view0.querySelector('.hm-hero');
      if (!alive()) return;
      try {
        /* 每日一练：今日题单本来就缓存在 meta.dailyBanks 里，
           这里只用「缓存 + 每库配比」判断谁还没练，不再为了算一遍计划去读题目。 */
        const today = todayKey();
        const saved = (await DB.metaGet('dailyBanks')) || {};
        const cfgAll = await dailyCfg();
        const rows = [];
        for (const b of banks) {
          if (b.frozen) continue;
          const cfgB = (b.id && cfgAll.perBank[b.id]) || {};
          const size = Math.max(1, Math.min(60, parseInt(cfgB.size, 10) || parseInt(cfgAll.size, 10) || 8));
          const quota = normQuota(cfgB.quota || cfgAll.quota);
          const secs = Array.isArray(cfgB.secs) && cfgB.secs.length ? cfgB.secs.map(Number) : null;
          const sig = `${size}|${quota.wrong}-${quota.fresh}-${quota.review}|${(secs || []).join(',')}`;
          const s0 = saved[b.id];
          const fresh = !s0 || s0.date !== today || s0.sig !== sig;   // 今天还没生成题单
          rows.push({ bank: b, size, done: !fresh && !!s0.done });
        }
        if (!rows.length || !alive()) return;
        const pending = rows.filter(r => !r.done);
        const d = { total: rows.length, pending: pending.length, done: rows.length - pending.length, size: (pending[0] || rows[0]).size || 8 };

        /* 连续天数只看「第一个待练题库」：只取该库题目 id（key cursor，不解码题干），
           一万题的库里这一步也只是几百 KB 字符串。 */
        let streakDays = 0;
        const focus = pending[0] || rows[0];
        if (focus) {
          try {
            const hist = await historyList();
            const ids = new Set(await DB.idsByBank(focus.bank.id));
            const qid2bank = { get: (qid) => (ids.has(qid) ? focus.bank.id : undefined) };
            streakDays = bankStreak(hist, qid2bank, focus.bank.id, today).days || 0;
          } catch (e) { console.error('[daily] streak', e); }
        }
        if (!alive()) return;
        const slot = view0.querySelector('#daily-slot');
        if (!slot) return;
        slot.innerHTML = `
      <div class="daily-card" onclick="App.navigate('#/daily')">
        <span class="daily-ico">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="16" rx="3"/><path d="M8 2.5v4M16 2.5v4M3.5 9.5h17"/><path d="M8.5 14l2.2 2.2 4.3-4.4"/></svg>
        </span>
        <div class="daily-body">
          <div class="daily-top"><span class="daily-eyebrow">每日一练 · 按题库</span><span class="daily-streak">连续 ${streakDays} 天</span></div>
          <div class="daily-title">${d.pending ? '还有 ' + d.pending + ' 个题库没练' : '今天全部练完 ✓'}</div>
          <div class="daily-sub">${d.pending
            ? `每库 ${d.size} 题 · 已完成 ${d.done}/${d.total}`
            : `完成 ${d.total} 个题库 · 点开可再来一组`}</div>
        </div>
        <span class="daily-btn">${d.pending ? '开始' : '看小结'}</span>
        <div class="daily-bar"><i style="width:${Math.round(d.done / d.total * 100)}%"></i></div>
      </div>`;
      } catch (e) {
        console.error('[home] 后台补数据失败', e);
      }
    }, 0);
  }

  async function startBank(id) {
    if (!await guardUnfinishedSession()) return;
    session = await QuizBuilder.fromBanks([id], { filterType: 'answered', shuffle: await prefShuffle() });
    if (!session.total) {
      const b = await DB.bankGet(id);
      if (b && (b.count || 0) > 0) return toast(`${b.count} 题均缺答案，请先「补答案」`);
      return toast('该题库暂无题目');
    }
    navigate('#/quiz');
  }

  async function delBank(id) {
    const b = await DB.bankGet(id);
    if (!b) return toast('题库不存在');
    const ok = await confirmDialog(`题库「${b.name}」及其全部 ${b.count || 0} 道题目都会被删除，删除后无法恢复。`, { title: '删除题库？', confirmText: '删除', danger: true });
    if (!ok) return;
    await DB.bankDelete(id);
    render();
    toast('已删除');
  }

  async function renameBank(id) {
    const b = await DB.bankGet(id);
    if (!b) return;
    const name = await promptDialog('修改题库名称', b.name, { maxlength: 40, confirmText: '保存' });
    if (name === null) return;
    const n = name.trim().slice(0, 40);
    if (!n) return toast('名称不能为空');
    await DB.bankRename(id, n);
    render();
    toast('已改名');
  }

  /** 冻结 / 解冻题库：冻结 = 不参与每日一练、首页列表沉到最后（题库多时先「收起来」） */
  async function toggleFreeze(id) {
    const b = await DB.bankGet(id);
    if (!b) return toast('题库不存在');
    b.frozen = !b.frozen;
    await DB.bankAdd(b);
    render();
    toast(b.frozen ? '已冻结：不再出现在每日一练里' : '已解冻');
  }

  /* 题库操作菜单（首页卡片右侧 ⋯）：把原来挤在一行的 4 个文字按钮收进底部弹层 */
  async function bankMenu(id) {
    const b = await DB.bankGet(id);
    if (!b) return toast('题库不存在');
    const na = await DB.noAnswerCount(id);   // 游标计数，不把整库题目读进内存
    const secs = (b.sections || []).length;
    const count = b.count || 0;
    const mask = document.createElement('div');
    mask.className = 'sheet-mask';
    mask.innerHTML = `
      <div class="sheet-panel">
        <div class="sheet-head">
          <b>${escapeHtml(b.name)}</b>
          <button class="sheet-close" id="bm-close">×</button>
        </div>
        <div class="sheet-sub">${count} 题${secs ? ` · ${secs} 章` : ''}${na ? ` · <b style="color:var(--bad)">${na} 题缺答案</b>` : ''}</div>
        <button class="menu-row" data-a="answers"><span>${na ? `🩹 补答案 <b class="menu-num">${na}</b>` : '✅ 答案校验'}</span><i>›</i></button>
        <button class="menu-row" data-a="audit"><span>🩺 题库体检</span><i>›</i></button>
        <button class="menu-row" data-a="daily"><span>📅 今日一练</span><i>›</i></button>
        <button class="menu-row" data-a="freeze"><span>${b.frozen ? '☀️ 解冻题库' : '❄️ 冻结题库'}</span><i>›</i></button>
        <button class="menu-row" data-a="rename"><span>✏️ 改名</span><i>›</i></button>
        <button class="menu-row danger" data-a="del"><span>🗑 删除题库</span><i>›</i></button>
      </div>`;
    const close = () => mask.remove();
    mask.onclick = e => { if (e.target === mask) close(); };
    mask.querySelector('#bm-close').onclick = close;
    mask.querySelectorAll('.menu-row').forEach(btn => {
      btn.onclick = () => {
        const a = btn.dataset.a;
        close();
        if (a === 'pick') navigate('#/bank/' + id);
        else if (a === 'answers') navigate('#/answers/' + id);
        else if (a === 'audit') openAudit(id);
        else if (a === 'daily') dailyBank(id);
        else if (a === 'freeze') toggleFreeze(id);
        else if (a === 'rename') renameBank(id);
        else if (a === 'del') delBank(id);
      };
    });
    document.body.appendChild(mask);
  }

  /* ================= 页面：范式导入（零对齐 · 一题一块答案随题） ================= */
  let canonParsed = null;   // 最近一次「解析预览」的结果（文本框一改就失效）

  function pageCanon() {
    topbar('范式导入', '#/home');
    $view().innerHTML = `
      <div class="card">
        <div class="card-title">导入题目</div>
        <p class="muted small">一题一块、答案写在题里（<b>答案：B</b>），导入时不需要答案对齐。选 Word 会本地提取并按规则排好；排得不对就点「✨ AI 整理格式」。</p>
        <div class="btn-row">
          <button class="btn ghost" id="canon-ai-conv">📄 选择 Word / 文本文件</button>
          <button class="btn primary" id="canon-tidy">✨ AI 整理格式</button>
        </div>
        <input type="file" id="canon-ai-file" multiple accept=".docx,.doc,.txt,.md" style="display:none">
        <textarea id="canon-text" class="canon-area" style="margin-top:10px" placeholder="把题目文字粘到这里…&#10;&#10;【单选】1. 电力二极管属于（ ）器件。&#10;A. 不可控器件&#10;B. 半控器件&#10;答案：B"></textarea>
        <div class="chips" style="margin-top:8px">
          <button class="chip" id="canon-drop-material">剔除材料题</button>
          <button class="chip" id="canon-img">🖼 插入图片</button>
        </div>
        <input type="file" id="canon-img-file" accept="image/*" multiple style="display:none">
        <div class="muted small" id="canon-img-status"></div>
        <div class="muted small" id="canon-tidy-status"></div>
        <div class="muted small" id="canon-file-status"></div>
        <button class="btn primary big" id="canon-check" style="margin-top:10px">解析预览</button>
        <div class="canon-links">
          <a id="canon-docx">导出 Word</a>
          <a id="canon-clear">清空</a>
        </div>
        <div class="muted small" id="canon-count"></div>
        <div class="muted small" id="canon-docx-status"></div>
      </div>

      <div class="card" id="canon-report" style="display:none">
        <div class="card-title">解析结果</div>
        <div id="canon-report-body"></div>
      </div>

      <div class="card">
        <div class="card-title">导入到题库</div>
        <label class="field"><span>题库名称（留空自动命名）</span>
          <input id="canon-name" placeholder="例如：电力电子技术 期末题库">
        </label>
        <button class="btn primary big" id="canon-import">导入题库</button>
        <div class="muted small" id="canon-import-status"></div>
      </div>`;

    const ta = document.getElementById('canon-text');
    const fileStatus = document.getElementById('canon-file-status');
    const countEl = document.getElementById('canon-count');
    const reportCard = document.getElementById('canon-report');
    const reportBody = document.getElementById('canon-report-body');
    const importStatus = document.getElementById('canon-import-status');

    // 文本框一改，上次的解析结果就失效（防止导入了旧内容）
    const invalidate = () => {
      canonParsed = null;
      reportCard.style.display = 'none';
      const n = ta.value.replace(/\s/g, '').length;
      countEl.textContent = n ? `当前文本 ${ta.value.length} 字符` : '';
    };
    ta.addEventListener('input', invalidate);

    document.getElementById('canon-clear').onclick = () => {
      ta.value = '';
      invalidate();
      fileStatus.textContent = '';
      importStatus.textContent = '';
      docxStatus.textContent = '';
      imgMap = {};
      DB.metaSet('canonImgs', {});
      if (imgStatus) imgStatus.textContent = '';
    };

    /* ---- ✨ AI 整理格式：把文本框里的文字交给 AI 重排成范式（只改排版，答案照抄原卷） ---- */
    const tidyStatus = document.getElementById('canon-tidy-status');
    const dropMatBtn = document.getElementById('canon-drop-material');
    const DROP_MAT_RULE = `7. 材料题整组剔除：遇到「资料分析 / 阅读理解 / 篇章阅读 / 案例分析 / 共用一段材料下的① ② ③ 小题」这类必须先读一大段材料才能作答的题，整组都不要输出（题干里有「根据上述资料」「阅读以下材料」「材料一」「（一）」「回答X~Y题」的都算）。其它题照常输出。`;
    let dropMat = true;   // 默认开：这类题本来就不方便做
    const paintDropMat = () => dropMatBtn.classList.toggle('on', !!dropMat);
    paintDropMat();
    (async () => {
      const v = await DB.metaGet('aiDropMaterial');
      if (v === null || v === undefined) return;
      dropMat = !!v;
      paintDropMat();
    })();
    dropMatBtn.onclick = async () => {
      dropMat = !dropMat;
      await DB.metaSet('aiDropMaterial', dropMat);
      paintDropMat();
      toast(dropMat ? '已开启：材料题会被剔除' : '已关闭：材料题也会保留');
    };

    /* ---- 🖼 插入图片（v1.13.1）----
       点按钮选图 → 本地压到长边 1100px 的 JPEG（手机相册原图几 MB，压完 100KB 上下）→
       在光标处插入「【图N】」占位符，图片本体临时存在 meta.canonImgs；
       点「导入题库」时把用到的占位符连同图片一起塞进题目对象，答题/复习/详情都能看到图。 */
    const imgStatus = document.getElementById('canon-img-status');
    const imgInput = document.getElementById('canon-img-file');
    let imgMap = {};
    const imgReady = DB.metaGet('canonImgs').then(v => { imgMap = (v && typeof v === 'object') ? v : {}; paintImg(); });
    function imgBytes() { let n = 0; for (const k in imgMap) n += String(imgMap[k] || '').length; return n; }
    function paintImg() {
      const n = Object.keys(imgMap).length;
      imgStatus.textContent = n
        ? ('已插入 ' + n + ' 张图（约 ' + Math.round(imgBytes() / 1024) + ' KB），导入时会跟着题目一起存进题库')
        : '';
    }
    async function shrinkImage(file) {
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = () => rej(new Error('图片打不开'));
          i.src = url;
        });
        const maxSide = 1100;
        const w0 = img.naturalWidth || 1, h0 = img.naturalHeight || 1;
        const scale = Math.min(1, maxSide / Math.max(w0, h0));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w0 * scale));
        cv.height = Math.max(1, Math.round(h0 * scale));
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, cv.width, cv.height);
        ctx.drawImage(img, 0, 0, cv.width, cv.height);
        let out = cv.toDataURL('image/jpeg', 0.9);
        if (out.length > 260 * 1024) out = cv.toDataURL('image/jpeg', 0.65);
        return out;
      } finally { URL.revokeObjectURL(url); }
    }
    function insertAtCursor(txt) {
      const st = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
      const en = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : st;
      const pre = ta.value.slice(0, st), post = ta.value.slice(en);
      const before = (pre && pre.charAt(pre.length - 1) !== '\n') ? '\n' : '';
      const after = (post && post.charAt(0) !== '\n') ? '\n' : '';
      ta.value = pre + before + txt + after + post;
      const pos = (pre + before + txt).length;
      ta.focus();
      ta.setSelectionRange(pos, pos);
      invalidate();
    }
    document.getElementById('canon-img').onclick = () => imgInput.click();
    imgInput.onchange = async () => {
      const files = [...imgInput.files];
      imgInput.value = '';
      if (!files.length) return;
      await imgReady;
      imgStatus.textContent = '正在压缩图片…';
      let added = 0, failed = 0;
      for (const f of files) {
        try {
          const data = await shrinkImage(f);
          let n = Object.keys(imgMap).length;
          let token = '';
          do { n++; token = '【图' + n + '】'; } while (imgMap[token]);
          imgMap[token] = data;
          insertAtCursor(token);
          added++;
        } catch (e) { failed++; }
      }
      await DB.metaSet('canonImgs', imgMap);
      paintImg();
      if (added) toast(added + ' 张图片已插入，导入时跟着题目一起存');
      if (failed) toast(failed + ' 张没读出来，换成 JPG / PNG 再试');
    };

    /* 把题目里出现的占位符对应的图片打包（只存真正用到的，避免垃圾数据） */
    function pickImgs(q) {
      const all = [q.stem || '', q.explanation || ''].concat(Object.values(q.options || {})).join('\n');
      const out = {};
      for (const k in imgMap) if (all.indexOf(k) >= 0) out[k] = imgMap[k];
      return Object.keys(out).length ? out : null;
    }

    document.getElementById('canon-tidy').onclick = async () => {
      const raw = ta.value.trim();
      if (raw.length < 20) { tidyStatus.textContent = '⚠ 先把要整理的题目文字贴进上面文本框'; toast('先贴入题目文字'); return; }
      const cfg = await LLM.getConfig();
      if (!cfg.apiKey) {
        tidyStatus.textContent = '⚠ 还没配置 AI 接口：到「我的 → 设置」填 Base URL 和 API Key，再回来点这个按钮';
        toast('先到「设置」配置 API Key');
        return;
      }
      const btn = document.getElementById('canon-tidy');
      btn.disabled = true;
      const orig = ta.value;
      try {
        // 按空行切成 ~3000 字一片，片内原样交给 AI（不先本地清洗，否则题号会被并掉）
        const CH = 3000;
        const paras = raw.split(/\n{2,}/);
        const chunks = [];
        let buf = [];
        let size = 0;
        for (const p0 of paras) {
          buf.push(p0); size += p0.length + 1;
          if (size >= CH) { chunks.push(buf.join('\n\n')); buf = []; size = 0; }
        }
        if (buf.length) chunks.push(buf.join('\n\n'));
        const TIDY_PROMPT = `你是题库排版助手。用户贴进来的是从试卷/考试系统导出的题目文字，排版被压坏了：
题号、选项、答案、解析可能黏在一起，题号可能是「第1题（0.5分）」也可能是「1.」。
请把内容重排成「范式」格式后输出，除此之外什么都不要做。

范式格式（每题一块）：
【单选】1. 题干原文
A. 选项原文
B. 选项原文
答案：B
解析：解析原文

要求：
1. 题干、选项、解析一律照抄原文，一个字都不要改写、不要补全、不要翻译。
2. 题号从 1 开始连续编号；原卷的「第N题（0.5分）」只当题号，不要写进题干。
3. 答案只从原文里抄：遇到「【您的答案：C　正确答案：A】」时，只用「正确答案」的字母（这里取 A），绝不能把「您的答案」当成正确答案。
4. 判断题答案写成「答案：对」或「答案：错」；多选题答案连写（如 答案：ABD）。
5. 原文没有答案就留空，不要自己推理；拿不准的题宁可不写答案。
6. 原文里形如「【图N】」的是图片占位符（用户插入的图），必须原样保留在它所在的题目里：不要删除、不要改编号、不要挪到别的题。
7. 只输出范式文本，不要解释、不要代码块、不要序号说明。
${dropMat ? DROP_MAT_RULE : ''}`;

        const parts = [];
        for (let i = 0; i < chunks.length; i++) {
          tidyStatus.textContent = `AI 整理中… ${i + 1}/${chunks.length}`;
          const out = await LLM.chat([
            { role: 'system', content: TIDY_PROMPT },
            { role: 'user', content: chunks[i] }
          ], {
            onRetry: (att, cool, why) => { tidyStatus.textContent = `第 ${att}/4 次重试 · ${why || '网络波动'}`; },
            onDelta: acc => { tidyStatus.textContent = `AI 整理中… ${i + 1}/${chunks.length}（已生成 ${acc.length} 字）`; }
          });
          const t = String(out || '').trim();
          if (t) parts.push(t);
        }
        if (!parts.length) throw new Error('AI 没有返回内容');
        ta.value = parts.join('\n\n');
        invalidate();
        const r = runCheck();
        const st = r ? r.stats : null;
        if (!st || !st.total) {
          ta.value = orig;
          throw new Error('AI 整理后没解析出题目，已还原原文（可改用本地转换或手动整理）');
        }
        tidyStatus.textContent = `✓ AI 整理完成：${st.total} 题 · 有答案 ${st.answered} · 缺答案 ${st.missing}。核对无误后点下面「导入题库」`;
        toast(`已整理成范式：${st.total} 题`);
      } catch (e) {
        tidyStatus.textContent = '⚠ ' + String(e.message || e).slice(0, 140);
      } finally {
        btn.disabled = false;
      }
    };

    document.getElementById('canon-check').onclick = () => runCheck();

    /* ---- 解析预览 ---- */
    function runCheck() {
      const text = ta.value;
      if (text.replace(/\s/g, '').length < 5) { toast('请先贴入范式文本'); return null; }
      const r = Canon.parse(text);
      canonParsed = r;
      const s = r.stats;
      const typeStr = Object.keys(s.byType).filter(k => s.byType[k])
        .map(k => `${Canon.TYPE_LABEL[k]} ${s.byType[k]}`).join(' · ');
      reportCard.style.display = '';
      reportBody.innerHTML = `
        <div class="canon-stats">
          <div class="canon-stat"><b>${s.total}</b><span>题目</span></div>
          <div class="canon-stat"><b style="color:var(--ok)">${s.answered}</b><span>有答案</span></div>
          <div class="canon-stat"><b style="color:${s.explained ? 'var(--ok)' : 'var(--muted, #888)'}">${s.explained || 0}</b><span>带解析</span></div>
          <div class="canon-stat"><b style="color:${s.missing ? 'var(--bad)' : 'var(--ok)'}">${s.missing}</b><span>缺答案</span></div>
          <div class="canon-stat"><b style="color:${s.errors ? 'var(--bad)' : 'var(--ok)'}">${s.errors}</b><span>格式错误</span></div>
        </div>
        <div class="muted small">${typeStr || '—'}${s.sections ? ` · ${s.sections} 个章节` : ''}</div>
        ${s.missing ? '<div class="muted small">缺答案的题也能导入；导入后在题库「补答案」页上传答案文件、AI 照抄对位，或让 AI 直接解答。</div>' : ''}
        ${r.errors.length ? `<div class="canon-issues">
          <div class="canon-issue-title bad">⚠ ${r.errors.length} 处格式错误（这些题不会被导入）</div>
          ${r.errors.slice(0, 30).map(e => `<div class="canon-issue"><span class="ln">第${e.line}行</span>${escapeHtml(e.msg)}</div>`).join('')}
          ${r.errors.length > 30 ? '<div class="muted small">…仅显示前 30 条</div>' : ''}
        </div>` : ''}
        ${r.warns.length ? `<div class="canon-issues">
          <div class="canon-issue-title">提示 ${r.warns.length} 处（不影响导入）</div>
          ${r.warns.slice(0, 20).map(e => `<div class="canon-issue"><span class="ln">第${e.line}行</span>${escapeHtml(e.msg)}</div>`).join('')}
          ${r.warns.length > 20 ? '<div class="muted small">…仅显示前 20 条</div>' : ''}
        </div>` : ''}`;

      return r;
    }

    /* ---- 选择文件：本地提取文字 + 本地按规则排成范式，填进文本框 ----
       排得不好再点「✨ AI 整理格式」（只做排版，答案照抄原卷） ---- */
    const aiFileInput = document.getElementById('canon-ai-file');
    const aiConvBtn = document.getElementById('canon-ai-conv');
    aiConvBtn.onclick = () => aiFileInput.click();
    aiFileInput.onchange = async () => {
      const files = [...aiFileInput.files];
      aiFileInput.value = '';
      if (!files.length) return;
      aiConvBtn.disabled = true;
      fileStatus.textContent = '正在提取文字…';
      try {
        let all = '';
        for (const f of files) {
          const r = await Extractor.extractFull(f);
          if (r && r.text) all += (all ? '\n\n' : '') + r.text;
        }
        if (!all.trim()) throw new Error('文件里没读到文字（可能是图片型文档）：请到「导入题库」页用 AI 视觉识别');
        const res = Canon.convert(all);
        ta.value = res.text;
        invalidate();
        const st = res.stats;
        fileStatus.textContent = `✓ 已提取并本地排成范式：${st.total} 题 · 答案 ${st.answered} · 缺答案 ${st.missing}`
          + `。排得不对就点「✨ AI 整理格式」，没问题直接「解析预览」`;
      } catch (e) {
        fileStatus.textContent = '⚠ ' + String(e.message || e).slice(0, 140);
      } finally {
        aiConvBtn.disabled = false;
      }
    };

    document.getElementById('canon-import').onclick = async () => {
      await imgReady;
      const r = canonParsed || runCheck();
      if (!r) return;
      if (!r.stats.total) {
        importStatus.textContent = '⚠ 没有解析到任何题目，请对照「格式说明」检查（题目要有题干行，选择题要有 A./B. 选项行）';
        return;
      }
      if (!await confirmDialog(`共 ${r.stats.total} 题。${r.stats.missing ? `\n其中 ${r.stats.missing} 题缺答案，导入后可在题库列表「补答案」。` : ''}`, { title: '导入到新题库？', confirmText: '导入' })) return;
      const name = (document.getElementById('canon-name').value.trim()
        || `范式导入 ${new Date().toLocaleDateString()}`).slice(0, 40);
      const bank = {
        id: DB.uid(),
        name,
        createdAt: Date.now(),
        count: r.questions.length,
        source: '范式导入',
        sections: r.sections && r.sections.length ? r.sections : null
      };
      const qs = r.questions.map(q => {
        const o = { ...q, id: DB.uid(), bankId: bank.id };
        delete o._srcLine;
        const imgs = pickImgs(q);
        if (imgs) o.images = imgs; else delete o.images;
        return o;
      });
      await DB.questionAddMany(qs);
      await DB.bankAdd(bank);
      const noAns = qs.filter(q => !q.answer).length;
      importStatus.textContent = `✓ 已导入「${name}」共 ${qs.length} 题${noAns ? `（${noAns} 题缺答案）` : ''}，可在题库页点「🩺 体检」查一遍`;
      toast(`已导入 ${qs.length} 题`);
      navigate('#/home');
    };
  }

  /* ================= 页面：导入 ================= */
  let lastPickedFiles = [];   // 「导入文件」页最近一次选中的文件（供「改用 AI 转范式」复用）

  function pageImport() {
    topbar('导入题库', '#/home');
    $view().innerHTML = `
      <div class="card">
        <div class="card-title">选择文件</div>
        <p class="muted">支持多选 DOCX（Word）/ TXT / MD / <b>图片（JPG/PNG）</b>。选完文件后一条路走完，答案、解析原样带走，不用再手动补。图片和图片型 Word 由 AI 视觉模型识别。</p>
        <label class="field" style="margin-top:6px"><span>解析引擎</span>
          <div class="seg" id="seg-engine">
            <button data-v="auto" class="on">自动</button>
            <button data-v="local">本地正则（免AI）</button>
            <button data-v="ai">仅 AI</button>
          </div>
        </label>
        <div class="muted small" id="engine-hint"></div>
        <label class="field" style="margin-top:10px"><span>自定义切题正则（高级 · 可留空）</span>
          <input type="text" id="custom-re" placeholder="行首匹配；第一个括号捕获题号，如 ^第\s*(\d+)\s*题">
        </label>
        <div class="muted small" id="custom-re-hint">留空 = 内置规则（1. 2.、(1) (2)）。设置后「本地正则」引擎只按这个行首模式切题（对文字版 DOCX/TXT/MD 生效），保存后重新导入生效。</div>
        <button class="btn primary big" style="margin-top:10px" id="pick-btn">选择文件</button>
        <input type="file" id="file-input" multiple accept=".docx,.doc,.txt,.md,.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" style="display:none">
        <div id="file-list" class="file-list"></div>
      </div>
      <div class="card" id="parse-card" style="display:none">
        <div class="card-title">解析</div>
        <div class="muted" id="parse-status"></div>
        <div class="progress"><div class="progress-bar" id="parse-bar"></div></div>
        <div id="parse-result"></div>
      </div>`;

    const input = document.getElementById('file-input');
    document.getElementById('pick-btn').onclick = () => input.click();
    input.onchange = () => { lastPickedFiles = [...input.files]; handleFiles(lastPickedFiles); };

    /* 解析引擎选择：本地正则 = 老桌面版的秒级正则引擎，零 API、免费；持久化保存 */
    const HINTS = {
      auto: '自动 = 配了 Key 走 AI 转范式（乱排版更稳），没配 Key 走本地正则（秒级、零费用）',
      local: '本地正则：不用 API Key、不花钱、毫秒级；排版乱的文档可能切不准，建议导入后抽查',
      ai: '仅 AI：每次导入都走 AI 转范式（需在「设置」配好 Key），没 Key 的文件会跳过'
    };
    const segEngine = document.getElementById('seg-engine');
    const engineHint = document.getElementById('engine-hint');
    DB.metaGet('importEngine').then(saved => {
      const v = saved || 'auto';
      segEngine.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
      engineHint.textContent = HINTS[v];
    });
    segEngine.onclick = async (e) => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      segEngine.querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      engineHint.textContent = HINTS[b.dataset.v];
      await DB.metaSet('importEngine', b.dataset.v);
    };

    /* 自定义切题正则（v1.8.13）：持久化 + 语法校验（空行可匹配的一律拒绝） */
    const customReInput = document.getElementById('custom-re');
    const customReHint = document.getElementById('custom-re-hint');
    DB.metaGet('importRegex').then(v => { customReInput.value = v || ''; });
    customReInput.addEventListener('change', async () => {
      const v = customReInput.value.trim();
      if (!v) { await DB.metaSet('importRegex', ''); customReHint.textContent = '✓ 已清除，恢复内置切题规则'; return; }
      try {
        const r = new RegExp(v);
        if (r.test('')) { customReHint.textContent = '⚠ 这个正则能匹配空内容，会乱切；请加 ^ 锚定行首（如 ^第\\s*(\\d+)\\s*题）'; return; }
      } catch (e) { customReHint.textContent = '⚠ 正则语法错误：' + e.message; return; }
      await DB.metaSet('importRegex', v);
      customReHint.textContent = '✓ 已保存，重新导入时本地正则引擎按此模式切题';
    });
  }

  async function handleFiles(files) {
    if (!files.length) return;

    const listEl = document.getElementById('file-list');
    const card = document.getElementById('parse-card');
    card.style.display = '';
    const statusEl = document.getElementById('parse-status');
    const bar = document.getElementById('parse-bar');
    const resultEl = document.getElementById('parse-result');

    listEl.innerHTML = '';
    const rows = new Map();
    files.forEach((f, i) => {
      const row = document.createElement('div');
      row.className = 'file-item';
      row.innerHTML = `
        <span class="file-name">${escapeHtml(f.name)}</span>
        <span class="file-size">${(f.size / 1024).toFixed(0)} KB</span>
        <span class="file-state" data-state="wait">待解析</span>`;
      listEl.appendChild(row);
      rows.set(i, row);
    });

    // 第 1 步 · 全部提取文本（v1.7：DOCX 顺带收集嵌图，供图片型文档视觉兜底）
    const texts = new Map();
    const docImgs = new Map();    // i → [{name,dataUrl}]（DOCX 嵌入图，仅兜底时用）
    const imgStore = new Map();   // i → dataUrl（用户直接选的图片文件，压缩后待识别）
    const isImageFile = f => /^image\//.test(f.type || '') || /\.(jpe?g|png|webp|bmp)$/i.test(f.name);
    const fileToDataUrl = f => new Promise((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.onerror = () => no(new Error('读取图片失败'));
      r.readAsDataURL(f);
    });
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const stateEl = rows.get(i).querySelector('.file-state');
      const setState = (s) => { stateEl.textContent = s; stateEl.dataset.state = s; };
      try {
        if (isImageFile(f)) {
          // 图片文件：压缩到长边 1600px（试卷文字足够清晰，请求体也不爆炸），等视觉识别
          setState('读图中…');
          imgStore.set(i, await Extractor.shrinkImage(await fileToDataUrl(f)));
          setState('图片就绪');
          texts.set(i, '');
          continue;
        }
        setState('提取文本…');
        const ex = await Extractor.extractFull(f);
        const text = Extractor.cleanText(ex.text);
        docImgs.set(i, ex.images || []);
        if (text.replace(/\s|\[图片[^\]]*\]/g, '').length < 50) {
          // 文档基本没文字：若有嵌图等视觉兜底来救；彻底没内容才算失败
          if ((ex.images || []).length) {
            docImgs.set(i, ex.images);
            texts.set(i, text);   // 保住 [图片] 标记与极少量文字，兜底分支会判断走视觉
            setState('图片型文档');
            continue;
          }
          setState('失败');
          stateEl.innerHTML = '⚠ 无文本';
          continue;
        }
        texts.set(i, text);
      } catch (e) {
        console.error(e);
        setState('失败');
        stateEl.innerHTML = '⚠ 失败';
        toast(files[i].name + '：' + e.message.slice(0, 80));
      }
    }

    // 第 2 步 · 区分题目文件 / 配套答案文件（文件名含「答案」或答案行占比≥30%）
    const qFiles = [], aFiles = [];
    files.forEach((f, i) => {
      const text = texts.get(i);
      if (text == null) return;
      if (isImageFile(f)) return; // 图片不走文本分类，第 5 步统一视觉识别
      const isAns = /答案|answer/i.test(f.name) || LLM.answerLineRatio(text) >= 0.3;
      rows.get(i).querySelector('.file-state').textContent = isAns ? '答案文件' : '题目文件';
      (isAns ? aFiles : qFiles).push({ f, i, text });
    });
    const imgFiles = files.map((f, i) => ({ f, i })).filter(({ f, i }) => imgStore.has(i));
    if (!qFiles.length && !imgFiles.length) {
      statusEl.textContent = aFiles.length
        ? '⚠ 只识别到答案文件，请把题目文件和答案文件一起选中导入'
        : '⚠ 没有可解析的文件';
      bar.style.width = '100%';
      return;
    }

    // 第 3 步 · 合并解析所有答案文件
    let parsedAnswers = null;
    if (aFiles.length) {
      parsedAnswers = LLM.parseAnswerDocument(aFiles.map(x => x.text).join('\n'));
    }

    // 第 4 步 · 逐个解析题目文件 + 配套答案填入
    for (const { f, i, text } of qFiles) {
      const stateEl = rows.get(i).querySelector('.file-state');
      const setState = (s) => { stateEl.textContent = s; stateEl.dataset.state = s; };
      bar.style.width = '5%';
      const t0 = Date.now();
      try {
        // v1.8 快速通道 = AI 转范式直通：配了 API Key → AI 直接把原卷转成范式、逐片入库，
        // 答案/解析原样带走，导入即用；没配 Key → 本地解析保底。不再本地先行、不再两条路绕
        // v1.8.11：引擎可选（自动 / 本地正则免AI / 仅AI），本地正则成为一等公民
        const cfg = await LLM.getConfig();
        const engine = (await DB.metaGet('importEngine')) || 'auto';
        if (engine === 'ai' && !cfg.apiKey) {
          setState('跳过（无 Key）');
          statusEl.textContent = '⚠ 已选「仅 AI」但没配 API Key，本题库跳过；把引擎改成「自动 / 本地正则」或到「设置」配好 Key 再导';
          continue;
        }
        if (engine === 'ai' || (engine === 'auto' && cfg.apiKey)) {
          setState('AI 转范式…');
          // v1.7.1：全局任务中心接管进度与通知栏（换页/锁屏回来自动可见）；逐批入库不等整份
          const dImgs = docImgs.get(i) || [];
          const textOnly = text.replace(/\[图片[^\]]*\]/g, '').trim();
          const srcLabel = (dImgs.length && textOnly.length < dImgs.length * 15) ? 'AI 视觉识别' : 'AI 转范式';
          const save = pieceSaver(f.name.replace(/\.(docx|doc|txt|md)$/i, '').slice(0, 40), f.name + `（${srcLabel}）`);
          let gotTotal = 0;
          const onPiece = async (pi, tot, txt) => {
            const got = await save.add(txt);
            gotTotal += got;
            TC.set(pi, tot, got ? `已入库 ${gotTotal} 题` : '本片暂未解析出题，收尾合并再试');
          };
          TC.start(`${srcLabel} · ${f.name}`);
          try {
            if (srcLabel === 'AI 视觉识别') {
              setState('AI 视觉识别中…');
              const shrunk = [];
              for (const im of dImgs) {
                shrunk.push({ name: im.name, dataUrl: await Extractor.shrinkImage(im.dataUrl) });
              }
              await LLM.visionCanon(shrunk, {
                onProgress: (done, total, note) => {
                  setState(`AI 视觉识别中… ${done}/${total}`);
                  bar.style.width = Math.round(done / total * 95) + '%';
                  TC.set(done, total, `已入库 ${gotTotal} 题`);
                },
                onRetry: (att, cool, why) => { TC.note(`第 ${att}/4 次重试 · ${why || '网络波动'}${cool > 0 ? `，冷却 ${cool}s` : ''}`); },
                onDelta: acc => { TC.delta(acc); },
                onPiece
              });
            } else {
              // v1.8.4：重写 — 直接 fetch 调 API，绕过 LLM.fileToCanon 屎山
              setState('AI 转范式并入库中…');

              // 答案表检测
              const ansSpan = LLM.findAnswerTableSpan(text);
              let answerTable = ansSpan.text.trim();
              if (answerTable.length > 40000) answerTable = answerTable.slice(0, 40000);

              // 分片
              const CHUNK = 4000;
              const chunks = [];
              let buf = [], size = 0;
              const flush = () => { const t = buf.join('\n').trim(); if (t) chunks.push(t); buf = []; size = 0; };
              for (const line of text.split('\n')) {
                buf.push(line); size += line.length + 1;
                if (size < CHUNK) continue;
                const t = line.trim();
                if (!t || /^\d{1,3}\s*[.、．]/.test(t) || /^第\s*[一二三四五六七八九十\d]+\s*章/.test(t) || /^[一二三四五六七八九十]+\s*[、.．]/.test(t) || /^【/.test(t) || /^#{1,2}\s/.test(t) || size >= CHUNK * 1.6) flush();
              }
              flush();
              if (!chunks.length) throw new Error('文档切片失败');

              // Prompt
              const dropMatOn = (await DB.metaGet('aiDropMaterial'));
              const CANON_PROMPT = `你是题库格式转换专家。把【原卷文档】转换为「范式」格式。

范式格式：
1. 章标题：# 第1章 xxx
2. 节标题：## 1.1 xxx
3. 题型标记+题号：【单选】1. 题干（简答/计算等按【填空】）
4. 选项每行一个：A. 内容（从 A 开始连续）
5. 答案单独一行：答案：B（多选 答案：ABD；判断 答案：对/错）
6. 解析单独一行：解析：xxx

红线：
- 答案只能照抄原卷或答案表，严禁自己推理
- 题干选项原文照抄，不改写
- 丢弃页眉页脚水印
- 只输出范式文本，不要解释或代码块${dropMatOn === false ? '' : `
- 材料题整组剔除：资料分析 / 阅读理解 / 篇章阅读 / 案例分析，或共用一段材料下的① ② ③ 小题（「根据上述资料」「阅读以下材料」「材料一」），不要输出`};`;

              const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
              const allPieces = [];

              for (let ci = 0; ci < chunks.length; ci++) {
                setState(`AI 转范式… 片段 ${ci + 1}/${chunks.length}`);
                bar.style.width = Math.round((ci + 1) / chunks.length * 95) + '%';
                TC.set(ci, chunks.length, `已入库 ${gotTotal} 题`);

                const userContent = answerTable
                  ? `【答案表（只能从这里照抄答案）】\n${answerTable}\n\n【原卷文档】\n${chunks[ci]}`
                  : `【原卷文档】\n${chunks[ci]}`;

                let piece = '';
                for (let retry = 0; retry < 3; retry++) {
                  try {
                    const resp = await fetch(url, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.apiKey },
                      body: JSON.stringify({
                        model: cfg.model,
                        messages: [
                          { role: 'system', content: CANON_PROMPT },
                          { role: 'user', content: userContent }
                        ],
                        temperature: 0.1,
                        max_tokens: 8192
                      })
                    });
                    if (!resp.ok) {
                      const errText = await resp.text().catch(() => '');
                      throw new Error(`API ${resp.status}: ${errText.slice(0, 100)}`);
                    }
                    const data = await resp.json();
                    piece = (data.choices?.[0]?.message?.content || '').trim()
                      .replace(/^```(?:text|markdown|md)?\s*/i, '').replace(/```\s*$/, '').trim();
                    break;
                  } catch (e) {
                    console.warn(`[转范式] 片段 ${ci + 1} 重试 ${retry + 1}:`, e.message);
                    if (retry < 2) await new Promise(r => setTimeout(r, 3000 * (retry + 1)));
                  }
                }

                if (piece) {
                  allPieces.push(piece);
                  // 立即解析入库
                  const got = await save.add(piece);
                  gotTotal += got;
                  TC.set(ci + 1, chunks.length, `已入库 ${gotTotal} 题`);
                }
              }

              gotTotal += await save.flush();
              const st = save.stats();
              if (!st.total) {
                setState('未发现题目');
                statusEl.textContent = '⚠ AI 转完没解析出题目，建议在「粘贴文本导入」里人工核对';
                TC.finish(false, '转换完成，但没解析出题目');
                continue;
              }
              setState(`✓ ${st.total} 题${st.noAns ? `（${st.noAns} 题缺答案）` : ''}`);
              const secs = Math.max(1, Math.round((Date.now() - t0) / 1000));
              statusEl.textContent = `✓ 「${f.name}」AI 转范式并入库 ${st.total} 题 · 用时 ${secs}s`
                + (st.noAns ? `（缺答案 ${st.noAns}，可稍后「补答案」）` : '');
              toast(`AI 转范式导入 ${st.total} 题`);
              TC.finish(true, `已入库 ${st.total} 题${st.noAns ? ` · 缺答案 ${st.noAns}` : ''}`);
            }
            gotTotal += await save.flush(); // 收尾：攒着的片合并再试一次
            const st = save.stats();
            if (!st.total) {
              setState('未发现题目');
              statusEl.textContent = '⚠ AI 转完没解析出题目：建议在「粘贴文本导入（高级）」里人工核对原文';
              TC.finish(false, '转换完成，但没解析出题目');
              continue;
            }
            setState(`✓ ${srcLabel} ${st.total} 题${st.noAns ? `（${st.noAns} 题缺答案）` : ''}`);
            const secs = Math.max(1, Math.round((Date.now() - t0) / 1000));
            statusEl.textContent = `✓ 「${f.name}」${srcLabel}并入库 ${st.total} 题 · 用时 ${secs}s`
              + (st.noAns ? `（缺答案 ${st.noAns}，可稍后「补答案」）` : '');
            toast(`${srcLabel}导入 ${st.total} 题`);
            TC.finish(true, `已入库 ${st.total} 题${st.noAns ? ` · 缺答案 ${st.noAns}` : ''}`);
          } catch (e) {
            console.error(e);
            const st = save.stats();
            setState(st.total ? `⚠ 中断（已入库 ${st.total} 题）` : '未发现题目');
            statusEl.textContent = '⚠ AI 转范式失败：' + e.message.slice(0, 120)
              + (st.total ? `。已入库的 ${st.total} 题不丢，可重新导入补齐` : '。可在「粘贴文本导入（高级）」里重试');
            TC.finish(false, `中断：${e.message.slice(0, 60)}${st.total ? ` · 已入库 ${st.total} 题不丢` : ''}`);
          }
          continue;
        }
        // ---- 无 API Key：本地解析保底（零调用、免费；支持自定义切题正则） ----
        setState('本地解析…');
        const customSrc = ((await DB.metaGet('importRegex')) || '').trim();
        const res = await LLM.parseDocument(text, (done, total, got) => {
          const elapsed = Math.round((Date.now() - t0) / 1000);
          statusEl.textContent = `本地解析中：已提取 ${got} 题 · 已用 ${elapsed}s`;
          bar.style.width = Math.round(done / total * 95) + '%';
        }, customSrc);
        if (!res.questions.length) {
          setState('未发现题目');
          const hasImg = (docImgs.get(i) || []).length > 0;
          statusEl.textContent = hasImg
            ? '⚠ 本地解析没切出题：这份文件以图片为主，本地正则认不了图片。识别图片试卷需在「设置」配好 API Key、引擎选「自动 / 仅 AI」走 AI 视觉；文字部分可复制到「粘贴文本导入（高级）」'
            : '⚠ 本地解析没切出题，且未配置 API Key。可在导入页填「自定义切题正则」后重试；或到「设置」配 Key 走 AI 转范式；或到「粘贴文本导入（高级）」人工核对原文';
          continue;
        }
        // 残缺题（选项缺字母的降级解析结果）不入库
        const degradedCount = res.questions.filter(q => q._degraded).length;
        res.questions = res.questions.filter(q => !q._degraded);
        if (!res.questions.length) {
          setState(`⚠ ${degradedCount} 题均为残缺题（选项缺字母），已全部跳过`);
          continue;
        }

        // 配套答案：按 章/节/题号 精确填入（含解析）
        let filled = 0, explained = 0;
        if (parsedAnswers) {
          const r = LLM.matchAnswersStructured(res.questions, res.sections, parsedAnswers);
          filled = r.filled; explained = r.explained;
        }

        const noAnswer = res.questions.filter(q => !q.answer).length;

        const bank = {
          id: DB.uid(),
          name: f.name.replace(/\.(docx|doc)$/i, ''),
          createdAt: Date.now(),
          count: res.questions.length,
          source: f.name,
          sections: res.sections || null
        };
        res.questions.forEach(q => q.bankId = bank.id);
        await DB.questionAddMany(res.questions);
        await DB.bankAdd(bank);
        const totalFilled = filled, totalExp = explained;
        if (totalFilled) {
          setState(`✓ ${res.questions.length} 题 · 答案填入 ${totalFilled}`);
          toast(`提取 ${res.questions.length} 题，答案填入 ${totalFilled} 个${totalExp ? `（含 ${totalExp} 条解析）` : ''}`);
        } else if (noAnswer > 0) {
          setState(`✓ ${res.questions.length} 题（${noAnswer} 题缺答案）`);
          toast(`提取 ${res.questions.length} 题，答案未匹配上，可稍后「补答案」`);
        } else {
          setState(`✓ ${res.questions.length} 题`);
        }
        // 解析报告
        const problemsText = res.problems?.length
          ? '；⚠ ' + res.problems.slice(0, 5).map(p => `第${p.sec}节${p.dupNos.length ? '重号' + p.dupNos.join('、') : ''}${p.missingNos.length ? (p.dupNos.length ? '·' : '') + '缺号' + p.missingNos.slice(0, 10).join('、') : ''}`).join('；')
          : '';
        const warn = [];
        if (degradedCount > 0) warn.push(`自动跳过 ${degradedCount} 道残缺题`);
        if (aFiles.length && filled === 0) warn.push('答案文件未匹配到任何题目（章节/题号对不上）');
        statusEl.textContent = `⚡ 全部 ${res.localCount} 题本地解析（0 次 API 调用）` + (warn.length ? '；' + warn.join('；') : '') + problemsText;
      } catch (e) {
        console.error(e);
        setState('失败');
        stateEl.innerHTML = '⚠ 失败';
        toast(f.name + '：' + e.message.slice(0, 80));
      }
    }
    // 第 5 步 · 图片文件 → AI 视觉识别入库（v1.7：图片型题库的新路，OCR 的替代者）
    if (imgFiles.length) {
      const cfg = await LLM.getConfig();
      if (!cfg.apiKey) {
        for (const { i } of imgFiles) {
          const el = rows.get(i).querySelector('.file-state');
          el.textContent = '⚠ 需 API Key';
        }
        statusEl.textContent = '⚠ 图片识别需要 AI 视觉模型：先到「设置」配置 API Key 与「视觉模型」，再重新导入';
      } else {
        // v1.7.1：任务中心接管进度/通知栏；逐张识别逐张入库，不等全部识别完
        const save = pieceSaver(
          imgFiles[0].f.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40) + (imgFiles.length > 1 ? ` 等${imgFiles.length}张` : ''),
          `图片视觉识别（${imgFiles.length} 张）`);
        let okN = 0, failN = 0, gotTotal = 0;
        TC.start(`AI 视觉识别 · 共 ${imgFiles.length} 张`);
        for (let k = 0; k < imgFiles.length; k++) {
          const { f, i } = imgFiles[k];
          const stateEl = rows.get(i).querySelector('.file-state');
          TC.set(k, imgFiles.length, `识别「${f.name}」· 已入库 ${gotTotal} 题`);
          try {
            await LLM.visionCanon([{ name: f.name, dataUrl: imgStore.get(i) }], {
              onProgress: (done, total, note) => {
                stateEl.textContent = note || '识别中…';
                bar.style.width = Math.round((k + done / total) / imgFiles.length * 95) + '%';
                TC.set(k + done / total, imgFiles.length, `识别「${f.name}」· 已入库 ${gotTotal} 题`);
              },
              onRetry: (att, cool, why) => { TC.note(`第 ${att}/4 次重试 · ${why || '网络波动'}${cool > 0 ? `，冷却 ${cool}s` : ''}`); },
              onDelta: acc => { TC.delta(acc); },
              onPiece: async (pi, tot, txt) => {
                const got = await save.add(txt);
                gotTotal += got;
                if (got) TC.note(`「${f.name}」已入库 ${got} 题 · 累计 ${gotTotal}`);
              }
            });
            okN++;
            stateEl.textContent = '✓ 已识别';
          } catch (e) {
            console.error(e);
            failN++;
            stateEl.textContent = '⚠ 识别失败';
            statusEl.textContent = `⚠ ${f.name} 识别失败：${e.message.slice(0, 100)}${failN < imgFiles.length ? '（继续识别其余图片）' : ''}`;
            TC.note(`「${f.name}」识别失败，继续下一张`);
          }
        }
        gotTotal += await save.flush(); // 收尾：没解析出题的图合并再试一次
        const st = save.stats();
        if (!st.total) {
          statusEl.textContent = '⚠ 识别出了文本但没解析出题目：可到「粘贴文本导入」把识别文本人工核对后导入';
          TC.finish(false, '识别完成，但没解析出题目');
        } else {
          statusEl.textContent = `✓ 视觉识别导入 ${st.total} 题（图片成功 ${okN} 张${failN ? `，失败 ${failN} 张` : ''}）`
            + (st.noAns ? `，缺答案 ${st.noAns} 题可稍后「补答案」或 AI 解答` : '');
          toast(`视觉识别导入 ${st.total} 题`);
          TC.finish(failN === 0, `已入库 ${st.total} 题 · 图片成功 ${okN}/${imgFiles.length} 张`);
        }
      }
    }

    bar.style.width = '100%';
    statusEl.textContent = '全部完成';
    BG.stop(); // 导入流程结束：撤保活通知（无 AI 任务时为空操作）
    resultEl.innerHTML = `<button class="btn primary big" onclick="App.navigate('#/home')">完成，返回题库</button>
      ${lastPickedFiles.length ? '<button class="btn ghost big" id="to-canon-btn">解析不满意？改用 AI 转范式导入</button>' : ''}
      <div class="muted small">缺答案的题：可在题库列表点「补答案」，也可在「选题」里勾选缺答案的题，练习时点右上角 ✎ 自己填答案；✎ 面板还能改题型、选项和解析；.doc 需另存为 .docx</div>`;
    // 本地解析不理想时：把同一批文件交给 AI 重排成范式文本，转到「范式导入」页核对后导入（答案零对齐）
    const toCanonBtn = document.getElementById('to-canon-btn');
    if (toCanonBtn) toCanonBtn.onclick = async () => {
      if (!await ensureApiKey()) return;
      toCanonBtn.disabled = true;
      TC.start('AI 转范式');
      try {
        const text = await aiCanonFromFiles(lastPickedFiles, {
          onStatus: s => { statusEl.textContent = s; TC.note(s); },
          onProgress: p => { bar.style.width = Math.round(p * 100) + '%'; TC.set(Math.round(p * 100), 100, `转换中 ${Math.round(p * 100)}%`); },
          onRetry: (att, cool, why) => { TC.note(`第 ${att}/4 次重试 · ${why || '网络波动'}${cool > 0 ? `，冷却 ${cool}s` : ''}`); },
          onDelta: acc => { TC.delta(acc); }
        });
        await DB.metaSet('canonDraft', text);
        toast('已转成范式，去核对后导入');
        TC.finish(true, '转换完成，去核对后导入');
        navigate('#/canon');
      } catch (e) {
        statusEl.textContent = '⚠ ' + e.message.slice(0, 140);
        TC.finish(false, '中断：' + e.message.slice(0, 60));
        toCanonBtn.disabled = false;
      }
    };
  }

  /* ================= 页面：题目列表（搜索 / 筛选 / 勾选 / 折叠） ================= */
  async function pageBankQuestions(params) {
    const bankId = params[0];
    const bank = await DB.bankGet(bankId);
    if (!bank) return navigate('#/home');
    const qs = await DB.questionsByBank(bankId);
    // 有节键按节-题号排（跨节同号不混排），老题无键按题号排
    // v1.8.36：用 cmpQuestionKey 的数值比较，替掉耗时的 localeCompare（见函数注释）
    qs.sort((a, b) => a.key && b.key
      ? cmpQuestionKey(a.key, b.key)
      : (a.no ?? 0) - (b.no ?? 0));

    // ---- 按小节分组（key="节序号-题号"；无 key 的老题/兜底题归入"未分节"）----
    const TYPE_NAME = { single: '单选题', multi: '多选题', judge: '判断题', fill: '填空题' };
    const secMap = new Map(); // secIdx(字符串) -> {title, type}
    (bank.sections || []).forEach(s => secMap.set(String(s.secIdx), s));
    const groups = [];
    const groupOf = {};
    /* v1.8.36 性能：原来是 qs.indexOf(q)，上千题就是 O(n²)（4192 题要比较 1700 万次）；
       现在用循环下标，O(n)。 */
    for (let qi = 0; qi < qs.length; qi++) {
      const q = qs[qi];
      const sec = q.key ? String(q.key).split('-')[0] : '';
      if (!(sec in groupOf)) {
        groupOf[sec] = groups.length;
        const s = secMap.get(sec);
        groups.push({
          sec,
          title: s?.title || (sec ? `第 ${+sec} 节` : '未分节'),
          type: s?.type || null,
          idxs: []
        });
      }
      groups[groupOf[sec]].idxs.push(qi);
    }
    const groupsBySec = new Map(groups.map(g => [String(g.sec), g]));

    // ---- 作答状态（错题 / 未答 / 答对）与收藏，供筛选 ----
    const latest = await DB.latestByBank(bankId);   // 只读这个库的记录，不扫全表
    const starSet = new Set(await DB.starIds());
    const stateOf = q => { const r = latest[q.id]; return r ? (r.correct ? 'done' : 'wrong') : 'todo'; };

    // ---- 选择状态：存题目 id（切换筛选/折叠后勾选不丢）----
    const sel = new Set(qs.filter(q => q.answer).map(q => q.id));
    let kw = '', filter = 'all';
    const collapsed = new Set();
    /* 首屏只展开前 2 节：1139 题的库原来一次画 1000+ 个格子，点进「选题」要等半秒；
       其余章节点 ▸ 再按需渲染（"展开全部"仍然保留） */
    if (groups.length > 4) groups.slice(2).forEach(g => collapsed.add(g.sec));

    const FILTERS = [
      ['all', '全部', () => true],
      ['wrong', '错题', q => stateOf(q) === 'wrong'],
      ['todo', '未答', q => stateOf(q) === 'todo'],
      ['done', '答对', q => stateOf(q) === 'done'],
      ['star', '收藏', q => starSet.has(q.id)],
      ['missing', '缺答案', q => !q.answer],
      ['exp', '有解析', q => !!q.explanation],
      ['ai', 'AI 答案', q => !!q.aiAnswer]
    ];

    /* v1.8.36：这一页原来写死 shuffle:false —— 勾了题只能按题号顺着做。
       现在给一个「按题号 / 随机」开关，默认跟随上次的顺序偏好（选题页/练习页共用）。 */
    const shuffle0 = await prefShuffle();
    topbar(bank.name.slice(0, 10) || '题目列表', '#/home');
    $view().innerHTML = `
      <div class="card">
        <div class="list-tools">
          <input id="q-search" class="search-input" placeholder="搜索题干 / 选项 / 答案…">
          <div class="chips scroll" id="q-filter"></div>
        </div>
        <div class="pick-row">
          <span class="muted small" id="pick-info"></span>
          <span class="pick-fold" id="sec-fold">
            <button data-act="fold">折叠全部</button>
            <button data-act="unfold">展开全部</button>
          </span>
        </div>
        <div class="chips">
          <button class="chip" id="sel-all">全选可见</button>
          <button class="chip" id="sel-none">清空选择</button>
          <button class="chip" onclick="App.openAudit('${bank.id}')">🩺 体检</button>
          <button class="chip" onclick="App.dailyBank('${bank.id}')">📅 一练</button>
        </div>
        <div class="seg" id="q-order" style="margin-top:10px">
          <button data-v="order" class="${shuffle0 ? '' : 'on'}">按题号</button>
          <button data-v="shuffle" class="${shuffle0 ? 'on' : ''}">🎲 随机</button>
        </div>
        <button class="btn primary big" id="go-quiz" style="margin-top:10px"></button>
        <details style="margin-top:12px">
          <summary class="muted small" style="cursor:pointer;font-weight:600">更多操作（批量选 / AI 核对 / 导出范式 / 删除）</summary>
          <div class="btn-row" style="margin-top:10px">
            <button class="btn ghost" id="sel-noans">只选有答案</button>
            <button class="btn ghost" id="sel-unans">只选缺答案</button>
          </div>
          <div class="btn-row">
            <button class="btn ghost" id="ai-review-btn">🤖 逐题核对 AI 答案</button>
          </div>
          <div class="btn-row">
            <button class="btn ghost" id="exp-canon">导出范式 Word</button>
            <button class="btn ghost" id="copy-canon">复制范式</button>
          </div>
          <div class="btn-row">
            <button class="btn ghost" id="del-sel" style="color:var(--bad)">删除选中</button>
          </div>
          <div class="muted small" style="margin-top:6px">缺答案的题（虚线框）也能勾选练习，答题时点 ✎ 自己补答案；导出的范式 Word 在 Word / WPS 补答案后，回「范式导入」用 Word 转换器覆盖建库（答案随题，无需对齐）</div>
        </details>
        <div id="no-grid"></div>
        <div id="ai-review"></div>
      </div>
      <style>
        .sec-group { margin-top:12px; content-visibility:auto; contain-intrinsic-size:auto 520px; }
        /* v1.8.36：整批勾选/清空时关掉每格过渡，少烧上千帧动画 */
        #no-grid.bulk .no-cell, #no-grid.bulk .no-cell::before { transition:none !important; }
        .sec-head { display:flex; align-items:center; gap:8px; padding:4px 0; border-bottom:1px dashed var(--line, #e3e8f0); }
        .sec-head b { flex:1; font-size:14px; min-width:0; }
        .no-grid { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
        .no-cell {
          position:relative; display:inline-flex; align-items:center; justify-content:center; gap:2px;
          min-width:40px; height:34px; padding:0 9px;
          background:var(--surface-2, #f7f9fc); border:1.5px solid transparent; border-left:3px solid transparent;
          border-radius:9px; font-size:13px; font-weight:600; color:var(--text);
          cursor:pointer; user-select:none; -webkit-user-select:none;
          transition:background .12s, border-color .12s, transform .1s;
        }
        .no-cell:active { transform:scale(.94); }
        .no-cell input { position:absolute; opacity:0; width:0; height:0; margin:0; }
        .no-cell::before { content:'✓'; font-size:11px; line-height:1; opacity:0; width:0; overflow:hidden; transition:opacity .15s, width .15s; }
        /* 已选：整格填色 + 打勾，一眼能看出选了什么 */
        .no-cell.on { background:var(--primary); border-color:var(--primary-dark); color:var(--on-primary); box-shadow:0 2px 8px var(--primary-glow); }
        .no-cell.on::before { opacity:1; width:11px; }
        .no-cell.no-ans { border-style:dashed; border-color:var(--line, #e3e8f0); opacity:.6; }
        .no-cell.no-ans.on { border-style:solid; opacity:1; }
        .no-cell.st-wrong { border-left-color:var(--bad); }
        .no-cell.st-done { border-left-color:var(--ok); }
        .no-cell.on.st-wrong, .no-cell.on.st-done { border-left-color:var(--primary-dark); }
        .ai-card { margin-top:10px; padding:12px; border:1px solid var(--line, #e3e8f0); border-left:3px solid var(--warn, #e0a344); border-radius:12px; background:var(--surface-2, #f7f9fc); }
        .ai-card .ai-badge { display:inline-block; padding:1px 8px; border-radius:999px; font-size:12px; background:var(--warn-bg, #fff3e0); color:var(--warn, #b26a00); }
        .ai-card .ai-stem { margin:6px 0; font-size:14px; line-height:1.6; }
        .ai-card .ai-opt { font-size:13px; color:var(--text-2, #5f6b7a); margin:2px 0 2px 12px; }
        .ai-card .ai-ans { margin-top:6px; font-size:14px; }
        .ai-card .ai-exp { margin-top:4px; font-size:13px; color:var(--text-2, #5f6b7a); }
        .ai-card input.edit-ans { width:100%; box-sizing:border-box; margin-top:6px; padding:8px 10px; border:1.5px solid var(--line, #e3e8f0); border-radius:8px; background:var(--surface, #fff); color:var(--text); font-size:14px; }
      </style>`;

    const grid = document.getElementById('no-grid');
    const info = document.getElementById('pick-info');
    const goBtn = document.getElementById('go-quiz');
    const filterEl = document.getElementById('q-filter');

    filterEl.innerHTML = FILTERS.map(([k, label, fn]) => {
      const n = qs.filter(fn).length;
      return `<button class="chip ${k === 'all' ? 'on' : ''}" data-v="${k}">${label} ${n}</button>`;
    }).join('');

    /* ---- v1.7 · 第三期：分页渲染 ----
       大题库（上千题）原先一次画完所有格子：首屏 DOM 上千节点，勾选/筛选/折叠每次全量重排，
       中低端机明显卡顿。改为：每节先画前 PAGE 题，节尾「显示更多」按页增量；
       格子勾选改事件委托（不再每次渲染重绑上千个 onchange）；搜索加防抖。 ---- */
    const PAGE = 80;
    const secShown = new Map(); // sec → 已显示题数（「显示更多」翻页）

    /* v1.8.36 性能：搜索用的整串（题干+答案+解析+选项）以前每次过滤都重新拼一遍，
       1500 题的库一次筛选要拼 1500 次大字符串；现在按题缓存，只拼一次。
       筛选函数也从每次 find 改成 Map 直取。 */
    const filterFn = new Map(FILTERS.map(([k, label, fn]) => [k, fn]));
    const hayCache = new Map();
    function hayOf(q) {
      let h = hayCache.get(q.id);
      if (h == null) {
        h = [q.stem, q.answer, q.explanation, ...Object.values(q.options || {})].join(' ').toLowerCase();
        hayCache.set(q.id, h);
      }
      return h;
    }
    function matchQ(q) {
      if (kw && !hayOf(q).includes(kw)) return false;
      const f = filterFn.get(filter);
      return f ? f(q) : true;
    }

    /* 每节「符合条件的题号」缓存在当前筛选/关键词下，一次渲染内被问 3~4 次
       （画格子、统计已显示数、同步节按钮），不再每问一遍都重算。 */
    let visVer = 0, visKey = '', visCache = new Map();
    function visIdxs(g) {
      const key = filter + '|' + kw + '|' + visVer;
      if (key !== visKey) { visKey = key; visCache = new Map(); }
      let arr = visCache.get(g.sec);
      if (!arr) { arr = g.idxs.filter(i => matchQ(qs[i])); visCache.set(g.sec, arr); }
      return arr;
    }

    let shownCount = 0;

    function update(shown) {
      const n = shown != null ? shown : shownCount;
      info.textContent = `共 ${qs.length} 题 · 当前显示 ${n} 题 · 已选 ${sel.size} 题`;
      goBtn.textContent = `练习选中题（${sel.size}）`;
    }

    function cellHtml(q, i) {
      return `<label class="no-cell ${q.answer ? '' : 'no-ans'} st-${stateOf(q)}${sel.has(q.id) ? ' on' : ''}" title="${q.answer ? '有答案' : '缺答案（可勾选，练习时自己填）'}${q.explanation ? ' · 有解析' : ''}">
        <input type="checkbox" data-id="${q.id}" ${sel.has(q.id) ? 'checked' : ''}>
        <span>${q.no ?? i + 1}</span>
      </label>`;
    }

    /* 只画某一节的格子（含分页与「显示更多」）；展开/翻页时按节局部重建，
       不再整页重排——846 题整页重渲染一次要几百毫秒，是「点一下卡一下」的主因 */
    function sectionBodyHtml(g) {
      const idxs = visIdxs(g);
      const lim = secShown.get(g.sec) || PAGE;
      const shownIdxs = idxs.slice(0, lim);
      const hidden = idxs.length - shownIdxs.length;
      return `<div class="no-grid">${shownIdxs.map(i => cellHtml(qs[i], i)).join('')}</div>` +
        (hidden > 0 ? `<button class="btn ghost" data-more="${escapeHtml(g.sec)}" style="margin-top:6px">显示更多（还有 ${hidden} 题）</button>` : '');
    }

    function recountShown() {
      let n = 0;
      for (const g of groups) {
        if (collapsed.has(g.sec)) continue;
        const idxs = visIdxs(g);
        n += Math.min(idxs.length, secShown.get(g.sec) || PAGE);
      }
      shownCount = n;
      update(n);
    }

    /* v1.8.36 性能：格子改成分帧填充（每帧约 8ms 上限）。
       上千题一次性 innerHTML 会占住主线程、点一下卡半秒；
       现在先画节头（立即可见），再由 paintBodies 按帧把每节格子填进去。
       筛选/搜索切换同样走这里，所以大题库切筛选也不再整页冻结。 */
    let paintSeq = 0;
    const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    function paintBodies(pairs, onDone) {
      const mySeq = ++paintSeq;
      let i = 0;
      const step = () => {
        if (mySeq !== paintSeq || !grid.isConnected) return;
        const t0 = nowMs();
        while (i < pairs.length) {
          const { grp, g } = pairs[i++];
          if (!grp.isConnected) continue;
          const body = grp.querySelector('.sec-body');
          const btn = grp.querySelector('[data-fold]');
          if (collapsed.has(g.sec)) {
            if (body) body.innerHTML = '';
            if (btn) btn.textContent = '▸';
          } else {
            if (body) body.innerHTML = sectionBodyHtml(g);
            if (btn) btn.textContent = '▾';
          }
          if (nowMs() - t0 > 8) break;
        }
        if (i < pairs.length) requestAnimationFrame(step);
        else if (onDone) onDone();
      };
      step();
    }

    function renderGrid() {
      const html = groups.map(g => {
        const idxs = visIdxs(g);
        if (!idxs.length) return '';
        const isCollapsed = collapsed.has(g.sec);
        const secIds = idxs.map(i => qs[i].id);
        const allOn = secIds.length > 0 && secIds.every(id => sel.has(id));
        return `
          <div class="sec-group" data-sec="${escapeHtml(g.sec)}">
            <div class="sec-head">
              <button class="sec-toggle" data-fold="${escapeHtml(g.sec)}">${isCollapsed ? '▸' : '▾'}</button>
              <b>${escapeHtml(g.title)}${g.type && !String(g.title).includes(TYPE_NAME[g.type] || '\u0000') ? ` · ${TYPE_NAME[g.type] || ''}` : ''}</b>
              <span class="muted small">${idxs.length}${idxs.length !== g.idxs.length ? '/' + g.idxs.length : ''} 题</span>
              <button class="chip ${allOn ? 'on' : ''}" data-sec="${escapeHtml(g.sec)}">${allOn ? '取消本节' : '本节全选'}</button>
            </div>
            <div class="sec-body"></div>
          </div>`;
      }).join('');
      grid.innerHTML = html || '<div class="muted small" style="padding:12px 0">没有匹配的题（换个关键词或筛选试试）</div>';
      recountShown();   // 先把「共 N 题 · 当前显示 M 题」更新好，格子随后按帧填
      const pairs = [...grid.querySelectorAll('.sec-group')]
        .map(grp => ({ grp, g: groupsBySec.get(grp.dataset.sec) }))
        .filter(x => !!x.g);
      paintBodies(pairs);
    }

    /* 同步选中态到已渲染的格子与节按钮（不重排 DOM），选几百题也不用整页重渲染 */
    function syncCells(root) {
      const scope = root || grid;
      /* v1.8.36 性能：全选/清空要改上千个格子，逐个跑 .on 过渡动画最烧帧；
         整批同步期间临时关掉过渡，同步完再恢复。 */
      const bulk = !root;
      if (bulk && grid.classList) grid.classList.add('bulk');
      scope.querySelectorAll('input[data-id]').forEach(b => {
        const on = sel.has(b.dataset.id);
        if (b.checked !== on) b.checked = on;
        const cell = b.closest('.no-cell');
        if (cell) cell.classList.toggle('on', on);
      });
      scope.querySelectorAll('button[data-sec]').forEach(btn => {
        const g = groupsBySec.get(btn.dataset.sec);
        if (!g) return;
        const ids = visIdxs(g).map(i => qs[i].id);
        const allOn = ids.length > 0 && ids.every(id => sel.has(id));
        btn.classList.toggle('on', allOn);
        btn.textContent = allOn ? '取消本节' : '本节全选';
      });
      update(shownCount);
      if (bulk && grid.classList) setTimeout(() => grid.classList.remove('bulk'), 0);
    }

    // 事件委托：innerHTML 重写不失效，也不再每次渲染循环重绑上千个 onchange
    grid.addEventListener('change', (e) => {
      const box = e.target.closest('input[data-id]');
      if (!box) return;
      const on = box.checked;
      on ? sel.add(box.dataset.id) : sel.delete(box.dataset.id);
      const cell = box.closest('.no-cell');
      if (cell) cell.classList.toggle('on', on);
      update(shownCount);
      // 本节「全选/取消」按钮文案跟着变，但不重排
      const grp = box.closest('.sec-group');
      const g = grp && groupsBySec.get(grp.dataset.sec || '');
      const btn = grp && grp.querySelector('button[data-sec]');
      if (g && btn) {
        const ids = visIdxs(g).map(i => qs[i].id);
        const allOn = ids.length > 0 && ids.every(id => sel.has(id));
        btn.classList.toggle('on', allOn);
        btn.textContent = allOn ? '取消本节' : '本节全选';
      }
    });
    grid.addEventListener('click', (e) => {
      const more = e.target.closest('button[data-more]');
      if (more) {
        const sec = more.dataset.more;
        secShown.set(sec, (secShown.get(sec) || PAGE) + PAGE);
        const grp = more.closest('.sec-group');
        const g = groupsBySec.get(sec);
        const body = grp && grp.querySelector('.sec-body');
        if (g && body) body.innerHTML = sectionBodyHtml(g);
        recountShown();
        return;
      }
      const fold = e.target.closest('[data-fold]');
      if (fold) {
        const sec = fold.dataset.fold;
        const grp = fold.closest('.sec-group');
        const body = grp && grp.querySelector('.sec-body');
        const wasFolded = collapsed.has(sec);
        if (wasFolded) {
          collapsed.delete(sec);
          const g = groupsBySec.get(sec);
          if (g && body) body.innerHTML = sectionBodyHtml(g);
          fold.textContent = '▾';
        } else {
          collapsed.add(sec);
          if (body) body.innerHTML = '';
          fold.textContent = '▸';
        }
        recountShown();
        return;
      }
      const secBtn = e.target.closest('button[data-sec]');
      if (secBtn) {
        const g = groupsBySec.get(secBtn.dataset.sec);
        if (!g) return;
        const ids = visIdxs(g).map(i => qs[i].id);
        const allOn = ids.length > 0 && ids.every(id => sel.has(id));
        ids.forEach(id => allOn ? sel.delete(id) : sel.add(id));
        const grp = secBtn.closest('.sec-group');
        syncCells(grp || grid);
      }
    });


    // ===== AI 答案逐题核对（采纳 / 修改 / 重跑）=====
    const aiBtnEl = document.getElementById('ai-review-btn');
    const aiBox = document.getElementById('ai-review');
    function reviewCard(q) {
      const idx = qs.indexOf(q) + 1;
      const opts = q.options ? Object.entries(q.options).map(([k, v]) => `<div class="ai-opt">${escapeHtml(k)}. ${escapeHtml(v)}</div>`).join('') : '';
      return `
        <div class="ai-card" data-id="${q.id}">
          <div><span class="muted small">第 ${q.no ?? idx} 题 · ${TYPE_NAME[q.type] || ''}</span> <span class="ai-badge">AI 解答·需核对</span></div>
          <div class="ai-stem">${escapeHtml(q.stem)}</div>
          ${opts}
          <div class="ai-ans">AI 答案：<b>${escapeHtml(q.answer || '（空）')}</b></div>
          ${q.explanation ? `<div class="ai-exp">解析：${fmtBody(q.explanation, q)}</div>` : ''}
          <div class="btn-row" style="margin-top:8px">
            <button class="btn primary" data-act="adopt">✓ 采纳</button>
            <button class="btn ghost" data-act="edit">✎ 修改</button>
            <button class="btn ghost" data-act="rerun">↻ 重跑</button>
          </div>
        </div>`;
    }
    function renderReview() {
      const list = qs.filter(q => q.aiAnswer);
      aiBtnEl.textContent = `🤖 逐题核对 AI 答案（${list.length}）`;
      aiBtnEl.style.display = list.length ? '' : 'none';
      if (!aiBox.dataset.open) return;
      aiBox.innerHTML = list.length
        ? '<div class="muted small" style="margin-top:10px">逐题核对：「采纳」转为正式答案 ·「修改」手动改正 ·「重跑」让 AI 重新解这道题</div>' + list.map(reviewCard).join('')
        : '<div class="muted small" style="margin-top:10px">✓ 没有待核对的 AI 答案了</div>';
      aiBox.querySelectorAll('.ai-card').forEach(card => {
        const q = qs.find(x => x.id === card.dataset.id);
        if (!q) return;
        card.querySelector('.btn-row').onclick = async (e) => {
          const b = e.target.closest('button[data-act]');
          if (!b) return;
          const act = b.dataset.act;
          if (act === 'adopt') {
            q.aiAnswer = false;
            await DB.questionPut(q);
            toast('已采纳为正式答案');
            hayCache.delete(q.id); visVer++; renderReview(); renderGrid();
          } else if (act === 'edit') {
            if (card.querySelector('.edit-ans')) return;
            const inp = document.createElement('input');
            inp.className = 'edit-ans';
            inp.value = q.answer || '';
            inp.placeholder = '输入正确答案（选择题填字母，如 C / ACD）';
            const save = document.createElement('button');
            save.className = 'btn primary'; save.textContent = '保存';
            const cancel = document.createElement('button');
            cancel.className = 'btn ghost'; cancel.textContent = '取消';
            const er = document.createElement('div');
            er.className = 'btn-row';
            er.style.marginTop = '6px';
            er.append(save, cancel);
            card.append(inp, er);
            inp.focus();
            cancel.onclick = () => { inp.remove(); er.remove(); };
            save.onclick = async () => {
              const v = inp.value.trim();
              if (!v) return toast('答案不能为空');
              q.answer = v;
              q.aiAnswer = false;
              await DB.questionPut(q);
              toast('已保存修改');
              hayCache.delete(q.id); visVer++; renderReview(); renderGrid();
            };
          } else if (act === 'rerun') {
            b.disabled = true; b.textContent = '重跑中…';
            const oldAns = q.answer, oldAI = q.aiAnswer;
            q.answer = '';
            try {
              await LLM.solveMissing([q], null, null, { markAI: true, concurrency: 1 });
              if (!q.answer) {
                q.answer = oldAns; q.aiAnswer = oldAI;
                toast('这次没解出来，已保留原 AI 答案');
              } else {
                q.aiAnswer = true;
                await DB.questionPut(q);
                toast('已重新解答，请核对');
              }
            } catch (err) {
              q.answer = oldAns; q.aiAnswer = oldAI;
              toast('重跑失败：' + String(err.message || '').slice(0, 60));
            }
            hayCache.delete(q.id); visVer++; renderReview(); renderGrid();
          }
        };
      });
    }
    aiBtnEl.onclick = () => {
      aiBox.dataset.open = '1';
      renderReview();
      aiBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    renderReview();

    // 搜索防抖：大题库逐键全量重排很卡，停 200ms 再过滤
    let searchTimer = null;
    document.getElementById('q-search').oninput = (e) => {
      const v = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { kw = v.trim().toLowerCase(); renderGrid(); }, 200);
    };
    filterEl.onclick = (e) => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      filterEl.querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      filter = b.dataset.v;
      renderGrid();
    };
    document.getElementById('sec-fold').onclick = (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const fold = b.dataset.act === 'fold';
      /* v1.8.36 性能：折叠/展开全部改成只动每节的 body 与箭头，不再整页重建 DOM
         （1500 题的库原来点一下要重新拼 1500 个格子，约 140ms，中低端机明显卡） */
      if (fold) {
        paintSeq++;                        // 打断可能还在跑的分帧填充任务
        groups.forEach(g => collapsed.add(g.sec));
        grid.querySelectorAll('.sec-group').forEach(grp => {
          const body = grp.querySelector('.sec-body');
          const btn = grp.querySelector('[data-fold]');
          if (body) body.innerHTML = '';
          if (btn) btn.textContent = '▸';
        });
        recountShown();
        return;
      }
      /* 展开全部：分帧渲染（每帧最多约 8ms），上千个格子不会把主线程一次性占住 */
      groups.forEach(g => collapsed.delete(g.sec));
      const pairs = [...grid.querySelectorAll('.sec-group')]
        .map(grp => ({ grp, g: groupsBySec.get(grp.dataset.sec) }))
        .filter(x => !!x.g);
      paintBodies(pairs, recountShown);
    };
    /* 批量选择必须重渲染，让格子的 .on 选中态跟着变（只改数据不改视觉会「选了却看不出来」）。
       v1.8.36：格子是分帧填充的，如果按 DOM 里的格子来选，点太快会漏掉还没画出来的题；
       这里改成按数据算「当前可见」（未折叠 + 每节已显示页数），跟一眼看到的范围一致。 */
    document.getElementById('sel-all').onclick = () => {
      for (const g of groups) {
        if (collapsed.has(g.sec)) continue;
        visIdxs(g).slice(0, secShown.get(g.sec) || PAGE).forEach(i => sel.add(qs[i].id));
      }
      syncCells();
    };
    document.getElementById('sel-none').onclick = () => {
      sel.clear();
      syncCells();
    };
    document.getElementById('sel-noans').onclick = () => {
      sel.clear();
      qs.filter(q => q.answer).forEach(q => sel.add(q.id));
      syncCells();
    };
    document.getElementById('sel-unans').onclick = () => {
      sel.clear();
      qs.filter(q => !q.answer).forEach(q => sel.add(q.id));
      syncCells();
    };

    let shuffleOrder = shuffle0;
    document.getElementById('q-order').onclick = (e) => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      shuffleOrder = b.dataset.v === 'shuffle';
      document.querySelectorAll('#q-order button').forEach(x => x.classList.toggle('on', (x.dataset.v === 'shuffle') === shuffleOrder));
      savePrefShuffle(shuffleOrder);   // 记住这次的选择，练习设置页也跟着变
    };
    goBtn.onclick = async () => {
      if (!sel.size) return toast('请先勾选题号');
      // 缺答案的题也允许练（练习时用 ✎ 自己填答案）
      const list = qs.filter(q => sel.has(q.id));
      const noAnsCount = list.filter(q => !q.answer).length;
      guardUnfinishedSession().then(go => {
        if (!go) return;
        session = new QuizSession(list, { shuffle: shuffleOrder });
        if (noAnsCount) toast(`其中 ${noAnsCount} 题缺答案，练习时点右上角 ✎ 自己填`);
        navigate('#/quiz');
      });
    };

    // 导出 / 复制范式：题库 → 范式文本（导出 .docx 在 Word 里改完，回「范式导入」载入即可导回）
    const canonText = () => Canon.fromQuestions(qs, bank.sections, { title: bank.name });
    document.getElementById('exp-canon').onclick = async () => {
      try {
        const r = await saveDocxFile(`${bank.name}-范式.docx`, canonText());
        toast('已导出范式 Word：' + r.path);
      } catch (e) { toast('导出失败：' + e.message.slice(0, 60)); }
    };
    document.getElementById('copy-canon').onclick = async () => {
      toast(await copyText(canonText()) ? `已复制 ${qs.length} 题的范式文本` : '复制失败，请用「导出范式 Word」');
    };

    // 删除选中 → 移入回收站（可恢复；彻底删除需在回收站二次确认）
    document.getElementById('del-sel').onclick = async () => {
      if (!sel.size) return toast('请先勾选要删除的题');
      const del = qs.filter(q => sel.has(q.id));
      if (!await confirmDialog(`将删除选中的 ${del.length} 题。\n删除后进入回收站，可在回收站恢复或彻底删除。`, { title: '删除选中题目？', confirmText: '删除', danger: true })) return;
      await DB.recycleAdd(bank, del);
      for (const q of del) await DB.questionDelete(q.id);
      await DB.bankUpdateCount(bankId);
      toast(`已删除 ${del.length} 题，可在回收站恢复`);
      render();
    };

    renderGrid();
  }

  /* ================= 页面：回收站 ================= */
  async function pageRecycle() {
    topbar('回收站', '#/home');
    const bin = await DB.recycleList();
    bin.sort((a, b) => b.deletedAt - a.deletedAt);
    if (!bin.length) {
      $view().innerHTML = `<div class="empty" style="padding:60px 0">回收站是空的<br><span class="muted small">删除的题目会暂存在这里</span></div>`;
      return;
    }
    const TYPE_NAME = { single: '单选', multi: '多选', judge: '判断', fill: '填空' };
    $view().innerHTML = `
      <div class="card">
        <div class="muted small">共 ${bin.length} 题 · 删除的题可恢复；彻底删除后不可恢复</div>
        <button class="btn ghost big" id="clear-bin" style="margin-top:8px;color:var(--bad)">清空回收站</button>
      </div>
      ${bin.map(x => `
      <div class="card">
        <div class="rec-stem">${escapeHtml((x.question.stem || '').slice(0, 80))}</div>
        <div class="muted small" style="margin-top:6px">
          ${escapeHtml(x.bankName || '')}${x.question.no != null ? ` · 第${x.question.no}题` : ''}${x.question.type ? ` · ${TYPE_NAME[x.question.type] || ''}` : ''} · ${new Date(x.deletedAt).toLocaleString()}
        </div>
        <div class="btn-row" style="margin-top:8px">
          <button class="btn primary" style="padding:6px 16px" data-restore="${x.qid}">恢复</button>
          <button class="btn ghost" style="padding:6px 16px;color:var(--bad)" data-purge="${x.qid}">彻底删除</button>
        </div>
      </div>`).join('')}
      <style>
        .rec-stem { font-size:14px; line-height:1.5; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
      </style>`;

    $view().querySelectorAll('[data-restore]').forEach(b => {
      b.onclick = async () => {
        const r = await DB.recycleRestore(b.dataset.restore);
        if (!r || !r.ok) return toast('原题库已删除，无法恢复');
        toast('已恢复');
        render();
      };
    });
    $view().querySelectorAll('[data-purge]').forEach(b => {
      b.onclick = async () => {
        if (!await confirmDialog('这道题会从回收站里彻底删除，之后无法恢复。', { title: '彻底删除这道题？', confirmText: '彻底删除', danger: true })) return;
        await DB.recycleRemove(b.dataset.purge);
        toast('已彻底删除');
        render();
      };
    });
    document.getElementById('clear-bin').onclick = async () => {
      if (!await confirmDialog(`回收站里的全部 ${bin.length} 题都会被彻底删除，之后无法恢复。`, { title: '清空回收站？', confirmText: '全部彻底删除', danger: true })) return;
      await DB.recycleClear();
      toast('回收站已清空');
      render();
    };
  }

  /* ================= 页面：补答案（两步走 · 第二步） ================= */
  async function pageAnswers(params) {
    const bankId = params[0];
    const bank = await DB.bankGet(bankId);
    if (!bank) return navigate('#/home');
    const qs = await DB.questionsByBank(bankId);
    qs.sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
    const noAns = qs.filter(q => !q.answer);

    topbar('补答案', '#/home');
    $view().innerHTML = `
      <div class="card">
        <div class="card-title">${escapeHtml(bank.name)}</div>
        <div class="muted">共 ${qs.length} 题 · 已有答案 ${qs.length - noAns.length} · 缺答案 <b style="color:var(--bad)">${noAns.length}</b></div>
      </div>

      <div class="card">
        <div class="card-title">方式一 · 上传答案文件自动补答案（推荐，免费）</div>
        <p class="muted small">支持配套答案文档「2、答案：A（解析：…）」「答案：A（A. 原文）解析：…」、答案速查表（Word 表格）、答案表「1.C 2.A 3.B」「题号：1 答案：C」、纯序列「A B C D」。带章节结构的答案按 章/节/题号 精确匹配，解析一并填入；匹配不上的题可用下方 AI 智能对位兜底（AI 只从答案原文照抄，不做题）。</p>
        <button class="btn primary big" id="ans-file-btn">选择答案文件（可多选）</button>
        <input type="file" id="ans-file-input" multiple accept=".docx,.doc,.txt" style="display:none">
        <div class="muted small" id="ans-file-status"></div>
        <div id="ans-ai-match"></div>
      </div>
      ${noAns.length ? `
      <div class="card">
        <div class="card-title">方式二 · AI 解答剩余题目（可选，产生 API 费用）</div>
        <p class="muted small">答案文件和对位都搞不定的题，让 AI 直接做题补答案：<b>只解缺答案的 ${noAns.length} 题，已有答案的一律不动</b>；解出的会标「AI 解答·需核对」，建议人工核对。需在「设置」配置 API Key，按量计费。</p>
        <button class="btn ghost big" id="ans-ai-btn">AI 解答 ${noAns.length} 题</button>
        <div class="btn-row" id="ans-ai-ctrl" style="display:none">
          <button class="btn ghost" id="ans-ai-pause" style="color:var(--bad)">⏸ 暂停</button>
        </div>
        <div class="progress" id="ans-ai-prog" style="display:none"><div class="progress-bar" id="ans-ai-bar"></div></div>
        <div class="muted small" id="ans-ai-status"></div>
        <div class="muted small" id="solve-timer" style="margin-top:4px"></div>
      </div>` : '<div class="card"><div class="muted small">本库所有题目都已有答案，无需补答案。</div></div>'}`;

    const fileStatus = document.getElementById('ans-file-status');

    // 方式一：答案文件匹配（结构化：章/节/题号精确对位，解析一并填入；对不上的转 AI 智能对位兜底）
    const input = document.getElementById('ans-file-input');
    const aiMatchBox = document.getElementById('ans-ai-match');
    let lastAnswerRaw = ''; // 最近一次答案文件原文（供 AI 对位）
    document.getElementById('ans-file-btn').onclick = () => input.click();
    input.onchange = async () => {
      if (!input.files.length) return;
      fileStatus.textContent = '提取答案文本…';
      try {
        const texts = [];
        for (const f of [...input.files]) {
          texts.push(Extractor.cleanText(await Extractor.extract(f)));
        }
        lastAnswerRaw = texts.join('\n');
        const parsed = LLM.parseAnswerDocument(lastAnswerRaw);
        const total = parsed.entries.length || parsed.ordered.length;
        if (!total) {
          fileStatus.textContent = '⚠ 本地规则未识别出答案条目。文档里确实有答案但格式特殊的话，可点下方「AI 智能对位」直接读原文对位';
          renderAiMatch();
          return;
        }
        fileStatus.textContent = `识别到 ${total} 个答案，按 章/节/题号 匹配中…`;
        const { filled, explained } = LLM.matchAnswersStructured(noAns, bank.sections, parsed);
        for (const q of noAns) if (q.answer) await DB.questionPut(q);
        const remain = noAns.filter(q => !q.answer).length;
        if (filled) {
          toast(`已补 ${filled} 个答案`);
          if (!remain) {
            fileStatus.textContent = `✓ 成功填入 ${filled} 个答案${explained ? `（含 ${explained} 条解析）` : ''}，全部补齐`;
            render();
            return;
          }
          fileStatus.textContent = `✓ 本地规则已填 ${filled} 个${explained ? `（含 ${explained} 条解析）` : ''}，剩 ${remain} 题对不上`;
        } else {
          fileStatus.textContent = '⚠ 本地规则未能匹配（章节/题号对不上？），可试 AI 智能对位';
        }
        renderAiMatch();
      } catch (e) {
        fileStatus.textContent = '⚠ ' + e.message.slice(0, 100);
      }
    };

    // AI 智能对位兜底：AI 从答案文件原文找答案照抄填入（非 AI 做题），按题型严格校验
    function renderAiMatch() {
      const remain = noAns.filter(q => !q.answer).length;
      aiMatchBox.innerHTML = remain
        ? `<button class="btn ghost big" id="ans-ai-match-btn">AI 智能对位剩余 ${remain} 题</button>
           <div class="muted small" style="margin-top:6px">由 AI 从答案文件原文中找出每题答案照抄填入（不是 AI 做题，正确率高；按题型严格校验，过不了校验的宁缺毋错；需 API Key）</div>
           <div class="muted small" id="ans-ai-match-status"></div>`
        : '';
      const btn = document.getElementById('ans-ai-match-btn');
      if (btn) btn.onclick = runAiMatch;
    }
    async function runAiMatch() {
      const remain = noAns.filter(q => !q.answer);
      if (!remain.length) return toast('没有缺答案的题了');
      if (!lastAnswerRaw) return toast('请先选择答案文件');
      const cfg = await LLM.getConfig();
      if (!cfg.apiKey) { toast('请先到「设置」配置 API Key'); return navigate('#/settings'); }
      const btn = document.getElementById('ans-ai-match-btn');
      const st = document.getElementById('ans-ai-match-status');
      if (btn) btn.disabled = true;
      if (st) st.textContent = 'AI 智能对位中…（答案照抄原文，进度自动保存）';
      try {
        const r = await LLM.aiMatchAnswers(noAns, lastAnswerRaw, bank.sections,
          (done, total, got, si, sc) => {
            if (st) st.textContent = `AI 对位：${done}/${total} 批 · 已填 ${got} 个答案` + (sc > 1 ? `（答案原文分片 ${si}/${sc}）` : '');
          },
          (att, cool, why) => { if (st) st.textContent = `第 ${att}/4 次重试 · ${why || '网络波动'}${cool > 0 ? `，冷却 ${cool}s` : ''}`; },
          async (batch) => { for (const q of batch) if (q.answer) await DB.questionPut(q); });
        const left = noAns.filter(q => !q.answer).length;
        if (st) st.textContent = r.filled
          ? `✓ AI 智能对位填入 ${r.filled} 个答案${r.explained ? `（含 ${r.explained} 条解析）` : ''}` + (left ? `，剩 ${left} 题未在答案原文中找到` : '')
          : '答案原文中未找到更多答案；若原卷排版太乱，可到「范式导入」页用「文件 → AI 转范式」把整份原卷重排后再导入';
        toast(`AI 对位补了 ${r.filled} 个答案`);
        render();
      } catch (e) {
        if (st) st.textContent = '⚠ ' + e.message.slice(0, 100);
        if (btn) { btn.disabled = false; btn.textContent = '重试 AI 智能对位'; }
      }
    }

    // 方式二：AI 解答剩余题目（原卷没答案时的兜底；只解缺答案的题，可暂停，逐题落库不丢进度）
    if (noAns.length) {
      const aiBtn = document.getElementById('ans-ai-btn');
      const aiStatus = document.getElementById('ans-ai-status');
      const aiProg = document.getElementById('ans-ai-prog');
      const aiBar = document.getElementById('ans-ai-bar');
      const aiCtrl = document.getElementById('ans-ai-ctrl');
      const aiPause = document.getElementById('ans-ai-pause');
      let stop = false, aborter = null;
      aiPause.onclick = () => {
        stop = true;
        if (aborter) aborter.abort('paused');
        aiPause.disabled = true;
        aiPause.textContent = '⏸ 停止中…（正在中断当前请求）';
      };
      const saveQ = q => { DB.questionPut(q).catch(() => {}); };

      aiBtn.onclick = async () => {
        const todo = noAns.filter(q => !q.answer);
        if (!todo.length) return toast('没有缺答案的题了');
        const cfg = await LLM.getConfig();
        if (!cfg.apiKey) { toast('请先到「设置」配置 API Key'); return navigate('#/settings'); }

        // 费用预估确认（单价读「设置」页的输入/输出价，与实耗同一口径）
        const estBatches = Math.ceil(todo.length / 10);
        const estPrompt = estBatches * 900;
        const estCompletion = estBatches * 150;
        const estCost = LLM.costOf({ prompt_tokens: estPrompt, completion_tokens: estCompletion }, cfg).toFixed(3);
        const conc = Math.max(1, Math.min(4, parseInt(cfg.concurrency, 10) || 4));
        const capTxt = cfg.capYuan > 0 ? `\n单次费用上限 ¥${cfg.capYuan}（实耗达到即自动暂停）` : '';
        if (!await confirmDialog(
          `将让 AI 解答 ${todo.length} 道缺答案的题\n` +
          `约 ${estBatches} 批 · ${conc} 路并发\n` +
          `预估消耗：输入 ~${estPrompt} tok + 输出 ~${estCompletion} tok\n` +
          `预估费用：约 ¥${estCost}（按 ¥${cfg.priceIn}/¥${cfg.priceOut} 每百万 tok 估算，实际以账单为准）${capTxt}\n\n` +
          `解出的答案标「AI 解答·需核对」；「⏸ 暂停」立即中断当前请求，已解出的立即存库，之后再点按钮可续跑。`,
          { title: '开始 AI 解答？', confirmText: '开始' })) { aiStatus.textContent = '已取消（未调用 API）'; return; }

        stop = false;
        aborter = new AbortController();
        aiPause.disabled = false;
        aiPause.textContent = '⏸ 暂停';
        aiBtn.disabled = true;
        aiCtrl.style.display = '';
        aiProg.style.display = '';
        aiBar.style.width = '0%';
        aiStatus.textContent = `准备中…`;
        TC.start(`AI 解答 · ${todo.length} 题`);
        const t0 = Date.now();
        const solveTimer = setInterval(() => {
          const elapsed = Math.round((Date.now() - t0) / 1000);
          const timerEl = document.getElementById('solve-timer');
          if (timerEl) timerEl.textContent = `已等待 ${elapsed}s`;
        }, 1000);
        try {
          // === v1.8.7：解题改走 LLM.chat()，复用统一网络层（超时/重试/429 冷却/signal 中断） ===
          const BATCH = 10;
          const PROMPT = `你是答题专家。给下列题目补上正确答案。
请严格按照以下 JSON 格式输出，不要输出任何其他文字：
{"answers":[{"idx":0,"answer":"C"}]}
规则：
- idx 是输入里每题的序号（从0开始）
- 选择题 answer 为选项字母，如 "C" 或 "ACD"
- 判断题 answer 为 "对" 或 "错"
- 填空题 answer 为答案文本
- 只给答案，不要写解析
- 不确定的题不要猜，宁可不答
- 必须输出有效的 JSON，不要 markdown 代码块`;
          const batches = [];
          for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
          const total = batches.length;
          let solved = 0, done = 0, lastFailNote = '';
          const usage = { prompt_tokens: 0, completion_tokens: 0 };
          let stopReason = '';   // '' | 'paused' | 'cap'

          // 从模型返回里抠出 answers 数组（兼容 5 种返回格式，0/1 起始自动识别）
          const parseAnswers = raw => {
            if (!raw) return null;
            let obj = null;
            try {
              const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
              obj = JSON.parse(cleaned);
            } catch {
              const s = raw.indexOf('{'), e = raw.lastIndexOf('}');
              if (s >= 0 && e > s) try { obj = JSON.parse(raw.slice(s, e + 1)); } catch {}
            }
            if (!obj) return null;
            if (Array.isArray(obj.answers)) return obj.answers;
            if (Array.isArray(obj)) return obj;
            if (typeof obj === 'object') {
              const keys = Object.keys(obj);
              if (keys.length && keys.every(k => /^\d+$/.test(k))) {
                const nums = keys.map(Number).sort((a, b) => a - b);
                const oneBased = nums[0] === 1 && nums[nums.length - 1] === nums.length;
                return nums.map(n => ({ idx: oneBased ? n - 1 : n, answer: obj[String(n)] }));
              }
            }
            return null;
          };

          // 单批：一次请求 → 解析 → 立即入库（解出的先落库，暂停/中断不丢）
          const solveBatch = async batch => {
            const body = batch.map((q, i) => ({ idx: i, type: q.type, stem: String(q.stem || '').slice(0, 200), options: q.options || undefined }));
            const raw = await LLM.chat(
              [{ role: 'system', content: PROMPT }, { role: 'user', content: JSON.stringify(body) }],
              { signal: aborter ? aborter.signal : null, _solveMode: true }
            );
            const u = LLM.getLastUsage();
            if (u) {
              usage.prompt_tokens += u.prompt_tokens || 0;
              usage.completion_tokens += u.completion_tokens || 0;
            }
            const answers = parseAnswers(raw);
            if (!answers) {
              lastFailNote = 'JSON 解析失败: ' + String(raw).replace(/\s+/g, ' ').slice(0, 60);
              return 0;
            }
            for (const a of answers) {
              const q = batch[+a.idx];
              if (!q || q.answer) continue;
              let ans = String(a.answer || '').trim();
              if (!ans) continue;
              if (q.type === 'judge') {
                if (/^(对|正确|√|A|1)$/i.test(ans)) ans = 'A';
                else if (/^(错|错误|×|B|0)$/i.test(ans)) ans = 'B';
                else continue;
              } else if (q.options) {
                ans = ans.toUpperCase().replace(/[^A-Z]/g, '');
                if (!ans || [...ans].some(c => !q.options[c])) continue;
              } else {
                ans = ans.replace(/[。；;]\s*$/, '').trim();
                if (!ans || /^(略|见解析|无)$/.test(ans)) continue;
              }
              q.answer = ans;
              q.aiAnswer = true;
              solved++;
              saveQ(q);
            }
            return solved;
          };

          // 并发池：按设置里的「并发数」多路同时跑，暂停/费用上限立即收手
          const conc = Math.max(1, Math.min(4, parseInt(cfg.concurrency, 10) || 4));
          const updateProgress = () => {
            aiBar.style.width = (total ? Math.round(done / total * 100) : 0) + '%';
            aiStatus.textContent = stopReason === 'paused'
              ? `已暂停：已解出 ${solved} 题（已存库，点按钮可续跑）`
              : `AI 解答中：${done}/${total} 批 · 已解出 ${solved} 题`;
            TC.set(done, total, `已解出 ${solved} 题`);
          };
          let cursor = 0;
          const worker = async () => {
            while (!stop && !stopReason) {
              const i = cursor++;
              if (i >= total) return;
              try {
                await solveBatch(batches[i]);
              } catch (e) {
                if (e.aborted || (aborter && aborter.signal.aborted)) { stopReason = 'paused'; return; }
                lastFailNote = String(e.message || e).slice(0, 80);
              }
              done++;
              if (cfg.capYuan > 0 && LLM.costOf(usage, cfg) >= cfg.capYuan && !stopReason) stopReason = 'cap';
              updateProgress();
            }
          };
          updateProgress();
          await Promise.all(Array.from({ length: Math.min(conc, total) }, () => worker()));
          if (stop && !stopReason) stopReason = 'paused';

          aiBar.style.width = '100%';
          const left = todo.filter(q => !q.answer).length;
          const usedCost = LLM.costOf(usage, cfg).toFixed(3);
          const fin = stopReason === 'paused'
            ? `已暂停 · 已解出 ${solved} 题${left ? ` · 剩 ${left} 题` : ''}`
            : stopReason === 'cap'
              ? `触达费用上限 ¥${cfg.capYuan} · 已解出 ${solved} 题${left ? ` · 剩 ${left} 题` : ''}`
              : solved > 0
                ? `完成 · 解出 ${solved} 题${left ? ` · 剩 ${left} 题未解出` : ''}`
                : '解出 0 题';
          TC.finish(solved > 0, fin);
          if (solved > 0) {
            aiStatus.innerHTML = `✓ ${fin}<br><span style="font-size:12px;color:#aab2c5">本次实耗约 ¥${usedCost}（输入 ${usage.prompt_tokens} + 输出 ${usage.completion_tokens} tok）</span>`;
            toast(`AI 解出 ${solved} 题答案，请核对${left ? `，剩 ${left} 题未解出` : ''}`);
            render();
          } else {
            aiStatus.innerHTML = '⚠ 没解出任何答案<br>'
              + `<span style="font-size:12px;color:#aab2c5">原因：${escapeHtml(lastFailNote || '未知')}</span><br>`
              + '<span style="font-size:12px">请检查 API 配置是否正确</span>';
          }
        } catch (e) {
          aiStatus.textContent = '⚠ ' + String(e.message || e).slice(0, 140);
          TC.finish(false, '中断：' + String(e.message || e).slice(0, 60) + '（已解出的已存库）');
          toast('解答中断（已解出的已存库，可重试）');
        } finally {
          aborter = null;
          clearInterval(solveTimer); // 清除计时器
          aiBtn.disabled = false;
          aiCtrl.style.display = 'none';
          aiProg.style.display = 'none';
        }
      };
    }
  }

  async function pageQuizSetup() {
    topbar('开始练习');
    const banks = (await DB.bankList()).sort((a, b) => b.createdAt - a.createdAt);
    if (!banks.length) {
      $view().innerHTML = `<div class="empty" style="padding-top:40px">暂无题库<br>请先导入文件</div>`;
      return;
    }
    // 先给出加载反馈，再并行读取统计所需数据，避免点「练习」后旧页面停留不动。
    $view().innerHTML = '<div class="card setup-loading">正在统计可练题目…</div>';
    const prefPromise = setupPref();
    const starPromise = DB.starQuestions();
    const shufflePromise = prefShuffle();
    const bankData = {};
    const questionCache = {};
    await Promise.all(banks.map(async b => {
      const qs = await DB.questionsByBank(b.id);
      questionCache[b.id] = qs;
      const secCount = new Map();  // secIdx(字符串) -> 有答案题数
      const secTypes = new Map();  // secIdx(字符串) -> 题型集合（同名章节在列表里也要能分清）
      let ans = 0;
      for (const q of qs) {
        const k = String(q.secIdx ?? '');
        if (!secTypes.has(k)) secTypes.set(k, new Set());
        if (q.type) secTypes.get(k).add(q.type);
        if (q.answer) { ans++; secCount.set(k, (secCount.get(k) || 0) + 1); }
        else if (!secCount.has(k)) secCount.set(k, 0);
      }
      bankData[b.id] = { qs, ans, secCount, secTypes };
    }));
    const total = banks.reduce((s, b) => s + bankData[b.id].ans, 0);
    const [pref, starred, shufflePreferred] = await Promise.all([prefPromise, starPromise, shufflePromise]);
    const starCount = starred.filter(q => q.answer).length;
    if (!total) {
      $view().innerHTML = `<div class="empty" style="padding-top:40px">暂无带答案的题目<br>请先导入文件并在题库列表「补答案」</div>`;
      return;
    }

    // ---- 选择状态（默认取上次选择，没有记录才回到全选/全部章节） ----
    const validIds = new Set(banks.map(b => b.id));
    const savedBanks = (pref.banks || []).filter(id => validIds.has(id));
    const sel = new Set(savedBanks.length ? savedBanks : banks.map(b => b.id));  // 选中的题库
    const selSecs = new Set((pref.secs || []).filter(k => {
      const i = k.indexOf(':');
      if (i < 0) return false;
      const bid = k.slice(0, i), sidx = k.slice(i + 1);
      if (!sel.has(bid)) return false;
      const d = bankData[bid];
      return !!d && d.secCount.has(sidx);   // 章节被删掉/题库没了就自动丢掉
    }));
    let bankKw = '', secKw = '', exam = pref.mode === 'exam', timeMode = pref.time, examCountMode = pref.countMode;
    const initialOrder = pref.order || (shufflePreferred ? 'shuffle' : 'order');
    let setupTimer = null;
    /* 当前选择落库：改一次存一次（防抖 250ms，连点不会写爆）。
       注意快照要在点击当时抓——等定时器触发时页面可能已经切走、DOM 查不到按钮了 */
    const persistSetup = () => {
      const snap = {
        banks: [...sel],
        secs: [...selSecs],
        type: (document.querySelector('#seg-type .on') || {}).dataset?.v || 'all',
        order: (document.querySelector('#seg-order .on') || {}).dataset?.v || 'order',
        mode: exam ? 'exam' : 'learn',
        time: timeMode,
        minutes: parseInt((document.getElementById('exam-min') || {}).value, 10) || 60,
        countMode: examCountMode,
        count: parseInt((document.getElementById('exam-count') || {}).value, 10) || 50
      };
      clearTimeout(setupTimer);
      setupTimer = setTimeout(() => { saveSetupPref(snap); }, 250);
    };

    $view().innerHTML = `
      <div class="card setup-range-card">
        <div class="card-title">练习范围</div>
        <button class="scope-select" id="bank-open">
          <span class="scope-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></span>
          <span class="scope-copy"><b>题库</b><span id="bank-open-text"></span></span>
          <span class="scope-chevron">›</span>
        </button>
      </div>

      <div class="card setup-mode-card">
        <div class="card-title">练习模式</div>
        <div class="seg" id="seg-mode">
          <button data-v="learn" class="on">学习模式</button>
          <button data-v="exam">考试模式</button>
        </div>
        <div id="exam-opts" style="display:none;margin-top:12px">
          <div class="field"><span>考试题量</span>
            <div class="chips exam-count-chips" id="seg-count">
              <button class="chip" data-v="20">20 题</button>
              <button class="chip on" data-v="50">50 题</button>
              <button class="chip" data-v="100">100 题</button>
              <button class="chip" data-v="all">全部</button>
              <button class="chip" data-v="custom">自定义</button>
            </div>
          </div>
          <div class="field" id="exam-count-wrap" style="display:none"><span>自定义题量</span>
            <input type="number" id="exam-count" min="1" max="9999" value="50" inputmode="numeric">
          </div>
          <div class="muted small exam-plan-hint" id="exam-plan-hint"></div>
          <div class="field"><span>考试时长</span>
            <div class="seg" id="seg-time">
              <button data-v="auto" class="on">按 1 分钟/题</button>
              <button data-v="none">不限时</button>
              <button data-v="custom">自定义</button>
            </div>
          </div>
          <div class="field" id="exam-min-wrap" style="display:none"><span>时长（分钟）</span>
            <input type="number" id="exam-min" min="1" max="600" value="60" inputmode="numeric">
          </div>
          <div class="muted small">考试时不显示对错与解析，交卷后统一判分并查看错题解析。</div>
        </div>
      </div>

      <details class="card advanced-card" id="advanced-setup">
        <summary><b>高级设置</b><span id="advanced-summary">章节 · 题型 · 顺序</span><i>›</i></summary>
        <div class="advanced-body">
          <div class="advanced-field"><span>练习章节</span>
            <button class="scope-select compact" id="sec-open">
              <span class="scope-copy"><b>章节范围</b><span id="sec-open-text"></span></span>
              <span class="scope-chevron">›</span>
            </button>
          </div>
          <div class="advanced-field"><span>题型</span>
            <div class="seg" id="seg-type">
              <button data-v="all" class="on">全部</button>
              <button data-v="choice">选择/判断</button>
              <button data-v="fill">填空</button>
            </div>
            <div class="muted small" id="type-hint"></div>
            <button class="type-action" id="type-action" type="button" style="display:none">去补答案 ›</button>
          </div>
          <div class="advanced-field"><span>题目顺序</span>
            <div class="seg" id="seg-order">
              <button data-v="order" class="on">顺序</button>
              <button data-v="shuffle">随机</button>
            </div>
            <div class="muted small">随机会同时打乱题目和选项顺序，答案自动换算。</div>
          </div>
        </div>
      </details>

      <button class="btn primary big setup-start" id="start-quiz"></button>
      <div class="setup-secondary">
        <button class="btn ghost" onclick="App.navigate('#/wrong-setup')">错题重做</button>
        ${starCount ? `<button class="btn ghost" onclick="App.navigate('#/star-setup')">收藏重练（${starCount}）</button>` : ''}
      </div>

      <div id="sec-sheet" class="pick-sheet" style="display:none">
        <div class="pick-mask" id="sec-mask"></div>
        <div class="pick-panel">
          <div class="pick-grip"></div>
          <div class="pick-head">
            <b>选择章节</b>
            <span class="muted small" id="sec-sum"></span>
            <button class="btn primary" id="sec-sheet-done" style="padding:8px 16px">完成</button>
          </div>
          <div class="pick-tools">
            <input id="sec-search" class="search-input" placeholder="搜索章节 / 题型 / 题库名…">
            <div class="chips" style="margin-top:8px">
              <button class="chip" id="sec-sheet-clear">清空（=全部章节）</button>
              <button class="chip" id="sec-expand-all">全部展开</button>
              <button class="chip" id="sec-fold-all">全部折叠</button>
            </div>
          </div>
          <div class="pick-body" id="sec-area"></div>
          <div class="pick-foot"><button class="btn primary big" id="sec-confirm">完成</button></div>
        </div>
      </div>

      <div id="bank-sheet" class="pick-sheet" style="display:none">
        <div class="pick-mask" id="bank-mask"></div>
        <div class="pick-panel">
          <div class="pick-grip"></div>
          <div class="pick-head">
            <b>选择题库</b>
            <span class="muted small" id="bank-sum"></span>
            <button class="btn primary" id="bank-sheet-done" style="padding:8px 16px">完成</button>
          </div>
          <div class="pick-tools">
            <input id="setup-search" class="search-input" placeholder="搜索题库名称…">
            <div class="chips" id="pick-tools" style="margin-top:8px">
              <button class="chip" data-act="all">全选</button>
              <button class="chip" data-act="none">清空</button>
              <button class="chip" data-act="ans">只选有答案的库</button>
            </div>
          </div>
          <div class="pick-body" id="bank-pick"></div>
          <div class="pick-foot"><button class="btn primary big" id="bank-confirm">完成</button></div>
        </div>
      </div>`;

    const bankPickEl = document.getElementById('bank-pick');
    const bankSheet = document.getElementById('bank-sheet');
    const secSheet = document.getElementById('sec-sheet');
    const secArea = document.getElementById('sec-area');
    const secOpenBtn = document.getElementById('sec-open');
    const startBtn = document.getElementById('start-quiz');
    const bankSumEl = document.getElementById('bank-sum');
    const secSumEl = document.getElementById('sec-sum');
    /* v1.8.37：选择器改成市面 App 常见的样子——整屏底部面板（88vh）+ 顶部搜索 + 列表行 + 底部大按钮；
       打开时锁住后面页面滚动，列表滑到底也不会把页面带着滑（误触就是这么来的）。 */
    const openBankSheet = () => { bankSheet.style.display = ''; setInlineLock(true); renderBanks(); };
    const closeBankSheet = () => { bankSheet.style.display = 'none'; setInlineLock(false); };
    const openSecSheet = () => { secSheet.style.display = ''; setInlineLock(true); renderSecs(); };
    const closeSecSheet = () => { secSheet.style.display = 'none'; setInlineLock(false); };
    document.getElementById('bank-open').onclick = openBankSheet;
    document.getElementById('bank-mask').onclick = closeBankSheet;
    document.getElementById('bank-sheet-done').onclick = closeBankSheet;
    document.getElementById('bank-confirm').onclick = closeBankSheet;
    document.getElementById('sec-mask').onclick = closeSecSheet;
    document.getElementById('sec-sheet-done').onclick = closeSecSheet;
    document.getElementById('sec-confirm').onclick = closeSecSheet;

    /* ---- 题库勾选（列表行 + 搜索，不再只显示 6 个） ---- */
    function bankSummary() {
      if (bankSumEl) bankSumEl.textContent = sel.size === banks.length ? `全选（${banks.length}）` : `已选 ${sel.size}/${banks.length}`;
      const c = document.getElementById('bank-confirm');
      if (c) c.textContent = sel.size === banks.length ? `完成（全部 ${banks.length} 个题库）` : `完成（已选 ${sel.size} 个题库）`;
      document.getElementById('bank-open-text').textContent = sel.size === banks.length
        ? `全部 ${banks.length} 个题库`
        : `已选 ${sel.size}/${banks.length} 个题库`;
    }
    function renderBanks() {
      const kw = bankKw.trim().toLowerCase();
      const arr = banks.filter(b => !kw || String(b.name).toLowerCase().includes(kw));
      bankPickEl.innerHTML = arr.length ? arr.map(b => {
        const d = bankData[b.id];
        const on = sel.has(b.id);
        return `<label class="pick-row${on ? ' on' : ''}">
          <input type="checkbox" value="${b.id}" ${on ? 'checked' : ''}>
          <span class="nm">${escapeHtml(b.name)}</span>
          <span class="cnt">${d.ans}${d.ans !== b.count ? ' / ' + b.count : ''} 题</span>
        </label>`;
      }).join('') : '<div class="muted small" style="padding:18px 0">没有匹配的题库</div>';
      bankPickEl.querySelectorAll('input').forEach(i => {
        i.onchange = () => {
          i.checked ? sel.add(i.value) : sel.delete(i.value);
          const row = i.closest('.pick-row');
          if (row) row.classList.toggle('on', i.checked);
          persistSetup(); bankSummary(); refresh();
        };
      });
      bankSummary();
    }

    /* ---- 章节勾选（按库分组、整行勾选；不选 = 全部章节） ---- */
    const secFolded = new Set();   // 记住用户在弹层里折叠了哪些库（默认全展开）
    const secTypeNames = { single: '单选题', multi: '多选题', judge: '判断题', fill: '填空题' };
    function rowType(d, key, preferred) {
      if (preferred && secTypeNames[preferred]) return secTypeNames[preferred];
      const types = d.secTypes.get(key) || new Set();
      return types.size === 1 ? (secTypeNames[[...types][0]] || '综合题') : '综合题';
    }
    function updateSecGroupHead(grp) {
      if (!grp) return;
      const boxes = grp.querySelectorAll('input[data-sec]');
      let picked = 0;
      boxes.forEach(b => { if (b.checked) picked++; });
      const lab = grp.querySelector('.pick-group-head .muted.small');
      if (lab) lab.textContent = picked ? `已选 ${picked}/${boxes.length}` : `${boxes.length} 章`;
      const btn = grp.querySelector('button[data-bank]');
      if (btn) btn.textContent = (boxes.length && picked === boxes.length) ? '全清' : '全选';
    }
    function updateSecSummary() {
      if (secSumEl) secSumEl.textContent = selSecs.size ? `已选 ${selSecs.size} 章` : '全部章节';
      const c = document.getElementById('sec-confirm');
      if (c) c.textContent = selSecs.size ? `完成（已选 ${selSecs.size} 个章节）` : '完成（全部章节）';
      document.getElementById('sec-open-text').textContent = selSecs.size ? `已选 ${selSecs.size} 个章节` : '全部章节';
    }
    function renderSecs() {
      const kw = secKw.trim().toLowerCase();
      const parts = [];
      for (const b of banks) {
        if (!sel.has(b.id)) continue;
        const d = bankData[b.id];
        const list = (b.sections || []).filter(s => d.secCount.has(String(s.secIdx)));
        const hasNoSec = d.secCount.has('');
        if (!list.length && !hasNoSec) continue;
        const rows = list.map(s => ({
          key: b.id + ':' + s.secIdx,
          title: s.title || `第 ${s.secIdx} 节`,
          type: rowType(d, String(s.secIdx), s.type),
          n: d.secCount.get(String(s.secIdx)) || 0
        }));
        if (hasNoSec) rows.push({ key: b.id + ':', title: '未分节（没有章节信息的题）', type: rowType(d, '', null), n: d.secCount.get('') || 0 });
        const bankHit = kw && String(b.name).toLowerCase().includes(kw);
        const shown = kw ? rows.filter(r => bankHit || String(r.title + ' ' + r.type).toLowerCase().includes(kw)) : rows;
        if (!shown.length) continue;
        const picked = rows.filter(r => selSecs.has(r.key)).length;
        const folded = !kw && secFolded.has(b.id);
        parts.push(`
          <div class="pick-group" data-bid="${b.id}">
            <div class="pick-group-head">
              <button class="sec-toggle" data-fold="${b.id}">${folded ? '▸' : '▾'}</button>
              <b>${escapeHtml(b.name)}</b>
              <span class="muted small">${picked ? `已选 ${picked}/${rows.length}` : `${rows.length} 章`}</span>
              <button class="chip" data-bank="${b.id}">${picked === rows.length && rows.length ? '全清' : '全选'}</button>
            </div>
            ${folded ? '' : `<div class="sec-rows">${shown.map(r => `
              <label class="pick-row${selSecs.has(r.key) ? ' on' : ''}">
                <input type="checkbox" data-sec="${escapeHtml(r.key)}" ${selSecs.has(r.key) ? 'checked' : ''}>
                <span class="nm"><span class="pick-title">${escapeHtml(r.title)}</span>${r.type && !r.title.includes(r.type) ? `<span class="pick-sub">${escapeHtml(r.type)}</span>` : ''}</span>
                <span class="cnt">${r.n} 题</span>
              </label>`).join('')}</div>`}
          </div>`);
      }
      secArea.innerHTML = parts.length ? parts.join('') : '<div class="muted small" style="padding:18px 0">所选题库没有章节信息（可按题库整体练习）</div>';
      secArea.querySelectorAll('button[data-fold]').forEach(btn => {
        btn.onclick = () => {
          const bid = btn.dataset.fold;
          secFolded.has(bid) ? secFolded.delete(bid) : secFolded.add(bid);
          renderSecs();
        };
      });
      // 勾选章节：只更新这一行的状态与分组小计，不整页重排（几十上百行时不卡）
      secArea.querySelectorAll('input[data-sec]').forEach(box => {
        box.onchange = () => {
          const key = box.dataset.sec;
          box.checked ? selSecs.add(key) : selSecs.delete(key);
          const row = box.closest('.pick-row');
          if (row) row.classList.toggle('on', box.checked);
          updateSecGroupHead(box.closest('.pick-group'));
          updateSecSummary();
          persistSetup(); refresh();
        };
      });
      // 整库全选/清空
      secArea.querySelectorAll('button[data-bank]').forEach(btn => {
        btn.onclick = () => {
          const bid = btn.dataset.bank;
          const grp = btn.closest('.pick-group');
          const boxes = [...(grp ? grp.querySelectorAll('input[data-sec]') : [])];
          const allOn = boxes.length > 0 && boxes.every(b => b.checked);
          boxes.forEach(b => {
            b.checked = !allOn;
            b.checked ? selSecs.add(b.dataset.sec) : selSecs.delete(b.dataset.sec);
            const row = b.closest('.pick-row');
            if (row) row.classList.toggle('on', b.checked);
          });
          updateSecGroupHead(grp);
          updateSecSummary();
          persistSetup(); refresh();
        };
      });
      updateSecSummary();
    }

    function rawType() { return document.querySelector('#seg-type .on').dataset.v; }
    function curFilter() {
      const raw = rawType();
      return raw === 'all' ? 'answered' : raw + '|answered';
    }
    function scopeStats() {
      const raw = rawType();
      let ready = 0, fillReady = 0, fillMissing = 0, fillBankId = null;
      for (const b of banks) {
        if (!sel.has(b.id)) continue;
        for (const q of bankData[b.id].qs) {
          if (selSecs.size && !selSecs.has(q.bankId + ':' + String(q.secIdx ?? ''))) continue;
          const isFill = q.type === 'fill';
          const isChoice = q.type === 'single' || q.type === 'multi' || q.type === 'judge';
          if (isFill) {
            if (q.answer) fillReady++;
            else { fillMissing++; if (!fillBankId) fillBankId = b.id; }
          }
          if (!q.answer) continue;  // 练习只用有答案的题
          if (raw === 'choice' && !isChoice) continue;
          if (raw === 'fill' && !isFill) continue;
          ready++;
        }
      }
      return { ready, fillReady, fillMissing, fillBankId };
    }
    function countAvail() { return scopeStats().ready; }
    function curExamSize(available) {
      if (!exam || examCountMode === 'all') return available;
      const wanted = examCountMode === 'custom'
        ? parseInt(document.getElementById('exam-count').value, 10) || 50
        : parseInt(examCountMode, 10) || 50;
      return Math.max(0, Math.min(available, wanted));
    }
    function curMinutes(n) {
      if (!exam) return 0;
      if (timeMode === 'none') return 0;
      if (timeMode === 'custom') return Math.max(1, Math.min(600, parseInt(document.getElementById('exam-min').value, 10) || 60));
      return Math.max(1, n);   // 1 分钟/题
    }
    function refresh() {
      const raw = rawType();
      const stats = scopeStats();
      const n = stats.ready;
      const examSize = curExamSize(n);
      const mins = curMinutes(examSize);
      const emptyText = raw === 'fill'
        ? (stats.fillMissing ? '填空题缺答案，补完后可练' : '当前范围没有填空题')
        : '该筛选下没有可练的题（或都缺答案）';
      startBtn.textContent = examSize
        ? `开始${exam ? '考试' : '练习'}（${examSize} 题${exam && mins ? ` · ${mins} 分钟` : exam ? ' · 不限时' : ''}）`
        : emptyText;
      startBtn.disabled = !examSize;
      document.getElementById('exam-plan-hint').textContent = exam
        ? `从当前 ${n} 题中${examSize < n ? `抽取 ${examSize} 题` : `使用全部 ${examSize} 题`}，章节尽量均衡，题型按可出题量占比分配。`
        : '';
      renderTypeHint(stats, raw);
      const typeText = { all: '全部题型', choice: '选择/判断', fill: '填空题' }[raw] || '全部题型';
      const orderText = document.querySelector('#seg-order .on').dataset.v === 'shuffle' ? '随机' : '顺序';
      document.getElementById('advanced-summary').textContent = `${selSecs.size ? `${selSecs.size} 章` : '全部章节'} · ${typeText} · ${orderText}`;
    }
    function renderTypeHint(stats, raw) {
      const hint = document.getElementById('type-hint');
      if (raw === 'fill') {
        hint.textContent = stats.fillReady
          ? `可练填空 ${stats.fillReady} 题${stats.fillMissing ? ` · 另有 ${stats.fillMissing} 题缺答案` : ''}`
          : stats.fillMissing
            ? `当前范围有 ${stats.fillMissing} 道填空题，但都缺答案，补完后才能练习`
            : '当前范围没有填空题，请更换题库或章节';
      } else if (raw === 'choice') {
        hint.textContent = `当前范围可练选择/判断 ${stats.ready} 题`;
      } else {
        hint.textContent = `当前范围可练 ${stats.ready} 题 · 其中填空 ${stats.fillReady} 题`;
      }
      const action = document.getElementById('type-action');
      const showAction = raw === 'fill' && stats.fillMissing > 0 && stats.fillBankId;
      action.style.display = showAction ? 'inline-flex' : 'none';
      action.textContent = showAction ? `去补 ${stats.fillMissing} 道填空答案 ›` : '';
      action.onclick = showAction ? () => navigate('#/answers/' + stats.fillBankId) : null;
    }

    /* ---- 交互绑定 ---- */
    const searchEl = document.getElementById('setup-search');
    searchEl.oninput = () => { bankKw = searchEl.value; renderBanks(); };
    document.getElementById('pick-tools').onclick = (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      if (b.dataset.act === 'all') banks.forEach(x => sel.add(x.id));
      else if (b.dataset.act === 'none') sel.clear();
      else banks.forEach(x => { if (bankData[x.id].ans) sel.add(x.id); });
      renderBanks(); persistSetup(); refresh();
    };
    /* ---- 章节选择：底部整屏面板（默认全展开，可搜索、可整库全选） ---- */
    secOpenBtn.onclick = openSecSheet;
    const secSearchEl = document.getElementById('sec-search');
    secSearchEl.oninput = () => { secKw = secSearchEl.value; renderSecs(); };
    document.getElementById('sec-expand-all').onclick = () => { secFolded.clear(); renderSecs(); };
    document.getElementById('sec-fold-all').onclick = () => { banks.forEach(b => secFolded.add(b.id)); renderSecs(); };
    document.getElementById('sec-sheet-clear').onclick = () => {
      selSecs.clear(); renderSecs(); persistSetup(); refresh();
    };
    const segType = document.getElementById('seg-type');
    const segOrder = document.getElementById('seg-order');
    const segMode = document.getElementById('seg-mode');
    const segTime = document.getElementById('seg-time');
    const segCount = document.getElementById('seg-count');
    const setSeg = (seg, v) => {
      if (!seg || v == null) return;
      seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === v));
    };
    /* 还原上次选择；首帧只渲染一次，避免默认页面与恢复页面连续重排。 */
    setSeg(segType, pref.type || 'all');
    setSeg(segOrder, initialOrder);
    setSeg(segMode, pref.mode);
    setSeg(segTime, pref.time);
    setSeg(segCount, pref.countMode);
    exam = pref.mode === 'exam';
    timeMode = pref.time;
    examCountMode = pref.countMode;
    document.getElementById('exam-opts').style.display = exam ? '' : 'none';
    document.getElementById('exam-min-wrap').style.display = timeMode === 'custom' ? '' : 'none';
    document.getElementById('exam-count-wrap').style.display = examCountMode === 'custom' ? '' : 'none';
    const minEl = document.getElementById('exam-min');
    if (minEl) minEl.value = pref.minutes;
    const countEl = document.getElementById('exam-count');
    if (countEl) countEl.value = pref.count;
    [[segType], [segOrder], [segMode], [segTime], [segCount]].forEach(([seg]) => {
      seg.onclick = (e) => {
        const b = e.target.closest('button'); if (!b) return;
        seg.querySelectorAll('button').forEach(x => x.classList.remove('on'));
        b.classList.add('on');
        if (seg === segOrder) savePrefShuffle(b.dataset.v === 'shuffle');   // 记住顺序偏好（题库直开也生效）
        if (seg === segMode) {
          exam = b.dataset.v === 'exam';
          document.getElementById('exam-opts').style.display = exam ? '' : 'none';
        }
        if (seg === segTime) {
          timeMode = b.dataset.v;
          document.getElementById('exam-min-wrap').style.display = timeMode === 'custom' ? '' : 'none';
        }
        if (seg === segCount) {
          examCountMode = b.dataset.v;
          document.getElementById('exam-count-wrap').style.display = examCountMode === 'custom' ? '' : 'none';
        }
        persistSetup();
        refresh();
      };
    });
    document.getElementById('exam-min').oninput = () => { persistSetup(); refresh(); };
    document.getElementById('exam-count').oninput = () => { persistSetup(); refresh(); };

    startBtn.onclick = async () => {
      const ids = [...sel];
      if (!ids.length) return toast('请至少选择一个题库');
      persistSetup();   // 开始前把当前选择落库（下次进页面照旧）
      const shuffle = segOrder.querySelector('.on').dataset.v === 'shuffle';
      const n = countAvail();
      const examSize = curExamSize(n);
      const mins = curMinutes(examSize);
      if (!await guardUnfinishedSession()) return;
      session = await QuizBuilder.fromBanks(ids, {
        shuffle,
        filterType: curFilter(),
        secKeys: selSecs,
        exam,
        minutes: mins,
        questionCache,
        examSize
      });
      if (!session.total) return toast('该筛选下没有可练的题（可能都缺答案）');
      if (exam) toast(mins ? `考试开始 · ${mins} 分钟` : '考试开始 · 不限时');
      navigate('#/quiz');
    };

    renderBanks();
    renderSecs();
    refresh();
  }

  async function wrongRedo() {
    if (!await guardUnfinishedSession()) return;
    session = await QuizBuilder.wrongRedo();
    if (!session.total) return toast('没有错题');
    navigate('#/quiz');
  }

  async function starRedo() {
    const qs = (await DB.starQuestions()).filter(q => q.answer);
    if (!qs.length) return toast('收藏的题都缺答案');
    if (!await guardUnfinishedSession()) return;
    session = new QuizSession(qs, { shuffle: true, mode: 'star' });
    navigate('#/quiz');
  }

  /* ================= 页面：错题重做 / 收藏重练 范围选择 =================
     与「开始练习」同风格：按题库分类勾选范围 + 题型/模式/顺序，替代旧的"一键全量开练" */
  async function pageReviewSetup(kind) {
    const isWrong = kind === 'wrong';
    topbar(isWrong ? '错题重做' : '收藏重练', isWrong ? '#/wrong' : '#/star');
    const [banks, rawPool, preferredShuffle] = await Promise.all([
      DB.bankList(), isWrong ? DB.wrongQuestions() : DB.starQuestions(), prefShuffle()
    ]);
    const bankName = new Map(banks.map(b => [b.id, b.name]));
    const pool = (isWrong ? rawPool : rawPool.filter(q => q.answer)).filter(q => bankName.has(q.bankId));
    if (!pool.length) {
      $view().innerHTML = `<div class="empty" style="padding-top:40px">${isWrong ? '没有错题<br>继续保持！' : '还没有能练的收藏题<br><span class="muted small">收藏的题补上答案后可在这里重练</span>'}</div>`;
      return;
    }
    const cnt = new Map();               // bankId -> 可练题数
    for (const q of pool) cnt.set(q.bankId, (cnt.get(q.bankId) || 0) + 1);
    const list = banks.filter(b => cnt.has(b.id));
    const sel = new Set(list.map(b => b.id));
    let filterType = 'all', exam = false, timeMode = 'auto', shuffle = preferredShuffle;
    /* 章节筛选（v1.8.13）：selSecs 空 = 全部章节；分组默认折叠 */
    const selSecs = new Set();
    const secExp = new Set();
    const secMeta = new Map();          // "bankId:secIdx" -> { bankId, secIdx, n }
    for (const q of pool) {
      const s = String(q.secIdx ?? '');
      const k = q.bankId + ':' + s;
      const m = secMeta.get(k) || { bankId: q.bankId, secIdx: s, n: 0 };
      m.n++; secMeta.set(k, m);
    }
    const secTitle = new Map();
    for (const b of banks) for (const s of (b.sections || [])) secTitle.set(b.id + ':' + String(s.secIdx), s.title);

    $view().innerHTML = `
      <div class="card setup-range-card">
        <div class="card-title">${isWrong ? '错题范围' : '收藏范围'} <span class="muted small">共 ${pool.length} 题</span></div>
        <button class="scope-select" id="rv-open">
          <span class="scope-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5V6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></span>
          <span class="scope-copy"><span id="rv-open-title">全部题库</span><small id="rv-open-sub"></small></span><span class="scope-chevron">›</span>
        </button>
      </div>
      <div class="card setup-mode-card">
        <div class="card-title">练习模式</div>
        <div class="seg" id="rv-mode">
          <button data-v="learn" class="on">学习模式</button>
          <button data-v="exam">考试模式</button>
        </div>
        <div id="rv-exam-opts" style="display:none;margin-top:12px">
          <div class="field"><span>考试时长</span>
            <div class="seg" id="rv-time">
              <button data-v="auto" class="on">按 1 分钟/题</button>
              <button data-v="none">不限时</button>
              <button data-v="custom">自定义</button>
            </div>
          </div>
          <div class="field" id="rv-min-wrap" style="display:none"><span>时长（分钟）</span>
            <input type="number" id="rv-min" min="1" max="600" value="60" inputmode="numeric">
          </div>
          <div class="muted small">考试时不显示对错与解析，交卷后统一判分。</div>
        </div>
      </div>
      <details class="card advanced-card" id="rv-advanced">
        <summary><b>高级设置</b><span id="rv-advanced-summary">全部章节 · 全部题型 · 随机</span><i>›</i></summary>
        <div class="advanced-body">
          <div class="advanced-field">
            <div class="field-label">练习章节</div>
            <button class="scope-select compact" id="rv-sec-open">
              <span class="scope-copy"><span id="rv-sec-title">全部章节</span><small>只练习勾选章节</small></span><span class="scope-chevron">›</span>
            </button>
          </div>
          <div class="advanced-field"><div class="field-label">题型</div>
            <div class="seg" id="rv-type">
              <button data-v="all" class="on">全部</button>
              <button data-v="choice">选择/判断</button>
              <button data-v="fill">填空</button>
            </div>
            <div class="muted small" id="rv-type-hint"></div>
          </div>
          <div class="advanced-field"><div class="field-label">题目顺序</div>
            <div class="seg" id="rv-order">
              <button data-v="order" ${shuffle ? '' : 'class="on"'}>顺序</button>
              <button data-v="shuffle" ${shuffle ? 'class="on"' : ''}>随机</button>
            </div>
            <div class="muted small">随机会同时打乱题目和选项顺序，答案自动换算。</div>
          </div>
        </div>
      </details>
      <button class="btn primary big setup-start" id="rv-start"></button>

      <div id="rv-sheet" class="pick-sheet" style="display:none">
        <div id="rv-mask" class="pick-mask"></div>
        <div class="pick-panel">
          <div class="pick-grip"></div>
          <div class="pick-head"><b>选择题库</b><span class="muted small" id="rv-pick-count"></span></div>
          <div class="pick-tools"><div class="chips"><button class="chip" id="rv-tools-all">全选</button><button class="chip" id="rv-tools-none">清空</button></div></div>
          <div id="rv-pick" class="pick-body"></div>
          <div class="pick-foot"><button class="btn primary big" id="rv-done">完成</button></div>
        </div>
      </div>

      <div id="rv-sec-sheet" class="pick-sheet" style="display:none">
        <div id="rv-sec-mask" class="pick-mask"></div>
        <div class="pick-panel">
          <div class="pick-grip"></div>
          <div class="pick-head"><b>选择章节</b><span class="muted small">按题库分组</span></div>
          <div class="pick-tools"><button class="chip" id="rv-sec-clear">清空（即全部章节）</button></div>
          <div id="rv-sec-area" class="pick-body"></div>
          <div class="pick-foot"><button class="btn primary big" id="rv-sec-done">完成</button></div>
        </div>
      </div>`;

    const pickEl = document.getElementById('rv-pick');
    const startBtn = document.getElementById('rv-start');
    const rvOpenBtn = document.getElementById('rv-open');
    const rvSheet = document.getElementById('rv-sheet');

    const matchType = q => filterType === 'all' ? true
      : filterType === 'choice' ? (q.type === 'single' || q.type === 'multi' || q.type === 'judge')
      : q.type === 'fill';
    const matchSec = q => !selSecs.size || selSecs.has(q.bankId + ':' + String(q.secIdx ?? ''));

    function renderPick() {
      pickEl.innerHTML = list.map(b => `
        <label class="pick-row ${sel.has(b.id) ? 'on' : ''}"><input type="checkbox" value="${b.id}" ${sel.has(b.id) ? 'checked' : ''}>
          <span class="nm">${escapeHtml(bankName.get(b.id))}<span class="pick-sub">${sel.has(b.id) ? '已选' : '未选'}</span></span>
          <span class="cnt">${cnt.get(b.id)} 题</span>
        </label>`).join('');
      document.getElementById('rv-pick-count').textContent = `已选 ${sel.size}/${list.length}`;
      pickEl.querySelectorAll('input').forEach(i => {
        i.onchange = () => { i.checked ? sel.add(i.value) : sel.delete(i.value); renderPick(); refresh(); };
      });
      document.getElementById('rv-open-title').textContent = sel.size === list.length
        ? `全部 ${list.length} 个题库`
        : `已选 ${sel.size}/${list.length} 个题库`;
    }
    function countAvail() { return pool.filter(q => sel.has(q.bankId) && matchType(q) && matchSec(q)).length; }
    function curMinutes(n) {
      if (!exam || timeMode === 'none') return 0;
      if (timeMode === 'custom') return Math.max(1, Math.min(600, parseInt(document.getElementById('rv-min').value, 10) || 60));
      return Math.max(1, n);             // 按 1 分钟/题
    }
    function refresh() {
      const n = countAvail();
      const mins = curMinutes(n);
      startBtn.textContent = n
        ? `开始${isWrong ? '重做' : '重练'}（${n} 题${exam && mins ? ` · ${mins} 分钟` : exam ? ' · 不限时' : ''}）`
        : '该范围没有可练的题';
      startBtn.disabled = !n;
      document.getElementById('rv-open-sub').textContent = `已选 ${sel.size}/${list.length} 个题库 · 当前可练 ${n} 题`;
      document.getElementById('rv-type-hint').textContent = `当前范围可练 ${n} 题`;
      const typeText = { all: '全部题型', choice: '选择/判断', fill: '填空题' }[filterType];
      document.getElementById('rv-advanced-summary').textContent = `${selSecs.size ? `${selSecs.size} 章` : '全部章节'} · ${typeText} · ${shuffle ? '随机' : '顺序'}`;
    }
    /* 题库选择：默认全选，不强制弹窗；点范围卡后再打开底部弹层。 */
    document.getElementById('rv-tools-all').onclick = () => { list.forEach(x => sel.add(x.id)); renderPick(); refresh(); };
    document.getElementById('rv-tools-none').onclick = () => { sel.clear(); renderPick(); refresh(); };
    rvOpenBtn.onclick = () => { rvSheet.style.display = ''; };
    document.getElementById('rv-mask').onclick = () => { rvSheet.style.display = 'none'; };
    document.getElementById('rv-done').onclick = () => { rvSheet.style.display = 'none'; };

    /* ---- 章节选择弹层（v1.8.13）：按库分组、默认折叠，点库头展开；清空 = 全部章节 ---- */
    const rvSecArea = document.getElementById('rv-sec-area');
    const rvSecOpenBtn = document.getElementById('rv-sec-open');
    const rvSecSheet = document.getElementById('rv-sec-sheet');
    function renderRvSecs() {
      const parts = [];
      for (const b of list) {
        if (!sel.has(b.id)) continue;
        const secs = [...secMeta.values()].filter(m => m.bankId === b.id);
        if (!secs.length) continue;
        const picked = secs.filter(m => selSecs.has(b.id + ':' + m.secIdx)).length;
        const folded = !secExp.has(b.id);
        parts.push(`
          <div class="sec-pick">
            <div class="sec-pick-head">
              <button class="sec-toggle" data-rvfold="${b.id}" title="${folded ? '展开本章节' : '折叠本章节'}">${folded ? '▸' : '▾'}</button>
              <b>${escapeHtml(bankName.get(b.id))}</b>
              <span class="muted small">${picked ? `已选 ${picked}/${secs.length}` : `${secs.length} 章`}</span>
              <button class="chip" data-rvbank="${b.id}">全选/清空</button>
            </div>
            ${folded ? '' : `<div class="chips">
              ${secs.map(m => {
                const key = b.id + ':' + m.secIdx;
                return `<button class="chip ${selSecs.has(key) ? 'on' : ''}" data-rvsec="${key}" title="${escapeHtml(secTitle.get(key) || '')}">${escapeHtml(secTitle.get(key) || (m.secIdx === '' ? '未分节' : `第 ${m.secIdx} 章`))}（${m.n}）</button>`;
              }).join('')}
            </div>`}
          </div>`);
      }
      rvSecArea.innerHTML = parts.join('') || '<div class="muted small" style="padding:12px 0">当前题库没有章节信息，章节筛选不可用</div>';
      rvSecArea.querySelectorAll('button[data-rvfold]').forEach(btn => {
        btn.onclick = () => { const bid = btn.dataset.rvfold; secExp.has(bid) ? secExp.delete(bid) : secExp.add(bid); renderRvSecs(); };
      });
      rvSecArea.querySelectorAll('button[data-rvbank]').forEach(btn => {
        btn.onclick = () => {
          const bid = btn.dataset.rvbank;
          const keys = [...secMeta.values()].filter(m => m.bankId === bid).map(m => bid + ':' + m.secIdx);
          const all = keys.every(k => selSecs.has(k));
          keys.forEach(k => all ? selSecs.delete(k) : selSecs.add(k));
          renderRvSecs(); refresh();
        };
      });
      rvSecArea.querySelectorAll('button[data-rvsec]').forEach(btn => {
        btn.onclick = () => { const k = btn.dataset.rvsec; selSecs.has(k) ? selSecs.delete(k) : selSecs.add(k); renderRvSecs(); refresh(); };
      });
      document.getElementById('rv-sec-title').textContent = selSecs.size ? `已选 ${selSecs.size} 个章节` : '全部章节';
    }
    rvSecOpenBtn.onclick = () => { renderRvSecs(); rvSecSheet.style.display = ''; };
    document.getElementById('rv-sec-mask').onclick = () => { rvSecSheet.style.display = 'none'; };
    document.getElementById('rv-sec-done').onclick = () => { rvSecSheet.style.display = 'none'; };
    document.getElementById('rv-sec-clear').onclick = () => { selSecs.clear(); renderRvSecs(); refresh(); };
    [[document.getElementById('rv-type'), v => filterType = v],
     [document.getElementById('rv-time'), v => { timeMode = v; document.getElementById('rv-min-wrap').style.display = v === 'custom' ? '' : 'none'; }]]
      .forEach(([seg, set]) => {
        seg.onclick = e => {
          const b = e.target.closest('button[data-v]'); if (!b) return;
          seg.querySelectorAll('button').forEach(x => x.classList.remove('on'));
          b.classList.add('on'); set(b.dataset.v); refresh();
        };
      });
    document.getElementById('rv-mode').onclick = e => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      document.getElementById('rv-mode').querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      exam = b.dataset.v === 'exam';
      document.getElementById('rv-exam-opts').style.display = exam ? '' : 'none';
      refresh();
    };
    document.getElementById('rv-min').addEventListener('input', refresh);
    document.getElementById('rv-order').onclick = e => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      document.getElementById('rv-order').querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on'); shuffle = b.dataset.v === 'shuffle';
      savePrefShuffle(shuffle);   // 记住顺序偏好（题库直开也生效）
      refresh();
    };
    startBtn.onclick = () => {
      const qs = pool.filter(q => sel.has(q.bankId) && matchType(q) && matchSec(q));
      if (!qs.length) return toast('该范围没有可练的题');
      guardUnfinishedSession().then(go => {
        if (!go) return;
        session = new QuizSession(qs, { shuffle, exam, minutes: curMinutes(qs.length), mode: isWrong ? 'wrong' : 'star' });
        navigate('#/quiz');
      });
    };
    renderPick(); refresh();
  }
  async function pageQuiz() {
    if (!session) return navigate('#/quiz-setup');
    // 考试中：超时自动交卷；已交卷：直接看成绩单
    if (session.inExam && session.deadline && Date.now() >= session.deadline) return submitExam(true);
    if (session.inExam && session.graded) return navigate('#/quiz-result');
    if (!session.inExam && session.finished) return navigate('#/quiz-result');
    if (!session.inExam && session._submitted) return navigate('#/quiz-result'); // 答题卡页已提交本次题库

    const q = session.current;
    topbar(`${session.pos} / ${session.total}`, session.inExam ? null : '#/quiz-setup');
    const multi = q.type === 'multi';
    const optKeys = q.options ? Object.keys(q.options) : [];
    const starSet = new Set(await DB.starIds());
    const qnote = await noteOf(q.id);   // v1.8.35：这道题自己写的笔记（没有就不显示）
    const inExam = session.inExam;
    const recite = !inExam && !!session.recite;   // 背题模式：直接看答案、不用作答（学习类会话）
    const examPicked = inExam ? (session.examAnswers.get(q.id) || '') : '';
    const donePct = recite
      ? (session.total ? Math.round(session.pos / session.total * 100) : 0)
      : (session.total ? Math.round(session.progress.done / session.total * 100) : 0);
    const optIsRight = k => !!q.answer && q.answer.toUpperCase().includes(k);

    $view().innerHTML = `
      <div class="quiz-head">
        <span class="q-type ${q.type}">${typeLabel[q.type]}</span>
        ${inExam && session.deadline ? `<span class="exam-timer" id="exam-timer">--:--</span>`
          : `<span class="quiz-clock" id="quiz-clock">⏱ 00:00</span>`}
        ${!inExam ? (recite ? `<span class="quiz-prog">${session.pos} / ${session.total}</span>`
          : `<span class="quiz-prog">${session.progress.done} 已答</span>`) : ''}
        ${!inExam ? `<button class="star-btn${recite ? ' on' : ''}" id="recite-btn" title="背题模式：直接看答案，不用作答">${recite ? '✎' : '📖'}</button>` : ''}
        <button class="star-btn" id="sheet-btn" title="答题卡" style="font-size:19px">▦</button>
        <button class="star-btn" id="star-btn" title="收藏本题">☆</button>
        <button class="star-btn${qnote ? ' on' : ''}" id="note-btn" title="给这道题写笔记" style="font-size:18px">📝</button>
        <button class="star-btn" id="edit-btn" title="修改答案与解析" style="font-size:19px">✎</button>
      </div>
      <div class="quiz-bar"><div class="quiz-bar-fill" style="width:${donePct}%"></div></div>
      ${inExam ? `<div class="exam-banner">📝 考试中 · 已答 ${session.progress.done}/${session.total} · 作答时不显示对错，交卷后统一评分</div>` : ''}
      <div class="card" id="edit-card" style="display:none"></div>
      ${!recite && !q.answer ? `<div class="card" style="border-left:4px solid var(--bad)">
        <div class="small" style="color:var(--bad)">本题暂无标准答案 —— 点右上角 ✎ 填入答案与解析后即可作答判分（不填也能直接翻下一题）</div>
      </div>` : ''}
      ${recite ? `
      <div class="card recite-card">
        <div class="muted small" style="margin-bottom:10px">📖 背题模式：直接看答案与解析，不用作答；左右滑动或点下方按钮翻题</div>
        <div class="stem">${renderStem(q)}</div>
        ${q.type === 'fill' ? `
          <div class="rev-ans">
            <div class="rev-ans-row"><span class="rev-ans-k">答案</span><span class="${q.answer ? 'rev-ua-ok' : 'rev-ua-none'}">${q.answer ? escapeHtml(String(q.answer).replace(/\|\|\|/g, ' ／ ')) : '（本题缺答案）'}</span></div>
          </div>` : `
          <div class="options">
            ${optKeys.map(k => `
              <button class="option disabled${optIsRight(k) ? ' right' : ''}">
                <span class="opt-key">${k}</span>
                <span class="opt-text">${fmtBody(q.options[k], q)}</span>
                ${optIsRight(k) ? '<span class="opt-mark ok">答案</span>' : ''}
              </button>`).join('')}
          </div>
          <div class="wrong-ans">答案：${q.answer ? escapeHtml(q.answer) : '（本题缺答案）'}</div>`}
        ${q.explanation ? `<div class="judge-exp">解析：${fmtBody(q.explanation, q)}</div>` : '<div class="muted small" style="margin-top:8px">（本题无解析）</div>'}
      </div>` : `
      <div class="card">
        <div class="stem">${renderStem(q)}</div>
        ${q.type === 'fill' ? `
          <div class="fill-area">
            ${(q.answer || '').split('|||').map((_, i) => `<input type="text" class="fill-input" placeholder="第 ${i + 1} 空" inputmode="text"
              value="${escapeHtml(String(examPicked || '').split('|||')[i] || '')}">`).join('')}
            <button class="btn primary" id="fill-submit">${inExam ? '保存答案' : '提交答案'}</button>
          </div>` : `
          <div class="options">
            ${optKeys.map(k => `
              <button class="option ${inExam && examPicked.toUpperCase().includes(k) ? 'picked' : ''}" data-k="${k}" ${multi ? '' : 'data-single'}>
                <span class="opt-key">${k}</span>
                <span class="opt-text">${fmtBody(q.options[k], q)}</span>
              </button>`).join('')}
          </div>
          ${multi ? `<button class="btn primary big" id="multi-submit">${inExam ? '保存答案' : '提交答案'}</button>` : ''}`}
        <div class="judge-area" id="judge-area" style="display:none"></div>
        ${inExam ? `<div class="muted small" style="margin-top:10px">答案会自动保存，可随时回看或修改；点「交卷」后统一判分</div>` : ''}
      </div>`}
      ${qnote ? `<div class="card note-card">
        <div class="note-head"><span>📝 我的笔记</span><button class="note-edit" id="note-edit">改</button></div>
        <div class="note-text">${escapeHtml(qnote.text)}</div>
      </div>` : ''}
      <div class="quiz-nav">
        <button class="btn ghost" id="skip-btn" ${session.index === 0 ? 'disabled' : ''}>上一题</button>
        ${recite
          ? `<button class="btn ghost" id="next-btn" ${session.index >= session.total - 1 ? 'disabled' : ''}>下一题</button>`
          : inExam
            ? `${session.index < session.total - 1 ? '<button class="btn ghost" id="next-btn">下一题</button>' : ''}
               <button class="btn primary" id="submit-exam-btn">交卷</button>`
            : `<button class="btn ghost" id="next-btn">${session.index >= session.total - 1
                ? (session.answered.has(q.id) ? '完成 ›' : '结束练习')
                : (session.answered.has(q.id) ? '下一题' : '跳过 ›')}</button>`}
      </div>`;

    const judgeArea = document.getElementById('judge-area');
    const nextBtn = document.getElementById('next-btn');
    const answered = session.answered.get(q.id);
    const sheetBtn = document.getElementById('sheet-btn');

    /* ---- 顶部进度条 + 已答文字：作答后实时更新 ---- */
    function updateBar() {
      const p = session.progress;
      const bar = document.querySelector('.quiz-bar-fill');
      if (bar) bar.style.width = (session.total ? Math.round(p.done / session.total * 100) : 0) + '%';
      const prog = document.querySelector('.quiz-prog');
      if (prog) prog.textContent = `${p.done} 已答`;
    }

    function showResult(res) {
      // 缺标准答案：不判分（先去 ✎ 补答案）
      if (res.noAnswer) return toast('本题暂无标准答案 —— 点右上角 ✎ 填入答案后即可作答判分');
      judgeArea.style.display = '';
      judgeArea.className = 'judge-area show ' + (res.correct ? 'ok' : 'bad');
      const yourAns = q.type === 'fill' ? res.userAnswer : res.userAnswer;
      const stdAns = q.type === 'fill' ? res.answer.replace(/\|\|\|/g, ' ／ ') : res.answer;
      judgeArea.innerHTML = `
        <div class="judge-title">${res.correct ? '✓ 回答正确' : '✗ 回答错误'}</div>
        <div class="judge-answer">正确答案：${escapeHtml(stdAns)}${q.type !== 'fill' ? '' : `（你的：${escapeHtml(String(yourAns).replace(/\|\|\|/g, ' ／ '))}）`}</div>
        ${res.explanation ? `<div class="judge-exp">解析：${escapeHtml(res.explanation)}</div>` : ''}
        ${!res.correct && q.type === 'fill' ? '' : ''}`;
      if (nextBtn) nextBtn.style.display = '';
      // 标记选项对错
      if (q.type !== 'fill') {
        document.querySelectorAll('.option').forEach(el => {
          const k = el.dataset.k;
          const inStd = q.answer.toUpperCase().includes(k);
          const inUser = String(res.userAnswer).toUpperCase().includes(k);
          el.classList.add('disabled');
          if (inStd) el.classList.add('right');
          if (inUser && !inStd) el.classList.add('wrong');
        });
        const fi = document.querySelector('.fill-area'); if (fi) fi.style.display = 'none';
      } else {
        document.querySelectorAll('.fill-input').forEach(i => i.disabled = true);
        const fs = document.getElementById('fill-submit'); if (fs) fs.style.display = 'none';
      }
      updateBar();
    }

    if (!recite && answered) showResult(answered);
    // 缺标准答案的题：不判分，直接允许翻下一题
    if (!recite && !q.answer && nextBtn) nextBtn.style.display = '';

    /* ---- 考试模式：只存答案不判分（自动保存，可随时改） ---- */
    const saveExam = (val) => {
      if (!String(val).replace(/\|\|\|/g, '').trim()) session.examAnswers.delete(q.id);
      else session.answer(val);
      saveProgress();
      const banner = document.querySelector('.exam-banner');
      if (banner) banner.textContent = `📝 考试中 · 已答 ${session.progress.done}/${session.total} · 作答时不显示对错，交卷后统一评分`;
      updateBar();
    };

    if (!recite && q.type === 'fill') {
      const inputs = [...document.querySelectorAll('.fill-input')];
      if (inExam) inputs.forEach(i => i.oninput = () => saveExam(inputs.map(x => x.value.trim()).join('|||')));
      const submit = () => {
        const vals = inputs.map(i => i.value.trim()).join('|||');
        if (!vals.replace(/\|\|\|/g, '')) return toast('请先填写答案');
        if (inExam) { saveExam(vals); return toast('已保存，交卷后统一判分'); }
        const res = session.submit(vals);
        if (res) showResult({ ...res, userAnswer: vals });
      };
      document.getElementById('fill-submit').onclick = submit;
    } else if (!recite) {
      // 考试模式：选项可反复改；picked 初值来自已保存的答案（回看时高亮）
      let picked = new Set(inExam && examPicked ? examPicked.toUpperCase().split('') : []);
      document.querySelectorAll('.option').forEach(el => {
        el.onclick = () => {
          if (!inExam && (answered || el.classList.contains('disabled'))) return;
          const k = el.dataset.k;
          if (multi) {
            picked.has(k) ? picked.delete(k) : picked.add(k);
            el.classList.toggle('picked');
            if (inExam) saveExam([...picked].sort().join(''));
          } else {
            picked = new Set([k]);
            document.querySelectorAll('.option').forEach(x => x.classList.remove('picked'));
            el.classList.add('picked');
            if (inExam) { saveExam(k); return; }
            const res = session.submit(k);
            if (res) showResult({ ...res, userAnswer: k });
          }
        };
      });
      const ms = document.getElementById('multi-submit');
      if (ms) ms.onclick = () => {
        if (!picked.size) return toast('请先选择答案');
        const ans = [...picked].sort().join('');
        if (inExam) { saveExam(ans); return toast('已保存，交卷后统一判分'); }
        const res = session.submit(ans);
        if (res) showResult({ ...res, userAnswer: ans });
      };
    }

    document.getElementById('skip-btn').onclick = () => { if (session.index > 0) { session.index--; saveProgress(); render(); } };
    if (nextBtn) nextBtn.onclick = () => {
      if (recite) {   // 背题：自由翻题，不作答、不出成绩
        if (session.index < session.total - 1) { session.index++; saveProgress(); render(); }
        return;
      }
      session.next();
      saveProgress();
      if (session.finished) navigate('#/quiz-result'); // hash 变化自动触发 render
      else render(); // hash 未变，手动渲染
    };
    // 考试：手动交卷
    const examSubmitBtn = document.getElementById('submit-exam-btn');
    if (examSubmitBtn) examSubmitBtn.onclick = () => submitExam(false);
    if (inExam && session.deadline) startExamTimer();
    else startQuizClock();

    // 答题卡：跳转到独立答题卡页（总览 + 提交题库）
    if (sheetBtn) sheetBtn.onclick = () => navigate('#/quiz-sheet');

    // 背题模式开关：直接看答案、不用作答（仅学习类会话）
    const reciteBtn = document.getElementById('recite-btn');
    if (reciteBtn) reciteBtn.onclick = () => {
      session.recite = !session.recite;
      saveProgress();
      render();
      toast(session.recite ? '已进入背题模式：直接看答案' : '已退出背题模式');
    };

    // 收藏本题：状态已在渲染时读好，点击切换
    const starBtn = document.getElementById('star-btn');
    if (starBtn && starSet.has(q.id)) { starBtn.textContent = '★'; starBtn.classList.add('on'); }
    if (starBtn) starBtn.onclick = async () => {
      const added = await DB.starToggle(q.id);
      starBtn.textContent = added ? '★' : '☆';
      starBtn.classList.toggle('on', added);
      if (added) starSet.add(q.id); else starSet.delete(q.id);
      toast(added ? '已收藏' : '已取消收藏');
    };

    /* ---- 写笔记（v1.8.35）：只记在当前这道题上 ---- */
    const noteBtn = document.getElementById('note-btn');
    if (noteBtn) noteBtn.onclick = () => openNoteEditor(q.id, () => render());
    const noteEditBtn = document.getElementById('note-edit');
    if (noteEditBtn) noteEditBtn.onclick = () => openNoteEditor(q.id, () => render());

    /* ---- 编辑答案与解析（当场纠错） ---- */
    const editCard = document.getElementById('edit-card');
    const editBtn = document.getElementById('edit-btn');
    let editOpen = false;
    function renderEditPanel() {
      /* v1.8.17：修改本题 —— 支持改题型（单选/多选/判断/填空）、选项、答案、解析 */
      const TYPES = [['single', '单选'], ['multi', '多选'], ['judge', '判断'], ['fill', '填空']];
      // 面板状态（切换题型时保留已输入内容）
      const st = {
        stem: q.stem || '',
        type: q.type || 'single',
        sel: new Set((q.answer || '').toUpperCase().match(/[A-H]/g) || []),
        ansText: String(q.answer ?? '').replace(/\|\|\|/g, '/'),
        optsText: q.options && q.type !== 'judge' ? Object.entries(q.options).map(([k, v]) => `${k}. ${v}`).join('\n') : '',
        exp: q.explanation || ''
      };
      const parseOpts = text => {
        const opts = {};
        let auto = 0;
        for (const line of String(text || '').split('\n')) {
          const t = line.trim(); if (!t) continue;
          const m = t.match(/^([A-Ha-h])\s*[.、．:：)）]?\s*(.*)$/);
          if (m) opts[m[1].toUpperCase()] = m[2].trim();
          else opts[String.fromCharCode(65 + (auto++))] = t;   // 无字母前缀 → 自动编号
        }
        return opts;
      };
      const renderPanel = () => {
        const isFill = st.type === 'fill';
        const isJudge = st.type === 'judge';
        const oKeys = isJudge ? ['A', 'B'] : (isFill ? [] : Object.keys(parseOpts(st.optsText)));
        editCard.innerHTML = `
        <div class="card-title">修改本题（第 ${q.no ?? '?'} 题）</div>
        <div class="field"><span>题干</span>
          <textarea id="edit-stem" rows="3" style="border:1.5px solid var(--line);border-radius:10px;padding:10px 12px;font-size:14px;line-height:1.5;font-family:inherit;background:var(--card);color:var(--text);width:100%">${escapeHtml(st.stem)}</textarea>
        </div>
        <div class="field"><span>题型</span>
          <div class="edit-type-row">
            <div class="seg" id="edit-types" style="flex:1;min-width:0">
              ${TYPES.map(([v, n]) => `<button data-t="${v}" class="${st.type === v ? 'on' : ''}" style="flex:0 0 auto;min-width:56px;padding:8px 12px">${n}</button>`).join('')}
            </div>
            <button class="edit-del-btn" id="edit-del" title="删除这道题">🗑</button>
          </div>
        </div>
        <div class="field"><span>答案${isFill ? '（多空用 / 分隔）' : ''}</span>
          ${isFill
            ? `<input type="text" id="edit-ans" value="${escapeHtml(st.ansText)}" placeholder="标准答案">`
            : `<div class="seg" id="edit-letters" style="flex-wrap:wrap">
                ${oKeys.length ? oKeys.map(k => `<button data-k="${k}" class="${st.sel.has(k) ? 'on' : ''}" style="flex:0 0 auto;min-width:52px;padding:8px 14px">${isJudge ? (k === 'A' ? '正确' : '错误') : k}</button>`).join('') : '<span class="muted small">请先在下方填写选项</span>'}
              </div>`}
        </div>
        ${!isFill && !isJudge ? `
        <div class="field"><span>选项（每行一个，A. 文本）</span>
          <textarea id="edit-opts" rows="4" style="border:1.5px solid var(--line);border-radius:10px;padding:10px 12px;font-size:14px;font-family:inherit;background:var(--card);color:var(--text);width:100%">${escapeHtml(st.optsText)}</textarea>
        </div>` : isJudge ? '<div class="muted small">判断题：选项固定为「正确 / 错误」</div>' : ''}
        <div class="field"><span>解析</span>
          <textarea id="edit-exp" rows="3" style="border:1.5px solid var(--line);border-radius:10px;padding:10px 12px;font-size:14px;font-family:inherit;background:var(--card);color:var(--text);width:100%">${escapeHtml(st.exp)}</textarea>
        </div>
        <div class="btn-row">
          <button class="btn ghost" id="edit-cancel">取消</button>
          <button class="btn primary" id="edit-save">保存修改</button>
        </div>
`;
        // 题型切换：先收起当前输入再重渲染
        editCard.querySelector('#edit-types').onclick = e => {
          const b = e.target.closest('button[data-t]'); if (!b || b.dataset.t === st.type) return;
          const newType = b.dataset.t;
          const ansEl = editCard.querySelector('#edit-ans');
          const optsEl = editCard.querySelector('#edit-opts');
          const expEl = editCard.querySelector('#edit-exp');
          const stemEl = editCard.querySelector('#edit-stem');
          if (stemEl) st.stem = stemEl.value;
          if (ansEl) st.ansText = ansEl.value;
          if (optsEl) st.optsText = optsEl.value;
          if (expEl) st.exp = expEl.value;
          if (newType === 'fill') { st.type = 'fill'; }                    // 字母选择丢弃，用文字答案
          else if (newType === 'judge') {
            st.type = 'judge';
            st.sel = new Set([...st.sel].filter(k => k === 'A' || k === 'B'));   // 判断题只留 A/B
          } else {
            st.type = newType;
            if (!st.optsText.trim()) st.optsText = 'A. \nB. \nC. \nD. ';
            // 选项集合可能变了，超出的字母自动去掉
            const ok = new Set(Object.keys(parseOpts(st.optsText)));
            st.sel = new Set([...st.sel].filter(k => ok.has(k)));
          }
          renderPanel();
        };
        // 字母选择
        const letters = editCard.querySelector('#edit-letters');
        if (letters) {
          letters.onclick = e => {
            const b = e.target.closest('button[data-k]'); if (!b) return;
            if (st.type === 'multi') b.classList.toggle('on'), b.classList.contains('on') ? st.sel.add(b.dataset.k) : st.sel.delete(b.dataset.k);
            else { letters.querySelectorAll('button').forEach(x => { x.classList.remove('on'); }); b.classList.add('on'); st.sel.clear(); st.sel.add(b.dataset.k); }
          };
        }
        editCard.querySelector('#edit-cancel').onclick = () => { editOpen = false; editCard.style.display = 'none'; };
        // 题目有错、找不到原文件时，直接在练习页把这道题删掉（进回收站）
        editCard.querySelector('#edit-del').onclick = async () => {
          if (!await confirmDialog(`第 ${q.no ?? '?'} 题会被删除。\n删除后进入回收站，可在「我的 → 回收站」恢复。`, { title: '删除这道题？', confirmText: '删除', danger: true })) return;
          try {
            const bank = await DB.bankGet(q.bankId);
            if (bank) await DB.recycleAdd(bank, [q]);
            await DB.questionDelete(q.id);
            if (bank) await DB.bankUpdateCount(q.bankId);
            try {
              const stIds = await DB.starIds();
              if (stIds.includes(q.id)) await DB.starToggle(q.id);
              const muted = (await DB.metaGet('wrongMuted')) || [];
              if (muted.includes(q.id)) await DB.metaSet('wrongMuted', muted.filter(x => x !== q.id));
            } catch (e) { console.error('[del q] cleanup', e); }
            editOpen = false;
            // 从当前练习里摘掉这道题；删完没题了就回题库页
            const pos = session.list.indexOf(q);
            if (pos >= 0) session.list.splice(pos, 1);
            if (!session.list.length) { toast('已删除，这一组没有题了'); return navigate('#/home'); }
            if (session.index >= session.list.length) session.index = session.list.length - 1;
            if (session.index > 0 && pos >= 0 && pos < session.index) session.index--;
            session.answered.delete(q.id);
            toast('已删除，可在回收站恢复');
            render();
          } catch (e) {
            toast('删除失败：' + String(e.message || e).slice(0, 60));
          }
        };
        editCard.querySelector('#edit-save').onclick = async () => {
          const expEl = editCard.querySelector('#edit-exp');
          const stemEl = editCard.querySelector('#edit-stem');
          const newStem = stemEl ? stemEl.value.trim() : st.stem;
          if (!newStem) return toast('题干不能为空');
          const newExp = expEl ? expEl.value.trim() : '';
          if (st.type === 'fill') {
            const ansEl = editCard.querySelector('#edit-ans');
            const newAns = (ansEl ? ansEl.value : '').trim().split('/').map(s => s.trim()).filter(Boolean).join('|||');
            if (!newAns) return toast('答案不能为空');
            q.type = 'fill'; q.options = null; q.answer = newAns;
          } else {
            const optsEl = editCard.querySelector('#edit-opts');
            const opts = st.type === 'judge' ? { 'A': '正确', 'B': '错误' } : parseOpts(optsEl ? optsEl.value : st.optsText);
            const keys = Object.keys(opts);
            if (st.type !== 'judge' && keys.length < 2) return toast('选项至少需要 2 个（每行一个：A. 文本）');
            const sel = [...st.sel].filter(k => opts[k]).sort().join('');
            if (!sel) return toast('请选择答案字母');
            if ((st.type === 'single' || st.type === 'judge') && sel.length !== 1) return toast(st.type === 'single' ? '单选题只能选一个答案' : '判断题只能选一个答案');
            q.type = st.type; q.options = opts; q.answer = sel;
          }
          q.stem = newStem;
          q.explanation = newExp || null;
          await DB.questionPut(q);
          // 本题若已答过，清除作答状态让用户按新答案重做
          session.answered.delete(q.id);
          editOpen = false;
          toast('已修改');
          render();
        };
      };
      renderPanel();
    }
    if (editBtn) editBtn.onclick = () => {
      editOpen = !editOpen;
      if (editOpen) { renderEditPanel(); editCard.style.display = ''; editCard.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      else editCard.style.display = 'none';
    };

    // 左右滑翻题：左滑=下一题（需已答），右滑=上一题
    let touchX = null, touchY = null, touchT = 0;
    $view().addEventListener('touchstart', e => {
      if (e.touches.length !== 1) { touchX = null; return; }
      touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; touchT = Date.now();
    }, { passive: true });
    $view().addEventListener('touchend', e => {
      if (touchX == null) return;
      const dx = e.changedTouches[0].clientX - touchX;
      const dy = e.changedTouches[0].clientY - touchY;
      const dt = Date.now() - touchT;
      touchX = null;
      // 快速横向滑动 60px+ 且横向位移明显大于纵向
      if (dt < 600 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) { // 左滑 → 下一题（学习/考试均可自由翻题，未答视为跳过）
          if (nextBtn) nextBtn.click();
        } else if (session.index > 0) { // 右滑 → 上一题
          document.getElementById('skip-btn').click();
        }
      }
    }, { passive: true });

    saveProgress();
  }

  /* v1.13.1 图片：题干/选项/解析里允许出现「【图1】」占位符，
     题目对象上的 images（占位符 → dataURL）会在这里换成真实图片。
     没有 images 或占位符对不上时，原样显示文字，绝不会白屏。 */
  function fmtBody(text, q) {
    let s = escapeHtml(text == null ? '' : text);
    const imgs = q && q.images;
    if (imgs && typeof imgs === 'object') {
      s = s.replace(/【图(\d+)】/g, (m, n) => {
        const src = imgs[m];
        return (typeof src === 'string' && src.indexOf('data:image/') === 0)
          ? `<img class="q-img" src="${src}" alt="图${n}">` : m;
      });
    }
    return s;
  }
  function renderStem(q) {
    let s = fmtBody(q.stem, q);
    if (q.type === 'fill') s = s.replace(/_{2,}/g, '<span class="blank">（　　）</span>');
    return s;
  }

  /* ================= 页面：答题卡（独立页：总览 + 跳题 + 提交题库） ================= */
  async function pageQuizSheet() {
    if (!session) return navigate('#/quiz-setup');
    const inExam = session.inExam;
    const recite = !inExam && !!session.recite;
    const p = session.progress;
    const starSet = new Set(await DB.starIds());
    topbar('答题卡', '#/quiz');

    const cells = session.list.map((item, i) => {
      const a = session.answered.get(item.id);
      const cls = ['sheet-cell'];
      let pick = '';
      if (inExam) {
        const ea = session.examAnswers.get(item.id);
        if (ea) { cls.push('filled'); pick = String(ea); }   // 考试中只标「已答」，不泄露对错
      } else if (a) {
        cls.push(a.correct ? 'done' : 'wrong');
        pick = String(a.userAnswer ?? '');
      }
      if (i === session.index) cls.push('cur');
      if (starSet.has(item.id)) cls.push('star');
      // 格子里带上「你选了什么」，一眼看清；填空答案太长就只留配色
      if (item.type === 'fill') pick = '';
      else { pick = pick.replace(/\|\|\|/g, '/'); if (pick.length > 3) pick = pick.slice(0, 3) + '…'; }
      return `<button class="${cls.join(' ')}" data-i="${i}" title="${pick ? '已答：' + escapeHtml(pick) : '未答'}">${i + 1}${pick ? `<span class="cell-pick">${escapeHtml(pick)}</span>` : ''}</button>`;
    }).join('');

    const statLine = `已答 ${p.done} / ${p.total} 题` + (!inExam && p.done ? ` · 对 ${p.correct} · 错 ${p.wrong}` : '');
    $view().innerHTML = `
      <div class="card">
        <div class="card-title">答题卡 · ${statLine}</div>
        <div class="sheet-grid" style="margin-top:0">${cells}</div>
        <div class="sheet-legend">
          <span><i></i>未答</span>
          ${inExam ? '<span><i class="filled"></i>已答</span>' : '<span><i class="done"></i>答对</span><span><i class="wrong"></i>答错</span>'}
          <span><i class="cur"></i>当前题</span>
          <span>★ 收藏</span>
        </div>
        <div class="muted small" style="margin-top:8px">${inExam ? '格子下方小字是你已选答案；点题号回到该题，答案可随时修改' : '格子下方小字是你选的答案；点题号回到该题，已答过的题可随时回看答案与解析'}</div>
      </div>
      <button class="btn ghost big" onclick="App.navigate('#/quiz')">‹ 返回继续${recite ? '背题' : '答题'}</button>
      <button class="btn primary big" id="sheet-submit-btn">✓ 提交题库（结束本次${inExam ? '考试并交卷' : '练习'}）</button>
      <div class="muted small" style="text-align:center;margin-top:8px">提交后立即出成绩单与逐题解析；未答的题${inExam ? '按错计' : '不计入统计'}</div>`;

    document.querySelectorAll('#view .sheet-cell').forEach(b => {
      b.onclick = () => {
        session.jump(+b.dataset.i);
        saveProgress();
        navigate('#/quiz');
      };
    });
    document.getElementById('sheet-submit-btn').onclick = () => submitSession();
  }

  /* ================= 页面：结果（练习 / 考试成绩单） ================= */

  // 逐题解析面板：筛选（全部/答错/未答/答对）+ 上下一题 + 题号速览跳题。
  // 考试 / 学习模式共用；opts.showAll 控制「答对」一档是否给「答对」标签 vs 只是绿色
  function renderReviewPanel(rows, opts = {}) {
    const { defaultFilter, showAll = false } = opts;
    const nOk = rows.filter(x => x.status === 'ok').length;
    const nBad = rows.filter(x => x.status === 'bad').length;
    const nNone = rows.filter(x => x.status === 'none').length;
    let revFilter = defaultFilter || ((nBad + nNone) ? 'bad' : 'all');
    let revIdx = 0;
    const revRows = () => revFilter === 'all' ? rows
      : revFilter === 'bad' ? rows.filter(x => x.status === 'bad')
      : revFilter === 'none' ? rows.filter(x => x.status === 'none')
      : rows.filter(x => x.status === 'ok');

    function reviewCard(x) {
      const { q, ua, status, no } = x;
      const badge = status === 'ok'
        ? (showAll ? '<span class="rev-status ok">答对</span>' : '<span class="rev-status ok">✓</span>')
        : status === 'bad' ? '<span class="rev-status bad">答错</span>'
        : '<span class="rev-status none">未作答</span>';
      let body;
      if (q.type === 'fill') {
        const u = (ua != null && ua !== '') ? escapeHtml(String(ua).replace(/\|\|\|/g, ' ／ ')) : '（未作答）';
        const c = escapeHtml((q.answer || '—').replace(/\|\|\|/g, ' ／ '));
        body = `<div class="rev-ans">
          <div class="rev-ans-row"><span class="rev-ans-k">你的</span><span class="${status === 'ok' ? 'rev-ua-ok' : (ua ? 'rev-ua-bad' : 'rev-ua-none')}">${u}</span></div>
          <div class="rev-ans-row"><span class="rev-ans-k">正确</span><span class="rev-ua-ok">${c}</span></div>
        </div>`;
      } else {
        const optKeys = q.options ? Object.keys(q.options) : [];
        const norm = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
        const correct = new Set(norm(q.answer).split(''));
        const picked = new Set(norm(ua).split(''));
        body = `<div class="options">${optKeys.map(k => {
          const isC = correct.has(k), isP = picked.has(k);
          const cls = ['option', 'disabled'];
          if (isC) cls.push('right');
          if (isP && !isC) cls.push('wrong');
          if (isP) cls.push('picked');
          const mark = isC && isP ? '<span class="opt-mark ok">你的选择 ✓</span>'
            : isC ? '<span class="opt-mark ok">正确答案</span>'
            : isP ? '<span class="opt-mark bad">你的选择</span>' : '';
          return `<button class="${cls.join(' ')}">
            <span class="opt-key">${k}</span>
            <span class="opt-text">${fmtBody(q.options[k], q)}</span>
            ${mark}
          </button>`;
        }).join('')}</div>`;
      }
      return `<div class="rev-card">
        <div class="rev-head">
          <span class="rev-no">${no}</span>
          <span class="q-type ${q.type}">${typeLabel[q.type]}</span>
          ${badge}
        </div>
        <div class="stem sm">${renderStem(q)}</div>
        ${body}
        ${q.explanation ? `<div class="judge-exp sm">解析：${fmtBody(q.explanation, q)}</div>` : '<div class="muted small" style="margin-top:8px">（本题无解析）</div>'}
      </div>`;
    }

    function renderReview() {
      const list = revRows();
      const bodyEl = document.getElementById('rev-body');
      const posEl = document.getElementById('rev-pos');
      const prevBtn = document.getElementById('rev-prev');
      const nextBtn = document.getElementById('rev-next');
      if (!list.length) {
        bodyEl.innerHTML = '<div class="muted small" style="padding:12px 0">该筛选下没有题目</div>';
        posEl.textContent = '0 / 0';
        prevBtn.disabled = nextBtn.disabled = true;
        const j0 = document.getElementById('rev-jump');
        if (j0) j0.innerHTML = '';
        return;
      }
      if (revIdx >= list.length) revIdx = list.length - 1;
      if (revIdx < 0) revIdx = 0;
      const x = list[revIdx];
      bodyEl.innerHTML = reviewCard(x);
      posEl.textContent = `${revIdx + 1} / ${list.length} · 第 ${x.no} 题`;
      prevBtn.disabled = revIdx === 0;
      nextBtn.disabled = revIdx === list.length - 1;
      const jump = document.getElementById('rev-jump');
      if (jump && jump.style.display !== 'none') {
        jump.innerHTML = `<div class="sheet-grid">${list.map((y, i) =>
          `<button class="sheet-cell ${y.status === 'ok' ? 'done' : y.status === 'bad' ? 'wrong' : ''} ${i === revIdx ? 'cur' : ''}" data-ri="${i}">${y.no}</button>`).join('')}</div>`;
        jump.querySelectorAll('.sheet-cell').forEach(b => {
          b.onclick = () => { revIdx = +b.dataset.ri; renderReview(); document.getElementById('rev-body').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
        });
      }
    }

    document.getElementById('rev-filter').querySelectorAll('.chip').forEach(b => {
      b.classList.toggle('on', b.dataset.v === revFilter);
      b.onclick = () => {
        revFilter = b.dataset.v;
        revIdx = 0;
        document.getElementById('rev-filter').querySelectorAll('.chip').forEach(o => o.classList.toggle('on', o === b));
        renderReview();
      };
    });
    document.getElementById('rev-prev').onclick = () => { if (revIdx > 0) { revIdx--; renderReview(); } };
    document.getElementById('rev-next').onclick = () => { if (revIdx < revRows().length - 1) { revIdx++; renderReview(); } };
    document.getElementById('rev-jump-btn').onclick = () => {
      const j = document.getElementById('rev-jump');
      const open = j.style.display === 'none';
      j.style.display = open ? '' : 'none';
      document.getElementById('rev-jump-btn').textContent = open ? '▦ 收起题号速览' : '▦ 题号速览（点号码跳题）';
      if (open) renderReview();
    };
    renderReview();
  }

  /** 由 session 生成「逐题解析」的行数据（每题带 你的答案/对错） */
  function reviewRows(session) {
    return session.list.map((q, i) => {
      const a = session.answered.get(q.id);
      const ua = a ? a.userAnswer : (session.examAnswers.get(q.id) || null);
      const status = !a ? 'none' : (a.correct ? 'ok' : 'bad');
      return { q, a, ua, status, no: i + 1 };
    });
  }

  /** 逐题解析卡片外壳（结果页 / 记录详情页共用；renderReviewPanel 负责绑定交互） */
  function reviewCardShell(r) {
    return `
      <div class="card">
        <div class="card-title">逐题解析</div>
        <div class="chips" id="rev-filter">
          <button class="chip" data-v="all">全部 ${r.total}</button>
          <button class="chip" data-v="bad">答错 ${r.wrong}</button>
          <button class="chip" data-v="none">未答 ${r.unanswered}</button>
          <button class="chip" data-v="ok">答对 ${r.correct}</button>
        </div>
        <div class="rev-nav">
          <button class="btn ghost" id="rev-prev">‹ 上一题</button>
          <span class="rev-pos" id="rev-pos"></span>
          <button class="btn ghost" id="rev-next">下一题 ›</button>
        </div>
        <div id="rev-body"></div>
        <button class="btn ghost" id="rev-jump-btn" style="margin-top:10px">▦ 题号速览（点号码跳题）</button>
        <div id="rev-jump" style="display:none"></div>
      </div>`;
  }

  function pageQuizResult() {
    if (!session) return navigate('#/home');
    if (session.exam && !session.graded) session.grade();   // 兜底：未交卷进来先判分
    const exam = session.exam;
    const r = session.result();
    recordSession(session);   // 记入「练习记录」（内部防重复，只记一次）
    topbar(exam ? '考试成绩' : '练习结果', '#/home');

    // 两种模式共用的「逐题解析」卡片模板；renderReviewPanel() 负责绑定交互
    const reviewCardHTML = reviewCardShell(r);

    if (!exam) {
      const p = session.progress;
      const acc = p.done ? Math.round(p.correct / p.done * 100) : 0;
      $view().innerHTML = `
        <div class="result-hero">
          <div class="result-ring" style="--p:${acc}">
            <div class="result-acc">${acc}<small>%</small></div>
          </div>
          <div class="result-row">
            <div class="result-cell"><b>${p.done}</b><span>已答</span></div>
            <div class="result-cell"><b style="color:var(--ok)">${p.correct}</b><span>答对</span></div>
            <div class="result-cell"><b style="color:var(--bad)">${p.wrong}</b><span>答错</span></div>
          </div>
        </div>
        ${reviewCardHTML}
        ${p.wrong ? `<button class="btn primary big" onclick="App.examWrongRedo()">重做错题（${p.wrong}）</button>` : ''}
        <button class="btn primary big" onclick="App.replay()">再来一轮（错题优先）</button>
        <button class="btn ghost big" onclick="App.finishQuiz()">返回题库</button>`;
      renderReviewPanel(reviewRows(session), { showAll: true });
      return;
    }

    // ---- 考试：成绩单 + 逐题解析 ----
    const wrongs = session.wrongList();
    const mm = Math.floor(r.timeUsed / 60), ss = r.timeUsed % 60;
    $view().innerHTML = `
      <div class="result-hero">
        <div class="result-ring" style="--p:${r.acc}">
          <div class="result-acc">${r.acc}<small>分</small></div>
        </div>
        <div class="result-row">
          <div class="result-cell"><b>${r.total}</b><span>总题数</span></div>
          <div class="result-cell"><b style="color:var(--ok)">${r.correct}</b><span>答对</span></div>
          <div class="result-cell"><b style="color:var(--bad)">${r.wrong}</b><span>答错</span></div>
          <div class="result-cell"><b>${r.unanswered}</b><span>未答</span></div>
        </div>
        <div class="muted small" style="margin-top:10px">用时 ${mm} 分 ${ss} 秒 · 已答 ${r.answered} 题</div>
      </div>
      ${reviewCardHTML}
      ${wrongs.length
        ? `<button class="btn primary big" onclick="App.examWrongRedo()">重做错题（${wrongs.length}）</button>`
        : `<div class="card"><div class="card-title">全部答对 🎉</div><div class="muted small">这套题没有错题，继续保持。</div></div>`}
      <button class="btn ghost big" onclick="App.replay()">再来一轮</button>
      <button class="btn ghost big" onclick="App.finishQuiz()">返回题库</button>`;
    renderReviewPanel(reviewRows(session), { showAll: true });
  }

  function finishQuiz() {
    session = null;
    DB.metaSet('lastSession', null);
    navigate('#/home');
  }
  async function clearProgress() {
    await DB.metaSet('lastSession', null);
    toast('已清除，重新开始');
    render();
  }

  async function replay() {
    session = null;
    navigate('#/quiz-setup');
  }

  /** 考试交卷后：只重做错题与未答（切回学习模式，逐题给解析） */
  async function examWrongRedo() {
    if (!session) return navigate('#/quiz-setup');
    const list = session.wrongList().map(x => x.q);
    if (!list.length) return toast('没有错题');
    if (!await guardUnfinishedSession()) return;
    session = new QuizSession(list, { shuffle: true });
    navigate('#/quiz');
  }

  /* ================= 页面：错题本 / 收藏夹（同一入口页的两种视图） ================= */
  const REVIEW_NAV = `
    <div class="seg review-nav">
      <button data-nav="#/wrong">错题本</button>
      <button data-nav="#/star">收藏夹</button>
    </div>`;
  function bindNavSeg(activeHash) {
    document.querySelectorAll('#view [data-nav]').forEach(b => {
      b.classList.toggle('on', b.dataset.nav === activeHash);
      b.onclick = () => navigate(b.dataset.nav);
    });
  }

  /* ---- 错题/收藏列表：按题库分组，默认折叠，点库头展开/收起（v1.8.12） ---- */
  function reviewGrouped(qs, bankName, starred) {
    const order = new Map([...bankName.keys()].map((id, i) => [id, i]));
    const arr = qs.slice().sort((a, b) => (order.has(a.bankId) ? order.get(a.bankId) : 1e9) - (order.has(b.bankId) ? order.get(b.bankId) : 1e9));
    const groups = [];
    for (const q of arr) {
      let g = groups[groups.length - 1];
      if (!g || g.id !== q.bankId) { g = { id: q.bankId, items: [] }; groups.push(g); }
      g.items.push(q);
    }
    return groups.map(g => `
      <section class="rev-group">
        <button class="rev-group-head" data-rev-fold="${g.id}">
          <span class="rev-arrow">▸</span>
          <span class="rev-group-name">${escapeHtml(bankName.get(g.id) || '未知题库')}</span>
          <span class="rev-group-count">${g.items.length} 题</span>
        </button>
        <div class="rev-group-body" id="rev-body-${g.id}" style="display:none">
          ${g.items.map(q => `
            <article class="wrong-card review-question" onclick="App.openQuestionDetail('${q.id}')">
              <div class="wrong-head">
                <span class="q-type ${q.type}">${typeLabel[q.type]}</span>
                <span class="rev-ops">
                  ${starred
                    ? `<button class="rev-op" data-unstar="${q.id}" title="取消收藏">取消收藏</button>`
                    : `<button class="rev-op danger" data-rev-del="${q.id}" title="移出错题本">移出</button>`}
                </span>
              </div>
              <div class="stem sm">${renderStem(q)}</div>
              ${q.answer
                ? `<div class="wrong-ans">答案：${escapeHtml(q.answer.replace(/\|\|\|/g, ' ／ '))}</div>`
                : `<div class="muted small" style="margin-top:8px">本题缺答案</div>`}
              ${q.explanation ? `<div class="judge-exp sm">解析：${fmtBody(q.explanation, q)}</div>` : ''}
            </article>`).join('')}
        </div>
      </section>`).join('');
  }

  /* 分组折叠绑定：点库头切换展开/收起 */
  function bindReviewFolds() {
    $view().querySelectorAll('[data-rev-fold]').forEach(btn => {
      btn.onclick = () => {
        const body = document.getElementById('rev-body-' + btn.dataset.revFold);
        if (!body) return;
        const open = body.style.display !== 'none';
        body.style.display = open ? 'none' : '';
        const arrow = btn.querySelector('.rev-arrow');
        if (arrow) arrow.textContent = open ? '▸' : '▾';
      };
    });
  }

  /* 「移出错题本」：不改作答记录（统计/估分照旧），只记一份忽略名单；
     之后再答错这道题会自动从名单里恢复，不会永久丢 */
  async function wrongMutedSet() {
    return new Set((await DB.metaGet('wrongMuted')) || []);
  }
  async function unmuteWrong(rows) {
    if (!rows || !rows.length) return;
    const cur = await DB.metaGet('wrongMuted');
    if (!Array.isArray(cur) || !cur.length) return;
    const bad = new Set(rows.filter(r => r && r.status && r.status !== 'ok').map(r => r.qid));
    const next = cur.filter(id => !bad.has(id));
    if (next.length !== cur.length) await DB.metaSet('wrongMuted', next);
  }

  async function pageWrong() {
    topbar('错题本');
    const muted = await wrongMutedSet();
    const qs = (await DB.wrongQuestions()).filter(q => !muted.has(q.id));
    const bankName = new Map((await DB.bankList()).map(b => [b.id, b.name]));
    $view().innerHTML = REVIEW_NAV + (qs.length ? `
      <div class="card review-summary">
        <div><span>待复习错题</span><b>${qs.length}<small> 题</small></b></div>
        <button class="btn primary" onclick="App.navigate('#/wrong-setup')">重做错题</button>
      </div>
      <div class="review-list-head"><b>按题库分组</b><span>点题库展开</span></div>
      <div class="wrong-list">
        ${reviewGrouped(qs, bankName, false)}
      </div>`
      : `<div class="empty review-empty"><b>没有错题</b><span>继续保持，答错的题会自动收进这里。</span></div>`);
    bindNavSeg('#/wrong');
    bindReviewFolds();
    $view().querySelectorAll('[data-rev-del]').forEach(btn => {
      btn.onclick = async (ev) => {
        ev.stopPropagation();   // 别把「移出」当成「打开详情」
        const cur = (await DB.metaGet('wrongMuted')) || [];
        if (!cur.includes(btn.dataset.revDel)) cur.push(btn.dataset.revDel);
        await DB.metaSet('wrongMuted', cur);
        toast('已移出错题本（再答错会重新出现）');
        render();
      };
    });
  }

  /* ---- 收藏夹：跨题库集中看收藏题、取消收藏、一键收藏练习 ---- */
  async function pageStar() {
    topbar('收藏夹');
    const qs = await DB.starQuestions();
    const bankName = new Map((await DB.bankList()).map(b => [b.id, b.name]));
    const ready = qs.filter(q => q.answer).length;
    $view().innerHTML = REVIEW_NAV + (qs.length ? `
      <div class="card review-summary star-summary">
        <div><span>已收藏题目</span><b>${qs.length}<small> 题</small></b></div>
        ${ready ? `<button class="btn primary" onclick="App.navigate('#/star-setup')">收藏练习</button>` : '<span class="muted small">补答案后可练习</span>'}
      </div>
      <div class="review-list-head"><b>按题库分组</b><span>点题库展开</span></div>
      <div class="wrong-list">
        ${reviewGrouped(qs, bankName, true)}
      </div>`
      : `<div class="empty review-empty"><b>还没有收藏题</b><span>刷题时点右上角 ☆，题目会集中到这里。</span></div>`);
    bindNavSeg('#/star');
    bindReviewFolds();
    $view().querySelectorAll('[data-unstar]').forEach(btn => {
      btn.onclick = async (ev) => {
        ev.stopPropagation();
        await DB.starToggle(btn.dataset.unstar);
        toast('已取消收藏');
        render();   // 重渲染：题目从列表移除
      };
    });
  }

  /* ================= 页面：全局搜题 ================= */
  let searchPool = [];   // 当前搜索结果里「有答案、可练习」的题

  async function pageSearch() {
    topbar('搜题', '#/home');
    const banks = await DB.bankList();
    const bankName = new Map(banks.map(b => [b.id, b.name]));
    const secTitle = new Map();
    for (const b of banks) for (const s of (b.sections || [])) secTitle.set(b.id + ':' + String(s.secIdx), s.title);
    const all = [];
    for (const b of banks) for (const q of await DB.questionsByBank(b.id)) all.push(q);
    const starIds = new Set(await DB.starIds());
    if (!all.length) {
      $view().innerHTML = `<div class="empty" style="padding-top:40px">题库是空的<br><span class="muted small">先导入题库再来搜题</span></div>`;
      return;
    }
    const LIMIT = 60;
    let kw = '', onlyAns = false;

    $view().innerHTML = `
      <div class="card">
        <div class="list-tools">
          <input id="qs-search" class="search-input" placeholder="搜题干 / 选项 / 答案…" value="">
          <div class="chips" id="qs-filter">
            <button class="chip on" data-v="all">全部</button>
            <button class="chip" data-v="answered">只看有答案</button>
          </div>
        </div>
        <div class="muted small" id="qs-sum"></div>
      </div>
      <div id="qs-actions"></div>
      <div id="qs-results"></div>`;

    const match = () => {
      const k = kw.trim().toLowerCase();
      let arr = onlyAns ? all.filter(q => q.answer) : all;
      if (k) arr = arr.filter(q =>
        String(q.stem || '').toLowerCase().includes(k)
        || (q.options && Object.values(q.options).some(v => String(v).toLowerCase().includes(k)))
        || (q.answer && String(q.answer).toLowerCase().includes(k)));
      return arr;
    };

    function renderResults() {
      const arr = match();
      searchPool = arr.filter(q => q.answer);
      document.getElementById('qs-sum').textContent = kw.trim()
        ? `找到 ${arr.length} 题${arr.length > LIMIT ? `（显示前 ${LIMIT} 题）` : ''}`
        : `全部题库共 ${all.length} 题 · 输入关键词缩小范围` + (arr.length ? ' · 点题目看选项和解析' : '');
      document.getElementById('qs-actions').innerHTML = searchPool.length
        ? `<button class="btn primary big" onclick="App.startSearchPractice()">练习这些题（${searchPool.length}）</button>` : '';
      const resEl = document.getElementById('qs-results');
      if (!arr.length) { resEl.innerHTML = kw.trim() ? '<div class="empty" style="padding:24px 0">没有匹配的题目</div>' : ''; return; }
      resEl.innerHTML = arr.slice(0, LIMIT).map(q => {
        const sec = secTitle.get(q.bankId + ':' + String(q.secIdx ?? ''));
        return `<div class="card wrong-card" onclick="App.openQuestionDetail('${q.id}')" style="cursor:pointer">
          <div class="wrong-head" style="display:flex;align-items:center;gap:8px">
            <span class="q-type ${q.type}">${typeLabel[q.type]}</span>
            <span class="muted small" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(bankName.get(q.bankId) || '')}${sec ? ' · ' + escapeHtml(sec) : ''}</span>
            <button class="star-btn ${starIds.has(q.id) ? 'on' : ''}" data-star="${q.id}" title="收藏" style="margin-left:auto;font-size:18px">${starIds.has(q.id) ? '★' : '☆'}</button>
          </div>
          <div class="stem sm">${renderStem(q)}</div>
          ${q.answer ? `<div class="wrong-ans">答案：${escapeHtml(q.answer.replace(/\|\|\|/g, ' ／ '))}</div>` : '<div class="muted small" style="margin-top:8px">（本题缺答案）</div>'}
          ${q.explanation ? `<div class="judge-exp sm">解析：${fmtBody(q.explanation, q)}</div>` : ''}
        </div>`;
      }).join('');
      resEl.querySelectorAll('[data-star]').forEach(btn => {
        btn.onclick = async (ev) => {
          ev.stopPropagation();   // 别把「收藏」当成「打开详情」
          const added = await DB.starToggle(btn.dataset.star);
          if (added) starIds.add(btn.dataset.star); else starIds.delete(btn.dataset.star);
          btn.textContent = added ? '★' : '☆';
          btn.classList.toggle('on', added);
          toast(added ? '已收藏' : '已取消收藏');
        };
      });
    }

    let t = null;
    document.getElementById('qs-search').oninput = (e) => {
      kw = e.target.value;
      clearTimeout(t);
      t = setTimeout(renderResults, 150);
    };
    document.getElementById('qs-filter').onclick = (e) => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      document.getElementById('qs-filter').querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      onlyAns = b.dataset.v === 'answered';
      renderResults();
    };
    renderResults();
  }

  /* 题目详情弹层（搜题/任意列表复用）：完整题干 + 全部选项（标出正确答案）+ 答案 + 解析 */
  /* ===== 题目笔记（v1.8.35）：想写就写，只挂在某一道题上，不是整库备注 ===== */
  async function notesMap() {
    try { return (await DB.metaGet('qNotes')) || {}; } catch (e) { return {}; }
  }
  async function noteOf(qid) {
    const m = await notesMap();
    const n = m[qid];
    return n && n.text ? n : null;
  }
  async function noteSave(qid, text) {
    const m = await notesMap();
    const t = String(text == null ? '' : text).trim().slice(0, 2000);
    if (t) m[qid] = { text: t, at: Date.now() };
    else delete m[qid];
    await DB.metaSet('qNotes', m);
    return !!t;
  }
  async function noteCount() {
    const m = await notesMap();
    return Object.keys(m).filter(k => m[k] && m[k].text).length;
  }

  /** 写笔记 / 改笔记 / 删笔记（练习页、题目详情、笔记列表共用） */
  async function openNoteEditor(qid, onSaved) {
    const q = await DB.questionGet(qid);
    if (!q) return toast('题目已经不存在了');
    const bank = await DB.bankGet(q.bankId);
    const cur = await noteOf(qid);
    const mask = document.createElement('div');
    mask.className = 'sheet-mask';
    const stem = String(q.stem || '').replace(/\s+/g, ' ').slice(0, 70);
    mask.innerHTML = `
      <div class="sheet-panel">
        <div class="sheet-head"><b>📝 ${cur ? '修改笔记' : '写笔记'}</b><button class="sheet-close">×</button></div>
        <div class="muted small" style="margin:-8px 0 10px">${escapeHtml(bank ? bank.name : '')}${q.no ? ' · 第 ' + escapeHtml(String(q.no)) + ' 题' : ''} · 只记在这一道题上</div>
        <div class="note-stem">${escapeHtml(stem)}${String(q.stem || '').length > 70 ? '…' : ''}</div>
        <textarea id="note-text" class="note-input" maxlength="2000" placeholder="写你的理解、易错点、记法……（留空保存＝删除）">${cur ? escapeHtml(cur.text) : ''}</textarea>
        <div class="btn-row" style="margin-top:12px">
          ${cur ? '<button class="btn ghost" id="note-del">删除笔记</button>' : ''}
          <button class="btn primary" id="note-save">保存</button>
        </div>
      </div>`;
    const close = () => mask.remove();
    mask.querySelector('.sheet-close').onclick = close;
    mask.querySelector('#note-save').onclick = async () => {
      const t = mask.querySelector('#note-text').value;
      const kept = await noteSave(qid, t);
      close();
      toast(kept ? '笔记已保存' : '已清空这道题的笔记');
      if (onSaved) onSaved();
    };
    const del = mask.querySelector('#note-del');
    if (del) del.onclick = async () => {
      await noteSave(qid, '');
      close();
      toast('笔记已删除');
      if (onSaved) onSaved();
    };
    mask.onclick = e => { if (e.target === mask) close(); };
    document.body.appendChild(mask);
    const ta = mask.querySelector('#note-text');
    setTimeout(() => { try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) {} }, 60);
  }

  /** 笔记列表：按时间倒序，点一条看题目；题目被删了的笔记自动跳过 */
  async function pageNotes() {
    topbar('我的笔记', '#/me');
    const map = await notesMap();
    const entries = Object.entries(map).filter(([, v]) => v && v.text).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
    if (!entries.length) {
      $view().innerHTML = `<div class="empty" style="padding-top:40px">还没有笔记<br>
        <span class="muted small">练习时点题目右上角 📝，就能给这一道题写你的理解、易错点</span></div>
        <button class="btn primary big" onclick="App.navigate('#/quiz-setup')">去练习</button>`;
      return;
    }
    /* 笔记通常就几十条，按题号单取即可：不再为了一页笔记把一万题全读出来 */
    const banks = await DB.bankList();
    const bankName = new Map(banks.map(b => [b.id, b.name]));
    const picked = await Promise.all(entries.map(([qid]) => DB.questionGet(qid)));
    const qMap = new Map();
    entries.forEach(([qid], i) => { if (picked[i]) qMap.set(qid, picked[i]); });
    const live = entries.filter(([qid]) => qMap.has(qid));
    $view().innerHTML = live.length ? `
      <div class="muted small" style="margin-bottom:10px">共 ${live.length} 条笔记，点任意一条回到那道题</div>
      ${live.map(([qid, n]) => {
        const q = qMap.get(qid);
        const d = new Date(n.at || Date.now()), p = x => String(x).padStart(2, '0');
        const when = `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
        return `<div class="card note-item" data-note="${qid}">
          <div class="note-item-head">
            <span class="muted small">${escapeHtml(bankName.get(q.bankId) || '未知题库')} · ${when}</span>
            <button class="rev-op danger" data-note-del="${qid}" title="删除这条笔记">✕</button>
          </div>
          <div class="note-stem">${escapeHtml(String(q.stem || '').replace(/\s+/g, ' ').slice(0, 60))}${String(q.stem || '').length > 60 ? '…' : ''}</div>
          <div class="note-text">${escapeHtml(n.text)}</div>
        </div>`;
      }).join('')}`
      : `<div class="empty" style="padding-top:40px">笔记对应的题目已经被删了<br><span class="muted small">重新给别的题写一条吧</span></div>`;
    $view().querySelectorAll('[data-note]').forEach(el => {
      el.onclick = e => {
        if (e.target.closest('[data-note-del]')) return;
        openQuestionDetail(el.dataset.note);
      };
    });
    $view().querySelectorAll('[data-note-del]').forEach(btn => {
      btn.onclick = async e => {
        e.stopPropagation();
        if (!await confirmDialog('这条笔记会被删除，题目本身不受影响。', { title: '删除笔记？', confirmText: '删除', danger: true })) return;
        await noteSave(btn.dataset.noteDel, '');
        toast('笔记已删除');
        render();
      };
    });
  }

  async function openQuestionDetail(qid) {
    const q = await DB.questionGet(qid);
    if (!q) return toast('题目已经不存在了');
    const bank = await DB.bankGet(q.bankId);
    const sec = (bank && (bank.sections || []).find(x => String(x.secIdx) === String(q.secIdx ?? '')));
    const stars = new Set(await DB.starIds());
    let qnote0 = await noteOf(q.id);
    const mask = document.createElement('div');
    mask.className = 'sheet-mask';
    const draw = () => {
      const starred = stars.has(q.id);
      const optHtml = q.options && Object.keys(q.options).length
        ? `<div class="sheet-opts">${Object.entries(q.options).map(([k, v]) => {
            const hit = String(q.answer || '').toUpperCase().includes(k);
            return `<div class="sheet-opt${hit ? ' hit' : ''}"><b>${escapeHtml(k)}</b><span>${escapeHtml(v)}</span>${hit ? '<i>✓</i>' : ''}</div>`;
          }).join('')}</div>`
        : '';
      mask.innerHTML = `
        <div class="sheet-panel">
          <div class="sheet-head"><b>题目详情</b><button class="sheet-close">×</button></div>
          <div class="muted small" style="margin:-8px 0 10px">${escapeHtml(bank ? bank.name : '')}${sec ? ' · ' + escapeHtml(sec.title) : ''}${q.no ? ' · 第 ' + escapeHtml(String(q.no)) + ' 题' : ''}</div>
          <div class="stem sm">${renderStem(q)}</div>
          ${optHtml}
          <div class="wrong-ans" style="margin-top:12px">${q.answer ? '答案：' + escapeHtml(String(q.answer).replace(/\|\|\|/g, ' ／ ')) : '（本题缺答案）'}</div>
          ${q.explanation ? `<div class="judge-exp sm">解析：${fmtBody(q.explanation, q)}</div>` : ''}
          ${qnote0 ? `<div class="note-inline"><div class="note-head"><span>📝 我的笔记</span></div><div class="note-text">${escapeHtml(qnote0.text)}</div></div>` : ''}
          <div class="btn-row" style="margin-top:14px">
            <button class="btn ghost" id="qd-star">${starred ? '★ 已收藏' : '☆ 收藏'}</button>
            <button class="btn ghost" id="qd-note">📝 ${qnote0 ? '改笔记' : '写笔记'}</button>
            <button class="btn primary" id="qd-edit">修改这道题</button>
          </div>
        </div>`;
      mask.querySelector('.sheet-close').onclick = () => mask.remove();
      mask.querySelector('#qd-star').onclick = async () => {
        const added = await DB.starToggle(q.id);
        if (added) stars.add(q.id); else stars.delete(q.id);
        toast(added ? '已收藏' : '已取消收藏');
        draw();
      };
      mask.querySelector('#qd-edit').onclick = () => {
        mask.remove();
        openQuestionEditor(q.id, () => { if ((location.hash || '').startsWith('#/search')) render(); });
      };
      mask.querySelector('#qd-note').onclick = () => {
        openNoteEditor(q.id, async () => {
          qnote0 = await noteOf(q.id);
          draw();
        });
      };
    };
    draw();
    mask.onclick = e => { if (e.target === mask) mask.remove(); };
    document.body.appendChild(mask);
  }

  async function startSearchPractice() {
    if (!searchPool.length) return toast('没有可练的题');
    if (!await guardUnfinishedSession()) return;
    session = new QuizSession([...searchPool], { shuffle: true, mode: 'search' });
    navigate('#/quiz');
  }

  /* ================= 页面：练习记录（每次练习/考试存档 + 回看逐题解析） ================= */
  async function historyList() { return (await DB.metaGet('quizHistory')) || []; }
  async function historyPush(rec) {
    const arr = await historyList();
    arr.unshift(rec);
    if (arr.length > 200) arr.length = 200;
    await DB.metaSet('quizHistory', arr);
  }
  async function historyClear() {
    if (!await confirmDialog('全部练习记录会被清空，题库、错题本与收藏不受影响。', { title: '清空练习记录？', confirmText: '清空', danger: true })) return;
    await DB.metaSet('quizHistory', []);
    toast('已清空练习记录');
    render();
  }
  function fmtTime(at) {
    const d = new Date(at), p = n => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /** 一轮练习/考试结束 → 存一条记录（session._recorded 防重复；背题模式不落记录）
   *  force=true：整组题都答完但用户没点「完成」就退出（每日一练兜底，v1.8.33） */
  async function recordSession(s, force) {
    if (!s || s._recorded || s.recite) return;
    // v1.8.7: 学习模式从答题卡页“提交题库”结束练习(_submitted)也要落记录
    const done = force || (s.exam ? s.graded : (s.finished || s._submitted));
    if (!done) return;
    const r = s.result();
    if (!r.answered && !s.exam) return;   // 学习模式一题没答就不记
    const acc = s.exam ? r.acc : (r.answered ? Math.round(r.correct / r.answered * 100) : 0);
    const rows = reviewRows(s).map(x => ({ qid: x.q.id, bank: x.q.bankId, ua: x.ua, status: x.status }));
    s._recorded = true;
    try { await unmuteWrong(rows); } catch (e) { console.error('[wrong] unmute', e); }
    await historyPush({
      id: DB.uid(), at: Date.now(), exam: !!s.exam,
      label: s.exam ? '模拟考试' : (s.opts && s.opts.mode === 'wrong' ? '错题重做'
        : s.opts && s.opts.mode === 'star' ? '收藏练习'
        : s.opts && s.opts.mode === 'search' ? '搜索练习'
        : s.opts && s.opts.mode === 'daily' ? '每日一练'
        : s.opts && s.opts.mode === 'ability' ? '能力预测卷' : '练习'),
      total: r.total, answered: r.answered, correct: r.correct, wrong: r.wrong,
      unanswered: r.unanswered, acc, timeUsed: r.timeUsed, rows
    });
    // 每日一练：把今天的这一组标记为已完成（连续天数从练习记录推导，不再单独存）
    if (s._daily) {
      try {
        const map = (await DB.metaGet('dailyBanks')) || {};
        const cur = map[s._daily.bankId] || {};
        map[s._daily.bankId] = {
          ...cur,
          date: s._daily.date,
          done: true,
          correct: r.correct,
          total: s._daily.total || r.total,
          answered: r.answered,
          acc,
          at: Date.now()
        };
        await DB.metaSet('dailyBanks', map);
      } catch (e) {
        console.error('[daily] 标记完成失败', e);
      }
    }
  }

  async function pageHistory(params) {
    if (params && params[0]) return pageHistoryDetail(params[0]);
    topbar('练习记录');
    const list = await historyList();
    $view().innerHTML = list.length ? `
      <div class="muted small" style="margin-bottom:10px">共 ${list.length} 次练习 / 考试，点任意一条回看当次的逐题解析</div>
      <div class="hist-list">
        ${list.map(rec => {
          const mm = Math.floor(rec.timeUsed / 60), ss = rec.timeUsed % 60;
          return `<div class="card hist-item" data-hid="${rec.id}">
            <div class="hist-top">
              <span class="hist-mode ${rec.exam ? 'exam' : 'learn'}">${rec.label}</span>
              <span class="hist-acc" style="color:${rec.acc >= 60 ? 'var(--ok)' : 'var(--bad)'}">${rec.acc}${rec.exam ? '分' : '%'}</span>
            </div>
            <div class="muted small hist-meta">${fmtTime(rec.at)} · 答对 ${rec.correct}/${rec.total} 题 · 用时 ${mm}分${ss}秒</div>
          </div>`;
        }).join('')}
      </div>
      <button class="btn ghost" style="margin-top:12px" onclick="App.historyClear()">清空记录</button>`
      : `<div class="empty" style="padding-top:40px">还没有练习记录<br><span class="muted small">刷完一轮或交卷后会自动记下来</span></div>`;
    $view().querySelectorAll('[data-hid]').forEach(el => {
      el.onclick = () => navigate('#/history/' + el.dataset.hid);
    });
  }

  async function pageHistoryDetail(id) {
    const list = await historyList();
    const rec = list.find(x => x.id === id);
    if (!rec) return navigate('#/history');
    topbar('记录详情', '#/history');
    const rows = [];
    for (const row of (rec.rows || [])) {
      const q = await DB.questionGet(row.qid);
      if (q) rows.push({ q, ua: row.ua, status: row.status, no: rows.length + 1 });
    }
    const missing = rec.total - rows.length;
    $view().innerHTML = `
      <div class="result-hero">
        <div class="result-ring" style="--p:${rec.acc}">
          <div class="result-acc">${rec.acc}<small>${rec.exam ? '分' : '%'}</small></div>
        </div>
        <div class="result-row">
          <div class="result-cell"><b>${rec.total}</b><span>总题数</span></div>
          <div class="result-cell"><b style="color:var(--ok)">${rec.correct}</b><span>答对</span></div>
          <div class="result-cell"><b style="color:var(--bad)">${rec.wrong}</b><span>答错</span></div>
          <div class="result-cell"><b>${rec.unanswered}</b><span>未答</span></div>
        </div>
        <div class="muted small" style="margin-top:10px">${rec.label} · ${fmtTime(rec.at)} · 用时 ${Math.floor(rec.timeUsed / 60)} 分 ${rec.timeUsed % 60} 秒</div>
        ${missing > 0 ? `<div class="muted small" style="margin-top:4px">有 ${missing} 题的题目已被删除，未列入下方解析</div>` : ''}
      </div>
      ${rows.length ? reviewCardShell(rec) : '<div class="card"><div class="muted small">没有可回看的题目</div></div>'}`;
    if (rows.length) renderReviewPanel(rows, { showAll: true });
  }

  /* ================= 页面：统计 ================= */
  /* 能力估分卡片（统计页用）：有结果直接画，没结果先画「计算中」占位 */
  function abilityCardHtml(est, total) {
    const pred = (est && est.predicted) || {};
    const score = Number.isFinite(pred.score) ? Math.round(pred.score) : null;
    const weak = est
      ? (est.sections || []).filter(x => (x.n || 0) >= 2).sort((a, b) => (a.score || 0) - (b.score || 0))[0]
      : null;
    if (!total) return '';
    let subtitle = '按题目难度推算';
    let metrics;
    if (score == null) {
      subtitle = '正在计算…';
      metrics = [['预计卷面分', '…'], ['及格概率', '…'], ['最弱章节', '…']];
    } else if (est && est.insufficient) {
      subtitle = '作答样本不足，继续练习后会逐步完善';
      metrics = [['已答题数', total], ['估分状态', '待完善'], ['练习建议', '继续积累']];
    } else {
      metrics = [['预计卷面分', score], ['及格概率', Math.round((pred.passRate || 0) * 100) + '%'], [weak ? '最弱章节' : '暂无一章', weak ? Math.round(weak.score) : '—']];
    }
    return `<div class="card ability-summary">
      <div class="ability-head"><div><b>能力估分</b><span>${subtitle}</span></div></div>
      <div class="ability-metrics">${metrics.map(([label, value]) => `<div class="ability-metric"><span>${label}</span><b>${value}</b></div>`).join('')}</div>
    </div>`;
  }

  /* 统计页：先把「数字类」的卡一次性画出来（记录 + 题库元数据就够），
     章节表格随后一个库一个库地读、一个库一个库地算，不再让一万题挡在首帧前面。 */
  function statsNextCard(rec, wrongCount) {
    return `<section class="card study-next" id="study-next">
        ${rec ? `
          <div class="section-kicker">${rec.sampleLow ? '先补测再判断' : rec.estimated < 60 ? '推荐优先巩固' : '推荐继续练习'}</div>
          <div class="next-title">${escapeHtml(rec.title)}</div>
          <div class="next-meta">${escapeHtml(rec.bank)} · 答对 ${rec.correct}/${rec.total} 题 · 估算掌握 ${rec.estimated}%</div>
          <div class="next-reason">${rec.sampleLow ? `目前只有 ${rec.total} 题记录，先补测，不直接判定薄弱。` : '按正确率、样本量、答错次数和最近练习综合推荐。'}</div>
          <div class="next-actions">
            <button class="btn primary" id="practice-weakest" data-bank="${rec.bankId}" data-sec="${escapeHtml(rec.secIdx)}">${rec.sampleLow ? '补测这一章' : rec.estimated < 60 ? '练推荐章节' : '继续巩固'}</button>
            <button class="btn ghost" onclick="App.wrongRedo()" ${wrongCount ? '' : 'disabled'}>${wrongCount ? `错题重做（${wrongCount}）` : '暂无错题'}</button>
          </div>`
        : `
          <div class="section-kicker">推荐下一步</div>
          <div class="next-title">先完成一次练习</div>
          <div class="next-meta">有了作答记录后，这里会自动推荐需要巩固或补测的章节。</div>
          <div class="next-actions"><button class="btn primary" onclick="App.navigate('#/quiz-setup')">去练习</button></div>`}
      </section>`;
  }

  async function pageStats() {
    topbar('学习统计');
    /* 记录、练习历史和题库并行读取；统计页不再串行等待。 */
    const [summary, hist, banks] = await Promise.all([recordsSummary(), historyList(), DB.bankList()]);
    const s = { total: summary.total, correct: summary.correct, byDay: summary.byDay };
    const days = Object.entries(s.byDay).sort().slice(-14);
    const max = Math.max(1, ...days.map(([, v]) => v.total));
    const week = StatsModel.recentDays(s.byDay, 7);
    const weekSummary = StatsModel.periodSummary(week);
    const weekMax = Math.max(1, ...week.map(d => d.total));
    const acc = s.total ? Math.round(s.correct / s.total * 100) : 0;
    const wrongCount = summary.wrongCount;
    const histCount = hist.length;
    const view = $view();

    view.innerHTML = `
      <section class="card stats-overview">
        <div class="overview-ring" style="--acc:${acc}" role="img" aria-label="总体正确率 ${acc}%">
          <div><b>${acc}%</b><span>正确率</span></div>
        </div>
        <div class="overview-copy">
          <div class="overview-title">学习概况</div>
          <div class="overview-sub">${histCount} 次练习 · 每题按最近一次作答统计</div>
          <div class="overview-numbers">
            <div><b>${s.total}</b><span>累计答题</span></div>
            <div><b>${s.correct}</b><span>累计答对</span></div>
            <div><b>${wrongCount}</b><span>当前错题</span></div>
          </div>
        </div>
      </section>

      <section class="card study-next" id="study-next">
        <div class="section-kicker">推荐下一步</div>
        <div class="next-title">正在统计章节…</div>
        <div class="next-meta">题目多的账号要扫一遍题库，通常一秒内完成。</div>
      </section>

      <section class="card week-card">
        <div class="stats-section-head"><b>近 7 天练习</b><span>${weekSummary.total} 题 · 正确率 ${weekSummary.acc}%</span></div>
        <div class="week-chart" role="img" aria-label="近 7 天共答 ${weekSummary.total} 题，正确率 ${weekSummary.acc}%">
          ${week.map(d => `<div class="week-day" title="${d.key}：答对 ${d.correct}/${d.total} 题">
            <span class="week-value">${d.total || ''}</span>
            <div class="week-track"><i style="height:${d.total ? Math.max(8, Math.round(d.total / weekMax * 100)) : 0}%"></i></div>
            <span class="week-weekday">${d.weekday}</span><small>${d.label}</small>
          </div>`).join('')}
        </div>
        <div class="week-note">${weekSummary.total ? `这一周答对 ${weekSummary.correct} 题；空白日期表示没有练习。` : '近 7 天还没有练习，今天从推荐章节开始。'}</div>
      </section>

      <section class="card chapter-stats-card" id="chapter-card">
        <div class="stats-section-head"><b>章节掌握</b><span>统计中</span></div>
        <div class="stats-empty" id="chapter-loading">正在读题库…</div>
      </section>

      <section class="card recent-card">
        <div class="stats-section-head"><b>最近练习</b><button id="all-history">全部 ${histCount} 次 ›</button></div>
        ${hist.length ? `<div class="recent-list">${hist.slice(0, 3).map(rec => `
          <button class="recent-item" data-hid="${escapeHtml(rec.id)}">
            <span class="recent-main"><b>${escapeHtml(rec.label)}</b><small>${fmtTime(rec.at)} · ${rec.correct}/${rec.total} 题</small></span>
            <span class="recent-acc ${rec.acc >= 60 ? 'good' : 'weak'}">${rec.acc}${rec.exam ? '分' : '%'}</span><i>›</i>
          </button>`).join('')}</div>`
        : '<div class="stats-empty">完成练习或考试后，可在这里快速回看。</div>'}
      </section>

      <details class="card trend-card stats-more">
        <summary><b>更多分析</b><span>能力估分 · 近 14 日趋势</span><i>›</i></summary>
        <div class="trend-body">
          <div id="ability-card">${abilityCardHtml(null, s.total)}</div>
          <section><div class="trend-title">近 14 日答题量</div>
          ${days.length ? `<div class="chart">
            ${days.map(([d, v]) => `<div class="col" title="${d}：${v.total} 题">
              <div class="col-track"><div class="col-bar" style="height:${Math.round(v.total / max * 100)}%"></div></div>
              <span class="col-label"><b class="lb-num">${v.total}</b><span class="lb-full">${d.slice(5)}</span><span class="lb-mini">${d.slice(8)}</span></span></div>`).join('')}
          </div>` : '<div class="muted">暂无答题记录</div>'}
          </section>
          <section><div class="trend-title">近 14 日正确率</div>
          ${days.length ? `<div class="chart">
            ${days.map(([d, v]) => {
              const a = v.total ? Math.round(v.correct / v.total * 100) : 0;
              return `<div class="col" title="${d}：${a}%（${v.correct}/${v.total}）">
                <div class="col-track"><div class="col-bar" style="height:${v.total ? Math.max(a, 3) : 3}%;background:${v.total && a >= 60 ? 'var(--ok,#3ba776)' : 'var(--bad,#e05656)'}"></div></div>
                <span class="col-label"><b class="lb-num" style="color:${v.total && a >= 60 ? 'var(--ok,#3ba776)' : 'var(--bad,#e05656)'}">${a}%</b><span class="lb-sub">${v.total} 题</span></span></div>`;
            }).join('')}
          </div>` : '<div class="muted">暂无答题记录</div>'}
          </section>
        </div>
      </details>`;

    view.querySelectorAll('[data-hid]').forEach(el => {
      el.onclick = () => navigate('#/history/' + el.dataset.hid);
    });
    const allHistory = document.getElementById('all-history');
    if (allHistory) allHistory.onclick = () => navigate('#/history');

    /* ---- 章节正确率：题目 → 章节 → 最近一次作答（薄弱章节置顶） ----
       只投影 id / bankId / secIdx / type / answer，一个库读完让一帧，
       首屏不再被「把全部题目读进内存」卡住。 */
    const allQ = [];
    let read = 0, since = performance.now();
    for (const b of banks) {
      if (!document.getElementById('chapter-card')) return;
      try {
        const part = await DB.pickByBank(b.id, ['id', 'bankId', 'secIdx']);
        for (const q of part) allQ.push(q);
      } catch (e) { console.error('[stats] 读题库失败', e); }
      read++;
      const tip = document.getElementById('chapter-loading');
      if (tip) tip.textContent = `正在读题库… ${read}/${banks.length}`;
      /* 只有真的花了时间才让帧：设备快就一口气算完，慢设备也不会超过一帧不动 */
      if (performance.now() - since > 12) { await nextPaint(); since = performance.now(); }
    }
    if (!document.getElementById('chapter-card')) return;

    const latest = summary.latest;
    const rows = StatsModel.chapterRows(latest, banks, allQ, { globalAcc: acc });
    const recommendation = rows[0] || null;
    const weakCount = rows.filter(r => !r.sampleLow && r.acc < 60).length;
    let onlyWeak = false;
    const LIMIT = 6;

    /* 推荐卡（原来在首帧里，现在等章节算完再替换占位） */
    const nextEl = document.getElementById('study-next');
    if (nextEl) {
      nextEl.outerHTML = statsNextCard(recommendation, wrongCount);
      const weakBtn = document.getElementById('practice-weakest');
      if (weakBtn && recommendation) weakBtn.onclick = () => practiceSection(weakBtn.dataset.bank, weakBtn.dataset.sec);
    }

    /* 章节卡骨架 */
    const card = document.getElementById('chapter-card');
    if (card) {
      card.innerHTML = `
        <div class="stats-section-head"><b>章节掌握</b><span>${weakCount} 个薄弱章节</span></div>
        ${rows.length ? `
        <div class="chips stats-filter" id="sec-filter">
          <button class="chip on" data-v="all">全部（${rows.length}）</button>
          <button class="chip" data-v="weak">薄弱 &lt;60%（${weakCount}）</button>
        </div>
        <div id="sec-acc-list"></div>
        <button class="btn ghost" id="sec-more" style="display:none;margin-top:8px"></button>`
        : '<div class="stats-empty">还没有章节数据，练几道题后就能看到掌握情况。</div>'}`;
    }

    /* 能力估分：命中缓存就立刻出卡；没缓存先画「计算中」，让页面先出来再算 */
    const cachedEst = (s.total && abilityCache && abilityCache.key === abilityKey(allQ, hist)) ? abilityCache.est : null;
    const abilityEl = document.getElementById('ability-card');
    if (abilityEl && cachedEst) abilityEl.innerHTML = abilityCardHtml(cachedEst, s.total);
    if (!cachedEst && s.total > 0) {
      setTimeout(async () => {
        const el = document.getElementById('ability-card');
        if (!el || !el.isConnected) return;
        try {
          const est = (await abilityCompute(allQ, hist)).est;
          const live = document.getElementById('ability-card');
          if (live) live.innerHTML = abilityCardHtml(est, s.total);
        } catch (e) {
          console.error('[ability] 统计页估分失败', e);
        }
      }, 0);
    }

    if (!rows.length) return;
    let expanded = false;
    const listEl = document.getElementById('sec-acc-list');
    const moreBtn = document.getElementById('sec-more');

    function renderRows() {
      let arr = onlyWeak ? rows.filter(r => !r.sampleLow && r.acc < 60) : rows;
      const show = expanded ? arr : arr.slice(0, LIMIT);
      listEl.innerHTML = arr.length ? show.map(r => {
        const level = StatsModel.mastery(r.acc, r.total);
        return `
        <button type="button" class="sec-acc-row" data-bank="${r.bankId}" data-sec="${escapeHtml(r.secIdx)}">
          <span class="sec-acc-top">
            <span class="sec-acc-name" title="${escapeHtml((r.bank ? r.bank + ' · ' : '') + r.title)}">${escapeHtml((r.bank ? r.bank + ' · ' : '') + r.title)}</span>
            <span class="sec-acc-num ${level.tone}">${r.acc}%<small>${level.label}</small></span>
          </span>
          <span class="acc-track"><i class="acc-fill ${level.tone}" style="width:${r.acc}%"></i></span>
          <span class="sec-acc-meta"><span>答对 ${r.correct}/${r.total} 题</span><span>练这一章 ›</span></span>
        </button>`;
      }).join('') : '<div class="stats-empty">这一档暂时没有章节</div>';
      listEl.querySelectorAll('.sec-acc-row').forEach(el => {
        el.onclick = () => practiceSection(el.dataset.bank, el.dataset.sec);
      });
      if (arr.length > LIMIT) {
        moreBtn.style.display = '';
        moreBtn.textContent = expanded ? '收起' : `展开全部 ${arr.length} 个章节`;
      } else moreBtn.style.display = 'none';
    }
    document.getElementById('sec-filter').onclick = (e) => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      document.getElementById('sec-filter').querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      onlyWeak = b.dataset.v === 'weak';
      expanded = false;
      renderRows();
    };
    moreBtn.onclick = () => { expanded = !expanded; renderRows(); };
    renderRows();
  }

  /** 统计页点章节 → 直接开练这一章（学习模式，只练有答案的题） */
  async function practiceSection(bankId, secIdx) {
    const key = bankId + ':' + (secIdx || '');
    if (!await guardUnfinishedSession()) return;
    session = await QuizBuilder.fromBanks([bankId], { filterType: 'answered', secKeys: new Set([key]), shuffle: await prefShuffle() });
    if (!session.total) return toast('该章节没有带答案的题可练');
    navigate('#/quiz');
  }

  /* ================= 页面：设置 ================= */
  /* ---- 「我的」页（v1.7.2）：主流 App 的最后一栏——个人中心承载低频入口，
     设置从底部导航收进来，底部五栏回归纯功能页 ---- */
  async function pageMe() {
    topbar('我的');
    const banks = await DB.bankList();
    const qTotal = banks.reduce((n, b) => n + (b.count || 0), 0);
    const nNotes = await noteCount();
    $view().innerHTML = `
      <section class="me-hero">
        <div class="me-hero-top">
          <div class="me-avatar">刷</div>
          <div class="me-hero-copy">
            <div class="me-name">刷题宝</div>
            <div class="me-sub">本地离线 · 数据只存本机</div>
          </div>
          <span class="me-version">v${VERSION}</span>
        </div>
        <div class="me-stats">
          <div class="me-stat"><b>${banks.length}</b><span>题库</span></div>
          <div class="me-stat"><b>${qTotal}</b><span>题目</span></div>
          <div class="me-stat"><b>${nNotes}</b><span>笔记</span></div>
        </div>
      </section>
      <div class="me-section-title">偏好与数据</div>
      <div class="card me-list">
        <button class="me-entry" onclick="App.navigate('#/settings')">
          <span class="me-ico c-primary"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.4-2.3 1a8 8 0 0 0-1.7-1L14.5 3h-5L9 6a8 8 0 0 0-1.7 1L5 6.1 3 9.5 5 11a7 7 0 0 0 0 2l-2 1.5 2 3.4 2.3-1a8 8 0 0 0 1.7 1l.5 3.1h5l.4-3.1a8 8 0 0 0 1.7-1l2.3 1 2-3.4-2-1.5a7 7 0 0 0 .1-1z"/></svg></span>
          <span class="me-label">设置<small>作答、外观、智能工具与备份</small></span>
          <span class="me-chev"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></span>
        </button>
        <button class="me-entry" onclick="App.navigate('#/notes')">
          <span class="me-ico c-amber"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M8 7h8M8 11h6"/></svg></span>
          <span class="me-label">我的笔记<small>${nNotes ? nNotes + ' 条笔记' : '给题目写感悟'}</small></span>
          <span class="me-chev"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></span>
        </button>
        <button class="me-entry" onclick="App.navigate('#/recycle')">
          <span class="me-ico c-slate"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 15H6L5 6M10 11v5M14 11v5"/></svg></span>
          <span class="me-label">回收站<small>恢复误删的题库或题目</small></span>
          <span class="me-chev"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></span>
        </button>
        <button class="me-entry" id="check-update">
          <span class="me-ico c-green"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.34 5.66M20 4v7h-7"/></svg></span>
          <span class="me-label">检查更新<small>查看新版本与更新内容</small></span>
          <span class="me-chev"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></span>
        </button>
      </div>
      <div class="me-footnote">题库与作答数据只保存在本机，建议定期导出备份。</div>`;

    /* 检查更新：拉 GitHub 最新 Release 对比版本号，有新版直接打开 APK 下载直链 */
    document.getElementById('check-update').onclick = async () => {
      toast('正在检查更新…');
      try {
        const r = await fetch('https://api.github.com/repos/Chad3486/shuati-bao/releases/latest');
        const d = await r.json();
        const latest = String(d.tag_name || '').replace(/^v/, '');
        if (!latest) throw new Error('no tag');
        if (latest === VERSION) return toast(`已是最新版本 v${VERSION}`);
        if (latest > VERSION) {
          const apk = (d.assets || []).find(a => /apk$/i.test(a.name));
          toast(`发现新版本 v${latest}，正在打开下载…`);
          window.open(apk ? apk.browser_download_url : d.html_url, '_blank');
        } else {
          toast(`当前 v${VERSION} 比线上 v${latest} 还新`);
        }
      } catch (e) {
        toast('检查失败（无网络？），去浏览器打开 GitHub Releases');
        window.open('https://github.com/Chad3486/shuati-bao/releases', '_blank');
      }
    };
  }

  async function pageSettings() {
    topbar('设置');
    const cfg = await LLM.getConfig();
    const themeRaw = (await DB.metaGet('theme')) || 'light';
    const dcfg = await dailyCfg();
    /* 老版本存过 'auto'（跟随系统）：WebView 里取不到系统深色，等于没用，直接按当前系统检测结果落成日间/夜间 */
    const theme = themeRaw === 'auto'
      ? ((window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light')
      : themeRaw;
    $view().innerHTML = `
      <div class="card">
        <div class="card-title">外观</div>
        <div class="seg" id="seg-theme">
          <button data-v="light" class="${theme === 'light' ? 'on' : ''}">☀ 日间</button>
          <button data-v="dark" class="${theme === 'dark' ? 'on' : ''}">🌙 夜间</button>
        </div>
      </div>
      <div class="card">
        <div class="card-title">每日一练</div>
        <div class="muted small">每个题库每天一组，题数和配比自己定；同一天题集固定，做一半退出再进还是这一组</div>
        <div class="dset-num-row">
          <label class="dset-num"><span>每个题库每天</span>
            <input id="dset-size" type="number" min="1" max="60" value="${dcfg.size}"><em>题</em>
          </label>
        </div>
        <div class="field" style="margin-top:10px"><span>配比（错题 / 新题 / 复习，按比例凑够上面的题数）</span>
          <div class="dset-num-row">
            <label class="dset-num"><span>错题</span><input id="dset-wrong" type="number" min="0" value="${dcfg.quota.wrong}"></label>
            <label class="dset-num"><span>新题</span><input id="dset-fresh" type="number" min="0" value="${dcfg.quota.fresh}"></label>
            <label class="dset-num"><span>复习</span><input id="dset-review" type="number" min="0" value="${dcfg.quota.review}"></label>
          </div>
        </div>
        <div class="field" style="margin-top:10px"><span>判分时机（答题时要不要立刻看答案）</span>
          <div class="seg" id="dset-reveal">
            <button data-v="now" class="${(dcfg.reveal || 'now') === 'now' ? 'on' : ''}">边做边看答案</button>
            <button data-v="after" class="${dcfg.reveal === 'after' ? 'on' : ''}">交卷后看答案</button>
          </div>
        </div>
        <button class="btn primary" id="dset-save">保存默认设置</button>
        <div class="muted small" id="dset-hint" style="margin-top:8px">单个题库想单独设（题数 / 配比 / 只练某几章 / 判分时机）：到「每日一练」页点该题库右边的 ⚙</div>
      </div>
      <div class="card">
        <div class="card-title">AI 接口（「文件 → AI 转范式」/「AI 智能对位」使用）</div>
        <label class="field"><span>Base URL</span>
          <input id="set-url" value="${escapeHtml(cfg.baseUrl)}" placeholder="https://api.deepseek.com/v1">
        </label>
        <label class="field"><span>API Key</span>
          <input id="set-key" type="password" value="${escapeHtml(cfg.apiKey)}" placeholder="sk-...">
        </label>
        <div class="muted small">⚠ Key 明文保存在本机浏览器（IndexedDB），不上传服务器；请勿在共用设备上保存，泄露需到服务商处作废重换</div>
        <label class="field"><span>模型（填好上方接口地址和 Key 后，点「获取列表」自动拉取，不用手填）</span>
          <div style="display:flex;gap:8px">
            <select id="set-model-sel" style="flex:1">
              <option value="${escapeHtml(cfg.model)}" selected>${escapeHtml(cfg.model || '（未设置）')}</option>
              <option value="__custom">自定义（手填模型名）</option>
            </select>
            <button class="btn ghost" id="fetch-models" type="button" style="flex:0 0 auto;white-space:nowrap">↻ 获取列表</button>
          </div>
        </label>
        <label class="field" id="set-model-custom-wrap" style="display:none"><span>自定义模型名</span>
          <input id="set-model" placeholder="任意 OpenAI 兼容模型名">
        </label>
        <label class="field"><span>视觉模型（图片识别用，留空 = 跟随主模型）</span>
          <input id="set-vmodel" value="${escapeHtml(cfg.visionModel || '')}" placeholder="如 glm-4v / qwen-vl-plus / gpt-4o-mini，需支持图片输入">
        </label>
        <div class="muted small">图片识别（导入图片 / 图片型 Word）走「视觉模型」：默认跟随主模型；若主模型不支持图片（如 deepseek-chat），请单独填写支持图片的模型名</div>
        <label class="field"><span>解析并发数（1-8，越大越快，过高可能被限流）</span>
          <input id="set-conc" type="number" min="1" max="8" value="${cfg.concurrency || 4}">
        </label>
        <label class="field"><span>单次费用上限（¥，0 = 不限，实耗达到即自动暂停）</span>
          <input id="set-cap" type="number" min="0" step="0.1" value="${cfg.capYuan != null ? cfg.capYuan : 0}">
        </label>
        <div class="muted small">费用预估沿用已保存的单价（参考价）；上方列表来自接口 /models，选不到的模型选「自定义」手填</div>
        <div class="btn-row">
          <button class="btn ghost" id="test-btn">测试连接</button>
          <button class="btn primary" id="save-btn">保存</button>
        </div>
        <div class="muted small" id="test-result"></div>
      </div>
      <div class="card">
        <div class="card-title">数据</div>
        <div class="btn-row">
          <button class="btn ghost" onclick="App.navigate('#/import')">导入题库</button>
          <button class="btn ghost" onclick="App.navigate('#/canon')">粘贴导入</button>
        </div>
        <div class="btn-row">
          <button class="btn ghost" onclick="App.clearRecords()">清空答题记录</button>
        </div>
      </div>
      <div class="card">
        <div class="card-title">备份与恢复</div>
        <p class="muted small">题库存于浏览器，清浏览器数据会丢失。导出 JSON 备份可跨设备迁移（换手机 / 换浏览器时用）。</p>
        <button class="btn primary" id="backup-btn">导出全部题库</button>
        <button class="btn ghost" id="restore-btn" style="margin-left:8px">导入备份</button>
        <input type="file" id="restore-input" accept=".json" style="display:none">
        <div class="muted small" id="backup-status"></div>
      </div>
      <div class="muted small center">刷题宝 v${VERSION} · 本地题库存储于浏览器 IndexedDB<br>手机浏览器打开即用，可"添加到主屏幕"当 APP 使用</div>`;

    // 备份：导出全部题库 JSON（APK 走原生桥接写 Download，浏览器走 <a download>）
    document.getElementById('backup-btn').onclick = async () => {
      const st = document.getElementById('backup-status');
      try {
        const banks = await DB.bankList();
        if (!banks.length) return toast('题库为空，无可导出');
        const all = { version: 1, exportedAt: new Date().toISOString(), banks, questions: {} };
        for (const b of banks) all.questions[b.id] = await DB.questionsByBank(b.id);
        const fileName = `刷题宝备份_${new Date().toISOString().slice(0, 10)}.json`;
        const r = await saveTextFile(fileName, JSON.stringify(all), 'application/json');
        st.textContent = `✓ 已导出 ${banks.length} 个题库、${banks.reduce((s, b) => s + b.count, 0)} 题 → ${r.path}`;
      } catch (e) {
        st.textContent = '⚠ ' + (e.message || String(e)).slice(0, 80);
      }
    };
    // 恢复：导入备份 JSON（按题库名合并，已有同名库跳过）
    const restoreInput = document.getElementById('restore-input');
    document.getElementById('restore-btn').onclick = () => restoreInput.click();
    restoreInput.onchange = async () => {
      const f = restoreInput.files[0];
      if (!f) return;
      const st = document.getElementById('backup-status');
      st.textContent = '读取备份…';
      try {
        const data = JSON.parse(await f.text());
        if (!data.banks || !data.questions) throw new Error('不是有效的备份文件');
        const existing = await DB.bankList();
        const existingNames = new Set(existing.map(b => b.name));
        let added = 0, skipped = 0;
        for (const b of data.banks) {
          if (existingNames.has(b.name)) { skipped++; continue; }
          const qs = data.questions[b.id] || [];
          const newId = DB.uid();
          const nb = { ...b, id: newId, createdAt: Date.now() };
          const nqs = qs.map(q => ({ ...q, id: DB.uid(), bankId: newId }));
          await DB.questionAddMany(nqs);
          await DB.bankAdd(nb);
          added++;
        }
        st.textContent = `✓ 恢复完成：导入 ${added} 个题库${skipped ? `，跳过同名 ${skipped} 个` : ''}`;
        toast('备份已恢复');
      } catch (e) {
        st.textContent = '⚠ ' + e.message.slice(0, 80);
      }
    };

    // 判分时机：点一下即时高亮，随「保存默认设置」一起落库
    const dsetReveal = document.getElementById('dset-reveal');
    if (dsetReveal) dsetReveal.onclick = (e) => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      dsetReveal.querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
    };

    // 每日一练默认设置：数字自己填，保存后当天重排（plan 里比对 sig，对不上会重生成）
    const dHint = document.getElementById('dset-hint');
    document.getElementById('dset-save').onclick = async () => {
      const size = Math.max(1, Math.min(60, parseInt(document.getElementById('dset-size').value, 10) || 8));
      const quota = normQuota({
        wrong: document.getElementById('dset-wrong').value,
        fresh: document.getElementById('dset-fresh').value,
        review: document.getElementById('dset-review').value
      });
      const c = await dailyCfg();
      c.size = size;
      c.quota = quota;
      const rvBtn = document.querySelector('#dset-reveal button.on');
      c.reveal = rvBtn && rvBtn.dataset.v === 'after' ? 'after' : 'now';
      await DB.metaSet('dailyCfg', c);
      await DB.metaSet('dailySize', size);       // 兼容旧键
      dHint.textContent = `✓ 已保存：默认每库 ${size} 题（错题 ${quota.wrong} · 新题 ${quota.fresh} · 复习 ${quota.review}，按比例凑够 ${size} 题）`;
      toast('默认设置已保存');
    };

    // 外观切换：立即生效并保存
    const segTheme = document.getElementById('seg-theme');
    if (segTheme) segTheme.onclick = async (e) => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      segTheme.querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      await DB.metaSet('theme', b.dataset.v);
      applyTheme();
      toast(b.dataset.v === 'dark' ? '已切换夜间' : '已切换日间');
    };


    /* 模型下拉：点「获取列表」按接口地址 + Key 拉取 /models，真实模型自动填充；拉不到可手填 */
    const curPrice = { priceIn: cfg.priceIn != null ? cfg.priceIn : 2, priceOut: cfg.priceOut != null ? cfg.priceOut : 8 };
    const selModel = document.getElementById('set-model-sel');
    selModel.onchange = () => {
      document.getElementById('set-model-custom-wrap').style.display = selModel.value === '__custom' ? '' : 'none';
    };
    document.getElementById('fetch-models').onclick = async () => {
      const base = document.getElementById('set-url').value.trim().replace(/\/+$/, '');
      const key = document.getElementById('set-key').value.trim();
      if (!base) return toast('先填接口地址再拉取');
      const btn = document.getElementById('fetch-models');
      btn.textContent = '拉取中…'; btn.disabled = true;
      try {
        const headers = key ? { Authorization: 'Bearer ' + key } : {};
        let resp = await fetch(base + '/models', { headers });
        if (resp.status === 404) resp = await fetch(base + '/v1/models', { headers }); // 地址没带 /v1 时兜底
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const data = await resp.json();
        const ids = (data.data || data.models || []).map(m => (typeof m === 'string' ? m : (m.id || m.name))).filter(Boolean).sort();
        if (!ids.length) throw new Error('接口返回空列表');
        const cur = selModel.value === '__custom' ? (document.getElementById('set-model').value.trim() || cfg.model) : selModel.value;
        selModel.innerHTML = ids.map(id => `<option value="${escapeHtml(id)}" ${id === cur ? 'selected' : ''}>${escapeHtml(id)}</option>`).join('')
          + `<option value="__custom" ${ids.includes(cur) ? '' : 'selected'}>自定义（手填模型名）</option>`;
        document.getElementById('set-model-custom-wrap').style.display = ids.includes(cur) ? 'none' : '';
        if (!ids.includes(cur)) document.getElementById('set-model').value = cur || '';
        toast(`✓ 拉到 ${ids.length} 个模型，直接选一个保存即可`);
      } catch (e) {
        toast('拉取失败：' + e.message + '（检查地址/Key，或选「自定义」手填）', 4000);
      } finally {
        btn.textContent = '↻ 获取列表'; btn.disabled = false;
      }
    };

    const readCfgForm = () => ({
      baseUrl: document.getElementById('set-url').value.trim(),
      apiKey: document.getElementById('set-key').value.trim(),
      model: selModel.value === '__custom'
        ? (document.getElementById('set-model').value.trim() || 'deepseek-chat')
        : selModel.value,
      visionModel: (document.getElementById('set-vmodel')?.value || '').trim(),
      concurrency: Math.max(1, Math.min(8, parseInt(document.getElementById('set-conc').value, 10) || 4)),
      maxTokens: cfg.maxTokens != null ? cfg.maxTokens : 8192,   // 已从设置页移除，沿用旧值/默认
      priceIn: curPrice.priceIn,
      priceOut: curPrice.priceOut,
      capYuan: Math.max(0, parseFloat(document.getElementById('set-cap').value) || 0)
    });
    document.getElementById('save-btn').onclick = async () => {
      await LLM.saveConfig(readCfgForm());
      toast('已保存');
    };
    document.getElementById('test-btn').onclick = async () => {
      const r = document.getElementById('test-result');
      r.textContent = '测试中…';
      // 先临时保存再测试
      await LLM.saveConfig(readCfgForm());
      try {
        const ok = await LLM.testConnection();
        r.textContent = '✓ 连接成功：' + ok.slice(0, 50);
      } catch (e) {
        r.textContent = '✗ ' + e.message.slice(0, 120);
      }
    };
  }

  async function clearRecords() {
    if (!await confirmDialog('全部答题记录和错题本会被清空，题目本身不受影响。', { title: '清空答题记录？', confirmText: '清空', danger: true })) return;
    await DB.clearRecords();
    await DB.metaSet('quizHistory', []);
    abilityCache = null;   // 清空记录后不要再拿旧的估分缓存（否则统计页会显示没数据时的假估分）
    toast('已清空');
    render();
  }

  /* ================= 工具 ================= */
  /* v1.8.36 性能：题目排序键是「节序号-题号」，原来用 localeCompare('zh',{numeric:true})，
     4200 题光排序就要 200ms 以上（手机上更久），是点开「选题」卡一下的大头。
     这里换成纯数值比较，排序结果一致（按节、再按题号），耗时几乎为 0。 */
  const NUM_KEY_RE = /^\d+$/;
  function cmpQuestionKey(a, b) {
    const pa = String(a == null ? '' : a), pb = String(b == null ? '' : b);
    if (pa === pb) return 0;
    const da = pa.indexOf('-'), db = pb.indexOf('-');
    if (da < 0 || db < 0) return pa < pb ? -1 : 1;
    const as = pa.slice(0, da), bs = pb.slice(0, db);
    if (NUM_KEY_RE.test(as) && NUM_KEY_RE.test(bs) && +as !== +bs) return +as - +bs;
    const an = pa.slice(da + 1), bn = pb.slice(db + 1);
    if (NUM_KEY_RE.test(an) && NUM_KEY_RE.test(bn)) {
      if (+an !== +bn) return +an - +bn;
      return pa < pb ? -1 : 1;
    }
    // 非「节-题号」形态的怪 key（历史数据）：退回原来的中文数字排序，保证顺序与旧版一致
    return pa.localeCompare(pb, 'zh', { numeric: true });
  }
  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  /* 让浏览器真的画出这一帧再继续（requestIdleCallback 在没有空闲时会等到 timeout，
     一万题那种长任务里反而拖慢；这里用 rAF + 60ms 兜底，最坏也就多等一帧） */
  function nextPaint() {
    return new Promise((resolve) => {
      let done = false;
      const fin = () => { if (!done) { done = true; resolve(); } };
      if (window.requestAnimationFrame) window.requestAnimationFrame(() => setTimeout(fin, 0));
      setTimeout(fin, 60);
    });
  }

  /* 日期格式化：不用 toLocaleDateString —— 它在 Android WebView 上每次要走 ICU，
     首页十几张卡加起来能有几十毫秒（列表卡顿的来源之一）。 */
  function fmtDate(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  }

  /* ================= 启动 ================= */
  async function init() {
    try {
      await DB.open();
      await applyTheme();
      // 系统主题变化时（仅"跟随系统"模式）实时跟随
      if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onChange = () => applyTheme();
        if (mq.addEventListener) mq.addEventListener('change', onChange);
        else if (mq.addListener) mq.addListener(onChange);
      }
      window.addEventListener('hashchange', render);
      setupSheetScrollLock();
      render();
      if (DB.isFallback && DB.isFallback()) {
        const keep = DB.fallbackPersistent && DB.fallbackPersistent();
        toast(keep
          ? '当前环境禁用了 IndexedDB，已改用浏览器本地存储，可正常使用'
          : '当前环境禁用了本地数据库，已改用临时存储：关闭页面后数据不保留，建议用手机浏览器打开本文件', 5000);
      }
    } catch (e) {
      // 兜底：任何启动异常也要给出提示，绝不白屏
      console.error('[App] 启动失败', e);
      const v = document.getElementById('view');
      if (v) v.innerHTML = '<div class="card"><div class="card-title">启动失败</div><div class="muted">' +
        ((e && e.message) || e) + '</div></div>';
    }
  }

  /* ================= 题库体检（Audit）/ 能力估分（Ability）/ 每日一练（Daily） ================= */
  const QTYPE_NAME = { single: '单选题', multi: '多选题', judge: '判断题', fill: '填空题' };
  const AUDIT_LEVEL_NAME = { error: '错误', warn: '警告', info: '提示' };
  const AUDIT_GROUP_TITLE = {
    'ans-out-of-range': '答案不在选项里',
    'dup-option-text': '选项文本重复',
    'missing-option-key': '选项字母跳号',
    'single-multi-mismatch': '题型与答案数量不符',
    'answer-explanation-conflict': '解析与答案矛盾',
    'judge-shape': '判断题格式异常',
    'stem-truncated': '题干疑似被截断',
    'empty-explanation': '缺解析',
    'duplicate-question': '疑似重复题'
  };

  async function allBanksQuestions() {
    const banks = await DB.bankList();
    const questions = [];
    for (const b of banks) questions.push(...await DB.questionsByBank(b.id));
    return { banks, questions };
  }

  function todayKey() {
    return (typeof Daily !== 'undefined' && Daily.dateKey)
      ? Daily.dateKey(Date.now())
      : new Date().toISOString().slice(0, 10);
  }

  /* ---------- 页面：题库体检 ---------- */
  async function pageAudit(params) {
    const bankId = params && params[0];
    const bank = bankId ? await DB.bankGet(bankId) : null;
    if (bankId && !bank) return navigate('#/home');
    topbar(bank ? '体检 · ' + String(bank.name).slice(0, 8) : '题库体检', bankId ? '#/bank/' + bankId : '#/home');

    const qs = bankId ? await DB.questionsByBank(bankId) : (await allBanksQuestions()).questions;
    if (!qs.length) {
      $view().innerHTML = '<div class="empty" style="padding:40px 0">这里还没有题目，先导入题库再体检</div>';
      return;
    }
    const res = Audit.bank(qs) || { summary: {}, issues: [] };
    const byId = new Map(qs.map(q => [q.id, q]));
    const sum = res.summary || {};
    const nErr = Number(sum.error) || 0, nWarn = Number(sum.warn) || 0, nInfo = Number(sum.info) || 0;
    const issues = Array.isArray(res.issues) ? res.issues : [];
    let filter = nErr ? 'error' : 'all';

    $view().innerHTML = `
      <div class="audit-sum">
        <div class="audit-stat error"><b>${nErr}</b><span>必须修</span></div>
        <div class="audit-stat warn"><b>${nWarn}</b><span>建议看</span></div>
        <div class="audit-stat info"><b>${nInfo}</b><span>可忽略</span></div>
      </div>
      <div class="muted small" style="margin:2px 0 4px">
        体检只判断机器能确定的问题：答案与选项/题型对不上、选项重复、题干重复、解析与答案矛盾。
        「解析写得对不对」这类语义问题不判。点任意一条可直接改题。
      </div>
      <div class="chips" id="audit-filter">
        <button class="chip" data-v="all">全部 ${issues.length}</button>
        <button class="chip" data-v="error">错误 ${nErr}</button>
        <button class="chip" data-v="warn">警告 ${nWarn}</button>
        <button class="chip" data-v="info">提示 ${nInfo}</button>
      </div>
      <div id="audit-list"></div>
      <button class="btn ghost big" id="audit-export" style="margin-top:14px">导出体检报告（.md）</button>`;

    const listEl = document.getElementById('audit-list');
    const filterEl = document.getElementById('audit-filter');
    const chips = [...filterEl.querySelectorAll('button[data-v]')];
    const syncChips = () => chips.forEach(b => b.classList.toggle('on', b.dataset.v === filter));

    const draw = () => {
      syncChips();
      const cur = issues.filter(it => filter === 'all' || it.level === filter);
      if (!cur.length) {
        listEl.innerHTML = `<div class="empty" style="padding:30px 0">${filter === 'all' ? '✓ 没查出问题' : '这一档没有条目'}</div>`;
        return;
      }
      const stemOf = qid => {
        const q = byId.get(qid);
        const t = q ? String(q.stem || '').replace(/\s+/g, ' ') : '';
        return t.length > 42 ? t.slice(0, 42) + '…' : t;
      };
      const groups = new Map();
      for (const it of cur) {
        if (!groups.has(it.code)) groups.set(it.code, []);
        groups.get(it.code).push(it);
      }
      listEl.innerHTML = [...groups].map(([code, list]) => `
        <div class="audit-group">
          <div class="audit-group-title">${escapeHtml(AUDIT_GROUP_TITLE[code] || code)}<span class="muted small">${list.length} 条</span></div>
          ${list.slice(0, 60).map(it => `
            <div class="audit-item" data-qid="${escapeHtml(String(it.qid || ''))}">
              <span class="audit-badge ${it.level}">${AUDIT_LEVEL_NAME[it.level] || it.level}</span>
              <div class="audit-body">
                ${stemOf(it.qid) ? `<div class="audit-stem">${escapeHtml(stemOf(it.qid))}</div>` : ''}
                <div class="audit-msg">${escapeHtml(String(it.message || ''))}</div>
                ${it.hint ? `<div class="audit-hint">${escapeHtml(String(it.hint))}</div>` : ''}
              </div>
              <span class="audit-no">${it.no != null ? '第 ' + escapeHtml(String(it.no)) + ' 题' : ''}</span>
            </div>`).join('')}
          ${list.length > 60 ? `<div class="muted small" style="padding:8px 0">还有 ${list.length - 60} 条（导出报告看全部）</div>` : ''}
        </div>`).join('');
      listEl.querySelectorAll('[data-qid]').forEach(el => {
        el.onclick = () => {
          if (!el.dataset.qid) return;
          openQuestionEditor(el.dataset.qid, () => render());
        };
      });
    };

    filterEl.onclick = e => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      filter = b.dataset.v;
      draw();
    };
    document.getElementById('audit-export').onclick = async () => {
      try {
        const md = Audit.report(issues, {
          bankName: bank ? bank.name : '全部题库',
          date: new Date().toLocaleString(),
          total: qs.length
        });
        const safe = String(bank ? bank.name : '全部题库').replace(/[\\/:*?"<>|]/g, '_').slice(0, 20);
        const r = await saveTextFile(`体检报告-${safe}-${todayKey()}.md`, md, 'text/markdown');
        toast('已导出：' + r.path);
      } catch (e) {
        toast('导出失败：' + String(e.message || e).slice(0, 60));
      }
    };
    draw();
  }

  /* 入口：从题库页点「体检」进来 */
  function openAudit(bankId) {
    navigate(bankId ? '#/audit/' + bankId : '#/audit');
  }

  /* 入口：从题库页点「今日一练」直接开这个库的一组 */
  function dailyBank(bankId) {
    startDaily(bankId, false);
  }

  /* ---------- 能力估分 ---------- */
  /* 一次读全部作答记录，同时算出统计页要的所有东西（总数/正确/按日/每题最近一次/错题数）。
     原来是 DB.stats + DB.wrongQuestions + DB.latestByQuestion 三次全表扫描，记录一多就是三倍开销。 */
  async function recordsSummary() {
    const recs = await DB.recordsAll();
    const byDay = {};
    const latest = {};
    let correct = 0;
    for (const r of recs) {
      const t = r.time || 0;
      const day = StatsModel.dayKey(new Date(t));
      const cell = byDay[day] || (byDay[day] = { total: 0, correct: 0 });
      cell.total++;
      if (r.correct) { correct++; cell.correct++; }
      const p = latest[r.questionId];
      if (!p || t > p.time) latest[r.questionId] = { correct: !!r.correct, time: t };
    }
    let wrongCount = 0;
    for (const qid in latest) if (!latest[qid].correct) wrongCount++;
    return { total: recs.length, correct, wrong: recs.length - correct, byDay, latest, wrongCount };
  }

  /* 估分缓存：同样的题目/作答不变就复用，避免每次进统计页都重算（3000 题约 80~200ms） */
  let abilityCache = null;
  function abilityKey(questions, hist) {
    let nRows = 0;
    for (const h of hist) nRows += (h.rows || []).length;
    return [questions.length, nRows, hist.length, hist[0] ? hist[0].at : 0].join('|');
  }

  async function abilityCompute(questionsArg, histArg) {
    const banks = questionsArg ? null : (await DB.bankList());
    let questions;
    if (questionsArg) {
      questions = questionsArg;
      /* 统计页为了省内存只投影了 id/bankId/secIdx，估分还要题型，
         缺了就在真正要算的时候补读一次（结果有缓存，不会每次都补）。 */
      if (questions.length && questions[0].type === undefined) {
        const full = await Promise.all((banks || await DB.bankList()).map(b => DB.pickByBank(b.id, ['id', 'bankId', 'secIdx', 'type'])));
        questions = full.flat();
      }
    } else {
      questions = (await allBanksQuestions()).questions;
    }
    const hist = histArg || await historyList();
    const key = abilityKey(questions, hist);
    if (abilityCache && abilityCache.key === key) return { est: abilityCache.est, questions, banks };
    const rows = [];
    for (let i = hist.length - 1; i >= 0; i--) {
      for (const row of (hist[i].rows || [])) {
        if (row && row.qid) rows.push({ qid: row.qid, status: row.status });
      }
    }
    const byId = new Map(questions.map(q => [q.id, q]));
    let examShape = null;
    const lastExam = hist.find(r => r.exam && (r.rows || []).length);
    if (lastExam) {
      examShape = {};
      for (const row of lastExam.rows) {
        const q = byId.get(row.qid);
        if (q) examShape[q.type] = (examShape[q.type] || 0) + 1;
      }
    }
    const sectionTitle = new Map();
    const banksForSections = banks || (await DB.bankList());
    for (const b of banksForSections) {
      for (const s of (b.sections || [])) sectionTitle.set(b.id + ':' + String(s.secIdx), s.title);
    }
    let est;
    try {
      est = Ability.estimate({ questions, rows, examShape, opts: { sectionTitle } });
    } catch (e) {
      console.error('[ability]', e);
      est = { insufficient: true, n: rows.length, predicted: {}, sections: [], items: {} };
    }
    abilityCache = { key, est: est || {} };
    return { est: est || {}, questions, banks, rows, sectionTitle };
  }

  /* ---------- 每日一练（按题库：每个题库每天一组） ---------- */
  const DAILY_SIZES = [4, 6, 8, 10, 12, 15];
  const DAILY_QUOTA_DEFAULT = { wrong: 3, fresh: 4, review: 1 };
  function normQuota(q) {
    const w = Math.max(0, parseInt(q && q.wrong, 10) || 0);
    const f = Math.max(0, parseInt(q && q.fresh, 10) || 0);
    const r = Math.max(0, parseInt(q && q.review, 10) || 0);
    return (w + f + r) > 0 ? { wrong: w, fresh: f, review: r } : { ...DAILY_QUOTA_DEFAULT };
  }
  /* 每日一练设置：全局默认 + 每个题库可单独覆盖（题数 / 错题·新题·复习配比 / 只看哪些章节） */
  async function dailyCfg() {
    let c = await DB.metaGet('dailyCfg');
    if (!c || typeof c !== 'object' || !c.quota) {
      const oldSize = parseInt(await DB.metaGet('dailySize'), 10);
      const mode = (await DB.metaGet('dailyMode')) || 'standard';
      const preset = {
        easy: { wrong: 2, fresh: 5, review: 1 },
        standard: DAILY_QUOTA_DEFAULT,
        devil: { wrong: 4, fresh: 3, review: 1 }
      }[mode] || DAILY_QUOTA_DEFAULT;
      c = { size: Number.isFinite(oldSize) ? oldSize : 8, quota: preset, perBank: {}, reveal: 'now' };
      await DB.metaSet('dailyCfg', c);
    }
    c.perBank = c.perBank || {};
    return c;
  }
  async function dailyPlanCfg(bankId) {
    const c = await dailyCfg();
    const b = (bankId && c.perBank[bankId]) || {};
    const size = Math.max(1, Math.min(60, parseInt(b.size, 10) || parseInt(c.size, 10) || 8));
    const quota = normQuota(b.quota || c.quota);
    const secs = Array.isArray(b.secs) && b.secs.length ? b.secs.map(Number) : null;   // null = 该库全部章节
    /* 判分时机：now = 边做边判（学习模式）；after = 只记答案，交卷后统一看答案与解析 */
    const reveal = b.reveal === 'now' || b.reveal === 'after' ? b.reveal : (c.reveal === 'after' ? 'after' : 'now');
    return { size, quota, secs, reveal };
  }
  const dailySize = async () => (await dailyPlanCfg(null)).size;

  async function dailyBanksMap() {
    return (await DB.metaGet('dailyBanks')) || {};
  }

  function bdText(bd) {
    bd = bd || {};
    return [bd.wrong ? '错题 ' + bd.wrong : '', bd.fresh ? '新题 ' + bd.fresh : '', bd.review ? '复习 ' + bd.review : '']
      .filter(Boolean).join(' · ');
  }

  /** 单题库连续天数：练习记录里挑「每日一练」且含该库题目，按本地日期去重后往回数 */
  function bankStreak(history, qid2bank, bankId, todayKeyStr) {
    const days = new Set();
    for (const h of (history || [])) {
      if (!h || h.label !== '每日一练' || !h.at) continue;
      const hit = (h.rows || []).some(r => r && (r.bank === bankId || (r.bank == null && qid2bank && qid2bank.get(r.qid) === bankId)));
      if (hit) days.add(Daily.dateKey(h.at));
    }
    const today = new Date(todayKeyStr + 'T00:00:00');
    const start = days.has(todayKeyStr) ? 0 : 1;   // 今天还没做：从昨天起算，不归零
    let count = 0;
    for (let i = start; i < 400; i++) {
      const k = Daily.dateKey(today.getTime() - i * 86400000);
      if (days.has(k)) count++; else break;
    }
    return { days: count, todayDone: days.has(todayKeyStr) };
  }

  /** 这个库今天的那一组：首次访问生成并落库，同一天不变，跨天重建 */
  async function planForBank(bankId, bankQuestions, latest, map) {
    const dateKey = todayKey();
    const cfg = await dailyPlanCfg(bankId);
    const scoped = cfg.secs ? bankQuestions.filter(q => cfg.secs.includes(Number(q.secIdx))) : bankQuestions;
    const sig = `${cfg.size}|${cfg.quota.wrong}-${cfg.quota.fresh}-${cfg.quota.review}|${(cfg.secs || []).join(',')}`;
    const saved = map[bankId];
    if (saved && saved.date === dateKey && Array.isArray(saved.qids) && saved.qids.length && saved.sig === sig) {
      const ids = new Set(scoped.map(q => q.id));
      if (saved.qids.every(id => ids.has(id))) return saved;
    }
    let plan = null;
    try {
      plan = Daily.plan({ questions: scoped, latest, dateKey, size: cfg.size, quota: cfg.quota, bankId });
    } catch (e) {
      console.error('[daily]', e);
      plan = { qids: [], breakdown: { wrong: 0, weak: 0, fresh: 0, review: 0 } };
    }
    const meta = {
      date: dateKey,
      size: cfg.size,
      quota: cfg.quota,
      secs: cfg.secs || [],
      sig,
      qids: plan.qids || [],
      breakdown: plan.breakdown || { wrong: 0, weak: 0, fresh: 0, review: 0 },
      done: false,
      total: (plan.qids || []).length,
      at: Date.now()
    };
    map[bankId] = meta;
    await DB.metaSet('dailyBanks', map);
    return meta;
  }

  /* 单个题库的每日一练设置：题数 / 配比 / 章节。
     章节不再截成 14 字胶囊：同名章节会保留完整标题，并用题型和可练题量区分。 */
  async function openDailyCfg(bankId) {
    const bank = await DB.bankGet(bankId);
    if (!bank) return;
    const [c, questions] = await Promise.all([dailyCfg(), DB.questionsByBank(bankId)]);
    const b = c.perBank[bankId] || {};
    const secList = bank.sections || [];
    const sel = new Set(Array.isArray(b.secs) ? b.secs.map(Number) : []);
    const typeNames = { single: '单选题', multi: '多选题', judge: '判断题', fill: '填空题' };
    const secCount = new Map();
    const secTypes = new Map();
    for (const q of questions) {
      const key = String(q.secIdx ?? '');
      const item = secCount.get(key) || { total: 0, answered: 0 };
      item.total++;
      if (q.answer) item.answered++;
      secCount.set(key, item);
      if (!secTypes.has(key)) secTypes.set(key, new Set());
      if (q.type) secTypes.get(key).add(q.type);
    }
    const secRows = secList.map((sec, index) => {
      const key = String(sec.secIdx ?? '');
      const count = secCount.get(key) || { total: 0, answered: 0 };
      const types = secTypes.get(key) || new Set();
      const type = typeNames[sec.type] || (types.size === 1 ? typeNames[[...types][0]] : '综合题');
      const numericIdx = Number(sec.secIdx);
      const title = String(sec.title || (Number.isFinite(numericIdx) ? `第 ${numericIdx + 1} 组` : `第 ${index + 1} 组`));
      return { secIdx: Number(sec.secIdx), title, type, answered: count.answered, total: count.total };
    });
    let secKw = '';
    const mask = document.createElement('div');
    mask.className = 'sheet-mask daily-config-mask';
    mask.innerHTML = `
      <div class="sheet-panel daily-config-panel" role="dialog" aria-modal="true" aria-labelledby="dc-title">
        <div class="pick-grip"></div>
        <div class="dc-head">
          <div class="dc-heading">
            <span class="dc-eyebrow">每日一练 · 单独设置</span>
            <b id="dc-title">${escapeHtml(bank.name)}</b>
          </div>
          <button class="sheet-close" aria-label="关闭">×</button>
        </div>
        <div class="dc-scroll">
          <div class="dc-default-note">留空跟随全局默认：每天 ${c.size} 题，错题 ${c.quota.wrong} / 新题 ${c.quota.fresh} / 复习 ${c.quota.review}</div>

          <section class="dc-section">
            <div class="dc-section-title"><b>每日题量</b><span>1–60 题</span></div>
            <div class="dc-stepper">
              <button type="button" data-step="-1" data-target="dc-size" aria-label="减少题量">−</button>
              <input id="dc-size" type="number" min="1" max="60" inputmode="numeric" placeholder="${c.size}" value="${b.size != null ? b.size : ''}" aria-label="这个题库每天几题">
              <span>题 / 天</span>
              <button type="button" data-step="1" data-target="dc-size" aria-label="增加题量">＋</button>
            </div>
          </section>

          <section class="dc-section">
            <div class="dc-section-title"><b>题目配比</b><span id="dc-quota-sum"></span></div>
            <div class="dc-quota-grid">
              <label class="dc-quota wrong"><span>错题</span><input id="dc-wrong" type="number" min="0" max="60" inputmode="numeric" placeholder="${c.quota.wrong}" value="${b.quota ? b.quota.wrong : ''}"></label>
              <label class="dc-quota fresh"><span>新题</span><input id="dc-fresh" type="number" min="0" max="60" inputmode="numeric" placeholder="${c.quota.fresh}" value="${b.quota ? b.quota.fresh : ''}"></label>
              <label class="dc-quota review"><span>复习</span><input id="dc-review" type="number" min="0" max="60" inputmode="numeric" placeholder="${c.quota.review}" value="${b.quota ? b.quota.review : ''}"></label>
            </div>
            <div class="dc-ratio-bar" aria-hidden="true"><i id="dc-bar-wrong"></i><i id="dc-bar-fresh"></i><i id="dc-bar-review"></i></div>
            <p class="dc-help">按比例凑够每日题量，某类题不够时自动用其他题补齐。</p>
          </section>

          <section class="dc-section">
            <div class="dc-section-title"><b>判分时机</b><span>交卷后看答案更像做题，不会边做边被提示</span></div>
            <div class="seg dc-reveal" id="dc-reveal">
              <button data-v="def" class="${b.reveal ? '' : 'on'}">跟随默认</button>
              <button data-v="now" class="${b.reveal === 'now' ? 'on' : ''}">边做边看</button>
              <button data-v="after" class="${b.reveal === 'after' ? 'on' : ''}">交卷后看</button>
            </div>
          </section>

          ${secRows.length ? `<section class="dc-section dc-scope-section">
            <div class="dc-section-title"><b>练习范围</b><span id="dc-sec-sum"></span></div>
            <p class="dc-help">不勾选 = 全部 ${secRows.length} 个章节 / 题型分组。同名分组按题型区分，标题会完整显示。</p>
            <div class="dc-sec-tools">
              <input id="dc-sec-search" class="search-input" type="search" placeholder="搜索章节或题型…" aria-label="搜索章节或题型">
              <div class="dc-sec-actions">
                <button type="button" id="dc-sec-all">全选</button>
                <button type="button" id="dc-sec-clear">清除筛选（全部）</button>
              </div>
            </div>
            <div class="dc-sec-list" id="dc-secs"></div>
          </section>` : ''}
        </div>
        <div class="dc-foot">
          <button class="btn ghost" id="dc-reset">恢复默认</button>
          <button class="btn primary" id="dc-save">保存设置</button>
        </div>
      </div>`;

    const close = () => mask.remove();
    mask.querySelector('.sheet-close').onclick = close;
    mask.onclick = e => { if (e.target === mask) close(); };

    const quotaIds = ['wrong', 'fresh', 'review'];
    const updateQuota = () => {
      const vals = quotaIds.map(k => {
        const el = mask.querySelector('#dc-' + k);
        const typed = parseInt(el.value, 10);
        return Math.max(0, Number.isFinite(typed) ? typed : (parseInt(el.placeholder, 10) || 0));
      });
      const sum = vals.reduce((a, n) => a + n, 0) || 1;
      mask.querySelector('#dc-quota-sum').textContent = vals.join(' : ');
      quotaIds.forEach((k, i) => { mask.querySelector('#dc-bar-' + k).style.width = (vals[i] * 100 / sum) + '%'; });
    };
    quotaIds.forEach(k => { mask.querySelector('#dc-' + k).oninput = updateQuota; });
    updateQuota();

    mask.querySelectorAll('button[data-step]').forEach(btn => {
      btn.onclick = () => {
        const input = mask.querySelector('#' + btn.dataset.target);
        const typed = parseInt(input.value, 10);
        const cur = Number.isFinite(typed) ? typed : (parseInt(input.placeholder, 10) || 1);
        const min = Number(input.min) || 1, max = Number(input.max) || 60;
        input.value = Math.max(min, Math.min(max, cur + Number(btn.dataset.step)));
      };
    });

    const updateSecSummary = () => {
      const el = mask.querySelector('#dc-sec-sum');
      if (el) el.textContent = sel.size ? `已选 ${sel.size}/${secRows.length}` : '全部章节';
    };
    const renderSecs = () => {
      const area = mask.querySelector('#dc-secs');
      if (!area) return;
      const kw = secKw.trim().toLowerCase();
      const rows = secRows.filter(r => !kw || (r.title + ' ' + r.type).toLowerCase().includes(kw));
      area.innerHTML = rows.length ? rows.map(r => {
        const on = sel.has(r.secIdx);
        const typeInTitle = r.title.includes(r.type);
        return `<label class="dc-sec-row${on ? ' on' : ''}">
          <input type="checkbox" data-s="${r.secIdx}" ${on ? 'checked' : ''}>
          <span class="dc-sec-copy">
            <span class="dc-sec-title">${escapeHtml(r.title)}</span>
            <span class="dc-sec-meta">${typeInTitle ? '' : escapeHtml(r.type) + ' · '}${r.answered} 题可练${r.total !== r.answered ? ` · 共 ${r.total} 题` : ''}</span>
          </span>
        </label>`;
      }).join('') : '<div class="dc-sec-empty">没有匹配的章节或题型</div>';
      area.querySelectorAll('input[data-s]').forEach(box => {
        box.onchange = () => {
          const idx = Number(box.dataset.s);
          box.checked ? sel.add(idx) : sel.delete(idx);
          box.closest('.dc-sec-row').classList.toggle('on', box.checked);
          updateSecSummary();
        };
      });
      updateSecSummary();
    };
    if (secRows.length) {
      mask.querySelector('#dc-sec-search').oninput = e => { secKw = e.target.value; renderSecs(); };
      mask.querySelector('#dc-sec-all').onclick = () => { secRows.forEach(r => sel.add(r.secIdx)); renderSecs(); };
      mask.querySelector('#dc-sec-clear').onclick = () => { sel.clear(); renderSecs(); };
      renderSecs();
    }

    const write = async (patch, message) => {
      const cfg = await dailyCfg();
      const cur = cfg.perBank[bankId] || {};
      cfg.perBank[bankId] = Object.assign({}, cur, patch);
      for (const k of ['size', 'quota', 'secs', 'reveal']) {
        const v = cfg.perBank[bankId][k];
        if (v == null || (Array.isArray(v) && !v.length) || (k === 'size' && !v)) delete cfg.perBank[bankId][k];
      }
      if (!Object.keys(cfg.perBank[bankId]).length) delete cfg.perBank[bankId];
      await DB.metaSet('dailyCfg', cfg);
      const map = await dailyBanksMap();
      delete map[bankId];
      await DB.metaSet('dailyBanks', map);
      close();
      toast(message || '已保存，今天的题已按新设置重排');
      render();
    };
    mask.querySelector('#dc-reveal').onclick = (e) => {
      const btn = e.target.closest('button[data-v]'); if (!btn) return;
      mask.querySelectorAll('#dc-reveal button').forEach(x => x.classList.remove('on'));
      btn.classList.add('on');
    };
    mask.querySelector('#dc-reset').onclick = () => write({ size: null, quota: null, secs: null, reveal: null }, '已恢复全局默认设置');
    mask.querySelector('#dc-save').onclick = () => {
      const sizeV = parseInt(mask.querySelector('#dc-size').value, 10);
      const q = {
        wrong: parseInt(mask.querySelector('#dc-wrong').value, 10),
        fresh: parseInt(mask.querySelector('#dc-fresh').value, 10),
        review: parseInt(mask.querySelector('#dc-review').value, 10)
      };
      if ([q.wrong, q.fresh, q.review].some(v => Number.isFinite(v) && v < 0)) return toast('配比不能小于 0');
      const hasQuota = [q.wrong, q.fresh, q.review].some(v => Number.isFinite(v));
      const rvBtn = mask.querySelector('#dc-reveal button.on');
      const reveal = rvBtn && rvBtn.dataset.v !== 'def' ? rvBtn.dataset.v : null;
      write({
        size: Number.isFinite(sizeV) ? Math.max(1, Math.min(60, sizeV)) : null,
        quota: hasQuota ? normQuota(q) : null,
        secs: sel.size ? [...sel] : null,
        reveal
      });
    };
    document.body.appendChild(mask);
  }

  /* 每日一练：首屏一次画成（不闪），随后只把还没算出来的行「就地填数」。
     缓存里今天这一组题单还在的库，直接显示，不读题目表；新的一天或改过设置才现算。
     行顺序一次定好、之后不再重排 —— 原来算完统一重排，卡片会整块跳一下，就是那个闪。 */
  async function pageDaily() {
    topbar('每日一练', '#/home');
    const view = $view();
    const allBanks = await DB.bankList();
    if (!allBanks.length) {
      view.innerHTML = `<div class="empty" style="padding:40px 0">还没有题库<br><span class="muted small">先导入一份题库，明天就有题可练</span></div>
        <button class="btn primary big" onclick="App.navigate('#/import')">去导入</button>`;
      return;
    }
    const banks = allBanks.filter(b => !b.frozen);
    const [map, hist, dcfg0] = await Promise.all([dailyBanksMap(), historyList(), dailyCfg()]);
    const today = todayKey();
    const alive = () => view.isConnected && !!view.querySelector('.daily-overview');
    const cfgOf = (id) => {
      const b = (id && dcfg0.perBank[id]) || {};
      const size = Math.max(1, Math.min(60, parseInt(b.size, 10) || parseInt(dcfg0.size, 10) || 8));
      const quota = normQuota(b.quota || dcfg0.quota);
      const secs = Array.isArray(b.secs) && b.secs.length ? b.secs.map(Number) : null;
      const reveal = b.reveal === 'now' || b.reveal === 'after' ? b.reveal : (dcfg0.reveal === 'after' ? 'after' : 'now');
      return { size, quota, secs, reveal };
    };
    const sigOf = (c) => `${c.size}|${c.quota.wrong}-${c.quota.fresh}-${c.quota.review}|${(c.secs || []).join(',')}`;

    const rows = [];
    for (const b of banks) {
      const cfg = cfgOf(b.id);
      const s0 = map[b.id];
      const fresh = !!(s0 && s0.date === today && Array.isArray(s0.qids) && s0.qids.length && s0.sig === sigOf(cfg));
      rows.push({
        bank: b, cfg, fresh,
        done: fresh && !!s0.done,
        total: fresh ? (s0.total || s0.qids.length) : cfg.size,
        breakdown: fresh ? s0.breakdown : null,
        correct: fresh ? s0.correct : 0,
        streak: fresh && Number.isFinite(s0.streak) ? s0.streak : null
      });
    }
    rows.sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || (b.bank.count || 0) - (a.bank.count || 0));

    let doneCount = rows.filter(r => r.done).length;
    let totalRows = rows.length;

    const rowHtml = (r) => `
      <div class="card daily-bank-card${r.done ? ' done' : ''}" data-row="${r.bank.id}">
        <div class="daily-bank-head">
          <b>${escapeHtml(r.bank.name)}</b>
          <button class="daily-cfg" data-cfg="${r.bank.id}" title="这个题库的每日一练设置" aria-label="设置 ${escapeHtml(r.bank.name)} 的每日一练">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21h-4v-.08A1.7 1.7 0 0 0 9 19.37a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.63 15 1.7 1.7 0 0 0-1.55-1H3v-4h.08A1.7 1.7 0 0 0 4.63 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.63h.01A1.7 1.7 0 0 0 10 3.08V3h4v.08A1.7 1.7 0 0 0 15 4.63a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.37 9v.01A1.7 1.7 0 0 0 20.92 10H21v4h-.08A1.7 1.7 0 0 0 19.4 15z"></path></svg>
          </button>
        </div>
        <div class="daily-bank-tags"><span>连续 ${r.streak == null ? '—' : r.streak} 天</span><span>${r.cfg.size} 题 / 天</span>${r.cfg.secs ? `<span>只练 ${r.cfg.secs.length} 组</span>` : '<span>全部章节</span>'}</div>
        <div class="daily-bank-meta">${r.done
          ? `今天已完成 · 答对 ${r.correct || 0} / ${r.total || 0} 题`
          : `今天 ${r.total || r.cfg.size} 题${bdText(r.breakdown) ? ' · ' + bdText(r.breakdown) : ''}`}</div>
        <div class="daily-bank-bottom">
          <div class="daily-bank-progress"><i style="width:${r.done ? 100 : 0}%"></i></div>
          <button class="btn ${r.done ? 'ghost' : 'primary'}" data-go="${r.bank.id}" data-again="${r.done ? 1 : 0}">${r.done ? '再来一组' : '开始练习'}</button>
        </div>
      </div>`;

    view.innerHTML = `
      <div class="daily-overview">
        <div class="daily-overview-main">
          <div><span>今日练习</span><b><i id="daily-done">${doneCount}</i><small> / ${totalRows}</small></b></div>
          <strong id="daily-left">${doneCount === totalRows ? '今日全部完成' : `还剩 ${totalRows - doneCount} 个题库`}</strong>
        </div>
        <div class="daily-overview-bar"><i id="daily-bar" style="width:${Math.round(doneCount * 100 / Math.max(1, totalRows))}%"></i></div>
        <p>默认每库 ${dcfg0.size} 题 · 错 ${dcfg0.quota.wrong} / 新 ${dcfg0.quota.fresh} / 复 ${dcfg0.quota.review}${dcfg0.reveal === 'after' ? ' · 交卷后看答案' : ''}。点右侧设置可单独调整题量、配比、章节和判分时机。</p>
      </div>
      <div class="daily-rows">${rows.map(rowHtml).join('')}</div>`;

    view.querySelectorAll('button[data-cfg]').forEach(btn => {
      btn.onclick = async (ev) => { ev.stopPropagation(); await openDailyCfg(btn.dataset.cfg); };
    });
    view.querySelectorAll('button[data-go]').forEach(btn => {
      btn.onclick = () => startDaily(btn.dataset.go, btn.dataset.again === '1');
    });

    function syncOverview() {
      const d = view.querySelector('#daily-done'), left = view.querySelector('#daily-left'), bar = view.querySelector('#daily-bar');
      if (!d || !left || !bar) return;
      d.textContent = doneCount;
      left.textContent = doneCount >= totalRows ? '今日全部完成' : `还剩 ${totalRows - doneCount} 个题库`;
      bar.style.width = Math.round(doneCount * 100 / Math.max(1, totalRows)) + '%';
    }
    function applyRow(r) {
      const el = view.querySelector(`.daily-bank-card[data-row="${r.bank.id}"]`);
      if (!el) return;
      el.classList.toggle('done', !!r.done);
      const tags = el.querySelector('.daily-bank-tags');
      if (tags) {
        const secTag = r.cfg.secs ? `<span>只练 ${r.cfg.secs.length} 组</span>` : '<span>全部章节</span>';
        tags.innerHTML = `<span>连续 ${r.streak == null ? '—' : r.streak} 天</span><span>${r.cfg.size} 题 / 天</span>${secTag}`;
      }
      const metaEl = el.querySelector('.daily-bank-meta');
      if (metaEl) {
        metaEl.textContent = r.done
          ? `今天已完成 · 答对 ${r.correct || 0} / ${r.total || 0} 题`
          : `今天 ${r.total || r.cfg.size} 题${bdText(r.breakdown) ? ' · ' + bdText(r.breakdown) : ''}`;
      }
      const barEl = el.querySelector('.daily-bank-progress i');
      if (barEl) barEl.style.width = (r.done ? 100 : 0) + '%';
      const go = el.querySelector('button[data-go]');
      if (go) {
        go.className = 'btn ' + (r.done ? 'ghost' : 'primary');
        go.textContent = r.done ? '再来一组' : '开始练习';
        go.dataset.again = r.done ? '1' : '0';
      }
    }
    function dropRow(r) {
      const el = view.querySelector(`.daily-bank-card[data-row="${r.bank.id}"]`);
      if (el) el.remove();
      if (r.done) doneCount--;
      totalRows--;
      syncOverview();
    }

    /* 还没算的行，一个一个补（每行都就地改文字，不重建卡片、不换顺序） */
    let since = performance.now();
    let streakDirty = false;
    for (const r of rows) {
      if (!alive()) return;
      if (r.fresh) {
        if (r.streak == null) {
          try {
            const ids = new Set(await DB.idsByBank(r.bank.id));
            r.streak = bankStreak(hist || [], { get: (qid) => (ids.has(qid) ? r.bank.id : undefined) }, r.bank.id, today).days || 0;
            if (map[r.bank.id]) { map[r.bank.id].streak = r.streak; streakDirty = true; }
            applyRow(r);
          } catch (e) { console.error('[daily] streak', e); }
        }
        continue;
      }
      try {
        /* 带上 bankId：Daily.plan 会按 bankId 过滤题库，少了这个字段整库题都被判成「不归这个库」→ 空计划 */
        const light = await DB.pickByBank(r.bank.id, ['id', 'bankId', 'answer', 'secIdx']);
        const qs = light.filter(q => q.answer);
        if (!qs.length) { dropRow(r); continue; }
        const latest = await DB.latestByBank(r.bank.id);
        const meta = await planForBank(r.bank.id, qs, latest, map);
        r.done = !!meta.done;
        r.total = meta.total || (meta.qids || []).length;
        r.breakdown = meta.breakdown;
        r.correct = meta.correct || 0;
        const ids = new Set(light.map(q => q.id));
        r.streak = bankStreak(hist || [], { get: (qid) => (ids.has(qid) ? r.bank.id : undefined) }, r.bank.id, today).days || 0;
        if (map[r.bank.id]) { map[r.bank.id].streak = r.streak; streakDirty = true; }
        if (r.done) doneCount++;
        applyRow(r);
        syncOverview();
      } catch (e) {
        console.error('[daily] row', e);
      }
      if (performance.now() - since > 12) { await nextPaint(); since = performance.now(); }
    }
    if (streakDirty) { try { await DB.metaSet('dailyBanks', map); } catch (e) { /* 静默 */ } }
  }

  async function startDaily(bankId, again) {
    const bank = await DB.bankGet(bankId);
    if (!bank) return toast('题库不存在');
    /* 只读当前这个库：一万题的账号也不用为了开一组题把整张表拉一遍 */
    const qs = (await DB.questionsByBank(bankId)).filter(q => q.answer);
    if (!qs.length) return toast('这个题库还没有带答案的题');
    const latest = await DB.latestByBank(bankId);
    let meta;
    if (again) {
      let plan = null;
      try {
        const cfg = await dailyPlanCfg(bankId);
        const scoped = cfg.secs ? qs.filter(q => cfg.secs.includes(Number(q.secIdx))) : qs;
        plan = Daily.plan({ questions: scoped, latest, dateKey: todayKey() + '-again-' + Date.now(), size: cfg.size, quota: cfg.quota });
      } catch (e) {
        console.error('[daily again]', e);
      }
      meta = { date: todayKey(), qids: (plan && plan.qids) || [], total: ((plan && plan.qids) || []).length, done: false, again: true };
    } else {
      const map = await dailyBanksMap();
      meta = await planForBank(bankId, qs, latest, map);
    }
    const byId = new Map(qs.map(q => [q.id, q]));
    const list = (meta.qids || []).map(id => byId.get(id)).filter(Boolean);
    if (!list.length) return toast('这一组题可能已被删除，重试一次');
    const ok = await guardUnfinishedSession();
    if (!ok) return;
    /* 交卷后看答案：复用考试机制（只记答案不判分、交卷时统一判分并写记录），
       但不设时长（minutes: 0 = 不限时），所以不会自动交卷。 */
    const revealCfg = await dailyPlanCfg(bankId);
    session = new QuizSession(list, { shuffle: false, mode: 'daily', exam: revealCfg.reveal === 'after', minutes: 0 });
    if (!again) session._daily = { bankId, date: meta.date, total: list.length };
    navigate('#/quiz');
  }

  /* ---------- 通用：题目编辑弹层（体检/估分页复用） ---------- */
  async function openQuestionEditor(qid, onSaved) {
    const q = await DB.questionGet(qid);
    if (!q) return toast('题目已经不存在了');
    const mask = document.createElement('div');
    mask.className = 'sheet-mask';
    const st = {
      type: q.type || 'single',
      stem: q.stem || '',
      sel: new Set(String(q.answer || '').toUpperCase().match(/[A-H]/g) || []),
      ansText: String(q.answer || '').replace(/\|\|\|/g, '/'),
      optsText: q.options && q.type !== 'judge'
        ? Object.entries(q.options).map(([k, v]) => k + '. ' + v).join('\n')
        : '',
      exp: q.explanation || ''
    };
    const parseOpts = text => {
      const out = {};
      let auto = 0;
      for (const line of String(text || '').split('\n')) {
        const t = line.trim();
        if (!t) continue;
        const m = t.match(/^([A-Ha-h])\s*[.、．:：)）]?\s*(.*)$/);
        if (m) out[m[1].toUpperCase()] = m[2].trim();
        else out[String.fromCharCode(65 + (auto++))] = t;
      }
      return out;
    };

    const readInputs = () => {
      const stemEl = mask.querySelector('#qe-stem');
      const a = mask.querySelector('#qe-ans');
      const o = mask.querySelector('#qe-opts');
      const e = mask.querySelector('#qe-exp');
      if (stemEl) st.stem = stemEl.value;
      if (a) st.ansText = a.value;
      if (o) st.optsText = o.value;
      if (e) st.exp = e.value;
    };

    const draw = () => {
      const isFill = st.type === 'fill';
      const isJudge = st.type === 'judge';
      const isChoice = st.type === 'single' || st.type === 'multi';
      const keys = isJudge ? ['A', 'B'] : (isChoice ? Object.keys(parseOpts(st.optsText)) : []);
      const types = [['single', '单选'], ['multi', '多选'], ['judge', '判断'], ['fill', '填空']];
      mask.innerHTML = `
        <div class="sheet-panel">
          <div class="sheet-head">
            <b>修改第 ${escapeHtml(String(q.no ?? '?'))} 题</b>
            <button class="sheet-close" id="qe-close">×</button>
          </div>
          <div class="field"><span>题干</span>
            <textarea id="qe-stem" rows="3" style="border:1.5px solid var(--line);border-radius:10px;padding:10px 12px;font-size:14px;line-height:1.5;font-family:inherit;background:var(--card);color:var(--text);width:100%">${escapeHtml(st.stem)}</textarea>
          </div>
          <div class="field"><span>题型</span>
            <div class="seg" style="flex-wrap:wrap">
              ${types.map(([v, n]) => `<button data-t="${v}" class="${st.type === v ? 'on' : ''}" style="flex:0 0 auto;min-width:62px;padding:8px 12px">${n}</button>`).join('')}
            </div>
          </div>
          <div class="field"><span>答案${isFill ? '（多空用 / 分隔）' : ''}</span>
            ${isFill
              ? `<input type="text" id="qe-ans" value="${escapeHtml(st.ansText)}" placeholder="标准答案">`
              : `<div class="seg" id="qe-letters" style="flex-wrap:wrap">
                  ${keys.length
                    ? keys.map(k => `<button data-k="${k}" class="${st.sel.has(k) ? 'on' : ''}" style="flex:0 0 auto;min-width:50px;padding:8px 12px">${isJudge ? (k === 'A' ? '正确' : '错误') : k}</button>`).join('')
                    : '<span class="muted small">先填写选项</span>'}
                </div>`}
          </div>
          ${isChoice ? `
          <div class="field"><span>选项（每行一个，A. 文本）</span>
            <textarea id="qe-opts" rows="4" style="border:1.5px solid var(--line);border-radius:10px;padding:10px 12px;font-size:14px;font-family:inherit;background:var(--card);color:var(--text);width:100%">${escapeHtml(st.optsText)}</textarea>
          </div>` : ''}
          <div class="field"><span>解析（可空）</span>
            <textarea id="qe-exp" rows="3" style="border:1.5px solid var(--line);border-radius:10px;padding:10px 12px;font-size:14px;font-family:inherit;background:var(--card);color:var(--text);width:100%">${escapeHtml(st.exp)}</textarea>
          </div>
          <div class="btn-row">
            <button class="btn ghost" id="qe-cancel">取消</button>
            <button class="btn primary" id="qe-save">保存</button>
          </div>
          <button class="btn ghost" id="qe-del" style="width:100%;margin-top:8px;color:var(--bad)">🗑 删除这道题</button>
          <div class="muted small center" style="margin-top:6px">删除后进回收站，可在「我的 → 回收站」恢复</div>
        </div>`;

      mask.querySelector('#qe-close').onclick = () => mask.remove();
      mask.querySelector('#qe-cancel').onclick = () => mask.remove();
      // 题目有错又找不到原文件时，直接在改题弹层里删掉（进回收站，不彻底删）
      mask.querySelector('#qe-del').onclick = async () => {
        if (!await confirmDialog(`第 ${q.no ?? '?'} 题会被删除。\n删除后进入回收站，可在「我的 → 回收站」恢复。`, { title: '删除这道题？', confirmText: '删除', danger: true })) return;
        const bank = await DB.bankGet(q.bankId);
        try {
          if (bank) await DB.recycleAdd(bank, [q]);
          await DB.questionDelete(q.id);
          if (bank) await DB.bankUpdateCount(q.bankId);
          // 收藏/忽略名单里也清掉，避免留下指向已删题的记录
          try {
            const st = await DB.starIds();
            if (st.includes(q.id)) await DB.starToggle(q.id);
            const muted = (await DB.metaGet('wrongMuted')) || [];
            if (muted.includes(q.id)) await DB.metaSet('wrongMuted', muted.filter(x => x !== q.id));
          } catch (e) { console.error('[del q] cleanup', e); }
          mask.remove();
          toast('已删除，可在回收站恢复');
          if (onSaved) onSaved();
        } catch (e) {
          toast('删除失败：' + String(e.message || e).slice(0, 60));
        }
      };
      mask.onclick = e => { if (e.target === mask) mask.remove(); };
      mask.querySelectorAll('button[data-t]').forEach(b => {
        b.onclick = () => {
          readInputs();
          const nt = b.dataset.t;
          if (nt === st.type) return;
          st.type = nt;
          if (nt === 'judge') st.sel = new Set([...st.sel].filter(k => k === 'A' || k === 'B'));
          if (nt === 'fill' && !st.ansText) st.ansText = '';
          draw();
        };
      });
      mask.querySelectorAll('button[data-k]').forEach(b => {
        b.onclick = () => {
          readInputs();          // 先收回已输入的题干/选项/解析，避免重绘把它们冲掉
          const k = b.dataset.k;
          if (st.type === 'single' || st.type === 'judge') st.sel = new Set([k]);
          else st.sel.has(k) ? st.sel.delete(k) : st.sel.add(k);
          draw();
        };
      });
      mask.querySelector('#qe-save').onclick = async () => {
        readInputs();
        const opts = st.type === 'judge' ? { A: '正确', B: '错误' }
          : (st.type === 'fill' ? null : parseOpts(st.optsText));
        let answer;
        if (st.type === 'fill') {
          answer = st.ansText.split('/').map(s => s.trim()).filter(Boolean).join('|||');
        } else {
          answer = [...st.sel].sort().join('');
        }
        if (st.type !== 'fill') {
          const ks = Object.keys(opts || {});
          if (!ks.length) return toast('请先填写选项');
          const bad = answer.split('').filter(k => !ks.includes(k));
          if (bad.length) return toast('答案 ' + bad.join('') + ' 不在选项里，请检查');
          if (st.type === 'single' && answer.length > 1) return toast('单选题只能有一个答案');
          if (st.type === 'multi' && !answer) return toast('多选题至少要选一个答案');
        }
        const stem = st.stem.trim();
        if (!stem) return toast('题干不能为空');
        await DB.questionPut({ ...q, stem, type: st.type, answer: answer || null, options: opts, explanation: st.exp.trim() || null });
        mask.remove();
        toast('已保存');
        if (onSaved) onSaved();
      };
    };

    draw();
    document.body.appendChild(mask);
  }

  return { init, navigate, startBank, delBank, renameBank, bankMenu, wrongRedo, starRedo, replay, finishQuiz, clearProgress, resumeLast, clearRecords, examWrongRedo, startSearchPractice, historyClear, openAudit, dailyBank, openQuestionDetail, toast };
})();

document.addEventListener('DOMContentLoaded', App.init);


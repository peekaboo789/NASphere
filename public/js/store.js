'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from((root || document).querySelectorAll(sel));

const uid = (p = 'x') =>
  p + '_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const normalizeUrl = (v) => {
  const s = String(v || '').trim();
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  if (/^magnet:/i.test(s)) return s;
  if (/^(https?|ftp|file):\/\//i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return '';
  return 'http://' + s;
};

// 搜索框里敲的算不算网址：英文单词和文件名（index.html、test.py、node.js、v1.2.10）都走搜索引擎。
// 白名单故意不收 py / sh / md / pl / rs / so / cc 这些同时是文件名后缀的国家码。
const URL_TLDS = new Set(
  (
    'com net org cn io dev app ai co me tv xyz top info site online store shop cloud link live vip club ' +
    'fun tech work art blog wiki plus run web uk de jp fr ru kr hk tw sg au ca nl se no fi dk ch es it br ' +
    'local lan home internal'
  ).split(' ')
);

const looksLikeUrl = (s) => {
  const t = String(s || '').trim();
  if (!t || /\s/.test(t)) return false;
  if (/^magnet:/i.test(t)) return true;
  if (/^(https?|ftp|file):\/\//i.test(t)) return true;
  if (/^www\./i.test(t)) return true;
  const hostPort = t.split(/[/?#]/)[0];
  const host = hostPort.replace(/:\d{1,5}$/, '');
  if (/^localhost$/i.test(host)) return true;
  if (/^\[[0-9a-f:.]+\]$/i.test(host)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  // 单标签主机名带端口（nas:5000）是内网地址；不带端口的一律当搜索词
  if (hostPort !== host && /^[a-z0-9][a-z0-9-]*$/i.test(host)) return true;
  const m = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.([a-z]{2,24})$/i.exec(host);
  return Boolean(m && URL_TLDS.has(m[1].toLowerCase()));
};

const domainOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/* === icon-order begin ===
   这一整块在 server/index.js 与 public/js/store.js 里各有一份，逐字相同（有脚本按字节比对），
   所以里面只允许用 new URL / String 这类两边都有的东西，不许调 urlish、hostOf、domainOf。
   取图标的默认顺序写死在这里，不加开关：
     1. 手动填的或上传到 NAS 的那张（image 档，只有前端用得上，见 store.js 的 iconSrcs）
     2. 站点自己的 /favicon.ico —— 内网网址在前、外网网址在后，ico 优先
     3. appearance.iconTemplate（默认 icon.horse），这是整条顺序里唯一能在设置里改的一档
   拿不到就往后走，全都落空才回退首字母。emoji / letter 两档是用户明确选定的，不参与级联。 */
const faviconOf = (url) => {
  const s = String(url || '').trim();
  // 只认绝对的 http(s) 地址：相对路径、//host/x、magnet、data 这些拼不出 favicon
  if (!/^https?:\/\//i.test(s)) return '';
  let u;
  try {
    u = new URL(s);
  } catch {
    return '';
  }
  // 协议、主机、端口整个照抄，只把路径换成 /favicon.ico：内网 http://192.168.1.100:5000 也照拼
  return u.host ? u.protocol + '//' + u.host + '/favicon.ico' : '';
};

const iconDomainOf = (url) => {
  try {
    return new URL(String(url || '').trim()).hostname;
  } catch {
    return '';
  }
};

const iconSourceList = (link, template) => {
  const out = [];
  const push = (url, label) => {
    if (url && !out.some((s) => s.url === url)) out.push({ url, label });
  };
  push(faviconOf(link.urlLan), '内网站点 ico');
  push(faviconOf(link.url), '外网站点 ico');
  // 模板档优先用外网网址的域名：公共 favicon 服务够不着内网 IP
  const host = iconDomainOf(link.url) || iconDomainOf(link.urlLan);
  const tpl = String(template || '').trim();
  if (host && tpl) push(tpl.replace('{domain}', host), 'favicon 模板');
  return out;
};
/* === icon-order end === */

// 一张卡片要依次试的图标地址：手动/上传的那张排最前，后面接上面写死的三档。
// 当前用外网就把外网 ico 提到内网前面：外网模式下内网地址根本连不上，先试只会白等超时。
// emoji / letter 两档是用户明确选的，一个地址都不给，页面直接画文字。
const iconSrcs = (link, template, mode) => {
  const kind = link.iconKind;
  if (kind === 'emoji' || kind === 'letter') return [];
  const out = [];
  if (kind === 'image' && link.icon) out.push(link.icon);
  for (const s of iconSourceList(link, template)) if (!out.includes(s.url)) out.push(s.url);
  const preferred = faviconOf(mode === 'wan' ? link.url : mode === 'lan' ? link.urlLan : '');
  const at = preferred ? out.indexOf(preferred) : -1;
  if (at > 0) {
    out.splice(at, 1);
    out.splice(kind === 'image' && link.icon && out[0] === link.icon ? 1 : 0, 0, preferred);
  }
  return out;
};

// 两条都填了就按当前模式各取一边；只填了一条时两种模式都用这一条，卡片不再点不动
const linkHref = (link, mode) => {
  const lan = String((link && link.urlLan) || '');
  const wan = String((link && link.url) || '');
  return mode === 'lan' ? lan || wan : wan || lan;
};

// 带 container（Docker 容器名）的卡片是容器磁贴，不是普通网址卡片
const isContainer = (link) => Boolean(link && link.container);

// 带 res 的是 NAS 资源组件（内存 / 单个卷 / 总览），跟容器组件同住 docker.items
const isResource = (link) => Boolean(link && link.res);

const fmtPct = (v) => (v === null || v === undefined ? '—' : v >= 10 ? v.toFixed(0) + '%' : v.toFixed(1) + '%');

const fmtBytes = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '0';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = Math.min(units.length - 1, Math.floor(Math.log(v) / Math.log(1024)));
  const scaled = v / 1024 ** i;
  return (scaled >= 100 ? scaled.toFixed(0) : scaled.toFixed(1)).replace(/\.0$/, '') + ' ' + units[i];
};

// 网络速率：字节/秒 → 「1.5 MB/s」，采不到样本时给一个横杠
const fmtRate = (n) => (Number.isFinite(n) && n >= 0 ? fmtBytes(n) + '/s' : '—');

// 分组可以固定走内网 / 外网，固定了的分组不受右上角全局开关影响
const groupMode = (group, globalMode) =>
  group && (group.netMode === 'lan' || group.netMode === 'wan') ? group.netMode : globalMode;

// Safari 和部分安卓浏览器把 .ico 报成空 type，只看 file.type 会漏掉合法的图标文件
const imageMimeOf = (file) => {
  const type = String((file && file.type) || '');
  if (type.startsWith('image/')) return type;
  return /\.ico$/i.test(String((file && file.name) || '')) ? 'image/x-icon' : type;
};

const isImageFile = (file) => imageMimeOf(file).startsWith('image/');

const fileToDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const mime = imageMimeOf(file);
      const result = String(r.result);
      resolve(mime ? result.replace(/^data:[^;]*;/, `data:${mime};`) : result);
    };
    r.onerror = () => reject(new Error('读取文件失败'));
    r.readAsDataURL(file);
  });

// 内网常用 http://192.168.x.x 这种非安全上下文，navigator.clipboard 不存在，得回落 execCommand
const copyText = async (text) => {
  const s = String(text || '');
  if (!s) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(s);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement('textarea');
    ta.value = s;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
};

const Api = {
  async call(path, opts = {}) {
    const init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, init);
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    const data = isJson ? await res.json().catch(() => null) : await res.text();
    if (!res.ok) {
      const err = new Error((data && data.error) || `请求失败 (${res.status})`);
      err.status = res.status;
      throw err;
    }
    if (opts.raw) return { data, headers: res.headers };
    return data;
  },
  session: () => Api.call('/api/session'),
  login: (account, password) => Api.call('/api/login', { method: 'POST', body: { account, password } }),
  logout: () => Api.call('/api/logout', { method: 'POST', body: {} }),
  config: (raw) => Api.call('/api/config', { raw }),
  configRev: () => Api.call('/api/config/rev'),
  saveConfig: (cfg) => Api.call('/api/config', { method: 'PUT', body: cfg, raw: true }),
  credentials: (account, current, next) => Api.call('/api/credentials', { method: 'POST', body: { account, current, new: next } }),
  bingWallpaper: () => Api.call('/api/wallpaper/bing'),
  // 登录前就能取到的登录页自有内容：页面标题 + 已解析成图片地址的壁纸
  loginPage: () => Api.call('/api/login-page'),
  // Docker 三个口子都由服务端决定能看哪些容器，前端不传容器名去查
  dockerState: () => Api.call('/api/docker/state'),
  dockerContainers: () => Api.call('/api/docker/containers'),
  dockerAction: (name, action) => Api.call('/api/docker/action', { method: 'POST', body: { name, action } }),
  // NAS 资源读数：内存、每个卷的容量与用量、物理盘型号，服务端只给数字，不给文件
  systemState: () => Api.call('/api/system/state'),
  uploadImage: async (dataUrl) => {
    const r = await Api.call('/api/media', { method: 'POST', body: { image: dataUrl } });
    return r.urls[0];
  },
  // 动态壁纸：视频按原始字节直接传，不走 data URL；80MB 上限由服务端管
  uploadVideo: async (file) => {
    const res = await fetch('/api/media/video', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': (file && file.type) || 'application/octet-stream' },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data && data.error) || `上传失败 (${res.status})`);
    return data.url;
  },
  // 页面把图标显示出来后回来落一份：服务端只认这张卡/这个引擎自己的候选地址
  saveIcon: (id, url, kind) => Api.call('/api/icon/save', { method: 'POST', body: { id, url, kind } }),
  // 在线更新：检查 GitHub Releases、下载升级包并替换程序文件、镜像前缀
  updateCheck: () => Api.call('/api/update/check'),
  updateApply: () => Api.call('/api/update/apply', { method: 'POST', body: {} }),
  updateMirror: () => Api.call('/api/update/mirror'),
  saveUpdateMirror: (mirror) => Api.call('/api/update/mirror', { method: 'POST', body: { mirror } }),
  // 让服务端按写死的顺序替这张卡抓一次图标（页面在 https 下够不着内网 http 图标时靠它）
  fetchIcon: (url, urlLan) => Api.call('/api/icon/fetch', { method: 'POST', body: { url, urlLan } }),
  // 清空「抓过的图标」留档：只影响以后再抓，配置里在用的图标一张不动
  clearIconCache: () => Api.call('/api/icon/cache/clear', { method: 'POST', body: {} }),
};

const Store = {
  cfg: null,
  session: { authed: false, defaultPasswordInUse: false, defaultAccountInUse: false, account: '' },
  editMode: false,
  saving: false,
  lastError: null,
  onChange: () => {},
  _timer: 0,
  rev: '',
  _dirty: false,
  draft: false,
  snapshot: null,

  // 设置页打开期间进草稿：所有改动只改内存，点保存或关闭设置页时才写盘；点取消还原快照
  beginDraft() {
    if (!this.cfg) return;
    clearTimeout(this._timer);
    this.draft = true;
    this.snapshot = this.clone(this.cfg);
    // 打开设置页之前可能还有排版改动没落盘（700ms 定时器刚被清掉），取消草稿时不能把它一起丢了
    this._dirtyBeforeDraft = this._dirty;
  },

  get drafted() {
    return Boolean(this.draft && this.snapshot && JSON.stringify(this.cfg) !== JSON.stringify(this.snapshot));
  },

  async commitDraft() {
    if (!this.draft) return true;
    this.draft = false;
    this.snapshot = null;
    clearTimeout(this._timer);
    this._dirty = true;
    // 打开设置页之前那次自动保存可能还没回来，等它落完再提交草稿，否则这一份会被吞掉
    let guard = 0;
    while (this.saving && guard++ < 160) await new Promise((r) => setTimeout(r, 60));
    this.lastError = null;
    await this.persist();
    return !this.lastError;
  },

  cancelDraft() {
    if (!this.draft) return false;
    this.draft = false;
    clearTimeout(this._timer);
    if (this.snapshot) this.cfg = this.snapshot;
    this.snapshot = null;
    this._dirty = Boolean(this._dirtyBeforeDraft);
    this.onChange();
    if (this._dirty) this.touch();
    return true;
  },

  // 导入 / 清空这种整份替换已经自己写进 NAS 了：把草稿基线挪到新配置上，取消时不会再滚回旧配置
  rebaseDraft() {
    if (!this.draft) return;
    this.snapshot = this.clone(this.cfg);
  },

  async boot() {
    this.session = await Api.session();
    const signedIn = !!this.session.authed;
    try {
      await this.reloadConfig();
    } catch (e) {
      if (e.status !== 401) throw e;
      // 老版本服务端不给匿名配置，只能回登录页
      this.anon = true;
      return false;
    }
    this.anon = !signedIn;
    if (this.anon) this.editMode = false;
    return true;
  },

  async reloadConfig() {
    const r = await Api.config(true);
    this.cfg = r.data;
    this.rev = r.headers.get('x-config-rev') || '';
    this._dirty = false;
    return this.cfg;
  },

  // 磁盘上的 config.json 被手改过（或在别处保存过）时拉回最新配置；本地有未保存改动则跳过
  async refreshIfChanged() {
    if (!this.cfg || this.saving || this._dirty) return null;
    const remote = await Api.configRev().then((r) => r.rev).catch(() => '');
    if (!remote || remote === this.rev) return null;
    const r = await Api.config(true);
    this.rev = r.headers.get('x-config-rev') || remote;
    if (JSON.stringify(r.data) === JSON.stringify(this.cfg)) return null;
    this.cfg = r.data;
    this._dirty = false;
    return this.cfg;
  },

  // 匿名访客：主页照常显示，所有写操作在 mutate 这一处统一拦下，交给页面弹登录
  anon: false,

  mutate(fn) {
    if (this.anon) {
      document.dispatchEvent(new CustomEvent('nav:login-required'));
      return false;
    }
    fn(this.cfg);
    this.touch();
    this.onChange();
    return true;
  },

  touch() {
    clearTimeout(this._timer);
    this._dirty = true;
    if (this.saving) this._dirtyAfterSave = true;
    if (this.draft) return;
    this._timer = setTimeout(() => this.persist(), 700);
  },

  async persist() {
    if (!this.cfg || this.anon) return;
    if (this.saving) {
      this._dirtyAfterSave = true;
      return;
    }
    clearTimeout(this._timer);
    this.saving = true;
    document.dispatchEvent(new CustomEvent('nav:saving'));
    try {
      const r = await Api.saveConfig(this.cfg);
      this.rev = (r.headers && r.headers.get('x-config-rev')) || this.rev;
      this._dirty = false;
      this.lastError = null;
      document.dispatchEvent(new CustomEvent('nav:saved', { detail: { at: Date.now() } }));
    } catch (e) {
      this.lastError = e.message;
      document.dispatchEvent(new CustomEvent('nav:error', { detail: { message: e.message } }));
      if (e.status === 401) document.dispatchEvent(new CustomEvent('nav:unauthorized'));
    } finally {
      this.saving = false;
      if (this._dirtyAfterSave) {
        this._dirtyAfterSave = false;
        if (!this.draft) this.persist();
      }
    }
  },

  async replaceConfig(cfg) {
    this.cfg = cfg;
    this._dirty = true;
    if (this.draft) {
      this.onChange();
      return;
    }
    await this.persist();
    this.onChange();
  },

  clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  },

  get groupCount() {
    return this.cfg ? this.cfg.groups.length : 0;
  },
};

const Prefs = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem('nav.' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem('nav.' + key, JSON.stringify(value));
    } catch {}
  },
  remove(key) {
    try {
      localStorage.removeItem('nav.' + key);
    } catch {}
  },
};

const Gradients = {
  midnight: 'radial-gradient(130% 110% at 50% -14%, #1a2340 0%, #0d1220 46%, #080a10 100%)',
  graphite: 'linear-gradient(160deg, #0c0e12 0%, #191d24 55%, #2b323d 100%)',
  dusk: 'linear-gradient(140deg, #0c1224 0%, #241a3c 52%, #4a3a63 100%)',
  aurora: 'linear-gradient(160deg, #062b2b 0%, #0f6f6c 40%, #6ec6a0 75%, #f4e9c9 100%)',
  ocean: 'linear-gradient(160deg, #041e42 0%, #0b4d7a 50%, #38a3c4 100%)',
  forest: 'linear-gradient(160deg, #0d1f14 0%, #24502f 50%, #6f9a5c 100%)',
  sunset: 'linear-gradient(160deg, #21103a 0%, #a03a5c 55%, #f0a05a 100%)',
  grape: 'linear-gradient(160deg, #16112e 0%, #4b2d82 55%, #a86cd9 100%)',
  slate: 'linear-gradient(160deg, #14161a 0%, #2c313a 60%, #5b6472 100%)',
  paper: 'linear-gradient(160deg, #e9e4d8 0%, #cfd7e0 55%, #a9bcd0 100%)',
};

'use strict';

/* 右上角内外网图标：描边走 currentColor，登录后才显示这枚按钮 */
const NET_ICON_LAN = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3.6 10.6 12 4.2l8.4 6.4V20h-6.2v-5.3H9.8V20H3.6z"></path></svg>';
const NET_ICON_WAN = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8.2"></circle><path d="M3.8 12h16.4M12 3.8c2.5 2.4 2.5 14 0 16.4M12 3.8c-2.5 2.4-2.5 14 0 16.4"></path></svg>';

/* ---------- 容器实时数据：3 秒一轮，只在页面上真的有容器组件时才跑 ---------- */

// 每张组件的长宽：刻度与服务端 sanitize 里的钳制范围一一对应，默认值也与 DK 常量一致
const DK_TILE = { minW: 120, maxW: 900, minH: 64, maxH: 600, defW: 250, defH: 118 };
// 新组件落在最下面那张的下方，别一上来就盖住已有的（间距与服务端补位那档一致）
const DK_GAP = 16;

const Docker = {
  byName: new Map(),
  timer: 0,
  busy: false,
  available: null,
  bound: false,

  refs() {
    const out = [];
    for (const l of (Store.cfg && Store.cfg.docker && Store.cfg.docker.items) || []) {
      if (isContainer(l) && !out.includes(l.container)) out.push(l.container);
    }
    return out;
  },

  get(name) {
    return this.byName.get(name) || null;
  },

  // 轮询只有 arm() 这一个开关：别处再自己 setInterval 就会留下没人清的旧句柄，撤光组件也还在后台问
  arm() {
    clearInterval(this.timer);
    this.timer = this.refs().length ? setInterval(() => { if (!document.hidden) this.fetch(); }, 3000) : 0;
  },

  // 每次重画分组之后调用：清掉已删除的容器、按需要起停轮询
  sync() {
    const names = this.refs();
    for (const key of [...this.byName.keys()]) if (!names.includes(key)) this.byName.delete(key);
    if (!names.length) {
      this.arm();
      return;
    }
    if (!this.bound) {
      this.bound = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.timer) this.fetch();
      });
    }
    this.paintAll();
    this.fetch();
    this.arm();
  },

  async fetch() {
    if (this.busy) return;
    this.busy = true;
    try {
      const r = await Api.dockerState();
      this.available = Boolean(r.available);
      for (const [name, info] of Object.entries(r.containers || {})) this.byName.set(name, info);
    } catch {
      // 取不到数据就维持上一轮的数字，别让一次网络抖动把卡片刷成空
      this.available = null;
    } finally {
      this.busy = false;
    }
    this.paintAll();
  },

  // 启停之后立刻补一轮，别等下一个 3 秒
  refresh() {
    this.arm();
    if (this.refs().length) this.fetch();
  },

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
  },

  paintAll() {
    // 页面上的组件与设置那一栏的行用的是同一套 data-* 钩子，一轮刷两处
    for (const node of $$('#dkLayer [data-container], #dkTileList [data-container]')) this.paint(node);
    this.paintCabinet();
  },

  // 「容器一览」里已绑定的那些行跟着轮询走；没绑的只能停在读取列表那一刻的状态（实时数据只查配置点名的容器）
  paintCabinet() {
    for (const row of $$('#dkCabinet [data-name]')) {
      const info = this.get(row.dataset.name);
      if (!info || !info.found) continue;
      row.dataset.state = info.state;
      const label = row.querySelector('.docker-state');
      if (label) label.textContent = this.stateText(info);
    }
  },

  stateText(info) {
    if (!info) return this.available === false ? 'Docker 不可用' : '查询中';
    if (!info.found) return '容器不存在';
    return { running: '运行中', paused: '已暂停', restarting: '重启中', exited: '已停止', created: '未启动', dead: '已失效' }[info.state] || info.state;
  },

  value(info, key) {
    if (!info || !info.found) return '—';
    if (key === 'net') {
      // 首轮采样没有上一次计数可作差，两次都缺就只给一个横杠，别写成「↓ — ↑ —」
      if (!Number.isFinite(info.netDown) && !Number.isFinite(info.netUp)) return '—';
      return `↓ ${fmtRate(info.netDown)} ↑ ${fmtRate(info.netUp)}`;
    }
    const v = info[key];
    if (v === null || v === undefined) return '—';
    return key === 'cpu' ? fmtPct(v) : fmtBytes(v);
  },

  summary(name) {
    const info = this.get(name);
    return `${name}：${this.stateText(info)} · CPU ${this.value(info, 'cpu')} · 内存 ${this.value(info, 'mem')}`;
  },

  paint(node) {
    const name = node.dataset.container;
    const info = this.get(name);
    // 配置里点名了但 Docker 上找不到 = 容器被删了；整套 Docker 连不上 = unreachable。两件事别混成一个状态
    node.dataset.dstate = info ? (info.found ? info.state : 'missing') : this.available === false ? 'unreachable' : 'unknown';
    const cpu = node.querySelector('[data-cpu]');
    const mem = node.querySelector('[data-mem]');
    const net = node.querySelector('[data-net]');
    // 标签（CPU / 内存）写在版式里，这里只填数字
    if (cpu) cpu.textContent = this.value(info, 'cpu');
    if (mem) mem.textContent = this.value(info, 'mem');
    if (net) net.textContent = this.value(info, 'net');
    const label = node.querySelector('[data-state-text]');
    if (label) label.textContent = this.stateText(info);
  },
};

/* ---------- NAS 资源读数：内存 / CPU / 网络 / 核显 / 每个卷的容量 / 物理盘型号。5 秒一轮，只在页面上真有资源组件时才跑 ---------- */

// 单指标卡跟容器组件同尺寸；多行卡（总览 / 自定义）的出厂高度按当时读到的行数算，见 resFitH
const RES_DEF = { mem: { w: 250, h: 118 }, vol: { w: 250, h: 118 }, overview: { w: 320, h: 208 }, custom: { w: 300, h: 118 } };
const RES_POLL_MS = 5000;
// 用量条的告警档：接近满先琥珀、再满转红，跟容器状态那套颜色同一刻度
const RES_WARN = 80;
const RES_FULL = 90;
const RES_NAME = { mem: '内存', vol: '存储空间', overview: 'NAS 总览', custom: '自定义读数' };
// 多行卡的一行占多高、上下留多少：出厂高度按这两个数算，别让最后几行被裁掉
const RES_ROW_H = 28;
const RES_HEAD_H = 44;
// 新建自定义卡先给最常见的三行，勾掉的加了都在下面那栏里改
const RES_CUSTOM_DEFAULT = ['mem', 'cpu', 'net'];

// 勾选行的词汇：四个整机指标 + 「每卷一行」「每盘一行」两档，再加上按 id 点名的某一卷、某一块盘。
// 键的形状跟服务端 sanitize 里那条正则一一对应，这里只画服务端读到的东西
const RES_METRICS = [
  { key: 'mem', label: '内存' },
  { key: 'cpu', label: 'CPU' },
  { key: 'net', label: '网络' },
  { key: 'gpu', label: 'GPU' },
  { key: 'vols', label: '全部卷' },
  { key: 'disks', label: '全部硬盘' },
];

// 一个行键的人话名字：勾选框的标签和上面那栏都用它
function resMetricLabel(key) {
  const hit = RES_METRICS.find((m) => m.key === key);
  if (hit) return hit.label;
  if (key.startsWith('vol:')) return '只这一卷 · ' + (key.slice(4) || '？');
  if (key.startsWith('disk:')) return '只这一块 · ' + (key.slice(5) || '？');
  return key;
}

// 固定那三张就是三个写死的组合，自定义卡读配置里勾选的 rows：画行的代码只有一套
function resKeysOf(item) {
  if (item.res === 'custom') return Array.isArray(item.rows) ? item.rows : [];
  if (item.res === 'vol') return ['vol:' + (item.vol || '')];
  if (item.res === 'overview') return ['mem', 'cpu', 'net', 'gpu', 'vols', 'disks'];
  return ['mem'];
}

// 一张卡「现在有哪几行」：跟 resRows 走同一套展开，给「编辑读数卡」那一列改名输入框用。
// 全部卷 / 全部硬盘在读到数据时展开成具体每一卷每一盘，读不到时保留聚合键（那行本来就只有一句「读不到」）。
// 同时勾了「全部卷」和点名的某一卷会画两行重复的（这是已经认下来的行为），但一个键只给一个输入框
function resRowKeys(item) {
  const d = Res.data;
  const seen = new Set();
  const out = [];
  for (const key of resKeysOf(item)) {
    const all = key === 'vols' || key === 'disks';
    const list = !all || !d ? null : (key === 'vols' ? d.volumes : d.disks) || [];
    const expanded = list && list.length
      ? list.map((x) => (key === 'vols' ? 'vol:' + x.id : 'disk:' + x.name))
      : [key];
    for (const k of expanded) if (!seen.has(k)) { seen.add(k); out.push(k); }
  }
  return out;
}

// 一行的默认名字就是读数自己给的那个（型号、卷名、指标名），改名输入框拿它当占位文字
function resRowDefaultLabel(key) {
  const d = Res.data;
  if (!d) return resMetricLabel(key);
  const row = resRowOf(key, d, false)[0];
  return (row && row.k) || resMetricLabel(key);
}

// 一行只有一个指标时，名字已经在卡片标题上了；自定义卡的标题不说明内容，所以永远带名字
function resLabelled(item) {
  return item.res === 'custom' || resKeysOf(item).length > 1;
}

// 出厂高度：行数 × 一行的高度，夹在滑块那两档之间
function resFitH(rows, base) {
  return Math.min(DK_TILE.maxH, Math.max(base, rows * RES_ROW_H + RES_HEAD_H));
}

// 勾选行那排格子的名单签名：只有卷 / 盘的名单真的变了才值得重铺一次
function resPickSignature() {
  const d = Res.data;
  if (!d) return 'loading';
  return (d.volumes || []).map((v) => v.id).join(',') + '|' + (d.disks || []).map((x) => x.name).join(',');
}

const resHas = (v) => Number.isFinite(v);

// 容量行的两种写法：多行卡地方小，只写「还剩多少 / 一共多少」，单指标卡有地方读整句
// 最后一档是文件系统类型（btrfs / ext4 / xfs），只在单指标卡上写：那一串对认卷有用，对量没用
function usageOf(compact, total, used, avail, tail) {
  if (!(total > 0)) return { note: '读不到用量' };
  const pct = Math.min(100, Math.max(0, (used / total) * 100));
  const text = compact
    ? `剩 ${fmtBytes(avail)} / ${fmtBytes(total)}`
    : `已用 ${fmtBytes(used)} · 剩 ${fmtBytes(avail)} · 共 ${fmtBytes(total)}`;
  return {
    pct,
    note: text + (!compact && tail ? ` · ${tail}` : ''),
  };
}

/* 卷那一行后面的两段补充：文件系统类型 + 宿主机上的挂载点。挂载点只有安装脚本把它交进来才有
   （容器里的挂载表只看得到 /host/<挂点名>），没有就只写类型——不拿容器里那一条冒充宿主机路径。 */
function volTail(v) {
  return [v.fs, v.mount].filter(Boolean).join(' · ');
}

// 悬停那句再多带一层来路：这一卷的文件系统落在哪个块设备节点上（分区、整盘、md / dm 都算）
function volTip(v) {
  const node = v.partition || v.device;
  return [v.name, volTail(v), node].filter(Boolean).join(' · ');
}

// 一块盘的一行：认得出它上面的文件系统就跟卷一样画已用 / 剩余 / 百分比，认不出就退回只报容量并说明为什么
function diskLine(rk, x, compact) {
  const k = x.model || x.name;
  if (!resHas(x.used) || !(x.total > 0)) return { rk, k, note: fmtBytes(x.size) + (x.why ? '（' + x.why + '）' : '') };
  const r = { rk, k, ...usageOf(compact, x.total, x.used, x.avail) };
  // 镜像、阵列的文件系统摊在几块盘上，这份用量分不到单块盘，整组的数字挂在每一行上
  if (x.shared && !compact && r.note) r.note += '（整组叠出来的）';
  return r;
}

// 一个键 → 这一张卡上的几行。有百分数的行给容量条，没有的（速率、盘容量）只给一行字
// 每行都带回自己的 rk：展开出来的「全部卷 / 全部硬盘」要落到具体的卷 id、盘名上，行的小名才按那一行查
function resRowOf(key, d, compact) {
  if (key === 'mem') {
    const m = d.memory;
    return [{ rk: 'mem', k: '内存', ...(m ? usageOf(compact, m.total, m.used, m.avail) : { note: '读不到内存' }) }];
  }
  if (key === 'cpu') {
    const c = d.cpu || {};
    const bits = [];
    if (c.cores > 0) bits.push(`${c.cores} 核`);
    if (resHas(c.load && c.load[0])) bits.push(`${compact ? '负载' : '1 分钟负载'} ${c.load[0].toFixed(2)}`);
    const extra = bits.join(' · ');
    // 第一轮还没有可作差的上一次采样，那一句「刚开始采样」跟真的读不到是两回事
    if (!resHas(c.used)) return [{ rk: 'cpu', k: 'CPU', note: (c.warming ? '刚开始采样' : '占用读不到') + (extra ? ' · ' + extra : '') }];
    return [{ rk: 'cpu', k: 'CPU', pct: c.used, note: extra }];
  }
  if (key === 'net') {
    const n = d.net || {};
    if (!resHas(n.down) && !resHas(n.up)) return [{ rk: 'net', k: '网络', note: n.warming ? '刚开始采样' : '读不到网络流量' }];
    // 容器默认只看得见自己的网卡，那一档是真数字但数的不是这台机器，必须写在行上
    const why = n.localOnly ? '（只数得到容器自己的流量）' : '';
    return [{ rk: 'net', k: '网络', note: (compact ? `↓ ${fmtRate(n.down)} ↑ ${fmtRate(n.up)}` : `下行 ${fmtRate(n.down)} · 上行 ${fmtRate(n.up)}`) + why }];
  }
  if (key === 'gpu') {
    const g = d.gpu || {};
    // 服务端会带回「为什么没有」——驱动名与频率这类线索写在行上，比一句读不到有用
    if (!resHas(g.used)) return [{ rk: 'gpu', k: 'GPU', note: '读不到 GPU 占用' + (g.note ? '（' + g.note + '）' : '') }];
    // 服务端给的这一格是按频率折算时，那句说明必须跟着画出来（窄卡上也是），不然估算会被当成实测
    return [{ rk: 'gpu', k: 'GPU', pct: g.used, note: g.note || (compact ? '' : '显卡占用') }];
  }
  if (key === 'vols' || key === 'disks') {
    const list = (key === 'vols' ? d.volumes : d.disks) || [];
    if (!list.length) return [{ rk: key, k: key === 'vols' ? '存储卷' : '硬盘', note: (key === 'disks' && d.diskNote ? d.diskNote : '读不到') }];
    return key === 'vols'
      ? list.map((v) => ({ rk: 'vol:' + v.id, k: v.name, tip: volTip(v), ...usageOf(compact, v.total, v.used, v.avail, volTail(v)) }))
      : list.map((x) => diskLine('disk:' + x.name, x, compact));
  }
  const id = key.slice(key.indexOf(':') + 1);
  if (key.startsWith('vol:')) {
    const v = ((d.volumes || []).find((x) => x.id === id)) || null;
    return [v ? { rk: key, k: v.name, tip: volTip(v), ...usageOf(compact, v.total, v.used, v.avail, volTail(v)) } : { rk: key, k: id || '没选卷', note: '查不到这个卷（没挂进容器就读不到）' }];
  }
  if (key.startsWith('disk:')) {
    const x = ((d.disks || []).find((y) => y.name === id)) || null;
    return [x ? diskLine(key, x, compact) : { rk: key, k: id || '没选硬盘', note: '查不到这块硬盘' + (d.diskNote ? '（' + d.diskNote + '）' : '') }];
  }
  return [{ rk: key, k: key, note: '不认识的行' }];
}

// 读数卡没有站点图标可取，图形固定在这四枚白色描边 SVG 里（跟顶栏那两个同一画风）
const RES_ICON = {
  mem: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2.6" y="6.4" width="18.8" height="9.6" rx="1.6"></rect><path d="M6.4 16v3.4M12 16v3.4M17.6 16v3.4M6.8 9.8h3.2M14 9.8h3.2M6.8 12.8h3.2M14 12.8h3.2"></path></svg>',
  vol: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="2.6" y="5.2" width="18.8" height="13.6" rx="2"></rect><path d="M2.6 12h18.8"></path><circle cx="6.6" cy="15.6" r="1.1"></circle><path d="M10.4 15.6h7.4M6.6 8.4h7.4"></path></svg>',
  overview: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.4 20.8 8 12 12.6 3.2 8z"></path><path d="M3.2 12.6 12 17.2l8.8-4.6M3.2 16.8 12 21.4l8.8-4.6"></path></svg>',
  custom: '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3.4 8h9.4M17 8h3.6M3.4 16h3.6M11.2 16h9.4"></path><circle cx="15" cy="8" r="2.1"></circle><circle cx="9.2" cy="16" r="2.1"></circle></svg>',
};

const Res = {
  data: null,
  error: '',
  timer: 0,
  busy: false,
  bound: false,

  wanted() {
    return ((Store.cfg && Store.cfg.docker && Store.cfg.docker.items) || []).some(isResource);
  },

  volume(id) {
    return ((this.data && this.data.volumes) || []).find((v) => v.id === id) || null;
  },

  // 卡上点名的那一卷已经不在这份读数里（没挂进容器、或者卷被卸了）：整张压暗一档。
  // 「每个卷」那一档跟着卷的数目自己伸缩，不存在点错的问题
  missing(item) {
    if (!this.data) return false;
    return resKeysOf(item).some((k) => k.startsWith('vol:') && !this.volume(k.slice(4)));
  },

  problem() {
    return this.error || (this.data ? '这一项读不到' : '正在读取 NAS 的用量…');
  },

  // 点一下不跳转的资源卡：报一句当前读数，跟容器卡那句一个形状
  summary(item) {
    return `${item.title || RES_NAME[item.res] || 'NAS 资源'}：${App.resReadout(item)}`;
  },

  // 每次重画主页之后调用：一个资源组件都没有就把轮询停掉；拿到第一份读数前别白重画
  sync() {
    clearInterval(this.timer);
    this.timer = 0;
    if (!this.wanted()) return;
    if (!this.bound) {
      this.bound = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.timer) this.fetch();
      });
    }
    if (this.data) this.paintAll();
    else this.fetch();
    this.timer = setInterval(() => {
      if (!document.hidden) this.fetch();
    }, RES_POLL_MS);
  },

  stop() {
    clearInterval(this.timer);
    this.timer = 0;
  },

  // 「NAS 资源」那一栏在页面上还没有读数卡时也得列出卷：开这一栏先补一轮，轮询要不要接着跑归 sync() 管
  ensure() {
    if (this.data || this.busy) this.paintAll();
    else this.fetch();
  },

  async fetch() {
    if (this.busy) return;
    this.busy = true;
    try {
      const r = await Api.systemState();
      this.data = r;
      this.error = '';
    } catch (e) {
      // 取不到就留着上一轮的数字，别让一次抖动把卡片刷成空
      this.error = e.message;
    } finally {
      this.busy = false;
    }
    this.paintAll();
  },

  paintAll() {
    App.paintResTiles();
    App.repaintResCabinet();
  },
};

/* ---------- 内置的常用大牌站点目录（设置里「常用站点」那一栏） ----------
   这一份只长在浏览器里，用于展示和「点一下才落盘」：主页上到底有没有这个站，
   只看 config.json 里那条链接在不在（siteAdded 拿网址比），配置里没有的就当没加。
   出厂首启自带的是服务端 SEED_SITES 那八个，它们也在这份目录里，所以一进去就标着「已在页面上」。
   类目名就是落盘时建的分组名（同名分组已存在就直接往里加，不建第二个）；网址一律各家官方域名。
   加站点要两边各写一行，验证脚本会把两处网址集合对一遍，漏了就算红。 */
const SITE_CATEGORIES = ['视频', '音乐', '社区资讯', '购物生活', '人工智能', '工具云盘'];
const SITE_CATALOG = [
  { cat: '视频', name: '哔哩哔哩', url: 'https://www.bilibili.com/' },
  { cat: '视频', name: '腾讯视频', url: 'https://v.qq.com/' },
  { cat: '视频', name: '爱奇艺', url: 'https://www.iqiyi.com/' },
  { cat: '视频', name: '优酷', url: 'https://www.youku.com/' },
  { cat: '视频', name: '抖音', url: 'https://www.douyin.com/' },
  { cat: '视频', name: 'YouTube', url: 'https://www.youtube.com/' },
  { cat: '视频', name: 'Netflix', url: 'https://www.netflix.com/' },

  { cat: '音乐', name: '网易云音乐', url: 'https://music.163.com/' },
  { cat: '音乐', name: 'QQ音乐', url: 'https://y.qq.com/' },
  { cat: '音乐', name: 'Spotify', url: 'https://open.spotify.com/' },
  { cat: '音乐', name: 'Apple Music', url: 'https://music.apple.com/' },

  { cat: '社区资讯', name: '知乎', url: 'https://www.zhihu.com/' },
  { cat: '社区资讯', name: '微博', url: 'https://weibo.com/' },
  { cat: '社区资讯', name: '小红书', url: 'https://www.xiaohongshu.com/' },
  { cat: '社区资讯', name: '豆瓣', url: 'https://www.douban.com/' },
  { cat: '社区资讯', name: '百度贴吧', url: 'https://tieba.baidu.com/' },
  { cat: '社区资讯', name: '什么值得买', url: 'https://www.smzdm.com/' },
  { cat: '社区资讯', name: 'Reddit', url: 'https://www.reddit.com/' },
  { cat: '社区资讯', name: '维基百科', url: 'https://zh.wikipedia.org/' },

  { cat: '购物生活', name: '淘宝', url: 'https://www.taobao.com/' },
  { cat: '购物生活', name: '京东', url: 'https://www.jd.com/' },
  { cat: '购物生活', name: '拼多多', url: 'https://www.pinduoduo.com/' },
  { cat: '购物生活', name: '天猫', url: 'https://www.tmall.com/' },
  { cat: '购物生活', name: 'Amazon', url: 'https://www.amazon.com/' },
  { cat: '购物生活', name: '铁路12306', url: 'https://www.12306.cn/' },

  { cat: '人工智能', name: 'DeepSeek', url: 'https://chat.deepseek.com/' },
  { cat: '人工智能', name: '豆包', url: 'https://www.doubao.com/' },
  { cat: '人工智能', name: 'Kimi', url: 'https://www.kimi.com/' },
  { cat: '人工智能', name: '通义千问', url: 'https://chat.qwen.ai/' },
  { cat: '人工智能', name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { cat: '人工智能', name: 'Gemini', url: 'https://gemini.google.com/' },
  { cat: '人工智能', name: 'Claude', url: 'https://claude.ai/' },
  { cat: '人工智能', name: 'Perplexity', url: 'https://www.perplexity.ai/' },

  { cat: '工具云盘', name: 'GitHub', url: 'https://github.com/' },
  { cat: '工具云盘', name: 'Gitee', url: 'https://gitee.com/' },
  { cat: '工具云盘', name: '百度网盘', url: 'https://pan.baidu.com/' },
  { cat: '工具云盘', name: '阿里云盘', url: 'https://www.alipan.com/' },
  { cat: '工具云盘', name: 'Google Drive', url: 'https://drive.google.com/' },
  { cat: '工具云盘', name: 'Cloudflare', url: 'https://www.cloudflare.com/' },
  { cat: '工具云盘', name: 'Speedtest', url: 'https://www.speedtest.net/' },
  { cat: '工具云盘', name: 'Google', url: 'https://www.google.com/' },
];

const App = {
  bound: false,
  bingToken: 0,
  // 卷 / 盘名单的上一份签名：只有它变了才重铺设置里那排勾选格子
  resPickSig: '',
  // 当前这台设备走内网还是外网：未登录一律外网，登录后沿用本机上次的选择（初始外网）
  netMode: 'wan',

  async init() {
    // 登录页不记账号：把老版本存在本机的账号名清掉
    Prefs.remove('account');
    this.bindLogin();
    this.bindKeys();
    let ready = false;
    try {
      ready = await Store.boot();
    } catch (e) {
      this.fatal(e);
      return;
    }
    if (!ready) {
      $('#bootScreen').hidden = true;
      this.showLogin();
      return;
    }
    await this.startSession();
  },

  fatal(e) {
    const box = $('#bootScreen');
    box.hidden = false;
    box.classList.add('error');
    box.textContent = '无法加载导航数据：' + (e.message || e) + '。请确认已登录或 NAS 服务正常。';
  },

  async startSession() {
    $('#bootScreen').hidden = true;
    $('#app').hidden = false;
    // 匿名访客一律外网；登录后按这台设备上次的选择恢复，换设备互不影响
    this.netMode = Store.anon ? 'wan' : Prefs.get('netMode', 'wan') === 'lan' ? 'lan' : 'wan';
    if (!this.bound) {
      this.bound = true;
      this.bindTopbar();
      this.bindSearch();
      this.bindSaveStateHandlers();
      this.bindSettings();
      this.bindLinkModal();
      this.bindGroupModal();
      this.bindFileDropGuard();
      this.bindNavRails();
      this.bindCtxMenu();
      this.bindSwapPick();
      Widgets.bindPanels();
    }
    Widgets.startClock();
    this.renderAll();
    this.syncAuthUi();
    Widgets.refreshWeather();
    clearInterval(this.weatherTimer);
    this.weatherTimer = setInterval(() => Widgets.refreshWeather(), 15 * 60000);
    this.startConfigWatch();
    if (!Store.anon && Store.session.defaultPasswordInUse) {
      this.toast('正在使用默认密码 admin123，请到「设置 → 安全」修改', 6000);
    }
  },

  // 匿名访客照样看主页，写入口统一在 mutate 那层拦下来；内外网按钮只给登录的人，匿名一律外网
  syncAuthUi() {
    const anon = !!Store.anon;
    if (anon) this.netMode = 'wan';
    document.documentElement.dataset.anon = anon ? 'on' : 'off';
    this.syncNetMode();
  },

  // 匿名时点到要写配置的地方：主页不收起，直接把登录卡片叠上来，登录完原地接着用
  askLogin(msg, settingTab) {
    if (!Store.anon) return;
    this.pendingSettingsTab = settingTab || '';
    this.closeCtxMenu();
    $('#loginBack').hidden = false;
    $('#loginModal').hidden = false;
    this.renderLoginPage();
    $('#loginError').hidden = true;
    $('#loginError').textContent = '';
    if (msg) this.toast(msg, 2600, true);
    setTimeout(() => $('#loginAccount').focus(), 30);
  },

  /* ---------- 外部修改 config.json 的自动同步 ---------- */

  startConfigWatch() {
    clearInterval(this.configTimer);
    this.configTimer = setInterval(() => this.checkExternalConfig(), 20000);
    if (this.configWatchBound) return;
    this.configWatchBound = true;
    window.addEventListener('focus', () => this.checkExternalConfig());
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.checkExternalConfig();
    });
  },

  editingInModal() {
    return ['#linkModal', '#groupModal', '#settingsModal'].some((s) => {
      const m = $(s);
      return m && !m.hidden;
    });
  },

  async checkExternalConfig() {
    if (document.hidden || this.editingInModal()) return;
    try {
      const cfg = await Store.refreshIfChanged();
      if (!cfg) return;
      this.renderAll();
      this.syncSettings();
      this.toast('配置已更新（来自 config.json）');
    } catch (e) {
      if (e.status === 401) document.dispatchEvent(new CustomEvent('nav:unauthorized'));
    }
  },

  /* ---------- render ---------- */

  renderAll() {
    if (!Store.editMode) this.swapPick = null;
    this.applyAppearance();
    this.renderSearch();
    this.syncNetMode();
    this.renderGroups();
    this.renderDockerTiles();
    Widgets.renderPanels();
    $('#editModeToggle').checked = Store.editMode;
    document.documentElement.dataset.edit = Store.editMode ? 'on' : 'off';
    $('#editBar').hidden = !Store.editMode;
    // 画布收最后一手：前面每一块都各就各位了，它才好把坐标、叠放序、手柄一起写上去
    Board.render();
    this.renderLayoutPane();
  },

  applyAppearance() {
    const ap = Store.cfg.appearance;
    const dark = ap.theme === 'dark' || (ap.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const root = document.documentElement;
    root.dataset.resolved = dark ? 'dark' : 'light';
    root.dataset.iconsize = ap.iconSize;
    root.dataset.layout = ap.tileLayout === 'left' ? 'left' : 'top';
    root.style.setProperty('--accent', ap.accent);
    // 字号与行距跟图标档位分开：档位只管图标框，文字大小和行间距由设置里的滑块给
    root.style.setProperty('--title-fs', ap.fontSize + 'px');
    root.style.setProperty('--row-gap', ap.rowGap + 'px');
    document.title = ap.title || 'NASphere';
    $('#clockBox').hidden = !ap.widgets.clock;
    $('#weatherChip').hidden = !ap.widgets.weather;
    // 匿名视角再按 publicView 收一道：搜索框不在公开清单里时连整行一起收掉
    const hideSearch = !!Store.anon && Store.cfg.publicView?.search === false;
    $('#searchForm').hidden = hideSearch;
    $('#hero').hidden = $('#clockBox').hidden && hideSearch;
    // 顶栏只有天气那一枚芯片，所以「芯片平时会不会出现」要由设置说了算（CSS 靠这个属性收掉整行）
    root.dataset.weather = ap.widgets.weather ? 'on' : 'off';
    this.applyWallpaper(ap.wallpaper);
  },

  applyWallpaper(wp) {
    // 主页壁纸或标题一变，登录页那份缓存就作废（登录页只跟随，不单独设置）
    this.loginPageCache = null;
    this.paintWallpaper($('#bgLayer'), $('#bgVeil'), wp);
  },

  // 壁纸绘制主页与登录页共用；登录页拿的是 /api/login-page 里已经解析成图片地址的那一份
  paintWallpaper(bg, veil, wp) {
    const fits = { cover: 'cover', contain: 'contain', stretch: '100% 100%' };
    const objectFit = { cover: 'cover', contain: 'contain', stretch: 'fill' };
    veil.style.opacity = String(wp.dim);
    bg.style.filter = wp.blur ? `blur(${wp.blur}px)` : '';
    // 只在 .bg 上写长写属性，填充方式才能被 CSS 变量带过去
    bg.style.setProperty('--wp-size', fits[wp.fit] || 'cover');
    const cssUrl = (u) => `url("${String(u).replace(/["\\]/g, '')}")`;

    // 视频壁纸：同一个背景层里只留一个 <video>；换到图片/渐变的档位时把它收掉
    const isVideo =
      (wp.kind === 'upload' || wp.kind === 'url') &&
      /\.(mp4|webm|ogv|m4v)(\?|#|$)/i.test(String(wp.value || ''));
    let vid = bg.querySelector(':scope > video.wp-video');
    if (isVideo) {
      if (!vid) {
        vid = document.createElement('video');
        vid.className = 'wp-video';
        vid.muted = true;
        vid.loop = true;
        vid.autoplay = true;
        vid.playsInline = true;
        vid.setAttribute('playsinline', '');
        vid.setAttribute('muted', '');
        vid.setAttribute('preload', 'auto');
        bg.appendChild(vid);
      }
      bg.style.backgroundImage = 'none';
      bg.style.backgroundColor = '#0a0d13';
      vid.style.objectFit = objectFit[wp.fit] || 'cover';
      if (vid.getAttribute('src') !== wp.value) {
        vid.setAttribute('src', wp.value);
        const p = vid.play();
        if (p && p.catch) p.catch(() => {});
      }
      return;
    }
    if (vid) {
      vid.pause();
      vid.removeAttribute('src');
      vid.load();
      vid.remove();
    }

    if (wp.kind === 'none') {
      bg.style.backgroundImage = 'none';
      bg.style.backgroundColor = 'transparent';
      veil.style.opacity = '0';
      return;
    }
    if (wp.kind === 'gradient') {
      bg.style.backgroundImage = Gradients[wp.value] || Gradients.midnight;
      bg.style.backgroundColor = '';
      return;
    }
    if (wp.kind === 'bing') {
      bg.style.backgroundImage = Gradients.slate;
      bg.style.backgroundColor = '';
      const token = ++this.bingToken;
      Api.bingWallpaper()
        .then((r) => {
          if (token !== this.bingToken) return;
          bg.style.backgroundImage = cssUrl(r.url);
          bg.style.backgroundColor = '#0a0d13';
        })
        .catch(() => {});
      return;
    }
    if (wp.value) {
      bg.style.backgroundColor = '#0a0d13';
      bg.style.backgroundImage = cssUrl(wp.value);
    }
  },

  renderGroups() {
    const host = $('#groups');
    const prev = this.captureTiles();
    this.flatIds = [];
    for (const g of Store.cfg.groups) for (const l of g.links) this.flatIds.push(l.id);
    host.innerHTML = '';
    for (const g of Store.cfg.groups) host.appendChild(this.groupNode(g));
    // 分组面板是画布上的一格：重建之后得把坐标与手柄重新写一遍（折叠、增删分组都会走到这里）
    Board.render();
    // FLIP 必须排在 Board.render 之后：新面板还没拿到坐标时量到的是自然流位置（页面顶上排成一串），
    // 照那个位置起跑，卡片就会从下方一路弹上来——打开页面时本来就有一串渲染，看着像图标从下往上跳
    this.playFlip(prev);
    this.renderSideNav();
    this.updateScrollRail();
  },

  /* ---------- 容器组件：每张各自带坐标摆在主页上（应用矩阵那个窗口已经撤了），长宽和位置各存各的 ---------- */

  renderDockerTiles() {
    const layer = $('#dkLayer');
    const items = (Store.cfg.docker && Store.cfg.docker.items) || [];
    if (!items.length) {
      layer.hidden = true;
      layer.innerHTML = '';
      layer.style.height = '0px';
      Board.render();
      Docker.sync();
      Res.sync();
      return;
    }
    layer.hidden = false;
    layer.innerHTML = '';
    for (const item of items) layer.appendChild(isResource(item) ? this.resTileNode(item) : this.dockerTileNode(item));
    this.fitDockerLayer();
    Board.render();
    Docker.sync();
    Res.sync();
  },

  /* 绝对定位不撑页面高度：这条摆放区的高度得按最下面那张组件自己拉出来，
     不然把组件拖到区外就永远滚不到、看不见。
     固定排列之后整个摆放区只剩一层空壳（display:contents），画布自己会按最下面那块算高，这里就不插手了。 */
  fitDockerLayer() {
    const layer = $('#dkLayer');
    if (Board.isFree()) {
      layer.style.height = '';
      return;
    }
    let bottom = 0;
    for (const it of (Store.cfg.docker && Store.cfg.docker.items) || []) {
      bottom = Math.max(bottom, (it.y || 0) + (it.h || 0));
    }
    layer.style.height = bottom + 'px';
  },

  // 新组件的落点：最下面那一格的再下面，别一盖上去就挡住已有的
  nextDockerPos() {
    const items = (Store.cfg.docker && Store.cfg.docker.items) || [];
    if (Board.isFree()) {
      // 画布坐标是整页一套的：得连固定模块和分组面板一起看，光看组件自己那一串会盖到时钟脸上去
      let bottom = 0;
      for (const it of items) bottom = Math.max(bottom, (it.y || 0) + (it.h || 0));
      for (const el of $$('#groups .group')) {
        const key = 'group:' + el.dataset.group;
        const b = Board.box(key);
        if (!b) continue;
        bottom = Math.max(bottom, (Number(b.y) || 0) + el.offsetHeight);
      }
      return { x: 0, y: bottom ? bottom + DK_GAP : 0 };
    }
    let bottom = 0;
    for (const it of items) {
      bottom = Math.max(bottom, (it.y || 0) + (it.h || 0));
    }
    return { x: 0, y: bottom ? bottom + DK_GAP : 0 };
  },

  dockerTileNode(item) {
    return this.dkTileShell(item, [this.iconNode(item, 'tile-icon', this.netMode), this.dkTitleNode(item), this.dockerMetaNode(item), this.dockerStatNode()]);
  },

  /* 两种组件共用的外壳：坐标尺寸、名称、编辑模式那颗 ✕、长按拖、右键菜单、没填网址时点一下报状态，
     全都一套。中间那几行数字由调用方各填自己的节点。 */
  dkTileShell(item, kids) {
    const a = document.createElement('a');
    const href = linkHref(item, this.netMode);
    a.className = 'dk-tile' + (href ? '' : ' dk-no-href');
    a.href = href || '#';
    // 和分组卡片一样：点组件是另开一页，不把主页带走
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.dataset.link = item.id;
    // 容器组件挂 data-container 让 Docker 那轮刷数找到它；资源组件挂 data-res，两套轮询互不认领
    if (isResource(item)) {
      a.dataset.res = item.res;
      if (item.vol) a.dataset.vol = item.vol;
    } else {
      a.dataset.container = item.container;
    }
    // 位置与尺寸都走 CSS 变量：窄屏要在「配置的 px」和「屏幕可用宽」之间取小的，写死 style.left 就夹不住
    a.style.setProperty('--dk-x', (item.x || 0) + 'px');
    a.style.setProperty('--dk-y', (item.y || 0) + 'px');
    a.style.setProperty('--dk-tile-w', item.w + 'px');
    a.style.setProperty('--dk-tile-h', item.h + 'px');
    a.title = item.desc ? `${item.title}\n${item.desc}` : item.title;
    a.append(...kids);

    if (Store.editMode) {
      const x = document.createElement('button');
      x.className = 'tile-x';
      x.type = 'button';
      x.title = isResource(item) ? '移除这张组件（只是从主页摘掉，NAS 上的东西一点都不会动）' : '移除这张组件（只从主页摘掉，不动 NAS 上的容器）';
      x.textContent = '✕';
      x.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.removeDockerItem(item);
      });
      a.appendChild(x);
      // 编辑模式只用来排列：点组件别把标签页弹出去，改内容去「设置」里
      a.addEventListener('click', (e) => e.preventDefault());
    }

    this.bindDockerDrag(a, item);
    a.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.holdDrag || Date.now() < this.ctxBlockedBy) return;
      this.openDockerCtxMenu(item, e.clientX, e.clientY);
    });
    if (!href) {
      a.addEventListener('click', (e) => {
        if (Store.editMode) return;
        e.preventDefault();
        // 组件本来就可以不填网址，点击给一句当前状态
        this.toast(this.tileSummary(item), 2600);
      });
    }
    return a;
  },

  dkTitleNode(item) {
    const title = document.createElement('span');
    title.className = 'tile-title';
    title.textContent = item.title;
    return title;
  },

  tileSummary(item) {
    return isResource(item) ? Res.summary(item) : Docker.summary(item.container);
  },

  /* ---------- 资源组件：图标 + 名称 + 几行「用量条 + 数字」，数字每 5 秒换一轮 ---------- */

  resTileNode(item) {
    // 改过图标就用自己那一个（Emoji 或上传的图片），没改过是内置那四枚白色描边 SVG
    const icon = item.icon ? this.iconNode(item, 'tile-icon dk-res-icon', this.netMode) : this.resBuiltInIcon(item);
    return this.dkTileShell(item, [icon, this.dkTitleNode(item), this.resBodyNode(item)]);
  },

  resBuiltInIcon(item) {
    const icon = document.createElement('span');
    icon.className = 'tile-icon dk-res-icon';
    icon.innerHTML = RES_ICON[item.res] || RES_ICON.overview;
    return icon;
  },

  resBodyNode(item) {
    const box = document.createElement('span');
    box.className = 'dk-res';
    this.fillResRows(box, item);
    return box;
  },

  // 一张资源卡要画哪几行：把配置里的行键逐个换成读数，'vols' / 'disks' 会展开成好几行
  // 改过行的小名在这一个出口上盖掉默认名（名称、悬停提示、设置里那一串读数都跟着走）
  resRows(item) {
    const d = Res.data;
    if (!d) return [{ k: RES_NAME[item.res], note: Res.problem() }];
    const keys = resKeysOf(item);
    const labelled = resLabelled(item);
    const rows = [];
    for (const key of keys) rows.push(...resRowOf(key, d, labelled));
    if (!rows.length) rows.push({ k: '', note: '还没勾选要显示哪一行' });
    const named = item.rowNames;
    if (named && typeof named === 'object') {
      for (const r of rows) {
        const alias = r.rk && named[r.rk];
        if (typeof alias === 'string' && alias) r.k = alias;
      }
    }
    return rows;
  },

  /* 一轮刷数只换这几行文字和条的宽度，整张卡不重建：重建会把长按拖拽和悬停都打断。 */
  fillResRows(box, item) {
    box.innerHTML = '';
    const labelled = resLabelled(item);
    for (const r of this.resRows(item)) {
      const pct = Number.isFinite(r.pct) ? r.pct : null;
      const row = document.createElement('span');
      row.className = 'dk-res-row';
      // 卡片窄，卷那一行的挂载点与落到的块设备只写在悬停里
      if (r.tip) row.title = r.tip;
      row.dataset.level = pct === null ? 'flat' : pct >= RES_FULL ? 'full' : pct >= RES_WARN ? 'warn' : 'ok';
      const top = document.createElement('span');
      top.className = 'dk-res-top';
      const k = document.createElement('span');
      k.className = 'dk-res-k';
      k.textContent = r.k || RES_NAME[item.res] || '';
      k.hidden = !labelled;
      const note = document.createElement('span');
      note.className = 'dk-res-note';
      note.textContent = r.note || '';
      top.append(k, note);
      row.appendChild(top);
      if (pct !== null) {
        const num = document.createElement('b');
        num.className = 'dk-res-pct';
        num.textContent = fmtPct(pct);
        top.appendChild(num);
        const bar = document.createElement('span');
        bar.className = 'dk-bar';
        const fill = document.createElement('i');
        // 写内联宽度而不是 --pct：这一格每轮都要变，CSS 变量还得再配一条 transition 规则
        fill.style.width = pct.toFixed(1) + '%';
        bar.appendChild(fill);
        row.appendChild(bar);
      }
      box.appendChild(row);
    }
  },

  // 整张卡该注意的那一档：取各行里最高的那一档用量，没有百分比（只报容量的盘）就是 flat
  resLevel(spec) {
    const pcts = this.resRows(spec).map((r) => r.pct).filter((p) => Number.isFinite(p));
    if (!pcts.length) return 'flat';
    const top = Math.max(...pcts);
    return top >= RES_FULL ? 'full' : top >= RES_WARN ? 'warn' : 'ok';
  },

  // 一行话把这张卡读到的数字讲完，主页上点卡的提示和设置里的行都用它
  resReadout(item) {
    const rows = this.resRows(item);
    const named = resLabelled(item);
    const parts = rows.map((r) => {
      const hasPct = Number.isFinite(r.pct);
      const head = named && r.k ? r.k + ' ' : '';
      // 单指标卡没有名称要认，那句「已用多少 / 共多少」才有地方读；多行卡只报百分比，整句在条上
      const tail = hasPct && !(rows.length > 1) && r.note ? ` · ${r.note}` : '';
      return (head + (hasPct ? fmtPct(r.pct) : r.note || '') + tail).trim();
    });
    return parts.filter(Boolean).join(' · ') || '—';
  },

  paintResTiles() {
    const items = (Store.cfg.docker && Store.cfg.docker.items) || [];
    for (const node of $$('#dkLayer .dk-tile[data-res]')) {
      const item = items.find((l) => l.id === node.dataset.link);
      if (!item) continue;
      const body = node.querySelector('.dk-res');
      if (body) this.fillResRows(body, item);
      node.dataset.rstate = !Res.data ? 'loading' : Res.missing(item) ? 'missing' : 'ok';
      node.dataset.level = this.resLevel(item);
    }
    // 设置那一栏的行只有一串文字，跟主页的卡片共用同一份读数
    for (const node of $$('#dkTileList .dk-row[data-res]')) {
      const item = items.find((l) => l.id === node.dataset.link);
      const cell = node.querySelector('[data-res-text]');
      if (!item || !cell) continue;
      cell.textContent = this.resReadout(item);
      node.dataset.level = this.resLevel(item);
    }
    // 勾选行的小格子只在卷 / 盘的名单真的变了才重铺：每 5 秒拆一次复选框会吃掉刚点下去的那一下
    const sig = resPickSignature();
    if (sig !== this.resPickSig) {
      this.resPickSig = sig;
      for (const node of $$('#dkTileList .dk-row[data-res="custom"]')) {
        const item = items.find((l) => l.id === node.dataset.link);
        const host = node.querySelector('.res-pick');
        if (!item || !host) continue;
        host.replaceWith(this.resPickBox(item));
      }
    }
  },

  /* ---------- 长按拖动组件：和分组卡片同一档长按（420ms），只是落点是自由坐标而不是插入位 ---------- */

  bindDockerDrag(el, item) {
    // 组件不支持系统那套拖拽，指针长按才是唯一的挪位置方式
    el.addEventListener('dragstart', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest('button')) return;
      // 固定排列之后挪这张组件走的是画布那套抓手与手柄，长按这一条只留一个用途：手机上按住了开菜单
      if (Board.isFree() && e.pointerType !== 'touch') return;
      this.clearClickKiller();
      if (this.holdDrag) this.cancelHoldDrag(this.holdDrag);
      const r = el.getBoundingClientRect();
      const st = {
        el,
        item,
        // 窄屏那一档 CSS 把组件改成静态竖排（配置里的坐标夹不进屏宽，见 styles.css 那条）：
        // 这时候没有坐标落点可写，长按只当手机上的「右键」，拖了也不动配置。
        // 画布坐标和摆放区坐标是两套，所以固定排列之后长按也不能再往 --dk-x 上写。
        free: Board.isFree() ? false : getComputedStyle(el).position === 'absolute',
        // 记住手指落在卡片内部的哪一处：拖动中保持这点不动，卡片不会跳一下
        grabX: e.clientX - r.left,
        grabY: e.clientY - r.top,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        active: false,
        moved: false,
        touch: e.pointerType === 'touch',
      };
      st.onMove = (ev) => this.onDockerDragMove(st, ev);
      st.onEnd = () => this.endDockerDrag(st);
      st.timer = setTimeout(() => this.beginDockerDrag(st), this.HOLD_MS);
      window.addEventListener('pointermove', st.onMove);
      window.addEventListener('pointerup', st.onEnd);
      window.addEventListener('pointercancel', st.onEnd);
      this.holdDrag = st;
    });
  },

  beginDockerDrag(st) {
    if (Store.anon) return;
    st.active = true;
    if (!st.free) return;
    st.el.classList.add('dragging');
    document.body.classList.add('holding-drag');
    if (!st.touch) return;
    // 手指按满半秒就算起拖：接下来的页面滚动要让位给拖动（两者走的是同一根手指）
    st.blocker = (ev) => ev.preventDefault();
    window.addEventListener('touchmove', st.blocker, { passive: false });
  },

  onDockerDragMove(st, e) {
    if (!st.active) {
      // 半秒内先动了 = 只是想点击或滚动页面，不算长按
      if (this.holdMoved(st, e)) this.cancelHoldDrag(st);
      return;
    }
    st.moved = st.moved || this.holdMoved(st, e);
    st.x = e.clientX;
    st.y = e.clientY;
    if (!st.free || !st.moved) return;
    // 拖的时候只改这一张的 CSS 变量：整页重画会把指针底下这张换掉，拖动就断了。
    // 每次重新量一遍摆放区，中途滚了页面也跟得上。
    const lr = $('#dkLayer');
    if (!lr) return;
    const box = lr.getBoundingClientRect();
    st.el.style.setProperty('--dk-x', Math.max(0, e.clientX - box.left - st.grabX) + 'px');
    st.el.style.setProperty('--dk-y', Math.max(0, e.clientY - box.top - st.grabY) + 'px');
  },

  endDockerDrag(st) {
    const dragged = st.active;
    // 画布那边此刻正在拖这一张（手指按住抓手拖、动得慢过了 420ms 才起步）：
    // 这一根指针归画布管，别再往松手那一点弹一张菜单出来。窗口上的 pointerup 我们比它先跑，所以 busy 还在。
    if (Board.isFree() && Board.busy) { this.cancelHoldDrag(st); return; }
    this.cancelHoldDrag(st);
    if (!dragged) return;
    st.el.classList.remove('dragging');
    document.body.classList.remove('holding-drag');
    // 两种情况都开这张组件的菜单：窄屏上拖不动（长按＝右键），手指按住不动再松开也算右键、位置算原地没挪
    if (!st.free || (st.touch && !st.moved)) {
      this.ctxBlockedBy = Date.now() + 600;
      this.openDockerCtxMenu(st.item, st.x, st.y);
      this.swallowNextClick();
      return;
    }
    this.commitDockerPos(st.el, st.item);
    this.swallowNextClick();
  },

  /* 落笔：写回的是渲染之后的位置（窄屏上已经被 CSS 夹进屏宽），存的数就永远是不溢出的那一份。
     顺带把这张挪到数组末尾——数组顺序就是叠放顺序，刚拖过的得在顶上，跟松手时看到的画面一致。 */
  commitDockerPos(el, item) {
    // 拖的途中整页重画过（别的设备改了配置）：这张已经从文档里摘掉，量出来全是 0，写回去会让卡片跳到左上角
    const lr = $('#dkLayer');
    if (!lr || !el.isConnected) return;
    const box = lr.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.round(r.left - box.left));
    const y = Math.max(0, Math.round(r.top - box.top));
    const list = Store.cfg.docker.items || [];
    const cur = list.find((l) => l.id === item.id);
    if (!cur) return;
    // 原地长按松手（没挪、本来就在最上层）什么都不用改，别白写一次配置
    if (cur.x === x && cur.y === y && list[list.length - 1].id === item.id) return;
    Store.mutate((c) => {
      const i = c.docker.items.findIndex((l) => l.id === item.id);
      if (i < 0) return;
      const [it] = c.docker.items.splice(i, 1);
      it.x = x;
      it.y = y;
      c.docker.items.push(it);
    });
    this.renderDockerTiles();
    this.renderDockerPane();
  },

  removeDockerItem(item) {
    const ask = isResource(item)
      ? `把「${item.title}」从主页摘掉？\n（只是撤下这张读数卡，NAS 上的文件和设置都不会动）`
      : `把「${item.title}」从主页摘掉？\n（只是撤下组件，NAS 上的容器 ${item.container} 不会被动到）`;
    if (!confirm(ask)) return;
    Store.mutate((c) => {
      c.docker.items = c.docker.items.filter((l) => l.id !== item.id);
    });
    this.renderDockerTiles();
    this.renderDockerPane();
  },

  // 右键给全：打开 / 复制链接 / 启动 / 停止 / 重启 / 编辑 / 移除。挪位置是长按直接拖，长宽在「设置 → 应用矩阵」的滑块上
  openDockerCtxMenu(item, x, y) {
    const menu = $('#ctxMenu');
    menu.innerHTML = '';
    const href = linkHref(item, this.netMode);
    if (href) {
      menu.appendChild(this.ctxItem('↗ 打开 ' + (domainOf(href) || item.title), false, () => window.open(href, '_blank', 'noopener')));
      menu.appendChild(this.ctxItem('⧉ 复制链接', false, async () => this.toast((await copyText(href)) ? '链接已复制' : '复制失败', 2200, true)));
    }
    // 只有查到的那一刻是运行中才给停止 / 重启，反过来才给启动；数据还没回来就全部按着
    if (Store.anon) {
      menu.appendChild(this.ctxItem('🔑 登录后编辑', false, () => this.askLogin()));
    } else if (isResource(item)) {
      // 资源组件没有可操作的对象，只有数字：启停那三项别出现在它身上
      menu.appendChild(this.ctxItem('✎ 编辑', false, () => this.openLinkModal(item, '', 'res')));
      menu.appendChild(this.ctxItem('✕ 移除组件', true, () => this.removeDockerItem(item)));
    } else {
      const info = Docker.get(item.container);
      const running = Boolean(info && info.state === 'running');
      menu.appendChild(this.ctxItem('▶ 启动容器', false, () => this.actContainer(item.container, 'start'), running || !info));
      menu.appendChild(this.ctxItem('■ 停止容器', true, () => this.actContainer(item.container, 'stop'), !running));
      menu.appendChild(this.ctxItem('⟳ 重启容器', false, () => this.actContainer(item.container, 'restart'), !running));
      menu.appendChild(this.ctxItem('✎ 编辑', false, () => this.openLinkModal(item, '', true)));
      menu.appendChild(this.ctxItem('✕ 移除组件', true, () => this.removeDockerItem(item)));
    }
    menu.hidden = false;
    this.ctxTarget = item.id;
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
  },

  /* 换序 / 跨分组移动时用 FLIP 补间，别瞬间跳位 */
  flipped: [],
  flipTimer: 0,
  flipToken: 0,
  flatIds: [],
  navLockId: '',
  navLockTimer: 0,

  captureTiles() {
    if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
    // 上一轮动画还没跑完就重画了：先把它收尾。量到的必须是静止位置，
    // 否则新一轮会从半空再弹一次，打开页面时一串渲染叠在一起就是「图标往上跳」
    this.settleFlip();
    const map = new Map();
    for (const t of $$('#groups .tile')) {
      if (t.getClientRects().length) map.set(t.dataset.link, t.getBoundingClientRect());
    }
    return map.size ? map : null;
  },

  playFlip(prev) {
    if (!prev) return;
    this.settleFlip();
    const moved = [];
    for (const t of $$('#groups .tile')) {
      const was = prev.get(t.dataset.link);
      if (!was) continue;
      const now = t.getBoundingClientRect();
      const dx = was.left - now.left;
      const dy = was.top - now.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      t.style.transition = 'none';
      t.style.transform = `translate(${dx}px, ${dy}px)`;
      moved.push(t);
    }
    if (!moved.length) return;
    this.flipped = moved;
    const token = this.flipToken;
    // 起跑要用 rAF 等浏览器把「旧位置」画出来；标签页被切走时 rAF 不跑，所以另设一个兜底清理
    this.flipTimer = setTimeout(() => {
      if (token === this.flipToken) this.settleFlip();
    }, 500);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (token !== this.flipToken) return;
        for (const t of this.flipped) {
          t.style.transition = 'transform 0.34s var(--ease-out)';
          t.style.transform = '';
        }
      })
    );
  },

  // 把正在跑的 FLIP 立刻收在终点；token 一变，排好的 rAF 也就不再动手
  settleFlip() {
    if (this.flipTimer) clearTimeout(this.flipTimer);
    this.flipTimer = 0;
    this.flipToken += 1;
    for (const t of this.flipped) this.clearFlip(t);
    this.flipped = [];
  },

  clearFlip(node) {
    node.style.removeProperty('transition');
    node.style.removeProperty('transform');
  },

  /* ---------- 左侧分组导航 + 右侧滚动条 ---------- */

  renderSideNav() {
    const nav = $('#sideNav');
    nav.innerHTML = '';
    const groups = Store.cfg.groups;
    if (groups.length < 2) {
      nav.hidden = true;
      return;
    }
    nav.hidden = false;
    for (const g of groups) {
      const b = this.groupBadge(g, 'side-dot');
      if (g.collapsed) b.classList.add('folded');
      b.setAttribute('aria-label', '跳转到分组 ' + g.name);
      b.addEventListener('click', () => this.scrollToGroup(g.id));
      nav.appendChild(b);
    }
    this.scrollSpy();
  },

  scrollToGroup(id) {
    const sec = $$('#groups .group').find((s) => s.dataset.group === id);
    if (!sec) return;
    this.navLockId = id;
    clearTimeout(this.navLockTimer);
    // 平滑滚动途中还会来一串 scroll 事件，短暂锁住高亮，免得跳回上一个分组
    this.navLockTimer = setTimeout(() => {
      this.navLockId = '';
      this.scrollSpy();
    }, 800);
    sec.scrollIntoView({ behavior: this.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    this.scrollSpy(id);
  },

  // 高亮视口里当前那个分组；传入 id 可立刻指定（点击导航点后不用等滚动结束）
  scrollSpy(forceId) {
    const dots = $$('#sideNav .side-dot');
    if (!dots.length) return;
    const secs = $$('#groups .group');
    let cur = forceId || this.navLockId;
    if (!cur) {
      const line = window.innerHeight * 0.4;
      // 整页可以随便摆，数组顺序不再等于从上往下的视觉顺序：
      // 越过那条线的里面取「离线最近」那一个，一头一尾也按视觉位置认，不按数组首尾。
      let nearest = -Infinity;
      let hi = -Infinity;
      let lo = Infinity;
      let topId = null;
      let botId = null;
      for (const s of secs) {
        const top = s.getBoundingClientRect().top;
        if (top <= line && top > nearest) { nearest = top; cur = s.dataset.group; }
        if (top > hi) { hi = top; botId = s.dataset.group; }
        if (top < lo) { lo = top; topId = s.dataset.group; }
      }
      if (!cur && topId) cur = topId;
      if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4 && botId) {
        cur = botId;
      }
    }
    for (const d of dots) {
      const on = d.dataset.group === cur;
      d.classList.toggle('active', on);
      d.setAttribute('aria-current', String(on));
    }
  },

  reducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  },

  railParts() {
    const zone = $('#scrollZone');
    return { zone, rail: zone.querySelector('.scroll-rail'), thumb: $('#scrollThumb') };
  },

  // 页面没超出屏幕时不显示轨道；返回 null 表示当前不可滚动
  railMetrics() {
    const doc = document.documentElement;
    const max = doc.scrollHeight - window.innerHeight;
    if (max <= 4) return null;
    const { rail, thumb } = this.railParts();
    const box = rail.getBoundingClientRect();
    const h = thumb.getBoundingClientRect().height;
    if (box.height <= h + 2) return null;
    return { top: box.top, height: box.height, thumbH: h, max };
  },

  updateScrollRail() {
    const { zone, rail, thumb } = this.railParts();
    const doc = document.documentElement;
    const max = doc.scrollHeight - window.innerHeight;
    if (max <= 4) {
      zone.hidden = true;
      return;
    }
    zone.hidden = false;
    const trackH = rail.getBoundingClientRect().height;
    const h = Math.max(30, Math.round(trackH * Math.min(1, window.innerHeight / doc.scrollHeight)));
    thumb.style.height = h + 'px';
    const t = Math.max(0, Math.min(1, window.scrollY / max)) * (trackH - h);
    thumb.style.transform = `translateY(${Math.round(t)}px)`;
  },

  railScrollTo(clientY, offset) {
    const m = this.railMetrics();
    if (!m) return;
    const t = Math.max(0, Math.min(m.height - m.thumbH, clientY - m.top - offset));
    window.scrollTo(0, Math.round((t / (m.height - m.thumbH)) * m.max));
  },

  bindNavRails() {
    let queued = false;
    const onMove = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        this.scrollSpy();
        this.updateScrollRail();
      });
    };
    window.addEventListener('scroll', onMove, { passive: true });
    window.addEventListener('resize', onMove);
    // 便签/待办面板显隐、壁纸等都会改变页面高度
    if (window.ResizeObserver) new ResizeObserver(() => this.updateScrollRail()).observe($('#app'));

    const { zone, thumb } = this.railParts();
    zone.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.railMetrics()) return;
      e.preventDefault();
      const box = thumb.getBoundingClientRect();
      const offset = e.target === thumb ? e.clientY - box.top : box.height / 2;
      zone.classList.add('dragging');
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {}
      const end = () => {
        zone.classList.remove('dragging');
        zone.removeEventListener('pointermove', move);
        zone.removeEventListener('pointerup', end);
        zone.removeEventListener('pointercancel', end);
      };
      const move = (ev) => this.railScrollTo(ev.clientY, offset);
      zone.addEventListener('pointermove', move);
      zone.addEventListener('pointerup', end);
      zone.addEventListener('pointercancel', end);
      this.railScrollTo(e.clientY, offset);
    });
  },

  /* ---------- 单个图标前后挪位置 ---------- */

  /* 卡片上的 ◀ ▶：组内前后换位；走到分组边界时并入相邻分组，这样任意图标都能换到任意位置 */
  moveLinkStep(linkId, dir) {
    Store.mutate((c) => {
      const gi = c.groups.findIndex((g) => g.links.some((l) => l.id === linkId));
      if (gi < 0) return;
      const g = c.groups[gi];
      const i = g.links.findIndex((l) => l.id === linkId);
      let dest = g;
      if (dir > 0) {
        if (i < g.links.length - 1) {
          [g.links[i], g.links[i + 1]] = [g.links[i + 1], g.links[i]];
          return;
        }
        dest = c.groups[gi + 1];
        if (!dest) return;
        dest.links.unshift(g.links[i]);
      } else {
        if (i > 0) {
          [g.links[i - 1], g.links[i]] = [g.links[i], g.links[i - 1]];
          return;
        }
        dest = c.groups[gi - 1];
        if (!dest) return;
        dest.links.push(g.links[i]);
      }
      g.links.splice(i, 1);
      dest.collapsed = false;
    });
    this.renderGroups();
    const tile = $$('#groups .tile').find((t) => t.dataset.link === linkId);
    if (tile) tile.scrollIntoView({ behavior: this.reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
  },

  /* ---------- 编辑模式：两张卡片互换位置 ---------- */

  /* ◀ ▶ 只能一格一格挪，隔着几个分组要把一个站点挪到显眼位置得点十几次；
     按 ⇄ 选中第一张，再点任意一张卡片就就地互换（跨分组也行，各自占住对方的坑）。 */
  swapPick: null,

  armSwap(linkId) {
    if (this.swapPick === linkId) return this.cancelSwap();
    this.swapPick = linkId;
    this.paintSwap();
    this.toast('已选中，再点另一张卡片即可互换位置（按 Esc 取消）', 4000);
  },

  cancelSwap() {
    if (!this.swapPick) return;
    this.swapPick = null;
    this.paintSwap();
  },

  // 配对状态用 class 标记，重绘后由 tileNode 重新贴上一个
  paintSwap() {
    for (const t of $$('#groups .tile')) t.classList.toggle('swap-pick', t.dataset.link === this.swapPick);
    document.documentElement.dataset.swap = this.swapPick ? 'on' : 'off';
  },

  swapLinks(aId, bId) {
    const find = (id) => {
      for (const g of Store.cfg.groups) {
        const i = g.links.findIndex((l) => l.id === id);
        if (i >= 0) return { g, i };
      }
      return null;
    };
    const a = find(aId);
    const b = find(bId);
    if (!a || !b) return this.cancelSwap();
    const ta = a.g.links[a.i].title;
    const tb = b.g.links[b.i].title;
    const sameGroup = a.g === b.g;
    Store.mutate(() => {
      [a.g.links[a.i], b.g.links[b.i]] = [b.g.links[b.i], a.g.links[a.i]];
    });
    this.swapPick = null;
    this.renderGroups();
    this.paintSwap();
    this.toast(`已互换「${ta}」与「${tb}」${sameGroup ? '' : `（${a.g.name} ↔ ${b.g.name}）`}`, 3200);
  },

  bindSwapPick() {
    // 捕获阶段先拦一道：配对时点卡片是要互换，不是打开编辑弹层
    $('#groups').addEventListener(
      'click',
      (e) => {
        const pick = this.swapPick;
        if (!pick) return;
        const tile = e.target instanceof Element ? e.target.closest('.tile[data-link]') : null;
        const btn = e.target instanceof Element ? e.target.closest('button') : null;
        if (!tile) return this.cancelSwap();
        if (tile.dataset.link === pick) {
          // 还按在 ⇄ 上：交给按钮自己取消
          if (btn?.dataset.swap) return;
          e.preventDefault();
          e.stopPropagation();
          return this.cancelSwap();
        }
        // 别的编辑按钮（◀ ▶ ✕）不算配对，放行让原本的动作生效
        if (btn && !btn.dataset.swap) return this.cancelSwap();
        e.preventDefault();
        e.stopPropagation();
        this.swapLinks(pick, tile.dataset.link);
      },
      true
    );
  },

  tileBtn(text, title, disabled, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    b.disabled = !!disabled;
    b.draggable = false;
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!disabled) onClick();
    });
    return b;
  },

  /* ---------- 卡片右键菜单：打开 / 复制链接 / 编辑 / 移到组首组尾 / 移除 ---------- */

  ctxTarget: null,

  ctxItem(label, danger, onClick, disabled) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('role', 'menuitem');
    if (danger) b.className = 'danger';
    if (disabled) {
      b.disabled = true;
      return b;
    }
    b.addEventListener('click', () => {
      this.closeCtxMenu();
      onClick();
    });
    return b;
  },

  openCtxMenu(link, groupId, x, y) {
    const menu = $('#ctxMenu');
    const mode = this.modeFor(groupId);
    const href = linkHref(link, mode);
    const netLabel = mode === 'lan' ? '内网' : '外网';
    menu.innerHTML = '';
    menu.appendChild(
      this.ctxItem(`↗ 打开${netLabel}链接`, false, () => {
        if (!href) return this.toast(`这条链接没填${netLabel}网址`, 2600, true);
        window.open(href, '_blank', 'noopener');
      })
    );
    menu.appendChild(
      this.ctxItem(`⧉ 复制${netLabel}链接`, false, async () => {
        if (!href) return this.toast(`这条链接没填${netLabel}网址`, 2600, true);
        const ok = await copyText(href);
        this.toast(ok ? `已复制${netLabel}链接` : '复制失败，请手动选择复制', 2600, !ok);
      })
    );
    // 编辑弹层是独立模态，不必先开「设置」：右键直接改这张卡，保存后主页与设置那列一起刷
    if (Store.anon) {
      menu.appendChild(this.ctxItem('🔑 登录后编辑', false, () => this.askLogin()));
    } else {
      menu.appendChild(this.ctxItem('✎ 编辑', false, () => this.openLinkModal(link, groupId)));
      const g = (Store.cfg.groups || []).find((x) => x.id === groupId);
      const links = g ? g.links : [];
      const pos = links.findIndex((l) => l.id === link.id);
      const goTo = (index) => this.moveLink({ kind: 'link', linkId: link.id, groupId }, groupId, index);
      // 组尾要报成「挪之前那一栏的条数」，moveLink 会自己扣掉卡片本身那一格
      menu.appendChild(this.ctxItem('⤒ 移到本组最前', false, () => goTo(0), pos <= 0));
      menu.appendChild(this.ctxItem('⤓ 移到本组最后', false, () => goTo(links.length), pos >= links.length - 1));
      menu.appendChild(this.ctxItem('✕ 移除', true, () => this.removeLink(link, groupId)));
    }
    menu.hidden = false;
    this.ctxTarget = link.id;
    // 先量出菜单尺寸再夹进视口，贴近边缘时往反方向收
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + 'px';
  },

  closeCtxMenu() {
    if (!this.ctxTarget) return;
    this.ctxTarget = null;
    $('#ctxMenu').hidden = true;
  },

  removeLink(link, groupId) {
    if (!confirm(`删除「${link.title}」？`)) return;
    Store.mutate((c) => {
      const g = c.groups.find((x) => x.id === groupId);
      if (g) g.links = g.links.filter((l) => l.id !== link.id);
    });
    this.renderGroups();
  },

  bindCtxMenu() {
    // 右键按下时先关掉旧菜单，再由随后的 contextmenu 重新打开
    window.addEventListener('pointerdown', (e) => {
      if (e.target instanceof Element && e.target.closest('#ctxMenu')) return;
      this.closeCtxMenu();
    });
    window.addEventListener('scroll', () => this.closeCtxMenu(), { passive: true });
    window.addEventListener('resize', () => this.closeCtxMenu());
    window.addEventListener('blur', () => this.closeCtxMenu());
  },

  groupNode(g) {
    const sec = document.createElement('section');
    sec.className = 'group';
    if (g.collapsed) sec.classList.add('folded');
    sec.dataset.group = g.id;
    sec.dataset.size = Store.cfg.appearance.iconSize;

    const head = document.createElement('div');
    head.className = 'group-head';

    // 头上不放折叠三角：点分组名称本身就在折叠/展开（改名称与图标去「设置 → 数据 → 分组概览」）
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'group-name';
    name.textContent = g.name;
    name.title = g.collapsed ? '展开分组' : '折叠分组';
    name.setAttribute('aria-expanded', String(!g.collapsed));
    name.addEventListener('click', () => {
      // 匿名访客允许折叠看一眼，但这只改眼前这份 DOM，不动 NAS 上的配置
      if (Store.anon) {
        const folded = sec.classList.toggle('folded');
        name.title = folded ? '展开分组' : '折叠分组';
        name.setAttribute('aria-expanded', String(!folded));
        return;
      }
      Store.mutate((c) => {
        const t = c.groups.find((x) => x.id === g.id);
        if (t) t.collapsed = !t.collapsed;
      });
      this.renderGroups();
    });

    head.append(name, Object.assign(document.createElement('span'), { className: 'grow' }));

    if (Store.editMode) {
      const actions = document.createElement('div');
      actions.className = 'group-actions';
      actions.append(
        this.miniBtn('↑', '上移分组', () => this.moveGroup(g.id, -1)),
        this.miniBtn('↓', '下移分组', () => this.moveGroup(g.id, 1)),
        this.miniBtn('✕', '删除分组', () => {
          if (!confirm(`删除分组「${g.name}」及其 ${g.links.length} 个链接？`)) return;
          Store.mutate((c) => {
            c.groups = c.groups.filter((x) => x.id !== g.id);
          });
          this.renderGroups();
        }, true)
      );
      head.appendChild(actions);
    }

    const tiles = document.createElement('div');
    tiles.className = 'tiles';
    if (!g.collapsed) {
      for (const link of g.links) tiles.appendChild(this.tileNode(link, g.id));
    }

    sec.append(head, tiles);
    if (Store.editMode) this.makeGroupDroppable(sec, tiles, g.id);
    return sec;
  },

  miniBtn(text, title, onClick, danger, disabled) {
    const b = document.createElement('button');
    b.className = 'icon-btn mini';
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    if (danger && !disabled) b.style.color = '#ff6b6b';
    if (disabled) b.disabled = true;
    else b.addEventListener('click', onClick);
    return b;
  },

  tileNode(link, groupId) {
    const a = document.createElement('a');
    const href = linkHref(link, this.modeFor(groupId));
    a.className = 'tile' + (href ? '' : ' no-href');
    a.href = href || '#';
    // 主页不该被一次点击带走：链接固定新窗口打开
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.dataset.link = link.id;
    a.dataset.group = groupId;
    a.draggable = Store.editMode;
    a.title = link.desc ? `${link.title}\n${link.desc}` : link.title;

    const icon = this.iconNode(link, 'tile-icon', this.modeFor(groupId));
    const title = document.createElement('span');
    title.className = 'tile-title';
    title.textContent = link.title;
    a.appendChild(icon);
    a.appendChild(title);

    // 未登录只拿得到外网地址：只剩内网入口的卡片点了也打不开，直接给登录入口
    if (!href && Store.anon) {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        this.askLogin('这张卡只有内网网址，登录后才能打开', 'safe');
      });
    }

    if (Store.editMode) {
      const pos = this.flatIds.indexOf(link.id);
      const last = this.flatIds.length - 1;
      const move = document.createElement('span');
      move.className = 'tile-move';
      const swap = this.tileBtn('⇄', this.swapPick === link.id ? '取消互换' : '与另一张卡片互换位置', false, () => this.armSwap(link.id));
      swap.dataset.swap = '1';
      move.append(
        this.tileBtn('◀', pos > 0 ? '往前挪一格（在分组开头时并入上一分组末尾）' : '已经排在最前面', pos <= 0, () => this.moveLinkStep(link.id, -1)),
        this.tileBtn('▶', pos < last ? '往后挪一格（在分组末尾时进入下一分组开头）' : '已经排在最后面', pos >= last, () => this.moveLinkStep(link.id, 1)),
        swap
      );
      if (this.swapPick === link.id) a.classList.add('swap-pick');
      a.appendChild(move);

      const x = document.createElement('button');
      x.className = 'tile-x';
      x.type = 'button';
      x.title = '删除';
      x.textContent = '✕';
      x.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.removeLink(link, groupId);
      });
      a.appendChild(x);
      // 编辑模式只用来排列：点卡片别把标签页弹出去，改内容去「设置」里
      a.addEventListener('click', (e) => e.preventDefault());
      a.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'link', linkId: link.id, groupId }));
        e.dataTransfer.effectAllowed = 'move';
        a.classList.add('dragging');
      });
      a.addEventListener('dragend', () => a.classList.remove('dragging'));
      a.addEventListener('drop', (e) => {
        const file = e.dataTransfer?.files?.[0];
        if (!isImageFile(file)) return;
        e.preventDefault();
        e.stopPropagation();
        this.setIconFromUpload(file, link, groupId);
      });
    }
    this.bindHoldDrag(a, link, groupId);
    a.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // 手指长按归长按拖拽那套管（松手时该开菜单它会自己开），别让浏览器补发的那次 contextmenu 抢着开
      if (this.holdDrag || Date.now() < this.ctxBlockedBy) return;
      this.openCtxMenu(link, groupId, e.clientX, e.clientY);
    });
    if (!href) {
      a.addEventListener('click', (e) => {
        if (Store.editMode) return;
        // 匿名时点开的是「只剩内网网址」，上面那条监听已经弹了登录
        if (Store.anon) return;
        e.preventDefault();
        this.toast(`「${link.title}」没填${this.modeFor(groupId) === 'lan' ? '内网' : '外网'}网址`, 2800, true);
      });
    }
    return a;
  },

  /* ---------- Docker 组件共用的小件：状态那一行 + 实时数字（启停在右键菜单里，卡片上不占位置） ---------- */

  // 卡片上只有「运行中」这一句：镜像名摆在设置那两列里，主页的卡上不占位置
  dockerMetaNode(item) {
    const box = document.createElement('span');
    box.className = 'dk-meta';
    const dot = document.createElement('i');
    dot.className = 'stat-dot';
    const st = document.createElement('b');
    st.className = 'dk-state';
    st.dataset.stateText = '';
    st.textContent = Docker.stateText(Docker.get(item.container));
    box.append(dot, st);
    return box;
  },

  dockerStatNode() {
    const box = document.createElement('span');
    box.className = 'tile-stat';
    box.innerHTML =
      '<span class="stat-line"><span class="k">CPU</span><b data-cpu>—</b><span class="k sep">内存</span><b data-mem>—</b></span>' +
      '<span class="stat-line" data-net>↓ — · ↑ —</span>';
    return box;
  },

  // 停止和重启会把服务打断，所以要点两下；启动没有副作用，直接执行
  async actContainer(name, action) {
    const label = { start: '启动', stop: '停止', restart: '重启' }[action];
    if (action !== 'start' && !confirm(`${label}容器「${name}」？\n（停止后主页上的这张卡片会显示为已停止）`)) return;
    this.toast(`正在${label} ${name}…`, 2000);
    try {
      await Api.dockerAction(name, action);
      Docker.refresh(name);
      this.toast(`${name} 已${label}`, 2600);
    } catch (e) {
      this.toast(e.message, 4000, true);
    }
  },

  iconNode(link, cls = 'tile-icon', mode = '') {
    const box = document.createElement('span');
    const letter = (link.title || link.url || link.urlLan || '?').trim().charAt(0).toUpperCase() || '?';
    let waitNode = null;
    let waitTimer = 0;
    const dropWait = () => {
      clearTimeout(waitTimer);
      if (waitNode) {
        waitNode.remove();
        waitNode = null;
      }
    };
    const fallback = () => {
      dropWait();
      box.replaceChildren(document.createTextNode(letter));
      box.className = cls + ' letter';
    };
    if (link.iconKind === 'emoji' && link.icon) {
      box.className = cls;
      box.textContent = link.icon;
      return box;
    }
    // 顺序：手动/上传的那张 → 站点自己的 ico（按当前内外网模式把能连上的那条排前）→ favicon 模板；全落空才首字母
    const srcs = iconSrcs(link, Store.cfg.appearance.iconTemplate, mode);
    if (!srcs.length) {
      fallback();
      return box;
    }
    // 上次级联命中的那条记在 localStorage 里（按内外网分开）：下次开页面先给它最高优先。
    // 它若失效，会和其他候选一起被淘汰，不再像串行那样白等一整轮。
    const cacheKey = link.id ? 'icon:' + link.id + ':' + (mode || 'any') : '';
    const legacyKey = link.id ? 'icon:' + link.id : '';
    if (cacheKey && link.iconKind !== 'image') {
      let hit = '';
      try {
        hit = localStorage.getItem(cacheKey) || localStorage.getItem(legacyKey) || '';
      } catch {}
      if (hit && srcs.includes(hit) && srcs[0] !== hit) {
        srcs.splice(srcs.indexOf(hit), 1);
        srcs.unshift(hit);
      }
    }
    box.className = cls;
    // 内网 ico 连不上时浏览器要等十几秒才报错，这段空窗不能留白：先垫首字母，
    // 真的下到了再把字撤掉；150ms 内就到的图不显示占位，免得缓存图标闪一下字母
    waitNode = document.createElement('span');
    waitNode.className = 'icon-wait';
    waitNode.textContent = letter;
    box.appendChild(waitNode);
    waitTimer = setTimeout(() => {
      if (waitNode) waitNode.classList.add('show');
    }, 150);

    let settled = false;
    const commit = (i, node) => {
      if (settled) return;
      settled = true;
      dropWait();
      node.alt = '';
      node.decoding = 'async';
      box.replaceChildren(node);
      if (cacheKey && link.iconKind !== 'image') {
        try {
          localStorage.setItem(cacheKey, srcs[i]);
          localStorage.removeItem(legacyKey);
        } catch {}
      }
      if (link.iconKind === 'auto' && link.id) this.pinFoundIcon(link.id, srcs[i]);
    };

    // 每一档用独立的 Image 预取：复用同一个 img 换 src 会打断上一档，
    // 断开的请求还可能补一个 error 回来，把下一档也一起跳掉
    const race = (start) => {
      if (start >= srcs.length) {
        fallback();
        return;
      }
      // 后面几档同时开跑，谁先到先用；只有「更高优先级的档还没答话」时才多等 300ms 给它追。
      // 串行版本要等前一档超时/报错才试下一档，打开页面时图标迟迟不出来就卡在这段空窗上。
      const probes = srcs.map(() => null);
      let best = -1;
      let bestNode = null;
      let graceTimer = 0;
      const higherDone = () => {
        for (let i = start; i < best; i++) if (probes[i] && !probes[i].done) return false;
        return true;
      };
      const finish = () => {
        if (settled || best < 0) return;
        clearTimeout(graceTimer);
        for (const p of probes) if (p && p !== bestNode && !p.done) p.src = '';
        commit(best, bestNode);
      };
      const check = () => {
        if (settled || best < 0) return;
        if (best === start || higherDone()) return finish();
        if (graceTimer) return;
        graceTimer = setTimeout(() => {
          graceTimer = 0;
          if (!settled) finish();
        }, 300);
      };
      for (let i = start; i < srcs.length; i++) {
        const p = new Image();
        p.done = false;
        probes[i] = p;
        p.addEventListener('load', () => {
          p.done = true;
          if (settled) return;
          if (best < 0 || i < best) {
            best = i;
            bestNode = p;
          }
          check();
        });
        p.addEventListener('error', () => {
          p.done = true;
          if (settled) return;
          if (i === 0 && cacheKey) {
            try {
              localStorage.removeItem(cacheKey);
              localStorage.removeItem(legacyKey);
            } catch {}
          }
          if (best >= 0) return check();
          if (probes.slice(start).every((x) => x && x.done)) fallback();
        });
      }
      for (let i = start; i < srcs.length; i++) probes[i].src = srcs[i];
    };

    // 手动/上传的那张是用户自己选的，不拿别的候选抢它：先单独等它，只有失败才继续
    if (link.iconKind === 'image' && link.icon && srcs[0] === link.icon) {
      const first = new Image();
      first.addEventListener('load', () => commit(0, first));
      first.addEventListener('error', () => {
        if (cacheKey) {
          try {
            localStorage.removeItem(cacheKey);
          } catch {}
        }
        race(1);
      });
      first.src = srcs[0];
      return box;
    }
    race(0);
    return box;
  },

  /* ---------- 一条链接刚进主页时抓一次图标，抓到了就固定 ----------
     这个动作只在「加入主页」那一下发生：新建应用保存、从「常用站点」点格加进来。
     之后这张卡片每次显示都只看配置里写死的那一份，页面永远不再自动抓取。
     固定 = 把链接改成 icon=/media/… + iconKind=image，那张图存在 NAS 上，
     于是各设备、内网外网、以后站点挂了或换了图标，看到的都还是同一张。
     新建应用出厂默认那一档是 Emoji（🔗），所以这里不能只认「站点图标」档：
     只要他没自己动过图标（manual），不管默认落在哪一档都抓这一次，抓到了就顶掉那个占位。
     抓不到就一声不吭：卡片维持他默认那一档、或级联自己试出来的效果，下次进页面也不再试。
     要重来只有两条路：「编辑应用」里手动点「按顺序抓取图标并存到 NAS」，或改成自己选的图标。 */
  pinIconOnAdd(link) {
    if (!link || !link.id || !link.url || link.manual) return;
    // 刚存下那一份的形状先记下来：抓图是异步的，这期间他若自己改了图标，回来比对不上就不写
    const kind = link.iconKind;
    const icon = link.icon || '';
    Api.fetchIcon(link.url, link.urlLan)
      .then((r) => {
        const fixed = r && r.url;
        if (!fixed) return;
        let hit = false;
        Store.mutate((c) => {
          for (const l of [...(c.groups || []).flatMap((g) => g.links || []), ...(c.docker ? c.docker.items || [] : [])]) {
            if (l.id !== link.id) continue;
            // 只在这一条还是刚存下那个样子时写：万一这期间用户在弹层里手动选了图标，手动那份说话
            if (l.iconKind === kind && (l.icon || '') === icon) {
              l.icon = fixed;
              l.iconKind = 'image';
              hit = true;
            }
            return;
          }
        });
        if (!hit) return;
        this.repaintCardIcon(link.id);
      })
      .catch(() => {});
  },

  /* 浏览器这边已经显示出来了，就别让下次开页面再下载一遍：
     回调服务端按同一个地址存进 NAS，成功后把这张卡改成 /media 固定。
     同一页里同一张卡只试一次；服务端只认这张卡自己的候选地址，不做任意 URL 抓取。 */
  pinFoundIcon(id, url) {
    if (Store.anon) return;
    if (!this._iconSaved) this._iconSaved = new Set();
    const key = id + '|' + url;
    if (this._iconSaved.has(key)) return;
    this._iconSaved.add(key);
    Api.saveIcon(id, url)
      .then((r) => {
        if (!r || !r.url) return;
        let hit = false;
        Store.mutate((c) => {
          for (const l of [...(c.groups || []).flatMap((g) => g.links || []), ...(c.docker ? c.docker.items || [] : [])]) {
            if (l.id !== id) continue;
            if (l.iconKind === 'auto') {
              l.icon = r.url;
              l.iconKind = 'image';
              hit = true;
            }
            return;
          }
        });
        if (hit) this.repaintCardIcon(id);
      })
      .catch(() => {});
  },

  /* 图标固定后只换这一张卡的图，不重画整页。
     整页重建会让所有卡片重新下载一遍图标（偶发失败就落成首字母），
     还会把画布上那串 FLIP 串起来，看着就是图标从下往上跳。 */
  repaintCardIcon(id) {
    const link = [...(Store.cfg.groups || []).flatMap((g) => g.links || []), ...(Store.cfg.docker ? Store.cfg.docker.items || [] : [])].find(
      (l) => l.id === id
    );
    if (!link) return;
    for (const node of $$('#groups .tile, #dkLayer .dk-tile')) {
      if (node.dataset.link !== id) continue;
      const old = node.querySelector('.tile-icon');
      if (!old) continue;
      // 首字母那种多一个 letter 修饰类，其余（容器/资源/引擎）各自带着自己的类
      const cls = [...old.classList].filter((c) => c !== 'letter').join(' ') || 'tile-icon';
      const mode = node.dataset.group ? this.modeFor(node.dataset.group) : this.netMode;
      node.replaceChild(this.iconNode(link, cls, mode), old);
    }
    if (!$('#settingsModal').hidden) {
      this.renderAppList();
      this.renderDockerPane();
    }
  },

  // 引擎图标同理：显示过一次就落盘，之后读 /media
  pinFoundEngineIcon(id, url) {
    if (!this._engineSaved) this._engineSaved = new Set();
    const key = id + '|' + url;
    if (this._engineSaved.has(key)) return;
    this._engineSaved.add(key);
    Api.saveIcon(id, url, 'engine')
      .then((r) => {
        if (!r || !r.url) return;
        Store.mutate((c) => {
          const e = (c.search.engines || []).find((x) => x.id === id);
          if (e && !e.icon) e.icon = r.url;
        });
      })
      .catch(() => {});
  },

  // 分组图标：分组没有网址可猜，所以只有 Emoji / 图片 / 首字母三档
  groupIconNode(g, cls) {
    return this.iconNode(
      {
        title: g.name,
        icon: g.icon || '',
        iconKind: g.icon ? (g.iconKind === 'image' ? 'image' : 'emoji') : 'letter',
      },
      cls
    );
  },

  /* ---------- 左侧导航的分组按钮：图标 + 悬停浮出名称 ---------- */

  groupBadge(g, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.dataset.group = g.id;
    b.appendChild(this.groupIconNode(g, cls + '-icon'));
    const pop = document.createElement('span');
    pop.className = 'icon-pop';
    pop.textContent = g.netMode && !Store.anon ? `${g.name}（固定走${g.netMode === 'lan' ? '内网' : '外网'}网址）` : g.name;
    b.appendChild(pop);
    b.setAttribute('aria-label', '分组 ' + g.name);
    return b;
  },

  /* ---------- drag & drop between groups ---------- */

  makeGroupDroppable(sec, tiles, groupId) {
    sec.addEventListener('dragover', (e) => {
      const data = this.dragPayload(e);
      if (!data) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (data.kind === 'link') this.markInsertion(tiles, e);
    });
    sec.addEventListener('dragleave', (e) => {
      if (!sec.contains(e.relatedTarget)) this.clearMarkers(tiles);
    });
    sec.addEventListener('drop', (e) => {
      const data = this.dragPayload(e);
      if (!data) return;
      e.preventDefault();
      const index = this.insertIndex(tiles, e);
      this.clearMarkers(tiles);
      if (data.kind === 'link') this.moveLink(data, groupId, index);
      else if (data.kind === 'group') this.moveGroupTo(data.groupId, this.groupIndexOf(groupId) + (index > 0 ? 1 : 0));
    });

    const head = sec.querySelector('.group-head');
    if (head) {
      head.setAttribute('draggable', 'true');
      head.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'group', groupId }));
        e.dataTransfer.effectAllowed = 'move';
      });
    }
  },

  dragPayload(e) {
    try {
      const raw = e.dataTransfer.getData('text/plain');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  tileAt(tiles, e) {
    return [...tiles.querySelectorAll('.tile:not(.dragging)')].find((t) => {
      const r = t.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    });
  },

  markInsertion(tiles, e) {
    this.clearMarkers(tiles);
    const target = this.tileAt(tiles, e);
    if (!target) {
      tiles.classList.add('drop-empty');
      return;
    }
    const r = target.getBoundingClientRect();
    target.classList.add(e.clientX > r.left + r.width / 2 ? 'drop-after' : 'drop-before');
  },

  insertIndex(tiles, e) {
    const nodes = [...tiles.querySelectorAll('.tile')];
    const target = this.tileAt(tiles, e);
    if (!target) return nodes.length;
    let i = nodes.indexOf(target);
    const r = target.getBoundingClientRect();
    if (e.clientX > r.left + r.width / 2) i++;
    return i;
  },

  clearMarkers(tiles) {
    tiles.classList.remove('drop-empty');
    for (const t of tiles.querySelectorAll('.drop-before, .drop-after')) t.classList.remove('drop-before', 'drop-after');
  },

  /* ---------- 左键长按拖拽：不用进编辑模式，按住卡片半秒就能就地换位、也能拖到别的分组（手指长按同样有效） ---------- */

  holdDrag: null,
  clickKiller: null,
  ctxBlockedBy: 0,
  HOLD_MS: 420,
  HOLD_SLOP: 9,

  bindHoldDrag(a, link, groupId) {
    a.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target instanceof Element && e.target.closest('button')) return;
      this.clearClickKiller();
      if (this.holdDrag) this.cancelHoldDrag(this.holdDrag);
      const st = {
        el: a,
        link,
        groupId,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        fromIndex: [...a.parentElement.children].indexOf(a),
        active: false,
        moved: false,
        touch: e.pointerType === 'touch',
      };
      st.onMove = (ev) => this.onHoldMove(st, ev);
      st.onEnd = () => this.endHoldDrag(st);
      st.timer = setTimeout(() => this.beginHoldDrag(st), this.HOLD_MS);
      window.addEventListener('pointermove', st.onMove);
      window.addEventListener('pointerup', st.onEnd);
      window.addEventListener('pointercancel', st.onEnd);
      this.holdDrag = st;
    });
  },

  cancelHoldDrag(st) {
    clearTimeout(st.timer);
    clearInterval(st.tick);
    for (const [type, fn] of [['pointermove', st.onMove], ['pointerup', st.onEnd], ['pointercancel', st.onEnd]]) {
      window.removeEventListener(type, fn);
    }
    if (st.blocker) window.removeEventListener('touchmove', st.blocker);
    if (this.holdDrag === st) this.holdDrag = null;
  },

  beginHoldDrag(st) {
    if (Store.anon) return;
    st.active = true;
    st.el.classList.add('dragging');
    document.body.classList.add('holding-drag');
    // 原生拖拽会和手动的指针拖拽抢同一次按下，长按期间先关掉，松手按编辑模式还原
    st.el.draggable = false;
    if (!st.touch) return;
    // 手指按满半秒就已经算起拖了：接下来的滚动条要让位给拖拽（两者走的是同一根手指）
    st.blocker = (ev) => ev.preventDefault();
    window.addEventListener('touchmove', st.blocker, { passive: false });
    // 停在边缘不动时不会再有 move 事件，得按时钟自己往下滚并重排（页面动了，手指底下那栏也换了）
    st.tick = setInterval(() => {
      if (!st.active || !this.holdEdge(st)) return;
      this.holdPlace(st);
    }, 90);
  },

  onHoldMove(st, e) {
    if (!st.active) {
      // 半秒内先动了 = 只是想点击或拖动页面，不算长按
      if (this.holdMoved(st, e)) this.cancelHoldDrag(st);
      return;
    }
    st.moved = st.moved || this.holdMoved(st, e);
    st.x = e.clientX;
    st.y = e.clientY;
    this.holdPlace(st);
    this.holdEdge(st);
  },

  holdMoved(st, e) {
    // 手指按住不动也会抖十几像素，触屏上这点位移不算「其实是想滚页面」；鼠标 9px 就够
    const slop = st.touch ? 15 : this.HOLD_SLOP;
    return Math.abs(e.clientX - st.startX) > slop || Math.abs(e.clientY - st.startY) > slop;
  },

  // 把按住那张卡片摆到指针当前该插入的位置
  holdPlace(st) {
    const tiles = this.tilesAt(st.y);
    if (!tiles) return;
    const others = [...tiles.querySelectorAll('.tile')].filter((n) => n !== st.el);
    const ref = this.holdInsertRef(others, { clientX: st.x, clientY: st.y });
    if (st.el.parentElement !== tiles) tiles.appendChild(st.el);
    if (ref && ref !== st.el) tiles.insertBefore(st.el, ref);
    else if (!ref && st.el !== tiles.lastElementChild) tiles.appendChild(st.el);
  },

  // 指针贴到上下边缘就顺着滚，返回是否还在边缘区里
  holdEdge(st) {
    if (st.y > window.innerHeight - 40) window.scrollBy(0, 18);
    else if (st.y < 40) window.scrollBy(0, -18);
    else return false;
    return true;
  },

  // 取离指针最近的那张卡片，按指针落在它左半边还是右半边决定插到它前面还是后面
  holdInsertRef(nodes, e) {
    let best = null;
    let bestD = Infinity;
    for (const n of nodes) {
      const r = n.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const d = (r.left + r.width / 2 - e.clientX) ** 2 + (r.top + r.height / 2 - e.clientY) ** 2;
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    if (!best) return null;
    const r = best.getBoundingClientRect();
    const after = e.clientY > r.bottom || (e.clientY >= r.top && e.clientX > r.left + r.width / 2);
    return after ? best.nextElementSibling : best;
  },

  // 只按纵轴判分组：从上往下扫，留下顶部还没越过指针的那一栏（折叠的分组没有高度，自然跳过）
  tilesAt(y) {
    let hit = null;
    for (const sec of $$('#groups .group')) {
      const tiles = sec.querySelector('.tiles');
      if (!tiles) continue;
      const r = tiles.getBoundingClientRect();
      if (!r.height || r.top > y) continue;
      hit = tiles;
    }
    return hit;
  },

  endHoldDrag(st) {
    const dragged = st.active;
    // 手指按住不动再松开 = 手机上的「右键」：开那张卡片的菜单，位置算原地没挪
    const longPressMenu = dragged && st.touch && !st.moved;
    this.cancelHoldDrag(st);
    if (!dragged) return;
    st.el.classList.remove('dragging');
    document.body.classList.remove('holding-drag');
    st.el.draggable = Store.editMode;
    if (longPressMenu) {
      this.ctxBlockedBy = Date.now() + 600;
      this.openCtxMenu(st.link, st.groupId, st.x, st.y);
      this.swallowNextClick();
      return;
    }
    const tiles = st.el.parentElement;
    const sec = tiles && tiles.closest('.group');
    const toGroup = sec && sec.dataset.group;
    // 拖的途中整页重画过：这张已经不在任何一栏里了，插入位没得算，只当白拖一次（下面松手的 click 照样吃掉）
    const at = tiles ? [...tiles.children].indexOf(st.el) : -1;
    // moveLink 要的是「拖之前那一栏里的插入位」：同组右移时卡片本身还算在里面，得补回一格
    const index = toGroup === st.groupId && at > st.fromIndex ? at + 1 : at;
    if (toGroup && (toGroup !== st.groupId || at !== st.fromIndex)) {
      this.moveLink({ kind: 'link', linkId: st.link.id, groupId: st.groupId }, toGroup, index);
    }
    this.swallowNextClick();
  },

  // 长按松手那一下也会被浏览器当成点击，吃掉紧随其后的一次 click，别把标签页弹出去
  swallowNextClick() {
    this.clearClickKiller();
    this.clickKiller = (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.clearClickKiller();
    };
    window.addEventListener('click', this.clickKiller, { capture: true });
  },

  clearClickKiller() {
    if (this.clickKiller) window.removeEventListener('click', this.clickKiller, { capture: true });
    this.clickKiller = null;
  },

  groupIndexOf(id) {
    return Store.cfg.groups.findIndex((g) => g.id === id);
  },

  moveLink(data, toGroupId, index) {
    if (!data.linkId || data.groupId === toGroupId) {
      if (data.groupId === toGroupId) {
        Store.mutate((c) => {
          const g = c.groups.find((x) => x.id === toGroupId);
          const from = g.links.findIndex((l) => l.id === data.linkId);
          if (from < 0) return;
          const [item] = g.links.splice(from, 1);
          g.links.splice(Math.min(index > from ? index - 1 : index, g.links.length), 0, item);
        });
        this.renderGroups();
      }
      return;
    }
    Store.mutate((c) => {
      const from = c.groups.find((g) => g.id === data.groupId);
      const to = c.groups.find((g) => g.id === toGroupId);
      if (!from || !to) return;
      const i = from.links.findIndex((l) => l.id === data.linkId);
      if (i < 0) return;
      const [item] = from.links.splice(i, 1);
      to.links.splice(Math.min(index, to.links.length), 0, item);
      if (to.collapsed) to.collapsed = false;
    });
    this.renderGroups();
  },

  moveGroup(id, dir) {
    Store.mutate((c) => {
      const i = c.groups.findIndex((g) => g.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= c.groups.length) return;
      const [g] = c.groups.splice(i, 1);
      c.groups.splice(j, 0, g);
    });
    this.renderGroups();
  },

  moveGroupTo(id, targetIndex) {
    Store.mutate((c) => {
      const i = c.groups.findIndex((g) => g.id === id);
      if (i < 0) return;
      const [g] = c.groups.splice(i, 1);
      c.groups.splice(Math.max(0, Math.min(targetIndex, c.groups.length)), 0, g);
    });
    this.renderGroups();
  },

  /* ---------- search ---------- */

  currentEngine() {
    const s = Store.cfg.search;
    const saved = Prefs.get('engine', '');
    const id = Prefs.get('rememberEngine', true) && s.engines.some((e) => e.id === saved) ? saved : s.default;
    return s.engines.find((e) => e.id === id) || s.engines[0];
  },

  // 引擎一律用站点官方图标（走 appearance.iconTemplate），拿不到时用名称首字母兜底
  engineIcon(eng) {
    const box = document.createElement('span');
    box.className = 'eng-ico';
    const letter = (eng.name || domainOf(eng.url || '') || '?').trim().charAt(0).toUpperCase();
    let waitNode = null;
    let waitTimer = 0;
    const dropWait = () => {
      clearTimeout(waitTimer);
      if (waitNode) {
        waitNode.remove();
        waitNode = null;
      }
    };
    const fallback = () => {
      dropWait();
      box.classList.add('letter');
      box.textContent = letter;
    };
    const domain = domainOf(eng.url || '');
    const src = eng.icon || (domain ? String(Store.cfg.appearance.iconTemplate || '').replace('{domain}', domain) : '');
    if (!src) {
      fallback();
      return box;
    }
    // 模板图要跨公网取，等的时候先垫首字母，不然搜索栏图标会空一拍
    waitNode = document.createElement('span');
    waitNode.className = 'icon-wait';
    waitNode.textContent = letter;
    box.appendChild(waitNode);
    waitTimer = setTimeout(() => {
      if (waitNode) waitNode.classList.add('show');
    }, 150);
    const img = document.createElement('img');
    img.alt = '';
    img.decoding = 'async';
    img.addEventListener('error', fallback);
    img.addEventListener('load', () => {
      dropWait();
      if (!eng.icon && domain) this.pinFoundEngineIcon(eng.id, src);
    });
    img.src = src;
    box.appendChild(img);
    return box;
  },

  renderSearch() {
    const eng = this.currentEngine();
    // 匿名访客没被公开搜索框时服务端连引擎表都不下发，这里把整行收掉就完事
    if (!eng) {
      $('#searchForm').hidden = true;
      return;
    }
    $('#engineName').textContent = eng.name;
    $('#engineIcon').replaceChildren(this.engineIcon(eng));
    $('#engineBtn').title = `当前引擎：${eng.name}，点击切换`;
    const menu = $('#engineMenu');
    menu.innerHTML = '';
    for (const e of Store.cfg.search.engines) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-checked', String(e.id === eng.id));
      b.append(this.engineIcon(e), document.createTextNode(e.name));
      b.addEventListener('click', () => {
        this.pickEngine(e.id);
        this.engineMenu(false);
      });
      li.appendChild(b);
      menu.appendChild(li);
    }
  },

  engineMenu(open) {
    const menu = $('#engineMenu');
    const show = open === undefined ? menu.hidden : open;
    menu.hidden = !show;
    $('#enginePicker').classList.toggle('open', show);
    $('#engineBtn').setAttribute('aria-expanded', String(show));
  },

  pickEngine(id) {
    Prefs.set('engine', id);
    if (!Prefs.get('rememberEngine', true)) {
      Store.mutate((c) => {
        c.search.default = id;
      });
    }
    this.renderSearch();
  },

  bindSearch() {
    $('#searchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('#searchInput');
      const q = input.value.trim();
      if (!q) return;
      if (looksLikeUrl(q)) {
        // 只有普通站点才补 http://；ftp、file、magnet 自带协议，nas:5000 这种主机名要补
        const url = /^(https?|ftp|file):\/\//i.test(q) || /^magnet:/i.test(q) ? q : 'http://' + q;
        window.open(url, '_blank', 'noopener');
      } else {
        window.open(this.currentEngine().url.replace('{query}', encodeURIComponent(q)), '_blank', 'noopener');
      }
      input.value = '';
    });

    $('#engineBtn').addEventListener('click', () => this.engineMenu());
    document.addEventListener('click', (e) => {
      if (e.target instanceof Element && !e.target.closest('#enginePicker')) this.engineMenu(false);
    });
  },

  /* ---------- link modal ---------- */

  linkDraft: null,

  // 第三参数决定这个弹层是哪一路：false「编辑应用」、true「容器组件」、'res'「读数卡（只改名称与图标）」
  openLinkModal(link, groupId, mode = false) {
    if (Store.anon) return this.askLogin('登录后才能编辑应用');
    const dockerMode = mode === true;
    const resMode = mode === 'res';
    const tileMode = dockerMode || resMode;
    let kind = link ? link.iconKind : Prefs.get('defaultIconKind', 'emoji');
    // 读数卡没有网址可猜，站点图标与首字母那两档对它没意义；出厂写的 letter 一律当「用内置图标」
    if (resMode && kind !== 'emoji' && kind !== 'image') kind = 'emoji';
    const group = groupId || (Store.cfg.groups[0] && Store.cfg.groups[0].id);
    // 组件不住在分组里，没有归属可挑，也就不能因为「还没有分组」被拦住
    if (!tileMode && !group) return this.toast('还没有分组，先到「数据」栏新建一个', 3000, true);
    this.linkDraft = {
      id: link ? link.id : uid('l'),
      groupId: tileMode ? '' : group,
      isNew: !link,
      dockerMode,
      resMode,
      title: link ? link.title : '',
      url: resMode ? '' : link ? link.url : '',
      urlLan: resMode ? '' : link ? link.urlLan || '' : '',
      desc: resMode ? '' : link ? link.desc : '',
      icon: link ? link.icon : kind === 'emoji' && !resMode ? '🔗' : '',
      iconKind: kind,
      // 只有真交互才置位；打开弹层那次 setLinkIconKind 只是画界面，不算
      iconManual: false,
      container: dockerMode && link ? link.container || '' : '',
      res: resMode && link ? link.res : '',
      vol: resMode && link ? link.vol || '' : '',
      rows: resMode && link && Array.isArray(link.rows) ? link.rows.slice() : null,
      rowNames: resMode && link && link.rowNames && typeof link.rowNames === 'object' ? { ...link.rowNames } : null,
      w: link && tileMode ? link.w : DK_TILE.defW,
      h: link && tileMode ? link.h : DK_TILE.defH,
      // 叠放序不在表单里改，但得原样带回去：这个弹层保存时是整条重建，漏了 z 就等于每编辑一次就把这张卡压回数组先后那一档
      z: link && tileMode && Number.isFinite(link.z) ? link.z : undefined,
      // 编辑已有组件时坐标原样带回去；新建那张（走「容器一览」那条路）落在最下面一张的下方
      x: link && tileMode ? link.x : this.nextDockerPos().x,
      y: link && tileMode ? link.y : this.nextDockerPos().y,
    };
    $('#linkModalTitle').textContent =
      resMode ? '编辑读数卡' : dockerMode ? (link ? '编辑容器组件' : '新建容器组件') : link ? '编辑应用' : '新建应用';
    $('#lkTitle').value = this.linkDraft.title;
    $('#lkUrl').value = this.linkDraft.url;
    $('#lkUrlLan').value = this.linkDraft.urlLan;
    $('#lkDesc').value = this.linkDraft.desc;
    $('#lkEmoji').value = this.linkDraft.iconKind === 'emoji' ? this.linkDraft.icon : '';
    $('#lkImage').value = this.linkDraft.iconKind === 'image' ? this.linkDraft.icon : '';
    $('#lkDelete').hidden = !link;
    // 读数卡只有「名称 + 图标」两件事可改，网址、备注、归属、绑容器那几行整个撤掉
    $('#lkUrlRow').hidden = resMode;
    $('#lkUrlLanRow').hidden = resMode;
    $('#lkDescRow').hidden = resMode;
    $('#lkResHint').hidden = !resMode;
    this.paintResRowNames();
    for (const v of ['auto', 'letter']) {
      const b = $('#iconKindSeg').querySelector(`button[data-v="${v}"]`);
      if (b) b.hidden = resMode;
    }
    const sel = $('#lkGroup');
    sel.innerHTML = '';
    for (const g of Store.cfg.groups) sel.append(new Option(g.name, g.id, false, g.id === group));
    // 每次打开都重新读一遍容器列表：清掉上一次那列，paintLinkDocker 才会去取新的
    $('#lkDockerList').innerHTML = '';
    this.paintLinkDocker();
    this.setLinkIconKind(this.linkDraft.iconKind);
    this.paintLinkPreview();
    $('#linkModal').hidden = false;
    $('#lkTitle').focus();
  },

  // 容器只写进草稿，点保存才落到配置：中途取消不该在主页上凭空多出一张卡
  paintLinkDocker() {
    const d = this.linkDraft;
    const docker = d.dockerMode;
    // 两类组件（容器卡与读数卡）都不属于任何分组，那行归属下拉留着只会让人以为它还在分组网格里面
    $('#lkGroupRow').hidden = docker || d.resMode;
    $('#lkDockerRow').hidden = !docker;
    $('#lkDockerHint').hidden = !docker;
    if (!docker) return;
    const name = d.container;
    $('#lkDockerName').textContent = name || '未选择';
    $('#lkDockerName').classList.toggle('unset', !name);
    const list = $('#lkDockerList');
    if (list.childElementCount) this.repaintCabinet(list, 'draft');
    else this.fillDockerCabinet(list, 'draft', $('#lkDockerCabinetHint'));
  },

  /* 「编辑读数卡」下面那一列：这张卡现在画了哪几行，就给几行改名输入框。
     只有一行的卡（内存卡、单卷卡）行名本来就不画（名字在卡片标题上），所以那一栏整段不出现。 */
  paintResRowNames() {
    const d = this.linkDraft;
    const box = $('#lkResRows');
    const host = $('#lkResNames');
    host.innerHTML = '';
    const show = d.resMode && resLabelled(d);
    box.hidden = !show;
    if (!show) return;
    for (const key of resRowKeys(d)) {
      const def = resRowDefaultLabel(key);
      const row = document.createElement('label');
      row.className = 'res-name-row';
      const label = document.createElement('span');
      label.textContent = def;
      const input = document.createElement('input');
      input.className = 'field';
      input.maxLength = 60;
      input.placeholder = def;
      input.dataset.rowKey = key;
      input.value = (d.rowNames && d.rowNames[key]) || '';
      row.append(label, input);
      host.appendChild(row);
    }
  },

  setLinkIconKind(kind) {
    this.linkDraft.iconKind = kind;
    for (const b of $$('#iconKindSeg button')) b.classList.toggle('active', b.dataset.v === kind);
    $('#ipEmoji').hidden = kind !== 'emoji';
    $('#ipImage').hidden = kind !== 'image';
    $('#ipAuto').hidden = kind !== 'auto';
    // 抓取入口只在有网址可抓的两档出现；读数卡没有网址，永远不给它
    $('#ipFetch').hidden = (kind !== 'auto' && kind !== 'image') || Boolean(this.linkDraft.resMode);
  },

  paintLinkPreview() {
    const host = $('#lkPreview');
    const url = $('#lkUrl').value.trim() || $('#lkUrlLan').value.trim() || this.linkDraft.url || this.linkDraft.urlLan;
    host.innerHTML = '';
    // 读数卡留空图标 = 主页上那枚内置描边 SVG，预览得跟着画同一个，别退成首字
    const node = this.linkDraft.resMode && !this.linkDraft.icon
      ? this.resBuiltInIcon(this.linkDraft)
      : this.iconNode({ ...this.linkDraft, url, title: this.linkDraft.title || '示例' }, 'tile-icon', this.netMode);
    host.className = node.className;
    const kids = Array.from(node.childNodes);
    host.append(...kids);
    if (!kids.length) host.textContent = node.textContent;
  },

  bindLinkModal() {
    $('#linkForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const d = this.linkDraft;
      const targetGroup = $('#lkGroup').value;
      d.title = $('#lkTitle').value.trim().slice(0, 200);
      d.url = normalizeUrl($('#lkUrl').value);
      d.urlLan = normalizeUrl($('#lkUrlLan').value);
      d.desc = $('#lkDesc').value.trim().slice(0, 200);
      // 读数卡的 Emoji 留空 = 用内置那枚描边 SVG，所以不能像应用卡那样补一个默认链接图标
      if (d.iconKind === 'emoji') d.icon = ($('#lkEmoji').value.trim() || (d.resMode ? '' : '🔗')).slice(0, 4);
      else if (d.iconKind === 'image') d.icon = normalizeUrl($('#lkImage').value);
      // 站点图标 / 首字母两档服务端存盘不留 icon，内存里跟着清一致：
      // 从 Emoji 切过来时那个默认 🔗 若留着，抓图回来比对形状就对不上
      else d.icon = '';
      // 行的小名：这一栏列出来的行按输入框重写（清空 = 回到默认名），没列出来的键原样留着——
      // 例如卷暂时读不到时手写的 vols / vol:x，不该因为这一次保存被顺手删掉
      if (d.resMode && !$('#lkResRows').hidden) {
        const names = { ...(d.rowNames || {}) };
        for (const input of $$('#lkResNames input')) {
          const key = input.dataset.rowKey;
          const v = input.value.trim().slice(0, 60);
          if (v) names[key] = v;
          else delete names[key];
        }
        d.rowNames = names;
      }
      if (!d.title && (d.url || d.urlLan)) d.title = domainOf(d.url || d.urlLan) || d.url || d.urlLan;
      if (!d.title) return this.toast('请填写名称', 2500, true);
      if ($('#lkUrl').value.trim() && !d.url) return this.toast('外网网址协议不安全或格式不对', 3000, true);
      if ($('#lkUrlLan').value.trim() && !d.urlLan) return this.toast('内网网址协议不安全或格式不对', 3000, true);
      if (d.dockerMode && !d.container) return this.toast('请先选择一个容器', 3000, true);
      if (!d.dockerMode && !d.resMode && !d.url && !d.urlLan) return this.toast('请填写网址', 3000, true);
      if (!d.dockerMode && !d.resMode && !Store.cfg.groups.some((g) => g.id === targetGroup)) return this.toast('目标分组已不存在', 2500, true);
      Store.mutate((c) => {
        // 读数卡只认名称与图标：res / vol / rows 与宽高坐标都从草稿原样带回去，不然存一次就把这张卡改回出厂样子
        if (d.resMode) {
          const keep = { id: d.id, title: d.title, url: '', icon: d.icon, iconKind: d.iconKind, desc: '', res: d.res };
          if (d.vol) keep.vol = d.vol;
          if (d.rows && d.rows.length) keep.rows = d.rows;
          if (d.rowNames && Object.keys(d.rowNames).length) keep.rowNames = d.rowNames;
          keep.w = d.w;
          keep.h = d.h;
          if (Number.isFinite(d.z)) keep.z = d.z;
          keep.x = d.x;
          keep.y = d.y;
          const at = c.docker.items.findIndex((l) => l.id === d.id);
          if (at >= 0) c.docker.items[at] = keep;
          else c.docker.items.push(keep);
          return;
        }
        const payload = { id: d.id, title: d.title, url: d.url, icon: d.icon, iconKind: d.iconKind, desc: d.desc };
        // 空的可选字段不写进配置，字段顺序要和服务端规范化保持一致
        if (d.urlLan) payload.urlLan = d.urlLan;
        if (d.container) payload.container = d.container;
        if (d.dockerMode) {
          // 长宽、叠放序与坐标都不在这个表单里改（长宽在「应用矩阵」那行的滑块上、位置在主页长按拖），保存时原样带回去
          payload.w = d.w;
          payload.h = d.h;
          if (Number.isFinite(d.z)) payload.z = d.z;
          payload.x = d.x;
          payload.y = d.y;
          const i = c.docker.items.findIndex((l) => l.id === d.id);
          if (i >= 0) c.docker.items[i] = payload;
          else c.docker.items.push(payload);
          return;
        }
        let placed = false;
        for (const g of c.groups) {
          const i = g.links.findIndex((l) => l.id === d.id);
          if (i < 0) continue;
          // 原地编辑保持排序不动；改了归属就从原分组摘掉，追加到目标分组末尾
          if (g.id === targetGroup) {
            g.links[i] = payload;
            placed = true;
          } else g.links.splice(i, 1);
        }
        if (!placed) {
          const dst = c.groups.find((g) => g.id === targetGroup);
          if (dst) dst.links.push(payload);
        }
      });
      $('#linkModal').hidden = true;
      this.renderGroups();
      this.renderDockerTiles();
      this.renderAppList();
      this.renderDockerPane();
      // 只有「刚加进主页」的这条会去抓图标；编辑已有的卡片不碰，谁手动选过就永远是他那一份
      if (d.isNew) this.pinIconOnAdd({ id: d.id, url: d.url, urlLan: d.urlLan, icon: d.icon, iconKind: d.iconKind, manual: d.iconManual });
    });

    for (const b of $$('#iconKindSeg button')) {
      b.addEventListener('click', () => {
        this.setLinkIconKind(b.dataset.v);
        // 点「站点图标」＝要站点那张，不算手动；点 Emoji / 图片 / 首字母＝他自己定了这一档
        this.linkDraft.iconManual = b.dataset.v !== 'auto';
        this.paintLinkPreview();
      });
    }
    // 让服务端按写死的顺序抓一次：抓回来只把草稿改成固定图标，点保存才进配置
    $('#lkFetch').addEventListener('click', async () => {
      const btn = $('#lkFetch');
      if (btn.disabled) return;
      const url = $('#lkUrl').value.trim();
      const urlLan = $('#lkUrlLan').value.trim();
      if (!url && !urlLan) return this.toast('先填网址，才有站点图标可抓', 2500, true);
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = '抓取中…';
      try {
        const r = await Api.fetchIcon(url, urlLan);
        this.linkDraft.icon = r.url;
        this.linkDraft.iconKind = 'image';
        this.linkDraft.iconManual = true;
        this.setLinkIconKind('image');
        $('#lkImage').value = r.url;
        this.paintLinkPreview();
        this.toast(`已抓到「${r.label}」那一张，保存后生效`, 3600);
      } catch (e) {
        this.toast(e.message, 6000, true);
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
    for (const sel of ['#lkUrl', '#lkUrlLan', '#lkEmoji', '#lkImage', '#lkTitle']) {
      $(sel).addEventListener('input', () => {
        // 往图标框里打了字才算手动；新建时框里那个 🔗 是程序填的，不触发 input
        if ((sel === '#lkEmoji' || sel === '#lkImage') && $(sel).value.trim()) this.linkDraft.iconManual = true;
        this.paintLinkPreview();
      });
    }
    $('#lkFile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) await this.setIconFromUpload(file, this.linkDraft, this.linkDraft.groupId, true);
    });
    $('#iconDrop').addEventListener('dragover', (e) => e.preventDefault());
    $('#iconDrop').addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const file = e.dataTransfer.files[0];
      if (file) await this.setIconFromUpload(file, this.linkDraft, this.linkDraft.groupId, true);
    });
    $('#lkDelete').addEventListener('click', () => {
      const d = this.linkDraft;
      if (!confirm(`删除「${d.title}」？`)) return;
      Store.mutate((c) => {
        if (d.dockerMode || d.resMode) {
          c.docker.items = c.docker.items.filter((l) => l.id !== d.id);
          return;
        }
        const g = c.groups.find((x) => x.id === d.groupId);
        if (g) g.links = g.links.filter((l) => l.id !== d.id);
      });
      $('#linkModal').hidden = true;
      this.renderGroups();
      this.renderDockerTiles();
      this.renderAppList();
      this.renderDockerPane();
    });
  },

  /* ---------- 容器一览：NAS 上的容器整列摊开，点一个就在主页上加一张组件（不再有弹层和下拉） ---------- */

  dockerCabinetData: null,

  // 读一次列表再画；换绑那种「点了要立刻重画选中态」的地方直接用缓存，不重复请求
  fillDockerCabinet(host, mode, hint) {
    Api.dockerContainers()
      .then((r) => this.paintDockerCabinet(host, mode, hint, r))
      .catch((e) => this.paintDockerCabinet(host, mode, hint, { available: false, error: e.message, containers: [] }));
  },

  // 一个容器只能有一张组件：这一列算出某行该标成什么，画和重画都走它，别两处各写一套
  cabinetRowState(name, mode) {
    const items = (Store.cfg && Store.cfg.docker && Store.cfg.docker.items) || [];
    const mine = mode === 'draft' && this.linkDraft ? this.linkDraft.id : '';
    const bound = items.some((l) => l.container === name);
    const blocked = mode === 'draft' && items.some((l) => l.container === name && l.id !== mine);
    const picked = mode === 'draft' && name === (this.linkDraft && this.linkDraft.container);
    return {
      bound,
      blocked,
      picked,
      cls: 'docker-row' + (bound ? ' bound' : '') + (picked ? ' picked' : ''),
      mark: picked ? '当前绑定' : blocked ? '别的组件在用' : bound ? '已在页面上' : mode === 'draft' ? '换绑到这张组件' : '＋ 加到主页',
    };
  },

  paintDockerCabinet(host, mode, hint, r) {
    if (!host) return;
    this.dockerCabinetData = r;
    host.innerHTML = '';
    const list = r.containers || [];
    if (hint) {
      hint.textContent = !r.available
        ? r.error || '连不上 Docker 守护进程'
        : list.length
          ? `这台 NAS 上共 ${list.length} 个容器，点一个${mode === 'draft' ? '绑到当前组件' : '加进主页的应用矩阵'}`
          : '这台 NAS 上一个容器都没有';
    }
    if (!r.available) return;
    for (const c of list) {
      // 已经挂过组件的照样列出来：在这一栏点它是去编辑那张组件，在表单里点它就是别的组件在用，直接按着
      const s = this.cabinetRowState(c.name, mode);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = s.cls;
      b.disabled = s.blocked;
      b.dataset.name = c.name;
      b.dataset.state = c.state;
      const live = Docker.get(c.name);
      b.append(
        Object.assign(document.createElement('i'), { className: 'stat-dot' }),
        Object.assign(document.createElement('span'), { className: 'docker-name', textContent: c.name }),
        Object.assign(document.createElement('span'), { className: 'docker-state', textContent: Docker.stateText(live && live.found ? live : { found: true, state: c.state }) }),
        Object.assign(document.createElement('span'), { className: 'docker-image', textContent: c.image }),
        Object.assign(document.createElement('span'), { className: 'docker-mark', textContent: s.mark })
      );
      b.addEventListener('click', () => this.useCabinetRow(c, mode));
      host.appendChild(b);
    }
  },

  // 点下去该做什么按「此刻」的配置判断：同一行刚加过组件以后就该变成编辑那张组件
  useCabinetRow(c, mode) {
    const s = this.cabinetRowState(c.name, mode);
    if (mode === 'draft') {
      if (s.blocked) return this.toast(`容器 ${c.name} 已经被另一张组件用着了`, 2800, true);
      // 换绑只写草稿，点保存才落配置；卡片上自己改过的名称备注保持原样
      const d = this.linkDraft;
      d.container = c.name;
      if (!d.title && !$('#lkTitle').value.trim()) {
        d.title = c.name;
        $('#lkTitle').value = c.name;
      }
      this.paintLinkDocker();
      this.paintLinkPreview();
      this.toast(`已绑定容器 ${c.name}，点保存生效`, 2600);
      return;
    }
    if (s.bound) {
      const item = (Store.cfg.docker.items || []).find((l) => l.container === c.name);
      if (item) this.openLinkModal(item, '', true);
      return;
    }
    Store.mutate((cfg) => {
      // 字段顺序照服务端规范化的那一套：可选的空键干脆不写，手改 config.json 才看得清
      const pos = this.nextDockerPos();
      cfg.docker.items.push({ id: uid('l'), title: c.name, url: '', icon: '', iconKind: 'letter', desc: '', container: c.name, w: DK_TILE.defW, h: DK_TILE.defH, x: pos.x, y: pos.y });
    });
    this.renderDockerTiles();
    this.renderDockerPane();
    this.toast(`已添加容器组件 ${c.name}`, 2600);
  },

  // 换绑以后只重画选中态，别再发一次请求
  repaintCabinet(host, mode) {
    const list = (this.dockerCabinetData && this.dockerCabinetData.containers) || [];
    for (const row of Array.from(host.children)) {
      const c = list.find((x) => x.name === row.dataset.name);
      if (!c) continue;
      const s = this.cabinetRowState(c.name, mode);
      row.className = s.cls;
      row.disabled = s.blocked;
      const mark = row.querySelector('.docker-mark');
      if (mark) mark.textContent = s.mark;
    }
  },

  /* ---------- NAS 资源一览：总览 / 内存 / 自定义三枚固定条目，再加上服务端读得到的每一个卷，点一个加一张读数卡 ---------- */

  // 一行对应一张卡：kind 是哪一种，vol 只有卷卡才带
  resRowState(kind, vol) {
    // 自定义卡能摆好几张（各勾各的行），固定那三种一种只有一张
    if (kind === 'custom') return { bound: false, cls: 'docker-row', mark: '＋ 加到主页' };
    const items = (Store.cfg && Store.cfg.docker && Store.cfg.docker.items) || [];
    const bound = items.some((l) => l.res === kind && (kind !== 'vol' || l.vol === vol));
    return { bound, cls: 'docker-row' + (bound ? ' bound' : ''), mark: bound ? '已在页面上' : '＋ 加到主页' };
  },

  paintResCabinet(host, hint) {
    if (!host) return;
    const d = Res.data;
    host.innerHTML = '';
    if (hint) {
      hint.textContent = d
        ? `读数卡有四种：整台总览、内存、单个卷，再加一张「自定义读数」——勾哪几行就画哪几行。这里只列服务端读得到的卷（现在 ${d.volumes.length} 个），卷是安装脚本挂进来的，NAS 上加了卷重跑一次脚本这一列就多一行`
        : Res.problem();
    }
    // 一行行铺：固定的那几种在前，卷按服务端给的顺序跟在后面
    const memPct = d && d.memory && d.memory.total > 0 ? (d.memory.used / d.memory.total) * 100 : null;
    const rows = [
      { kind: 'overview', name: RES_NAME.overview, state: fmtPct(memPct), note: d ? `内存 + CPU + 网络 + GPU + ${d.volumes.length} 卷 + ${(d.disks || []).length} 盘` : '' },
      { kind: 'mem', name: RES_NAME.mem, state: fmtPct(memPct), note: d && d.memory ? usageOf(false, d.memory.total, d.memory.used, d.memory.avail).note : '' },
      { kind: 'custom', name: RES_NAME.custom, state: `${RES_CUSTOM_DEFAULT.length} 行`, note: '默认 ' + RES_CUSTOM_DEFAULT.map((k) => resMetricLabel(k)).join(' / ') },
    ];
    for (const v of (d && d.volumes) || []) rows.push({ kind: 'vol', vol: v.id, name: v.name, tip: volTip(v), state: fmtPct(v.pct), note: usageOf(false, v.total, v.used, v.avail, volTail(v)).note });
    for (const r of rows) {
      const s = this.resRowState(r.kind, r.vol);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = s.cls;
      // 固定那三种一种只能有一张：加过的直接按着，别再摆第二张同样的。自定义卡能摆好几张，各勾各的行
      b.disabled = s.bound;
      b.dataset.res = r.kind;
      if (r.tip) b.title = r.tip;
      if (r.vol) b.dataset.vol = r.vol;
      b.dataset.level = this.resLevel(r.kind === 'custom' ? { res: 'custom', rows: RES_CUSTOM_DEFAULT } : { res: r.kind, vol: r.vol });
      b.append(
        Object.assign(document.createElement('span'), { className: 'docker-name', textContent: r.name }),
        Object.assign(document.createElement('span'), { className: 'docker-state', textContent: r.state }),
        Object.assign(document.createElement('span'), { className: 'docker-image', textContent: r.note }),
        Object.assign(document.createElement('span'), { className: 'docker-mark', textContent: s.mark })
      );
      b.addEventListener('click', () => this.useResRow(r.kind, r.vol));
      host.appendChild(b);
    }
  },

  useResRow(kind, vol) {
    const s = this.resRowState(kind, vol);
    if (s.bound) return;
    const v = kind === 'vol' ? Res.volume(vol) : null;
    const title = kind === 'vol' ? (v ? v.name : vol) : RES_NAME[kind];
    const size = RES_DEF[kind] || RES_DEF.mem;
    // 多行的那两种（总览 / 自定义）出厂高度按当前读到的行数算，别让最后几行被裁掉
    const spec = kind === 'custom' ? { res: 'custom', rows: RES_CUSTOM_DEFAULT.slice() } : { res: kind, vol };
    const h = resFitH(this.resRows(spec).length, size.h);
    Store.mutate((cfg) => {
      // 字段顺序照服务端规范化的那一套：可选的空键干脆不写，手改 config.json 才看得清
      const pos = this.nextDockerPos();
      const it = { id: uid('l'), title, url: '', icon: '', iconKind: 'letter', desc: '', res: kind, w: size.w, h, x: pos.x, y: pos.y };
      if (kind === 'vol') it.vol = vol;
      if (kind === 'custom') it.rows = RES_CUSTOM_DEFAULT.slice();
      cfg.docker.items.push(it);
    });
    this.renderDockerTiles();
    this.renderDockerPane();
    this.toast(kind === 'custom' ? '已添加自定义读数卡，在下面勾要显示哪几行' : `已添加 ${title} 读数卡`, 3200);
  },

  // 轮询顺手重铺这一列：行数就几行，整列重画比逐格改数字省事，也不会和点击抢 DOM
  repaintResCabinet() {
    const host = $('#dkResCabinet');
    if (host && host.children.length) this.paintResCabinet(host, $('#dkResCabinetHint'));
  },

  async setIconFromUpload(file, link, groupId, intoDraft) {
    if (!isImageFile(file)) return this.toast('只能上传图片文件', 2500, true);
    try {
      const url = await Api.uploadImage(await fileToDataUrl(file));
      if (intoDraft) {
        this.linkDraft.icon = url;
        this.linkDraft.iconKind = 'image';
        this.linkDraft.iconManual = true;
        this.setLinkIconKind('image');
        $('#lkImage').value = url;
        this.paintLinkPreview();
      } else {
        Store.mutate((c) => {
          const g = c.groups.find((x) => x.id === groupId);
          const l = g?.links.find((x) => x.id === link.id);
          if (l) {
            l.icon = url;
            l.iconKind = 'image';
          }
        });
        this.renderGroups();
      }
      this.toast('图标已上传到 NAS');
    } catch (e) {
      this.toast('上传失败：' + e.message, 4000, true);
    }
  },

  /* ---------- group modal：名称 / 图标 / 固定走内网还是外网 ---------- */

  groupDraft: null,

  groupDraftPayload(d) {
    // 键序跟服务端规范化保持一致：id → name → icon/iconKind → netMode → collapsed → links
    const out = { id: d.id, name: d.name };
    if (d.icon) {
      out.icon = d.icon;
      out.iconKind = d.iconKind === 'image' ? 'image' : 'emoji';
    }
    if (d.netMode) out.netMode = d.netMode;
    return out;
  },

  openGroupModal(group) {
    if (Store.anon) return this.askLogin('登录后才能新建分组');
    const icon = group && group.icon ? group.icon : '';
    const kind = !icon ? 'letter' : group.iconKind === 'image' ? 'image' : 'emoji';
    this.groupDraft = {
      id: group ? group.id : uid('g'),
      name: group ? group.name : '',
      icon,
      iconKind: group ? kind : 'letter',
      netMode: group && (group.netMode === 'lan' || group.netMode === 'wan') ? group.netMode : '',
    };
    $('#groupModalTitle').textContent = group ? '分组设置' : '新建分组';
    $('#gpName').value = this.groupDraft.name;
    $('#gpEmoji').value = this.groupDraft.iconKind === 'emoji' ? this.groupDraft.icon : '';
    $('#gpImage').value = this.groupDraft.iconKind === 'image' ? this.groupDraft.icon : '';
    $('#gpDelete').hidden = !group;
    this.setGroupIconKind(this.groupDraft.iconKind);
    this.setGroupNetMode(this.groupDraft.netMode);
    this.paintGroupPreview();
    $('#groupModal').hidden = false;
    $('#gpName').focus();
  },

  setGroupIconKind(kind) {
    this.groupDraft.iconKind = kind;
    for (const b of $$('#gpIconSeg button')) b.classList.toggle('active', b.dataset.v === kind);
    $('#gpipEmoji').hidden = kind !== 'emoji';
    $('#gpipImage').hidden = kind !== 'image';
  },

  setGroupNetMode(mode) {
    this.groupDraft.netMode = mode;
    for (const b of $$('#gpNetSeg button')) b.classList.toggle('active', b.dataset.v === mode);
    $('#gpNetHint').textContent = mode
      ? `本分组的链接固定用${mode === 'lan' ? '内网' : '外网'}网址打开，右上角的全局开关对它们无效。`
      : '跟随右上角的内网 / 外网开关。';
  },

  paintGroupPreview() {
    const host = $('#gpPreview');
    const d = this.groupDraft;
    host.innerHTML = '';
    // 预览读输入框的实时值：改了名称或图标就该立刻看到
    const icon = d.iconKind === 'emoji' ? $('#gpEmoji').value.trim().slice(0, 4) : d.iconKind === 'image' ? $('#gpImage').value.trim() : '';
    const node = this.groupIconNode({ name: $('#gpName').value.trim() || '示例分组', icon, iconKind: d.iconKind }, 'tile-icon');
    host.className = node.className;
    const kids = Array.from(node.childNodes);
    host.append(...kids);
    if (!kids.length) host.textContent = node.textContent;
  },

  saveGroupDraft() {
    const d = this.groupDraft;
    d.name = $('#gpName').value.trim().slice(0, 60);
    if (d.iconKind === 'emoji') d.icon = ($('#gpEmoji').value.trim() || '📁').slice(0, 4);
    if (d.iconKind === 'image') d.icon = normalizeUrl($('#gpImage').value);
    if (d.iconKind === 'letter') d.icon = '';
    if (!d.name) return this.toast('请填写分组名称', 2500, true);
    if (d.iconKind === 'image' && $('#gpImage').value.trim() && !d.icon) return this.toast('图标地址格式不对', 3000, true);
    const payload = this.groupDraftPayload(d);
    Store.mutate((c) => {
      const i = c.groups.findIndex((x) => x.id === d.id);
      if (i < 0) {
        payload.collapsed = false;
        payload.links = [];
        c.groups.push(payload);
        return;
      }
      const old = c.groups[i];
      Object.assign(payload, { collapsed: old.collapsed, links: old.links });
      c.groups[i] = payload;
    });
    $('#groupModal').hidden = true;
    this.renderGroups();
    if (!$('#settingsModal').hidden) this.syncSettings();
  },

  async setGroupIconFromUpload(file) {
    if (!isImageFile(file)) return this.toast('只能上传图片文件', 2500, true);
    try {
      const url = await Api.uploadImage(await fileToDataUrl(file));
      this.groupDraft.icon = url;
      this.setGroupIconKind('image');
      $('#gpImage').value = url;
      this.paintGroupPreview();
      this.toast('图标已上传到 NAS');
    } catch (e) {
      this.toast('上传失败：' + e.message, 4000, true);
    }
  },

  bindGroupModal() {
    $('#groupForm').addEventListener('submit', (e) => {
      e.preventDefault();
      this.saveGroupDraft();
    });
    for (const b of $$('#gpIconSeg button')) {
      b.addEventListener('click', () => {
        this.setGroupIconKind(b.dataset.v);
        this.paintGroupPreview();
      });
    }
    for (const b of $$('#gpNetSeg button')) b.addEventListener('click', () => this.setGroupNetMode(b.dataset.v));
    for (const sel of ['#gpName', '#gpEmoji', '#gpImage']) {
      $(sel).addEventListener('input', () => this.paintGroupPreview());
    }
    $('#gpFile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) await this.setGroupIconFromUpload(file);
    });
    $('#gpIconDrop').addEventListener('dragover', (e) => e.preventDefault());
    $('#gpIconDrop').addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const file = e.dataTransfer.files[0];
      if (file) await this.setGroupIconFromUpload(file);
    });
    $('#gpDelete').addEventListener('click', () => {
      const d = this.groupDraft;
      const g = Store.cfg.groups.find((x) => x.id === d.id);
      if (!g) return;
      if (!confirm(`删除分组「${g.name}」及其 ${g.links.length} 个链接？`)) return;
      Store.mutate((c) => {
        c.groups = c.groups.filter((x) => x.id !== g.id);
      });
      $('#groupModal').hidden = true;
      this.renderGroups();
      if (!$('#settingsModal').hidden) this.syncSettings();
    });
  },

  /* ---------- topbar / edit mode ---------- */

  bindTopbar() {
    $('#netBtn').addEventListener('click', () => this.setNetMode(this.netMode === 'lan' ? 'wan' : 'lan'));
    $('#settingsBtn').addEventListener('click', () => this.openSettings('look'));
    $('#editModeToggle').addEventListener('change', (e) => {
      Store.editMode = e.target.checked;
      this.renderAll();
      this.toast(Store.editMode ? '编辑模式已开启' : '编辑模式已关闭');
    });
    $('#weatherChip').addEventListener('click', () => this.openSettings('widget'));
    $('#addGroupBtn').addEventListener('click', () => this.openGroupModal(null));
  },

  syncNetMode() {
    for (const b of $$('#netModeSeg button')) b.classList.toggle('active', b.dataset.v === this.netMode);
    const b = $('#netBtn');
    b.hidden = !!Store.anon;
    if (b.hidden) return;
    const lan = this.netMode === 'lan';
    b.innerHTML = lan ? NET_ICON_LAN : NET_ICON_WAN;
    b.title = `当前用${lan ? '内网' : '外网'}网址打开 · 点击切到${lan ? '外网' : '内网'}`;
    b.setAttribute('aria-label', b.title);
    b.dataset.mode = this.netMode;
  },

  setNetMode(mode) {
    if (Store.anon) return this.askLogin('登录后才能切换到内网网址', 'safe');
    const next = mode === 'wan' ? 'wan' : 'lan';
    if (next === this.netMode) return;
    this.netMode = next;
    Prefs.set('netMode', next);
    this.syncNetMode();
    this.renderGroups();
    this.renderDockerTiles();
    this.toast(next === 'lan' ? '现在用内网网址打开' : '现在用外网网址打开');
  },

  // 这条链接该用哪套网址：未登录一律外网；登录后分组固定了就听分组的，否则跟设置里那档
  modeFor(groupId) {
    if (Store.anon) return 'wan';
    return groupMode(Store.cfg.groups.find((g) => g.id === groupId), this.netMode);
  },

  toggleEdit() {
    if (Store.anon) return this.askLogin('登录后才能编辑');
    Store.editMode = !Store.editMode;
    this.renderAll();
    this.toast(Store.editMode ? '编辑模式已开启' : '编辑模式已关闭');
  },

  async logout() {
    try {
      await Api.logout();
    } catch {}
    location.reload();
  },

  bindSaveStateHandlers() {
    document.addEventListener('nav:login-required', () => this.askLogin('登录后才能修改'));
    document.addEventListener('nav:error', (e) => {
      this.setSaveState('保存失败：' + e.detail.message);
      this.toast('保存失败：' + e.detail.message, 4000, true);
    });
    document.addEventListener('nav:unauthorized', () => this.showLogin());
  },

  setSaveState(text) {
    $('#saveState').textContent = text;
  },

  /* ---------- login ---------- */

  // 登录页登录前能拿到的自有内容只有两样：主页那张壁纸 + 自定义页面标题（当 logo 用）
  loginPageCache: null,

  renderLoginPage() {
    const bg = $('#loginBg');
    const veil = $('#loginVeil');
    if (!bg || !veil) return;
    if (this.loginPageCache) this.paintLoginPage(this.loginPageCache);
    Api.loginPage()
      .then((page) => {
        this.loginPageCache = page;
        if (!$('#loginModal').hidden) this.paintLoginPage(page);
      })
      .catch(() => {});
  },

  paintLoginPage(page) {
    const title = String(page.title || '').slice(0, 40);
    if (title) $('#loginTitle').textContent = title;
    if (page.wallpaper) this.paintWallpaper($('#loginBg'), $('#loginVeil'), page.wallpaper);
  },

  showLogin(msg) {
    Docker.stop();
    Res.stop();
    this.closeCtxMenu();
    $('#bootScreen').hidden = true;
    $('#sideNav').hidden = true;
    $('#scrollZone').hidden = true;
    $('#loginModal').hidden = false;
    // 这里是「没配置就进不来」的整页登录，没有返回主页可退；返回按钮只属于匿名浏览时的按需登录
    $('#loginBack').hidden = true;
    this.renderLoginPage();
    $('#loginError').hidden = !msg;
    $('#loginError').textContent = msg || '';
    if (msg) {
      const card = $('#loginForm');
      card.classList.remove('shake');
      void card.offsetWidth;
      card.classList.add('shake');
    }
    setTimeout(() => $('#loginAccount').focus(), 30);
  },

  bindLogin() {
    $('#loginBack').addEventListener('click', () => {
      if (!Store.cfg) {
        location.reload();
        return;
      }
      $('#loginModal').hidden = true;
      this.pendingSettingsTab = '';
      this.syncAuthUi();
    });
    $('#loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#loginSubmit');
      btn.disabled = true;
      try {
        await Api.login($('#loginAccount').value.trim(), $('#loginPassword').value);
        $('#loginBack').hidden = true;
        $('#loginModal').hidden = true;
        $('#loginAccount').value = '';
        $('#loginPassword').value = '';
        await Store.boot();
        await this.startSession();
        // 从设置齿轮或快捷键触发的登录：登录完直接回到刚才想开的那一栏
        const tab = this.pendingSettingsTab;
        this.pendingSettingsTab = '';
        if (tab) this.openSettings(tab);
      } catch (err) {
        // 匿名浏览时的按需登录：密码错了只在卡片里报错，别把整页切去登录态
        if (Store.anon && Store.cfg) {
          const box = $('#loginError');
          box.hidden = false;
          box.textContent = err.message;
          const card = $('#loginForm');
          card.classList.remove('shake');
          void card.offsetWidth;
          card.classList.add('shake');
        } else {
          this.showLogin(err.message);
        }
      } finally {
        btn.disabled = false;
      }
    });
  },

  bindKeys() {
    document.addEventListener('keydown', (e) => {
      const target = e.target;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
      if (e.key === 'Escape') {
        // 弹层可以叠着开（设置 → 应用表单），从最上面那层往下关
        const open = $$('.modal:not([hidden])');
        for (let i = open.length - 1; i >= 0; i--) {
          if (open[i].id === 'loginModal') continue;
          if (open[i].id === 'settingsModal') this.closeSettings(true);
          else open[i].hidden = true;
          break;
        }
        this.engineMenu(false);
        this.closeCtxMenu();
        this.cancelSwap();
        $('#cityResults').hidden = true;
        return;
      }
      if (typing || $$('.modal:not([hidden])').length) return;
      if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        $('#searchInput').focus();
      } else if (e.key.toLowerCase() === 'e') {
        e.preventDefault();
        if (Store.anon) return this.askLogin('登录后才能编辑');
        this.toggleEdit();
      } else if (e.key === ',') {
        e.preventDefault();
        if (Store.anon) return this.askLogin('登录后才能修改设置', 'look');
        this.openSettings('look');
      }
    });
  },

  /* ---------- 拖到主页空白处什么都不做 ---------- */

  // 拖图片换壁纸已经撤掉了，但浏览器对落在空白处的文件有自己的默认处理：直接把整页换成那张图。这里只把这个默认吞掉
  bindFileDropGuard() {
    const swallow = (e) => {
      if (Array.from(e.dataTransfer?.types || []).includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', swallow);
    window.addEventListener('drop', swallow);
  },

  /* ---------- settings ---------- */

  openSettings(tab = 'look') {
    if (Store.anon) return this.askLogin('登录后才能修改设置', tab);
    const m = $('#settingsModal');
    // 已经开着就别再起一次草稿：那会把「取消」能退回的基线挪到当下
    if (!m.hidden) {
      this.switchTab(tab);
      return;
    }
    Store.beginDraft();
    this.syncSettings();
    this.switchTab(tab);
    m.hidden = false;
  },

  // 设置页里的改动都留在草稿里，只有这里（保存 / 关窗 / Esc）才写进 NAS
  async closeSettings(commit = true) {
    const m = $('#settingsModal');
    if (m.hidden) return;
    if (!Store.draft) {
      m.hidden = true;
      return;
    }
    const changed = Store.drafted;
    if (!commit) {
      Store.cancelDraft();
      if (changed) {
        this.renderAll();
        this.syncSettings();
        this.toast('已撤销这次在设置里做的改动', 2600);
      }
      m.hidden = true;
      return;
    }
    if (!changed) {
      Store.cancelDraft();
      m.hidden = true;
      return;
    }
    const saveBtn = $('#settingsSave');
    if (saveBtn) saveBtn.disabled = true;
    const ok = await Store.commitDraft();
    if (saveBtn) saveBtn.disabled = false;
    if (!ok) {
      this.toast('保存失败：' + (Store.lastError || '未知错误'), 5200, true);
      return;
    }
    m.hidden = true;
    this.toast('设置已保存', 2000);
  },

  switchTab(tab) {
    for (const b of $$('.tab')) b.classList.toggle('active', b.dataset.tab === tab);
    for (const body of $$('.tab-body')) body.hidden = body.dataset.body !== tab;
    // 改密码走独立接口、立即生效，跟底部这条「草稿保存」不是一回事，切过去时先收起来
    const foot = $('#settingsFoot');
    if (foot) foot.hidden = tab === 'safe';
    // 应用与容器一览只在打开那一栏时重建：主页有上百个应用，别的栏里没必要跟着重排
    if (tab === 'apps') this.renderAppList();
    if (tab === 'docker') this.renderDockerPane();
    if (tab === 'sites') this.paintSiteCatalog();
  },

  /* ---------- 编辑应用：全站网址应用一览，新建 / 改归属 / 删除都从这里进同一个表单 ---------- */

  renderAppList() {
    const ul = $('#appList');
    if (!ul) return;
    ul.innerHTML = '';
    if (!Store.cfg.groups.length) {
      const empty = document.createElement('li');
      empty.className = 'app-head';
      empty.textContent = '还没有分组，也还没有网址应用：先到「数据」栏「＋ 新建分组」建一组，再点上面「＋ 新建应用」加链接。';
      ul.appendChild(empty);
      return;
    }
    // 空的分组也列出来：首启是「先建组、再加应用」，看不到刚建的那组会以为没生效
    for (const g of Store.cfg.groups) {
      const links = g.links || [];
      const head = document.createElement('li');
      head.className = 'app-head';
      const pin = g.netMode === 'lan' ? '固定内网' : g.netMode === 'wan' ? '固定外网' : '';
      head.textContent = `${g.name}｜${links.length} 个${pin ? ' · ' + pin : ''}`;
      ul.appendChild(head);
      for (const link of links) {
        const li = document.createElement('li');
        li.className = 'app-row';
        const name = document.createElement('strong');
        name.textContent = link.title;
        const meta = document.createElement('span');
        meta.className = 'grow';
        meta.textContent = link.url || link.urlLan || '没有网址';
        const acts = document.createElement('div');
        acts.className = 'btn-row';
        acts.append(
          this.miniBtn('✎', '编辑：名称 / 网址 / 图标 / 所属分组', () => this.openLinkModal(link, g.id)),
          this.miniBtn('✕', '删除', () => {
            this.removeLink(link, g.id);
            this.renderAppList();
          })
        );
        li.append(name, meta, acts);
        ul.appendChild(li);
      }
    }
  },

  /* ---------- 「应用矩阵」那一栏：容器一览 + 每张组件的长宽（摆放位置在主页上长按拖） ---------- */

  renderDockerPane() {
    const ul = $('#dkTileList');
    if (!ul) return;
    ul.innerHTML = '';
    // 「加组件」的入口是这两列一览：容器一列、NAS 资源一列，一张组件都还没有时也得画出来
    this.fillDockerCabinet($('#dkCabinet'), 'create', $('#dkCabinetHint'));
    this.paintResCabinet($('#dkResCabinet'), $('#dkResCabinetHint'));
    Res.ensure();
    const items = Store.cfg.docker.items || [];
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'app-head';
      li.textContent = '还没有组件：点上面「容器一览」里的容器加一张状态卡，点「NAS 资源」里的条目加一张读数卡。';
      ul.appendChild(li);
      Docker.paintAll();
      this.paintResTiles();
      return;
    }
    for (const link of items) ul.appendChild(isResource(link) ? this.resRowLi(link) : this.containerRowLi(link));
    Docker.paintAll();
    this.paintResTiles();
  },

  containerRowLi(link) {
    const tag = (attr, text) => {
      const el = document.createElement('span');
      if (attr) el.setAttribute(attr, '');
      el.textContent = text;
      return el;
    };
    const li = document.createElement('li');
    li.className = 'app-row dk-row';
    // 挂上 data-container / data-cpu / data-mem / data-net，Docker 的轮询就会顺手把这一行也刷了
    li.dataset.container = link.container;
    li.dataset.link = link.id;
    const info = Docker.get(link.container);
    const dot = document.createElement('i');
    dot.className = 'stat-dot';
    const name = document.createElement('strong');
    name.textContent = link.title;
    const meta = document.createElement('span');
    meta.className = 'grow';
    meta.append(
      tag(null, `容器 ${link.container}｜`),
      tag('data-state-text', Docker.stateText(info)),
      tag(null, ' · CPU '),
      tag('data-cpu', Docker.value(info, 'cpu')),
      tag(null, ' · 内存 '),
      tag('data-mem', Docker.value(info, 'mem')),
      tag(null, ' · '),
      tag('data-net', Docker.value(info, 'net'))
    );
    const acts = document.createElement('div');
    acts.className = 'btn-row';
    acts.append(
      this.miniBtn('✎', '编辑：名称 / 图标 / 附带网址 / 绑定的容器', () => this.openLinkModal(link, '', true)),
      this.miniBtn('✕', '移除这张组件（只删主页上的卡片，不动 NAS 上的容器）', () => this.removeDockerItem(link))
    );
    li.append(dot, name, meta, acts, this.dkSizeRow(link));
    return li;
  },

  // 读数卡的行：名称 + 一串读数 + 改名改图标 + 移除 + 长宽滑块
  resRowLi(link) {
    const li = document.createElement('li');
    li.className = 'app-row dk-row';
    li.dataset.res = link.res;
    li.dataset.link = link.id;
    const dot = document.createElement('i');
    dot.className = 'stat-dot';
    const name = document.createElement('strong');
    name.textContent = link.title;
    const meta = document.createElement('span');
    meta.className = 'grow';
    const lead = document.createElement('span');
    lead.textContent = `资源 ${RES_NAME[link.res]}｜`;
    const text = document.createElement('span');
    text.dataset.resText = '';
    text.textContent = this.resReadout(link);
    meta.append(lead, text);
    const acts = document.createElement('div');
    acts.className = 'btn-row';
    acts.append(
      this.miniBtn('✎', '编辑：名称 / 图标 / 每一行的小名', () => this.openLinkModal(link, '', 'res')),
      this.miniBtn('✕', '移除这张读数卡（只是从主页摘掉，NAS 上的东西一点都不会动）', () => this.removeDockerItem(link))
    );
    li.append(dot, name, meta, acts);
    // 自定义卡多一排勾选：主页那张卡上只留数字，勾哪儿在这儿
    if (link.res === 'custom') li.append(this.resPickBox(link));
    li.append(this.dkSizeRow(link));
    return li;
  },

  // 自定义读数卡勾哪几行：一行一个格子，卷和盘按服务端读到的名单列出来
  resPickBox(link) {
    const box = document.createElement('div');
    box.className = 'res-pick';
    const d = Res.data;
    if (!d) {
      const tip = document.createElement('span');
      tip.className = 'res-pick-tip';
      tip.textContent = Res.problem();
      box.appendChild(tip);
      return box;
    }
    const opts = RES_METRICS.map((m) => ({ key: m.key, label: m.label }));
    for (const v of d.volumes || []) opts.push({ key: 'vol:' + v.id, label: '只这一卷 · ' + v.name });
    for (const x of d.disks || []) opts.push({ key: 'disk:' + x.name, label: '只这一块 · ' + (x.model || x.name) });
    const has = new Set(Array.isArray(link.rows) ? link.rows : []);
    const one = (p) => [...has].some((k) => k.startsWith(p));
    const anyVolOne = one('vol:');
    const anyDiskOne = one('disk:');
    for (const o of opts) {
      const label = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = has.has(o.key);
      // 「全部卷」和「只这一卷」是同一批行的两种写法，同时勾会把那一卷画两遍
      const clashing =
        o.key === 'vols' ? anyVolOne
        : o.key === 'disks' ? anyDiskOne
        : o.key.startsWith('vol:') ? has.has('vols')
        : o.key.startsWith('disk:') ? has.has('disks')
        : false;
      cb.disabled = clashing && !cb.checked;
      label.className = 'res-pick-item' + (cb.checked ? ' on' : '') + (cb.disabled ? ' off' : '');
      if (cb.disabled) {
        label.title = o.key === 'vols' || o.key === 'disks' ? '已经单独勾了其中几行，先撤掉一个再勾这一档' : '这一行已经在「全部卷 / 全部硬盘」里了';
      }
      const text = document.createElement('span');
      text.textContent = o.label;
      cb.addEventListener('change', () => this.setResRowKey(link.id, o.key, cb.checked));
      label.append(cb, text);
      box.appendChild(label);
    }
    if (!has.size) {
      const tip = document.createElement('span');
      tip.className = 'res-pick-tip';
      tip.textContent = '一行都没勾：卡上会写着这句提示。';
      box.appendChild(tip);
    }
    return box;
  },

  // 勾一行 / 撤一行：显示顺序就是勾选的先后，最后勾的那个画在最下面
  setResRowKey(itemId, key, on) {
    Store.mutate((cfg) => {
      const it = (cfg.docker.items || []).find((x) => x.id === itemId);
      if (!it || it.res !== 'custom') return;
      const rows = (Array.isArray(it.rows) ? it.rows : []).filter((k) => k !== key);
      if (on) rows.push(key);
      it.rows = rows;
      // 行数变了别把新勾的那行裁掉：只在装不下时加高，要缩回去用「高」那个滑块
      // 高的是画出来的行数（'vols' / 'disks' 一档会展开成好几行），不是勾了几个键，否则勾「全部卷」必然矮一截
      it.h = resFitH(this.resRows(it).length, it.h);
    });
    this.renderDockerTiles();
    this.renderDockerPane();
  },

  // 一张组件的长宽：滑块一边拖一边重画那张卡，改完就地存配置。位置不在这里调，去主页长按拖
  dkSizeRow(link) {
    const box = document.createElement('span');
    box.className = 'size-set';
    const mk = (label, key, min, max) => {
      const wrap = document.createElement('label');
      const t = document.createElement('span');
      t.textContent = label;
      const r = document.createElement('input');
      r.type = 'range';
      r.min = String(min);
      r.max = String(max);
      r.step = '1';
      r.value = String(link[key]);
      r.title = `这张组件的${label}`;
      const v = document.createElement('b');
      v.textContent = link[key] + 'px';
      r.addEventListener('input', () => {
        const px = Number(r.value);
        v.textContent = px + 'px';
        Store.mutate((c) => {
          const it = c.docker.items.find((x) => x.id === link.id);
          if (it) it[key] = px;
        });
        this.resizeDockerTile(link.id);
      });
      wrap.append(t, r, v);
      return wrap;
    };
    box.append(mk('宽', 'w', DK_TILE.minW, DK_TILE.maxW), mk('高', 'h', DK_TILE.minH, DK_TILE.maxH));
    return box;
  },

  // 拖滑块时只改那一张组件的尺寸，别把上百个应用的分组网格重排一遍
  resizeDockerTile(itemId) {
    const it = (Store.cfg.docker.items || []).find((x) => x.id === itemId);
    const node = $('#dkLayer .dk-tile[data-link="' + CSS.escape(itemId) + '"]');
    if (!it || !node) return;
    node.style.setProperty('--dk-tile-w', it.w + 'px');
    node.style.setProperty('--dk-tile-h', it.h + 'px');
    // 摆放下缘可能跟着变了：这条摆放区的高度是自己算的，不重算会把下面那截留空或截掉
    this.fitDockerLayer();
    // 固定排列之后这一张的尺寸写在画布那套 --w / --h 上，得让画布跟着重算一次
    Board.render();
  },

  /* ---------- 设置「主页排列」这一栏：每一块固定之后的精确宽高 ----------
     位置不在这里调（去主页按住抓手拖），这一栏只补「差几个像素」的那一手。
     容器组件与读数卡的宽高滑块在「应用矩阵」那一栏，同一张卡不列两次。 */

  renderLayoutPane() {
    const ul = $('#layoutList');
    if (!ul) return;
    $('#layoutResetBtn').disabled = !Board.isFree();
    ul.innerHTML = '';
    const keys = Board.paneKeys();
    if (!keys.length) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.textContent = Board.isFree()
        ? '现在只有容器组件带着坐标，它们的宽高滑块在「应用矩阵」那一栏。'
        : '还没固定过排列：开着编辑模式在主页上拖任意一块，这里就会列出每一块。';
      ul.appendChild(li);
      return;
    }
    for (const { key, spec, name } of keys) {
      const cur = Board.current(key);
      const li = document.createElement('li');
      li.className = 'app-row dk-row';
      const strong = document.createElement('strong');
      strong.textContent = name;
      const grow = document.createElement('span');
      grow.className = 'grow';
      grow.textContent = `位置 ${cur.x}, ${cur.y}${cur.hasH ? '' : ' · 高随内容'}`;
      const mk = (label, axis, min, max) => {
        const wrap = document.createElement('label');
        const t = document.createElement('span');
        t.textContent = label;
        const r = document.createElement('input');
        r.type = 'range';
        r.min = String(min);
        r.max = String(max);
        r.step = '1';
        r.value = String(Math.min(max, Math.max(min, cur[axis])));
        r.title = `这一块的${label}`;
        const v = document.createElement('b');
        v.textContent = r.value + 'px';
        r.addEventListener('input', () => {
          const px = Number(r.value);
          v.textContent = px + 'px';
          Store.mutate((c) => {
            c.layout = c.layout || { grid: Board.grid(), modules: {} };
            c.layout.modules = c.layout.modules || {};
            c.layout.modules[key] = Object.assign({}, c.layout.modules[key], { [axis]: px });
          });
          Board.render();
        });
        wrap.append(t, r, v);
        return wrap;
      };
      const box = document.createElement('span');
      box.className = 'size-set';
      box.append(mk('宽', 'w', spec.min[0], spec.max[0]), mk('高', 'h', spec.min[1], spec.max[1]));
      li.append(strong, grow, box);
      ul.appendChild(li);
    }
  },

  /* ---------- 常用站点目录：点一格就往那一类的分组里加一条，同名分组没有就顺手建 ---------- */

  // 末尾斜杠不算差别：手打的 https://github.com 和目录里那条 https://github.com/ 是同一个站
  siteKey(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  },

  // 只看配置里有没有：这份目录自己永远不落盘，页面上有才算「已加」
  siteAdded(url) {
    const k = this.siteKey(url);
    if (!k) return false;
    return (Store.cfg.groups || []).some((g) => (g.links || []).some((l) => this.siteKey(l.url) === k));
  },

  addSite(cat, url) {
    if (Store.anon) return this.askLogin('登录后才能把站点加到主页');
    const s = SITE_CATALOG.find((x) => x.cat === cat && this.siteKey(x.url) === this.siteKey(url));
    if (!s || this.siteAdded(s.url)) return;
    const link = { id: uid('l'), title: s.name, url: s.url, icon: '', iconKind: 'auto', desc: '' };
    Store.mutate((c) => {
      const g = c.groups.find((x) => x.name === s.cat);
      if (g) (g.links || (g.links = [])).push(link);
      else c.groups.push({ id: uid('g'), name: s.cat, collapsed: false, links: [link] });
    });
    this.renderGroups();
    this.paintSiteCatalog();
    this.toast(`已把 ${s.name} 加到「${s.cat}」`);
    // 这一格是「加入主页」，所以抓这一次：抓到就固定成 NAS 上那张，以后不再动
    this.pinIconOnAdd(link);
  },

  addSiteCat(cat) {
    if (Store.anon) return this.askLogin('登录后才能把站点加到主页');
    const missing = SITE_CATALOG.filter((s) => s.cat === cat && !this.siteAdded(s.url));
    if (!missing.length) return this.toast(`「${cat}」这一类都已经在页面上了`, 2200);
    const links = missing.map((s) => ({ id: uid('l'), title: s.name, url: s.url, icon: '', iconKind: 'auto', desc: '' }));
    Store.mutate((c) => {
      let g = c.groups.find((x) => x.name === cat);
      if (!g) {
        g = { id: uid('g'), name: cat, collapsed: false, links: [] };
        c.groups.push(g);
      }
      if (!g.links) g.links = [];
      for (const l of links) g.links.push(l);
    });
    this.renderGroups();
    this.paintSiteCatalog();
    this.toast(`已把「${cat}」这一类加进主页`);
    for (const l of links) this.pinIconOnAdd(l);
  },

  // 只在切到这一栏时铺：41 格不必跟着别的栏重排
  paintSiteCatalog() {
    const host = $('#siteCatalog');
    if (!host) return;
    host.innerHTML = '';
    for (const cat of SITE_CATEGORIES) {
      const list = SITE_CATALOG.filter((s) => s.cat === cat);
      const wrap = document.createElement('div');
      wrap.className = 'site-cat';

      const head = document.createElement('div');
      head.className = 'site-head';
      const h = document.createElement('h3');
      h.className = 'sub';
      h.textContent = cat;
      const all = document.createElement('button');
      all.type = 'button';
      all.className = 'btn ghost';
      all.disabled = list.every((s) => this.siteAdded(s.url));
      all.textContent = all.disabled ? '这一类已加齐' : '这一类全加';
      all.addEventListener('click', () => this.addSiteCat(cat));
      head.append(h, all);

      const grid = document.createElement('div');
      grid.className = 'site-list';
      for (const s of list) {
        const added = this.siteAdded(s.url);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'site-chip' + (added ? ' added' : '');
        // 加过的按下去没反应，也不再重复加：要改它去「编辑应用」那栏
        b.disabled = added;
        b.title = added ? `${s.url}｜已经在主页上，改名称图标去「编辑应用」那栏` : s.url;
        b.append(
          Object.assign(document.createElement('span'), { className: 'site-name', textContent: s.name }),
          Object.assign(document.createElement('span'), { className: 'site-plus', textContent: added ? '✓' : '＋' })
        );
        b.addEventListener('click', () => this.addSite(cat, s.url));
        grid.appendChild(b);
      }
      wrap.append(head, grid);
      host.appendChild(wrap);
    }
  },

  syncSettings() {
    const cfg = Store.cfg;
    const ap = cfg.appearance;

    $('#setTitle').value = ap.title;
    for (const b of $$('#themeSeg button')) b.classList.toggle('active', b.dataset.v === ap.theme);
    for (const b of $$('#iconSizeSeg button')) b.classList.toggle('active', b.dataset.v === ap.iconSize);
    for (const b of $$('#tileLayoutSeg button')) b.classList.toggle('active', b.dataset.v === ap.tileLayout);
    $('#accentInput').value = /^#[0-9a-f]{6}$/i.test(ap.accent) ? ap.accent : '#7c8cff';

    for (const b of $$('#wpSeg button')) b.classList.toggle('active', b.dataset.v === ap.wallpaper.kind);
    for (const b of $$('#wpFitSeg button')) b.classList.toggle('active', b.dataset.v === (ap.wallpaper.fit || 'cover'));
    $('#wpGradient').hidden = ap.wallpaper.kind !== 'gradient';
    $('#wpUrl').hidden = ap.wallpaper.kind !== 'url';
    $('#wpUpload').hidden = ap.wallpaper.kind !== 'upload';
    $('#wpBing').hidden = ap.wallpaper.kind !== 'bing';
    $('#wpUrlInput').value = ap.wallpaper.kind === 'url' ? ap.wallpaper.value : '';
    $('#wpUploadState').textContent = ap.wallpaper.kind === 'upload' ? `当前：${ap.wallpaper.value}` : '';
    $('#blurRange').value = ap.wallpaper.blur;
    $('#dimRange').value = Math.round(ap.wallpaper.dim * 100);
    $('#blurVal').textContent = ap.wallpaper.blur;
    $('#dimVal').textContent = Math.round(ap.wallpaper.dim * 100);
    $('#fontRange').value = ap.fontSize;
    $('#fontVal').textContent = ap.fontSize;
    $('#gapRange').value = ap.rowGap;
    $('#gapVal').textContent = ap.rowGap;

    $('#gridRange').value = Board.grid();
    $('#gridVal').textContent = String(Board.grid());
    $('#layoutResetBtn').disabled = !Board.isFree();
    this.renderLayoutPane();
    this.syncNetMode();

    const sw = $('#gradientSwatches');
    sw.innerHTML = '';
    for (const [key, css] of Object.entries(Gradients)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch' + (ap.wallpaper.kind === 'gradient' && ap.wallpaper.value === key ? ' active' : '');
      b.style.background = css;
      b.title = key;
      b.addEventListener('click', () => {
        Store.mutate((c) => {
          c.appearance.wallpaper.kind = 'gradient';
          c.appearance.wallpaper.value = key;
        });
        this.applyAppearance();
        this.syncSettings();
      });
      sw.appendChild(b);
    }

    this.renderEngineList();
    const defSel = $('#defaultEngine');
    defSel.innerHTML = '';
    for (const e of cfg.search.engines) defSel.append(new Option(e.name, e.id, false, e.id === cfg.search.default));
    $('#rememberEngine').checked = Prefs.get('rememberEngine', true);

    $('#showClock').checked = ap.widgets.clock;
    $('#showNotes').checked = ap.widgets.notes;
    $('#showTodos').checked = ap.widgets.todos;
    $('#showWeather').checked = ap.widgets.weather;
    $('#showSeconds').checked = ap.showSeconds;
    $('#clock24').checked = ap.clock24;
    $('#iconDefault').value = ['emoji', 'auto', 'letter'].includes(Prefs.get('defaultIconKind', 'emoji')) ? Prefs.get('defaultIconKind', 'emoji') : 'emoji';
    $('#iconTemplate').value = ap.iconTemplate;
    $('#cityInput').value = cfg.weather.city || '';

    // 匿名可见模块：缺字段一律按可见算，老配置升上来与以前一样
    const pv = cfg.publicView || {};
    $('#pvClock').checked = pv.clock !== false;
    $('#pvWeather').checked = pv.weather !== false;
    $('#pvSearch').checked = pv.search !== false;
    $('#pvNotes').checked = pv.notes !== false;
    $('#pvTodos').checked = pv.todos !== false;
    $('#pvGroups').checked = pv.groups !== false;
    $('#pvMatrix').checked = pv.matrix !== false;
    $('#pvGroupRow').hidden = pv.groups === false;
    const pvList = $('#pvGroupList');
    pvList.innerHTML = '';
    for (const g of cfg.groups) {
      const li = document.createElement('li');
      li.className = 'row';
      const name = document.createElement('span');
      name.textContent = g.name;
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !(pv.hiddenGroups || []).includes(g.id);
      cb.addEventListener('change', () => {
        Store.mutate((c) => {
          c.publicView = c.publicView || {};
          const hidden = new Set(c.publicView.hiddenGroups || []);
          if (cb.checked) hidden.delete(g.id);
          else hidden.add(g.id);
          c.publicView.hiddenGroups = [...hidden];
        });
      });
      li.append(name, cb);
      pvList.append(li);
    }

    const gl = $('#groupList');
    gl.innerHTML = '';
    cfg.groups.forEach((g, i) => {
      const li = document.createElement('li');
      li.className = 'row';
      const label = document.createElement('span');
      const pinned = g.netMode === 'lan' ? '固定内网' : g.netMode === 'wan' ? '固定外网' : '';
      label.textContent = `${i + 1}. ${g.name}（${g.links.length}${pinned ? ' · ' + pinned : ''}）`;
      const acts = document.createElement('div');
      acts.className = 'btn-row';
      acts.append(
        this.miniBtn('✎', '图标 / 名称 / 取址方式', () => this.openGroupModal(g)),
        this.miniBtn('↑', '上移', () => {
          this.moveGroup(g.id, -1);
          this.syncSettings();
        }),
        this.miniBtn('↓', '下移', () => {
          this.moveGroup(g.id, 1);
          this.syncSettings();
        }),
        this.miniBtn('✕', '删除分组', () => {
          if (!confirm(`删除分组「${g.name}」及其 ${g.links.length} 个链接？`)) return;
          Store.mutate((c) => {
            c.groups = c.groups.filter((x) => x.id !== g.id);
          });
          this.renderGroups();
          this.syncSettings();
        })
      );
      li.append(label, acts);
      gl.appendChild(li);
    });

    $('#accountInput').value = Store.session.account || '';
    const warn = [];
    if (Store.session.defaultPasswordInUse) warn.push('当前仍是默认密码 admin123');
    if (Store.session.defaultAccountInUse) warn.push('当前仍是默认账号 admin');
    $('#safeNotice').textContent = warn.length
      ? `⚠️ ${warn.join('、')}，请立刻修改。`
      : '账号名明文存在 NAS 的 data/auth.json，密码只存 scrypt 哈希，不会通过网络下发。';
  },

  renderEngineList() {
    const ul = $('#engineList');
    ul.innerHTML = '';
    for (const e of Store.cfg.search.engines) {
      const li = document.createElement('li');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'defeng';
      radio.checked = e.id === Store.cfg.search.default;
      radio.title = '设为默认';
      radio.addEventListener('change', () => {
        Store.mutate((c) => {
          c.search.default = e.id;
        });
        this.renderSearch();
      });
      const name = document.createElement('strong');
      name.textContent = e.name;
      const url = document.createElement('span');
      url.className = 'grow';
      url.textContent = e.url;
      const del = document.createElement('button');
      del.className = 'btn danger';
      del.type = 'button';
      del.textContent = '删除';
      del.addEventListener('click', () => {
        if (Store.cfg.search.engines.length <= 1) return this.toast('至少保留一个搜索引擎', 2500, true);
        Store.mutate((c) => {
          c.search.engines = c.search.engines.filter((x) => x.id !== e.id);
          if (c.search.default === e.id) c.search.default = c.search.engines[0]?.id || '';
        });
        Prefs.set('engine', Store.cfg.search.default);
        this.renderSearch();
        this.syncSettings();
      });
      li.append(radio, this.engineIcon(e), name, url, del);
      ul.appendChild(li);
    }
  },

  bindSettings() {
    for (const m of [$('#settingsModal'), $('#linkModal'), $('#groupModal')]) {
      m.addEventListener('click', (e) => {
        if (e.target !== m && !(e.target instanceof Element && e.target.closest('[data-close]'))) return;
        if (m.id === 'settingsModal') this.closeSettings(true);
        else m.hidden = true;
      });
    }
    $('#settingsSave').addEventListener('click', () => this.closeSettings(true));
    $('#settingsCancel').addEventListener('click', () => this.closeSettings(false));
    // 内外网是这台设备的本地选择，不进草稿，点了立即生效
    for (const b of $$('#netModeSeg button')) b.addEventListener('click', () => this.setNetMode(b.dataset.v));
    for (const b of $$('.tabs .tab')) b.addEventListener('click', () => this.switchTab(b.dataset.tab));
    $('#appNewBtn').addEventListener('click', () => this.openLinkModal(null));
    // 建组不必先开编辑模式：这一栏和主页编辑条开的是同一个弹层
    $('#groupNewBtn').addEventListener('click', () => this.openGroupModal(null));

    $('#setTitle').addEventListener('input', (e) => {
      Store.mutate((c) => {
        c.appearance.title = e.target.value.slice(0, 40) || 'NASphere';
      });
      document.title = Store.cfg.appearance.title;
    });
    for (const b of $$('#themeSeg button')) {
      b.addEventListener('click', () => {
        Store.mutate((c) => {
          c.appearance.theme = b.dataset.v;
        });
        this.applyAppearance();
        this.syncSettings();
      });
    }
    for (const b of $$('#iconSizeSeg button')) {
      b.addEventListener('click', () => {
        Store.mutate((c) => {
          c.appearance.iconSize = b.dataset.v;
        });
        this.applyAppearance();
        this.renderGroups();
        this.syncSettings();
      });
    }
    for (const b of $$('#tileLayoutSeg button')) {
      b.addEventListener('click', () => {
        Store.mutate((c) => {
          c.appearance.tileLayout = b.dataset.v;
        });
        this.applyAppearance();
        this.syncSettings();
      });
    }
    $('#accentInput').addEventListener('input', (e) => {
      Store.mutate((c) => {
        c.appearance.accent = e.target.value;
      });
      document.documentElement.style.setProperty('--accent', e.target.value);
    });

    for (const b of $$('#wpSeg button')) {
      b.addEventListener('click', () => {
        const kind = b.dataset.v;
        Store.mutate((c) => {
          const wp = c.appearance.wallpaper;
          if (wp.kind !== kind) {
            wp.value = kind === 'gradient' ? 'midnight' : '';
          }
          wp.kind = kind;
        });
        this.applyAppearance();
        this.syncSettings();
        if (kind === 'url') $('#wpUrlInput').focus();
      });
    }
    for (const b of $$('#wpFitSeg button')) {
      b.addEventListener('click', () => {
        Store.mutate((c) => {
          c.appearance.wallpaper.fit = b.dataset.v;
        });
        this.applyAppearance();
        this.syncSettings();
      });
    }
    $('#wpUrlInput').addEventListener('change', (e) => {
      const v = normalizeUrl(e.target.value);
      e.target.value = v;
      Store.mutate((c) => {
        c.appearance.wallpaper.kind = 'url';
        c.appearance.wallpaper.value = v;
      });
      this.applyAppearance();
    });
    $('#wpFile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const isVideo = /^video\//.test(file.type) || /\.(mp4|webm|ogv|m4v)$/i.test(file.name);
      try {
        if (isVideo) {
          $('#wpUploadState').textContent = '正在上传视频…';
          const url = await Api.uploadVideo(file);
          Store.mutate((c) => {
            c.appearance.wallpaper.kind = 'upload';
            c.appearance.wallpaper.value = url;
          });
          this.applyAppearance();
          this.syncSettings();
          this.toast('动态壁纸已上传到 NAS，所有设备同步');
        } else {
          const url = await Api.uploadImage(await fileToDataUrl(file));
          Store.mutate((c) => {
            c.appearance.wallpaper.kind = 'upload';
            c.appearance.wallpaper.value = url;
          });
          this.applyAppearance();
          this.syncSettings();
          this.toast('壁纸已上传到 NAS，所有设备同步');
        }
      } catch (err) {
        this.toast('上传失败：' + err.message, 4000, true);
        this.syncSettings();
      }
      e.target.value = '';
    });
    $('#blurRange').addEventListener('input', (e) => {
      $('#blurVal').textContent = e.target.value;
      Store.mutate((c) => {
        c.appearance.wallpaper.blur = Number(e.target.value);
      });
      this.applyAppearance();
    });
    $('#dimRange').addEventListener('input', (e) => {
      $('#dimVal').textContent = e.target.value;
      Store.mutate((c) => {
        c.appearance.wallpaper.dim = Number(e.target.value) / 100;
      });
      this.applyAppearance();
    });
    $('#fontRange').addEventListener('input', (e) => {
      $('#fontVal').textContent = e.target.value;
      Store.mutate((c) => {
        c.appearance.fontSize = Number(e.target.value);
      });
      this.applyAppearance();
    });
    $('#gapRange').addEventListener('input', (e) => {
      $('#gapVal').textContent = e.target.value;
      Store.mutate((c) => {
        c.appearance.rowGap = Number(e.target.value);
      });
      this.applyAppearance();
    });

    $('#gridRange').addEventListener('input', (e) => {
      const g = Number(e.target.value);
      $('#gridVal').textContent = String(g);
      Store.mutate((c) => {
        c.layout = c.layout || { grid: g, modules: {} };
        c.layout.grid = g;
      });
      // 密度变了：画布上那点底纹跟着变，下一次拖动的落点也按新格点取整
      Board.render();
    });

    $('#layoutResetBtn').addEventListener('click', () => {
      if (!Board.isFree()) return;
      if (!confirm('恢复自动排版？\n（每一块各自的位置和尺寸都会清掉，主页回到默认的流式版式；容器组件的坐标会跟着换算回摆放区那一套）')) return;
      Board.resetAuto();
    });

    $('#engineForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const url = normalizeUrl($('#engUrl').value);
      if (!url) return this.toast('请输入合法的 http/https 地址', 3000, true);
      if (!url.includes('{query}')) return this.toast('网址里必须包含 {query} 占位符', 3000, true);
      Store.mutate((c) => {
        c.search.engines.push({ id: uid('e'), name: $('#engName').value.trim().slice(0, 60), url });
      });
      $('#engineForm').reset();
      this.renderSearch();
      this.syncSettings();
    });
    $('#defaultEngine').addEventListener('change', (e) => {
      Store.mutate((c) => {
        c.search.default = e.target.value;
      });
      this.renderSearch();
    });
    $('#rememberEngine').addEventListener('change', (e) => Prefs.set('rememberEngine', e.target.checked));

    const bindFlag = (sel, apply, after) => {
      $(sel).addEventListener('change', (e) => {
        const on = e.target.checked;
        Store.mutate((c) => apply(c, on));
        this.applyAppearance();
        Widgets.renderPanels();
        if (after) after(on);
      });
    };
    bindFlag('#showClock', (c, on) => (c.appearance.widgets.clock = on));
    bindFlag('#showNotes', (c, on) => (c.appearance.widgets.notes = on));
    bindFlag('#showTodos', (c, on) => (c.appearance.widgets.todos = on));
    bindFlag('#showSeconds', (c, on) => (c.appearance.showSeconds = on), () => Widgets.tickClock());
    bindFlag('#clock24', (c, on) => (c.appearance.clock24 = on), () => Widgets.tickClock());
    $('#showWeather').addEventListener('change', (e) => {
      const on = e.target.checked;
      Store.mutate((c) => {
        c.appearance.widgets.weather = on;
        c.weather.enabled = on;
      });
      this.applyAppearance();
      Widgets.refreshWeather(true);
    });

    // 「未登录时给访客看什么」：只写 publicView，登录后的视图不受影响
    const bindPublic = (sel, key) => {
      $(sel).addEventListener('change', (e) => {
        const on = e.target.checked;
        Store.mutate((c) => {
          c.publicView = c.publicView || {};
          c.publicView[key] = on;
        });
        if (key === 'groups') $('#pvGroupRow').hidden = !on;
      });
    };
    bindPublic('#pvClock', 'clock');
    bindPublic('#pvWeather', 'weather');
    bindPublic('#pvSearch', 'search');
    bindPublic('#pvNotes', 'notes');
    bindPublic('#pvTodos', 'todos');
    bindPublic('#pvGroups', 'groups');
    bindPublic('#pvMatrix', 'matrix');
    $('#iconDefault').addEventListener('change', (e) => Prefs.set('defaultIconKind', e.target.value));
    $('#iconTemplate').addEventListener('change', (e) => {
      const v = normalizeUrl(e.target.value);
      e.target.value = v;
      Store.mutate((c) => {
        c.appearance.iconTemplate = v;
        // 模板换了，之前从旧模板落盘的引擎图标作废，下次显示时按新模板重新存
        for (const en of c.search.engines || []) en.icon = '';
      });
      this.renderSearch();
      this.renderGroups();
    });

    $('#cityInput').addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const q = e.target.value.trim();
      const box = $('#cityResults');
      if (!q) return;
      box.hidden = false;
      box.innerHTML = '<li>搜索中…</li>';
      try {
        const list = await Widgets.searchCity(q);
        box.innerHTML = '';
        if (!list.length) box.innerHTML = '<li>没有匹配的城市</li>';
        for (const r of list) {
          const li = document.createElement('li');
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = r.name;
          b.addEventListener('click', () => {
            Store.mutate((c) => {
              c.weather.city = r.city;
              c.weather.lat = Number(r.lat.toFixed(4));
              c.weather.lon = Number(r.lon.toFixed(4));
              c.weather.enabled = true;
            });
            box.hidden = true;
            $('#cityInput').value = r.city;
            $('#showWeather').checked = true;
            Widgets.refreshWeather(true);
            this.toast('天气城市已设为 ' + r.city);
          });
          li.appendChild(b);
          box.appendChild(li);
        }
      } catch (err) {
        box.innerHTML = '<li></li>';
        box.firstElementChild.textContent = '搜索失败：' + err.message;
      }
    });

    $('#exportBtn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(Store.cfg, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `nav-config-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    // 导入配置：不直接弹系统文件框（它在某些 Windows 上会卡在「正在处理…」），
    // 先展开一个面板：拖文件进来、粘贴 JSON、或再走系统选择框都行
    const importBox = $('#importBox');
    const importText = $('#importText');
    const closeImport = () => {
      importBox.hidden = true;
      importBox.classList.remove('drag');
      importText.value = '';
      $('#importHint').textContent = '文件只在本机读，内容随保存一起写进 NAS。';
    };
    const doImport = async () => {
      const raw = importText.value.trim();
      if (!raw) return this.toast('先拖一个 config.json 进来，或者粘贴内容', 4000, true);
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.groups)) throw new Error('文件结构不对，缺少 groups');
        await Api.saveConfig(parsed);
        await Store.reloadConfig();
        Store.rebaseDraft();
        Store.onChange();
        this.renderAll();
        this.syncSettings();
        closeImport();
        this.toast('配置已导入');
      } catch (err) {
        this.toast('导入失败：' + err.message, 5000, true);
      }
    };
    const readImportFile = async (file) => {
      if (!file) return;
      try {
        importText.value = await file.text();
        $('#importHint').textContent = `已读入 ${file.name}，点「导入」写入 NAS。`;
      } catch (err) {
        this.toast('读不了这个文件：' + err.message, 4000, true);
      }
    };

    $('#importBtn').addEventListener('click', () => {
      importBox.hidden = false;
      importText.focus();
    });
    $('#importCancel').addEventListener('click', closeImport);
    $('#importGo').addEventListener('click', doImport);
    $('#importPick').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      await readImportFile(file);
    });
    importBox.addEventListener('dragover', (e) => {
      if (!Array.from(e.dataTransfer?.types || []).includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      importBox.classList.add('drag');
    });
    importBox.addEventListener('dragleave', () => importBox.classList.remove('drag'));
    importBox.addEventListener('drop', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      importBox.classList.remove('drag');
      await readImportFile(e.dataTransfer.files[0]);
    });

    $('#resetBtn').addEventListener('click', async () => {
      if (!confirm('确定清空所有自定义内容（分组与应用、容器组件、便签与待办、外观与搜索引擎），恢复初始配置？该操作不可撤销（建议先导出备份）。')) return;
      try {
        await Api.saveConfig({});
        await Store.reloadConfig();
        Store.rebaseDraft();
        this.renderAll();
        this.syncSettings();
        this.toast('已清空为初始配置');
      } catch (err) {
        this.toast('重置失败：' + err.message, 4000, true);
      }
    });

    $('#iconCacheClear').addEventListener('click', async () => {
      if (!confirm('清掉 NAS 上「抓过的图标」留档？\n（主页正在用的图标一张都不动，只是以后再抓会重新出网，六小时暂缓也跟着作废）')) return;
      try {
        const r = await Api.clearIconCache();
        this.toast(`已清掉 ${r && r.cleared ? r.cleared : 0} 条图标留档`, 3200);
      } catch (err) {
        this.toast('清留档失败：' + err.message, 4000, true);
      }
    });

    // ---- 在线更新 ----
    const updateState = $('#updateState');
    const updateApply = $('#updateApply');
    let updateTarget = '';
    const paintUpdate = (text, bad) => {
      updateState.textContent = text;
      updateState.style.color = bad ? 'var(--danger, #ff6b6b)' : '';
    };
    paintUpdate(`当前 v${(Store.session && Store.session.version) || '?'}`);
    Api.updateMirror()
      .then((r) => {
        $('#updateMirror').value = (r && r.mirror) || '';
      })
      .catch(() => {});

    $('#updateCheck').addEventListener('click', async () => {
      const btn = $('#updateCheck');
      btn.disabled = true;
      updateApply.hidden = true;
      paintUpdate('正在检查…');
      try {
        const r = await Api.updateCheck();
        if (r.hasUpdate) {
          updateTarget = r.latest;
          paintUpdate(`发现新版本 v${r.latest}（当前 v${r.current}）`);
          updateApply.hidden = false;
        } else {
          paintUpdate(`已是最新版本 v${r.current}`);
        }
      } catch (err) {
        paintUpdate('检查失败：' + err.message, true);
      } finally {
        btn.disabled = false;
      }
    });

    updateApply.addEventListener('click', async () => {
      if (!updateTarget) return;
      updateApply.disabled = true;
      $('#updateCheck').disabled = true;
      paintUpdate(`正在下载并校验 v${updateTarget}…`);
      try {
        const r = await Api.updateApply();
        paintUpdate(`已更新到 v${r.to}，正在重启…`);
        const started = Date.now();
        let dropped = false;
        const timer = setInterval(async () => {
          try {
            const resp = await fetch('/api/health', { cache: 'no-store' });
            if (!resp.ok) {
              dropped = true;
              return;
            }
            const j = await resp.json();
            if (j && j.version === r.to) {
              clearInterval(timer);
              paintUpdate(`已更新到 v${r.to}（数据已保留，更新前备份在 ${String(r.backup || '').replace(/\\/g, '/')}）`);
              setTimeout(() => location.reload(), 700);
              return;
            }
            if (dropped) {
              clearInterval(timer);
              paintUpdate(`更新没生效：服务仍是 v${j.version}，请查看容器日志`, true);
            }
          } catch {
            dropped = true;
          }
          if (Date.now() - started > 90000) {
            clearInterval(timer);
            paintUpdate('等待重启超时：请刷新页面；容器部署请确认 restart 策略', true);
          }
        }, 1500);
      } catch (err) {
        updateApply.disabled = false;
        $('#updateCheck').disabled = false;
        paintUpdate('更新失败：' + err.message, true);
      }
    });

    $('#updateMirrorSave').addEventListener('click', async () => {
      try {
        const r = await Api.saveUpdateMirror($('#updateMirror').value.trim());
        $('#updateMirror').value = r.mirror || '';
        this.toast(r.mirror ? '镜像前缀已保存' : '镜像前缀已清空');
      } catch (err) {
        this.toast('保存失败：' + err.message, 4000, true);
      }
    });

    $('#credentialsForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const account = $('#accountInput').value.trim();
      const next = $('#pwNew').value;
      if (!account) return this.toast('账号名不能为空', 3000, true);
      if (next !== $('#pwNew2').value) return this.toast('两次输入的新密码不一致', 3000, true);
      if (!next && account === Store.session.account) return this.toast('账号和密码都没有改动', 2500);
      if (next && next.length < 6) return this.toast('新密码至少 6 位', 3000, true);
      try {
        Store.session = await Api.credentials(account, $('#pwCurrent').value, next);
        $('#pwCurrent').value = $('#pwNew').value = $('#pwNew2').value = '';
        this.syncSettings();
        this.toast(next ? '账号与密码已更新' : '账号名已更新');
      } catch (err) {
        this.toast('修改失败：' + err.message, 4000, true);
      }
    });
    $('#logoutBtn2').addEventListener('click', () => this.logout());
  },

  /* ---------- toast ---------- */

  toastTimer: 0,

  toast(text, ms = 2200, bad = false) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.toggle('bad', Boolean(bad));
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (el.hidden = true), ms);
  },
};

document.addEventListener('DOMContentLoaded', () => App.init());

// 视频壁纸在隐藏标签页里可能被浏览器按住不放：回到前台补一次 play
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  const v = document.querySelector('.bg > video.wp-video, .login-bg > video.wp-video');
  if (v && v.paused) {
    const p = v.play();
    if (p && p.catch) p.catch(() => {});
  }
});

(() => {
  'use strict';

  const campaign = {"gameId":"chongzhen","gameName":"崇祯模拟","redeemUrl":"https://dadadagame.com/l/EC_21TEtUbkb","lockAt":1797181067960,"exportSlots":[{"storage":"indexedDB","db":"chongzhen-simulator","store":"saves","key":"auto"},{"storage":"indexedDB","db":"chongzhen-simulator","store":"saves","key":"manual"}],"exportMode":"raw"};
  if (!campaign) return;
  const lockAt = new Date(campaign.lockAt).getTime();
  if (!Number.isFinite(lockAt) || !/^https:\/\/dadadagame\.com\/l\/[A-Za-z0-9_-]{12}$/.test(campaign.redeemUrl)) return;

  const elementId = 'dadadagame-player-notice';
  if (document.getElementById(elementId)) return;
  let dismissedForVisit = false;
  let timer;
  let notice;

  function buildNotice() {
    const host = document.createElement('div');
    host.id = elementId;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        [hidden] { display: none !important; }
        dialog {
          box-sizing: border-box;
          width: min(38rem, calc(100% - 1.5rem));
          max-width: none;
          max-height: calc(100% - 1.5rem);
          max-height: calc(100dvh - 1.5rem - env(safe-area-inset-top) - env(safe-area-inset-bottom));
          margin: auto;
          padding: 0;
          overflow: auto;
          border: 1px solid #d9e0d9;
          border-radius: 1rem;
          background: #fffdf8;
          color: #25332d;
          color-scheme: light;
          font: 1rem/1.58 system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          box-shadow: 0 0.75rem 3rem #06191140;
          overscroll-behavior: contain;
        }
        dialog::backdrop { background: #0c211dd1; }
        :host([data-fallback]) { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center; background: #0c211dd1; }
        :host([data-fallback]) dialog[open] { position: relative; display: block; }
        article { padding: clamp(1rem, 4.5vw, 1.65rem); padding-bottom: 0; border-top: 0.3rem solid #2b6253; }
        .signature { text-align: right; color: #164638; }
        .gift { color: #164638; }
        .dock { position: sticky; bottom: 0; background: #fffdf8; border-top: 1px solid #d9e0d9; padding: 0.8rem clamp(1rem, 4.5vw, 1.65rem); }
        .actions > * { flex: 1 1 7rem; }
        #save-status { margin-bottom: 0; overflow-wrap: anywhere; }
        @media (max-height: 23rem) { .dock { position: static; } }
        h2 { margin: 0 0 0.85rem; color: #164638; font-size: 1.45rem; line-height: 1.3; }
        p { margin: 0.7rem 0; }
        a { color: #176450; font-weight: 650; text-underline-offset: 0.18em; overflow-wrap: anywhere; }
        .contact { font-size: 0.94rem; padding: 0.66rem 0.8rem; background: #eef3ec; border-radius: 0.55rem; }
        #save-status { color: #46564d; font-size: 0.9rem; }
        time { font-variant-numeric: tabular-nums; white-space: nowrap; }
        .actions, footer { display: flex; flex-wrap: wrap; gap: 0.5rem; }
        footer { justify-content: flex-end; margin-block-start: 0.9rem; }
        button, .claim-link {
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 2.75rem;
          padding: 0.42rem 0.8rem;
          border: 1px solid #2b6253;
          border-radius: 0.5rem;
          background: #fffdf8;
          color: #164638;
          font: inherit;
          font-weight: 650;
          cursor: pointer;
        }
        .claim-link { background: #2b6253; color: #fff; text-decoration: none; }
        button:disabled { opacity: 0.65; cursor: wait; }
        a:focus-visible, button:focus-visible { outline: 3px solid #9d581d; outline-offset: 3px; }
        @media (max-width: 360px) { .actions > * { padding-inline: 0.3rem; } }
      </style>
      <dialog lang="zh-CN" aria-labelledby="notice-title">
        <article>
          <h2 id="notice-title" tabindex="-1" autofocus>致老玩家的一封信</h2>
          <p>首先，衷心感谢大家一直以来对我和我的游戏的支持。</p>
          <p>由于游戏发布和维护方式的调整，今后所有游戏的更新与发布都将统一在
            <a href="https://dadadagame.com/" target="_blank" rel="noopener noreferrer">dadadagame.com</a> 进行。<span
            id="lock-countdown">原有的游戏链接将在 <time></time> 后停止提供游玩服务。</span><span
            id="locked-notice" hidden>原有的游戏链接已停止提供游玩服务。</span></p>
          <p>我知道，这次调整给大家带来了额外的麻烦。原本可以直接打开的游戏，现在需要重新注册、补领和迁移存档，确实影响了大家的游玩体验。对此，我深表歉意，也恳请大家能够谅解。</p>
          <p>凡是在我的闲鱼或小红书店铺购买过《<span id="game-name"></span>》的老玩家，均可凭原订单号免费补领游戏，无需重复购买。</p>
          <p class="gift"><strong>为了表达歉意，补领成功后，我还将额外赠送大家一款模拟经营游戏，作为一点小小的心意。</strong></p>
          <p>补领后，请前往 <a href="https://dadadagame.com/" target="_blank" rel="noopener noreferrer">dadadagame.com</a>
            注册账号并兑换游戏，之后即可从「我的游戏」进入。网站首页提供了详细的操作教程、添加到手机桌面的指引及安卓安装包下载。</p>
          <p>再次感谢大家的理解与包容。作为一名独立游戏开发者，我会继续努力，把游戏做得更好，不辜负大家的支持。</p>
          <p class="signature">—— 大大大老师</p>
          <p class="contact"><strong>官方发售渠道</strong><br>闲鱼、小红书【模拟游戏大全】<br>其他店铺购买的订单暂无法补领。<br>玩家交流QQ群　<strong>564813323</strong></p>
        </article>
        <div class="dock">
          <div class="actions">
            <a class="claim-link" id="legacy-claim-link" target="_blank" rel="noopener noreferrer">老玩家补领</a>
            <button type="button" id="notice-save-export" aria-describedby="save-status">导出存档</button>
          </div>
          <p id="save-status" role="status" hidden></p>
          <footer>
            <button type="button" value="close">知道了</button>
          </footer>
        </div>
      </dialog>`;

    shadow.getElementById('game-name').textContent = campaign.gameName;
    shadow.getElementById('legacy-claim-link').href = campaign.redeemUrl;
    const dialog = shadow.querySelector('dialog');
    const footer = shadow.querySelector('footer');
    const countdown = shadow.getElementById('lock-countdown');
    const time = countdown.querySelector('time');
    const locked = shadow.getElementById('locked-notice');
    const exportButton = shadow.getElementById('notice-save-export');
    const status = shadow.getElementById('save-status');

    for (const type of ['keydown', 'keyup']) {
      dialog.addEventListener(type, event => event.stopPropagation());
    }
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      dismissVisit();
    });
    dialog.addEventListener('close', () => {
      if (Date.now() >= lockAt) updateNotice();
    });
    shadow.querySelector('[value="close"]').addEventListener('click', dismissVisit);
    exportButton.addEventListener('click', async () => {
      exportButton.disabled = true;
      status.hidden = false;
      status.textContent = '正在导出本机存档…';
      try {
        status.textContent = await exportSave();
      } catch (error) {
        status.textContent = error.message || '暂时无法导出存档，请稍后再试。';
      } finally {
        exportButton.disabled = false;
      }
    });
    return { host, shadow, dialog, footer, countdown, time, locked };
  }

  function dismissVisit() {
    if (Date.now() >= lockAt) {
      updateNotice();
      return;
    }
    dismissedForVisit = true;
    if (notice.dialog.open) {
      if (notice.host.hasAttribute('data-fallback')) notice.dialog.removeAttribute('open');
      else notice.dialog.close();
    }
    notice.host.remove();
    updateNotice();
  }

  function countdownText(ms) {
    const seconds = Math.ceil(ms / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    return [hours, minutes, seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
  }

  function updateNotice() {
    clearTimeout(timer);
    const remaining = lockAt - Date.now();
    const locked = remaining <= 0;
    if (!locked && dismissedForVisit) {
      timer = setTimeout(updateNotice, Math.min(remaining, 60_000));
      return;
    }

    if (!notice) notice = buildNotice();
    if (!notice.host.isConnected) document.body.append(notice.host);
    if (locked && notice.footer.contains(notice.shadow.activeElement)) notice.shadow.getElementById('notice-title').focus();
    notice.footer.hidden = locked;
    notice.countdown.hidden = locked;
    notice.locked.hidden = !locked;
    if (!locked) notice.time.textContent = countdownText(remaining);

    if (!notice.dialog.open) {
      try {
        notice.dialog.showModal();
      } catch {
        notice.host.setAttribute('data-fallback', '');
        notice.dialog.setAttribute('open', '');
      }
    }
    if (!locked) timer = setTimeout(updateNotice, Math.min(remaining, 1000));
  }

  function readIndexedDB({ db, store, key }) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(db);
      request.onupgradeneeded = () => request.transaction.abort();
      request.onerror = () => request.error?.name === 'AbortError' ? resolve(null) : reject(request.error);
      request.onblocked = () => reject(new Error('存档正在其他页面使用，请稍后再试。'));
      request.onsuccess = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(store)) {
          database.close();
          resolve(null);
          return;
        }
        const get = database.transaction(store).objectStore(store).get(key);
        get.onsuccess = () => { database.close(); resolve(get.result); };
        get.onerror = () => { database.close(); reject(get.error); };
      };
    });
  }

  async function readSlot(slot) {
    const raw = slot.storage === 'indexedDB'
      ? await readIndexedDB(slot)
      : (slot.storage === 'sessionStorage' ? sessionStorage : localStorage).getItem(slot.key);
    if (raw == null || raw === '') return null;
    const ignored = Array.isArray(slot.ignorePrefix) ? slot.ignorePrefix : slot.ignorePrefix ? [slot.ignorePrefix] : [];
    if (typeof raw === 'string' && ignored.some(prefix => raw.startsWith(prefix))) return null;
    if (!slot.path?.length) return raw;
    return slot.path.reduce((value, key) => value != null && Object.hasOwn(value, key) ? value[key] : null,
      typeof raw === 'string' ? JSON.parse(raw) : raw);
  }

  function downloadSave(contents, extension) {
    const file = new Blob([contents], { type: extension === 'json' ? 'application/json;charset=utf-8' : 'application/octet-stream' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${campaign.gameName}-存档.${extension}`;
    notice.dialog.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  function findExportHook(path) {
    if (!path?.length) return null;
    const owner = path.slice(0, -1).reduce((value, name) => value?.[name], window);
    const method = owner?.[path.at(-1)];
    return typeof method === 'function' ? method.bind(owner) : null;
  }

  async function exportSave() {
    if (campaign.exportAdapter) {
      const payload = await readSpecialSave(campaign.exportAdapter, readIndexedDB);
      if (payload == null) return '这台设备还没有这款游戏的存档。';
      downloadSave(JSON.stringify(payload, null, 2), 'json');
      return '已导出本机存档。';
    }
    const nativeRead = findExportHook(campaign.exportReadHook);
    if (nativeRead) {
      const raw = await nativeRead();
      if (raw == null || raw === '') return '这台设备还没有这款游戏的存档。';
      downloadSave(typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2), 'json');
      return '已导出本机存档。';
    }
    const nativeExport = findExportHook(campaign.exportHook);
    if (nativeExport) {
      await nativeExport();
      return '已交给游戏的存档导出功能。';
    }
    if (campaign.exportButton) {
      const nativeButton = document.querySelector(campaign.exportButton);
      if (nativeButton && !nativeButton.disabled) {
        nativeButton.click();
        return '已交给游戏的存档导出功能。';
      }
    }

    const slots = (campaign.exportSlots || []).map(slot => typeof slot === 'string' ? { key: slot } : slot);
    if (typeof campaign.exportPrefix === 'string' && campaign.exportPrefix.length >= 10) {
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index);
        if (key?.startsWith(campaign.exportPrefix)) slots.push({ key });
      }
    }
    if (!slots.length) return '这款游戏未提供可在此处导出的本机存档。';
    const readable = await Promise.allSettled(slots.map(async slot => [slot.slot || slot.key, await readSlot(slot)]));
    const saved = readable.flatMap(result => result.status === 'fulfilled' && result.value[1] != null && result.value[1] !== '' ? [result.value] : []);
    if (!saved.length) {
      const failure = readable.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
      return '这台设备还没有这款游戏的存档。';
    }

    if (campaign.exportMode === 'raw') {
      let raw = saved[0][1];
      if (campaign.exportFollow || campaign.exportWrap) {
        const state = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const follow = campaign.exportFollow;
        const key = follow && state?.[follow.field];
        if (typeof key === 'string' && key) {
          raw = await readIndexedDB({ ...follow, key });
          if (raw == null) throw new Error('未找到完整存档，请确认原浏览器中的存档仍然保留。');
        }
        const wrap = campaign.exportWrap;
        if (wrap) {
          raw = { game: wrap.game, map: state[wrap.mapFrom], ver: state[wrap.versionFrom], [wrap.state]: state };
        }
      }
      if (campaign.exportGzipPrefix && typeof raw === 'string' && raw.startsWith(campaign.exportGzipPrefix)) {
        if (typeof DecompressionStream !== 'function') throw new Error('此浏览器无法解压存档，请用支持解压的浏览器在保留此存档的设备上重试。');
        const bytes = Uint8Array.from(atob(raw.slice(campaign.exportGzipPrefix.length)), char => char.charCodeAt(0));
        const decompressed = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        raw = await new Response(decompressed).text();
      }
      if (campaign.exportEncodeHook) {
        const encode = findExportHook(campaign.exportEncodeHook);
        if (!encode) throw new Error('游戏的存档导出功能尚未就绪，请稍后再试。');
        raw = await encode(typeof raw === 'string' ? raw : JSON.stringify(raw));
      }
      const extension = /^[a-z0-9]{1,8}$/i.test(campaign.exportExtension) ? campaign.exportExtension : 'json';
      downloadSave(typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2), extension);
    } else {
      const fields = Object.fromEntries(saved.map(([slot, raw]) => [slot, typeof raw === 'string' ? JSON.parse(raw) : raw]));
      const data = campaign.exportGroup ? { [campaign.exportGroup]: fields } : fields;
      downloadSave(JSON.stringify({ format: 'dadada-game-save', version: 1, game: campaign.gameId, data }, null, 2), 'json');
    }
    return '已导出本机存档。';
  }

  async function readSpecialSave(adapter, readIndexedDB) {
    const get = (db, store, key) => readIndexedDB({ db, store, key });
    const local = key => localStorage.getItem(key);
    const parse = value => typeof value === 'string' ? JSON.parse(value) : value;

    if (adapter === 'basketball') {
      const keys = Object.fromEntries(['bbm_v1', 'bbm_world_v1', 'bbm_season_v1'].map(key => [key, local(key)]));
      if (Object.values(keys).every(value => typeof value === 'string')) {
        return { v: 1, time: Date.now(), keys };
      }
      const candidates = await Promise.all(['s1', 's2', 's3'].map(async key => {
        const indexed = await get('bbm_saves', 'slots', key).catch(() => null);
        return parse(indexed ?? local('bbm_slot_' + key));
      }));
      return candidates.filter(item => item?.keys).sort((a, b) => b.time - a.time)[0] ?? null;
    }

    if (adapter === 'taiping') {
      const read = async key => parse((await get('taiping-m1', 'slots', key).catch(() => null)) ?? local(key));
      const [saved, meta] = await Promise.all([read('m1-save-v1'), read('m1-meta-v1')]);
      if (!saved) return null;
      const order = ['stageGrades', 'sideProgress', 'rules', 'introSeen', 'growth', 'version',
        'campaign', 'seed', 'progress', 'formations', 'cycle'];
      const payload = Object.fromEntries(order.filter(key => Object.hasOwn(saved, key)).map(key => [key, saved[key]]));
      Object.assign(payload, saved);
      const envelope = { format: 'taiping-military-save', version: 1, exportedAt: new Date().toISOString(),
        payload, ...(meta ? { meta } : {}) };
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(envelope)));
      const value = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      return { ...envelope, checksum: { algorithm: 'SHA-256', value } };
    }

    if (adapter === 'yuji') {
      function checksum(text) {
        let hash = 2166136261;
        for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 16777619);
        return (hash >>> 0).toString(16).padStart(8, '0');
      }

      function restoreDelta(base, patch, depth = 0) {
        if (depth > 100 || !Array.isArray(patch)) throw new Error('存档中的预演恢复数据无效。');
        if (patch[0] === 'v') return patch[1];
        if (patch[0] !== 'o' || !patch[1] || !Array.isArray(patch[2])) throw new Error('存档中的预演恢复数据无效。');
        const value = Array.isArray(base) ? [...base] : { ...base };
        for (const key of [...Object.keys(patch[1]), ...patch[2]]) {
          if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('存档中的预演字段无效。');
        }
        for (const [key, change] of Object.entries(patch[1])) value[key] = restoreDelta(base?.[key], change, depth + 1);
        for (const key of patch[2]) delete value[key];
        return value;
      }

      const active = Number(local('yuji:active-slot'));
      const slots = [1, 2, 3];
      if (slots.includes(active)) {
        slots.splice(slots.indexOf(active), 1);
        slots.unshift(active);
      }
      for (const slot of slots) {
        const primary = await get('yuji-emperor', 'slots', slot).catch(() => null);
        const backup = local('yuji:slot:' + slot);
        if (primary == null && backup == null) continue;
        const records = [primary, backup].map(raw => {
          try {
            const record = parse(raw);
            return record?.format === 'YUJI1' && Number.isInteger(record.revision) &&
              typeof record.payload === 'string' && checksum(record.payload) === record.checksum ? record : null;
          } catch { return null; }
        }).filter(Boolean).sort((a, b) => b.revision - a.revision);
        for (const record of records) {
          try {
            const state = JSON.parse(record.payload);
            if (state.pending?.forecast?.statePatch) {
              const { statePatch, ...forecast } = state.pending.forecast;
              state.pending.forecast = { ...forecast, state: restoreDelta({ ...state, pending: null }, statePatch) };
            }
            const originalVolumes = state.volumeIndex || [];
            if (originalVolumes.length) {
              const volumes = await Promise.all(originalVolumes.map(ref => get('yuji-emperor', 'volumes', ref.key)));
              if (!volumes.every((volume, index) => Array.isArray(volume?.chapters) &&
                volume.from === originalVolumes[index].from && volume.to === originalVolumes[index].to &&
                checksum(JSON.stringify(volume)) === originalVolumes[index].checksum)) continue;
              state.volumes = volumes;
              state.volumeIndex = [];
            }
            const payload = JSON.stringify(state);
            return { format: 'YUJI1', revision: 1, previous: null, checksum: checksum(payload), payload };
          } catch { /* Try the game's verified recovery copy. */ }
        }
        throw new Error('存档分卷暂时无法完整读出，原件仍保留在此设备。');
      }
    }
    return null;
  }

  function start() {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) updateNotice(); });
    window.addEventListener('pageshow', event => {
      if (event.persisted) dismissedForVisit = false;
      updateNotice();
    });
    updateNotice();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();

import type { SaveSlot, SaveSummaries } from '../save.ts';
import { dayLabel } from '../sim/turnReport.ts';
import { esc } from './panels.ts';
import { showScroll } from './turns.ts';

export function renderArchive(mode: 'files'|'restart'|'settings',date: string,intro: boolean,busy: boolean,
  slots: SaveSummaries | null,message: string,confirmWeek: boolean) {
  const disabled=busy?'disabled':'';
  const close=`<button class="button--quiet" data-archive="close" ${disabled}>${intro?'返回开局':'返回舆图'}</button>`;
  if (mode==='settings') {
    showScroll('设置',date,`<p><label class="setting"><input type="checkbox" id="confirm-week" ${confirmWeek?'checked':''}>本周还有部队未下令时提醒我</label></p>`,
      '<button class="button--primary" data-archive="back">返回案卷</button>');
    return;
  }
  if (mode==='restart') {
    showScroll('另启新局',date,'<p>重新开始后，本局尚未存下的军令与进度将舍弃。</p>',
      '<button class="button--primary" data-archive="start">确认重新开始</button>'+close);
    return;
  }
  const card=(slot: SaveSlot,title: string)=>{
    const entry=slots?.[slot], valid=entry && typeof entry!=='string';
    const description=valid?`第 ${entry.turn} 周 · ${dayLabel(entry.day)}`:
      typeof entry==='string'?entry:slots?'此栏暂无案卷':'正在查阅';
    return `<section class="archive-slot"><h3>${title}</h3><p>${esc(description)}</p><div class="row">
      ${slot==='manual'&&!intro?`<button data-archive="save" ${disabled}>保存至手动栏</button>`:''}
      <button data-archive="${slot}" ${!valid?'disabled':disabled}>${slot==='manual'?'读取手动案卷':'续读自动案卷'}</button>
    </div></section>`;
  };
  showScroll('案卷',intro?'续读战局':date,
    card('manual','手动案卷')+card('auto','周结自动案卷')+
    (message?`<p role="status">${esc(message)}</p>`:''),
    `<button class="button--quiet" data-archive="import" ${disabled}>导入存档文件</button>`+
    (intro?'':`<button class="button--quiet" data-archive="export" ${disabled}>导出存档文件</button>
    <button class="button--quiet" data-archive="settings" ${disabled}>设置</button>
    <button class="button--quiet" data-archive="restart" ${disabled}>重新开始</button>`)+close);
}

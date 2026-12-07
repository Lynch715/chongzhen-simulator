import { B } from '../sim/balance.ts';

export const grainAmount=(value:number)=>Math.round(value*B.supply.displayGrainFactor).toLocaleString('zh-CN');
export const grainText=(value:number)=>grainAmount(value)+' 石';

// 战史和邸报原文沿用内账数字，呈现时统一换算，旧案卷也能正确显示。
export const displayGrainInText=(text:string)=>text.replace(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*石/g,
  (_,raw:string)=>grainText(Number(raw.replaceAll(',',''))));

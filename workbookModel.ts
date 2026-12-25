export type WorkbookRec = { id:string; module:string; title:string; record_date:string; details?:Record<string,any> };
const norm = (v:any, normalizeRef:(v:any)=>string) => normalizeRef(v);
const familyOf = (value:any, group:any='', subgroup:any='') => {
  const code=String(value||'').trim().slice(0,3).toUpperCase();
  if(code==='01-') return 'Alternators';
  if(code==='02-') return 'Starters';
  if(code==='08-') return 'EGR';
  if(code==='04-') return 'PSP';
  const x=(String(value||'')+' '+String(group||'')+' '+String(subgroup||'')).toLowerCase();
  if(x.includes('starter')||x.includes('sp_st')) return 'Starters';
  if(x.includes('alternator')||x.includes('alt')||x.includes('sp_al')) return 'Alternators';
  if(x.includes('egr')||x.includes('sp_egr')) return 'EGR';
  if(x.includes('psp')||x.includes('pump')||x.includes('sp_sp')) return 'PSP';
  return 'Unassigned';
};
const number = (v:any) => { const n=Number(v); return Number.isFinite(n)?n:0; };
const pick=(d:Record<string,any>, keys:string[])=>{for(const k of keys){if(d[k]!==undefined&&d[k]!==null&&String(d[k]).trim()!=='')return d[k];}return '';};

export function calculateWorkbookAccuracy(
  rows:WorkbookRec[],
  normalizeRef:(v:any)=>string,
  normalizeExcelDate:(v:any)=>string
){
  const bomRows=rows.filter(r=>r.module==='bom');
  const usageRows=rows.filter(r=>r.module==='production');
  const bomAliases=(r:WorkbookRec)=>[...new Set(['Master BOM','rootBOMId','Root BOM ID','BOM','salesitemid','salesitemsearchname'].map(k=>norm(pick(r.details||{},[k]),normalizeRef)).filter(Boolean))];
  const bomByKey=new Map<string,WorkbookRec[]>();
  for(const b of bomRows){for(const key of bomAliases(b)){const arr=bomByKey.get(key)||[];if(!arr.some(x=>x.id===b.id))arr.push(b);bomByKey.set(key,arr);}}
  const orderFg=new Map<string,number>();
  const usageAgg=new Map<string,{issued:number;returned:number;month:string;bom:string;item:string;order:string;isCore:boolean}>();
  const unmatched:any[]=[];
  for(const p of usageRows){
    const d=p.details||{};
    const month=normalizeExcelDate(pick(d,['Physical date','Production date','Date'])||p.record_date).slice(0,7);
    const bom=String(pick(d,['OE Nbr','BOM','BOM reference','BOM Ref','salesitemid'])||'').trim();
    const item=String(pick(d,['Item number','Part number','Item','itemid'])||'').trim();
    const order=String(pick(d,['Number','Production order','Order number'])||p.title||'').trim();
    const fg=number(pick(d,['FG','Number of pieces']));
    const bomNorm=norm(bom,normalizeRef), orderNorm=norm(order,normalizeRef), itemNorm=norm(item,normalizeRef);
    if(month&&bomNorm&&orderNorm&&fg>0){const key=month+'|'+bomNorm+'|'+orderNorm;orderFg.set(key,Math.max(orderFg.get(key)||0,fg));}
    if(!month||!bomNorm||!itemNorm){unmatched.push({id:p.id,title:p.title,reference:[bom,item].filter(Boolean).join(' / ')||'Missing OE Nbr or Item number',reason:'Usage row is missing date, BOM reference or item number'});continue;}
    const key=month+'|'+bomNorm+'|'+itemNorm;
    const agg=usageAgg.get(key)||{issued:0,returned:0,month,bom,item,order,isCore:false};
    if(String(pick(d,['Cores / RM','Cores/RM'])).trim().toLowerCase()==='core')agg.isCore=true;
    const q=number(pick(d,['Quantity','Actual usage','Actual consumption']));
    if(q<0)agg.issued+=Math.abs(q); // Positive receipts are excluded from consumption; they must not offset issued quantity.
    usageAgg.set(key,agg);
  }
  const monthlyFg=new Map<string,number>();
  for(const [key,fg] of orderFg){const p=key.split('|');const k=p[0]+'|'+p[1];monthlyFg.set(k,(monthlyFg.get(k)||0)+fg);}
  const actualByKey=new Map<string,number>();
  for(const [key,a] of usageAgg)actualByKey.set(key,a.issued);
  const entries:any[]=[];
  for(const [monthBom,fg] of monthlyFg){
    const [month,bomNorm]=monthBom.split('|');
    const candidates=bomByKey.get(bomNorm)||[];
    if(!candidates.length){unmatched.push({id:monthBom,title:bomNorm,reference:bomNorm,reason:'Usage BOM reference does not match a BOM master BOM'});continue;}
    const first=candidates[0].details||{};
    const line=familyOf(pick(first,['salesitemid','Production line','productionline','BRE_WRKCTRID']),pick(first,['Production line','productionline','BRE_WRKCTRID','Product group','PRODUCTGROUPID']),pick(first,['Sub product group','SUBPRODUCTGROUPID']));
    const minimumFg=line==='Alternators'||line==='Starters'?100:line==='EGR'?50:line==='PSP'?5:Infinity;
    const fgEligible=fg>=minimumFg;
    for(const b of candidates){
      const d=b.details||{};
      const parent=String(pick(d,['Parent BOM','parentbomid']));
      const item=String(pick(d,['Part number','itemid','ITEM','Item number'])).trim();
      const itemNorm=norm(item,normalizeRef);
      const subgroup=String(pick(d,['Sub product group','SUBPRODUCTGROUPID'])).toLowerCase();
      const name=String(pick(d,['Product name','NAME'])).toLowerCase();
      const cores=String(pick(d,['Cores / RM','Cores/RM','RMBA'])).toLowerCase();
      let excludedReason='';
      const usageForLine=usageAgg.get(month+'|'+bomNorm+'|'+itemNorm);
      if(parent.toUpperCase().includes('-PL')) excludedReason='Excluded: -PL parent';
      else if(item.toUpperCase().endsWith('_ERT')) excludedReason='Excluded: *_ERT item';
      else if(item.toUpperCase().endsWith('R')) excludedReason='Excluded: *R item';
      else if(usageForLine?.isCore||subgroup.toLowerCase()==='core'||name.includes('core')||cores==='core'||cores==='yes'||cores==='true'||cores==='1') excludedReason='Excluded: core';
      const rateRaw=number(pick(d,['Exchange rate','BRE_EXCHANGERATE']));
      const rate=rateRaw/100;
      const workCentre=String(pick(d,['Work centre','BRE_WRKCTRID'])).trim().toUpperCase();
      const aaFullRateException=rate===1&&workCentre==='AA';
      const used=actualByKey.get(month+'|'+bomNorm+'|'+itemNorm)||0;
      const usedPerFg=fg>0?used/fg:0;
      const upper=rate===0?0.05:rate*1.05;
      const lower=rate===0?0:rate*0.95;
      const eligible=fgEligible&&!excludedReason;
      const within=aaFullRateException||usedPerFg<=upper+1e-9;
      const ok=eligible&&within;
      let status='';
      if(excludedReason)status=excludedReason;
      else if(!fgEligible)status='Not eligible (FG below required)';
      else if(aaFullRateException)status='OK - AA work centre at 100% rate (any usage)';
      else if(used===0)status='OK - no usage (usage below BOM)';
      else if(rate===0&&usedPerFg<=0.05)status='OK - usage on rate 0 within +5% (0.05/FG)';
      else if(usedPerFg<rate*0.95)status='OK - usage below BOM';
      else if(within)status='OK - within +/-5% of rate';
      else if(rate===0)status='NOK - rate 0, usage above 0.05/FG';
      else status='NOK - usage above BOM +5%';
      entries.push({
        id:monthBom+'|'+itemNorm,bom:String(pick(d,['Master BOM','rootBOMId','Root BOM ID','BOM','salesitemid'])||b.title||bomNorm),part:item,line:line==='Unassigned'?familyOf(pick(d,['Production line','productionline']),pick(d,['Product group','PRODUCTGROUPID'])):line,
        date:month+'-01',year:month.slice(0,4),monthNo:Number(month.slice(5,7)),month,pieces:fg,bomQty:number(pick(d,['Quantity','BRE_FULLBOMQTY'])),
        exchange:rateRaw,rate,actual:used,issued:usageForLine?.issued||0,returned:0,
        usedPerFg,estimated:rate*fg,variance:used-rate*fg,withinTolerance:within,eligible,fgEligible,excludedReason,upper,lower,ok,status,
        rateUpdateStatus:!Number.isFinite(rateRaw)||rateRaw<0?'REVIEW':(used===0||!fg||Math.abs(usedPerFg-rate)<=Math.max(0.05,rate*0.05)?'KEEP':usedPerFg>rate*1.05?'INCREASE':usedPerFg<rate*0.95?'DECREASE':'KEEP'),
        suggestedNewRate:fg>0?usedPerFg*100:rateRaw,
        hasActual:used>0,unit:String(pick(d,['Unit','UNITID'])),costAvailable:number(d.PRICE)>0,unitPrice:number(d.PRICE),currency:String(d.Currency||'Unspecified'),
        plannedCost:number(d.PRICE)>0?rate*fg*number(d.PRICE):null,actualCost:number(d.PRICE)>0?used*number(d.PRICE):null,
        costVariance:number(d.PRICE)>0?(used-rate*fg)*number(d.PRICE):null,type:eligible&&!within?'Risk':'On target',
        matchedBy:'OE Nbr + Item number',matchedBomField:'Master BOM'
      });
    }
  }
  const eligible=entries.filter(e=>e.eligible);
  const dashboard:any[]=[];
  const aggregate=(label:string,items:any[])=>({label,totalBom: new Set(items.map(e=>e.bom)).size,producedBom:new Set(items.map(e=>e.bom)).size,eligibleLines:items.length,okLines:items.filter(e=>e.ok).length,accuracy:items.length?items.filter(e=>e.ok).length/items.length*100:0});
  for(const line of ['Alternators','Starters','EGR','PSP','All']){
    const lineItems=line==='All'?eligible:eligible.filter(e=>e.line===line);
    dashboard.push({...aggregate(line,lineItems),year:'2026',monthNo:0,month:'All'});
    const months=[...new Set(lineItems.map(e=>e.month))].sort();
    for(const month of months){const group=lineItems.filter(e=>e.month===month);dashboard.push({...aggregate(line,group),year:month.slice(0,4),monthNo:Number(month.slice(5,7)),month,line});}
  }
  const byCurrency:Record<string,any>={};
  for(const e of entries){if(e.plannedCost===null)continue;const x=byCurrency[e.currency]||(byCurrency[e.currency]={planned:0,actual:0,variance:0,saving:0,overuse:0,count:0});x.planned+=e.plannedCost;x.actual+=e.actualCost;x.variance+=e.costVariance;if(e.costVariance<0)x.saving+=-e.costVariance;if(e.costVariance>0)x.overuse+=e.costVariance;x.count++;}
  return {entries,eligibleEntries:eligible,dashboard,byCurrency,risks:entries.filter(e=>e.eligible&&!e.withinTolerance),opportunities:entries.filter(e=>e.eligible&&e.variance< -0.000001),unmatched:unmatched.length,unmatchedRows:unmatched};
}
